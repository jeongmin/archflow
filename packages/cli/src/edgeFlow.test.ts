/**
 * Which SVG moves and which does not, per call site (docs/specs/edge-flow-animation.md). The
 * documents are the shop example with strings edited in memory.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "./render.js";
import { runCheck } from "./check.js";

/** Every SVG handed to the rasteriser. The real one still runs, so the PNG bytes are real. */
const rasterised = vi.hoisted((): string[] => []);
vi.mock("./png.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./png.js")>();
  return {
    ...actual,
    svgToPng: (...args: Parameters<typeof actual.svgToPng>) => {
      rasterised.push(args[0]);
      return actual.svgToPng(...args);
    },
  };
});

const SHOP = readFileSync(new URL("../../../examples/shop.en.arch.yaml", import.meta.url), "utf8");

/** Replaces one passage and fails if the example no longer contains it. */
function edit(source: string, from: string, to: string): string {
  const out = source.replace(from, to);
  expect(out, `not found in the document: ${from}`).not.toBe(source);
  return out;
}

const animateReq = (s: string): string =>
  edit(s, 'color: "#2563eb", width: 2}', 'color: "#2563eb", width: 2, animated: true}');
const animateEvent = (s: string): string => edit(s, "dash: dashed}", "dash: dashed, animated: true}");
const overrideOrderPay = (s: string, animated: boolean): string =>
  edit(s, '"order -> pay : req | Charge"', `{from: order, to: pay, kind: req, label: Charge, style: {animated: ${animated}}}`);
const PAYMENT_VIEW = "  - id: payment\n    label: Payment path\n";
const ASYNC_VIEW = "  - id: async\n    label: Async processing\n    match:";
const flowPayment = (s: string): string => edit(s, PAYMENT_VIEW, `${PAYMENT_VIEW}    flow: true\n`);
const flowBoth = (s: string): string =>
  edit(flowPayment(s), ASYNC_VIEW, "  - id: async\n    label: Async processing\n    flow: true\n    match:");

const REQ = [
  "web>gateway", "app>gateway", "gateway>order", "order>pay", "pay>pg", "worker>mail",
];
const PAYMENT = ["web>gateway", "app>gateway", "gateway>order", "order>pay", "pay>pg"];
const EVENT = ["order>queue", "queue>worker"];

const count = (s: string, re: RegExp): number => [...s.matchAll(re)].length;
const flowPaths = (svg: string): number => count(svg, /<path class="af-flow"/g);
const styleElements = (svg: string): number => count(svg, /<style>/g);

interface Drawn {
  name: string;
  markup: string;
}

/** The edge groups of an SVG, named `from>to` through their data-id. */
async function drawn(source: string, view: string | null = null) {
  const r = await render(source, { view });
  const svg = r.svg!;
  const names = new Map(r.scene!.edges.map((e) => [e.id, `${e.from}>${e.to}`]));
  const edges: Drawn[] = [...svg.matchAll(/<g class="af-edge" data-id="([^"]*)"[^>]*>(.*?)<\/g>/g)]
    .map((m) => ({ name: names.get(m[1]!.replaceAll("&gt;", ">"))!, markup: m[2]! }));
  const flowing = edges.filter((e) => e.markup.includes('class="af-flow"')).map((e) => e.name);
  return { r, svg, edges, flowing: flowing.sort() };
}

/** Exactly these edges flow, and there is one `<style>` if any does, none otherwise. */
async function expectFlow(source: string, view: string | null, names: string[]): Promise<void> {
  const { svg, flowing } = await drawn(source, view);
  expect(flowing).toEqual([...names].sort());
  expect(flowPaths(svg)).toBe(names.length);
  expect(styleElements(svg)).toBe(names.length > 0 ? 1 : 0);
}

describe("which edges move in the exported SVG", () => {
  it("S2: an animated kind gives 6 overlays and one style block; event edges keep their dash", async () => {
    const source = animateReq(SHOP);
    await expectFlow(source, null, REQ);
    const { edges } = await drawn(source);
    for (const e of edges.filter((x) => EVENT.includes(x.name))) {
      expect(e.markup).toContain('stroke-dasharray="6 5"');
      expect(e.markup).not.toContain("af-flow");
    }
  });

  it("S5: a dimmed edge does not flow (--view payment)", async () => {
    await expectFlow(animateReq(SHOP), "payment", PAYMENT);
  });

  it("a view that dims every animated edge has no overlay and no style (--view async)", async () => {
    await expectFlow(animateReq(SHOP), "async", []);
  });

  it("a dashed animated kind: 2 overlays beside lines that stay dashed", async () => {
    const source = animateEvent(SHOP);
    await expectFlow(source, null, EVENT);
    const { edges } = await drawn(source);
    for (const e of edges.filter((x) => EVENT.includes(x.name))) {
      expect(e.markup).toMatch(/<path class="af-path"[^>]*stroke-dasharray="6 5"/);
    }
  });

  it("nothing flows: the file output is the static output", async () => {
    await expectFlow(SHOP, null, []);
    const { r } = await drawn(SHOP);
    expect(r.svg).toBe(r.pngInputSvg);
  });

  it("S8: one edge turned on by its own style", async () => {
    await expectFlow(overrideOrderPay(SHOP, true), null, ["order>pay"]);
  });

  it("S9: one edge turned off against its kind", async () => {
    await expectFlow(overrideOrderPay(animateReq(SHOP), false), null, REQ.filter((n) => n !== "order>pay"));
  });

  it("S10: flow on both views, no animated kind", async () => {
    const source = flowBoth(SHOP);
    await expectFlow(source, null, []);
    await expectFlow(source, "payment", PAYMENT);
    await expectFlow(source, "async", EVENT);
  });

  it("S11: flow on both views and an animated event kind", async () => {
    const source = animateEvent(flowBoth(SHOP));
    await expectFlow(source, null, EVENT);
    await expectFlow(source, "payment", PAYMENT);
    await expectFlow(source, "async", EVENT);
  });

  it("view flow covers an edge whose own style says false", async () => {
    await expectFlow(flowPayment(overrideOrderPay(animateReq(SHOP), false)), "payment", PAYMENT);
  });

  it("others: hide keeps the dim path of order -> queue", async () => {
    const view = "    match: {kinds: [event]}\n";
    const line = async (others: string): Promise<string> => {
      const { edges } = await drawn(edit(animateReq(SHOP), view, `${view}    others: ${others}\n`), "async");
      return edges.find((e) => e.name === "order>queue")!.markup.match(/<path class="af-path" d="([^"]*)"/)![1]!;
    };
    expect(await line("hide")).toBe(await line("dim"));
  });

  it("others: hide with flow draws 5 edges, all flowing", async () => {
    const source = edit(flowPayment(SHOP), "    flow: true\n", "    flow: true\n    others: hide\n");
    const { edges } = await drawn(source, "payment");
    expect(edges.map((e) => e.name).sort()).toEqual([...PAYMENT].sort());
    await expectFlow(source, "payment", PAYMENT);
  });

  it("the standalone HTML moves", async () => {
    const { r } = await drawn(animateReq(SHOP));
    expect(flowPaths(r.html!)).toBe(6);
    expect(r.html).toContain("@keyframes af-flow");
  });
});

