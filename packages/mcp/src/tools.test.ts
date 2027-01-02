import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { diagramPatch, diagramRead, diagramRender, diagramWrite } from "./tools.js";
import type { ToolResult } from "./tools.js";

/** Every SVG `diagram_render` hands to the rasteriser; the real one still runs. */
const rasterised = vi.hoisted((): string[] => []);
/** Set to make the next `runCheck` throw. */
const brokenCheck = vi.hoisted(() => ({ next: false }));
vi.mock("@archflow/cli", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@archflow/cli")>();
  return {
    ...actual,
    runCheck: (...args: Parameters<typeof actual.runCheck>) => {
      if (!brokenCheck.next) return actual.runCheck(...args);
      brokenCheck.next = false;
      return Promise.reject(new Error("layout engine down"));
    },
    svgToPng: (...args: Parameters<typeof actual.svgToPng>) => {
      rasterised.push(args[0]);
      return actual.svgToPng(...args);
    },
  };
});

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

/** Written with LF, converted to CRLF if needed and put on disk. */
function put(name: string, lfText: string, eol: "\n" | "\r\n" = "\n"): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, eol === "\n" ? lfText : lfText.replace(/\n/g, "\r\n"));
  return file;
}

function body(r: ToolResult): Record<string, unknown> {
  const t = r.content[0];
  if (t?.type !== "text") throw new Error("the first content item is not text");
  return JSON.parse(t.text) as Record<string, unknown>;
}

