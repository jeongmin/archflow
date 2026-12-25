/**
 * 레이아웃 품질 진단 `lintScene` (W401~W408) — 스펙 `docs/specs/ai-feedback-loop.md` §3.
 *
 * 확정된 Scene 만 보고 "보기 나쁜 그림" 을 경고로 낸다. 순수 함수다 — 같은 입력이면 같은 순서의
 * 같은 배열을 낸다(코드 → 경로 → message 순 정렬). 렌더러와 **같은 식**으로 판정해야 경고가 실제
 * 그림과 맞으므로, 라벨 폭은 core `estimateTextWidth`·`NODE_PAD` 를, 엣지 라벨 상자는 export
 * `svg.ts` `renderEdge` 의 배경 사각형 식을 그대로 쓴다.
 */
import type { Diagnostic, EdgeId, NodeId, Rect, ResolvedModel, Scene, SceneEdge, SceneNode, Vec2 } from "@archflow/core";
import { NODE_PAD, edgeLabelRect, estimateTextWidth } from "@archflow/core";
import { countCrossings, segmentEntersRect, segments } from "./geometry.js";

/** 선이 상자 테두리를 스치는 경우를 관통으로 보지 않도록 상자를 이만큼 줄여 판정한다(W402). */
export const LINT_RECT_INSET = 2;
/** 한 그림의 리프 상자 상한(W406). visuals.md 의 "상자 일곱 개 안팎" 에 여유를 둔 값. */
export const LINT_MAX_LEAVES = 12;
/** 한 진단 메시지에 나열하는 최대 항목 수. */
export const LINT_MAX_LIST = 10;

export interface LintContext {
  /** 노드 id → 문서 JSON 포인터 경로. 없으면 [] */
  nodePath(id: NodeId): (string | number)[];
  /** 원본 엣지 id → 문서 JSON 포인터 경로. 없으면 [] */
  edgePath(id: EdgeId): (string | number)[];
  fontSize: number;
  /**
   * 해석된 모델. 있으면 문서에 적힌 row/column 순서를 보는 W408 을 낸다 — Scene 에는 배치
   * 모드가 남지 않는다.
   */
  model?: ResolvedModel;
}

/** W408 을 내는 최소 교차 수 — 건너뛰는 엣지에 걸린 교차가 이보다 적으면 순서를 뜻으로 본다. */
export const LINT_FIXED_ORDER_MIN_CROSSINGS = 2;
/** W408 이 다른 순서를 전부 따져 보는 형제 수 상한(8! = 40320). */
export const LINT_MAX_PERMUTE = 8;

/** 부동소수 오차 허용치 — 좌표는 대개 정수·반정수라 이 정도면 충분하다. */
const EPS = 1e-9;

export function lintScene(scene: Scene, ctx: LintContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  const fs = ctx.fontSize;

  const parentOf = new Map<NodeId, NodeId | null>();
  for (const n of scene.nodes) parentOf.set(n.id, n.parentId);

  const nodes = scene.nodes.filter((n) => !n.hidden);
  const leaves = nodes.filter(isLeafBox);
  const edges = scene.edges.filter((e) => !e.hidden);
  // 병합 엣지는 Scene 에 이미 한 개로 들어 있다 — 경로만 원본 첫 엣지로 잡는다.
  const pathOfEdge = (e: SceneEdge) => ctx.edgePath(e.sources[0] ?? e.id);

  lintLabelFit(leaves, fs, ctx, out);
  lintPierce(edges, leaves, parentOf, pathOfEdge, out);
  const crossed = lintCrossings(edges, out);
  lintEdgeLabels(edges, leaves, fs, pathOfEdge, out);
  for (const e of edges) {
    if (!e.label?.trim()) {
      out.push(
        warn(
          "W405",
          `Edge ${edgeName(e)} has no label`,
          pathOfEdge(e),
          "Say what flows along it with a | label",
        ),
      );
    }
  }
  if (leaves.length > LINT_MAX_LEAVES) {
    out.push(
      warn(
        "W406",
        `${leaves.length} leaf boxes are too many for one diagram`,
        ["nodes"],
        "Group them into containers or split the diagram with views",
      ),
    );
  }
  lintNodeOverlap(nodes, parentOf, ctx, out);
  if (ctx.model) lintFixedOrder(ctx.model, edges, crossed, ctx, out);

  return out.sort(compareDiagnostics);
}

