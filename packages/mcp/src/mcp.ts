/**
 * archflow MCP 서버 구성 — 도구 네 개, instructions, 문서 resource (spec ai-feedback-loop §6).
 * stdio 진입점은 `server.ts` 다. 테스트가 기동 없이 서버를 만들 수 있도록 나눴다.
 */
import * as fs from "node:fs";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  diagramPatch,
  diagramRead,
  diagramRender,
  diagramWrite,
  patchInput,
  readInput,
  renderInput,
  writeInput,
} from "./tools.js";
import type { DocPatchOp } from "@archflow/core";

/** 저장소 루트 — 이 파일은 `packages/mcp/src/mcp.ts` 에 있다. */
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * 서버 instructions — AGENTS.md §0(편집 루프)·§1(좌표 금지)·EdgeString 따옴표 규칙의 요약.
 * 전문은 resource `archflow://AGENTS.md` 에 있다.
 */
export const INSTRUCTIONS = `archflow 다이어그램(*.arch.yaml) 저작 도구. 파일이 정본이고, 좌표가 없으면 ELK 가 자동 배치한다.

편집 루프 (반드시 이대로):
1. diagram_read 로 구조를 본다(기본 outline 이 가장 싸다).
2. 고친다 — 구조를 크게 바꾸거나 새로 그리면 diagram_write(YAML 전문), 노드 하나 지우기·옮기기·이름 바꾸기처럼 참조 정리가 필요하면 diagram_patch(op 열).
3. 편집 뒤에는 반드시 diagram_render 로 그림(PNG)과 진단을 확인한다. error 가 0 이 되고 W4xx(라벨 넘침·관통·교차·라벨 겹침 등)가 납득될 때까지 2~3 을 반복한다.

절대 규칙 — 좌표를 만들지 않는다 (서버가 기계적으로 거부한다):
- position·size 를 새로 쓰거나 계산하지 않는다. 좌표가 없으면 자동 배치된다.
- 이미 있는 position·size 를 고치거나 지우지 않는다. 사람이 UI 로 배치한 값이다. 노드 자체를 지우거나 부모를 바꿀 때만 함께 사라진다.
- 주석을 지우지 않고, 무관한 노드·키를 재정렬하지 않는다. diagram_write 에서는 원문의 주석·좌표를 그대로 옮겨 적는다.
- 구조·의미만 고친다: 노드 추가/삭제, 계층, 엣지, 라벨, tags, kinds, variants, views.

EdgeString: edges 항목은 따옴표로 감싼 한 줄 — "api -> db : data #tag | 라벨". 따옴표가 없으면 YAML 이 ':' 를 매핑으로, '#' 을 주석으로 읽어 뜻이 바뀐다. 화살표(->, <->, --) 앞뒤 공백 필수. kind 는 최상위 kinds 에 선언된 것만.

참고 resource: archflow://AGENTS.md (편집 계약 전문), archflow://docs/guide/yaml.md (문법), archflow://schema/archflow.schema.json (JSON Schema).`;

const READ_DESC = `archflow 다이어그램 파일을 읽는다. 편집 전에 먼저 부른다.
- outline(기본, 토큰 최소): 들여쓰기 노드 트리(\`id  "label"  [variant]  (수동 배치)\`), 엣지 한 줄씩(원문 EdgeString, 자명하지 않은 엣지 id 는 \`= id\`), kinds·variants·views 이름. 구조 파악·diagram_patch 용 id 확인에 충분하다.
- yaml: 원문 전체. diagram_write 로 전문을 다시 쓸 때는 이것을 받아 고친다(주석·좌표 보존).
- normalized: 검증·정규화된 문서 JSON과 검증 진단.
좌표 값은 outline 에 나오지 않는다 — 볼 필요가 없다.`;

const RENDER_DESC = `다이어그램을 검증·자동 배치·렌더하고 결과를 돌려준다: 진단·통계 JSON(텍스트) + PNG 이미지.
편집(diagram_write·diagram_patch) 뒤에는 반드시 이것으로 확인한다. 진단은 E*(에러, 고쳐야 함)·W3xx(문법 경고)·W4xx(레이아웃 품질: W401 라벨 넘침, W402 엣지가 상자 관통, W403 엣지 교차, W404 라벨 겹침, W405 라벨 없는 엣지, W406 리프 상자 과다, W407 노드 겹침, W408 row/column 순서 때문에 엣지가 형제를 건너뜀)이고 각 hint 를 따라 고친다. 검증 에러가 있으면 이미지 없이 진단만 온다. view 로 특정 뷰만 볼 수 있다.`;

