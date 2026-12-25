---
tags: [project/archflow, category/guide, type/reference]
created: 2026-08-06
updated: 2026-08-06
status: active
type: guide
summary: archflow `.arch.yaml` 문법 레퍼런스 — 필드별 예시 중심. 스펙(01-schema)이 아니라 쓰는 사람용.
---

# archflow YAML 쓰는 법

`.arch.yaml` 한 장이 다이어그램 하나입니다. **좌표를 안 써도 됩니다** — 관계만 적으면 배치는
엔진(ELK)이 합니다.

> 이 문서는 **읽고 쓰는 사람**을 위한 것입니다.
> 규범 계약은 [`docs/design/01-schema.md`](../design/01-schema.md), 기계 검증은
> [`schema/archflow.schema.json`](../../schema/archflow.schema.json),
> 에이전트 편집 규칙은 [`AGENTS.md`](../../AGENTS.md) 를 보세요.
> 에디터 조작법은 [`editing.md`](editing.md) 입니다.

---

## 1. 가장 작은 문서

```yaml
version: 1
nodes:
  - {id: api, label: API 서버}
```

필수는 `version` 과 `nodes` 뿐이고, 노드는 `id` 만 필수입니다.

조금 더 실용적인 최소 예:

```yaml
version: 1
nodes:
  - {id: user, label: 사용자, variant: external}
  - {id: api,  label: API 서버}
  - {id: db,   label: PostgreSQL, icon: aws/rds}
edges:
  - "user -> api : http"
  - "api -> db : data"
```

---

## 2. 노드

### 자주 쓰는 필드

```yaml
- id: crm                      # 필수. 소문자로 시작, 소문자·숫자·_·- 만. 전역 유일
  label: crm                   # 화면에 크게
  sublabel: CRM (FastAPI)       # 라벨 아래 작게
  endpoint: /auth/session # 맨 아래 모노스페이스 한 줄
  variant: service              # 스타일 프리셋 이름
  icon: docker                  # 아이콘 (팩 키 또는 별칭)
  tags: [core, auth]            # 뷰 필터가 보는 값. 문자열 하나도 됩니다
  notes: 세션 검증 담당            # 문서용 메모(화면에 안 나옴)
  href: https://wiki/crm       # export 한 SVG/HTML 에서 클릭 링크
```

### 중첩 — 컨테이너

`children` 을 주면 컨테이너가 됩니다. 깊이 제한은 없습니다.

```yaml
- id: cloud
  label: AWS 운영망
  variant: container
  children:
    - {id: rds, label: PostgreSQL, icon: aws/rds}
    - id: app-server
      label: 앱 서버 (EC2)
      children:
        - {id: nginx, label: nginx}
```

### 배치 — `layout`

컨테이너에만 의미가 있습니다.

```yaml
layout:
  mode: row        # free(기본) | row | column | grid
  gap: 16          # 자식 간격. {x: 16, y: 24} 로 축별 지정도 됩니다
  padding: 16      # 안쪽 여백. {top, right, bottom, left} 도 됩니다
  align: start     # 교차축 정렬: start | center | end | stretch
  justify: start   # 주축 분배: start | center | end | space-between (크기 고정일 때만)
  cols: 3          # grid 에서 필수
```

| mode | 자식이 놓이는 방식 | 자식의 `position` |
|---|---|---|
| `free` (기본) | 좌표가 있으면 그 자리, 없으면 ELK 가 배치 | **쓴다** |
| `row` | 배열 순서대로 가로 | **무시**(`W303`) |
| `column` | 배열 순서대로 세로 | **무시** |
| `grid` | `cols` 개씩 줄바꿈 | **무시** |

> [!tip] `row`/`column`/`grid` 에서는 **배열 순서가 곧 화면 순서**입니다. 순서를 바꾸려면 좌표가
> 아니라 배열에서 항목을 옮기세요.

### 좌표·크기 — 보통 안 씁니다

```yaml
position: {x: 280, y: 20}   # [280, 20] 로도 씁니다 (둘 다 유효, 표기는 보존됩니다)
size: {w: 200, h: 120}      # [200, 120] 또는 "auto"(기본)
```

**직접 쓸 일은 거의 없습니다.** 없으면 자동 배치되고, 에디터에서 드래그하면 자동으로 기록됩니다.
자동으로 되돌리려면 그 줄을 지우거나 인스펙터의 `자동배치로` 를 누르면 됩니다.

### 접기

```yaml
collapsed: true    # 자식을 숨기고 작은 카드로 (문서에 저장되는 기본값)
```

에디터에서 `Mod+.` 로 접는 것은 **세션 상태**라 파일에 안 써집니다. 위 필드는 "문서가 정한 기본값" 입니다.

---

## 3. 엣지

