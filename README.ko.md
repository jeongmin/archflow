# Archflow

[English](README.md) | 한국어

**AI와 사람이 함께 고치는 다이어그램.**

Archflow는 구조도와 흐름도를 YAML 파일 하나에 담아, 사람과 AI 에이전트가 번갈아 고쳐도 서로의 작업이 지워지지 않게 하는 다이어그램 도구입니다. 상자와 화살표의 관계만 적으면 엔진이 자리를 잡아 주고, AI 에이전트가 그린 그림은 `archflow check`가 교차·겹침을 찾아 고칠 방법까지 알려 줍니다. 사람이 에디터에서 손으로 잡은 배치는 AI가 MCP 도구로 편집할 때 바꾸지 못하게 막혀 있습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-dark.png">
  <img alt="온라인 쇼핑몰 주문 흐름: 고객 요청이 API 게이트웨이와 주문 서비스를 거쳐 결제, 데이터 저장, 비동기 알림으로 이어진다" src="docs/assets/readme/shop.png">
</picture>

위 그림의 원문은 [`examples/shop.arch.yaml`](examples/shop.arch.yaml)이고, 좌표가 한 줄도 없습니다. 선 부분만 보면 이렇습니다.

```yaml
edges:
  - "web -> gateway : req | 주문 요청"
  - "gateway -> order : req | 주문 생성"
  - "order -> pay : req | 결제 요청"
  - "pay -> pg : req | 카드 승인"
  - "order -> db : data | 주문 저장"
  - "order -> queue : event | 주문 완료 이벤트"
  - "queue -> worker : event | 구독"
  - "worker -> mail : req | 확인 메일"
```

설치하지 않고 바로 써 볼 수 있습니다(Node.js 20 이상).

```bash
npx @anitoy/archflow check my.arch.yaml --png out.png                 # 그림을 검사하고 PNG로 저장
claude mcp add --scope user archflow -- npx -y @anitoy/archflow mcp   # 또는 Claude Code에 도구로 연결
```

## 장점

| | Archflow에서는 |
|---|---|
| **좌표를 쓰지 않습니다** | 관계만 적으면 ELK 엔진이 배치합니다. 그룹 안의 상자도 그룹 밖과 이어진 선을 보고 자리를 정하므로, 그룹을 넘나드는 선이 덜 엉킵니다 |
| **선과 라벨이 겹치지 않습니다** | 같은 자리를 지나는 선은 간격을 벌려서 긋습니다. 상자를 덮거나 다른 선에 가로질리는 라벨은 자기 선 옆의 빈자리로 옮깁니다 |
| **AI가 그리고, 스스로 고칩니다** | `archflow check`가 라벨 넘침·상자 관통·선 교차·라벨 겹침·선 겹침 같은 결함을 진단 코드(W401~W412)로 알려 주고, 고칠 방법(hint)과 렌더링된 PNG를 함께 줍니다. AI는 그 결과를 보고 다시 고칩니다. 문법을 틀리면 고친 줄을 그대로 보여 줍니다 |
| **사람이 잡은 자리는 지켜집니다** | 에디터에서 상자를 끌면 그 상자만 움직이고 주변은 그대로 고정됩니다. AI 편집 도구(MCP)는 이렇게 정해진 좌표를 바꾸거나 새로 만드는 편집을 거부합니다 |
| **한 문서, 여러 관점** | `views`로 "결제 경로", "비동기 처리"처럼 관점을 정의하면, 같은 그림에서 해당 부분만 강조하고 나머지는 흐리게 보여 줍니다 |
| **선으로 방향을 보여 줍니다** | 선 종류에 `animated: true`를, 또는 뷰에 `flow: true`를 적으면 에디터와 SVG, HTML에서 점이 그 선을 따라 움직입니다. PNG와 인쇄물, "동작 줄이기"를 켠 화면에서는 원래 선만 보입니다 |
| **텍스트라서 관리가 쉽습니다** | git diff로 변경을 리뷰할 수 있고, 에디터에서 편집해도 주석과 키 순서가 바이트 단위로 보존됩니다 |
| **어디든 내보냅니다** | SVG, PNG, 그리고 팬·줌이 들어간 단독 HTML 뷰어로 내보냅니다. HTML은 외부 요청 없이 파일 하나로 열립니다 |
| **한 파일로 밝은 그림과 어두운 그림** | 문서에 `theme: {mode: dark}`를 적거나 내보낼 때 `--theme dark`를 붙이면 같은 문서를 어두운 바탕에 그립니다. 색은 밝은 테마 기준으로 그대로 쓰면 렌더러가 어두운 색을 만듭니다. 이 페이지의 그림도 두 벌로 내보낸 것이어서 GitHub 테마를 따라 바뀝니다 |

