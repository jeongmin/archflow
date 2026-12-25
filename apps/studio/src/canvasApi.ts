/**
 * 캔버스 명령 통로 — `ReactFlowProvider` **밖에서 안으로** 명령을 넣는 유일한 창구.
 *
 * 지금까지 provider 경계를 넘는 채널은 둘뿐이었고 **둘 다 안에서 밖으로만** 흘렀다: 팔레트 클릭
 * 생성이 쓰는 `viewportCenterRef`(중심 좌표 getter)와 상태바가 구독하는 `canvasReadout`(커서·줌 push).
 * 그래서 "이 노드를 화면에 보여 줘" 를 시킬 방법이 없었고, `setCenter`·`fitBounds`·`setViewport` 는
 * 레포에서 **한 번도 호출되지 않았다**.
 *
 * 아웃라인의 과녁 버튼과 엣지 목록 클릭(03-ux §1.3 탭B)이 그 첫 소비자다. 기존 getter 를 따로 두고
 * 명령용 ref 를 하나 더 만들면 같은 개념이 두 개가 되므로, **하나의 API 객체**로 합친다 — 같은 통로를
 * 기다리는 미구현 소비자가 여럿이다(상태바 `줌 %` 메뉴 · N-hop 포커스 진입 fit · 검색 라이브 프리뷰 ·
 * 커맨드 팔레트 `@` 점프 · 소스 캐럿 → 카메라 §2.2).
 */
import type { Rect, Vec2 } from "@archflow/core";

export interface CanvasApi {
  /** 지금 보이는 영역의 중심(flow 좌표). DOM 을 읽지 않는다 — RF 스토어의 transform 으로 계산한다. */
  viewportCenter(): Vec2 | null;
  /**
   * 이 사각형을 화면에 가져온다.
   *
   * - `"pan"`(기본): 중심만 맞추고 **줌은 유지**한다 — 스펙이 "카메라 이동" 이라고 적었고(§1.3
   *   과녁), fit 으로 줌까지 바꾸면 목록에서 행을 훑을 때마다 배율이 튄다.
   * - `"zoom"`: 사각형이 뷰포트를 채우도록 **배율까지 맞춘다**(§9.1 `Shift+2` 선택으로 줌). 대상이
   *   뷰포트보다 크면 팬으로는 못 담기 때문에 이 갈래가 필요하다(백로그 #79).
   */
  focusRect(rect: Rect, mode?: "pan" | "zoom"): void;
  /** 문서 전체가 보이도록 맞춘다 — §9.1 `Shift+1`. 숨은 노드·nodeOrigin 처리는 RF 에 맡긴다. */
  fitAll(): void;
  /** 배율을 100% 로. 화면 중심은 그대로 둔다 — §9.1 `Shift+0`. */
  resetZoom(): void;
}

/** Canvas 가 마운트되면 채우고 언마운트되면 비운다. `null` = 캔버스가 아직 없다. */
export type CanvasApiRef = { current: CanvasApi | null };
