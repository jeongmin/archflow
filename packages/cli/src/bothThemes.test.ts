/** `export --theme both`: the two files, the `<picture>` element and the usage errors. */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { darkPath, pictureSnippet } from "./bothThemes.js";
import { COMMANDS, helpText } from "./commands.js";

const REPO = path.resolve(import.meta.dirname, "../../..");
const SHOP = path.join(REPO, "examples/shop.arch.yaml");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archflow-both-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function cli(args: string[], input?: string) {
  return spawnSync(path.join(REPO, "bin/archflow"), args, { cwd: tmp, encoding: "utf8", input: input ?? "" });
}

const read = (file: string): Buffer => fs.readFileSync(path.join(tmp, file));
const exists = (file: string): boolean => fs.existsSync(path.join(tmp, file));

const DOC = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges: ["a -> b | go"]\n';
const titled = (title: string): string => `${DOC}meta: {title: ${JSON.stringify(title)}}\n`;

describe("export --theme both", () => {
  it.each([
    ["the defaults", []],
    ["--view and --no-motion", ["--view", "payment", "--no-motion"]],
  ])("writes the same bytes as a run per theme, with %s", (name, extra) => {
    const dir = `bytes-${extra.length}`;
    for (const sub of ["both", "one"]) fs.mkdirSync(path.join(tmp, dir, sub), { recursive: true });
    const outputs = (stem: string) =>
      ["--svg", `${stem}.svg`, "--html", `${stem}.html`, "--png", `${stem}.png`];

    expect(cli(["export", SHOP, "--theme", "both", ...extra, ...outputs(`${dir}/both/out`)]).status).toBe(0);
    for (const theme of ["light", "dark"]) {
      expect(cli(["export", SHOP, "--theme", theme, ...extra, ...outputs(`${dir}/one/${theme}`)]).status).toBe(0);
    }
    for (const ext of ["svg", "html", "png"]) {
      expect(read(`${dir}/both/out.${ext}`).equals(read(`${dir}/one/light.${ext}`)), `${name}: light ${ext}`).toBe(true);
      expect(read(`${dir}/both/out-dark.${ext}`).equals(read(`${dir}/one/dark.${ext}`)), `${name}: dark ${ext}`).toBe(true);
      expect(read(`${dir}/both/out.${ext}`).equals(read(`${dir}/both/out-dark.${ext}`))).toBe(false);
    }
  });

  it("prints a <picture> element with the paths as given, the PNG before the SVG", () => {
    const r = cli(["export", "-", "--theme", "both", "--svg", "./pair.svg", "--png", "./pair.png"], titled("Shop"));
    expect([r.status, r.stderr]).toEqual([0, "export ok — nodes 2, edges 1\n"]);
    expect(r.stdout).toBe([
      "<picture>",
      '  <source media="(prefers-color-scheme: dark)" srcset="./pair-dark.png">',
      '  <img alt="Shop" src="./pair.png">',
      "</picture>",
      "",
    ].join("\n"));
    for (const file of ["pair.svg", "pair-dark.svg", "pair.png", "pair-dark.png"]) expect(exists(file)).toBe(true);
  });

  it("shows the SVG without a PNG, and escapes the title", () => {
    const r = cli(["export", "-", "--theme", "both", "--svg", "only.svg"], titled('A & B <"x">'));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('srcset="only-dark.svg"');
    expect(r.stdout).toContain('<img alt="A &amp; B &lt;&quot;x&quot;&gt;" src="only.svg">');
  });

  it("with --html alone writes both pages and prints no element", () => {
    const r = cli(["export", "-", "--theme", "both", "--html", "page.html"], DOC);
    expect([r.status, r.stdout]).toEqual([0, ""]);
    expect([exists("page.html"), exists("page-dark.html")]).toEqual([true, true]);
  });

  it("writes nothing when the document has errors", () => {
    const r = cli(["export", "-", "--theme", "both", "--png", "broken.png"], 'version: 1\nedges: ["a -> b"]\nnodes: []\n');
    expect([r.status, r.stdout]).toEqual([1, ""]);
    expect([exists("broken.png"), exists("broken-dark.png")]).toEqual([false, false]);
  });

  it("without an output flag is a usage error", () => {
    const r = cli(["export", SHOP, "--theme", "both"]);
    expect([r.status, r.stdout]).toEqual([2, ""]);
    expect(r.stderr).toContain("--theme both writes two files and needs an output flag: --svg, --html, --png");
  });

  it("is not a theme of check, which names the two it takes", () => {
    const r = cli(["check", SHOP, "--theme", "both", "--png", "c.png"]);
    expect([r.status, r.stdout]).toEqual([2, ""]);
    expect(r.stderr).toContain('--theme takes light or dark, not "both"');
    expect(exists("c.png")).toBe(false);
  });

  it("is described with its file names in the help of export", () => {
    const help = helpText(COMMANDS.find((c) => c.name === "export"));
    expect(help).toContain("--theme light|dark|both");
    expect(help).toContain("-dark before its last extension (out.png and out-dark.png)");
  });
});

describe("darkPath", () => {
  it.each([
    ["out.png", "out-dark.png"],
    ["./docs/shop.en.svg", "./docs/shop.en-dark.svg"],
    ["out", "out-dark"],
    ["v1.2/out", "v1.2/out-dark"],
    [".png", ".png-dark"],
  ])("%s → %s", (given, dark) => {
    expect(darkPath(given)).toBe(dark);
  });
});

describe("pictureSnippet", () => {
  it("writes a space as %20 in srcset and has a word for a document without a title", () => {
    const html = pictureSnippet("my shop.png", undefined);
    expect(html).toContain('srcset="my%20shop-dark.png"');
    expect(html).toContain('<img alt="Diagram" src="my shop.png">');
  });
});
