/** 헤드리스 렌더 파이프라인 — CLI export / GOAL 하네스 공용. */
import { validate, resolve } from "@archflow/core";
import type { ArchDoc, Diagnostic, ResolvedModel, Scene, ViewState } from "@archflow/core";
import { layout, toLayoutOptions } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";
import { toSvg, toStandaloneHtml } from "@archflow/export";
import { parseSource } from "./validate.js";

export interface RenderResult {
  diagnostics: Diagnostic[];
  /** 검증을 통과한 문서와 그 해석 결과 — 진단 경로 계산(`buildPathIndex`)에 쓴다. */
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
 * source → Scene + SVG + standalone HTML. 검증 에러 시 scene 미생성.
 * `html: false` 면 HTML 을 만들지 않는다(`check` 처럼 SVG 만 쓰는 호출처 — HTML 은 SVG 를 한 번 더 그린다).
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