const DOC = `# comment left by a person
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

describe("common: file path rules", () => {
  it.each([
    ["relative path", "fixtures/platform.arch.yaml"],
    ["extension", "/tmp/diagram.yaml"],
    ["extension(.arch.yml)", "/tmp/diagram.arch.yml"],
  ])("%s is rejected", async (_n, file) => {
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
  it("outline snapshot: fixtures/platform.arch.yaml", async () => {
    const r = await diagramRead({ file: PLATFORM });
    expect(r.isError).toBeUndefined();
    expect(r.content[0]).toMatchObject({ type: "text" });
    expect((r.content[0] as { text: string }).text).toMatchSnapshot();
  });

  it("yaml is the source in LF, normalized is the validated document", async () => {
    const file = put("a.arch.yaml", DOC, "\r\n");
    expect(await diagramRead({ file, format: "yaml" })).toEqual({ content: [{ type: "text", text: DOC }] });
    const n = body(await diagramRead({ file, format: "normalized" }));
    expect((n.doc as { nodes: unknown[] }).nodes).toHaveLength(2);
  });
});

describe("diagram_render", () => {
  it("returns diagnostics and stats text plus a PNG image", async () => {
    const r = await diagramRender({ file: PLATFORM });
    const summary = body(r);
    expect(summary.exitCode).toBe(0);
    expect(summary.stats).toMatchObject({ nodes: 18, edges: 14 });
    const img = r.content[1];
    expect(img).toMatchObject({ type: "image", mimeType: "image/png" });
    const png = Buffer.from((img as { data: string }).data, "base64");
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("image: false gives text only; validation errors give diagnostics without an image", async () => {
    expect((await diagramRender({ file: PLATFORM, image: false })).content).toHaveLength(1);
    const bad = put("bad.arch.yaml", 'version: 1\nnodes:\n  - {id: a}\nedges:\n  - "a -> ghost"\n');
    const r = await diagramRender({ file: bad });
    expect(r.content).toHaveLength(1);
    expect(body(r).errors).toBeGreaterThan(0);
  });

  it("theme: renders the other mode of the document, and leaves the file as it is", async () => {
    const source = 'version: 1\nnodes:\n  - {id: a}\n';
    const file = put("light.arch.yaml", source);
    rasterised.length = 0;
    await diagramRender({ file });
    await diagramRender({ file, theme: "dark" });
    expect(rasterised[0]).not.toContain("#0d1117");
    expect(rasterised[1]).toContain('fill="#0d1117"');
    expect(fs.readFileSync(file, "utf8")).toBe(source);
  });

  it("edge flow: rasterises a static SVG, the same PNG as without animated", async () => {
    const series = fs.readFileSync(path.join(REPO, "examples/shop.en.arch.yaml"), "utf8");
    const animated = series.replace('color: "#2563eb", width: 2}', 'color: "#2563eb", width: 2, animated: true}');
    expect(animated).not.toBe(series);
    const png = async (name: string, text: string) =>
      (await diagramRender({ file: put(name, text) })).content[1];

    rasterised.length = 0;
    const moving = await png("animated.arch.yaml", animated);
    expect(rasterised).toHaveLength(1);
    expect(rasterised[0]).toContain("<svg");
    expect(rasterised[0]).not.toContain("af-flow");
    expect(moving).toMatchObject({ type: "image" });
    expect(moving).toEqual(await png("plain.arch.yaml", series));
  });
});

describe("a document with a default view", () => {
  /** The default view hides `c` and `d`, and with them the edge that has no label (W405). */
  const source = [
    "version: 1", "nodes: [{id: a}, {id: b}, {id: c}, {id: d}]", "edges:", '  - "a -> b | go"', '  - "c -> d"',
    "views:", "  - {id: front, match: {nodes: [a, b]}, others: hide, default: true}", "",
  ].join("\n");

  it("render shows that view and says so; diagnostics and stats are of the whole document", async () => {
    const file = put("d.arch.yaml", source);
    rasterised.length = 0;
    const plain = await diagramRender({ file });
    const front = await diagramRender({ file, view: "front" });
    const all = body(await diagramRender({ file, view: "all" }));
    expect(rasterised[0]).toBe(rasterised[1]);
    expect(rasterised[0]).not.toBe(rasterised[2]);
    expect(plain.content[1]).toEqual(front.content[1]);

    const { view, note, ...rest } = body(plain);
    expect(view).toBe("front");
    expect(note).toContain("diagnostics and stats are of the whole document");
    expect(rest).toEqual(all);
    expect(rest).toMatchObject({ warnings: 1, stats: { nodes: 4, edges: 2 }, diagnostics: [{ code: "W405" }] });
    expect(body(front)).toMatchObject({ warnings: 0, stats: { nodes: 2, edges: 1 } });
    expect(body(await diagramRender({ file, image: false }))).toEqual(all);
  });

  it("write and patch return the diagnostics and stats that render gives", async () => {
    const file = path.join(dir, "d.arch.yaml");
    const same = async (written: ToolResult) => {
      const w = body(written);
      const r = body(await diagramRender({ file }));
      expect([w.diagnostics, w.stats, w.warningCount]).toEqual([r.diagnostics, r.stats, r.warnings]);
      return w;
    };
    expect((await same(await diagramWrite({ file, yaml: source, create: true }))).warningCount).toBe(1);
    const patched = await same(
      await diagramPatch({ file, ops: [{ op: "node.add", parentId: null, node: { id: "outside" } }] }),
    );
    expect(patched.stats).toMatchObject({ nodes: 5 });
  });

  it("defects that only that view has are groups of their own with view, and the result says what that means", async () => {
    const platform = fs.readFileSync(PLATFORM, "utf8");
    const file = put("o.arch.yaml", platform.replace(", default: true", "").replace("- id: overview\n", "- id: overview\n    default: true\n"));
    const all = body(await diagramRender({ file, view: "all" }));
    const meaning = 'diagnostics with view: "overview" are defects of the default view that the whole document does not have; '
      + "the others and stats are of the whole document";

    const plain = body(await diagramRender({ file }));
    const groups = plain.diagnostics as { code: string; view?: string; count: number }[];
    expect(groups.filter((g) => g.view === undefined)).toEqual(all.diagnostics);
    expect(groups.filter((g) => g.view !== undefined))
      .toMatchObject([{ code: "W401", view: "overview", count: 2 }, { code: "W403", view: "overview", count: 1 }]);
    expect(plain.warnings).toBe((all.warnings as number) + 3);
    expect(plain.stats).toEqual(all.stats);
    expect(plain.view).toBe("overview");
    expect(plain.note).toContain(meaning);

    const noImage = body(await diagramRender({ file, image: false }));
    expect([noImage.diagnostics, noImage.note, "view" in noImage]).toEqual([groups, meaning, false]);

    const written = body(await diagramWrite({ file, yaml: fs.readFileSync(file, "utf8") }));
    expect([written.diagnostics, written.warningCount]).toEqual([groups, plain.warnings]);
    expect(written.notes).toContain(meaning);
  });

  it("the fixture, whose default view adds nothing, has no view on a group and the note as before", async () => {
    const plain = body(await diagramRender({ file: PLATFORM }));
    expect(plain.diagnostics).toEqual(body(await diagramRender({ file: PLATFORM, view: "all" })).diagnostics);
    expect(plain.note).toBe('The picture shows "auth-view", the default view of the document; diagnostics and stats are of the whole document. Use view: "all" to see everything, view: "auth-view" to check that view alone');
    expect(body(await diagramRender({ file: PLATFORM, image: false }))).not.toHaveProperty("note");
  });
});

describe("diagram_write", () => {
  it("create rules: a missing file is rejected without create, an existing one is rejected with create", async () => {
    const missing = path.join(dir, "new.arch.yaml");
    expect((await diagramWrite({ file: missing, yaml: DOC })).isError).toBe(true);
    expect(fs.existsSync(missing)).toBe(false);

    const yaml = "version: 1\nnodes:\n  - {id: a, label: A}\n";
    const created = await diagramWrite({ file: missing, yaml, create: true });
    expect(body(created).applied).toBe(true);
    expect(fs.readFileSync(missing, "utf8")).toBe(yaml);
    expect((await diagramWrite({ file: missing, yaml, create: true })).isError).toBe(true);
  });

  it("S5: rejects a change to an existing position and leaves the file bytes unchanged", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramWrite({ file, yaml: DOC.replace("position: [40, 20]", "position: [80, 20]") });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ applied: false, violations: [{ nodeId: "api", field: "position", kind: "changed" }] });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("S5: rejects a new position/size and leaves the file bytes unchanged", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramWrite({ file, yaml: DOC.replace("{id: db, label: DB}", "{id: db, label: DB, size: [10, 10]}") });
    expect(body(r)).toMatchObject({ applied: false, violations: [{ nodeId: "db", field: "size", kind: "added" }] });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("rejects on validation errors and leaves the file bytes unchanged", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramWrite({ file, yaml: DOC.replace('"worker -> db"', '"worker -> ghost"') });
    expect(r.isError).toBe(true);
    const b = body(r) as { applied: boolean; diagnostics: { code: string; severity: string; line?: number }[] };
    expect(b.applied).toBe(false);
    expect(b.diagnostics).toContainEqual(expect.objectContaining({ code: "E201", severity: "error" }));
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("S7: writing LF YAML to a CRLF file keeps it CRLF", async () => {
    const file = put("a.arch.yaml", DOC, "\r\n");
    const next = DOC.replace("label: Zone", "label: Zone 2").replace(
      "  - {id: db, label: DB}\n",
      "  - {id: db, label: DB}\n  - {id: cache, label: Cache}\n",
    );
    const r = await diagramWrite({ file, yaml: next });
    expect(body(r).applied).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe(next.replace(/\n/g, "\r\n"));
  });

  it("writes but warns when comments disappear", async () => {
    const file = put("a.arch.yaml", DOC);
    const b = body(await diagramWrite({ file, yaml: DOC.replace("# comment left by a person\n", "") }));
    expect(b.applied).toBe(true);
    expect(String((b.warnings as string[])[0])).toContain("1 comment disappeared");
  });
});

describe("diagram_patch", () => {
  it("S6: node.remove cascade: removes edge and view references too, passes validation and writes", async () => {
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
    expect(out).toContain("# comment left by a person");
    expect(body(await diagramRender({ file, image: false })).errors).toBe(0);
  });

  it("writes with position removed when node.move changes the parent", async () => {
    const file = put("a.arch.yaml", DOC);
    const b = body(await diagramPatch({ file, ops: [{ op: "node.move", id: "api", parentId: null }] }));
    expect(b.applied).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toContain("- {id: api, label: API}\n");
  });

  it("S5: rejects ops that write position and leaves the file bytes unchanged", async () => {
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

  it("rejects when the result has validation errors and leaves the file bytes unchanged", async () => {
    const file = put("a.arch.yaml", DOC);
    const before = fs.readFileSync(file);
    const r = await diagramPatch({ file, ops: [{ op: "edge.add", edge: { from: "api", to: "ghost" } }] });
    expect(body(r).applied).toBe(false);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("S7: patching a CRLF file keeps it CRLF (including block insertion, the #43 path)", async () => {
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

  it("a mixed-EOL file is unified to the dominant EOL and the result says so", async () => {
    const file = path.join(dir, "mixed.arch.yaml");
    const crlf = DOC.replace(/\n/g, "\r\n");
    fs.writeFileSync(file, crlf.replace("version: 1\r\n", "version: 1\n"));
    const b = body(await diagramPatch({ file, ops: [{ op: "node.set", id: "db", field: "label", value: "DB2" }] }));
    expect(b.applied).toBe(true);
    expect((b.notes as string[]).some((n) => n.includes("CRLF"))).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe(crlf.replace("label: DB}", "label: DB2}"));
  });
});

describe("diagnostics of the write tools", () => {
  type Group = {
    code: string; severity: string; count: number; message?: string; hint?: string;
    items: { path: (string | number)[]; detail?: string; line?: number }[];
  };
  type Written = {
    applied: boolean; errorCount: number; warningCount: number; diagnostics: Group[];
    stats?: { nodes: number; edges: number } | null; notes: string[];
  };
  const UNLABELLED = 'version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\nedges:\n  - "a -> b"\n  - "b -> c"\n';
  const GROUPED: Group = {
    code: "W405", severity: "warning", count: 2, message: "Edge … has no label",
    hint: "Say what flows along it with a | label",
    items: [{ path: ["edges", 0], detail: "a -> b", line: 4 }, { path: ["edges", 1], detail: "b -> c", line: 5 }],
  };

  it("write returns the layout diagnostics and stats, grouped, without a picture", async () => {
    const file = path.join(dir, "w.arch.yaml");
    const r = await diagramWrite({ file, yaml: UNLABELLED, create: true });
    expect(r.content).toHaveLength(1);
    expect(body(r) as unknown as Written).toMatchObject({
      applied: true, errorCount: 0, warningCount: 2, diagnostics: [GROUPED], stats: { nodes: 3, edges: 2 },
    });
    const render = body(await diagramRender({ file, image: false })) as { diagnostics: Group[]; warnings: number };
    expect(render.diagnostics).toEqual([GROUPED]);
    expect(render.warnings).toBe(2);
  });

  it("patch returns them too, also when nothing changes the file", async () => {
    const file = put("p.arch.yaml", UNLABELLED);
    const r = await diagramPatch({ file, ops: [{ op: "edge.set", id: "a->b~0", field: "label", value: "go" }] });
    const b = body(r) as unknown as Written;
    expect(b.diagnostics).toMatchObject([{ code: "W405", count: 1, items: [{ path: ["edges", 1] }] }]);
    expect(b.stats).toMatchObject({ edges: 2 });
    const again = body(await diagramWrite({ file, yaml: fs.readFileSync(file, "utf8") })) as unknown as Written;
    expect(again.diagnostics).toEqual(b.diagnostics);
  });

  it("layout and validation items carry the line in a CRLF file, also after a patch shifts them", async () => {
    const source = `# comment
