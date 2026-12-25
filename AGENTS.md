# archflow `*.arch.yaml` — 에이전트 편집 계약

이 저장소(또는 다이어그램을 담은 저장소)의 `*.arch.yaml` 은 **archflow 다이어그램의 정본**입니다.
사람은 에디터 UI 로, 에이전트는 이 파일을 직접 고쳐서 같은 문서를 저작합니다.

> 이 문서는 **에이전트·스크립트가 읽는 계약**입니다. 사람이 읽을 문법 설명은
> [`docs/guide/yaml.md`](docs/guide/yaml.md), 에디터 사용법은
> [`docs/guide/editing.md`](docs/guide/editing.md) 에 있습니다.
> 기계 검증용 정본은 [`schema/archflow.schema.json`](schema/archflow.schema.json) 입니다.

---

## 0. 편집 루프 (반드시 이대로)

```bash
# 1) 편집한다
# 2) 확인한다 — 검증 + 자동 배치 + 레이아웃 품질 진단(W4xx) + 렌더 이미지
archflow check path/to/diagram.arch.yaml --json --png /tmp/diagram.png
# 3) 에러(E)가 0 이 되고, 남은 W4xx 가 의도한 것뿐일 때까지 1)~2) 를 반복한다
```

- `archflow` 는 어느 디렉터리에서나 실행됩니다(`bin/archflow`, `~/.local/bin` 에 링크). 저장소 안에서는
  `npm run cli -- check …` 도 같습니다.
- **PNG 를 이미지로 열어 보세요.** W4xx 는 계산할 수 있는 결함(넘침·관통·교차·겹침)만 잡습니다. 읽는
  순서나 빽빽함은 그림을 봐야 압니다.
- 문법만 빠르게 보려면 `archflow validate <file> [--json] [--strict]`(배치 없이, 동기).
- MCP 서버가 연결돼 있으면 `diagram_render` 가 같은 일을 하고 PNG 를 직접 돌려줍니다([`docs/guide/mcp.md`](docs/guide/mcp.md)).

`--json` 출력의 각 진단은 `{ code, severity, message, path, hint? }` 입니다. `path` 는 문서 루트에서의
JSON 포인터 경로(배열 인덱스는 **원문 배열 기준**)입니다. 코드 목록은 아래 §6. **W4xx 는 `hint` 를
따라 고치세요** — 좌표를 써서 고치는 것은 답이 아닙니다(§1).

**exit code**: `0` = 통과 · `1` = 에러 있음 · `2` = `--strict` 에서 경고 있음, 또는 사용법 오류.

---

## 1. 절대 규칙 — 좌표를 만들지 않는다

| | |
|---|---|
| ❌ **`position` / `size` 를 새로 쓰거나 계산하지 마세요.** | 좌표가 없으면 ELK 가 자동 배치합니다. 그것이 이 포맷의 기본값입니다. |
| ❌ **이미 있는 `position` / `size` 를 수정·삭제하지 마세요.** | 그 값은 **사람이 UI 로 배치한 결과**입니다. 노드 자체를 지우는 경우만 예외입니다. |
| ❌ **무관한 노드·키를 재정렬하지 마세요.** | 이 포맷은 키 순서·주석·인용 스타일을 바이트 단위로 보존합니다. diff 를 최소로 두세요. |
| ❌ **주석을 지우지 마세요.** | 주석은 사람이 남긴 맥락입니다. |
| ✅ **구조·의미만 고치세요.** | 노드 추가/삭제, 계층 변경, 엣지, 라벨, `tags`, `kinds`, `views`. |

> [!warning] 좌표는 왜 사람 소유인가
> 이 도구는 자동 배치와 수동 배치를 **레벨 단위로** 섞습니다. 어떤 컨테이너의 자식들에 좌표가 하나도
> 없으면 그 레벨은 전부 자동 배치이고, 사람이 그 안에서 한 번이라도 드래그하면 그 레벨이 통째로
> 수동으로 전환됩니다(에디터가 형제 좌표를 함께 기록합니다). 에이전트가 좌표를 하나 써 넣으면 그
> 레벨의 자동 배치가 **의도치 않게 깨집니다**.

---

## 2. 최소 유효 문서

```yaml
version: 1
nodes:
  - {id: api, label: API 서버}
```

`version` 과 `nodes` 만 필수입니다. 노드는 `id` 만 필수입니다.

---

## 3. 자주 하는 편집

### 노드 추가

의미상 맞는 컨테이너의 `children` 배열에, **보이길 원하는 순서 위치**에 넣습니다.
배열 순서가 곧 `row`/`column`/`grid` 배치 순서이고, `free`/자동 배치에서도 ELK 의 타이브레이크입니다.

```yaml
nodes:
  - id: zone-a
    label: Zone A
    layout: {mode: row, gap: 16}
    children:
      - {id: api, label: API 서버}
      - {id: db,  label: PostgreSQL, icon: aws/rds}   # ← 여기 추가
```

### 엣지 추가

`edges:` 배열 끝에 **따옴표로 감싼 한 줄**을 넣습니다.

```yaml
edges:
  - "api -> db : data"
  - "user -> api : http #core | 로그인 요청"
```

문법: `<from> <화살표> <to> [: kind] [#tag ...] [| label]`

| 요소 | 규칙 |
|---|---|
| 화살표 | `->` (단방향) · `<->` (양방향) · `--` (화살표 없음). **앞뒤 공백 필수** |
| `: kind` | 최상위 `kinds:` 에 선언된 것만. 생략하면 `default` |
| `#tag` | 여러 개 가능. 뷰 필터(`match.tags`)가 이 값을 봅니다 |
| `\| label` | 이후 전부가 라벨 |

