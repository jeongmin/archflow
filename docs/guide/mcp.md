---
tags: [project/archflow, category/guide, type/manual, feature/ai-bridge, feature/ai-bridge/feedback-loop]
created: 2026-12-06
updated: 2026-12-06
status: active
type: guide
summary: archflow MCP 서버(@archflow/mcp) 사용법 — diagram_read·render·write·patch 네 도구, Claude Code·Claude 데스크톱 등록, 좌표 가드가 거부하는 경우
---

# archflow MCP 서버

AI 가 `.arch.yaml` 을 읽고, 고치고, **렌더된 그림을 직접 보는** 도구 네 개를 MCP 로 제공합니다.
파일이 정본이라 서버는 스튜디오와 통신하지 않습니다. 스튜디오가 열려 있으면 파일 감시로 변경을 받습니다.

> 에이전트가 지킬 편집 규칙은 [`AGENTS.md`](../../AGENTS.md), 문법은 [`yaml.md`](yaml.md) 에 있습니다.
> 설계 근거는 `docs/specs/ai-feedback-loop.md` §6 입니다.

---

## 1. 도구

모든 도구의 `file` 은 **절대 경로**이고 `.arch.yaml` 로 끝나야 합니다. 상대 경로나 다른 확장자는 거부합니다.

| 도구 | 입력 | 하는 일 |
|---|---|---|
| `diagram_read` | `file`, `format?` = `outline`(기본) · `yaml` · `normalized` | 구조를 읽습니다. outline 은 노드당 한 줄 트리, 엣지당 한 줄(원문 EdgeString), kinds·variants·views 이름만 보여 줘 토큰이 가장 적습니다. 좌표 값은 싣지 않고 `(수동 배치)` 표시만 붙입니다 |
| `diagram_render` | `file`, `view?`, `image?`(기본 true) | 검증 → 자동 배치 → W4xx 레이아웃 진단을 돌려 진단·통계 JSON 과 **PNG 이미지**를 돌려줍니다. 검증 에러가 있으면 이미지 없이 진단만 옵니다 |
| `diagram_write` | `file`, `yaml`, `create?` | YAML 전문으로 씁니다. 새 다이어그램이나 큰 구조 변경용입니다. `create: true` 는 새 파일 전용(있으면 거부), 생략하면 기존 파일만 덮어씁니다(없으면 거부) |
| `diagram_patch` | `file`, `ops: DocPatchOp[]` | op 열을 원문에 최소 침습으로 적용합니다(주석·키 순서·따옴표 보존). 노드 삭제·이동·이름 변경처럼 참조 정리가 필요한 국소 편집용입니다 |

### 편집 루프

```
diagram_read ─▶ diagram_write / diagram_patch ─▶ diagram_render(진단 + PNG)
                        ▲                                  │
                        └──────── hint 와 그림을 보고 수정 ◀──┘
```

### 쓰기 도구의 공통 성질

- **트랜잭션입니다.** 결과가 검증 에러를 내거나 좌표 가드(§3)에 걸리면 파일을 한 바이트도 바꾸지 않고 진단·위반 목록을 돌려줍니다. 원래 파일에 있던 에러는 경고로 낮춰 보여 주고, **새로 생긴** 에러만 막습니다.
- **줄바꿈을 보존합니다.** CRLF 파일은 CRLF 로 남습니다. 줄바꿈이 섞인 파일은 많은 쪽으로 통일되고, 그 사실이 결과의 `notes` 에 적힙니다. BOM 도 보존합니다.
- 읽은 뒤 쓰기 전에 파일이 바뀌었으면(사람이 에디터에서 저장한 경우) 덮어쓰지 않습니다.

### `diagram_patch` 가 대신 해 주는 것

| 보낸 op | 서버가 덧붙이는 것 |
|---|---|
| `node.remove` | **항상 cascade.** 그 노드와 자손을 참조하는 엣지마다 `edge.remove`(문서 순서 역순)를 앞에, 뷰의 `match.nodes`·`collapse`·`expand` 에서 그 id 를 뺀 `view.upsert` 를 뒤에 붙입니다. 글롭(`svc-*`)은 건드리지 않습니다 |
| 부모가 바뀌는 `node.move` · `node.wrap` · `node.unwrap` | 부모가 바뀐 노드의 `position` 을 지우는 `node.set` 을 뒤에 붙입니다(좌표는 부모 기준 상대값입니다) |
| `position`·`size` 를 쓰는 `node.set` · `node.add` · `node.wrap` | 적용 전에 거부합니다 |

