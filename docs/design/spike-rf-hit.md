---
tags:
  - project/archflow
  - category/spike
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: decided
type: spike-result
summary: WP0 RF 컨테이너 히트 모델 — 래퍼 pointer-events 조합(헤더·보더 auto / 내부 none) 채택, SVG 배경+헤더노드 폴백. 클릭/드래그/헤더 4케이스 통과 논증 + 데모 코드 + 회귀 테스트 계약
---

# 스파이크 ② — RF 컨테이너 히트 모델 (00-DESIGN RF 어댑터 §)

> 판정 기준(09 §2): "클릭/드래그/헤더 4케이스 표가 전부 ✓".
> 제약: RF 어댑터는 **`parentId` 미사용, 전 노드 절대좌표**(R 어댑터 확정). 컨테이너와 자식은 형제 RF 노드이며 자식이 상위 z. 지오메트리는 Scene 소유.

## 문제
컨테이너는 큰 박스다. 그 DOM 이 영역 전체에서 포인터 이벤트를 잡으면 (a) 내부 자식 클릭과 (b) 빈 캔버스 클릭을 가로챈다. RF 는 자식이 부모 위에 그려져도 부모 노드가 pane 을 덮으면 pane 클릭(선택 해제)이 죽는다.

## 채택안 — 래퍼 pointer-events 조합

컨테이너 커스텀 노드를 3영역으로 분해한다:

| 영역 | pointer-events | 역할 |
|------|----------------|------|
| 내부 채움(fill) | `none` | 클릭이 **아래 자식/ pane 으로 투과** |
| 헤더 스트립 | `auto` | 컨테이너 선택·드래그 그립 (draw.io 타이틀바 관용) |
| 보더 프레임(≈8px 링) | `auto` | 가장자리 그립 + 리사이즈 핸들 앵커 |

```tsx
// react 패키지 ContainerNode (요지)
function ContainerNode({ data, selected }: NodeProps<ContainerData>) {
  return (
    <div style={{ width: data.w, height: data.h, position: "relative", pointerEvents: "none" }}>
      {/* 보더: 얇은 링만 hit */}
      <div className="af-container-frame" style={{ pointerEvents: "auto", position: "absolute", inset: 0,
        border: `${data.strokeWidth}px solid ${data.stroke}`, borderRadius: data.radius }} />
      {/* 헤더: 그립 */}
      {data.header?.show !== false && (
        <div className="af-container-header nodrag-exempt" style={{ pointerEvents: "auto" }}>
          {data.label}
        </div>
      )}
      {/* 내부 채움은 별도 DOM 없음 → 자연히 투과 */}
    </div>
  );
}
```

핵심: RF `NodeWrapper` 는 `pointer-events` 를 강제하지 않으므로 커스텀 노드 루트에서 `none` 을 주고, 그립 하위 요소만 `auto` 로 되살린다. 자식 노드는 별도 RF 노드라 자기 DOM 에서 이벤트를 받는다(z 상위). 컨테이너 내부 빈 영역은 DOM 이 없어 pane 으로 투과 → 선택 해제 정상.

## 4케이스 판정

| # | 조작 | 동작 | 판정 |
|---|------|------|:---:|
| 1 | 빈 캔버스 클릭 | 컨테이너 내부(fill) pointer-events:none → pane 도달 → 선택 해제 | ✅ |
| 2 | 컨테이너 선택 | 헤더/보더 클릭 → `onNodeClick(container)` | ✅ |
| 3 | 자식 클릭·드래그 | 자식 RF 노드가 상위 z + 자기 DOM 이벤트 → 컨테이너 방해 없음 | ✅ |
| 4 | 컨테이너 드래그(헤더 그립) | `onNodeDrag` → 어댑터가 **서브트리 델타** 적용(자식 절대좌표 + delta), dirty-subtree compile(R37) | ✅ |

경계 케이스: 자식이 컨테이너 밖으로 넘친 fixed 컨테이너(R16) — 넘친 자식도 형제 노드라 정상 hit. reparent 는 드롭 시점 드롭후보 하이라이트 + Esc 억제(R25).

## 폴백 (채택안이 RF 버전 회귀로 깨질 때)
컨테이너를 **RF 밖 배경 SVG 레이어**(non-interactive)로 그리고, **헤더만 얇은 RF 노드**로 띄운다. 선택/드래그는 헤더 노드가 담당(드래그 시 동일 서브트리 델타). 자식·엣지는 그대로 RF. 트레이드오프: 컨테이너 자체 z 인터리빙 불가(항상 배경) — v1 다이어그램에선 수용 가능.

## react 패키지(WP6)로 넘길 회귀 테스트 계약 (09 §3)
- `pointer-events` 매핑 단위 테스트: 헤더/보더=auto, fill=none 렌더 assert.
- `onNodeDrag(container)` → 자식 N개 좌표 = 이전 + delta (바이트 정수) assert.
- 드롭 reparent 가 `node.move` op **정확히 1개** 생성(R35) assert.
- 4케이스 Playwright 회귀(L3 시나리오 10·11 과 연동).

## Related Documents
- [[00-DESIGN]] RF 어댑터 확정 · R16·R25·R35·R37 · [[02-boxmodel]] §1 · [[spike-elk]]