### 문자열 단축 표기 (권장)

```yaml
edges:
  - "user -> api : http"
  - "api <-> cache : data"
  - "api -- legacy"
  - "svcs -> rds : data #core | 세션 조회"
```

문법: `<from> <화살표> <to> [: kind] [#tag ...] [| label]`

| 부분 | 뜻 |
|---|---|
| `->` | 단방향 (기본) |
| `<->` | 양방향 — 양끝에 화살표 |
| `--` | 화살표 없음 |
| `: kind` | 선 스타일 이름. 생략하면 `default` |
| `#tag` | 태그. 여러 개 가능. 뷰 필터가 봅니다 |
| `\| label` | 이후 전부가 선 위 라벨 |

> [!warning] **따옴표가 필수입니다.**
> `- api -> db : data` (따옴표 없음)는 YAML 이 `:` 를 매핑으로 읽어 완전히 다른 뜻이 됩니다.
> `#tag` 는 주석으로 잘려 나갑니다. 화살표 앞뒤에는 **공백**이 있어야 합니다.

### 객체 표기

문자열로 표현할 수 없는 것이 필요할 때만 씁니다.

```yaml
edges:
  - from: api
    to: db
    kind: data
    label: 세션 조회
    fromSide: right      # auto(기본) | top | right | bottom | left
    toSide: left
    routing: orthogonal  # orthogonal(기본) | straight | bezier
    waypoints: [[300, 200], [300, 400]]   # 손으로 잡은 경유점(절대좌표)
```

에디터에서 문자열 엣지에 이런 값을 주면 **그 엣지만** 객체로 승격되고, 다시 지우면 문자열로 돌아옵니다.

> [!note] `waypoints` 는 **양 끝 노드에 좌표가 있을 때만** 유효합니다. 자동 배치되는 노드는
> 재배치될 때마다 경유점이 어긋나므로 무시되고 `W308` 이 뜹니다. 에디터에서 경유점을 만들면
> 필요한 좌표를 자동으로 함께 고정해 줍니다.

### 컨테이너를 끝점으로

컨테이너 id 를 `from`/`to` 에 그대로 쓸 수 있습니다. 선이 박스 테두리에 붙습니다.
**단, 조상과 자손을 잇는 것은 안 됩니다**(`E211`) — 포함 관계에는 선을 그릴 자리가 없습니다.

---

## 4. 선 스타일 — `kinds`

```yaml
kinds:
  http:  {label: HTTP,   color: "#2563eb"}
  data:  {label: DB 연결, color: "#059669", dash: dashed}
  auth:  {label: 세션 인증, color: "#dc2626", width: 2, animated: true}
```

| 필드 | 값 |
|---|---|
| `label` | 범례·인스펙터에 보이는 이름 |
| `color` | CSS 색 문자열 |
| `dash` | `solid` · `dashed` · `dotted` 등 |
| `width` | 선 두께 |
| `arrowStart` / `arrowEnd` | 화살촉 모양 |
| `routing` | 이 kind 의 기본 경로 방식 |
| `animated` | 흐름 애니메이션 |

내장 kind 는 `default` 하나뿐입니다 — 나머지는 문서가 정의합니다. 선언하지 않은 kind 를 쓰면 `E203`.

---

## 5. 박스 스타일 — `variants`

```yaml
variants:
  ec2:     {extends: container, stroke: "#f59e0b"}
  service: {icon: docker}
  aws:     {stroke: "#ff9900"}
```

내장 variant 넷이 있습니다:

| 이름 | 쓰임 |
|---|---|
| `default` | 기본 박스 |
| `container` | 컨테이너용 — 반투명 배경 + 머리글 배경 |
| `band` | 옅은 띠 — 영역 구분용 |
| `external` | 점선 테두리 — 외부 시스템 |

`extends` 로 상속합니다(순환은 `E210`). 쓸 수 있는 키: `fill` `stroke` `strokeWidth` `strokeDash`
`radius` `textColor` `subColor` `headerFill` `opacity` `shadow` `icon` `defaultSize`.

---

## 6. 뷰 — 같은 그림을 여러 관점으로

```yaml
views:
  - {id: auth-view, label: 인증, match: {kinds: [auth]}, default: true}
  - id: bedrock-view
    label: Bedrock 경로
    match: {tags: [bedrock]}
    focus: highlight       # normal | highlight
    others: dim            # dim(기본) | hide
  - id: overview
    label: 조감도
    match: {}                       # 전부 포커스
    collapse: [llm-path, svcs]      # 이 뷰에서 접어 둘 컨테이너
```