describe("S4: raster paths get the static SVG", () => {
  const dir = mkdtempSync(join(tmpdir(), "archflow-flow-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const file = (name: string, text: string): string => {
    const path = join(dir, name);
    writeFileSync(path, text);
    return path;
  };
  const animated = file("animated.arch.yaml", animateReq(SHOP));
  const plain = file("plain.arch.yaml", SHOP);

  /** Runs the CLI entry point in this process; it ends by calling `process.exit`. */
  async function cli(...args: string[]): Promise<{ code: number; stdout: string }> {
    const argv = process.argv;
    let stdout = "";
    let done: (code: number) => void;
    const exited = new Promise<number>((resolve) => { done = resolve; });
    const spies = [
      vi.spyOn(process.stdout, "write").mockImplementation((chunk) => { stdout += String(chunk); return true; }),
      vi.spyOn(process.stderr, "write").mockImplementation(() => true),
      vi.spyOn(process, "exit").mockImplementation(((code: number) => { done(code); }) as never),
    ];
    process.argv = ["node", "archflow", ...args];
    try {
      vi.resetModules();
      await import("./cli.js");
      return { code: await exited, stdout };
    } finally {
      process.argv = argv;
      spies.forEach((s) => s.mockRestore());
    }
  }

  it("render() and runCheck() keep the overlay out of the rasteriser input", async () => {
    const r = await render(animateReq(SHOP));
    expect(flowPaths(r.svg!)).toBe(6);
    expect(r.pngInputSvg).toContain("<svg");
    expect(r.pngInputSvg).not.toContain("af-flow");
    const checked = await runCheck(animateReq(SHOP));
    expect(checked.svg).toContain("<svg");
    expect(checked.svg).not.toContain("af-flow");
  });

  it.each(["export", "check"])("%s --png rasterises a static SVG, the same PNG as without animated", async (cmd) => {
    rasterised.length = 0;
    const out = [join(dir, `${cmd}-animated.png`), join(dir, `${cmd}-plain.png`)];
    expect((await cli(cmd, animated, "--png", out[0]!)).code).toBe(0);
    expect((await cli(cmd, plain, "--png", out[1]!)).code).toBe(0);
    expect(rasterised).toHaveLength(2);
    expect(rasterised[0]).not.toContain("af-flow");
    expect(existsSync(out[0]!)).toBe(true);
    expect(readFileSync(out[0]!).equals(readFileSync(out[1]!))).toBe(true);
  });

  it("export --svg, --html and stdout move, also next to --png", async () => {
    rasterised.length = 0;
    const svg = join(dir, "out.svg");
    const html = join(dir, "out.html");
    await cli("export", animated, "--svg", svg, "--html", html, "--png", join(dir, "out.png"));
    expect(flowPaths(readFileSync(svg, "utf8"))).toBe(6);
    expect(flowPaths(readFileSync(html, "utf8"))).toBe(6);
    expect(rasterised).toHaveLength(1);
    expect(rasterised[0]).not.toContain("af-flow");
    expect(flowPaths((await cli("export", animated)).stdout)).toBe(6);
  });

  it("export --no-motion writes the SVG, HTML and stdout without dots, the same SVG as without animated", async () => {
    const svg = join(dir, "still.svg");
    const html = join(dir, "still.html");
    const plainSvg = join(dir, "plain.svg");
    expect((await cli("export", animated, "--no-motion", "--svg", svg, "--html", html)).code).toBe(0);
    expect((await cli("export", plain, "--svg", plainSvg)).code).toBe(0);
    expect(readFileSync(svg, "utf8")).toBe(readFileSync(plainSvg, "utf8"));
    expect(readFileSync(html, "utf8")).not.toContain("af-flow");
    // The flag takes no value: the file after it is still the input.
    const out = await cli("export", "--no-motion", animated);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("<svg");
    expect(out.stdout).not.toContain("af-flow");
  });
});