// ── W401 라벨 압축 ───────────────────────────────────────────────

/**
 * svg.ts `renderNode` 의 "리프(또는 헤더 없는 컨테이너)" 분기와 같은 판정 — 헤더 밴드에 그리는
 * 라벨은 가용 폭 식이 달라 여기서 보지 않는다. 판정은 `text()` 가 `textLength` 를 붙이는 조건
 * (`maxWidth > 0 && estimateTextWidth(s, fs) > maxWidth`)과 같다.
 */
function lintLabelFit(leaves: readonly SceneNode[], fs: number, ctx: LintContext, out: Diagnostic[]): void {
  for (const n of leaves) {
    if (n.isContainer && n.header?.show) continue; // inside·outside 헤더 모두 리프 분기가 아니다
    const availW = n.rect.w - NODE_PAD * 2;
    if (availW <= 0) continue;
    const fields: [string, string, number][] = [["Label", n.label, fs]];
    if (n.sublabel) fields.push(["Sublabel", n.sublabel, fs - 2]);
    for (const [what, s, size] of fields) {
      const est = estimateTextWidth(s, size);
      if (est <= availW) continue;
      const pct = Math.ceil((est / availW - 1) * 100);
      out.push(
        warn(
          "W401",
          `${what} "${s}" is ${pct}% wider than its box, so the text is squeezed`,
          ctx.nodePath(n.id),
          "Shorten the label or use a variant with a larger defaultSize",
        ),
      );
    }
  }
}

// ── W402 노드 관통 ───────────────────────────────────────────────

function lintPierce(
  edges: readonly SceneEdge[],
  leaves: readonly SceneNode[],
  parentOf: ReadonlyMap<NodeId, NodeId | null>,
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  out: Diagnostic[],
): void {
  const inner = leaves.map((n) => ({ id: n.id, r: inset(n.rect, LINT_RECT_INSET) }));
  for (const e of edges) {
    // 끝점이 붙는 노드와 그 조상은 선이 지나는 게 당연하다.
    const skip = new Set<NodeId>([...selfAndAncestors(e.from, parentOf), ...selfAndAncestors(e.to, parentOf)]);
    const segs = segments(e.points);
    const hit: NodeId[] = [];
    for (const { id, r } of inner) {
      if (skip.has(id) || !r) continue;
      if (segs.some(([a, b]) => segmentEntersRect(a, b, r))) hit.push(id);
    }
    if (hit.length === 0) continue;
    out.push(
      warn(
        "W402",
        `Edge ${edgeName(e)} runs through node ${list(hit)}`,
        pathOfEdge(e),
        "Set fromSide/toSide, or change the node order or grouping",
      ),
    );
  }
}

function selfAndAncestors(id: NodeId, parentOf: ReadonlyMap<NodeId, NodeId | null>): NodeId[] {
  const chain: NodeId[] = [];
  const seen = new Set<NodeId>();
  let cur: NodeId | null | undefined = id;
  while (cur != null && !seen.has(cur)) {
    seen.add(cur);
    chain.push(cur);
    cur = parentOf.get(cur);
  }
  return chain;
}

// ── W403 엣지 교차 ───────────────────────────────────────────────

/**
 * 두 폴리라인이 **건너가는** 곳만 센다.
 *
 * - 두 선분이 서로의 내부에서 엄밀히 교차(방향 부호가 양쪽 모두 반대)하면 한 곳.
 * - 한쪽의 꺾임점(첫·끝점 제외)이 다른 쪽 선분 내부에 놓이고, 그 꺾임점 앞뒤 점이 선분의 반대편에
 *   있으면 한 곳 — 꺾임점이 마침 상대 선 위에 떨어진 직교 경로를 놓치지 않으려는 것이다.
 * - 공선 겹침(방향 부호 0)과 끝점끼리의 접촉은 세지 않는다. 같은 노드에서 나가는 엣지들이 노드 근처에서
 *   같은 선을 타거나 같은 점에서 출발하는 것은 교차가 아니다.
 */
