/** A document with a `default: true` view: which picture `export` and `check` draw, and what `check` is about. */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { render, runCheck } from "./index.js";

const REPO = path.resolve(import.meta.dirname, "../../..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archflow-default-view-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function cli(...args: string[]) {
  return spawnSync(path.join(REPO, "bin/archflow"), args, { cwd: tmp, encoding: "utf8" });
}

/** The default view hides `c` and `d`, and with them the edge that has no label (W405). */
const DOC = `version: 1
nodes: [{id: a}, {id: b}, {id: c}, {id: d}]
edges:
  - "a -> b | go"
  - "c -> d"
views:
  - {id: other, match: {nodes: [c, d]}}
  - {id: front, match: {nodes: [a, b]}, others: hide, default: true}
`;
const FILE = path.join(tmp, "doc.arch.yaml");
fs.writeFileSync(FILE, DOC);

describe("render", () => {
  it("draws the default view without a view, and everything with all", async () => {
    const plain = await render(DOC);
    expect(plain.defaultView).toBe("front");
    for (const ext of ["svg", "pngInputSvg", "html"] as const) {
      expect(plain[ext]).toBe((await render(DOC, { view: "front" }))[ext]);
    }
    const all = await render(DOC, { view: "all" });
    expect(all.svg).not.toBe(plain.svg);
    expect(all.svg).toBe((await render(DOC.replace(", default: true", ""))).svg);
  });

  it("names the default view only when the caller named none", async () => {
    for (const view of ["front", "other", "all"]) expect((await render(DOC, { view })).defaultView).toBeUndefined();
  });
});

describe("runCheck", () => {
  it("draws the default view, but the diagnostics and stats are of the whole document", async () => {
    const plain = await runCheck(DOC);
    const all = await runCheck(DOC, { view: "all" });
    expect(plain.defaultView).toBe("front");
    expect(plain.svg).toBe((await runCheck(DOC, { view: "front" })).svg);
    expect(plain.diagnostics.map((d) => [d.code, d.path])).toEqual([["W405", ["edges", 1]]]);
    expect([plain.diagnostics, plain.stats]).toEqual([all.diagnostics, all.stats]);
    expect(plain.stats).toMatchObject({ nodes: 4, edges: 2 });
    expect((await runCheck(DOC, { strict: true })).exitCode).toBe(2);
  });

  it("a view that is named is checked alone, also when it is the default one", async () => {
    const r = await runCheck(DOC, { view: "front", strict: true });
    expect([r.exitCode, r.diagnostics, r.defaultView]).toEqual([0, [], undefined]);
    expect(r.stats).toMatchObject({ nodes: 2, edges: 1 });
  });
});

describe("the commands say that they drew the default view", () => {
  it("export", () => {
    expect(cli("export", FILE).stderr).toBe(
      "export ok — nodes 4, edges 1, view front (the default view of the document; --view all draws everything)\n",
    );
    expect(cli("export", FILE, "--view", "all").stderr).toBe("export ok — nodes 4, edges 2\n");
  });

  it("check, when it writes a picture", () => {
    const r = cli("check", FILE, "--png", "out.png");
    expect(r.stdout).toContain("W405");
    expect(r.stderr).toContain("the png shows view front (the default view");
    expect(r.stderr).toContain("the diagnostics and counts are of the whole document");
    expect(r.stderr).toMatch(/^nodes 4 \(leaves 4\), edges 2, /m);
    expect(cli("check", FILE).stderr).toMatch(/^nodes 4 .*\n$/);
  });
});

describe("a document without a default view", () => {
  const files = ["examples", "fixtures"].flatMap((d) =>
    fs.readdirSync(path.join(REPO, d)).filter((f) => f.endsWith(".arch.yaml")).map((f) => `${d}/${f}`));
  const sources = files.map((f) => [f, fs.readFileSync(path.join(REPO, f), "utf8")] as const)
    .filter(([, source]) => !/default: true/.test(source));

  it("is among the examples and the fixtures", () => expect(sources.length).toBeGreaterThan(2));

  it.each(sources)("%s: nothing is different from --view all", async (_name, source) => {
    const [plain, all] = [await render(source), await render(source, { view: "all" })];
    expect([plain.svg, plain.pngInputSvg, plain.html]).toEqual([all.svg, all.pngInputSvg, all.html]);
    expect("defaultView" in plain).toBe(false);
    expect(await runCheck(source)).toEqual(await runCheck(source, { view: "all" }));
  });
});