> [!important] **따옴표가 필수입니다.** `- api -> db : data` 처럼 쓰면 YAML 이 `:` 를 매핑 구분자로
> 읽어 다른 뜻이 됩니다. `#tag` 가 있으면 주석으로 잘려 나갑니다.

표현할 수 없는 것(`waypoints`, `fromSide`, `style` 등)이 필요하면 객체 형식으로 씁니다:

```yaml
edges:
  - {from: api, to: db, kind: data, fromSide: right}
```

### 노드 삭제

그 노드와 **자손 전부**, 그리고 그 노드를 참조하는 **엣지 전부**를 함께 지웁니다.
`views[].match.nodes` / `collapse` / `expand` 에 남은 참조도 지웁니다(안 지우면 `E205`).

### 계층 변경

`children` 배열 사이에서 항목을 옮깁니다. **그 노드에 `position` 이 있으면 함께 지우세요** — 좌표는
부모 기준 상대값이라 부모가 바뀌면 다른 자리를 뜻합니다.

---

## 4. 스키마 요약

전체 필드표는 [`docs/guide/yaml.md`](docs/guide/yaml.md), 기계 검증은 JSON Schema 를 쓰세요.

```
루트          version* · nodes* · meta · defaults · kinds · variants · icons · theme · edges · views
node          id* · label · sublabel · variant · icon · endpoint · tags · href · notes
              position · size · z · header · layout · children · collapsed · style · badges · meta
edge          from* · to* · id · kind · tags · label · fromSide · toSide · waypoints · routing · style · meta
view          id* · label · default · match · others · focus · highlight · dimOpacity · collapse · expand · notes
layout        mode(free|row|column|grid) · gap · padding · align · justify · cols
```

- **id 패턴**: `^[a-z][a-z0-9_-]{0,63}$` — 소문자로 시작, 소문자·숫자·`_`·`-`. 전역 유일.
- **`view.id: all` 은 예약어**입니다(`E207`). `all` 은 암묵적인 전체 뷰입니다.
- **조상↔자손 엣지 금지**(`E211`) — 포함 관계에서는 선을 그릴 자리가 정의되지 않습니다.
- `grid` 모드는 `cols` 가 필요합니다.

---

## 5. 렌더되지 않는 필드 (쓰지 마세요)

값은 보존되지만 화면·export 에 나오지 않습니다(`W309`):

- `node.badges`
- `icons.inline`

---

## 6. 진단 코드

| 코드 | 뜻 |
|---|---|
| `E000` | YAML 파스 실패 |
| `E101` | 필수 필드 누락 |
| `E102` / `W102` | 알 수 없는 키 (유효 키 목록이 함께 옵니다) |
| `E103` | enum 위반 |
| `E104` | 타입 불일치 |
| `E105` | id 패턴 위반 |
| `E106` | EdgeString 문법 오류 |
| `E201` | 엣지의 `from`/`to` 가 없는 노드 |
| `E202` | 노드 id 중복 |
| `E203` / `E204` | 정의되지 않은 `kind` / `variant` 참조 |
| `E205` | 뷰가 참조하는 노드/kind/variant 없음 |
| `E206` | `from == to` (자기 자신 엣지) |
| `E207` | `view.id` 가 예약어 `all` |
| `E208` | `default: true` 인 뷰가 둘 이상 |
| `E210` | `variant.extends` 순환 |
| `E211` | 조상↔자손 엣지 |
| `W302` | 선언됐지만 아무도 안 쓰는 kind/variant |
| `W303` | `row`/`column`/`grid` 자식의 `position` — 무시됩니다 |
| `W304` | 리프 노드에 `layout`/`header` |
| `W305` | deprecated 필드 |
| `W307` | `view.collapse` 대상이 리프 |
| `W308` | 자동 배치가 자리를 정하는 엣지에 `waypoints` — 무시됩니다 |
| `W309` | 선언만 되고 렌더되지 않는 필드 |
| `W401` | 리프 라벨이 상자보다 넓어 글자가 압축됩니다 |
| `W402` | 엣지가 다른 노드 상자를 관통합니다 |
| `W403` | 엣지끼리 교차합니다 (문서 전체 한 건) |
| `W404` | 엣지 라벨이 노드나 다른 엣지 라벨과 겹칩니다 |
| `W405` | 엣지에 라벨이 없습니다 |
| `W406` | 리프 상자가 너무 많습니다 (12개 초과) |
| `W407` | 조상·자손이 아닌 두 노드가 겹칩니다 (수동 좌표) |
| `W408` | row/column 순서 때문에 엣지가 형제를 건너뛰며 교차를 만듭니다 — hint 가 바꿀 순서나 `mode` 해제를 제안 |

---

## 7. 사람이 편집 중일 때

에디터가 열려 있으면 파일 변경을 감지해 자동으로 다시 읽습니다. 사람이 저장하지 않은 편집을 갖고
있으면 충돌 배너가 뜨고 사람이 셋 중 하나를 고릅니다(디스크 채택 / 내 편집 유지 / **좌표만 유지**).

"좌표만 유지" 는 **구조는 파일 쪽, 좌표는 에디터 쪽**을 취합니다. 그때 에이전트가 노드의 부모를
바꿨다면 그 노드의 좌표는 **버려집니다**(옛 부모 기준 값이라 새 부모에서 다른 자리를 뜻하므로).
즉 구조 변경은 안전하게 반영됩니다.
