# 재귀 박스 모델 — 적대적 설계 리뷰 및 개선안

> 리뷰 기준: 현재 프로토타입(`Services/archflow/src/App.tsx`, `data.ts`, `FloatingEdge.tsx`)과 React Flow v12 실제 동작. 각 항목은 **공격 시나리오 → 판정 → 해결책** 순서.

## 총평

제안 모델의 방향(노드=재귀 박스, 엣지 분리, free/auto 레이아웃 혼합)은 맞다. 그러나 현재 명세는 **"RF의 parentId+extent가 알아서 해주겠지"라는 가정**에 기대고 있고, 이 가정은 8개 항목 중 6개에서 깨진다. 핵심 처방은 하나로 수렴한다:

**지오메트리를 React Flow에 맡기지 말고, `compile(doc, viewState) → 절대좌표 rect + 렌더엣지` 순수 함수 파이프라인이 소유하라.** RF는 렌더러+드래그 입력장치로 강등한다. 이것이 auto-size 사이클(§2), 교점 계산(§3), 측정 타이밍(§7), 헤더 규약(§8)을 동시에 해결하고, 헤드리스 export/테스트를 가능하게 하며, 레이어 분리(병렬 에이전트 작업)의 자연스러운 경계가 된다.

```
doc(YAML 트리) ──▶ ① sizing (post-order, 순수)          # 리프 프리셋/명시 크기 → 컨테이너 auto 크기
                ──▶ ② positioning (pre-order, 순수)      # row/grid 배치, free 상대→절대 변환, ELK 초기배치
                ──▶ ③ visibility (collapse/hide/view)    # 유효 가시성 맵
                ──▶ ④ edge projection (승격+병합)         # doc엣지 → 렌더엣지(count 배지)
                ──▶ ⑤ rf-adapter                          # RF 노드배열 정렬/zIndex/dragHandle, 이벤트→커맨드 역변환
```

---

## 1. 중첩 드래그와 reparenting — `extent:'parent'`는 함정이다

### 공격 시나리오
- **S1-A (탈출 불가 데드락)**: `extent:'parent'`는 하드 클램프다. 자식을 컨테이너 밖으로 꺼내는 제스처가 **존재하지 않게 된다**. draw.io 사용자는 "끌어서 빼기"를 당연히 기대한다.
- **S1-B (auto-size와의 피드백)**: extent는 부모의 *현재* 크기에 클램프한다. 부모가 auto-size라면 "자식이 경계에 닿음 → 클램프 → 부모 크기 재계산 → 클램프 경계 변경 → 자식 위치 점프". 드래그 중 프레임마다 진동한다.
- **S1-C (`expandParent`도 답이 아님)**: 자식을 좌/상으로 초과 드래그하면 RF가 부모 origin을 이동시키고 나머지 자식의 상대좌표가 전부 바뀐다 → YAML diff 폭발. 게다가 **커지기만 하고 줄어들지 않는다**.
- **S1-D (드롭 대상 모호)**: 컨테이너가 겹쳐 있을 때(§2에서 겹침을 허용하므로 반드시 발생) 어느 부모로 들어가는가? 자기 자손 컨테이너에 스스로를 드롭하면 사이클이다.
- **S1-E (드래그 중 reparent)**: RF는 드래그 도중 `parentId` 변경을 지원하지 않는다(좌표계가 바뀌어 노드가 점프).

### 해결책
**extent/expandParent를 쓰지 않는다. "자유 드래그 + 드롭 시점 reparent" 규칙으로 통일한다.**

| 규칙 | 내용 |
|---|---|
| 드래그 중 | 부모 유지, 클램프 없음(경계 초과 허용). 커서 아래 드롭 후보 컨테이너를 실시간 하이라이트(테두리 glow) |
| 드롭 판정 | 드래그된 노드의 **중심점**을 포함하는 가장 깊은(deepest) 컨테이너의 content-box. 후보 탐색에서 **자기 자신의 서브트리는 제외**(사이클 원천 차단) |
| 캔버스 드롭 | 어떤 후보도 없으면 `parentId=null`(최상위), position=절대좌표 |
| 부모 고정 | **`Mod` 홀드** 드래그 = reparent 억제(현재 부모 유지, 초과분은 부모 auto-size가 흡수). 같은 키가 스마트 가이드 스냅도 끈다 — R25 재배정 |
| auto 컨테이너로 드롭 | 위치가 아닌 **삽입 인덱스**로 해석(§6) |
| reparent 수학 | `newRel = childAbs − newParentAbs − contentOffset(newParent)`. 부모 변경 + 좌표 변환 + RF 배열 재정렬(부모 선행)을 **1개 원자 커맨드**로 커밋 |

