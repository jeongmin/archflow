/**
 * 사용자 설정 — 03-ux §1.2 설정 기어. 그리드 스냅 · 자동 저장 · 카메라 동기화.
 *
 * `theme.ts` 와 같은 모양이다: 모듈 스코프 스토어 + `useSyncExternalStore` + localStorage. 기어·상태바·
 * 캔버스·경유점 핸들이 함께 읽는데 공통 조상 컨텍스트가 없고, 문서가 아니라 **사람**의 상태라 dirty 를
 * 만들지 않는다. 테마를 여기로 합치지 않은 것은 그쪽만 첫 렌더 전에 CSS 변수를 깔아야 해서다.
 */

/** §4.1 이 적은 간격은 1/4/8/16 이다. 1px 은 좌표가 늘 정수라 "끔" 과 같으므로 켜고 끄기로 갈음한다. */
export const SNAP_STEPS = [4, 8, 16] as const;
export type SnapStep = (typeof SNAP_STEPS)[number];

export interface Settings {
  /** 그리드 스냅(§4.1). 끄면서 간격은 잊지 않는다 — 상태바 토글로 다시 켤 때 쓰던 값이어야 한다. */
  snap: boolean;
  snapStep: SnapStep;
  /** 자동 저장(§7.2 · R31) — 기본 off. */
  autoSave: boolean;
  /** 소스 커서를 따라 카메라를 옮긴다(§2.2) — 기본 off. 텍스트를 훑는 동안 캔버스가 요동친다. */
  cameraSync: boolean;
}

export const DEFAULT_SETTINGS: Settings = { snap: true, snapStep: 8, autoSave: false, cameraSync: false };

const KEY = "af.settings";

/** 저장값 → 설정. 항목마다 따로 검사한다 — 하나가 손상됐다고 나머지 취향까지 버리지 않는다. */
export function parseSettings(raw: string | null): Settings {
  let v: unknown;
  try {
    v = raw === null ? null : JSON.parse(raw);
  } catch {
    v = null;
  }
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const bool = (key: "snap" | "autoSave" | "cameraSync"): boolean => {
    const x = o[key];
    return typeof x === "boolean" ? x : DEFAULT_SETTINGS[key];
  };
  return {
    snap: bool("snap"),
    snapStep: SNAP_STEPS.find((s) => s === o["snapStep"]) ?? DEFAULT_SETTINGS.snapStep,
    autoSave: bool("autoSave"),
    cameraSync: bool("cameraSync"),
  };
}

function read(): Settings {
  try {
    return parseSettings(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return DEFAULT_SETTINGS; // 사생활 보호 모드·차단 설정에서 던진다
  }
}

let current: Settings = read();
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setSettings(patch: Partial<Settings>): void {
  const next = { ...current, ...patch };
  if ((Object.keys(next) as (keyof Settings)[]).every((k) => next[k] === current[k])) return;
  current = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    // 저장이 안 되면 이 세션에만 적용된다.
  }
  for (const l of listeners) l();
}

/** 지금 쓸 격자 간격(flow px). 꺼져 있으면 1 — 정수 반올림만 남는다(§10.2). */
export function gridStep(s: Settings = current): number {
  return s.snap ? s.snapStep : 1;
}
