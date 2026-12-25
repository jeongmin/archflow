/** Headless render pipeline, shared by CLI export and the GOAL harness. */
import { validate, resolve } from "@archflow/core";
import type { ArchDoc, Diagnostic, ResolvedModel, Scene, ViewState } from "@archflow/core";
import { layout, toLayoutOptions } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";
import { toSvg, toStandaloneHtml } from "@archflow/export";
import { parseSource } from "./validate.js";

export interface RenderResult {
  diagnostics: Diagnostic[];
  /** A document that passed validation and its resolution, for diagnostic paths (`buildPathIndex`). */
  doc?: ArchDoc;
  model?: ResolvedModel;
  scene?: Scene;
  /** The SVG as a file or stdout: edges that flow move, unless the caller passed `motion: false`. */
  svg?: string;
  /**
   * The same picture without the flow overlay, the only one to hand to `svgToPng`. A raster has no
   * motion, so it opts out like every PNG path (06-export), not relying on resvg to skip the dots.
   */
  pngInputSvg?: string;
  html?: string;
}

function viewStateFor(activeViewId: string | null): ViewState {
  return { activeViewId, sessionCollapsed: new Map() };
}

/**
 * source → Scene + SVG + standalone HTML. No scene is produced on validation errors.
 * With `html: false` no HTML is built (for callers that use only the SVG, such as `check`; the HTML
 * draws the SVG once more).
 * `motion: false` makes the SVG and the HTML static too (`export --no-motion`), for a target that should
 * not move, such as a slide or a document that is read as a still.
 */
export async function render(
  source: string,
  opts: { view?: string | null; sourceYaml?: boolean; html?: boolean; motion?: boolean } = {},
): Promise<RenderResult> {
  const parsed = parseSource(source);
  if ("error" in parsed) return { diagnostics: [parsed.error] };
  const { doc, diagnostics } = validate(parsed.data);
  if (!doc || diagnostics.some((d) => d.severity === "error")) return { diagnostics };

  const model = resolve(doc);
  const lay = await layout(model, toLayoutOptions(doc.defaults?.layout));
  const scene = compile(model, lay, viewStateFor(opts.view ?? null), { router: route });
  const motion = opts.motion !== false;
  const pngInputSvg = toSvg(scene, { motion: false });
  const svg = motion ? toSvg(scene, { motion: true }) : pngInputSvg;
  const html = opts.html === false ? undefined
    : toStandaloneHtml(scene, { motion, ...(opts.sourceYaml ? { sourceYaml: source } : {}) });
  return { diagnostics, doc, model, scene, svg, pngInputSvg, html };
}
