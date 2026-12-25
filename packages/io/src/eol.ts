/**
 * 줄바꿈(EOL) 정책의 **유일한 소유자** — 백로그 #32.
 *
 * 문제: CodeMirror 는 문서를 만들 때 `\r\n` 과 단독 `\r` 을 **둘 다** `\n` 으로 접는다. 그래서
 * CRLF 파일을 열면 에디터 텍스트가 파일 바이트와 영구히 달라지고, 그 둘의 문자열 동일성을 판단
 * 기준으로 쓰는 코드가 전부 조용히 틀린다(실측된 결함 5건 — IMPLEMENTATION_STATUS 참고).
 *
 * 해결(안 B, VS Code `files.eol` 방식): **앱 내부는 LF 만 존재한다.** 디스크에서 들어올 때
 * `detectEol` 로 EOL 을 문서 속성으로 떼어내고 `toLf` 로 접는다. 나가는 길에서만 `restoreEol`
 * 로 되돌린다. 그러면 "에디터 텍스트 == 스토어 소스" 가 다시 참이 되어 그 결함들이 **한꺼번에**
 * 사라지고, 디스크 바이트는 그대로 보존된다(P6).
 *
 * 왜 LF 가 내부 표준인가 — 고를 수 없다. CodeMirror 가 doc 에 `\r` 을 **넣지 못하게** 한다
 * (`ChangeSet` 의 insert 문자열도 같은 규칙으로 쪼개진다). 그래서 내부 표준은 LF 여야 한다.
 */

/** 지원하는 줄바꿈. 단독 `\r`(구 Mac)을 포함하는 이유는 `restoreEol` 주석 참고. */
export type Eol = "\n" | "\r\n" | "\r";

/**
 * 종결자 인식 정규식. **CodeMirror 의 `DefaultSplit`(`/\r\n?|\n/`)과 같은 집합이어야 한다** —
 * 그것이 이 모듈의 존재 이유다. `toLf` 가 CodeMirror 의 문서 생성과 글자 단위로 같은 결과를
 * 내야 "스토어 소스 == 에디터 doc" 불변식이 선다. 이 등식이 깨지면 dirty 후보가 영구 true 로
 * 돌아가므로, `sourceEol.test.ts` 가 CodeMirror 를 **직접 호출해** 등가를 검사한다.
 */
const TERMINATOR = /\r\n|\r|\n/g;

/**
 * 지배적 줄바꿈. **LF 가 기본이고 비-LF 는 전체 종결자의 과반을 요구한다.**
 *
 * 과반 규칙을 쓰는 이유는 동률 분기가 없어 결정적이기 때문이다. 단독 `\r` 이 없는 흔한 경우
 * (`cr === 0`)에는 VS Code 의 `crlf > lf ? CRLF : LF` 와 정확히 같아진다.
 *
 * "첫 줄바꿈이 이긴다" 는 채택하지 않았다 — 첫 줄을 지우면 파일 전체의 EOL 이 뒤집힌다.
 */
export function detectEol(raw: string): Eol {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  TERMINATOR.lastIndex = 0;
  for (let m = TERMINATOR.exec(raw); m !== null; m = TERMINATOR.exec(raw)) {
    if (m[0] === "\r\n") crlf++;
    else if (m[0] === "\r") cr++;
    else lf++;
  }
  if (crlf > lf + cr) return "\r\n";
  if (cr > lf + crlf) return "\r";
  return "\n"; // 종결자 0개·동률 전부 여기
}

/** 모든 종결자를 LF 로. 멱등이고, `\r` 이 없으면 원본을 그대로 돌려준다(흔한 경로에서 무비용). */
export function toLf(text: string): string {
  return text.indexOf("\r") === -1 ? text : text.replace(TERMINATOR, "\n");
}

/**
 * LF 텍스트를 지정 EOL 로 되돌린다. `eol === "\n"` 이면 원본 그대로.
 *
 * 순수 파일에 대해 **`restoreEol(toLf(raw), detectEol(raw)) === raw`** 가 성립한다 — 이것이
 * P6(바이트 보존)의 전부다. 혼합 줄바꿈 파일에서만 의도적으로 불성립하며, 그때는 지배 EOL 로
 * **치유**된다(그 판단 근거는 백로그 #32).
 *
 * 단독 `\r` 을 지원 대상에 넣은 이유: 넣지 않으면 CR 파일의 스토어 소스가 LF 로 접힌 채 남아
 * 저장하는 순간 **오늘은 보존되던 바이트가 파괴된다**. 감지 버킷 하나를 더 두는 것이 훨씬 싸다.
 */
export function restoreEol(text: string, eol: Eol): string {
  if (eol === "\n") return text;
  return text.replace(/\n/g, eol);
}

/**
 * 그 디스크 바이트의 EOL 성질 — **한 값으로 묶어 둔다**(백로그 #46 배관).
 *
 * `eol` 과 `mixed` 는 정확히 **같은 대상**을 서술한다: *"지금 버퍼가 유래한 디스크 바이트"*.
 * 따로 들고 다니면 갱신 지점이 갈려 한쪽만 움직이고, 그러면 표시가 조용히 거짓말한다 — 실측으로
 * 충돌 해소·reload undo 등 **5개 전이**에서 그 일이 났다. 묶어 두면 갈리는 것이 불가능해진다.
 * (같은 이유로 `layoutCache` 가 `{hash, result, opts}` 묶음이다 — #35 의 결함이 그 분리였다.)
 */
export interface EolInfo {
  readonly eol: Eol;
  /** 그 바이트가 EOL 순수하지 않았는가 = 저장하면 지배 EOL 로 통일된다. */
  readonly mixed: boolean;
}

/**
 * 디스크 바이트에서 EOL 성질을 읽는다. 판정은 **왕복식 그대로** — `restoreEol(toLf(raw), eol) !== raw`
 * 가 "저장하면 바이트가 바뀐다" 와 정확히 동치이고, 그 등식이 P6 의 전부다(위 `restoreEol` 주석).
 *
 * 계수식(종결자 개수 비교)으로 바꾸지 않는다: 값이 두 곳에서 나오면 그 둘이 갈릴 수 있고,
 * 이 파일이 EOL 규칙의 단일 소유자인 이유가 사라진다.
 */
export function readEolInfo(raw: string): EolInfo {
  const eol = detectEol(raw);
  return { eol, mixed: restoreEol(toLf(raw), eol) !== raw };
}
