/**
 * Programmatic API of `archflow check`: runs validation, layout and layout quality diagnostics
 * (W4xx) in one go.
 *
 * validate looks only at syntax and references. Defects that **show only in the picture**, such as
 * label overflow, run-throughs and crossings, can be computed only from a laid-out Scene, which is
 * why this is a separate step. The CLI and MCP (`diagram_render`) share this function.
 */
import { DEFAULT_THEME } from "@archflow/core";
import type { Diagnostic, Rect, Scene, ThemeMode } from "@archflow/core";
import { lintScene } from "@archflow/scene";
import { exitCodeFor } from "./format-diagnostics.js";
import { buildPathIndex } from "./paths.js";
import { render } from "./render.js";

export interface CheckResult {
  /** validate diagnostics + W4xx. If validate has errors, only the validate diagnostics. */
  diagnostics: Diagnostic[];
  exitCode: 0 | 1 | 2;
  scene?: Scene;
  /**
   * The **static** SVG (no flow overlay): callers of `check` only rasterise it (`check --png`, MCP
   * `diagram_render`). For the moving file output use `render`.
   */
  svg?: string;
  stats?: { nodes: number; leaves: number; edges: number; bounds: Rect };
}

export async function runCheck(
  source: string,
  opts: { strict?: boolean; view?: string | null; theme?: ThemeMode } = {},
): Promise<CheckResult> {
  const view = opts.view ?? null;
  const r = await render(source, { view, html: false, ...(opts.theme ? { theme: opts.theme } : {}) });
  if (!r.scene || !r.doc || !r.model) {
    return { diagnostics: r.diagnostics, exitCode: exitCodeFor(r.diagnostics, opts.strict) };
  }

  // compile silently falls back to the whole view for an unknown view id, and the AI would believe
  // it saw the view it asked for, so reject it.
  if (view !== null && view !== "all") {
    const ids = (r.doc.views ?? []).map((v) => v.id);
    if (!ids.includes(view)) {
      const d: Diagnostic = {
        code: "E205", severity: "error", path: ["views"],
        message: `There is no view "${view}"`,
        hint: ids.length
          ? `Available views: all, ${ids.join(", ")}`
          : "This document defines no views (only all is available)",
      };
      const diagnostics = [...r.diagnostics, d];
      return { diagnostics, exitCode: exitCodeFor(diagnostics, opts.strict) };
    }
  }

  const paths = buildPathIndex(r.doc, r.model);
  const lint = lintScene(r.scene, {
    ...paths,
    fontSize: r.doc.theme?.fontSize ?? DEFAULT_THEME.fontSize,
    model: r.model,
  });
  const diagnostics = [...r.diagnostics, ...lint];
  const visible = r.scene.nodes.filter((n) => !n.hidden);
  return {
    diagnostics,
    exitCode: exitCodeFor(diagnostics, opts.strict),
    scene: r.scene,
    svg: r.pngInputSvg,
    stats: {
      nodes: visible.length,
      leaves: visible.filter((n) => !n.isContainer || n.collapsed).length,
      edges: r.scene.edges.filter((e) => !e.hidden).length,
      bounds: r.scene.bounds,
    },
  };
}