## AI가 그리고, check가 고친다

위의 대표 그림도 처음부터 그렇게 나온 것이 아닙니다. 첫 원고에서는 알림 워커를 주문 백엔드 안에 두었는데, 이벤트 큐에서 워커로 가는 선이 다시 왼쪽으로 돌아오면서 선이 엉켰습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-first-draft-dark.png">
  <img alt="첫 원고: 알림 워커가 백엔드 안에 있어 선이 서로 교차한다" src="docs/assets/readme/shop-first-draft.png">
</picture>

`check`는 이 상태를 이렇게 알려 줍니다.

```text
$ archflow check shop.arch.yaml --png shop.png
W403  W edges  3 edge crossings: pay -> pg × order -> db, pay -> pg × order -> queue, pay -> pg × queue -> worker
      ↳ Put the endpoints of the crossing edges in the same container (reordering top-level nodes usually has no effect because the layers stay the same)

0 error, 1 warning
```

hint대로 이벤트 큐와 알림 워커를 "비동기 처리"로, 결제 서비스와 결제대행사를 "결제"로 묶자 교차가 0곳이 되었고, 맨 위의 그림이 나왔습니다. 좌표는 한 번도 쓰지 않았습니다.

문법을 틀렸을 때도 고칠 내용이 함께 나옵니다. 따옴표 없이 쓴 엣지나, 선 종류 자리인 `:` 뒤에 라벨을 쓴 엣지는 고친 줄과 함께 알려 줍니다.

```text
$ archflow check shop.arch.yaml
E106  E edges.0  Unquoted edge: YAML reads ":" as a mapping, not as part of the edge; the line must be quoted
      ↳ Write it as: - "order -> db : data | Save order"
E203  E edges.1.kind  Undefined kind "Order placed"
      ↳ Defined kinds: default, data. A label goes after "|", not after ":": "order -> queue | Order placed"

2 error, 0 warning
```

`--json`을 붙이면 같은 진단이 줄 번호와 함께 JSON으로 나오고, `--png`를 붙이면 그림도 함께 저장되므로 AI 에이전트는 진단과 그림을 함께 보고 다음 수정을 정합니다. Claude 같은 MCP 클라이언트에서는 `diagram_write`와 `diagram_patch`가 수정할 때마다 이 진단을 돌려주고, `diagram_render`는 그림까지 보여 줍니다.

## 같은 문서, 다른 관점

`views`에 관점을 정의해 두면 에디터의 뷰 칩이나 `--view` 옵션으로 전환합니다. 아래는 같은 문서를 "결제 경로" 뷰로 렌더링한 결과입니다.