| 필드 | 뜻 |
|---|---|
| `match` | 무엇을 고를지 — `kinds` · `tags` · `nodes` · `variants`, `mode: any`(기본)\|`all` |
| `others` | 고르지 않은 것을 `dim`(흐리게, 기본) 또는 `hide`(숨김) |
| `focus` | 고른 것을 `highlight` 로 강조 |
| `collapse` / `expand` | 이 뷰에서만 접거나 펼칠 컨테이너 |
| `default: true` | 문서를 열 때 이 뷰로 시작 (하나만, `E208`) |

> `id: all` 은 **예약어**입니다(`E207`) — 툴바의 `전체` 가 그 자리입니다.

---

## 7. 문서 기본값

```yaml
defaults:
  layout: {direction: RIGHT, nodeSpacing: 48, layerSpacing: 80}
  node:   {variant: default}
  edge:   {kind: default, routing: orthogonal, bundle: true}
```

`direction` 은 자동 배치의 흐름 방향입니다 — `RIGHT`(기본) · `DOWN` · `LEFT` · `UP`.

`edge.bundle`(기본 `true`)은 **들어오는 선 합치기**입니다. 같은 목적지로 들어오는 같은 종류의 선 가운데
출발 상자가 목적지의 같은 쪽에 모여 있는 것들을 상자 바로 앞의 합류점에서 한 줄기로 모아, 화살촉
하나로 들여보냅니다. 엣지는 여전히 하나씩이라 선택·라벨은 그대로이고, 라벨은 합류점 앞 갈래 위에
놓입니다. 다음 경우에는 합치지 않습니다.

- `routing` 이 `orthogonal` 이 아니거나 `waypoints` 가 있는 선
- 종류·스타일이 다르거나 뷰에서 흐림·강조 상태가 다른 선
- 합친 갈래가 다른 상자를 지나거나, 다른 선이나 출발 상자 테두리와 겹쳐 흐르는 선
- 합친 그림이 다른 선과 더 많이 교차하는 경우

모양이 마음에 들지 않으면 `bundle: false` 로 끕니다.

---

## 8. 아이콘

```yaml
icons:
  aliases: {rds: aws/rds, apigw: aws/apigw}   # 짧은 이름 → 팩 키
  autoById: true                              # id 로 아이콘 추론
nodes:
  - {id: db, icon: rds}       # 별칭
  - {id: q,  icon: aws/sqs}   # 팩 키 직접
```

`icons.inline` 은 스키마에 있지만 **아직 소비되지 않습니다**(`W309`).

---

## 9. 주석과 앵커

주석은 **바이트 단위로 보존됩니다** — 에디터에서 드래그·편집해도 사라지지 않습니다.

```yaml
nodes:
  # ── 외부 ────────────────────────
  - {id: user, label: 사용자}       # 로그인 진입점
```

YAML 앵커도 쓸 수 있습니다:

```yaml
x-common: &svc {variant: service, tags: [core]}
nodes:
  - {id: a, label: A, <<: *svc}
```

> [!warning] 항목 **전체**를 별칭으로 쓰는 형태(`nodes: [*tpl]`)는 유효하지만, 에디터가 그 노드의
> 좌표를 고칠 수 없습니다. 에디터에서 그 노드를 드래그할 계획이면 풀어서 쓰세요.

---

## 10. 검증

```bash
npm run cli -- validate my.arch.yaml
npm run cli -- validate my.arch.yaml --json      # 스크립트용
npm run cli -- validate my.arch.yaml --strict    # 경고도 실패로
```

에디터를 쓰고 있다면 상태바 가운데가 실시간으로 `✓ Schema valid` 또는 `N warnings · M errors` 을 보여주고,
클릭하면 문제 목록에서 해당 줄로 점프합니다.

자주 만나는 것:

| 코드 | 무슨 뜻인가 | 어떻게 고치나 |
|---|---|---|
| `E106` | 엣지 문자열 문법 오류 | 화살표 앞뒤 공백, 따옴표 확인 |
| `E201` | 엣지가 없는 노드를 가리킴 | 오타 — 메시지의 did-you-mean 참고 |
| `E203` | 선언 안 한 kind 사용 | `kinds:` 에 추가 |
| `E211` | 조상과 자손을 이었다 | 그 엣지를 지우거나 한쪽을 밖으로 |
| `W303` | `row`/`column`/`grid` 자식에 좌표 | 그 좌표를 지우세요 — 어차피 무시됩니다 |
| `W308` | 자동 배치 노드에 경유점 | 그 노드에 `position` 을 주거나 경유점을 지우세요 |

전체 목록은 [`AGENTS.md` §6](../../AGENTS.md) 또는 [`01-schema.md` §8.3](../design/01-schema.md).

---

## Related Documents

- [[editing]] — 에디터 조작법(제스처·단축키·자동배치 모델)
- [[01-schema]] — 규범 스펙(구현 계약)
- [[05-ai-bridge]] — 에이전트 연동 설계
