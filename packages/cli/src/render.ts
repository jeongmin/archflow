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
  svg?: string;
  html?: string;
}

function viewStateFor(activeViewId: string | null): ViewState {
  return { activeViewId, sessionCollapsed: new Map() };
}

/**
 * source → Scene + SVG + standalone HTML. No scene is produced on validation errors.
 * With `html: false` no HTML is built (for callers that use only the SVG, such as `check`; the HTML
 * draws the SVG once more).
 */
export async function render(
  source: string,
  opts: { view?: string | null; sourceYaml?: boolean; html?: boolean } = {},
): Promise<RenderResult> {
  const parsed = parseSource(source);
  if ("error" in parsed) return { diagnostics: [parsed.error] };
  const { doc, diagnostics } = validate(parsed.data);
  if (!doc || diagnostics.some((d) => d.severity === "error")) return { diagnostics };

  const model = resolve(doc);
  const lay = await layout(model, toLayoutOptions(doc.defaults?.layout));
  const scene = compile(model, lay, viewStateFor(opts.view ?? null), { router: route });
  const svg = toSvg(scene);
  const html = opts.html === false ? undefined
    : toStandaloneHtml(scene, opts.sourceYaml ? { sourceYaml: source } : {});
  return { diagnostics, doc, model, scene, svg, html };
}
