#!/usr/bin/env node
/**
 * archflow CLI: validate / check / fmt / export. Commands and flags are listed in `commands.ts`.
 * Run: archflow <command> <file> … (bin/archflow runs this file with tsx)
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  runValidate, runCheck, svgToPng, pngBackground, formatDiagnosticsText, formatDiagnosticsJson,
} from "./index.js";
import type { ThemeMode } from "@archflow/core";
import { roundtrip, detectUnquotedEdgeTag } from "@archflow/io";
import { render } from "./render.js";
import { helpText, parseArgs } from "./commands.js";

/** The text of the file, or of standard input for `-`. */
async function readSource(file: string): Promise<string> {
  if (file !== "-") return readFileSync(file, "utf8");
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

function version(): string {
  const pkg = readFileSync(new URL("../../../package.json", import.meta.url), "utf8");
  return (JSON.parse(pkg) as { version: string }).version;
}

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.kind === "help") {
    process.stdout.write(helpText(args.command) + "\n");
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
  const theme = flags.get("--theme") as ThemeMode | undefined;
  const view = flags.get("--view") ?? null;
  let source: string;
  try {
    source = await readSource(file);
  } catch {
    process.stderr.write(`Cannot read file: ${file}\n`);
    return 1;
  }
  const print = (diagnostics: Parameters<typeof formatDiagnosticsText>[0]) => {
    const format = flags.has("--json") ? formatDiagnosticsJson : formatDiagnosticsText;
    process.stdout.write(format(diagnostics) + "\n");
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
    // --no-motion: the SVG and HTML are written without the flow dots (the PNG never has them).
    const r = await render(source, {
      view, sourceYaml: true, motion: !flags.has("--no-motion"), ...(theme ? { theme } : {}),
    });
    if (!r.scene) {
      process.stderr.write(formatDiagnosticsText(r.diagnostics) + "\n");
      return 1;
    }
    const svgOut = flags.get("--svg");
    const htmlOut = flags.get("--html");
    const pngOut = flags.get("--png");
    if (svgOut) writeFileSync(svgOut, r.svg!, "utf8");
    if (htmlOut) writeFileSync(htmlOut, r.html!, "utf8");
    if (pngOut) writeFileSync(pngOut, await svgToPng(r.pngInputSvg!, { background: pngBackground(r.scene.theme) }));
    if (!svgOut && !htmlOut && !pngOut) process.stdout.write(r.svg! + "\n");
    process.stderr.write(`export ok — nodes ${r.scene.nodes.length}, edges ${r.scene.edges.length}\n`);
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
  }
  if (r.stats) {
    const { nodes, leaves, edges, bounds } = r.stats;
    process.stderr.write(`nodes ${nodes} (leaves ${leaves}), edges ${edges}, ${bounds.w}×${bounds.h}\n`);
  }
  return r.exitCode;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    process.stderr.write(`archflow: ${(e as Error)?.message ?? String(e)}\n`);
    process.exit(1);
  },
);
