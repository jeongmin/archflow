/**
 * The CLI itself: reads the arguments, runs the command and exits. `cli.ts` is the entry from source,
 * and `packages/archflow` is the entry of the published package, which adds `mcp` (`host`).
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  runValidate, runCheck, svgToPng, pngBackground, formatDiagnosticsText, formatDiagnosticsJson,
} from "./index.js";
import type { ThemeMode } from "@archflow/core";
import { roundtrip, detectUnquotedEdgeTag, withLines } from "@archflow/io";
import { render } from "./render.js";
import type { RenderResult } from "./render.js";
import { darkPath, pictureSnippet } from "./bothThemes.js";
import { helpText, parseArgs } from "./commands.js";
import type { HostCommand } from "./commands.js";
import { version } from "./release.js";

/** The text of the file, or of standard input for `-`. */
async function readSource(file: string): Promise<string> {
  if (file !== "-") return readFileSync(file, "utf8");
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

async function main(argv: readonly string[], host: readonly HostCommand[]): Promise<number> {
  const args = parseArgs(argv, host);
  if (args.kind === "help") {
    process.stdout.write(helpText(args.command, host) + "\n");
    return 0;
  }
  if (args.kind === "version") {
    process.stdout.write(`archflow ${version()}\n`);
    return 0;
  }
  if (args.kind === "error") {
    process.stderr.write(args.message + "\n");
    return 2;
  }

  const { command, file, flags } = args;
  // `both` (export only) is not a mode of the document: it draws the two modes one after the other.
  const both = flags.get("--theme") === "both";
  const theme = both ? undefined : flags.get("--theme") as ThemeMode | undefined;
  const view = flags.get("--view") ?? null;
  let source: string;
  try {
    source = await readSource(file);
  } catch {
    process.stderr.write(`Cannot read file: ${file}\n`);
    return 1;
  }
  const print = (diagnostics: Parameters<typeof formatDiagnosticsText>[0]) => {
    // Lines go into the JSON only: the text output names the path.
    const out = flags.has("--json")
      ? formatDiagnosticsJson(withLines(source, diagnostics))
      : formatDiagnosticsText(diagnostics);
    process.stdout.write(out + "\n");
  };

  if (command === "fmt") {
    for (const w of detectUnquotedEdgeTag(source)) {
      process.stderr.write(`${w.code} ${w.message}\n      ↳ ${w.hint}\n`);
    }
    const out = roundtrip(source);
    if (flags.has("--write")) writeFileSync(file, out, "utf8");
    else process.stdout.write(out);
    return 0;
  }

  if (command === "export") {
    const svgOut = flags.get("--svg");
    const htmlOut = flags.get("--html");
    const pngOut = flags.get("--png");
    // Everything is rendered before the first file is written.
    const pictures: RenderResult[] = [];
    for (const mode of both ? (["light", "dark"] as const) : [theme]) {
      // --no-motion: the SVG and HTML are written without the flow dots (the PNG never has them).
      const r = await render(source, {
        view, sourceYaml: true, motion: !flags.has("--no-motion"), ...(mode ? { theme: mode } : {}),
      });
      if (!r.scene) {
        process.stderr.write(formatDiagnosticsText(r.diagnostics) + "\n");
        return 1;
      }
      pictures.push(r);
    }
    for (const [i, r] of pictures.entries()) {
      // Only --theme both has a second picture, the dark one.
      const to = i === 0 ? (path: string) => path : darkPath;
      if (svgOut) writeFileSync(to(svgOut), r.svg!, "utf8");
      if (htmlOut) writeFileSync(to(htmlOut), r.html!, "utf8");
      if (pngOut) {
        writeFileSync(to(pngOut), await svgToPng(r.pngInputSvg!, { background: pngBackground(r.scene!.theme) }));
      }
    }
    const { doc, scene, svg, defaultView } = pictures[0]!;
    if (!svgOut && !htmlOut && !pngOut) process.stdout.write(svg! + "\n");
    const embeddable = pngOut || svgOut;
    if (both && embeddable) process.stdout.write(pictureSnippet(embeddable, doc!.meta?.title) + "\n");
    const drawn = defaultView === undefined
      ? ""
      : `, view ${defaultView} (the default view of the document; --view all draws everything)`;
    process.stderr.write(`export ok — nodes ${scene!.nodes.length}, edges ${scene!.edges.length}${drawn}\n`);
    return 0;
  }

  const strict = flags.has("--strict");
  if (command === "validate") {
    const { diagnostics, exitCode } = runValidate(source, { strict });
    print(diagnostics);
    return exitCode;
  }

  const r = await runCheck(source, { strict, view, ...(theme ? { theme } : {}) });
  print(r.diagnostics);
  const pngOut = flags.get("--png");
  if (pngOut && r.svg) {
    writeFileSync(pngOut, await svgToPng(r.svg, { background: pngBackground(r.scene!.theme) }));
    process.stderr.write(`png → ${pngOut}\n`);
    if (r.defaultView !== undefined) {
      const diagnosed = r.diagnostics.some((d) => d.view !== undefined)
        ? "the counts and the diagnostics without a view"
        : "the diagnostics and counts";
      process.stderr.write(
        `the png shows view ${r.defaultView} (the default view of the document; --view all draws everything), ` +
          `${diagnosed} are of the whole document\n`,
      );
    }
  }
  if (r.stats) {
    const { nodes, leaves, edges, bounds } = r.stats;
    process.stderr.write(`nodes ${nodes} (leaves ${leaves}), edges ${edges}, ${bounds.w}×${bounds.h}\n`);
  }
  return r.exitCode;
}

export function runCli(argv: readonly string[], host: readonly HostCommand[] = []): void {
  main(argv, host).then(
    (code) => process.exit(code),
    (e: unknown) => {
      process.stderr.write(`archflow: ${(e as Error)?.message ?? String(e)}\n`);
      process.exit(1);
    },
  );
}