중심점 판정(면적 50% 겹침 대비)을 택한 근거: 예측 가능성. 커서가 아니라 노드 중심 기준이라 "박스가 어디 들어갈지"가 시각적으로 자명하다.

---

## 2. auto-size 사이클과 겹침 해소 — "자동으로 밀지 마라"

### 공격 시나리오
- **S2-A (연쇄 밀어내기 = 레이아웃 솔버 지옥)**: 자식이 커져 부모가 커지고 형제 컨테이너 B와 겹친다. B를 밀면 B가 C와 겹치고… 전역 constraint solver가 되어버린다. 게다가 "내가 안 만진 박스가 움직였다"는 최악의 UX + AI가 YAML 한 줄 고쳤는데 좌표 수십 개가 바뀌는 diff 재앙.
- **S2-B (음수 좌표 정규화 폭풍)**: free 컨테이너에서 자식을 좌상단 밖으로 끌면 부모 origin이 이동해야 하고, 모든 형제의 상대좌표가 재작성된다.
- **S2-C (DOM 측정 의존)**: auto 크기가 렌더된 텍스트 크기(ResizeObserver)에 의존하면 헤드리스 export(CLI로 SVG 뽑기)와 단위 테스트가 불가능해진다. 현 프로토타입이 이미 React 19 + RF12 측정 이슈로 StrictMode를 제거한 상태 — 같은 부류의 버그가 계속 나온다.
- **S2-D (재진입 루프)**: 부모 크기 변경 → 조부모 auto-layout 재실행 → 부모 크기 변경 → …

### 해결책
1. **사이징을 post-order 1-pass 순수 함수로 못 박는다.** 리프 크기 = `size` 명시값 또는 variant 프리셋(레이블 길이에 따른 결정적 폭 계산 — 폰트 메트릭 테이블 기반, DOM 측정 금지). 컨테이너 크기 = `f(자식 레이아웃 결과) + padding + headerH`. 크기는 위로만 흐르고 위치는 아래로만 흐르므로 **사이클이 구조적으로 불가능**하다(S2-C, S2-D 해결).
2. **겹침은 자동 해소하지 않는다.** 정책 사다리:
   - 기본: 겹침 허용 + **lint 경고**(이슈 패널: "컨테이너 A ↔ B 겹침").
   - 명시적 명령 `해소(resolve overlaps)`: 해당 레벨만 최소 변위 축 방향 분리 또는 ELK 재배치 1회 실행(undo 가능한 단일 커맨드).
   - 자동 배치를 원하는 컨테이너-of-컨테이너는 `row/column`을 쓰게 유도 — auto 모드는 구조상 겹침이 없다.
3. **음수 좌표 정규화는 드롭 시점 원자 트랜잭션**: 자식이 content-box 좌상단 밖에 놓이면 부모 position을 delta만큼 이동 + 전 자식 re-base를 **한 커맨드/한 undo 단위**로. diff 비용은 감수하되 명시적·원자적으로.

---

## 3. 컨테이너 = 엣지 엔드포인트 — 현재 교점 수식은 겹치면 깨진다