```yaml
views:
  - id: payment
    label: 결제 경로
    match: {nodes: [web, app, gateway, order, pay, pg]}
    focus: highlight
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-view-payment-dark.png">
  <img alt="결제 경로 뷰: 고객에서 결제대행사까지의 경로만 강조되고 나머지는 흐려진다" src="docs/assets/readme/shop-view-payment.png">
</picture>

뷰는 보는 방법만 바꾸고 파일은 바꾸지 않습니다. 컨테이너를 접은 조감도(`collapse`)도 같은 방식으로 만듭니다.

## 시작하기

Node.js 20 이상이 필요합니다.

**CLI.** CLI와 MCP 서버는 npm에 [`@anitoy/archflow`](https://www.npmjs.com/package/@anitoy/archflow)로 올라가 있어 저장소를 받지 않아도 됩니다.

```bash
npx @anitoy/archflow check my.arch.yaml      # 설치하지 않고 실행
npm i -g @anitoy/archflow                    # 또는 archflow, archflow-mcp 명령을 설치
```

```bash
archflow check  my.arch.yaml --json --png out.png              # 검증 + 자동 배치 + 진단 + PNG
archflow export my.arch.yaml --svg out.svg --html out.html     # 내보내기 (--png, --view 도 가능, 정지 화면은 --no-motion, 밝기 전환은 --theme dark|light|both)
archflow export my.arch.yaml --png out.png --theme both        # out.png, out-dark.png 과 README 에 붙일 <picture> 요소
archflow fmt    my.arch.yaml --write                           # 주석을 보존하며 정리
archflow validate my.arch.yaml                                 # 배치 없이 문법만 검사
cat my.arch.yaml | archflow check -                            # - 는 표준 입력
archflow check --help                                          # 명령의 플래그, 예시, 종료 코드
```

모르는 플래그나 view는 무시하지 않고 오류로 알립니다. 같은 진단이 반복되면 한 번만 쓰고 해당 항목을 나열합니다(`--json`은 항목마다 하나씩 그대로 출력합니다).

**AI 에이전트(MCP).** Claude Code에서는 아래 한 줄로 등록합니다. 읽기(`diagram_read`), 진단과 PNG(`diagram_render`), 전문 쓰기(`diagram_write`), 부분 편집(`diagram_patch`) 네 도구가 생깁니다. 쓰기 도구 둘은 결과의 진단까지 돌려주므로, `diagram_render`는 그림을 직접 볼 때 호출하면 됩니다. Claude 데스크톱 등록과 도구별 동작은 [`docs/guide/mcp.md`](docs/guide/mcp.md)에 있습니다.

```bash
claude mcp add --scope user archflow -- npx -y @anitoy/archflow mcp
```

**에디터.** <https://jeongmin.github.io/archflow/>에서 설치 없이 바로 쓸 수 있습니다. 서버가 없는 페이지라서 그림은 내 컴퓨터에만 있고 어디로도 전송되지 않습니다. 상단의 `Open file`로 내 `.arch.yaml`을 열거나 예시에서 시작하고, `Mod+S`로 저장합니다(`Mod`는 macOS에서 Cmd, 그 밖에서는 Ctrl입니다).

로컬 파일을 직접 열고 저장하려면 컴퓨터의 Chrome, Edge 같은 Chromium 계열 브라우저가 필요합니다. 다른 브라우저에서는 예시를 고치거나 `Source`에 YAML을 붙여 넣을 수 있고, 저장하면 사본을 내려받습니다.

**개발.** Archflow를 고치거나 에디터를 내 컴퓨터에서 실행하려면 저장소를 받습니다. 에디터는 npm 패키지에 들어 있지 않습니다.

```bash
git clone https://github.com/jeongmin/archflow.git
cd archflow
npm install
npm run dev
```

터미널에 뜨는 주소(기본 `http://localhost:5173`)를 엽니다.

받은 저장소에서는 `npm run cli --`가 소스의 CLI를 실행합니다. 이 저장소의 코드를 `archflow` 명령으로 쓰려면 `bin/archflow`를 PATH에 링크하고, MCP 서버로는 `bin/archflow-mcp`를 등록합니다.

```bash
ln -s "$PWD/bin/archflow" ~/.local/bin/archflow
claude mcp add --scope user archflow -- "$PWD/bin/archflow-mcp"
```

## 가장 작은 문서

```yaml
version: 1
nodes:
  - {id: user, label: 사용자, variant: external}
  - {id: api,  label: API 서버}
  - {id: db,   label: PostgreSQL, variant: storage}
edges:
  - "user -> api : | 요청"
  - "api -> db : | 조회"
```

`children`으로 상자를 그룹에 넣고, `kinds`로 선 종류(색, 점선, 굵기, 흐름 애니메이션)를, `variants`로 상자 스타일을 정의합니다. 기본으로 들어 있는 스타일은 다섯 가지입니다. 그룹에 쓰는 `container`와 `band`, 외부 시스템에 쓰는 `external`(점선), 데이터베이스와 캐시에 쓰는 `storage`(원통), 길이 갈리는 판단에 쓰는 `decision`(마름모)입니다. 선 종류가 여러 가지면 그림 아래에 종류별 이름을 보여 주는 범례가 나오고, `legend: false`로 끌 수 있습니다. 흐름 방향과 간격은 `defaults.layout: {direction: DOWN, nodeSpacing: 48}`처럼 조절합니다. 전체 문법은 [`docs/guide/yaml.md`](docs/guide/yaml.md)에 예시와 함께 정리되어 있습니다.

## 에디터에서 할 수 있는 것

