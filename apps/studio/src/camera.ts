/**
 * 카메라 명령 셋 — 03-ux §9.1 카메라 행(백로그 #79).
 *
 * `Shift+1` 전체 fit · `Shift+2` 선택으로 줌 · `Shift+0` 100%.
 *
 * ## 왜 팬만으로는 안 되는가
 *
 * 이미 있던 카메라 통로는 `canvasApi.focusRect` 하나인데 그것은 **줌을 유지하는 팬**이다(§1.3 과녁의
 * 규정 — 목록에서 행을 훑을 때 배율이 튀면 안 된다). 대상이 뷰포트보다 크면 팬해도 안 들어온다.
 *
 * **실측**(platform, `cloud` free→row, 소스 패널 연 435px pane): 변환 결과가 pane 폭의 138%가
 * 되어 노드 18개 중 **6개가 화면에서 완전히 사라진다**(`crm-server`·`crm`·`llm-path`·`apigw`·`lambda`·
 * `bedrock`). #73 이 이 현상을 남기고 카메라를 안 건드린 이유는 §4.3 이 카메라를 요구하지 않기
 * 때문이고, 필요한 것은 변환 전용 예외가 아니라 이 셋이다.
 *
 * ## 자판 배열에 걸리는 자리다
 *
 * `Shift+1` 은 US 배열에서 **`e.key === "!"`** 로 온다(`code === "Digit1"`). `e.key` 만 보면 죽는다 —
 * `Mod+\`·`E`·`H`·`Alt+A` 가 이미 같은 부류로 네 번 데였고 그래서 [[keys]] `normalizeKey` 가 있다.
 * 거기에 `Digit([0-9])` 갈래를 더해 **이 파일은 물리 키만 본다**.
 */
import type { NodeId, Rect, Scene } from "@archflow/core";
import { normalizeKey } from "./keys.js";
import type { SelectionTarget } from "./selectionVisibility.js";

export type CameraCommand = "fit" | "zoomSelection" | "reset";

const CAMERA_SHORTCUTS: Record<string, CameraCommand> = {
  "shift+1": "fit",
  "shift+2": "zoomSelection",
  "shift+0": "reset",
};

/**
 * 이 `Shift` 조합이 카메라 명령인가. `Shift` 외 수식키가 없다는 확인은 호출자 몫이다
 * ([[align]] `alignForShortcut` 과 같은 계약).
 *
 * `hasOwn` 이 필요하다 — 평범한 객체 리터럴 조회는 상속 멤버까지 해석해서
 * `cameraForShortcut("constructor")` 가 값을 돌려준다([[panels]] 가 같은 구멍을 막았다).
 */
export function cameraForShortcut(key: string, shift: boolean, code = ""): CameraCommand | null {
  const combo = `${shift ? "shift+" : ""}${normalizeKey(key, code)}`;
  return Object.hasOwn(CAMERA_SHORTCUTS, combo) ? CAMERA_SHORTCUTS[combo]! : null;
}

/**
 * 선택 집합을 감싸는 사각형(flow 좌표). 선택이 비었거나 씬에 없는 id 뿐이면 `null`.
 *
 * **노드와 엣지를 함께 센다.** 아웃라인이 과녁(노드 `rect`)과 엣지 목록(점들의 bbox)에서 같은 계산을
 * 따로 하고 있었다 — 다중 선택이 둘을 섞을 수 있으므로 한 함수로 합친다.
 *
 * 숨은 노드는 걱정하지 않아도 된다: 선택은 App 의 `pruneSelection` 을 통과한 것만 들어오고
 * (StatusBar 가 같은 값을 받는다), 씬에 없는 id 는 여기서 걸러진다.
 */
export function selectionBounds(scene: Scene | null, selection: readonly SelectionTarget[]): Rect | null {
  if (scene === null) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number, w: number, h: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };
  for (const t of selection) {
    if (t.kind === "node") {
      const r = nodeRect(scene, t.id);
      if (r !== null) grow(r.x, r.y, r.w, r.h);
    } else {
      const pts = scene.edges.find((e) => e.id === t.id)?.points;
      if (pts === undefined || pts.length === 0) continue;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      grow(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    }
  }
  return minX === Infinity ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** 씬에서 이 노드의 사각형. 아웃라인 과녁이 쓰던 `rectOf` 를 여기로 올렸다. */
export function nodeRect(scene: Scene | null, id: NodeId): Rect | null {
  return scene?.nodes.find((n) => n.id === id)?.rect ?? null;
}
