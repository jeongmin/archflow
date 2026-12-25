/**
 * layout — ResolvedModel → LayoutResult (IR 2단, R27).
 *
 * 규칙(R10/R11/R17/R36/R37):
 *  - 부분 핀: def.position 있는 노드는 그 좌표를 최종으로 강제(ELK 미덮어쓰기). 좌표 없는 형제만 ELK.
 *  - ELK 는 컨테이너 직속 자식 서브그래프에만 스코프 실행(전역 재배치 금지). autoPositioned = ELK 배치분만.
 *  - row/column/grid: 배열 순서 수동 배치(ELK 아님), gap/align 반영, position 무시.
 *  - 자식 좌표는 부모 content-box(헤더+패딩 제외) 상대 → 절대좌표로 누적 변환해 rects 저장.
 *  - 컨테이너 auto: 자식 bbox + padding + 헤더 높이. 리프 auto: effectiveStyle.defaultSize.
 *  - collapsed 컨테이너: 축소 카드 크기, 내부 제외(LayoutResult.rects 계약).
 *  - 좌표 정수 반올림(R17).
 */
import type {
  ResolvedModel,
  ResolvedNode,
  LayoutResult,
  Rect,
  Vec2,
  Size,
  NodeId,
  NodeDef,
  LayoutMode,
} from "@archflow/core";
import { normalizeVec2, normalizeSize } from "@archflow/core";
import { resolveOptions, type LayoutOptions } from "./options.js";
import { runElk, type ElkChild, type ElkEdgeIn } from "./elk.js";
// 좌표계(헤더 밴드 높이·padding·content-box 원점)는 `boxmodel.ts` 가 소유한다 — 이 파일은
// 28/16 을 더 이상 보지 않는다. studio 도 같은 함수를 쓴다(백로그 #35: 미러가 padding 기본값을
// 하드코딩해 문서 `defaults.layout.padding` 을 무시하는 결함이었다).
import { contentOffset, paddingOf } from "./boxmodel.js";

interface ChildInfo {
  id: NodeId;
  size: Size;
  def: Readonly<NodeDef>;
}
interface Placement {
  /** child id → 부모 content-box 상대좌표. */
  rel: Map<NodeId, Vec2>;
  /** ELK 가 배치한 자식 id (문서 순서). */
  autoIds: NodeId[];
}

function hasPosition(def: Readonly<NodeDef>): boolean {
  return def.position != null;
}
function positionOf(def: Readonly<NodeDef>): Vec2 {
  return normalizeVec2(def.position) ?? { x: 0, y: 0 };
}
function normalizeGap(
  g: number | { x: number; y: number } | undefined,
  fb: number,
): { x: number; y: number } {
  if (g == null) return { x: fb, y: fb };
  if (typeof g === "number") return { x: g, y: g };
  return { x: g.x, y: g.y };
}
function aabbOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
/** 다시 배치(`outsideGhosts`) 반복 상한. */
const MAX_PASSES = 6;