결과의 `appliedOps` 에 실제로 적용한 op 열이 있습니다. `value` 가 없는 `node.set` 은 필드 삭제입니다.
엣지 id 는 명시 `id` 가 있으면 그것, 없으면 `from->to~n`(같은 쌍의 n번째, 0부터)입니다. outline 은 자명하지 않은 id 를 `= id` 로 적어 둡니다.

### resource

| URI | 내용 |
|---|---|
| `archflow://AGENTS.md` | 에이전트 편집 계약 전문 |
| `archflow://docs/guide/yaml.md` | 문법 레퍼런스 |
| `archflow://schema/archflow.schema.json` | JSON Schema |

서버 `instructions` 에는 편집 루프, 좌표 금지, EdgeString 따옴표 규칙이 요약돼 있습니다.

---

## 2. 등록

### Claude Code

```bash
claude mcp add --scope user archflow -- /path/to/archflow/bin/archflow-mcp
```

`bin/archflow-mcp` 는 자기 실제 경로에서 저장소를 찾아 `node_modules/.bin/tsx` 로 `packages/mcp/src/server.ts` 를 띄웁니다. 어느 디렉터리에서 실행해도 됩니다.
저장소에서 직접 띄우려면 `npx tsx packages/mcp/src/server.ts` 입니다(stdout 은 JSON-RPC 전용).

### Claude 데스크톱

`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "archflow": {
      "command": "/path/to/archflow/bin/archflow-mcp",
      "args": []
    }
  }
}
```

저장한 뒤 Claude 데스크톱을 다시 시작합니다.

> [!tip] 이미지가 안 보일 때
> `diagram_render` 는 PNG 를 `image` 콘텐츠로 돌려줍니다. 긴 변이 2400px 을 넘지 않도록 배율을 줄입니다(기본 2배).
> 이미지 콘텐츠를 지원하지 않는 클라이언트라면 `image: false` 로 진단만 받으세요.

---

## 3. 좌표 가드가 거부하는 경우

`diagram_write`·`diagram_patch` 는 적용 전후 원문을 각각 파싱해 노드를 **id 로** 맞춰 비교합니다.
`[10, 20]` ↔ `{x: 10, y: 20}`, `size: auto` ↔ 생략 같은 표기 차이는 같은 값으로 봅니다.

| 경우 | 판정 |
|---|---|
| 양쪽에 있는 노드의 `position`/`size` 값이 다르다(삭제 포함) | **거부.** 단, 부모가 바뀌었고 새 쪽에 `position` 이 없으면 허용합니다(AGENTS.md §3 계층 변경) |
| 이전에 없던 `position`/`size` 가 생겼다(새 노드 포함) | **거부** |
| 노드가 사라졌다 | 허용(좌표도 함께 사라집니다) |
| 이전 원문의 주석이 새 원문에서 사라졌다 | 쓰되 `warnings` 에 적습니다(노드 삭제로 정당하게 사라질 수 있습니다) |
| 부모가 바뀌었는데 같은 `position` 이 남았다 | 쓰되 `warnings` 에 적습니다(옛 부모 기준 좌표라 지우는 편이 맞습니다) |

`diagram_patch` 의 `node.rename` 은 옛 id 와 새 id 를 맞춰 비교하므로 좌표가 있는 노드의 이름을 바꿔도 거부되지 않습니다.
`diagram_write` 로 이름을 바꾸면 "사라진 노드 + 좌표를 가진 새 노드" 로 보여 거부됩니다. 이름 변경은 patch 로 하세요.

엣지의 `waypoints` 는 좌표 필드로 보지 않습니다.

---

## Related Documents

- [[ai-feedback-loop]]: 이 서버의 스펙(§6)
- [[05-ai-bridge]]: CLI·MCP 원설계
- [[backlog]]: #43(EOL)·#54(삭제 cascade)를 이 서버에서 닫았다
- [[yaml]]: 문법 레퍼런스
- [[editing]]: 에디터 사용법(사람용)
