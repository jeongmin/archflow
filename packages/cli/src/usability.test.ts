import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { COMMANDS, helpText, parseArgs } from "./commands.js";
import { render } from "./render.js";
import { formatDiagnosticsJson, formatDiagnosticsText, runCheck, runValidate } from "./index.js";

const REPO = path.resolve(import.meta.dirname, "../../..");
const SHOP = path.join(REPO, "examples/shop.arch.yaml");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archflow-cli-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function cli(args: string[], input?: string) {
  return spawnSync(path.join(REPO, "bin/archflow"), args, { cwd: tmp, encoding: "utf8", input: input ?? "" });
}

const doc = (edge: string) =>
  `version: 1\nkinds: {calls: {color: "#111111"}}\nnodes: [{id: web}, {id: api}]\nedges:\n  - ${edge}\n`;

describe("an edge without quotes", () => {
  it.each([
    ["a mapping and a comment", "web -> api : calls #sync", '- "web -> api : calls #sync"'],
    ["a mapping", "web -> api : calls | the request", '- "web -> api : calls | the request"'],
    ["a lost tag", "web -> api #sync", '- "web -> api #sync"'],
    ["a lost tag and label", "web -> api #sync | hi  # a note", '- "web -> api #sync | hi"'],
    ["no spaces around the arrow", "web->api : calls", '- "web -> api : calls"'],
    ["a colon and no kind", "web -> api :", '- "web -> api :"'],
  ])("gives one diagnostic with the corrected line: %s", async (_n, written, corrected) => {
    const source = doc(written).replace(/^kinds.*\n/m, written.includes("calls") ? "$&" : "");
    for (const diagnostics of [
      runValidate(source).diagnostics,
      (await runCheck(source)).diagnostics,
      (await render(source)).diagnostics,
    ]) {
      expect(diagnostics.map((d) => [d.code, d.severity, d.path])).toEqual([["E106", "error", ["edges", 0]]]);
      expect(diagnostics[0]!.message).toContain("must be quoted");
      expect(diagnostics[0]!.hint).toBe(`Write it as: ${corrected}`);
    }
  });

  it("the corrected line passes, and other diagnostics of the document stay", () => {
    expect(runValidate(doc('"web -> api : calls #sync"')).diagnostics).toEqual([]);
    const both = runValidate(doc("web -> api #sync") + '  - "web -> nowhere"\n').diagnostics;
    expect(both.map((d) => [d.code, d.path[1]])).toEqual([["E106", 0], ["E201", 1], ["W302", "calls"]]);
  });

  it("is not reported for a comment, an object edge or a quoted line", () => {
    for (const edges of [
      '  - "web -> api" # a note #1\n',
      "  - web -> api\n  #commented-out\n",
      "  - {from: web, to: api} #note\n",
      "  - from: web\n    to: api #note\n",
    ]) {
      const source = `version: 1\nnodes: [{id: web}, {id: api}]\nedges:\n${edges}`;
      expect(runValidate(source).diagnostics).toEqual([]);
    }
  });

  it("a line YAML cannot parse gets the corrected line as the hint of E000", () => {
    const [d] = runValidate(doc("web -> api : calls | auth: token")).diagnostics;
    expect(d).toMatchObject({ code: "E000", hint: 'Write it as: - "web -> api : calls | auth: token"' });
  });
});

describe("a label written after ':'", () => {
  const hint = (edge: string) => runValidate(doc(edge)).diagnostics.find((d) => d.code === "E203")!.hint;

  it("E203 shows the line with the label after '|'", () => {
    expect(hint('"web -> api : query"')).toContain('A label goes after "|", not after ":": "web -> api | query"');
    expect(hint('"web <-> api : reads the data #t"')).toContain('"web <-> api #t | reads the data"');
  });

  it("says nothing about labels when the edge has one already or is an object", () => {
    expect(hint('"web -> api : query | q"')).toBe("Defined kinds: default, calls");
    expect(hint("{from: web, to: api, kind: query}")).toBe("Defined kinds: default, calls");
  });
});