/** W403 을 내고, 엣지마다 걸린 교차 수를 돌려준다(W408 이 근거로 쓴다). */
function lintCrossings(edges: readonly SceneEdge[], out: Diagnostic[]): Map<EdgeId, number> {
  const crossed = new Map<EdgeId, number>();
  const boxes = edges.map((e) => bbox(e.points));
  let total = 0;
  const pairs: string[] = [];
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const bi = boxes[i];
      const bj = boxes[j];
      if (!bi || !bj || !boxesTouch(bi, bj)) continue;
      const a = edges[i]!;
      const b = edges[j]!;
      const n = countCrossings(a.points, b.points);
      if (n === 0) continue;
      crossed.set(a.id, (crossed.get(a.id) ?? 0) + n);
      crossed.set(b.id, (crossed.get(b.id) ?? 0) + n);
      total += n;
      pairs.push(`${edgeName(a)} × ${edgeName(b)}`);
    }
  }
  if (total === 0) return crossed;
  out.push(
    warn(
      "W403",
      `${total} edge crossing${total === 1 ? "" : "s"}: ${list(pairs)}`,
      ["edges"],
      "Put the endpoints of the crossing edges in the same container (reordering top-level nodes usually has no effect because the layers stay the same)",
    ),
  );  return crossed;
}

