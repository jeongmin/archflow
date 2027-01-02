/**
 * Programmatic API of `archflow check`: runs validation, layout and layout quality diagnostics
 * (W4xx) in one go.
 *
 * validate looks only at syntax and references. Defects that **show only in the picture**, such as
 * label overflow, run-throughs and crossings, can be computed only from a laid-out Scene, which is
 * why this is a separate step. The CLI and MCP (`diagram_render` and the write tools) share this function.
 *
 * Without `view` the **whole document** is checked, also when it has a default view and the picture
 * shows that one: a view can hide or collapse the part that has the defect, and a check that left it out
 * would read as "no problems". A view can also have defects of its own (`viewDefects.ts`), and those of the
 * default view are in the picture the caller looks at, so they are added, marked with `view`.
 * With `view`, only what that view draws is checked.
 */
import { DEFAULT_THEME } from "@archflow/core";
import type { Diagnostic, Rect, Scene, ThemeMode } from "@archflow/core";
import { lintScene } from "@archflow/scene";
import { exitCodeFor } from "./format-diagnostics.js";
import { buildPathIndex } from "./paths.js";
import { render } from "./render.js";
import { defectsOnlyIn } from "./viewDefects.js";

export interface CheckResult {
  /**
   * validate diagnostics + W4xx. If validate has errors, only the validate diagnostics. Those with `view`
   * come last and are not defects of the whole document: only its default view has them.
   */
  diagnostics: Diagnostic[];
  exitCode: 0 | 1 | 2;
  /** What `svg` shows. Not always what `diagnostics` and `stats` are about: see `defaultView`. */
  scene?: Scene;
  /**
   * Set when no view was asked for and the document has a default view: `scene` and `svg` show that view,
   * while `stats` and the `diagnostics` without `view` are those of the whole document.
   */
  defaultView?: string;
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
  if (!r.scene || !r.doc || !r.model || !r.wholeScene) {
    return { diagnostics: r.diagnostics, exitCode: exitCodeFor(r.diagnostics, opts.strict) };
  }

  const paths = buildPathIndex(r.doc, r.model);
  const checked = r.defaultView === undefined ? r.scene : r.wholeScene();
  const ctx = { ...paths, fontSize: r.doc.theme?.fontSize ?? DEFAULT_THEME.fontSize, model: r.model };
  const lint = lintScene(checked, ctx);
  const { defaultView } = r;
  const ofView = defaultView === undefined
    ? []
    : defectsOnlyIn(r.scene, checked, lint, ctx).map((d) => ({ ...d, view: defaultView }));
  const diagnostics = [...r.diagnostics, ...lint, ...ofView];
  const visible = checked.nodes.filter((n) => !n.hidden);
  return {
    diagnostics,
    exitCode: exitCodeFor(diagnostics, opts.strict),
    scene: r.scene,
    ...(r.defaultView === undefined ? {} : { defaultView: r.defaultView }),
    svg: r.pngInputSvg,
    stats: {
      nodes: visible.length,
      leaves: visible.filter((n) => !n.isContainer || n.collapsed).length,
      edges: checked.edges.filter((e) => !e.hidden).length,
      bounds: checked.bounds,
    },
  };
}
