/**
 * `Esc` 우선순위 체인 — 03-ux §3.3 *"① 열린 오버레이(팔레트/검색/모달) 닫기 → ② 인라인 편집 취소 →
 * ③ 선택 해제 → ④ 컨텍스트 한 단계 탈출 → ⑤ 포커스 모드 해제. **한 번에 하나씩만 소비**"* (백로그 #77).
 *
 * ## 이것은 기능 추가가 아니라 버그 수정이다
 *
 * 그 규칙은 **깨져 있었다**. `Esc` 소비자가 네 곳이었고 **키보드 `stopPropagation` 이 리포 전체에 0건**
 * 이었다(실측). 그래서 한 번 누르면 둘 이상이 함께 소비했다 — 재현: 노드 2개 선택 → `E`(연결 도구) →
 * `배치 ▾` 열기 → `Esc` = **메뉴가 닫히면서 연결 도구도 꺼진다**. 드롭다운들이 각자 `window` 리스너를
 * 달고 아무도 이벤트를 멈추지 않았기 때문이다.
 *
 * 그래서 구조를 뒤집었다: 오버레이는 **리스너를 달지 않고 "열렸다"고 신고**하고(`pushOverlay`),
 * `App` 이 **캡처 단계 리스너 하나**로 받아 `escapeStep` 이 고른 한 단계만 실행하고 이벤트를 멈춘다.
 *
 * ## 왜 순수 함수인가
 *
 * 이 리포에는 **DOM 테스트 환경이 없다**(vitest `environment: "node"`). 우선순위를 리스너 안에
 * if-else 로 짜면 아무도 그 순서를 지켜 주지 못한다 — 이 결함이 애초에 그렇게 생겼다. 그래서 판정은
 * 상태 → 동작의 순수 함수이고, 리스너는 그 결과를 **집행만** 한다(`planAlign`/`escapeStep` 같은 결).
 *
 * ## ② 인라인 편집은 이 체인에 없다 — 편집 표면이 자기 `Esc` 를 소유한다
 *
 * `INPUT`/`TEXTAREA`/`contenteditable` 에 포커스가 있으면 체인은 **양보한다**(집행부의 가드). 요소
 * 자신의 핸들러가 먼저 돌고(캡처 리스너가 있어도 우리가 그냥 반환하므로) 그것이 ② 단계다 —
 * 인스펙터의 커밋 입력이 이미 그렇게 동작한다(`inspectorShell`). 대가로 **오버레이 안의 입력칸은
 * 자기 `Esc` 를 직접 처리해야 한다**(`SpacingMenu` 의 숫자 칸 = 메뉴 닫기). 그 편이 "누가 소유하는지"
 * 를 코드에 드러내고, 체인이 남의 draft 를 언제 버려도 되는지 추측하지 않게 한다.
 */

/** 오버레이 하나가 스스로를 닫는 방법. */
type Closer = () => void;

/**
 * 열린 오버레이 스택 — **LIFO**. 나중에 열린 것이 먼저 닫힌다(중첩 메뉴·모달의 상식적 순서).
 *
 * 모듈 스코프 스토어다 — `panels.ts` 와 같은 관례이고, React 트리 어디서든(툴바·인스펙터·캔버스
 * 오버레이) 등록해야 하는데 그 셋에 공통 조상 컨텍스트가 없다.
 */
const stack: { id: number; close: Closer }[] = [];
let seq = 0;

/**
 * "나 열렸다" 신고. 반환값을 정리 함수로 부르면 등록이 풀린다(`useEffect` 반환에 그대로 쓴다).
 *
 * 같은 오버레이가 두 번 등록되지 않게 하는 책임은 호출자(훅)에 있다 — `open` 이 true 인 동안 한 번만
 * 부르면 된다.
 */
export function pushOverlay(close: Closer): () => void {
  const id = ++seq;
  stack.push({ id, close });
  return () => {
    const at = stack.findIndex((o) => o.id === id);
    if (at >= 0) stack.splice(at, 1);
  };
}