### 공격 시나리오
- **S3-A (수식 붕괴)**: `FloatingEdge.tsx`의 다이아몬드 정규화 교점은 **두 사각형이 분리(disjoint)돼 있다는 가정**이다. 한 박스가 다른 박스를 포함하거나(자식→조상 엣지) 겹치면 중심 연결선이 상대 박스 내부에서 시작해 교점이 반대편 테두리에 찍히거나 `d≈0`으로 NaN 경로가 나온다. 현 데이터의 `auth_portal → svcs`(둘 다 ec2 내부, bbox 근접)가 이미 위험 지대다.
- **S3-B (collapse 시 엣지 증발/중복)**: `a/b/c → x` 엣지에서 `a`를 접으면? 아무 규칙이 없으면 엣지가 사라진다. 규칙이 "컨테이너로 승격"이면 `a/b/c→x`, `a/d→x` 두 엣지가 `a→x` 둘로 겹쳐 그려진다.
- **S3-C (doc 오염)**: 승격을 doc 엣지 재작성으로 구현하면 접었다 펴는 순간 원본 YAML이 파괴된다.

### 해결책
1. **모델 엣지와 렌더 엣지 분리 — 프로젝션은 순수 함수**:
   ```
   rep(n) = n이 가시(visible)이면 n, 아니면 가장 가까운 가시 조상
   projectEdges(docEdges, visMap):
     for e in docEdges:
       s, t = rep(e.from), rep(e.to)
       if s == t: skip              # 내부 흐름 — 접힌 카드에 "내부 흐름 N" 툴팁 옵션
       else: bucket[(s, t, e.kind)] += e
     return bucket.map → RenderEdge{ from:s, to:t, kind, count, sources:[docEdgeRef...] }
   ```
   병합 키 = `(repFrom, repTo, kind)` — **방향 유지**(a→x와 x→a는 병합 안 함), kind가 다르면 병합 안 함. `count>1`이면 엣지 라벨에 `×N` 배지, 클릭 시 원본 doc 엣지 목록 팝오버. doc은 절대 수정하지 않는다(S3-C 해결).
2. **조상↔자손 간 doc 엣지는 lint error로 금지.** 시맨틱하게도 모호하다("컨테이너가 자기 자식을 호출"은 자식→자식으로 쓰는 게 맞다). 이 한 줄로 S3-A의 포함 케이스가 소거된다.
3. **교점 계산 교체**: 다이아몬드 트릭 대신 앵커점→앵커점 선분을 각 rect에 **Liang–Barsky 클리핑**. 겹치는 형제 케이스(중심 선분이 테두리를 안 지나는 경우)는 폴백으로 "두 rect 테두리의 최근접점 쌍" 사용. 입력 rect는 RF `measured`가 아닌 **컴파일된 절대 rect**(§7) — 측정 지연 프레임에 엣지가 (0,0)으로 그려지는 현 이슈 부류도 함께 사라진다.

---

## 4. collapse/expand — 상태는 doc이 아니라 view/session에

### 공격 시나리오
- **S4-A (접은 크기)**: 펼친 bbox를 유지하면 접는 의미가 없고, 리프 크기로 줄이면 free 부모 안에 큰 구멍이 남는다. 형제를 자동으로 당겨오면? → §2의 "안 만진 박스가 움직임" 문제 재발, 그리고 다시 펼칠 때 자리가 없어 겹침.
- **S4-B (상태 저장 위치)**: `collapsed`를 YAML에 저장하면 UI에서 접었다 펼 때마다 git diff가 생기고, AI가 파일 감시 리로드로 보는 소스가 사용자 UI 조작으로 계속 흔들린다.
- **S4-C (중첩 collapse)**: `a` 접기 → `a/b` 접기 → `a` 펼치기. `a/b`의 접힘이 유지되는가?

### 해결책
| 결정 | 내용 | 근거 |
|---|---|---|
| 접힌 표현 | **리프 카드 크기 프리셋**으로 축소(variant 스타일 + 아이콘 + 레이블 + `+N` 배지, N=자손 리프 수). 앵커는 **top-left 고정**(좌표 모델과 일치, 펼칠 때 원위치 복원) | 결정적 크기 → 사이징 패스에 그대로 편입 |
| free 부모 영향 | 형제 이동 없음. 빈 공간 허용. 펼칠 때 겹치면 §2 정책(lint + 명시적 해소) | 예측 가능성, YAML 불변 |
| auto 부모 영향 | row/grid는 자연 reflow — 이게 auto 컨테이너의 셀링 포인트 | |
| 상태 저장 3층 | ① doc: 구조·좌표·스타일 (collapsed 없음) ② doc의 `views:` 섹션: 큐레이션된 뷰가 collapse/hide/focus 집합을 가질 수 있음(AI가 뷰를 저작하는 대상) ③ session(localStorage 또는 `.arch.local.yaml`, gitignore): 임시 인터랙티브 collapse·뷰포트 | S4-B 해결. "뷰로 저장"은 명시적 버튼으로만 doc 승격 |
| 중첩 | `collapsedIds: Set<string>` — 조상 접힘은 자손을 *숨길* 뿐 자손의 자체 플래그를 지우지 않음 | S4-C 해결 |

