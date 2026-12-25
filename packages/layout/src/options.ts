/**
 * LayoutOptions — ELK/수동 배치 옵션. 기본값은 core DEFAULTS.layout (R6/R36).
 * ELK 옵션 상수는 이 패키지 1곳에서만 정의(R36) → layoutFingerprint 로 해시.
 */
import { DEFAULTS, hashValue, type Padding } from "@archflow/core";

export type Direction = "RIGHT" | "DOWN" | "LEFT" | "UP";

export interface LayoutOptions {
  /** ELK layered 방향 (defaults.layout.direction, R6). */
  direction: Direction;
  /** 같은 레이어 노드 간 간격 (elk.spacing.nodeNode). */
  nodeSpacing: number;
  /** 레이어(층) 간 간격 (elk.layered.spacing.nodeNodeBetweenLayers). */
  layerSpacing: number;
  /** row/column/grid 수동 배치 자식 간격. */
  gap: number;
  /**
   * 컨테이너 content-box 기본 패딩 (컨테이너별 `layout.padding` 이 오버라이드).
   * 문서 `defaults.layout.padding` 이 방향별 객체일 수 있어 `Padding` 을 그대로 받는다 —
   * number 로 좁히면 객체 기본값이 조용히 버려진다.
   */
  padding: Padding;
}

/**
 * 문서 defaults.layout(core Defaults["layout"]) → Partial<LayoutOptions>.
 * 호출부(store/CLI)가 문서의 방향·간격 설정을 layout() 에 실제로 전달하도록 하는 다리(R6/R36).
 */
export function toLayoutOptions(d?: {
  direction?: Direction;
  nodeSpacing?: number;
  layerSpacing?: number;
  gap?: number;
  padding?: Padding;
}): Partial<LayoutOptions> {
  if (!d) return {};
  const out: Partial<LayoutOptions> = {};
  if (d.direction !== undefined) out.direction = d.direction;
  if (d.nodeSpacing !== undefined) out.nodeSpacing = d.nodeSpacing;
  if (d.layerSpacing !== undefined) out.layerSpacing = d.layerSpacing;
  if (d.gap !== undefined) out.gap = d.gap;
  if (d.padding !== undefined) out.padding = d.padding;
  return out;
}

/** partial 옵션을 core DEFAULTS.layout 로 완성. */
export function resolveOptions(p?: Partial<LayoutOptions>): LayoutOptions {
  const d = DEFAULTS.layout;
  const dPadding: Padding = d.padding ?? 16;
  return {
    direction: p?.direction ?? d.direction ?? "RIGHT",
    nodeSpacing: p?.nodeSpacing ?? d.nodeSpacing ?? 48,
    layerSpacing: p?.layerSpacing ?? d.layerSpacing ?? 80,
    gap: p?.gap ?? d.gap ?? 24,
    padding: p?.padding ?? dPadding,
  };
}

/** [R36] 채택 ELK layered 옵션 — 좌표 없는 서브그래프에 적용. 문자열만 허용(elkjs 계약). */
export function elkGraphOptions(opts: LayoutOptions): Record<string, string> {
  return {
    "elk.algorithm": "layered",
    "elk.direction": opts.direction,
    "elk.layered.spacing.nodeNodeBetweenLayers": String(opts.layerSpacing),
    "elk.spacing.nodeNode": String(opts.nodeSpacing),
    // 엣지-노드 간격 — 엣지가 노드에 붙어 지나가지 않도록(가독성)
    "elk.spacing.edgeNode": "24",
    "elk.layered.spacing.edgeNodeBetweenLayers": "24",
    // 배열(문서) 순서 힌트 존중 (spike-elk 채택)
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    // 순환(요청 ↔ 응답·푸시)을 끊을 때 문서에 먼저 적은 노드를 흐름의 앞으로 본다. 기본 전략은
    // 동률에서 임의로 골라, 클라이언트 ↔ 서버처럼 양방향으로 이어진 그룹의 좌우가 뒤집히곤 했다.
    "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
  };
}

/** [R36] 옵션 지문 — 옵션 변경 시 골든/캐시 무효화 신호. */
export function layoutFingerprint(opts: LayoutOptions): string {
  return hashValue({
    v: 1,
    direction: opts.direction,
    nodeSpacing: opts.nodeSpacing,
    layerSpacing: opts.layerSpacing,
    gap: opts.gap,
    padding: opts.padding,
    elk: elkGraphOptions(opts),
  });
}
