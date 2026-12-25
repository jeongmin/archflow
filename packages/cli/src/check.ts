/**
 * `archflow check` 의 프로그램 API — 검증 + 배치 + 레이아웃 품질 진단(W4xx)을 한 번에 돌린다.
 *
 * validate 는 문법·참조만 본다. 라벨 넘침·관통·교차처럼 **그림을 봐야 드러나는 결함**은 배치가 끝난
 * Scene 에서만 계산할 수 있어 이 단계가 따로 있다. CLI 와 MCP(`diagram_render`)가 이 함수를 공유한다.
 */
import { DEFAULT_THEME } from "@archflow/core";
import type { Diagnostic, Rect, Scene } from "@archflow/core";
import { lintScene } from "@archflow/scene";
import { exitCodeFor } from "./format-diagnostics.js";
import { buildPathIndex } from "./paths.js";
import { render } from "./render.js";

export interface CheckResult {
  /** validate 진단 + W4xx. validate 에러가 있으면 validate 진단만 있다. */
  diagnostics: Diagnostic[];
  exitCode: 0 | 1 | 2;
  scene?: Scene;
  svg?: string;
  stats?: { nodes: number; leaves: number; edges: number; bounds: Rect };
}

export async function runCheck(
  source: string,
  opts: { strict?: boolean; view?: string | null } = {},
): Promise<CheckResult> {
  const view = opts.view ?? null;
  const r = await render(source, { view, html: false });
  if (!r.scene || !r.doc || !r.model) {
    return { diagnostics: r.diagnostics, exitCode: exitCodeFor(r.diagnostics, opts.strict) };
  }

  // 없는 뷰 id 는 compile 이 조용히 전체 뷰로 떨어뜨린다 — AI 는 원하는 뷰를 봤다고 믿게 되므로 막는다.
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
    svg: r.svg,
    stats: {
      nodes: visible.length,
      leaves: visible.filter((n) => !n.isContainer || n.collapsed).length,
      edges: r.scene.edges.filter((e) => !e.hidden).length,
      bounds: r.scene.bounds,
    },
  };
}