describe("a repeated code in the text output", () => {
  const source = 'version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\nedges: ["a -> b", "b -> c"]\n';

  it("is written once with its count, every item and one hint; --json keeps one entry per item", async () => {
    const { diagnostics } = await runCheck(source);
    const text = formatDiagnosticsText(diagnostics);
    expect(text).toContain("W405  W ×2  Edge … has no label\n      edges.0  a -> b\n      edges.1  b -> c\n      ↳ Say");
    expect(text.match(/↳ Say/g)).toHaveLength(1);
    expect(text).toContain("0 error, 2 warning");
    expect(JSON.parse(formatDiagnosticsJson(diagnostics))).toEqual(diagnostics);
  });

  it("keeps each hint when they differ, and names whole messages that share nothing", () => {
    const text = formatDiagnosticsText([
      { code: "E104", severity: "error", message: "Wrong type; expected string", path: ["a"], hint: "one" },
      { code: "E104", severity: "error", message: "Out of range", path: ["b"], hint: "two" },
    ]);
    expect(text).toContain("E104  E ×2\n      a  Wrong type; expected string\n        ↳ one\n      b  Out of range\n        ↳ two");
  });

  it("stops after the item limit", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      ({ code: "W405", severity: "warning" as const, message: "same", path: ["edges", i] }));
    const text = formatDiagnosticsText(many);
    expect(text).toContain("edges.49");
    expect(text).not.toContain("edges.50");
    expect(text).toContain("…and 10 more");
  });
});

describe("arguments", () => {
  it.each([
    [["export", SHOP, "--pgn", "out.png"], 'Unknown flag "--pgn"; did you mean --png?'],
    [["export", SHOP, "--png=out.png"], "write the value after a space, --png out.png"],
    [["export", SHOP, "--png"], "--png needs a value: --png out.png"],
    [["check", SHOP, "--view", "--json"], "--view needs a value: --view id"],
    [["check", SHOP, "--theme", "blue"], '--theme takes light or dark, not "blue"'],
    [["validate", SHOP, "--png", "a.png"], 'Unknown flag "--png"'],
    [["validate", SHOP, SHOP], "One file at a time"],
    [["fmt", "-", "--write"], "--write cannot rewrite standard input"],
  ])("%j is a usage error that lists the flags", (argv, message) => {
    const parsed = parseArgs(argv);
    expect(parsed.kind).toBe("error");
    const text = (parsed as { message: string }).message;
    expect(text).toContain(message);
    expect(text).toContain(`Flags of archflow ${argv[0]}: ${COMMANDS.find((c) => c.name === argv[0])!.flags[0]!.name}`);
  });

  it("an unknown flag exits 2 and writes nothing", () => {
    const r = cli(["export", SHOP, "--pgn", "out.png"]);
    expect([r.status, r.stdout]).toEqual([2, ""]);
    expect(r.stderr).toContain("--pgn");
    expect(fs.existsSync(path.join(tmp, "out.png"))).toBe(false);
  });

  it("every command has help that lists its flags, and the top level lists the commands", () => {
    for (const c of COMMANDS) {
      for (const argv of [[c.name, "--help"], [c.name, "x", "-h"], ["help", c.name]]) {
        expect(parseArgs(argv)).toEqual({ kind: "help", command: c });
      }
      const help = helpText(c);
      for (const f of c.flags) expect(help).toContain(f.name);
      expect(help).toContain("Example:");
      expect(help).toContain("Exit codes:");
      expect(helpText()).toContain(c.summary);
    }
  });

  it("help and version go to stdout with exit 0", () => {
    for (const argv of [["--help"], ["-h"], ["help"], ["check", "--help"]]) {
      const r = cli(argv);
      expect([r.status, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toContain("Usage: archflow");
    }
    expect(cli(["--version"]).stdout).toMatch(/^archflow \d+\.\d+\.\d+\n$/);
  });

  it("no command and a missing file stay errors on stderr", () => {
    for (const argv of [[], ["check"]]) {
      const r = cli(argv);
      expect([r.status, r.stdout]).toEqual([2, ""]);
      expect(r.stderr).not.toBe("");
    }
  });
});

describe("- reads standard input", () => {
  const source = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges: ["a -> b | go"]\n';

  it.each([
    ["validate", "no problems found"],
    ["check", "no problems found"],
    ["export", "<svg"],
    ["fmt", source],
  ])("%s -", (command, expected) => {
    const r = cli([command, "-"], source);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(expected);
  });

  it("fmt - --write is a usage error", () => {
    const r = cli(["fmt", "-", "--write"], source);
    expect([r.status, r.stdout]).toEqual([2, ""]);
    expect(fs.existsSync(path.join(tmp, "-"))).toBe(false);
  });
});

describe("an unknown view", () => {
  it("fails export and check with the views of the document, and writes nothing", () => {
    for (const command of ["export", "check"]) {
      const r = cli([command, SHOP, "--view", "nope", "--png", "v.png"]);
      expect(r.status).toBe(1);
      expect(r.stdout + r.stderr).toContain("Available views: all, payment, async");
      expect(fs.existsSync(path.join(tmp, "v.png"))).toBe(false);
    }
  });

  it("known views and all still render", async () => {
    const source = fs.readFileSync(SHOP, "utf8");
    for (const view of [null, "all", "payment"]) expect((await render(source, { view })).scene).toBeDefined();
    expect((await render(source, { view: "nope" })).scene).toBeUndefined();
  });
});
