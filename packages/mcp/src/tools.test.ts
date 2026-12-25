import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { diagramPatch, diagramRead, diagramRender, diagramWrite } from "./tools.js";
import type { ToolResult } from "./tools.js";

const REPO = path.resolve(import.meta.dirname, "../../..");
const PLATFORM = path.join(REPO, "fixtures/platform.arch.yaml");

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "archflow-mcp-"));
afterAll(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

let dir: string;
let seq = 0;
beforeEach(() => {
  dir = path.join(tmpRoot, String(seq++));
  fs.mkdirSync(dir);
});

/** LF 로 적고 필요하면 CRLF 로 바꿔 디스크에 둔다. */
function put(name: string, lfText: string, eol: "\n" | "\r\n" = "\n"): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, eol === "\n" ? lfText : lfText.replace(/\n/g, "\r\n"));
  return file;
}

function body(r: ToolResult): Record<string, unknown> {
  const t = r.content[0];
  if (t?.type !== "text") throw new Error("첫 콘텐츠가 텍스트가 아님");
  return JSON.parse(t.text) as Record<string, unknown>;
}

const DOC = `# 사람이 남긴 주석
version: 1
nodes:
  - id: zone
    label: Zone
    children:
      - {id: api, label: API, position: [40, 20]}
      - {id: worker, label: Worker}
  - {id: db, label: DB}
edges:
  - "api -> db"
  - "worker -> db"
views:
  - id: core
    match: {nodes: [api, db]}
`;

describe("공통 — file 경로 규칙", () => {
  it.each([
    ["상대 경로", "fixtures/platform.arch.yaml"],
    ["확장자", "/tmp/diagram.yaml"],
    ["확장자(.arch.yml)", "/tmp/diagram.arch.yml"],
  ])("%s 는 거부", async (_n, file) => {
    for (const r of [
      await diagramRead({ file }),
      await diagramRender({ file }),
      await diagramWrite({ file, yaml: "version: 1\nnodes: []\n", create: true }),
      await diagramPatch({ file, ops: [{ op: "node.remove", id: "a" }] }),
    ]) {
      expect(r.isError).toBe(true);
      expect(r.content[0]).toMatchObject({ type: "text" });
    }
  });
});

describe("diagram_read", () => {
  it("outline 스냅숏 — fixtures/platform.arch.yaml", async () => {
    const r = await diagramRead({ file: PLATFORM });
    expect(r.isError).toBeUndefined();
    expect(r.content[0]).toMatchObject({ type: "text" });
    expect((r.content[0] as { text: string }).text).toMatchSnapshot();
  });

  it("yaml 은 LF 원문, normalized 는 검증된 문서", async () => {
    const file = put("a.arch.yaml", DOC, "\r\n");
    expect(await diagramRead({ file, format: "yaml" })).toEqual({ content: [{ type: "text", text: DOC }] });
    const n = body(await diagramRead({ file, format: "normalized" }));
    expect((n.doc as { nodes: unknown[] }).nodes).toHaveLength(2);
  });
});