const WRITE_DESC = `YAML 전문으로 파일을 쓴다. 새 다이어그램 만들기(create: true)나 여러 노드·엣지를 한꺼번에 바꾸는 큰 구조 변경에 쓴다. 노드 하나 지우기·옮기기처럼 참조 정리가 필요한 국소 편집은 diagram_patch 가 더 안전하다.
트랜잭션: 결과가 검증 에러를 내거나 좌표 가드(기존 position·size 변경·삭제, 새 position·size 작성)에 걸리면 파일을 바꾸지 않고 진단·위반 목록을 돌려준다. 기존 파일을 고칠 때는 diagram_read format:"yaml" 로 원문을 받아 주석·좌표를 그대로 둔 채 고친다. 원본 줄바꿈(CRLF 등)은 서버가 보존한다. 쓴 뒤에는 diagram_render 로 확인한다.`;

const PATCH_DESC = `DocPatchOp 열을 파일에 최소 침습으로 적용한다(주석·키 순서·따옴표 보존). 노드 삭제·이동·이름 변경, 라벨·kind 같은 필드 하나 바꾸기, 엣지 추가·삭제처럼 국소적인 편집에 쓴다.
서버가 자동으로 하는 일: node.remove 는 항상 cascade — 그 노드·자손을 참조하는 엣지와 뷰의 match.nodes·collapse·expand 참조를 함께 지운다. 부모가 바뀌는 node.move(·wrap·unwrap)는 그 노드의 position 을 지운다. position·size 를 쓰는 op 는 거부된다.
엣지 id 는 명시 id 또는 from->to~n(같은 쌍의 n번째, 0부터) — diagram_read outline 에서 확인한다. 하나라도 실패하면 전부 취소되고 파일은 그대로다. 결과의 appliedOps 에 전개된 op 열이 있다. 적용 뒤에는 diagram_render 로 확인한다.`;

interface DocResource {
  name: string;
  uri: string;
  rel: string;
  mimeType: string;
  description: string;
}

const RESOURCES: DocResource[] = [
  {
    name: "agents-contract",
    uri: "archflow://AGENTS.md",
    rel: "AGENTS.md",
    mimeType: "text/markdown",
    description: "에이전트 편집 계약 전문 — 편집 루프, 좌표 금지, 자주 하는 편집, 진단 코드표",
  },
  {
    name: "yaml-guide",
    uri: "archflow://docs/guide/yaml.md",
    rel: "docs/guide/yaml.md",
    mimeType: "text/markdown",
    description: ".arch.yaml 문법 레퍼런스(필드별 예시)",
  },
  {
    name: "json-schema",
    uri: "archflow://schema/archflow.schema.json",
    rel: "schema/archflow.schema.json",
    mimeType: "application/json",
    description: ".arch.yaml JSON Schema(기계 검증 정본)",
  },
];

export function createServer(): McpServer {
  const server = new McpServer({ name: "archflow", version: "0.0.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "diagram_read",
    { title: "다이어그램 읽기", description: READ_DESC, inputSchema: readInput, annotations: { readOnlyHint: true } },
    (args) => diagramRead(args),
  );
  server.registerTool(
    "diagram_render",
    {
      title: "다이어그램 렌더·진단",
      description: RENDER_DESC,
      inputSchema: renderInput,
      annotations: { readOnlyHint: true },
    },
    (args) => diagramRender(args),
  );
  server.registerTool(
    "diagram_write",
    {
      title: "다이어그램 전문 쓰기",
      description: WRITE_DESC,
      inputSchema: writeInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    (args) => diagramWrite(args),
  );
  server.registerTool(
    "diagram_patch",
    {
      title: "다이어그램 op 패치",
      description: PATCH_DESC,
      inputSchema: patchInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    // zod 가 검증한 op 는 DocPatchOp 와 같은 모양이다(좌표 필드만 뺀 부분집합).
    (args) => diagramPatch({ file: args.file, ops: args.ops as DocPatchOp[] }),
  );

  for (const r of RESOURCES) {
    server.registerResource(r.name, r.uri, { mimeType: r.mimeType, description: r.description }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: r.mimeType, text: fs.readFileSync(`${REPO_ROOT}${r.rel}`, "utf8") }],
    }));
  }
  return server;
}
