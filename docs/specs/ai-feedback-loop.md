---
tags:
  - project/archflow
  - category/spec
  - feature/ai-bridge
  - feature/ai-bridge/feedback-loop
created: 2026-12-06
updated: 2026-12-06
status: completed
type: spec
summary: "AI가 그린 다이어그램을 스스로 확인하도록 archflow check(W4xx 레이아웃 진단)·헤드리스 PNG·라벨 자동 폭·MCP 서버(read/render/write/patch)·전역 bin·archflow 스킬·코퍼스 회귀를 추가"
---

# Spec: AI 피드백 루프 — AI가 자기 그림을 보고 고치게 한다

> Design: [[05-ai-bridge]] §3·§6 · 편집 계약: `AGENTS.md`

## 무엇을 만드는가

1. **`archflow check`**: 검증 + 배치 + **레이아웃 품질 진단(W4xx)** 을 한 번에 돌리고, `--png`로 렌더 이미지를 남긴다.
2. **헤드리스 PNG**: 브라우저 없이 SVG를 PNG로 바꾼다(`@resvg/resvg-js`). `export --png`도 생긴다.
3. **라벨 자동 폭**: 명시 크기가 없는 리프는 라벨에 맞춰 넓어진다(상한 있음).
4. **MCP 서버 `@archflow/mcp`**: `diagram_read`·`diagram_render`·`diagram_write`·`diagram_patch` 네 도구. 쓰기 도구는 좌표 보존 가드와 검증을 통과해야만 파일을 바꾼다.
5. **주변 정리**: 전역 `archflow` 명령, 전역 `archflow` 스킬, 코퍼스 회귀 스크립트와 프롬프트 목록.

## Goal

지금 AI는 `.arch.yaml`을 쓰고 `validate`로 문법만 확인한다. 라벨 넘침, 선이 상자를 관통함, 엣지 교차 같은 **보기의 결함은 사람이 그림을 열어야만** 드러난다. 이 스펙이 끝나면 AI는 다음 루프를 사람 없이 돈다.

```
AI가 YAML 작성 ─▶ archflow check --json --png out.png ─▶ W4xx 진단 + PNG 이미지
      ▲                                                        │
      └──────────────── 진단의 hint 와 이미지를 보고 수정 ◀──────┘
```

### 성공 기준

