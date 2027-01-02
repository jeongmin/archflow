/** A document with a `default: true` view: which picture `export` and `check` draw, and what `check` is about. */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { formatDiagnosticsText, groupDiagnostics, render, runCheck } from "./index.js";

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

describe("layout defects that only the default view has", () => {
  const platform = fs.readFileSync(path.join(REPO, "fixtures/platform.arch.yaml"), "utf8");
  /** `overview` collapses two containers: their titles do not fit the cards, and other lines cross. */
  const OVERVIEW = platform.replace(", default: true", "").replace("- id: overview\n", "- id: overview\n    default: true\n");
  /** Nothing is wrong with the whole document, but the title of `zone` does not fit its card. */
  const CARD = `version: 1
nodes:
  - {id: zone, label: A title that is too long for the card of a collapsed container, children: [{id: a}, {id: b}]}
  - {id: c}
edges:
  - "c -> a | one"
  - "c -> b | two"
views:
  - {id: closed, collapse: [zone], default: true}
`;

  it("come after those of the whole document, marked with the view and as check --view gives them", async () => {
    const plain = await runCheck(OVERVIEW);
    const all = await runCheck(OVERVIEW, { view: "all" });
    const named = await runCheck(OVERVIEW, { view: "overview" });
    const n = all.diagnostics.length;
    expect(plain.diagnostics.slice(0, n)).toEqual(all.diagnostics);
    expect(plain.stats).toEqual(all.stats);
    const added = plain.diagnostics.slice(n);
    expect(added.map((d) => [d.code, d.view])).toEqual([["W401", "overview"], ["W401", "overview"], ["W403", "overview"]]);
    expect(added[2]!.message).toMatch(/^13 edge crossings/);
    for (const { view: _view, ...d } of added) expect(named.diagnostics).toContainEqual(d);
    expect([...all.diagnostics, ...named.diagnostics].some((d) => "view" in d)).toBe(false);
  });

  it("do not repeat an edge without a label under the name of the card", async () => {
    const named = await runCheck(OVERVIEW, { view: "overview" });
    expect(named.diagnostics.map((d) => d.message)).toContain("Edge svcs -> live-captions has no label");
    expect(formatDiagnosticsText((await runCheck(OVERVIEW)).diagnostics)).not.toContain("svcs -> live-captions\n");
  });

  it("decide the exit code of --strict, and edges merged into one line are not missing a label", async () => {
    expect((await runCheck(CARD, { view: "all", strict: true })).exitCode).toBe(0);
    const r = await runCheck(CARD, { strict: true });
    expect(r.diagnostics.map((d) => [d.code, d.view])).toEqual([["W401", "closed"]]);
    expect(r.exitCode).toBe(2);
    expect((await runCheck(CARD)).exitCode).toBe(0);
  });

  it("are marked in the text, in --json and in the groups", async () => {
    const file = path.join(tmp, "overview.arch.yaml");
    fs.writeFileSync(file, OVERVIEW);
    const r = cli("check", file, "--png", "overview.png");
    expect(r.stdout).toMatch(/^W403 {2}W edges {2}9 edge crossings/m);
    expect(r.stdout).toMatch(/^W403 {2}W edges {2}\[in view overview\] {2}13 edge crossings/m);
    expect(r.stdout).toMatch(/^W401 {2}W ×2 {2}\[in view overview\] {2}Label/m);
    expect(r.stdout).toContain("0 error, 19 warning");
    expect(r.stderr).toContain("the counts and the diagnostics without a view are of the whole document");

    const json = JSON.parse(cli("check", file, "--json").stdout) as { code: string; view?: string; line?: number }[];
    expect(json.filter((d) => d.view === "overview").map((d) => [d.code, d.line])).toEqual([["W401", 43], ["W401", 64], ["W403", 74]]);

    const groups = groupDiagnostics((await runCheck(OVERVIEW)).diagnostics);
    expect(groups.map((g) => [g.code, g.view, g.count])).toEqual([
      ["W403", undefined, 1], ["W405", undefined, 14], ["W406", undefined, 1], ["W401", "overview", 2], ["W403", "overview", 1],
    ]);
  });

  it.each([
    ["the fixture with its own default view", platform],
    ["a view that hides the rest, with fewer crossings", platform.replace("match: {kinds: [auth]}", "match: {nodes: [signin, svcs, nginx, encoder]}, others: hide")],
    ["a view without defects", DOC],
  ])("%s: nothing is added", async (_name, source) => {
    const [plain, all] = [await runCheck(source), await runCheck(source, { view: "all" })];
    expect(plain.defaultView).toBeDefined();
    expect([plain.diagnostics, plain.stats, plain.exitCode]).toEqual([all.diagnostics, all.stats, all.exitCode]);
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
