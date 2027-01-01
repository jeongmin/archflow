import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { render } from "./render.js";
import { runValidate, runCheck, exitCodeFor, formatDiagnosticsText } from "./index.js";

describe("runValidate", () => {
  it("the fixtures are clean (exit 0)", () => {
    for (const f of ["minimal", "platform"]) {
      const src = readFileSync(new URL(`../../../fixtures/${f}.arch.yaml`, import.meta.url), "utf8");
      const r = runValidate(src);
      const errs = r.diagnostics.filter((d) => d.severity === "error");
      expect({ f, errs }).toEqual({ f, errs: [] });
      expect(r.exitCode).toBe(0);
    }
  });

  it("a document with errors → exit 1", () => {
    const r = runValidate("version: 1\nnodes:\n  - {id: a}\n  - {id: a}\n");
    expect(r.exitCode).toBe(1);
  });

  it("a YAML parse failure → E000, exit 1", () => {
    const r = runValidate("version: 1\nnodes: [ {id: a} ,, ]\n:");
    expect(r.diagnostics.some((d) => d.code === "E000")).toBe(true);
    expect(r.exitCode).toBe(1);
  });

  it("strict with warnings → exit 2", () => {
    // an unused kind is warning W302
    const r = runValidate("version: 1\nkinds: {x: {color: '#111'}}\nnodes: [{id: a}]\n", { strict: true });
    expect(r.diagnostics.some((d) => d.severity === "warning")).toBe(true);
    expect(r.exitCode).toBe(2);
  });
});

describe("exitCodeFor / format", () => {
  it("precedence: error > strict warning > clean", () => {
    expect(exitCodeFor([{ code: "E1", severity: "error", message: "", path: [] }])).toBe(1);
    expect(exitCodeFor([{ code: "W1", severity: "warning", message: "", path: [] }], true)).toBe(2);
    expect(exitCodeFor([{ code: "W1", severity: "warning", message: "", path: [] }], false)).toBe(0);
  });
  it("the text format includes the code and path", () => {
    const t = formatDiagnosticsText([{ code: "E201", severity: "error", message: "x", path: ["edges", 0, "to"], suggestions: ["nginx"] }]);
    expect(t).toContain("E201");
    expect(t).toContain("edges.0.to");
    expect(t).toContain("nginx");
  });
});

describe("automatic label width (S4)", () => {
  it("the <text> of a long Latin label without a size has no textLength", async () => {
    const r = await render("version: 1\nnodes:\n  - {id: a, label: Amazon Bedrock Runtime}\n");
    const tag = r.svg!.match(/<text[^>]*>Amazon Bedrock Runtime<\/text>/);
    expect(tag).not.toBeNull();
    expect(tag![0]).not.toContain("textLength");
  });
});

describe("runCheck", () => {
  it("layout and lint do not run when validate has errors", async () => {
    const r = await runCheck("version: 1\nnodes:\n  - {id: a}\n  - {id: a}\n");
    expect(r.exitCode).toBe(1);
    expect(r.scene).toBeUndefined();
    expect(r.diagnostics.every((d) => !d.code.startsWith("W4"))).toBe(true);
  });

  it("W4xx carry document paths: an unlabeled edge is edges.<source index>", async () => {
    const src = 'version: 1\nnodes:\n  - {id: a}\n  - {id: b}\n  - {id: c}\nedges:\n  - "a -> b | request"\n  - "b -> c"\n';
    const r = await runCheck(src);
    expect(r.exitCode).toBe(0);
    expect(r.diagnostics.filter((d) => d.code === "W405").map((d) => d.path)).toEqual([["edges", 1]]);
    expect(r.stats).toMatchObject({ nodes: 3, leaves: 3, edges: 2 });
    expect(r.svg).toContain("<svg");
  });

  it("an unknown view id is an error instead of falling back to the whole view", async () => {
    const src = 'version: 1\nnodes: [{id: a}]\nviews:\n  - {id: auth, match: {nodes: [a]}}\n';
    const bad = await runCheck(src, { view: "atuh" });
    expect(bad.exitCode).toBe(1);
    expect(bad.scene).toBeUndefined();
    expect(bad.diagnostics.find((d) => d.code === "E205")?.hint).toContain("auth");
    expect((await runCheck(src, { view: "auth" })).scene).toBeDefined();
    expect((await runCheck(src, { view: "all" })).scene).toBeDefined();
  });

  it("with strict, W4xx warnings fail too", async () => {
    const r = await runCheck('version: 1\nnodes: [{id: a}, {id: b}]\nedges: ["a -> b"]\n', { strict: true });
    expect(r.exitCode).toBe(2);
  });
});

// The comparison scenario is where these defects were first seen by eye. A routing or layout change
// that removes them should update this test, after looking at the picture.
describe("runCheck: line defects of the comparison scenario", () => {
  // This file is where the overlapped lines were first found by eye. The separation pass removes them,
  // so the diagnostic staying silent here is the end-to-end check that both halves agree.
  it("reports no overlapped lines", async () => {
    const src = readFileSync(new URL("../../../evals/compare/scenario/trade.arch.yaml", import.meta.url), "utf8");
    const codes = (await runCheck(src)).diagnostics.map((d) => d.code);
    expect(codes).not.toContain("W410");
  });

  // Same check for labels, which used to lie on boxes and under foreign lines in both files.
  it.each(["trade", "trade-first"])("%s: no label on a box, on another label or under a foreign line", async (name) => {
    const src = readFileSync(new URL(`../../../evals/compare/scenario/${name}.arch.yaml`, import.meta.url), "utf8");
    const codes = (await runCheck(src)).diagnostics.map((d) => d.code);
    expect(codes).not.toContain("W404");
    expect(codes).not.toContain("W409");
  });
});

describe("the theme of the document", () => {
  const doc = (theme: string) => `version: 1
theme: ${theme}
nodes: [{id: a}, {id: ext, variant: external}]
edges: ["a -> ext | call"]
views: [{id: v, match: {nodes: [a]}, focus: highlight}]
`;
  const svgOf = async (theme: string) => (await render(doc(theme), { view: "v" })).svg!;
  const background = (svg: string) => svg.match(/class="af-bg"[^>]* fill="([^"]*)"/)![1];

  it("reaches the picture: every field of it, not only what the boxes use", async () => {
    const svg = await svgOf('{background: "#000000", font: Georgia, fontSize: 15, dimOpacity: 0.4, selectionColor: "#123456"}');
    expect(background(svg)).toBe("#000000");
    expect(svg).toContain('font-family="Georgia" font-size="15"');
    expect(svg).toMatch(/class="af-node" data-id="ext" opacity="0.4"/);
    expect(svg).toContain('class="af-ring"');
    expect(svg).toContain('stroke="#123456" stroke-width="2"');
  });

  it("dark mode darkens the canvas and the boxes together", async () => {
    const svg = await svgOf("{mode: dark}");
    expect(background(svg)).toBe("#0d1117");
    expect(svg).toContain('fill="#272d36"');
    expect(svg).not.toMatch(/class="af-box"[^>]* fill="#ffffff"/);
  });

  it("a transparent background is written as none, which every SVG reader knows", async () => {
    expect(background(await svgOf("{background: transparent}"))).toBe("none");
  });

  it("an unknown mode is E103", async () => {
    const { diagnostics } = runValidate(doc("{mode: night}"));
    expect(diagnostics.map((d) => [d.code, d.path])).toEqual([["E103", ["theme", "mode"]]]);
  });
});