function bbox(pts: readonly Vec2[]): Rect | undefined {
  if (pts.length === 0) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function boxesTouch(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

// ── W404 엣지 라벨 겹침 ──────────────────────────────────────────

function lintEdgeLabels(
  edges: readonly SceneEdge[],
  leaves: readonly SceneNode[],
  fs: number,
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  out: Diagnostic[],
): void {
  const labelRects = edges.map((e) => edgeLabelRect(e, fs));
  const hint = "Shorten the label or increase layerSpacing";
  for (let i = 0; i < edges.length; i++) {
    const r = labelRects[i];
    if (!r) continue;
    const e = edges[i]!;
    // 자기 엣지의 from/to 상자도 센다 — 라벨이 끝점 상자를 덮는 것이 실제로 보기 나쁜 경우다.
    const hitNodes = leaves.filter((n) => overlapArea(r, n.rect) > 0).map((n) => n.id);
    if (hitNodes.length > 0) {
      const message = `Edge label "${e.label}" overlaps node ${list(hitNodes)}`;
      out.push(warn("W404", message, pathOfEdge(e), hint));
    }
    // 라벨끼리는 한 쌍을 한 번만 — 나중 엣지 쪽에 낸다.
    const hitLabels: string[] = [];
    for (let j = 0; j < i; j++) {
      const o = labelRects[j];
      if (o && overlapArea(r, o) > 0) hitLabels.push(`"${edges[j]!.label}"(${edgeName(edges[j]!)})`);
    }
    if (hitLabels.length > 0) {
      const message = `Edge label "${e.label}" overlaps edge label ${list(hitLabels)}`;
      out.push(warn("W404", message, pathOfEdge(e), hint));
    }
  }
}

// ── W407 노드 겹침 ───────────────────────────────────────────────

function lintNodeOverlap(
  nodes: readonly SceneNode[],
  parentOf: ReadonlyMap<NodeId, NodeId | null>,
  ctx: LintContext,
  out: Diagnostic[],
): void {
  const ancestors = new Map<NodeId, Set<NodeId>>();
  for (const n of nodes) ancestors.set(n.id, new Set(selfAndAncestors(n.id, parentOf).slice(1)));
  const related = (a: NodeId, b: NodeId) => ancestors.get(a)!.has(b) || ancestors.get(b)!.has(a);

  for (let j = 1; j < nodes.length; j++) {
    const b = nodes[j]!;
    const hit: NodeId[] = [];
    for (let i = 0; i < j; i++) {
      const a = nodes[i]!;
      if (related(a.id, b.id)) continue;
      if (overlapArea(a.rect, b.rect) > 0) hit.push(a.id);
    }
    if (hit.length === 0) continue;
    out.push(
      warn(
        "W407",
        `Node ${b.id} overlaps node ${list(hit)}`,
        ctx.nodePath(b.id),
        "Reposition it in the editor (coordinates belong to people, not agents)",
      ),
    );
  }
}

// ── 공용 ─────────────────────────────────────────────────────────

// ── W408 고정 순서가 선을 돌게 한다 ─────────────────────────────

/**
 * row/column 은 배열 순서가 곧 화면 순서다. 이어지지 않은 두 형제 사이에 다른 형제가 끼면 그 선은
 * 끼어 있는 형제를 돌아가야 해서 교차·긴 우회가 생긴다(W403 은 개수만 세고 원인은 못 짚는다).
 *
 * 건너뛰는 엣지에 걸린 교차가 2곳 이상일 때만 낸다(코퍼스 실측: 조건 없이 내면 20건 중 다수가
 * 계층도처럼 순서가 뜻인 그림이었다). 힌트는 두 가지뿐이다.
 *
 * - 건너뛰는 엣지가 **0개가 되는** 순서가 있으면 그 순서(그중 흐름을 거스르는 엣지가 가장 적은 것).
 *   건너뛰는 수만 줄이는 순서는 제안하지 않는다 — 시험 시나리오에서 4→2 로 줄이는 순서는 엣지가
 *   흐름을 거슬러 교차가 9→11 로 늘었다.
 * - 그런 순서가 없으면 row 는 순서 고정을 풀라고 한다(문서 4건에 적용해 4건 모두 나아졌다).
 *   column 은 내지 않는다 — 아래 lintFixedOrder 본문의 주석 참고.
 */
function lintFixedOrder(
  model: ResolvedModel,
  edges: readonly SceneEdge[],
  crossed: ReadonlyMap<EdgeId, number>,
  ctx: LintContext,
  out: Diagnostic[],
): void {
  for (const n of model.nodes.values()) {
    const mode = n.def.layout?.mode;
    if ((mode !== "row" && mode !== "column") || n.def.collapsed === true) continue;
    const kids = n.childIds;
    if (kids.length < 3) continue;
    const kidSet = new Set(kids);
    const lift = (id: NodeId): NodeId | null => {
      let cur: NodeId | null = id;
      while (cur !== null) {
        if (kidSet.has(cur)) return cur;
        cur = model.nodes.get(cur)?.parentId ?? null;
      }
      return null;
    };
    // 형제로 끌어올린 엣지(방향 유지). 병합 엣지는 원본 수만큼 센다 — 선이 여러 개면 우회도 여러 개다.
    const links: { from: NodeId; to: NodeId; count: number; crossings: number }[] = [];
    for (const e of edges) {
      const from = lift(e.from);
      const to = lift(e.to);
      if (from === null || to === null || from === to) continue;
      links.push({ from, to, count: Math.max(1, e.mergedCount), crossings: crossed.get(e.id) ?? 0 });
    }
    const cost = (order: readonly NodeId[]): { skips: number; backward: number } => {
      const at = new Map(order.map((id, i) => [id, i]));
      let skips = 0;
      let backward = 0;
      for (const l of links) {
        const d = at.get(l.to)! - at.get(l.from)!;
        if (Math.abs(d) >= 2) skips += l.count;
        if (d < 0) backward += l.count;
      }
      return { skips, backward };
    };
    const now = cost(kids);
    if (now.skips === 0) continue;
    // 건너뛰는 엣지에 걸린 교차가 LINT_FIXED_ORDER_MIN_CROSSINGS 곳 이상일 때만 낸다. 계층·단계도처럼
    // 순서 자체가 뜻인 그림은 엣지가 층을 건너뛰는 것이 정상이고, 교차가 한 곳뿐이면 순서를 풀었을 때
    // 오히려 나빠졌다(코퍼스 실측: 1→14, 1→5). 두 곳 이상이던 6건은 모두 줄었다.
    const atNow = new Map(kids.map((id, i) => [id, i]));
    const skipCrossings = links
      .filter((l) => Math.abs(atNow.get(l.to)! - atNow.get(l.from)!) >= 2)
      .reduce((sum, l) => sum + l.crossings, 0);
    if (skipCrossings < LINT_FIXED_ORDER_MIN_CROSSINGS) continue;

    let chain: { order: readonly NodeId[]; backward: number } | null = null;
    if (kids.length <= LINT_MAX_PERMUTE) {
      for (const order of permutations(kids)) {
        const c = cost(order);
        if (c.skips === 0 && (chain === null || c.backward < chain.backward)) chain = { order, backward: c.backward };
      }
    }

    // 쌍별로 묶어 보여 준다: "server ↔ ext ×4(data 건너뜀)".
    // column 은 위에서 아래로 단계를 읽는 그림이 대부분이다. 사슬 순서가 없을 때 mode 를 풀면 교차 수가
    // 줄어도 단계 순서가 흩어져 읽기 나빠졌다(실측 3건 모두: LLM 처리 흐름은 14→10 이지만 폭 1.5배에
    // 단계가 뒤섞였고, 보고서 양식 2→2, fsd 계층도 1→14). 건너뛰는 엣지에 fromSide/toSide 를 주는 것도
    // 효과가 없었다(14→14, 2→2). 줄 처방이 없으므로 내지 않는다 — 교차 수는 W403 이 알린다.
    if (chain === null && mode === "column") continue;

    const at = new Map(kids.map((id, i) => [id, i]));
    const pairs = new Map<string, { a: NodeId; b: NodeId; count: number }>();
    for (const l of links) {
      const [a, b] = at.get(l.from)! < at.get(l.to)! ? [l.from, l.to] : [l.to, l.from];
      if (at.get(b)! - at.get(a)! < 2) continue;
      const key = `${a}\u0000${b}`;
      const p = pairs.get(key) ?? { a, b, count: 0 };
      p.count += l.count;
      pairs.set(key, p);
    }
    const skipped = [...pairs.values()].map((p) => {
      const between = kids.slice(at.get(p.a)! + 1, at.get(p.b)!).join(", ");
      return `${p.a} ↔ ${p.b}${p.count > 1 ? ` ×${p.count}` : ""} (skips ${between})`;
    });
    const hint =
      chain !== null
        ? `Reorder children to [${chain.order.join(", ")}] and no edge skips a sibling`
        : `No order avoids the skipping edges. Remove mode: ${mode} from layout so auto layout places the siblings along their edges`;
    const caveat = " (leave it as is if the order stands for tiers or steps)";
    out.push(
      warn(
        "W408",
        `The ${mode} order of ${n.id} makes ${now.skips} edge${now.skips === 1 ? "" : "s"} skip over siblings: ${list(skipped)}`,
        [...ctx.nodePath(n.id), "layout"],
        hint + caveat,
      ),
    );
  }
}

/** 원래 순서를 맨 앞에 두고 모든 순서를 낸다(같은 비용이면 원래 순서가 남는다). */
function* permutations<T>(items: readonly T[]): Generator<T[]> {
  if (items.length <= 1) {
    yield [...items];
    return;
  }
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const p of permutations(rest)) yield [items[i]!, ...p];
  }
}