function sameRects(a: ReadonlyMap<NodeId, Rect>, b: ReadonlyMap<NodeId, Rect>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, r] of a) {
    const q = b.get(k);
    if (!q || q.x !== r.x || q.y !== r.y || q.w !== r.w || q.h !== r.h) return false;
  }
  return true;
}
function boundsOf(rects: ReadonlyMap<NodeId, Rect>): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects.values()) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export async function layout(
  model: ResolvedModel,
  optsPartial?: Partial<LayoutOptions>,
): Promise<LayoutResult> {
  const opts = resolveOptions(optsPartial);


  const node = (id: NodeId): ResolvedNode => {
    const n = model.nodes.get(id);
    if (!n) throw new Error(`layout: unknown node ${id}`);
    return n;
  };

  /** `id` 자신 또는 그 조상 가운데 `idSet` 에 든 것. 없으면 null. */
  const liftInto = (id: NodeId, idSet: ReadonlySet<NodeId>): NodeId | null => {
    let cur: NodeId | null = id;
    while (cur !== null) {
      if (idSet.has(cur)) return cur;
      cur = model.nodes.get(cur)?.parentId ?? null;
    }
    return null;
  };

  /**
   * 형제 집합 사이의 엣지 — 양 끝을 그 형제(조상)로 **끌어올린다**.
   * 끌어올리지 않으면 `android → gateway` 처럼 컨테이너를 넘나드는 엣지가 어느 층의 배치에도
   * 반영되지 않아, 최상위 컨테이너들이 엣지 없는 그래프로 배치된다(흐름과 무관하게 쌓임).
   * 양 끝이 같은 형제 안에서 끝나는 엣지는 그 형제의 내부 배치 몫이라 뺀다.
   */
  const edgesAmong = (idSet: ReadonlySet<NodeId>): ElkEdgeIn[] => {
    const out: ElkEdgeIn[] = [];
    for (const e of model.edges) {
      const from = liftInto(e.from, idSet);
      const to = liftInto(e.to, idSet);
      if (from === null || to === null || from === to) continue;
      out.push({ id: e.id, from, to });
    }
    return out;
  };

  /** `id` 가 `ancestor` 자신이거나 그 자손인가. */
  const within = (id: NodeId, ancestor: NodeId): boolean => {
    let cur: NodeId | null = id;
    while (cur !== null) {
      if (cur === ancestor) return true;
      cur = model.nodes.get(cur)?.parentId ?? null;
    }
    return false;
  };

  /**
   * 컨테이너 안쪽 ELK 에 넘길 **바깥 상대 자리표시**(2단계 배치).
   *
   * 안쪽은 바깥보다 먼저(post-order) 배치되므로 1차에서는 바깥 상자가 어디 놓일지 모른다. 그래서
   * 그룹 안 상자가 바깥으로 나가는 선과 무관하게 놓여 그 부근에 교차가 남았다. 선 방향만 보고
   * 짐작하는 방식은 코퍼스에서 교차를 오히려 늘렸다(상위 배치가 순환을 뒤집거나 상대가 옆에 놓이면
   * 짐작이 틀린다). 그래서 1차 결과(`hints`)에서 바깥 상대의 **실제 위치**를 읽는다.
   *
   * - 상대가 컨테이너보다 흐름의 앞이면 첫 레이어, 뒤면 마지막 레이어에 고정된 유령을 둔다.
   * - 상대가 흐름 축으로 컨테이너와 겹치면(옆에 나란히) 건너뛴다 — 어느 끝도 맞지 않다.
   * - 유령은 교차축 위치 순서로 넣는다. 모델 순서 전략이 그 순서를 레이어 안 순서로 쓴다.
   *
   * `hints` 가 없으면(1차) 만들지 않고, 2차가 필요한지(`crossing`)만 알린다.
   */
  const outsideGhosts = (
    containerId: NodeId,
    idSet: ReadonlySet<NodeId>,
    hints: ReadonlyMap<NodeId, Rect> | null,
  ): { crossing: boolean; first: ElkChild[]; last: ElkChild[]; edges: ElkEdgeIn[] } => {
    const none = { first: [], last: [], edges: [] };
    const pairs: { inner: NodeId; outer: NodeId; edgeId: string }[] = [];
    for (const e of model.edges) {
      const fromIn = within(e.from, containerId);
      if (fromIn === within(e.to, containerId)) continue;
      const inner = liftInto(fromIn ? e.from : e.to, idSet);
      if (inner === null) continue; // 핀 노드 쪽 엣지는 ELK 몫이 아니다
      pairs.push({ inner, outer: fromIn ? e.to : e.from, edgeId: e.id });
    }
    if (pairs.length === 0) return { crossing: false, ...none };
    const box = hints?.get(containerId);
    if (!hints || !box) return { crossing: true, ...none };

    // 흐름 좌표: u = 레이어 축(진행 방향이 +), v = 교차축.
    const horiz = opts.direction === "RIGHT" || opts.direction === "LEFT";
    const sign = opts.direction === "LEFT" || opts.direction === "UP" ? -1 : 1;
    const span = (r: Rect): [number, number] => {
      const a = sign * (horiz ? r.x : r.y);
      const b = sign * (horiz ? r.x + r.w : r.y + r.h);
      return a < b ? [a, b] : [b, a];
    };
    const vMid = (r: Rect): number => (horiz ? r.y + r.h / 2 : r.x + r.w / 2);
    const [c0, c1] = span(box);

    const ghosts = new Map<string, { layer: "FIRST" | "LAST"; v: number }>();
    const edges: ElkEdgeIn[] = [];
    for (const { inner, outer, edgeId } of pairs) {
      // 접힌 컨테이너 안처럼 rect 가 없으면 rect 가 있는 가장 가까운 조상을 쓴다.
      let key: NodeId | null = outer;
      while (key !== null && !hints.has(key)) key = model.nodes.get(key)?.parentId ?? null;
      if (key === null) continue;
      const r = hints.get(key)!;
      const [o0, o1] = span(r);
      const mid = (o0 + o1) / 2;
      const layer = mid < c0 ? "FIRST" : mid > c1 ? "LAST" : null;
      if (layer === null) continue;
      const id = `__ghost_${layer}_${key}`;
      ghosts.set(id, { layer, v: vMid(r) });
      edges.push(
        layer === "FIRST"
          ? { id: `__g_${edgeId}`, from: id, to: inner }
          : { id: `__g_${edgeId}`, from: inner, to: id },
      );
    }
    const list = (layer: "FIRST" | "LAST"): ElkChild[] =>
      [...ghosts]
        .filter(([, g]) => g.layer === layer)
        .sort((a, b) => a[1].v - b[1].v)
        .map(([id]) => ({ id, w: 1, h: 1, ghost: true, layer }));
    return { crossing: true, first: list("FIRST"), last: list("LAST"), edges };
  };

  /**
   * 배치 한 벌. `hints` 는 직전 배치의 절대 rect — 있으면 컨테이너 안쪽 배치가 바깥 상대의
   * 위치를 반영한다(`outsideGhosts`). 핀 좌표와 row/column/grid 는 두 벌 모두 같다.
   */
  const runPass = async (hints: ReadonlyMap<NodeId, Rect> | null) => {
    const sizes = new Map<NodeId, Size>();
    const relByContainer = new Map<NodeId, Map<NodeId, Vec2>>();
    const autoPositioned: NodeId[] = [];
    let crossing = false;

    // ── row/column/grid 수동 배치 (배열 순서, position 무시) ──
    const placeManual = (
      mode: Exclude<LayoutMode, "free">,
      n: ResolvedNode,
      children: ChildInfo[],
      /**
       * 문서가 `size` 를 고정했을 때만 주어진다 — `justify`(주축 분배)는 **남는 공간이 있을 때만**
       * 의미가 있고, auto 크기 컨테이너는 자식을 딱 감싸므로 남는 공간이 정의상 0이다
       * (01-schema §3.3: *"주축 분배 — `size` 가 고정일 때만 의미"*). auto 에서는 `undefined` 가 와서
       * 분배가 자연히 생략된다 — 안 먹는 값을 조용히 적용하는 대신 **구조적으로** 무시된다.
       */
      fixed: Size | undefined,
    ): Placement => {
      const rel = new Map<NodeId, Vec2>();
      const gap = normalizeGap(n.def.layout?.gap, opts.gap);
      const align = n.def.layout?.align ?? "start";
      const justify = n.def.layout?.justify ?? "start";

      if (mode === "row" || mode === "column") {
        const isRow = mode === "row";
        const crossSize = (c: ChildInfo): number => (isRow ? c.size.h : c.size.w);
        const mainSize = (c: ChildInfo): number => (isRow ? c.size.w : c.size.h);
        const gapMain = isRow ? gap.x : gap.y;
        const maxCross = children.reduce((m, c) => Math.max(m, crossSize(c)), 0);

        // ── justify: 주축 분배(01-schema §3.3) ──
        // 남는 공간 = 고정된 content-box 주축 길이 − (자식 주축 합 + gap 총합). 고정 크기가 없거나
        // 남는 공간이 0 이하면 분배는 `start` 와 같다(자식이 넘치는 것은 기존 동작 그대로 — 여기서
        // 클램프하면 넘친 자식이 조용히 겹친다).
        // 가용 주축 길이는 **content-box** 기준이다 — 선행 변은 `contentOffset`(헤더 + padding),
        // 후행 변은 padding 이다. 처음엔 padding 만 뺐다가 column 에서 **헤더 높이(28)를 더 가진 것으로
        // 계산**했다(테스트가 잡았다: `end` 로 밀었을 때 마지막 자식이 content 끝을 28 넘어갔다).
        // 박스 해부학은 `contentOffset` 이 소유한다 — 여기서 다시 조립하면 그 부류가 재발한다.
        const pad = paddingOf(n.def, opts);
        const off = contentOffset(n.def, opts);
        const contentMain =
          fixed === undefined ? undefined : isRow ? fixed.w - off.x - pad.r : fixed.h - off.y - pad.b;
        const usedMain =
          children.reduce((t, c) => t + mainSize(c), 0) + gapMain * Math.max(0, children.length - 1);
        const free = contentMain === undefined ? 0 : Math.max(0, contentMain - usedMain);
        // `space-between` 은 **자식 사이**에만 나눈다 — 자식이 1개면 나눌 사이가 없어 `start` 가 된다.
        const between = justify === "space-between" && children.length > 1 ? free / (children.length - 1) : 0;
        const lead = justify === "center" ? free / 2 : justify === "end" ? free : 0;

        let pos = lead;
        for (const c of children) {
          let crossOff = 0;
          if (align === "center") crossOff = (maxCross - crossSize(c)) / 2;
          else if (align === "end") crossOff = maxCross - crossSize(c);
          else if (align === "stretch") {
            crossOff = 0;
            const stretched: Size = isRow
              ? { w: c.size.w, h: maxCross }
              : { w: maxCross, h: c.size.h };
            sizes.set(c.id, stretched);
            c.size = stretched;
          }
          rel.set(c.id, isRow ? { x: pos, y: crossOff } : { x: crossOff, y: pos });
          pos += mainSize(c) + gapMain + between;
        }
      } else {
        // grid — 행 우선(row-major), 배열 순서 = 셀 순서
        const cols = Math.max(1, n.def.layout?.cols ?? Math.max(1, Math.ceil(Math.sqrt(children.length))));
        const rows = Math.max(1, Math.ceil(children.length / cols));
        const colW = new Array<number>(cols).fill(0);
        const rowH = new Array<number>(rows).fill(0);
        children.forEach((c, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          colW[col] = Math.max(colW[col]!, c.size.w);
          rowH[row] = Math.max(rowH[row]!, c.size.h);
        });
        const colX = new Array<number>(cols).fill(0);
        for (let c = 1; c < cols; c++) colX[c] = colX[c - 1]! + colW[c - 1]! + gap.x;
        const rowY = new Array<number>(rows).fill(0);
        for (let r = 1; r < rows; r++) rowY[r] = rowY[r - 1]! + rowH[r - 1]! + gap.y;
        children.forEach((c, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          rel.set(c.id, { x: colX[col]!, y: rowY[row]! });
        });
      }
      return { rel, autoIds: [] };
    };

    /**
     * 부분 핀 컨테이너에서 좌표 없는 노드 묶음을 고정된 이웃 곁으로 옮길 양.
     * ELK 는 좌표 없는 노드끼리만 배치하므로(핀은 움직일 수 없다), 그대로 두면 새 노드가 원점 근처
     * 빈자리에 놓인다 — 이어진 노드와 동떨어진 곳. 고정 이웃과 이어진 노드마다 흐름상 있어야 할
     * 자리(앞 노드 바로 다음 레이어, 뒤 노드 바로 앞 레이어, 이웃들의 교차축 중앙)를 구하고, 그
     * 자리와 ELK 위치의 차이를 평균 내 묶음 전체를 옮긴다. 새 노드끼리의 상대 배치는 ELK 그대로다.
     */
    const anchorShift = (
      children: ChildInfo[],
      pinned: ChildInfo[],
      auto: ChildInfo[],
      rel: ReadonlyMap<NodeId, Vec2>,
      elkPos: ReadonlyMap<NodeId, Vec2>,
    ): Vec2 => {
      if (pinned.length === 0 || auto.length === 0) return { x: 0, y: 0 };
      const pinnedSet = new Set(pinned.map((c) => c.id));
      const autoSet = new Set(auto.map((c) => c.id));
      const sizeOf = new Map(children.map((c) => [c.id, c.size] as const));
      const preds = new Map<NodeId, NodeId[]>();
      const succs = new Map<NodeId, NodeId[]>();
      const push = (m: Map<NodeId, NodeId[]>, k: NodeId, v: NodeId): void => {
        const a = m.get(k);
        if (a) a.push(v);
        else m.set(k, [v]);
      };
      for (const e of edgesAmong(new Set(children.map((c) => c.id)))) {
        if (autoSet.has(e.to) && pinnedSet.has(e.from)) push(preds, e.to, e.from);
        if (autoSet.has(e.from) && pinnedSet.has(e.to)) push(succs, e.from, e.to);
      }

      const horizontal = opts.direction === "RIGHT" || opts.direction === "LEFT";
      const forward = opts.direction === "RIGHT" || opts.direction === "DOWN";
      // 흐름 좌표: u = 레이어 축, v = 교차축.
      const flowOf = (id: NodeId): { u: number; len: number; vMid: number } => {
        const p = rel.get(id)!;
        const s = sizeOf.get(id)!;
        return horizontal
          ? { u: p.x, len: s.w, vMid: p.y + s.h / 2 }
          : { u: p.y, len: s.h, vMid: p.x + s.w / 2 };
      };

      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const c of auto) {
        const ps = preds.get(c.id) ?? [];
        const ss = succs.get(c.id) ?? [];
        if (ps.length === 0 && ss.length === 0) continue;
        const myLen = horizontal ? c.size.w : c.size.h;
        const myCross = horizontal ? c.size.h : c.size.w;
        const gap = opts.layerSpacing;
        const cands: number[] = [];
        if (ps.length > 0) {
          const f = ps.map(flowOf);
          cands.push(
            forward
              ? Math.max(...f.map((r) => r.u + r.len)) + gap
              : Math.min(...f.map((r) => r.u)) - gap - myLen,
          );
        }
        if (ss.length > 0) {
          const f = ss.map(flowOf);
          cands.push(
            forward
              ? Math.min(...f.map((r) => r.u)) - gap - myLen
              : Math.max(...f.map((r) => r.u + r.len)) + gap,
          );
        }
        const u = cands.reduce((a, b) => a + b, 0) / cands.length;
        const nb = [...ps, ...ss].map(flowOf);
        const v = nb.reduce((a, r) => a + r.vMid, 0) / nb.length - myCross / 2;
        const target = horizontal ? { x: u, y: v } : { x: v, y: u };
        const elk = elkPos.get(c.id) ?? { x: 0, y: 0 };
        sx += target.x - elk.x;
        sy += target.y - elk.y;
        n++;
      }
      return n === 0 ? { x: 0, y: 0 } : { x: Math.round(sx / n), y: Math.round(sy / n) };
    };

    // ── free 배치 (부분 핀 + ELK) ──
    const placeFree = async (children: ChildInfo[], containerId: NodeId | null): Promise<Placement> => {
      const rel = new Map<NodeId, Vec2>();
      const autoIds: NodeId[] = [];
      const pinned = children.filter((c) => hasPosition(c.def));
      const auto = children.filter((c) => !hasPosition(c.def));

      // 1) 핀 노드: 원본 좌표 그대로 최종 강제(R36).
      for (const c of pinned) rel.set(c.id, positionOf(c.def));

      if (auto.length > 0) {
        const autoIdSet = new Set(auto.map((c) => c.id));
        const ghost = containerId === null ? null : outsideGhosts(containerId, autoIdSet, hints);
        if (ghost?.crossing) crossing = true;
        const elkPos = await runElk(
          [
            ...(ghost?.first ?? []),
            ...auto.map((c) => ({ id: c.id, w: c.size.w, h: c.size.h })),
            ...(ghost?.last ?? []),
          ],
          [...edgesAmong(autoIdSet), ...(ghost?.edges ?? [])],
          opts,
        );

        // 2) 핀 rect 를 장애물로 seed → ELK 배치분을 문서 순서로 AABB 밀어내기(R36).
        const placed: Rect[] = pinned.map((c) => {
          const p = rel.get(c.id)!;
          return { x: p.x, y: p.y, w: c.size.w, h: c.size.h };
        });
        // layered 방향과 수직축으로 밀어냄(레이어 구조 보존).
        const axis: "x" | "y" =
          opts.direction === "RIGHT" || opts.direction === "LEFT" ? "y" : "x";
        // 고정된 이웃과 이어진 새 노드가 있으면 ELK 묶음 전체를 그 이웃 곁으로 옮긴다.
        const shift = anchorShift(children, pinned, auto, rel, elkPos);
        for (const c of auto) {
          const elkBase = elkPos.get(c.id) ?? { x: 0, y: 0 };
          // content-box 원점 앞(음수)으로는 내보내지 않는다 — 겹치면 아래 밀어내기가 푼다.
          const base = {
            x: Math.max(0, elkBase.x + shift.x),
            y: Math.max(0, elkBase.y + shift.y),
          };
          let r: Rect = { x: base.x, y: base.y, w: c.size.w, h: c.size.h };
          let guard = 0;
          while (guard++ < 4096) {
            const hit = placed.find((p) => aabbOverlap(r, p));
            if (!hit) break;
            r =
              axis === "y"
                ? { ...r, y: hit.y + hit.h + opts.nodeSpacing }
                : { ...r, x: hit.x + hit.w + opts.nodeSpacing };
          }
          rel.set(c.id, { x: r.x, y: r.y });
          placed.push(r);
          autoIds.push(c.id);
        }
      }
      return { rel, autoIds };
    };

    // ── 컨테이너 auto 크기: 자식 bbox + padding + 헤더 ──
    const autoSize = (n: ResolvedNode, children: ChildInfo[], rel: Map<NodeId, Vec2>): Size => {
      const off = contentOffset(n.def, opts);
      const pad = paddingOf(n.def, opts);
      let right = 0;
      let bottom = 0;
      for (const c of children) {
        const p = rel.get(c.id);
        if (!p) continue;
        right = Math.max(right, p.x + c.size.w);
        bottom = Math.max(bottom, p.y + c.size.h);
      }
      return {
        w: Math.max(off.x + right + pad.r, n.effectiveStyle.defaultSize.w),
        h: Math.max(off.y + bottom + pad.b, off.y + pad.b),
      };
    };

    // ── post-order: 크기 산정 + 자식 상대 배치 ──
    const compute = async (id: NodeId): Promise<Size> => {
      const n = node(id);

      // collapsed 컨테이너 → 축소 카드(내부 제외)
      if (n.isContainer && n.def.collapsed === true) {
        const size: Size = { ...n.effectiveStyle.defaultSize };
        sizes.set(id, size);
        return size;
      }
      if (!n.isContainer) {
        const explicit = normalizeSize(n.def.size);
        const size: Size = explicit ? { ...explicit } : { ...n.effectiveStyle.defaultSize };
        sizes.set(id, size);
        return size;
      }

      for (const cid of n.childIds) await compute(cid);
      const children: ChildInfo[] = n.childIds.map((cid) => ({
        id: cid,
        size: sizes.get(cid)!,
        def: node(cid).def,
      }));
      const mode: LayoutMode = n.def.layout?.mode ?? "free";
      // 크기를 **먼저** 구한다 — `justify` 는 남는 공간을 나누는 것이라 확정 크기를 알아야 한다.
      // auto 크기는 배치 결과에서 파생되므로(아래 `autoSize`) 순환이고, 그래서 auto 에서는 분배가
      // 정의상 불가능하다 — 스펙이 "size 가 고정일 때만 의미" 라고 적은 이유가 이것이다.
      const explicit = normalizeSize(n.def.size);
      const placement =
        mode === "free" ? await placeFree(children, id) : placeManual(mode, n, children, explicit);
      relByContainer.set(id, placement.rel);
      for (const aid of placement.autoIds) autoPositioned.push(aid);

      const size: Size = explicit ? { ...explicit } : autoSize(n, children, placement.rel);
      sizes.set(id, size);
      return size;
    };

    for (const rid of model.rootIds) await compute(rid);

    // ── 루트 레벨은 free 컨테이너(월드 원점 0,0)로 배치 ──
    const rootChildren: ChildInfo[] = model.rootIds.map((rid) => ({
      id: rid,
      size: sizes.get(rid)!,
      def: node(rid).def,
    }));
    const rootPlacement = await placeFree(rootChildren, null);
    for (const aid of rootPlacement.autoIds) autoPositioned.push(aid);

    // ── pre-order: 절대좌표 할당(정수 반올림 R17) ──
    const rects = new Map<NodeId, Rect>();
    const assign = (id: NodeId, ax: number, ay: number): void => {
      const n = node(id);
      const size = sizes.get(id)!;
      rects.set(id, {
        x: Math.round(ax),
        y: Math.round(ay),
        w: Math.round(size.w),
        h: Math.round(size.h),
      });
      if (n.isContainer && n.def.collapsed !== true) {
        const off = contentOffset(n.def, opts);
        const rel = relByContainer.get(id);
        if (rel) {
          for (const cid of n.childIds) {
            const p = rel.get(cid);
            if (!p) continue;
            assign(cid, ax + off.x + p.x, ay + off.y + p.y);
          }
        }
      }
    };
    for (const rid of model.rootIds) {
      const p = rootPlacement.rel.get(rid) ?? { x: 0, y: 0 };
      assign(rid, p.x, p.y);
    }

    return { rects, autoPositioned, crossing };
  };

  // 1차 배치로 바깥 상대의 위치를 얻고, 컨테이너 밖과 이어진 자동 배치 상자가 있을 때만 2차를 돈다.
  // 1차 배치로 바깥 상대의 위치를 얻고, 컨테이너 밖과 이어진 자동 배치 상자가 있으면 그 위치를
  // 참고해 다시 배치한다. 다시 배치하면 바깥 위치도 조금 바뀌므로 결과가 더 바뀌지 않을 때까지
  // 반복한다 — 실측 3~4번째에 멈췄고(16~47 노드, 합계 40~80ms), 상한은 진동 대비다.
  const first = await runPass(null);
  let final = first;
  if (first.crossing) {
    for (let pass = 2; pass <= MAX_PASSES; pass++) {
      const next = await runPass(final.rects);
      const settled = sameRects(next.rects, final.rects);
      final = next;
      if (settled) break;
    }
  }
  return { rects: final.rects, contentBounds: boundsOf(final.rects), autoPositioned: final.autoPositioned };
}
