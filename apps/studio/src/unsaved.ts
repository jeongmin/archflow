/**
 * 저장 안 된 작업의 **브라우저 표면** — 03-ux §7.2.
 *
 * 앱 안에는 dirty 표시가 이미 셋 있다(상단바 파일명 `●` · 상태바 `저장 안 됨` · 소스 패널 헤더).
 * 없던 것은 **브라우저가 아는 표면** 둘이다:
 *
 * 1. **탭 제목** — 다른 탭에 가 있을 때 dirty 를 알 수 있는 유일한 자리다. 지금은 `index.html` 의
 *    `archflow studio` 가 고정이라 파일명조차 안 나온다.
 * 2. **`beforeunload` 가드** — 실측: 리포 전체에 `beforeunload` 가 **0건**이다. 저장 안 된 상태에서
 *    탭을 닫거나 새로고침하면 **아무 경고 없이 사라진다**. 자동 저장도 크래시 스냅샷도 미구현이라
 *    (§7.2 의 나머지 두 항목) 이것이 지금 유일한 안전망이다.
 *
 * 판정 자체는 `snapshot.dirty` 하나다 — 그 필드가 이미 셋을 합산한다(미커밋 소스 후보 · doc 해시 ·
 * 소스 문자열). 그래서 이 파일이 정하는 것은 **문구**이고, 문구는 테스트할 값이 있다.
 */

/** dirty 표시자 — 상단바 파일명 앞에도 같은 글자를 쓴다(§7.2 는 `●` 로 적었다). */
const DOT = "●";

const APP_NAME = "archflow";

/**
 * 탭 제목. `● shop.arch.yaml — archflow` 꼴이다(§7.2).
 *
 * 파일명을 **앞에** 두는 것은 브라우저 탭이 좁을 때 뒤가 잘리기 때문이다 — 탭이 여럿이면 앱 이름은
 * 다 같고 파일명만 다르다. `●` 는 그보다 더 앞이라 폭이 아무리 좁아도 살아남는다.
 *
 * 파일명이 비면(포트가 이름을 아직 모름) 앱 이름만 쓴다 — `● — archflow` 같은 부스러기를 만들지
 * 않는다.
 */
export function documentTitle(fileName: string, dirty: boolean): string {
  const name = fileName.trim();
  if (name === "") return dirty ? `${DOT} ${APP_NAME}` : APP_NAME;
  return `${dirty ? `${DOT} ` : ""}${name} — ${APP_NAME}`;
}