가시성은 `visible(n) = 모든 조상이 ¬collapsed ∧ ¬hidden ∧ 뷰 필터 통과`로 ③단계에서 일괄 계산 → §3 프로젝션의 입력.

---

## 5. z-order와 히트테스트 — "컨테이너 몸통은 클릭을 먹지 마라"

### 공격 시나리오
- **S5-A**: 큰 컨테이너가 위 z에 있으면 아래 작은 컨테이너/캔버스를 클릭·마퀴선택할 수 없다. 현 프로토타입은 그룹을 `selectable:false`로 도망갔지만, 새 모델에선 컨테이너도 선택·드래그 대상이다.
- **S5-B**: 컨테이너 몸통 전체가 드래그 핸들이면 컨테이너 내부에서 마퀴 선택이 불가능하고, 자식 사이 빈 공간 클릭이 항상 컨테이너 선택이 된다.
- **S5-C**: RF의 `elevateNodesOnSelect`가 선택된 리프를 무관한 컨테이너 위로 끌어올려 시각적 소속감이 깨진다. 더블클릭은 RF 기본 줌과 충돌.

### 해결책
1. **zIndex 계층 공식(어댑터에서 부여)**: 컨테이너 `depth×10`, 리프 `depth×10+5`, 선택된 서브트리 `+1000`. RF 배열은 부모 선행 topological 정렬(§7)과 조합.
2. **컨테이너 히트 모델**: 드래그/선택 핸들 = **헤더 밴드 + 테두리 링(8px)** 만. RF `dragHandle` 셀렉터(`.grp-header`)로 구현. content 영역 배경은 `pointer-events:none` → 클릭이 자식 또는 캔버스로 통과(마퀴 선택 가능, S5-B 해결). 클릭 우선순위: 리프 > 가장 깊은 컨테이너의 헤더/테두리 > 캔버스.
3. **더블클릭**: 헤더 더블클릭 = collapse 토글(최빈 작업), `zoomOnDoubleClick=false`. 몸통 더블클릭은 예약(Phase 2 포커스 모드).
4. **탈출구**: `Alt+클릭` = 커서 아래 겹친 후보 순환 선택, `Esc` = 선택을 부모로 승격. 인스펙터에 breadcrumb(region > ec2 > svcs > lingo) 표시.

---

## 6. row/grid 안 드래그 = reorder, free↔row 전환

### 공격 시나리오
- **S6-A**: auto 컨테이너 자식의 position은 파생값인데 드래그가 position을 쓰면 다음 컴파일에 튕겨 되돌아간다(고무줄 노드).
- **S6-B**: 드래그 중 형제를 라이브 reflow하면 300노드에서 프레임 드랍 + 인덱스 판정이 자기 자신의 reflow에 영향받는 진동.
- **S6-C**: free→row 전환 시 기존 좌표의 순서 해석이 모호. row→free 전환 시 자식들이 position이 없어 (0,0)에 뭉친다.

### 해결책
1. **스키마 불변식**: auto 컨테이너의 자식은 YAML에 `position`을 가질 수 **없다**(JSON Schema로 거부). 순서 = `children[]` 배열 인덱스 그 자체. AI가 "관계만 기계적으로 정의"하는 시나리오와 정확히 부합한다.
2. **드래그 = 삽입 인디케이터 방식**(라이브 reflow 금지): 드래그 중 노드는 커서를 따라가고, 주축 방향 형제 중점 비교로 삽입 인덱스를 계산해 **삽입선(placeholder line)** 만 표시. 드롭 시 `children.splice` 1 커맨드 → 컴파일이 재배치. 결정적이고 싸다(S6-B 해결).
3. **모드 전환(양방향 모두 undo 가능한 원자 커맨드)**:
   - free→row/column/grid: 현재 좌표를 읽기 순서로 정렬해 `children[]` 순서 확정(row: x→y, column: y→x, grid: y-major) 후 position 필드 **삭제**. 직전 free 좌표는 session에만 스냅샷(되돌리기 편의, doc은 깨끗하게).
   - row→free: 컴파일러가 계산해 둔 현재 위치를 각 자식 `position`으로 **실체화(materialize)**. 시각적 점프 0.
