---
tags:
  - project/archflow
  - category/spike
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: measured
type: spike-result
summary: WP0 ELK 성능 실측 — 500노드/800엣지 layered p50 527ms·p95 635ms (300ms 지침 초과). R38 예산 재설정, R37 스코프 실행·워커·last-good 완화안 확정
---

# 스파이크 ① — ELK 500노드 성능 실측 (R38)

> 판정 기준(09 §2): "§5 예산표의 TBD가 실측치로 대체됨". → 아래로 대체 완료.

## 실측 환경
- node v25.9.0, elkjs 0.9.3 (`elk.bundled.js`, GWT 컴파일 JS, **메인 스레드 동기 실행**)
- 알고리즘 `elk.algorithm=layered`, direction RIGHT, `nodeNodeBetweenLayers=80`, `spacing.nodeNode=48`
- 결정적 그래프(mulberry32 시드), 워밍업 1회 후 15회 측정. 소스: `spikes/elk/src/bench.mjs`

## 결과 (ms)

| 규모 | min | **p50** | **p95** | max |
|------|-----|---------|---------|-----|
| 100n / 160e | 65.6 | 105.1 | 220.7 | 220.7 |
| 250n / 400e | 174.5 | 238.0 | 289.9 | 289.9 |
| **500n / 800e** | 388.5 | **527.5** | **635.0** | 635.0 |
| 800n / 1300e | 687.2 | 1016.1 | 1165.4 | 1165.4 |

## 해석 — 300ms 지침 초과 (R38 발동)

> [!warning] 500노드 전역 layered 는 p50 527ms 로 **00-DESIGN R38 의 상한 지침(300ms)을 초과**한다.
> 손익분기: **~250노드에서 p50 238ms / p95 290ms** — 250노드 부근이 300ms 예산의 실질 한계.

이 수치는 "다이어그램 전체를 매 리로드마다 재배치"할 때의 비용이다. 그러나 R37 이 그 경로를 금지한다:

## 채택 결정 (예산 재설정)

1. **ELK 는 좌표 없는 서브트리에만 스코프 실행** (R37 재확인). 정본 문서는 대부분 노드가 `position` 을 갖거나(사람 배치), 좌표 없는 노드는 컨테이너당 수~수십 개다. 전역 500노드 재배치는 "AI 가 좌표 없이 대량 생성한 최초 1회"에만 발생.
2. **성능 예산 재설정 (09 §5 표의 TBD 확정)**:
   | 좌표 없는 노드 수 | 예산(리로드→렌더) | UX |
   |---|---|---|
   | ≤ 250 | **300ms** | 동기 |
   | 251–500 | **650ms** | last-good 유지 + 300ms 후 스피너 |
   | > 500 | best-effort | 스피너 + "대규모 자동배치" 배너, last-good 유지 |
3. **elkjs 는 Web Worker 로 오프메인 실행** (studio, WP8). 위 수치는 메인 스레드 동기값이므로, 워커 사용 시 **레이턴시는 동일하되 UI 프레임은 블로킹되지 않는다** → 팬/줌 55fps 게이트(09 §5)와 독립.
4. **채택 옵션 상수는 layout 패키지 1곳**(R36 `layoutFingerprint`)에 고정: 위 4개 옵션 + `elk.layered.considerModelOrder=NODES_AND_EDGES`(배열 순서 힌트 존중).
5. 300ms 초과 지속 시 R38 절차대로 **last-good 렌더 유지 + 스피너**; 좌표 baking 권유 배너로 다음 리로드부터 ELK 스킵 유도.

## layout 패키지로 넘길 계약
- `layoutFingerprint(options)` 해시로 옵션 변경 감지 → 골든 무효화.
- `layout(subtree)` 는 좌표 있는 형제를 fixed(interactive)로 두고 좌표 없는 노드만 배치 후 **원본 좌표 강제 덮어쓰기 + AABB 밀어내기**(R36, 처리 순서 = 문서 순서).

## Related Documents
- [[00-DESIGN]] R36·R37·R38 · [[09-verification]] §5 성능 게이트 · [[spike-rf-hit]]
