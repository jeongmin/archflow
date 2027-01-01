/** Headless render pipeline, shared by CLI export and the GOAL harness. */
import { resolve, withThemeMode } from "@archflow/core";
import type { ArchDoc, Diagnostic, ResolvedModel, Scene, ThemeMode, ViewState } from "@archflow/core";
import { layout, toLayoutOptions } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";
import { validateSource } from "@archflow/io";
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

function unknownView(doc: ArchDoc, view: string | null): Diagnostic | undefined {
  if (view === null || view === "all") return undefined;
  const ids = (doc.views ?? []).map((v) => v.id);
  if (ids.includes(view)) return undefined;
  return {
    code: "E205", severity: "error", path: ["views"],
    message: `There is no view "${view}"`,
    hint: ids.length ? `Available views: all, ${ids.join(", ")}` : "This document defines no views (only all is available)",
  };
}

/**
 * source → Scene + SVG + standalone HTML. No scene is produced on validation errors.
 * With `html: false` no HTML is built (for callers that use only the SVG, such as `check`; the HTML
 * draws the SVG once more).
 * `motion: false` makes the SVG and the HTML static too (`export --no-motion`), for a target that should
 * not move, such as a slide or a document that is read as a still.
 * `theme` draws the document in that mode instead of its own `theme.mode` (`export --theme`).
 */
export async function render(
  source: string,
  opts: {
    view?: string | null; sourceYaml?: boolean; html?: boolean; motion?: boolean; theme?: ThemeMode;
  } = {},
): Promise<RenderResult> {
  const parsed = parseSource(source);
  if ("error" in parsed) return { diagnostics: [parsed.error] };
  const { doc: written, diagnostics } = validateSource(source, parsed.data);
  if (!written || diagnostics.some((d) => d.severity === "error")) return { diagnostics };

  // compile silently draws everything for an unknown view id (the editor relies on that), and the
  // caller would believe it got the view it asked for, so reject it here.
  const unknown = unknownView(written, opts.view ?? null);
  if (unknown) return { diagnostics: [...diagnostics, unknown] };

  const doc = opts.theme ? withThemeMode(written, opts.theme) : written;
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
