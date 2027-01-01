#!/usr/bin/env node
/**
 * archflow CLI: validate / check / fmt / export.
 * Run: archflow <command> <file> … (bin/archflow runs this file with tsx)
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  runValidate, runCheck, svgToPng, pngBackground, formatDiagnosticsText, formatDiagnosticsJson,
} from "./index.js";
import type { ThemeMode } from "@archflow/core";
import { roundtrip, detectUnquotedEdgeTag } from "@archflow/io";
import { render } from "./render.js";

/** Flags that take a value: the argument after them is not a file path. */
const VALUE_FLAGS = new Set(["--svg", "--html", "--png", "--view", "--theme"]);

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const arg = (flag: string) => {
    const i = rest.indexOf(flag);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const fileArg = () => rest.find((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(rest[i - 1] ?? ""));

  const usage = (line: string) => `Usage: ${line}\n`;
  /** `--theme` of the commands that render: absent keeps the mode of the document, `null` is an error. */
  const themeArg = (): { theme?: ThemeMode } | null => {
    if (!rest.includes("--theme")) return {};
    const value = arg("--theme");
    if (value === "light" || value === "dark") return { theme: value };
    process.stderr.write(`--theme takes light or dark${value === undefined ? "" : `, not "${value}"`}\n`);
    return null;
  };
  if (cmd === "fmt") {
    const file = fileArg();
    if (!file) { process.stderr.write(usage("archflow fmt <file> [--write]")); return 2; }
    const src = readFileSync(file, "utf8");
    const warns = detectUnquotedEdgeTag(src);
    for (const w of warns) process.stderr.write(`${w.code} ${w.message}\n`);
    const out = roundtrip(src);
    if (rest.includes("--write")) writeFileSync(file, out, "utf8");
    else process.stdout.write(out);
    return 0;
  }

  if (cmd === "export") {
    const file = fileArg();
    if (!file) { process.stderr.write(usage("archflow export <file> [--svg out.svg] [--html out.html] [--png out.png] [--view id] [--theme light|dark] [--no-motion]")); return 2; }
    const theme = themeArg();
    if (!theme) return 2;
    const src = readFileSync(file, "utf8");
    // --no-motion: the SVG and HTML are written without the flow dots (the PNG never has them).
    const r = await render(src, { view: arg("--view") ?? null, sourceYaml: true, motion: !rest.includes("--no-motion"), ...theme });
    if (!r.scene) {
      process.stderr.write(formatDiagnosticsText(r.diagnostics) + "\n");
      return 1;
    }
    const svgOut = arg("--svg");
    const htmlOut = arg("--html");
    const pngOut = arg("--png");
    if (svgOut) writeFileSync(svgOut, r.svg!, "utf8");
    if (htmlOut) writeFileSync(htmlOut, r.html!, "utf8");
    if (pngOut) writeFileSync(pngOut, await svgToPng(r.pngInputSvg!, { background: pngBackground(r.scene.theme) }));
    if (!svgOut && !htmlOut && !pngOut) process.stdout.write(r.svg! + "\n");
    process.stderr.write(`export ok — nodes ${r.scene.nodes.length}, edges ${r.scene.edges.length}\n`);
    return 0;
  }

  if (cmd === "check") {
    const file = fileArg();
    if (!file) {
      process.stderr.write(usage("archflow check <file.arch.yaml> [--json] [--strict] [--view id] [--theme light|dark] [--png out.png]"));
      return 2;
    }
    const theme = themeArg();
    if (!theme) return 2;
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      process.stderr.write(`Cannot read file: ${file}\n`);
      return 1;
    }
    const r = await runCheck(source, { strict: rest.includes("--strict"), view: arg("--view") ?? null, ...theme });
    const json = rest.includes("--json");
    process.stdout.write((json ? formatDiagnosticsJson(r.diagnostics) : formatDiagnosticsText(r.diagnostics)) + "\n");
    const pngOut = arg("--png");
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

  if (cmd === "validate") {
    const json = rest.includes("--json");
    const strict = rest.includes("--strict");
    const file = fileArg();
    if (!file) {
      process.stderr.write(usage("archflow validate <file.arch.yaml> [--json] [--strict]"));
      return 2;
    }
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      process.stderr.write(`Cannot read file: ${file}\n`);
      return 1;
    }
    const { diagnostics, exitCode } = runValidate(source, { strict });
    process.stdout.write((json ? formatDiagnosticsJson(diagnostics) : formatDiagnosticsText(diagnostics)) + "\n");
    return exitCode;
  }
  process.stderr.write("Commands: validate | check | fmt | export\n");
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    process.stderr.write(`archflow: ${(e as Error)?.message ?? String(e)}\n`);
    process.exit(1);
  },
);