function isLeafBox(n: SceneNode): boolean {
  return !n.isContainer || n.collapsed;
}

function inset(r: Rect, d: number): Rect | undefined {
  const w = r.w - d * 2;
  const h = r.h - d * 2;
  if (w <= 0 || h <= 0) return undefined;
  return { x: r.x + d, y: r.y + d, w, h };
}

/** 겹친 면적. 경계가 맞닿기만 하면 0 이다. */
function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > EPS && h > EPS ? w * h : 0;
}

function edgeName(e: SceneEdge): string {
  return `${e.from} -> ${e.to}`;
}

/** 최대 `LINT_MAX_LIST` 개까지 나열하고 나머지는 개수만 붙인다. */
function list(items: readonly string[]): string {
  const shown = items.slice(0, LINT_MAX_LIST).join(", ");
  const rest = items.length - LINT_MAX_LIST;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

function warn(code: string, message: string, path: (string | number)[], hint: string): Diagnostic {
  return { code, severity: "warning", message, path, hint };
}

/** 경로를 조각별로 비교한다 — 배열 인덱스는 숫자로 비교해 `edges.2` 가 `edges.10` 앞에 오게 한다. */
export function comparePaths(a: readonly (string | number)[], b: readonly (string | number)[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return a.length - b.length;
}

function compareDiagnostics(a: Diagnostic, b: Diagnostic): number {
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  const byPath = comparePaths(a.path, b.path);
  if (byPath !== 0) return byPath;
  if (a.message !== b.message) return a.message < b.message ? -1 : 1;
  return 0;
}