4. **컨테이너 간 드래그 통일 규칙**: 드롭 대상 컨테이너의 `layout.mode`가 해석을 결정 — free면 위치 드롭(§1), auto면 인덱스 드롭.

---

## 7. React Flow parentId 매핑의 함정 목록

### 공격 시나리오 → 대응 (표로 정리)

| # | 함정 | 증상 | 대응 |
|---|---|---|---|
| F1 | **배열 순서 제약**: 부모 노드가 자식보다 배열에서 앞서야 함 | reparent/undo 후 순서 깨지면 RF 에러·오렌더 | 어댑터가 매 커밋마다 topological 정렬(안정 정렬, 같은 depth는 doc 순서 유지) |
| F2 | **좌표계**: RF 자식 position은 부모 border-box 좌상단 기준. 우리 모델은 content-box 기준(§8) | 헤더/패딩만큼 자식이 어긋남 | 변환은 어댑터 한 곳에서만: `rfPos = docPos + contentOffset(parent)` |
| F3 | **measured 지연**: 크기 변경이 ResizeObserver 경유 다음 프레임 반영 → floating 엣지 1프레임 지터, React 19 + RF12 측정 버그(이미 StrictMode 제거로 우회 중) | 엣지가 (0,0)에서 뻗거나 접점 튐 | **엣지 계산에 `useInternalNode.measured`를 쓰지 않는다.** 컴파일된 절대 rect를 zustand 지오메트리 스토어로 공급, 커스텀 엣지는 그걸 구독. `updateNodeInternals` 핵 삭제 가능 |
| F4 | **컨테이너 크기 갱신 타이밍**: 자식 드래그 → 부모 auto 크기 갱신을 드래그 프레임마다 하면 doc 쓰기 폭풍 | 성능·undo 오염 | 드래그 중에는 렌더 전용 임시 bbox만 갱신(스토어), **doc 커밋은 dragStop 1회** |
| F5 | **`expandParent`/`extent` 의존** | §1 참조 | 사용 금지, 드롭 시점 reparent |
| F6 | **z-index 기본 동작**(선택 승격 등) | §5 참조 | 어댑터가 zIndex 전면 소유 |
| F7 | **성능 300+**: 전 노드 객체 재생성 시 전면 리렌더 | 팬/드래그 버벅임 | 노드/엣지 객체 참조 안정성 유지(`applyNodeChanges` 패턴), 커스텀 노드 `React.memo`, `nodeTypes/edgeTypes` 모듈 상수, 뷰 필터는 `hidden/className` 토글만. CSS blur/shadow 남용 금지. collapse는 노드 제거가 아닌 `hidden`(identity·undo 보존) |
| F8 | **핸들 의존**: 현재 hidden Handle + ConnectionMode.Loose 조합 | 측정 의존 재유입 | floating 엣지가 지오메트리 스토어를 쓰므로 Handle 자체가 불필요 — 제거 |

**핵심 처방**: RF 특이사항 전부를 `rf-adapter` 모듈 하나에 격리한다(`toRFNodes(compiled)`, `fromRFChange(change) → Command`). 코어 모델·레이아웃·프로젝션은 RF를 import하지 않는다 → 순수 함수 단위 테스트 + 에이전트 병렬 작업 경계.

---

## 8. 헤더/레이블 겹침 방지 — "규약이 아니라 좌표계로 해결"