/** 지금 열려 있는 오버레이 수 — `escapeStep` 의 입력. */
export function overlayCount(): number {
  return stack.length;
}

/** 가장 나중에 열린 오버레이를 닫는다. 없으면 아무 일도 없다. */
export function closeTopOverlay(): boolean {
  const top = stack[stack.length - 1];
  if (top === undefined) return false;
  top.close();
  return true;
}

/** 테스트 전용 — 모듈 스코프 스택을 비운다. */
export function resetOverlaysForTest(): void {
  stack.length = 0;
}

export interface EscapeState {
  /** 열린 오버레이 수(`overlayCount()`). */
  overlays: number;
  /**
   * 연결 도구(§8.1). `off` = 꺼짐 · `armed` = 소스를 찍어 둔 상태 · `idle` = 켜졌지만 소스 없음.
   *
   * **스펙의 5단계 목록에 없는 단계다.** 도구는 오버레이도 인라인 편집도 아니지만 "지금 이 모드에서
   * 빠져나가고 싶다" 가 `Esc` 의 가장 흔한 의도이므로 ②와 ③ 사이에 넣었다 — 선택 해제보다 먼저다
   * (모드가 켜져 있는 동안 선택은 부차적이고, 도구 안내 칩이 화면에 떠 있어 무엇이 소비됐는지 보인다).
   */
  connect: "off" | "armed" | "idle";
  /** 선택된 요소 수. */
  selection: number;
  /** 루트가 아닌 컨텍스트에 들어와 있나(§3.3 ④). */
  inContext: boolean;
  /**
   * 포커스 모드(§5.3 · ⑤)에 들어와 있나.
   *
   * **오늘은 항상 `false`** 다 — `viewState.focus` 를 세팅하는 코드가 없다(`F` 키·포커스 배지 미구현).
   * 분기를 미리 두는 이유는 순서가 계약이기 때문이다: 나중에 주체가 생길 때 이 파일이 아니라 호출부
   * 한 줄만 바뀌어야 한다.
   */
  focusMode: boolean;
}

export type EscapeAction =
  | "overlay"
  | "connect-source"
  | "connect-off"
  | "deselect"
  | "exit-context"
  | "exit-focus"
  | "none";

/**
 * **한 번의 `Esc` 가 무엇을 소비하는가.** 정확히 하나를 돌려준다 — 이 함수가 우선순위의 정본이다.
 *
 * `none` 은 "소비할 것이 없다" 이고, 그때 집행부는 이벤트를 **멈추지 않는다**(브라우저·CM 등 남의
 * 기본 동작을 막지 않는다).
 */
export function escapeStep(s: EscapeState): EscapeAction {
  if (s.overlays > 0) return "overlay"; // ①
  // ② 인라인 편집 취소는 편집 표면이 소유한다 — 파일 헤더 주석 참조.
  if (s.connect === "armed") return "connect-source";
  if (s.connect === "idle") return "connect-off";
  if (s.selection > 0) return "deselect"; // ③
  if (s.inContext) return "exit-context"; // ④
  if (s.focusMode) return "exit-focus"; // ⑤
  return "none";
}

/**
 * 이 이벤트에 대해 체인이 **양보**해야 하나 — 편집 표면이 자기 `Esc` 를 소유한다(②).
 *
 * `App` 의 기존 맨키 핸들러가 이미 같은 가드를 쓴다(`tag === "INPUT" || … || isContentEditable`).
 * 여기로 뽑아 둔 이유는 체인이 **캡처 단계**라 요소 핸들러보다 먼저 오기 때문이다 — 가드가 없으면
 * 인스펙터에서 값을 고치다 `Esc` 를 눌렀을 때 draft 복원이 아니라 선택 해제가 된다.
 */
export function yieldsToEditor(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (el === null || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}