describe("diagram_render", () => {
  it("진단·stats 텍스트와 PNG 이미지를 돌려준다", async () => {
    const r = await diagramRender({ file: PLATFORM });
    const summary = body(r);
    expect(summary.exitCode).toBe(0);
    expect(summary.stats).toMatchObject({ nodes: 18, edges: 14 });
    const img = r.content[1];
    expect(img).toMatchObject({ type: "image", mimeType: "image/png" });
    const png = Buffer.from((img as { data: string }).data, "base64");
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("image: false 면 텍스트만, 검증 에러면 이미지 없이 진단만", async () => {
    expect((await diagramRender({ file: PLATFORM, image: false })).content).toHaveLength(1);
    const bad = put("bad.arch.yaml", 'version: 1\nnodes:\n  - {id: a}\nedges:\n  - "a -> ghost"\n');
    const r = await diagramRender({ file: bad });
    expect(r.content).toHaveLength(1);
    expect(body(r).errors).toBeGreaterThan(0);
  });
});

describe("diagram_write", () => {
  it("create 규칙 — 없는 파일은 create 없이 거부, 있는 파일은 create 로 거부", async () => {
    const missing = path.join(dir, "new.arch.yaml");
    expect((await diagramWrite({ file: missing, yaml: DOC })).isError).toBe(true);
    expect(fs.existsSync(missing)).toBe(false);

    const yaml = "version: 1\nnodes:\n  - {id: a, label: A}\n";
    const created = await diagramWrite({ file: missing, yaml, create: true });
    expect(body(created).applied).toBe(true);
    expect(fs.readFileSync(missing, "utf8")).toBe(yaml);
    expect((await diagramWrite({ file: missing, yaml, create: true })).isError).toBe(true);
  });

  it("S5: 기존 position 을 바꾸면 거부하고 파일 바이트는 그대로", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramWrite({ file, yaml: DOC.replace("position: [40, 20]", "position: [80, 20]") });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ applied: false, violations: [{ nodeId: "api", field: "position", kind: "changed" }] });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("S5: 새 position/size 를 만들면 거부하고 파일 바이트는 그대로", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramWrite({ file, yaml: DOC.replace("{id: db, label: DB}", "{id: db, label: DB, size: [10, 10]}") });
    expect(body(r)).toMatchObject({ applied: false, violations: [{ nodeId: "db", field: "size", kind: "added" }] });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("검증 에러가 나면 거부하고 파일 바이트는 그대로", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramWrite({ file, yaml: DOC.replace('"worker -> db"', '"worker -> ghost"') });
    expect(r.isError).toBe(true);
    const b = body(r) as { applied: boolean; diagnostics: { code: string; severity: string; line?: number }[] };
    expect(b.applied).toBe(false);
    expect(b.diagnostics).toContainEqual(expect.objectContaining({ code: "E201", severity: "error" }));
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("S7: CRLF 파일에 LF YAML 을 써도 CRLF 로 남는다", async () => {
    const file = put("a.arch.yaml", DOC, "\r\n");
    const next = DOC.replace("label: Zone", "label: Zone 2").replace(
      "  - {id: db, label: DB}\n",
      "  - {id: db, label: DB}\n  - {id: cache, label: Cache}\n",
    );
    const r = await diagramWrite({ file, yaml: next });
    expect(body(r).applied).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe(next.replace(/\n/g, "\r\n"));
  });

  it("주석이 사라지면 쓰되 경고한다", async () => {
    const file = put("a.arch.yaml", DOC);
    const b = body(await diagramWrite({ file, yaml: DOC.replace("# 사람이 남긴 주석\n", "") }));
    expect(b.applied).toBe(true);
    expect(String((b.warnings as string[])[0])).toContain("1 comment disappeared");
  });
});

describe("diagram_patch", () => {
  it("S6: node.remove cascade — 엣지·뷰 참조까지 지우고 검증을 통과해 쓴다", async () => {
    const file = put("a.arch.yaml", DOC);
    const r = await diagramPatch({ file, ops: [{ op: "node.remove", id: "zone" }] });
    const b = body(r);
    expect(b.applied).toBe(true);
    expect(b.appliedOps).toEqual([
      { op: "edge.remove", id: "worker->db~0" },
      { op: "edge.remove", id: "api->db~0" },
      { op: "node.remove", id: "zone" },
      { op: "view.upsert", view: { id: "core", match: { nodes: ["db"] } } },
    ]);
    const out = fs.readFileSync(file, "utf8");
    expect(out).not.toContain("api");
    expect(out).toContain("# 사람이 남긴 주석");
    expect(body(await diagramRender({ file, image: false })).errors).toBe(0);
  });

  it("node.move 로 부모가 바뀌면 position 이 지워진 채 쓴다", async () => {
    const file = put("a.arch.yaml", DOC);
    const b = body(await diagramPatch({ file, ops: [{ op: "node.move", id: "api", parentId: null }] }));
    expect(b.applied).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toContain("- {id: api, label: API}\n");
  });

  it("S5: position 을 쓰는 op 는 거부하고 파일 바이트는 그대로", async () => {
    const file = put("a.arch.yaml", DOC, "\r\n");
    const before = fs.readFileSync(file);
    for (const op of [
      { op: "node.set", id: "api", field: "position", value: { x: 1, y: 1 } },
      { op: "node.set", id: "db", field: "size", value: { w: 1, h: 1 } },
      { op: "node.add", parentId: null, node: { id: "n", position: { x: 0, y: 0 } } },
    ] as const) {
      const r = await diagramPatch({ file, ops: [{ op: "node.set", id: "db", field: "label", value: "X" }, op] });
      expect(r.isError).toBe(true);
      expect(body(r).applied).toBe(false);
      expect(fs.readFileSync(file).equals(before)).toBe(true);
    }
  });

  it("결과가 검증 에러면 거부하고 파일 바이트는 그대로", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramPatch({ file, ops: [{ op: "edge.add", edge: { from: "api", to: "ghost" } }] });
    expect(body(r).applied).toBe(false);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("S7: CRLF 파일에 patch 를 적용해도 CRLF 로 남는다(블록 삽입 포함 — #43 경로)", async () => {
    const file = put("a.arch.yaml", DOC, "\r\n");
    const r = await diagramPatch({
      file,
      ops: [
        { op: "node.add", parentId: "zone", node: { id: "cache", label: "Cache", tags: ["hot"] } },
        { op: "edge.add", edge: { from: "cache", to: "db" } },
        { op: "node.set", id: "zone", field: "layout", value: { mode: "row", gap: 16 } },
        { op: "node.remove", id: "worker" },
      ],
    });
    expect(body(r).applied).toBe(true);
    const out = fs.readFileSync(file, "utf8");
    expect(out).toContain("cache");
    expect(out.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("혼합 EOL 파일은 지배 EOL 로 통일되고 결과에 적힌다", async () => {
    const file = path.join(dir, "mixed.arch.yaml");
    const crlf = DOC.replace(/\n/g, "\r\n");
    fs.writeFileSync(file, crlf.replace("version: 1\r\n", "version: 1\n"));
    const b = body(await diagramPatch({ file, ops: [{ op: "node.set", id: "db", field: "label", value: "DB2" }] }));
    expect(b.applied).toBe(true);
    expect((b.notes as string[]).some((n) => n.includes("CRLF"))).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe(crlf.replace("label: DB}", "label: DB2}"));
  });
});