| # | 기준 | 판정 방법 |
|---|---|---|
| S1 | `archflow check <file> --json --png <out>`이 진단 JSON을 stdout에, PNG 파일을 디스크에 남긴다. 브라우저·dev 서버 없이 동작한다 | CLI e2e 테스트 + 수동 실행 |
| S2 | PNG에서 한글 라벨이 두부(□) 없이 보인다 | 수동: 생성한 PNG를 Read 도구로 열어 확인 |
| S3 | 아래 "W4xx 진단 표"의 각 코드에 대해, 그 결함을 일부러 넣은 픽스처가 해당 코드를 내고, 결함이 없는 픽스처는 내지 않는다 | 단위 테스트 |
| S4 | `size`·`defaultSize`를 지정하지 않은 리프에서 라벨 `"Amazon Bedrock Runtime"`이 압축(`textLength`) 없이 렌더된다 | 단위 테스트(SVG에 해당 라벨의 `textLength` 없음) |
| S5 | MCP `diagram_write`·`diagram_patch`가 기존 `position`/`size`를 바꾸거나 새로 만드는 입력을 거부하고, 이때 파일 바이트가 그대로다 | 단위 테스트 |
| S6 | MCP `diagram_patch`로 노드를 지우면 그 노드·자손을 참조하는 엣지와 뷰 참조가 함께 지워지고 결과가 검증을 통과한다 | 단위 테스트 |
| S7 | CRLF 파일에 `diagram_patch`/`diagram_write`를 적용해도 결과가 CRLF로 유지된다(#43 해소) | 단위 테스트 |
| S8 | 어느 디렉터리에서든 `archflow check <상대경로>`가 동작한다 | 수동 실행 |
| S9 | `npm run eval:corpus -- <디렉터리...>`가 파일별 W4xx 개수 표를 내고, 기준선과 달라진 파일을 표시한다 | 수동 실행 |
| S10 | `npm run verify`가 통과한다 | CI 명령 |

### 하지 않는 것

- 의미 단위 patch를 위한 새 op 추가. MCP는 기존 `DocPatchOp`만 노출한다.
- 엣지 라우팅·배치 알고리즘 자체의 개선. W4xx는 **알려 줄 뿐** 고치지 않는다.
- 스튜디오 UI 변경(진단 패널에 W4xx 표시 등). W4xx는 CLI·MCP에서만 계산한다.
- 에이전트를 자동으로 돌려 점수를 매기는 평가 하네스. 프롬프트 목록은 사람이 돌린다.
- `Severity`에 `info` 추가. W4xx도 `warning`이다.
- `badges`·`icons.inline` 렌더(W309 대상) 구현.

## 용어

| 용어 | 뜻 |
|---|---|
| **check** | `archflow check` 명령. validate → resolve → layout → route → compile → lint 순서로 돈다 |
| **lint** | Scene을 입력으로 W4xx 진단을 계산하는 순수 함수 `lintScene` |
| **가시 노드/엣지** | Scene에서 `hidden === false`인 것 |
| **리프 상자** | 가시 노드 가운데 `isContainer === false`이거나 `collapsed === true`인 것 |
| **좌표 필드** | 노드의 `position`·`size`. 엣지의 `waypoints`는 포함하지 않는다 |
| **좌표 가드** | MCP 쓰기 도구가 적용 전에 좌표 필드 변경을 검사하는 단계 |

## Design

### 상수 (이 표가 유일한 정의다)

| 이름 | 값 | 근거 |
|---|---|---|
| `AUTO_WIDTH_MAX` | 320 | 기본 폭 160의 2배. 이보다 긴 라벨은 압축으로 넘기고 W401로 알린다 |
| `NODE_PAD` | 10 (`packages/core/src/text.ts`) | 렌더의 리프 가용 폭이 `w - NODE_PAD*2`다. 자동 폭과 W401이 같은 식을 써야 S4가 성립한다 |
| `LINT_RECT_INSET` | 2 | 선이 상자 테두리를 스치는 경우를 관통으로 보지 않는다 |
| `LINT_MAX_LEAVES` | 12 | visuals.md의 "상자 일곱 개 안팎"에 여유를 둔 값 |
| `LINT_MAX_LIST` | 10 | 한 진단 메시지에 나열하는 최대 항목 수 |
| `PNG_SCALE` | 2 | export PNG(`packages/export/src/png.ts`)의 기본값과 같다 |

### 1. 라벨 폭 어림을 core로 옮긴다

- `estimateTextWidth(s, fontSize)`·`NODE_PAD`·`ICON_SIZE`를 `packages/core/src/text.ts`(신규)로 옮기고 core `index.ts`에서 내보낸다. export의 `util.ts`는 이 셋을 재노출한다. 어림식은 바꾸지 않는다(굵기 무시). 그래서 export 스냅숏은 바뀌지 않는다.

### 2. 라벨 자동 폭 (core `resolve`)

**규칙**: 노드가 리프이고 `size`가 없으면, 그 노드의 `effectiveStyle.defaultSize.w`를 다음 값으로 정한다.

```
need = max(estimateTextWidth(label, fontSize), estimateTextWidth(sublabel ?? "", fontSize - 2)) + NODE_PAD * 2
w    = clamp(ceil(need / 8) * 8, variantDefaultW, max(variantDefaultW, AUTO_WIDTH_MAX))
```

- `variantDefaultW`는 variant 체인이 정한 기존 `defaultSize.w`(기본 160)다. **자동 폭은 넓히기만 하고 줄이지 않는다.**
- 8의 배수로 올려 격자에 맞춘다. 높이는 바꾸지 않는다.
- collapsed 컨테이너의 카드도 같은 규칙을 쓴다(`scene/nodes.ts`가 `defaultSize`를 읽으므로 resolve에서 정하면 따라온다).
- `fontSize`는 `doc.theme.fontSize ?? DEFAULT_THEME.fontSize`다.

**시나리오**

| 입력 | 결과 |
|---|---|
| `{id: a, label: API}` | w = 160 (라벨이 짧아 기본값 유지) |
| `{id: b, label: Amazon Bedrock Runtime}` | w = 160보다 큰 8의 배수, SVG에 이 라벨의 `textLength` 없음 |
| `{id: c, label: <영문 80자>}` | w = 320, SVG에 `textLength` 있음, check가 W401을 낸다 |
| `{id: d, label: 긴 라벨, size: {w: 120, h: 60}}` | w = 120 그대로(명시 크기 우선) |
| variant `wide: {defaultSize: {w: 240, h: 84}}` + 짧은 라벨 | w = 240 (줄이지 않는다) |

> [!warning] 기존 그림이 바뀐다
> 긴 라벨을 가진 리프가 넓어지므로 layout·export 골든 스냅숏과 `docs/work/diagrams/`의 기존 렌더가 바뀐다. 스냅숏 갱신은 이 변경과 같은 커밋에 넣고, 바뀐 스냅숏의 노드가 **넓어지기만** 했는지 확인한다.

### 3. 레이아웃 품질 진단 `lintScene` (`packages/scene/src/lint.ts`)

```ts
export interface LintContext {
  /** 노드 id → 문서 JSON 포인터 경로. 없으면 [] */
  nodePath(id: NodeId): (string | number)[];
  /** 원본 엣지 id → 문서 JSON 포인터 경로. 없으면 [] */
  edgePath(id: EdgeId): (string | number)[];
  fontSize: number;
}
export function lintScene(scene: Scene, ctx: LintContext): Diagnostic[];
```

- 순수 함수다. 같은 입력이면 같은 순서의 같은 배열을 낸다(코드 → 경로 순으로 정렬).
- 가시 노드·엣지만 본다. 승격·병합된 엣지(`mergedCount > 1`)는 하나로 센다. 경로는 `sources[0]`을 쓴다.
- 경로 계산기(`nodePath`·`edgePath`)는 check 쪽이 문서에서 만든다. 원문 배열 기준 인덱스다(AGENTS.md §0과 같은 규약).

#### W4xx 진단 표

| 코드 | 판정 | 대상 경로 | message 예 | hint |
|---|---|---|---|---|
| `W401` | 헤더 없는 리프 상자의 라벨(또는 sublabel) 어림 폭이 `rect.w - NODE_PAD*2`를 넘는다(= svg.ts `text()`가 `textLength`를 붙인다) | 노드 | `라벨 "…"이 상자 폭보다 37% 넓어 글자가 압축됩니다` | `라벨을 줄이거나 defaultSize가 큰 variant를 쓰세요` |
| `W402` | 엣지 폴리라인의 선분이 리프 상자 내부(`LINT_RECT_INSET`만큼 줄인 사각형)를 지난다. 그 엣지의 from/to 자신과 그 조상은 제외 | 엣지 | `엣지 api -> db 가 노드 cache 를 관통합니다` | `fromSide/toSide를 지정하거나 노드 순서·계층을 바꾸세요` |
| `W403` | 서로 다른 두 엣지의 선분이 끝점이 아닌 곳에서 교차한다. 문서 전체에 한 건으로 낸다 | `["edges"]` | `엣지 교차 4곳: a->b × c->d, …` (최대 `LINT_MAX_LIST`쌍) | `교차하는 엣지의 끝점 노드를 같은 컨테이너로 묶으세요(최상위 노드 순서만 바꾸면 레이어가 그대로라 대개 효과가 없습니다)` |
| `W404` | 엣지 라벨 상자(svg.ts가 그리는 배경 사각형과 같은 식)가 리프 상자나 다른 엣지 라벨 상자와 겹친다 | 엣지 | `엣지 라벨 "…"이 노드 db 와 겹칩니다` | `라벨을 줄이거나 layerSpacing을 늘리세요` |
| `W405` | 엣지에 라벨이 없다 | 엣지 | `엣지 a -> b 에 라벨이 없습니다` | `무엇이 흐르는지 \| 라벨로 적으세요` |
| `W406` | 리프 상자 수가 `LINT_MAX_LEAVES`를 넘는다 | `["nodes"]` | `리프 상자 17개 — 한 그림에 너무 많습니다` | `컨테이너로 묶거나 views로 나누세요` |
| `W407` | 조상·자손 관계가 아닌 두 노드의 사각형이 겹친다(수동 좌표가 원인) | 나중 노드 | `노드 b 가 노드 a 와 겹칩니다` | `에디터에서 위치를 다시 잡으세요(좌표는 사람 소유)` |
| `W408` | `layout.mode`가 row/column인 컨테이너에서, 형제로 끌어올린 엣지가 다른 형제를 건너뛰고(배열 위치 차 2 이상) 그 엣지들에 걸린 교차가 `LINT_FIXED_ORDER_MIN_CROSSINGS`(2)곳 이상이다. 모델이 필요해 `LintContext.model`이 있을 때만 낸다 | 그 컨테이너의 `layout` | `flow 의 row 순서 때문에 엣지 4개가 형제를 건너뜁니다: server ↔ ext ×4(data 건너뜀)` | 건너뛰는 엣지가 0개가 되는 순서가 있으면 그 순서(흐름을 거스르는 엣지가 가장 적은 것), 없으면 row 는 `mode` 해제, column 은 경고를 내지 않는다(단계를 쌓은 세로 그림은 mode 를 풀면 교차가 줄어도 읽기 나빠졌다 — 실측 3건). 둘 다 "(순서가 계층·단계를 뜻하면 그대로 두세요)"를 붙인다 |

- 선분 교차·관통 판정은 축 정렬 직교 폴리라인을 전제로 하되, 대각 선분이 와도 일반 선분 교차식으로 올바르게 동작해야 한다.
- AGENTS.md §6 진단 코드 표와 `schema/archflow.schema.json`(코드 목록이 있으면)에 W4xx를 추가한다.

### 4. 헤드리스 PNG (`packages/cli/src/png.ts`)

```ts
export async function svgToPng(svg: string, opts?: { scale?: number; background?: string }): Promise<Uint8Array>;
```

- `@resvg/resvg-js`를 cli 패키지 의존성으로만 추가한다. export 패키지에는 넣지 않는다(06-export의 번들 예산과 브라우저 호환을 지킨다).
- `fitTo: {mode: "zoom", value: scale}`, `font: {loadSystemFonts: true, defaultFontFamily: <한글이 있는 시스템 폰트>}`. 테마 폰트 스택(`Inter, Pretendard, …, "Apple SD Gothic Neo", sans-serif`)에서 resvg가 찾지 못하면 기본 폰트로 떨어지므로, 기본 폰트는 macOS `Apple SD Gothic Neo`, 그 밖은 `Noto Sans CJK KR`로 둔다.
- `background` 기본값은 테마 배경이다. 투명 PNG는 AI가 읽기 어렵다.

### 5. CLI

| 명령 | 동작 | exit |
|---|---|---|
| `archflow check <file> [--json] [--strict] [--view id] [--png out.png]` | validate 에러가 있으면 그 진단만 내고 끝. 없으면 렌더 + `lintScene` 결과를 validate 경고와 합쳐 낸다. `--png`면 PNG를 쓰고 stderr에 경로를 적는다 | validate와 같은 규칙(0/1/2). `--strict`면 W4xx도 실패 |
| `archflow export … --png out.png` | 기존 `--svg`·`--html`에 PNG 출력 추가 | 기존과 같음 |

- 프로그램 API로 `runCheck(source, opts): Promise<CheckResult>`를 `packages/cli/src/index.ts`에서 내보낸다. MCP가 이것을 쓴다.

```ts
export interface CheckResult {
  diagnostics: Diagnostic[];   // validate + W4xx, 정렬됨
  exitCode: 0 | 1 | 2;
  scene?: Scene;
  svg?: string;
  stats?: { nodes: number; leaves: number; edges: number; bounds: Rect };
}
```

### 6. MCP 서버 (`packages/mcp`)

stdio 서버, `@modelcontextprotocol/sdk`. 파일이 정본이므로 앱과 통신하지 않는다(스튜디오는 파일 감시로 변경을 받는다).

**공통 규칙**

- `file`은 절대 경로이고 `.arch.yaml`로 끝나야 한다. 아니면 거부한다.
- 서버 `instructions`에 AGENTS.md §1(좌표 금지)과 편집 루프 요약을 넣는다. 스키마(`schema/archflow.schema.json`)와 `docs/guide/yaml.md`는 resource로 노출한다.
- 쓰기 도구는 트랜잭션이다. 적용 결과가 검증 에러를 내거나 좌표 가드에 걸리면 **파일을 바꾸지 않고** 진단을 돌려준다.
- 쓰기 도구는 원본 파일의 EOL을 `readEolInfo`로 읽고, 내부는 LF로 처리한 뒤 `restoreEol`로 되돌려 쓴다. 혼합 EOL 파일은 지배 EOL로 통일되며, 결과에 그 사실을 적는다.

**도구**

| 도구 | 입력 | 출력 |
|---|---|---|
| `diagram_read` | `{file, format?: "outline" \| "yaml" \| "normalized"}` 기본 `outline` | outline: 노드 트리(id·label·variant·자식)와 엣지 문자열 목록, kinds·variants·views 이름. 좌표는 "수동 배치됨" 표시만 |
| `diagram_render` | `{file, view?, image?: boolean}` 기본 `image: true` | 텍스트 콘텐츠: `CheckResult`의 진단·stats JSON. 이미지 콘텐츠: PNG(base64, `image/png`) |
| `diagram_write` | `{file, yaml, create?: boolean}` | 적용 여부, 진단, 좌표 가드 위반 목록. `create`가 아니면 없는 파일은 거부, `create`면 있는 파일은 거부 |
| `diagram_patch` | `{file, ops: DocPatchOp[]}` | 적용 여부, 진단, 실제로 적용한 op 목록(전개된 cascade 포함) |

**좌표 가드** (write·patch 공통, `packages/mcp/src/guard.ts`)

이전 문서와 새 문서를 노드 id로 맞춰 비교한다.

| 경우 | 판정 |
|---|---|
| 양쪽에 있는 노드의 `position`/`size`가 깊은 비교로 다르다 | 거부. 단, 부모가 바뀌었고 새 쪽에 `position`이 **없으면** 허용(AGENTS.md §3 "계층 변경") |
| 이전에 없던 `position`/`size`가 새로 생겼다(새 노드 포함) | 거부 |
| 노드가 사라졌다 | 허용(좌표도 함께 사라진다) |
| 이전 원문의 주석 줄이 새 원문에서 사라졌다 | 거부하지 않고 결과에 경고로 적는다(노드 삭제로 정당하게 사라질 수 있다) |

**`diagram_patch`의 op 전개**

- `node.set`/`node.add`가 `position`·`size`를 쓰려 하면 가드 이전에 거부한다.
- `node.move`가 부모를 바꾸면 그 노드의 `position`을 지우는 `node.set` op을 뒤에 붙인다.
- `node.remove`는 **항상 cascade**다(#54 결정): 그 노드와 자손을 참조하는 엣지마다 `edge.remove`를 앞에 붙이고, 뷰의 `match.nodes`·`collapse`·`expand`에서 그 id들을 뺀 `view.upsert`를 붙인다. 이유: cascade를 하지 않으면 결과가 항상 E201/E205로 거부되므로 플래그를 둘 의미가 없다.
- 전개한 op 열을 `applyOpsToSourceReported`에 넘긴다. 텍스트 적용은 io가 하고 MCP는 문자열 조작을 하지 않는다.

> [!note] Design Decision — #43을 소비자 경계에서 닫는다
> 백로그 #43은 `applyOpsToSource` 입구·출구에 EOL 감싸기를 넣는 안을 적어 두었지만, 그 안은 혼합 EOL 입력의 바이트 동일성을 깨서 #32의 치유 예외를 모든 패치로 넓힌다. 이 스펙은 감싸기를 **MCP(디스크 소비자) 쪽**에 둔다. 스튜디오의 `editorStore`가 디스크 경계에서 LF로 접는 것(#32 "앱 내부는 LF만")과 같은 구조라 io는 계속 LF만 받는다. 백로그 #43은 이 근거로 닫는다.

### 7. 전역 명령

- `bin/archflow`·`bin/archflow-mcp`(셸 스크립트, 실행 권한). 저장소 위치를 스크립트 자신의 실제 경로에서 구하고(심볼릭 링크 추적), `node_modules/.bin/tsx`로 각 진입점을 실행한다. 호출한 쪽의 작업 디렉터리를 바꾸지 않는다.
- `~/.local/bin/archflow` → `bin/archflow` 심볼릭 링크를 만든다.
- MCP는 Claude Code 사용자 범위에 `archflow` 이름으로 등록한다(`claude mcp add --scope user archflow -- <repo>/bin/archflow-mcp`). Claude 데스크톱 설정 예시는 `docs/guide/mcp.md`에 적는다.

### 8. 코퍼스 회귀와 프롬프트 목록

- `tooling/eval-corpus.mjs`: 인자로 받은 디렉터리(기본값 `examples/`·`fixtures/`)의 `*.arch.yaml`마다 `runCheck`를 돌려 `파일 · E · W3xx · W401 … W407` 표를 낸다. `evals/corpus-baseline.json`과 비교해 개수가 늘어난 칸을 표시한다. `--update`면 기준선을 쓴다. 기준선은 파일 basename을 키로 쓴다.
- 저장소 밖의 실제 업무 다이어그램은 **저장소에 복사하지 않는다**. 인자로 경로를 넘겨 돌린다.
- `npm run eval:corpus` 스크립트를 루트 `package.json`에 추가한다.
- `evals/prompts.md`: AI에게 처음부터 그리게 할 고정 프롬프트 8개와, 각 결과에서 기록할 항목(첫 시도 validate 통과 여부, W4xx 개수, 수정 횟수, 사람 점수 1~5).

### 9. 스킬과 문서

- 전역 스킬 `~/.claude/skills/archflow/SKILL.md`: 언제 쓰는지, 시작 틀, check 루프, 함정, MCP가 있을 때와 없을 때의 차이. writing 스킬 `references/visuals.md` §3은 이 스킬을 가리키도록 줄인다.
- `AGENTS.md` §0 편집 루프를 `check --json --png`로 바꾸고 §6에 W4xx를 추가한다.
- `README.md` CLI 절, `docs/guide/mcp.md`(신규), `docs/backlog.md`(#43·#54 닫음, MCP 행 갱신), `IMPLEMENTATION_STATUS.md`를 갱신한다.

## Implementation Steps

구현은 서브에이전트가 맡는다. 같은 파일을 두 트랙이 동시에 고치지 않도록 파일 소유권을 나눈다.

- [x] **Step 0 (메인)**: `estimateTextWidth`·`NODE_PAD`·`ICON_SIZE` 이동(§1)
  - Files: `packages/core/src/text.ts`, `packages/core/src/index.ts`, `packages/export/src/util.ts`, `packages/export/src/svg.ts`
  - Verification: `npm run verify` 통과, export 스냅숏 불변
- [x] **Step 1a — 트랙 A (자동 폭)**: §2
  - Files: `packages/core/src/resolve.ts`(+테스트), 골든 스냅숏
  - Verification: S4, 시나리오 표 5개를 테스트로
- [x] **Step 1b — 트랙 B (lint)**: §3
  - Files: `packages/scene/src/lint.ts`, `lint.test.ts`, `packages/scene/src/index.ts`
  - Verification: S3
- [x] **Step 1c — 트랙 C (PNG)**: §4
  - Files: `packages/cli/src/png.ts`(+테스트), `packages/cli/package.json`, `package-lock.json`
  - Verification: S2
- [x] **Step 2 (메인)**: CLI `check`·`export --png`·`runCheck`(§5), 경로 계산기
  - Files: `packages/cli/src/cli.ts`, `index.ts`, `render.ts`, `cli.test.ts`
  - Verification: S1
- [x] **Step 3a — 트랙 D (MCP)**: §6
  - Files: `packages/mcp/**`, `package-lock.json`
  - Verification: S5·S6·S7
- [x] **Step 3b — 트랙 E (bin·코퍼스)**: §7·§8
  - Files: `bin/**`, `tooling/eval-corpus.mjs`, `evals/**`, 루트 `package.json`
  - Verification: S8·S9
- [x] **Step 4 (메인)**: §9 문서·스킬, MCP 등록, `npm run verify`
  - Verification: S10
- [x] **Step 5 (메인)**: `/code-review` → `/simplify`

## Impact Scope

### Modified
- `packages/core/src/{resolve,index}.ts` — 자동 폭, 텍스트 어림 공개
- `packages/export/src/{util,svg}.ts` — 어림·여백을 core에서 가져온다
- `packages/scene/src/index.ts` — `lintScene` 공개
- `packages/cli/src/{cli,index,render}.ts`, `packages/cli/package.json` — check·PNG
- 루트 `package.json`, `package-lock.json`, `AGENTS.md`, `README.md`, `docs/backlog.md`, `IMPLEMENTATION_STATUS.md`
- `~/.claude/skills/writing/references/visuals.md` — §3을 archflow 스킬로 위임

### Added
- `packages/core/src/text.ts`, `packages/scene/src/lint.ts`, `packages/cli/src/png.ts`
- `packages/mcp/` 패키지 전체
- `bin/archflow`, `bin/archflow-mcp`, `tooling/eval-corpus.mjs`, `evals/prompts.md`, `evals/corpus-baseline.json`
- `docs/guide/mcp.md`, `~/.claude/skills/archflow/SKILL.md`

## Verification Methods

### Automated Tests
- [x] 자동 폭 시나리오 5개(§2 표)
- [x] W401~W407 각각 양성·음성 픽스처
- [x] `lintScene` 결정성: 같은 입력 2회 → 같은 배열
- [x] `svgToPng`: PNG 시그니처 바이트, 크기 = bounds × scale
- [x] `runCheck`: validate 에러 시 lint를 돌리지 않음, `--strict` exit code
- [x] 좌표 가드 표의 네 경우
- [x] patch: `node.remove` cascade, `node.move` 부모 변경 시 position 제거, position 쓰기 op 거부
- [x] CRLF 왕복(write·patch)

### Manual Verification
- [x] `examples/platform.arch.yaml`로 `archflow check --png`를 돌려 PNG를 열고 한글·아이콘·엣지가 보이는지 확인
- [x] `npm run eval:corpus -- <저장소 밖 다이어그램 폴더>`로 실제 업무 다이어그램 11개 표 확인
- [x] Claude Code에서 MCP `diagram_render`가 이미지를 돌려주는지 확인

## Design Decisions

### Chosen Approach

- **lint는 Scene에서 계산한다.** 좌표가 확정된 유일한 층이 Scene이고, export SVG도 Scene에서 그리므로 "진단이 본 것"과 "그림"이 어긋나지 않는다. validate(동기, 배치 전)에 넣지 않는 이유는 배치가 비동기이고 무겁기 때문이다.
- **자동 폭은 resolve에서 정한다.** layout·scene·export가 모두 `effectiveStyle.defaultSize`를 읽으므로 한 곳에서 정하면 세 층이 같은 값을 쓴다.
- **PNG는 cli 전용 의존성이다.** resvg는 네이티브 모듈이라 브라우저용 export 패키지에 넣으면 스튜디오 빌드가 깨진다.
- **MCP는 `diagram_write`(전문)와 `diagram_patch`(op)를 둘 다 둔다.** 큰 구조 변경은 YAML 전문이 쉽고, 노드 하나 지우기처럼 참조 정리가 필요한 편집은 op이 안전하다. 둘 다 같은 좌표 가드를 지난다.

### Alternatives Considered

- **스튜디오(브라우저)에 브리지 포트를 열어 스크린샷**: 앱이 꺼져 있으면 도구가 죽는다(05-ai-bridge §6.2에서 이미 기각).
- **Playwright로 standalone HTML을 캡처**: 브라우저 설치가 필요하고 느리다. resvg는 네이티브 한 번 설치로 끝난다.
- **라벨 넘침은 경고만**: 사용자가 자동 폭을 골랐다. 경고만 두면 AI가 매번 variant를 만들어야 한다.
- **`Severity`에 `info` 추가**: studio·schema·포맷터까지 바뀐다. W405·W406도 warning으로 두고, AI는 `--strict` 없이 check를 돌린다.

## 미정

없음. 구현 중 결정이 필요해지면 이 절에 적는다.

## Related Documents

- [[05-ai-bridge]] — CLI·MCP 원설계
- [[06-export]] — SVG/PNG 렌더 계약, 결정성
- [[backlog]] — #43(EOL), #54(삭제 cascade)
- [[IMPLEMENTATION_STATUS]]
