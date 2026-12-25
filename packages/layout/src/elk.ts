/**
 * ELK layered 실행 래퍼 (R36/R37).
 * - 좌표 없는 자식 서브그래프에만 스코프 실행(전역 재배치 금지).
 * - 결과는 min-corner→(0,0) 정규화된 상대좌표 Map 으로 반환(부모 content-box 원점 기준).
 * elkjs 는 elk.bundled.js 를 노드 내에서 동기 fake-worker 로 실행 → 결정적.
 */
import ElkDefault, { type ELK as ElkInstance } from "elkjs/lib/elk.bundled.js";
import type { Vec2 } from "@archflow/core";
import { elkGraphOptions, type LayoutOptions } from "./options.js";

// elkjs 는 CJS(browserify) 번들 — 기본 export 가 생성자 자체(ELKNode, .default 도 자기 자신).
// 번들러별 interop 편차를 흡수하도록 default 우선, 없으면 모듈 자체를 생성자로 취급.
type ElkCtorType = new () => ElkInstance;
const ElkCtor: ElkCtorType =
  (ElkDefault as unknown as { default?: ElkCtorType }).default ??
  (ElkDefault as unknown as ElkCtorType);

export interface ElkChild {
  id: string;
  w: number;
  h: number;
  /**
   * 배치에만 참여하고 결과에서 빠지는 노드 — 컨테이너 밖 상대의 자리표시(2단계 배치).
   * 정규화 기준(min corner)에도 넣지 않으므로 컨테이너 크기에 영향을 주지 않는다.
   */
  ghost?: boolean;
  /** 첫/마지막 레이어 고정(`elk.layered.layering.layerConstraint`). */
  layer?: "FIRST" | "LAST";
}
export interface ElkEdgeIn {
  id: string;
  from: string;
  to: string;
}

let _elk: ElkInstance | null = null;
function getElk(): ElkInstance {
  if (_elk === null) _elk = new ElkCtor();
  return _elk;
}

/**
 * ELK 인스턴스 주입 지점(R38). 기본은 elk.bundled(메인스레드 동기, Node/CLI/테스트 안전).
 * 브라우저(studio)는 Web Worker 백엔드 ELK(elk-api + elk-worker)를 주입해 layout 을 오프메인
 * 실행 → 편집 중 UI 스레드가 ELK(≈120ms)에 블로킹되지 않는다. layout API·결과는 동일.
 */
export function setElk(elk: ElkInstance): void {
  _elk = elk;
}

/** 좌표 없는 자식만 배치. 반환: id → 정규화 상대좌표(최소 코너 = 0,0). */
export async function runElk(
  children: ElkChild[],
  edges: ElkEdgeIn[],
  opts: LayoutOptions,
): Promise<Map<string, Vec2>> {
  const elk = getElk();
  const graph = {
    id: "__elk_root__",
    layoutOptions: elkGraphOptions(opts),
    children: children.map((c) => ({
      id: c.id,
      width: c.w,
      height: c.h,
      ...(c.layer ? { layoutOptions: { "elk.layered.layering.layerConstraint": c.layer } } : {}),
    })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  };
  const res = await elk.layout(graph);

  let minX = Infinity;
  let minY = Infinity;
  const raw = new Map<string, Vec2>();
  const ghosts = new Set(children.filter((c) => c.ghost === true).map((c) => c.id));
  for (const ch of res.children ?? []) {
    if (ghosts.has(ch.id)) continue;
    const x = ch.x ?? 0;
    const y = ch.y ?? 0;
    raw.set(ch.id, { x, y });
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
  }
  const out = new Map<string, Vec2>();
  // 정수로 반올림한다(R17). 엣지가 있으면 ELK 가 노드를 엣지 중심에 맞추느라 .5 좌표를 내는데,
  // 소수 좌표가 상대좌표에 남으면 studio 의 bake(정수로 굳힘)가 그만큼 자손을 1px 씩 옮긴다.
  for (const [id, p] of raw) out.set(id, { x: Math.round(p.x - minX), y: Math.round(p.y - minY) });
  return out;
}
