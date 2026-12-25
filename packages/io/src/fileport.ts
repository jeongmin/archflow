/**
 * FilePort — 문서 파일 저장 백엔드 추상화 (WP0 스파이크 ③).
 *
 * 근거: FSAA(File System Access API)는 Playwright 자동화가 불가하므로(R33 Chromium 전용),
 * E2E/유닛은 인메모리 fake 를 주입하고 FSAA 는 수동 스모크로만 검증한다.
 * 폴링·변경판정(R39: mtime+size, 10회마다 hash)은 이 위의 watchFile() 유틸이 담당하고,
 * FilePort 자체는 read/write/stat 원시 연산만 노출해 테스트를 단순하게 유지한다.
 */

/** 변경 판정용 파일 버전 지문 (R39). */
export interface FileVersion {
  /** 바이트 길이. */
  size: number;
  /** 수정 시각(ms). 백엔드가 제공 못 하면 생략. */
  mtime?: number;
  /** 콘텐츠 해시. 폴링 10회마다만 계산(비용 절감). */
  hash?: string;
}

export interface FileReadResult {
  content: string;
  version: FileVersion;
}

export interface FilePort {
  /** 표시용 파일명 (예: platform.arch.yaml). */
  readonly name: string;
  /** 전체 내용 + 버전 읽기. */
  read(): Promise<FileReadResult>;
  /** 원자적 쓰기(R31: createWritable→write→close). 새 버전 반환. */
  write(content: string): Promise<FileVersion>;
  /** 콘텐츠 로드 없이 버전만 (폴링용). hash 는 옵션 요청 시에만. */
  stat(opts?: { withHash?: boolean }): Promise<FileVersion>;
}

/** djb2 — 결정적 경량 콘텐츠 해시 (충돌은 size/mtime 로 보강). */
export function hashContent(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/**
 * 파일 바이트 → 텍스트. **포트는 `Blob.text()` 를 쓰지 않는다**(백로그 #45).
 *
 * `Blob.text()` 는 UTF-8 decode 알고리즘을 쓰는데 그것이 **선두 BOM 을 떼어 버린다**(실측: BOM 붙은
 * 바이트를 넣으면 첫 코드포인트가 `v`). 그래서 BOM 으로 시작하는 파일을 열어 저장하면 3바이트가
 * 조용히 사라졌다 — P6(바이트 보존) 위반이고 EOL 문제와는 독립이다.
 *
 * `ignoreBOM: true` 는 "BOM 을 **무시**한다" 가 아니라 "BOM 을 **특별취급하지 않는다"(= 보통 문자로
 * 남긴다)는 뜻이다. 이름이 직관과 반대라 헷갈리기 쉽다.
 *
 * 파이프라인은 이미 BOM 안전하다(실측): `parseDocument`·`validate` 오류 0 · `roundtrip` 바이트 동일 ·
 * `detectEol`/`readEolInfo` 정상 · 스토어 load→save 바이트 동일 · CodeMirror 는 doc 0번의 보통
 * 문자로 보존(오프셋 중립). 그래서 이 디코딩 한 곳만 고치면 왕복이 성립한다.
 */
export async function readBlobText(blob: Blob): Promise<string> {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(await blob.arrayBuffer());
}

/** UTF-8 바이트 길이 (size 계산 — 서로게이트/멀티바이트 안전). */
export function byteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** 두 버전이 "변경됨"인지 (R39: size 또는 mtime 또는 hash 불일치). */
export function versionChanged(a: FileVersion, b: FileVersion): boolean {
  if (a.size !== b.size) return true;
  if (a.mtime != null && b.mtime != null && a.mtime !== b.mtime) return true;
  if (a.hash != null && b.hash != null && a.hash !== b.hash) return true;
  return false;
}

export interface WatchHandle {
  stop(): void;
}

/**
 * 폴링 감시 (R39). setInterval 기반 — 브라우저/노드 공통.
 * 10회마다 hash 를 함께 요청해 mtime 미지원 백엔드에서도 콘텐츠 변경을 잡는다.
 */
export function watchFile(
  port: FilePort,
  onChange: (v: FileVersion) => void,
  opts: { intervalMs?: number } = {},
): WatchHandle {
  const interval = Math.min(2000, Math.max(300, opts.intervalMs ?? 700));
  let last: FileVersion | undefined;
  let tick = 0;
  let stopped = false;

  const timer = setInterval(async () => {
    if (stopped) return;
    tick++;
    try {
      const v = await port.stat({ withHash: tick % 10 === 0 });
      if (last && versionChanged(last, v)) onChange(v);
      last = v;
    } catch {
      /* 폴링 중 일시 오류는 무시(다음 tick 재시도) */
    }
  }, interval);

  // 초기 버전 시드
  port.stat().then((v) => {
    if (!stopped && !last) last = v;
  }).catch(() => {});

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