### 공격 시나리오
- **S8-A**: 자식이 `y:0`에 놓이면 헤더와 겹침. "자식을 헤더 아래 두세요"는 규약일 뿐 AI가 YAML을 생성할 때 지켜지지 않는다.
- **S8-B**: 긴 레이블이 auto 폭보다 길어 넘치거나, 반대로 레이블이 컨테이너 폭을 조용히 4배로 늘린다.
- **S8-C**: 헤더를 밖에 다는(`outside`) 스타일이면 export 시 bbox 계산에서 레이블이 잘린다(현 `.glabel` 스타일이 이 부류).

### 해결책
**박스 해부학(anatomy)을 좌표계에 내장한다:**
```
border-box
 ├─ header band   : headerH = 0(없음) | 1줄 28px(+sublabel 시 가산) — header 설정에서 결정적으로 계산
 └─ content-box   : border-box − padding − headerH
```
- **자식 position은 항상 content-box 기준** → 헤더와 자식의 겹침이 **좌표계상 불가능**(S8-A는 규약이 아니라 구조로 소거). 헤더가 2줄로 늘면 contentOffset만 커지고 자식 상대좌표는 불변 — YAML diff 0.
- auto 폭: `w = max(childrenBBox.w + padX×2, headerMinW(label), minSize.w)`, 단 `maxAutoWidth`(기본 480) 초과분은 레이블 ellipsis + hover 툴팁(S8-B).
- `header.place: inside | border | outside`. `border`(AWS 스타일 절반 걸침)는 headerH/2만 예약, `outside`는 content 오프셋 0이지만 **export 경계 = border-box ∪ outside 레이블 rect**로 계산해야 함(S8-C — export 모듈 명세에 명기). **기본값은 `inside`** 권장(경계 계산 단순).

---

## 결론 A — 개선된 최종 박스 모델 명세

> [!warning] 이 스케치는 **계약이 아니다** — 아래 여러 항목이 이후 결정으로 폐기·변경됐다.
> `sizeMode` · `minSize` · `maxAutoWidth` 는 최종 스키마에 존재하지 않고, `header.place` 의 `border` 는 R14 가 폐기했으며(`inside | outside` 만), `type` 은 `variant` 로 흡수됐다. 계약의 정본은 **[[01-schema]] + [[00-DESIGN]] 의 R 결정표**이고, 코드상으로는 `packages/core/src/types.ts` 가 이긴다(그 파일 헤더가 그렇게 못 박아 두었다).
>
> 이 절에서 여전히 유효한 것은 **박스 모델의 계산 구조**다 — post-order 1-pass 사이징, content-box 정의(§아래), 크기는 위로·위치는 아래로 흐른다는 불변식.

```yaml
# ── Node (재귀) ──
id: string                 # 전역 유일, ^[a-z0-9][a-z0-9_-]*$
type?: string              # 시맨틱 힌트 (ec2, rds, service …) → icon/variant 기본값 유도
variant?: string           # 스타일 프리셋 키
label?: string
sublabel?: string
icon?: string
badges?: string[]
endpoint?: string
header?: { place: inside|border|outside = inside, align: start|center = start }
size?: { w: number, h: number }   # 리프: 선택(없으면 프리셋+레이블 폭 계산). 컨테이너: sizeMode=fixed 일 때만 허용
sizeMode?: auto|fixed = auto      # 컨테이너 전용
minSize?: { w, h }
maxAutoWidth?: number = 480
layout?:                          # 있으면 컨테이너 규칙 적용 (children 있고 layout 없으면 free 기본)
  mode: free|row|column|grid = free
  gap?: number = 16
  padding?: number|{top,right,bottom,left} = 20   # ← 문서 표기. 내부 계산은 {t,r,b,l}
  align?: start|center|end        # 교차축
  justify?: start|center|end|space-between
  cols?: number                   # grid 전용
children?: Node[]
position?: { x, y }        # 부모 content-box 상대. 부모가 auto 모드면 스키마 위반(금지).
                           # free 부모인데 없으면 → ELK layered 초기 배치가 채운 뒤 materialize

# ── Edge (노드와 분리, 최상위 배열) ──
id?: string                # 없으면 (from,to,kind,순번) 파생
from: string               # 노드 id (경로 아님 — id 전역 유일이므로)
to: string
kind: string               # KIND 레지스트리 키 (색/대시/화살표)
tag?: string[]             # 뷰 필터용
label?: string
dir?: forward|both = forward

# ── View (doc 내 큐레이션 — AI 저작 대상) ──
views:
  - id, label
    filter?: { kinds?: [], tags?: [], nodes?: [] }
    collapsed?: [nodeId]
    hidden?: [nodeId]
    focus?: [nodeId]       # 나머지 dim

# ── Session (별도 .arch.local.yaml / localStorage — gitignore) ──
collapsedIds, hiddenIds, viewport, lastFreeLayoutSnapshots
```

