/** `--theme` of the commands that render, the PNG background, and golden SVGs of real documents in dark mode. */
import { describe, it, expect, afterAll, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { DARK_FLOOR, DEFAULT_THEME } from "@archflow/core";
import { pngBackground } from "./png.js";
import { render } from "./render.js";

const source = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const dir = mkdtempSync(join(tmpdir(), "archflow-theme-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const put = (name: string, text: string): string => {
  writeFileSync(join(dir, name), text);
  return join(dir, name);
};

async function cli(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const argv = process.argv;
  let stdout = "";
  let stderr = "";
  let done!: (code: number) => void;
  const exited = new Promise<number>((resolve) => { done = resolve; });
  const spies = [
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => { stdout += String(chunk); return true; }),
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => { stderr += String(chunk); return true; }),
    vi.spyOn(process, "exit").mockImplementation(((code: number) => { done(code); }) as never),
  ];
  process.argv = ["node", "archflow", ...args];
  try {
    vi.resetModules();
    await import("./cli.js");
    return { code: await exited, stdout, stderr };
  } finally {
    process.argv = argv;
    spies.forEach((s) => s.mockRestore());
  }
}

/** Top-left pixel of an 8-bit RGBA PNG, as `#rrggbb`. */
function corner(file: string): string {
  const png = readFileSync(file);
  const chunks: Buffer[] = [];
  for (let o = 8; o < png.length; ) {
    const len = png.readUInt32BE(o);
    if (png.toString("latin1", o + 4, o + 8) === "IDAT") chunks.push(png.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  return "#" + inflateSync(Buffer.concat(chunks)).subarray(1, 4).toString("hex");
}

const DOC = 'version: 1\nnodes:\n  - {id: a}\n  - {id: b}\nedges:\n  - "a -> b"\n';

describe("--theme", () => {
  const plain = put("plain.arch.yaml", DOC);
  const dark = put("dark.arch.yaml", `${DOC}theme: {mode: dark}\n`);
  const svg = async (file: string, ...flags: string[]) => (await cli("export", ...flags, file)).stdout;

  it("draws a light document dark and the reverse, as if the document said so", async () => {
    expect(await svg(plain, "--theme", "dark")).toBe(await svg(dark));
    expect(await svg(dark, "--theme", "light")).toBe(await svg(plain));
    expect(readFileSync(plain, "utf8")).toBe(DOC);
  });

  it.each(["export", "check"])("%s --png stands on the background of the mode", async (cmd) => {
    const out = join(dir, `${cmd}.png`);
    expect((await cli(cmd, plain, "--theme", "dark", "--png", out)).code).toBe(0);
    expect(corner(out)).toBe(DARK_FLOOR);
    expect((await cli(cmd, dark, "--theme", "light", "--png", out)).code).toBe(0);
    expect(corner(out)).toBe(DEFAULT_THEME.background);
  });

  it("check reports what only the other mode has (W411)", async () => {
    const named = put("named.arch.yaml", DOC.replace("{id: a}", "{id: a, style: {fill: red}}"));
    expect((await cli("check", named)).stdout).not.toContain("W411");
    expect((await cli("check", named, "--theme", "dark")).stdout).toContain("W411");
  });

  it.each([
    ["export", ["--theme", "night"], 'not "night"'],
    ["check", ["--theme", "Dark"], 'not "Dark"'],
    ["export", ["--theme"], "--theme takes light or dark"],
  ])("%s %j is a usage error", async (cmd, flags, message) => {
    const r = await cli(cmd, plain, ...flags);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(message);
    expect(r.stdout).toBe("");
  });
});

describe("pngBackground", () => {
  it("is the theme background, or the floor of the mode under one that is not opaque", () => {
    expect(pngBackground({ mode: "light", background: "#fef9c3" })).toBe("#fef9c3");
    expect(pngBackground({ mode: "light", background: "transparent" })).toBe(DEFAULT_THEME.background);
    expect(pngBackground({ mode: "light", background: "var(--paper)" })).toBe(DEFAULT_THEME.background);
    expect(pngBackground({ mode: "dark", background: "transparent" })).toBe(DARK_FLOOR);
  });
});

describe("golden SVG of dark mode", () => {
  /** The picture with the bytes of the embedded icons left out. */
  const golden = async (path: string, view: string | null = null): Promise<string> => {
    const r = await render(source(path), { view, theme: "dark", motion: false });
    return r.svg!.replace(/(data:image\/[a-z+]+;base64,)[^"]+/g, "$1…").replace(/></g, ">\n<");
  };

  it.each([
    ["fixtures/platform.arch.yaml", "caption-view"],
    ["evals/compare/scenario/trade.arch.yaml", null],
  ])("%s, view %s", async (path, view) => {
    expect(await golden(path, view)).toMatchSnapshot();
  });
});