version: 1

nodes:
  - {id: a}
  - {id: b}
edges:
  # the only line
  - from: a
    to: b
`;
    const file = put("l.arch.yaml", source, "\r\n");
    const render = body(await diagramRender({ file, image: false })) as { diagnostics: Group[] };
    expect(render.diagnostics).toMatchObject([{ code: "W405", items: [{ path: ["edges", 0], line: 9 }] }]);

    const patched = body(await diagramPatch({
      file, ops: [{ op: "node.add", parentId: null, node: { id: "c", variant: "gone" } }],
    })) as unknown as Written;
    expect(patched.applied).toBe(false);
    // Not a line number: this document was never written, and the caller sent ops.
    expect(patched.diagnostics.find((d) => d.code === "E204")?.items)
      .toEqual([{ path: ["nodes", 2, "variant"], patchedText: "variant: gone" }]);

    const added = body(await diagramPatch({
      file, ops: [{ op: "node.add", parentId: null, node: { id: "c" } }],
    })) as unknown as Written;
    expect(added.diagnostics).toMatchObject([{ code: "W405", items: [{ path: ["edges", 0], line: 10 }] }]);
    expect(fs.readFileSync(file, "utf8").split("\r\n")[10 - 1]).toBe("  - from: a");
  });

  it("a rejected patch gives the text of each offending line instead of its number, and says where it is", async () => {
    const source = 'version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\nedges:\n  - "a -> b | go"\n  - "b -> c | on"\n';
    const file = put("r.arch.yaml", source);
    const ops = [
      { op: "node.remove", id: "a" },
      { op: "edge.add", edge: { from: "b", to: "ghost", label: "x" } },
    ] as const;
    const r = body(await diagramPatch({ file, ops: [...ops] })) as unknown as Written;
    expect(r.applied).toBe(false);
    // Line 5 of the patched document, and line 5 of the file is another edge.
    expect(r.diagnostics).toMatchObject([{ code: "E201", items: [{ path: ["edges", 1, "to"], patchedText: '- "b -> ghost | x"' }] }]);
    expect(JSON.stringify(r.diagnostics)).not.toContain('"line"');
    expect(r.notes.join(" ")).toContain("are of the document the patch would have produced, not of the file");
    expect(fs.readFileSync(file, "utf8")).toBe(source);

    // The caller of write has the text, so it gets the line.
    const w = body(await diagramWrite({ file, yaml: source.replace("b -> c", "b -> ghost") })) as unknown as Written;
    expect(w.diagnostics).toMatchObject([{ code: "E201", items: [{ path: ["edges", 1, "to"], line: 5 }] }]);
    expect(JSON.stringify(w)).not.toContain("patched");
  });

  it("patchedText of a document on one line is cut", async () => {
    const nodes = Array.from({ length: 40 }, (_, i) => `{id: n${i}}`).join(", ");
    const file = put("one.arch.yaml", `version: 1\nnodes: [${nodes}]\n`);
    const r = body(await diagramPatch({ file, ops: [{ op: "node.set", id: "n0", field: "variant", value: "gone" }] }));
    const [item] = (r.diagnostics as { items: { patchedText: string }[] }[])[0]!.items;
    expect(item!.patchedText).toMatch(/^nodes: \[.{192}…$/);
  });

  it("a failing layout check leaves the write applied", async () => {
    const file = path.join(dir, "f.arch.yaml");
    brokenCheck.next = true;
    const r = await diagramWrite({ file, yaml: UNLABELLED, create: true });
    expect(r.isError).toBeUndefined();
    const b = body(r) as unknown as Written;
    expect(b).toMatchObject({ applied: true, stats: null, errorCount: 0 });
    expect(b.notes.join(" ")).toContain("the layout check failed: layout engine down");
    expect(fs.readFileSync(file, "utf8")).toBe(UNLABELLED);
  });

  it("errors the file already had skip the layout check", async () => {
    const file = put("e.arch.yaml", 'version: 1\nnodes: [{id: a}]\nedges: ["a -> gone"]\n');
    const r = await diagramPatch({ file, ops: [{ op: "node.add", parentId: null, node: { id: "b" } }] });
    const b = body(r) as unknown as Written;
    expect(b).toMatchObject({ applied: true, stats: null, errorCount: 0, diagnostics: [{ code: "E201" }] });
  });

  it.each([
    ["web -> api : calls #sync", '- "web -> api : calls #sync"'],
    ["web -> api #sync", '- "web -> api #sync"'],
  ])("write rejects the unquoted edge %s with one diagnostic", async (written, corrected) => {
    const file = path.join(dir, "q.arch.yaml");
    const yaml = `version: 1\nkinds: {calls: {color: "#111111"}}\nnodes: [{id: web}, {id: api}]\nedges:\n  - ${written}\n`;
    const r = await diagramWrite({ file, yaml, create: true });
    expect(r.isError).toBe(true);
    const b = body(r) as unknown as Written;
    const errors = b.diagnostics.filter((d) => d.severity === "error");
    expect(errors).toMatchObject([{ code: "E106", count: 1, hint: `Write it as: ${corrected}` }]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("render rejects an unknown view and lists the views", async () => {
    const file = put("v.arch.yaml", DOC);
    const r = body(await diagramRender({ file, view: "nope" })) as { diagnostics: Group[]; errors: number };
    expect(r.errors).toBe(1);
    expect(r.diagnostics.find((d) => d.code === "E205")?.hint).toBe("Available views: all, core");
  });
});