제안 모델 대비 변경점 요약: ① `position`을 auto 컨테이너에서 스키마 금지 ② `sizeMode` 분리(size 필드 오버로딩 제거) ③ header band를 좌표계에 편입 ④ collapse 필드를 노드에서 제거하고 view/session으로 이동 ⑤ `dir` 추가(병합 규칙 명확화) ⑥ `maxAutoWidth`·`minSize`로 auto 크기 폭주 방지.

## 결론 B — 구현 불변식 (invariants)

| # | 불변식 | 지키는 곳 |
|---|---|---|
| I1 | 노드는 트리: 부모 ≤1, 사이클 금지, id 전역 유일 | JSON Schema + reparent 커맨드 |
| I2 | auto 컨테이너의 자식은 `position` 없음; free 컨테이너의 가시 자식은 컴파일 후 항상 position 보유(ELK가 채움) | Schema + 컴파일러 |
| I3 | 자식 좌표는 부모 **content-box** 기준이며 free에서 항상 ≥ 0; 음수 발생 시 re-base는 원자 트랜잭션 1개 | 커맨드 계층 |
| I4 | 사이징 = post-order 1-pass 순수 함수. **DOM/ResizeObserver 측정에 의존 금지** | layout 모듈 |
| I5 | `compile(doc, viewState)`는 결정론적·멱등 — 같은 입력이면 바이트 단위 같은 지오메트리 | layout 모듈 테스트 |
| I6 | 렌더 지오메트리(절대 rect)는 컴파일 산출물. RF `measured`를 엣지·히트테스트에 사용 금지 | rf-adapter, FloatingEdge |
| I7 | collapse/뷰/포커스는 doc 엣지·노드를 절대 수정하지 않음 — 렌더 프로젝션만 변경 | projection 모듈 |
| I8 | 렌더 엣지 병합 키 = `(repFrom, repTo, kind)`, 방향 보존; `repFrom == repTo`는 렌더 제외; `count`·`sources` 보존 | projection 모듈 |
| I9 | 조상↔자손 간 doc 엣지 금지 (lint error) | validator |
| I10 | RF nodes 배열은 항상 부모 선행 topological 순서; reparent/undo 직후 재정렬 | rf-adapter |
| I11 | 자동 겹침 해소 없음 — 겹침은 lint 경고, 해소는 명시적 명령(undo 1단위)으로만 | 커맨드 계층 |
| I12 | 인터랙티브 collapse는 session에 기록; doc 승격은 "뷰로 저장" 명시 액션으로만 | 상태 계층 |
| I13 | 드래그 중 doc 쓰기 금지 — dragStop에서 커맨드 1개 커밋(라이브 표시는 스토어 임시값) | rf-adapter |
| I14 | 모든 doc 변경은 Command(undoable) 경유; YAML 직렬화는 키 순서·포맷 안정(diff 최소화, 주석 보존 — `yaml` CST 라운드트립) | io 모듈 |
| I15 | 헤더 밴드는 content-box에서 제외 — 헤더/자식 겹침은 좌표계상 불가능; `outside` 헤더는 export 경계에 포함 | layout + export |
| I16 | 커널 모듈(model/layout/projection/validator)은 React·RF를 import하지 않는다 — 헤드리스 테스트·CLI export 가능 | 패키지 경계 |

이 불변식 I1–I16과 파이프라인 5단계 경계가 곧 병렬 작업 분할선이다: `model+schema`(I1–I3), `layout`(I4–I6, I15), `projection`(I7–I9), `rf-adapter`(I10, I13, F1–F8), `commands+io`(I11–I14)를 서로 다른 에이전트가 순수 함수 계약만 맞추면 충돌 없이 구현할 수 있다.