- 상자를 끌면 그 상자만 움직이고, 처음 끌 때 주변 상자의 자리가 함께 고정됩니다. `Mod+Z` 한 번이면 고정까지 전부 되돌아가고, 인스펙터의 `Back to auto layout`을 누르면 엔진 배치로 돌아갑니다.
- 상자 가장자리의 점을 끌어 선을 만들고, 정렬·분산·간격 맞추기와 행·열·격자 배치 전환을 툴바에서 합니다.
- 소스 패널(`Mod+\`)에서 YAML 원문을 고치면 캔버스에 바로 반영되고, 캔버스에서 고르면 해당 줄이 강조됩니다.
- `Mod+K`로 명령 팔레트를 엽니다. 명령 이름을 입력해 실행하고, `@`로 상자를 찾아가고, `:`로 뷰를 전환합니다. 한글 초성 검색(`ㅈㄹ` → `정렬`)도 됩니다.
- AI가 같은 파일을 고치면 에디터가 다시 읽습니다. 저장하지 않은 내 편집과 충돌하면 디스크 쪽, 내 쪽, 또는 "구조는 파일 쪽·좌표는 내 쪽" 가운데 고릅니다.

제스처와 단축키 전체는 [`docs/guide/editing.md`](docs/guide/editing.md)에 있습니다.

## check가 찾는 결함

| 코드 | 결함 |
|---|---|
| `W401` | 라벨이 상자보다 넓어 글자가 압축됩니다 |
| `W402` | 선이 다른 상자를 관통합니다 |
| `W403` | 선끼리 교차합니다 |
| `W404` | 선 라벨이 상자나 다른 라벨, 그룹 제목과 겹칩니다 |
| `W405` | 선에 라벨이 없습니다 |
| `W406` | 리프 상자가 12개를 넘어 한 그림에 너무 많습니다 |
| `W407` | 관계없는 두 상자가 겹칩니다(손으로 잡은 좌표 때문) |
| `W408` | 행·열 순서 때문에 선이 사이에 낀 그룹을 돌아가며 교차합니다 |
| `W409` | 선이 다른 선의 라벨이나 그룹 제목을 가로질러 글자를 읽기 어렵습니다 |
| `W410` | 두 선이 같은 직선 구간에 겹쳐 어느 선이 어디로 가는지 알 수 없습니다 |
| `W411` | 다크 모드가 변환할 수 없는 색이어서 상자나 선이 밝은 색 그대로 남습니다 |
| `W412` | 라벨이 다른 선의 라벨로 읽힐 수 있습니다 |

진단마다 고칠 방법(hint)과 문서 안의 위치(path)가 붙습니다. 문법 오류(`E`)와 그 밖의 경고 목록은 [`AGENTS.md`](AGENTS.md)에 있습니다.

## 문서

| 읽는 사람 | 문서 |
|---|---|
| YAML을 직접 쓰는 사람 | [`docs/guide/yaml.md`](docs/guide/yaml.md) |
| 에디터를 쓰는 사람 | [`docs/guide/editing.md`](docs/guide/editing.md) |
| AI 에이전트·스크립트 | [`AGENTS.md`](AGENTS.md)(편집 계약), [`docs/guide/mcp.md`](docs/guide/mcp.md), [`schema/archflow.schema.json`](schema/archflow.schema.json) |
| 구현에 참여하는 사람 | [`docs/design/00-DESIGN.md`](docs/design/00-DESIGN.md), [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md) |

## 개발

npm workspaces 모노레포입니다. 엔진(`packages/core`, `io`, `layout`, `routing`, `scene`, `export`)은 브라우저 없이 검증하고, 에디터는 `apps/studio`, CLI와 MCP 서버는 `packages/cli`, `packages/mcp`에 있습니다.

```bash
npm run verify          # 타입 검사 + 단위 테스트 + 계약 검사
npm run verify:build    # 에디터 빌드
npm run eval:corpus     # 실제 다이어그램 모음의 진단 수를 기준선과 비교
npm run verify:pack     # npm 패키지를 만들어 저장소 밖에 설치하고 실행 (네트워크 필요)
```

레이아웃 엔진을 바꿀 때는 `npm run eval:corpus`로 교차·겹침 수가 늘지 않았는지 확인합니다. `main`에 푸시하거나 풀 리퀘스트를 열면 CI가 Linux에서 위의 네 가지를 모두 실행합니다.

이 README의 그림은 `npm run docs:pictures`로 다시 만듭니다. macOS에서는 `npm run docs:pictures -- --check`로 커밋된 그림이 최신인지 확인합니다.

## 라이선스

[MIT](LICENSE). 함께 들어 있는 AWS 아키텍처 아이콘과 브랜드 로고는 각 출처의 조건을 따릅니다([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
