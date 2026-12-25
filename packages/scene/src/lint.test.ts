import { describe, it, expect } from "vitest";
import { resolve } from "@archflow/core";
import type {
  ArchDoc,
  Diagnostic,
  HeaderDef,
  KindDef,
  LayoutResult,
  NodeId,
  Rect,
  Scene,
  SceneEdge,
  SceneNode,
  StyleOverride,
  Vec2,
} from "@archflow/core";
import { EDGE_LABEL_PAD_X, EDGE_LABEL_PAD_Y, edgeLabelRect, estimateTextWidth } from "@archflow/core";
import {
  lintScene,
  comparePaths,
  LINT_FIXED_ORDER_MIN_CROSSINGS,
  LINT_MAX_LEAVES,
  LINT_MAX_LIST,
  type LintContext,
} from "./lint.js";
import { compile } from "./compile.js";
import { straightRouter } from "./router.js";

// ── 수동 Scene 빌더 ───────────────────────────────────────────────
// 리프 폭은 resolve 의 자동 폭 규칙에 따라 바뀔 수 있으므로 파이프라인 대신 손으로 만든다.

const FS = 13;

const mkStyle = (): Required<StyleOverride> => ({
  fill: "#ffffff",
  stroke: "#b9c6da",
  strokeWidth: 1.5,
  strokeDash: "solid",
  radius: 8,
  textColor: "#1e293b",
  subColor: "#64748b",
  headerFill: "#eef2ff",
  opacity: 1,
  shadow: false,
  icon: "",
  defaultSize: { w: 160, h: 84 },
});

const edgeStyle = (): Required<KindDef> => ({
  label: "",
  color: "#64748b",
  dash: "",
  width: 1.5,
  arrowStart: "none",
  arrowEnd: "arrow",
  routing: "orthogonal",
  animated: false,
});

const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const P = (x: number, y: number): Vec2 => ({ x, y });

function node(id: NodeId, rect: Rect, over: Partial<SceneNode> = {}): SceneNode {
  return {
    id,
    parentId: null,
    rect,
    isContainer: false,
    collapsed: false,
    style: mkStyle(),
    label: id,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

function edge(from: NodeId, to: NodeId, points: Vec2[], over: Partial<SceneEdge> = {}): SceneEdge {
  const id = over.id ?? `${from}->${to}~0`;
  return {
    id,
    from,
    to,
    kind: "default",
    style: edgeStyle(),
    points,
    svgPath: "",
    sourceSide: "right",
    targetSide: "left",
    label: "흐름",
    mergedCount: 1,
    sources: [id],
    waypoints: [],
    dimmed: false,
    hidden: false,
    highlighted: false,
    // 라벨 앵커는 기본으로 그림 바깥에 둔다 — W404 와 무관한 테스트가 라벨 겹침에 걸리지 않게.
    labelAnchor: P(-1000, -1000),
    ...over,
  };
}

const scene = (nodes: SceneNode[], edges: SceneEdge[] = []): Scene => ({
  nodes,
  edges,
  bounds: R(0, 0, 1000, 1000),
  revision: 1,
});

const ctx: LintContext = {
  nodePath: (id) => ["nodes", id],
  edgePath: (id) => ["edges", id],
  fontSize: FS,
};

const lint = (s: Scene) => lintScene(s, ctx);
const only = (ds: Diagnostic[], code: string) => ds.filter((d) => d.code === code);

const header = (): Required<HeaderDef> => ({ show: true, place: "inside", align: "start" });

// ── W401 ─────────────────────────────────────────────────────────

describe("W401 — 리프 라벨 압축", () => {
  it("상자보다 넓은 라벨은 비율과 함께 알린다", () => {
    const ds = only(lint(scene([node("a", R(0, 0, 160, 84), { label: "a".repeat(80) })])), "W401");
    expect(ds).toHaveLength(1);
    // 80 × 0.55 × 13 = 572, 가용 폭 140 → 309% 넓다
    expect(ds[0]!.message).toBe(`Label "${"a".repeat(80)}" is 309% wider than its box, so the text is squeezed`);
    expect(ds[0]!.path).toEqual(["nodes", "a"]);
    expect(ds[0]!.severity).toBe("warning");
  });

  it("sublabel 은 한 단계 작은 글자로 판정한다", () => {
    const ds = only(lint(scene([node("a", R(0, 0, 160, 84), { label: "API", sublabel: "가".repeat(12) })])), "W401");
    // 12 × 11 = 132 ≤ 140 — 같은 글자를 fontSize 13 으로 쟀다면(156) 넘쳤을 것이다
    expect(ds).toEqual([]);
    const over = only(lint(scene([node("a", R(0, 0, 160, 84), { sublabel: "가".repeat(13) })])), "W401");
    expect(over).toHaveLength(1);
    expect(over[0]!.message).toContain("Sublabel");
  });

  it("짧은 라벨, 헤더 있는 컨테이너는 알리지 않는다", () => {
    const long = "a".repeat(80);
    const ds = lint(
      scene([
        node("a", R(0, 0, 160, 84), { label: "API" }),
        node("g", R(200, 0, 160, 200), { isContainer: true, header: header(), label: long }),
      ]),
    );
    expect(only(ds, "W401")).toEqual([]);
  });

  it("접힌 컨테이너는 리프 카드라 판정한다", () => {
    const ds = lint(scene([node("g", R(0, 0, 160, 84), { isContainer: true, collapsed: true, label: "a".repeat(80) })]));
    expect(only(ds, "W401")).toHaveLength(1);
  });
});

// ── W402 ─────────────────────────────────────────────────────────

describe("W402 — 엣지가 노드를 관통", () => {
  const a = node("a", R(0, 0, 100, 60));
  const c = node("c", R(200, 0, 100, 60));
  const b = node("b", R(400, 0, 100, 60));

  it("가운데 상자를 지나는 엣지를 알린다 — 끝점 노드는 제외", () => {
    // 중심에서 중심으로 — a·b 내부를 지나지만 끝점 노드라 세지 않는다.
    const ds = only(lint(scene([a, c, b], [edge("a", "b", [P(50, 30), P(450, 30)])])), "W402");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("Edge a -> b runs through node c");
    expect(ds[0]!.path).toEqual(["edges", "a->b~0"]);
  });

  it("테두리를 스치는 선(INSET 안쪽)은 관통이 아니다", () => {
    const ds = lint(scene([a, c, b], [edge("a", "b", [P(100, 1), P(400, 1)])]));
    expect(only(ds, "W402")).toEqual([]);
  });

  it("상자를 비켜 가는 직교 경로는 알리지 않는다", () => {
    const pts = [P(100, 30), P(150, 30), P(150, 100), P(350, 100), P(350, 30), P(400, 30)];
    expect(only(lint(scene([a, c, b], [edge("a", "b", pts)])), "W402")).toEqual([]);
  });

  it("끝점 노드의 조상은 제외한다", () => {
    // 비정상이지만(조상은 보통 컨테이너) 조상 체인 제외 규칙만 떼어 본다 — p 를 리프처럼 둔다.
    const p = node("p", R(0, 0, 300, 100));
    const kid = node("kid", R(10, 20, 50, 40), { parentId: "p" });
    const far = node("far", R(400, 20, 50, 40));
    const ds = lint(scene([p, kid, far], [edge("kid", "far", [P(35, 40), P(425, 40)])]));
    expect(only(ds, "W402")).toEqual([]);
  });

  it("대각 선분도 일반식으로 판정한다", () => {
    const ds = only(lint(scene([a, c, b], [edge("a", "b", [P(50, -100), P(450, 160)])])), "W402");
    // y = -100 + 0.65(x-50): x∈[200,300] 에서 y∈[-2.5, 62.5] → c 내부를 지난다
    expect(ds).toHaveLength(1);
  });
});

// ── W403 ─────────────────────────────────────────────────────────

describe("W403 — 엣지 교차", () => {
  it("직교 교차를 문서 전체 한 건으로 센다", () => {
    const ds = only(
      lint(
        scene(
          [],
          [
            edge("a", "b", [P(0, 50), P(100, 50)]),
            edge("c", "d", [P(50, 0), P(50, 100)]),
            edge("e", "f", [P(70, 0), P(70, 100)]),
          ],
        ),
      ),
      "W403",
    );
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges"]);
    expect(ds[0]!.message).toBe("2 edge crossings: a -> b × c -> d, a -> b × e -> f");
  });

  it("대각 선분 교차", () => {
    const ds = lint(scene([], [edge("a", "b", [P(0, 0), P(100, 100)]), edge("c", "d", [P(0, 100), P(100, 0)])]));
    expect(only(ds, "W403")).toHaveLength(1);
  });

  it("꺾임점이 상대 선 위에 떨어져 건너가는 경우도 센다", () => {
    const ds = lint(
      scene([], [edge("a", "b", [P(0, 50), P(100, 50)]), edge("c", "d", [P(20, 0), P(50, 50), P(80, 100)])]),
    );
    expect(only(ds, "W403")[0]?.message).toBe("1 edge crossing: a -> b × c -> d");
  });

  it("공통 끝점·공선 겹침·T 접촉·꺾여 돌아가기는 교차가 아니다", () => {
    const ds = lint(
      scene(
        [],
        [
          // 같은 노드에서 같은 점으로 나가는 두 엣지
          edge("n", "x", [P(0, 0), P(100, 0)]),
          edge("n", "y", [P(0, 0), P(0, 100)]),
          // 공선 겹침 — 같은 채널을 함께 탄다
          edge("n", "z", [P(50, 0), P(150, 0)]),
          // 끝점이 다른 선 위에 닿는 T 접촉
          edge("w", "v", [P(80, 0), P(80, -50)]),
          // 꺾임점이 선 위에 닿았다가 같은 쪽으로 돌아간다
          edge("p", "q", [P(110, -40), P(120, 0), P(130, -40)]),
        ],
      ),
    );
    expect(only(ds, "W403")).toEqual([]);
  });
});

// ── W404 ─────────────────────────────────────────────────────────

describe("W404 — 엣지 라벨 겹침", () => {
  const a = node("a", R(0, 0, 100, 60));
  const db = node("db", R(300, 0, 100, 60));

  it("라벨 상자는 svg.ts 배경 사각형과 같은 식이다", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "SQL", labelAnchor: P(200, 30) });
    const w = estimateTextWidth("SQL", FS) + EDGE_LABEL_PAD_X * 2;
    const h = FS + EDGE_LABEL_PAD_Y * 2;
    expect(edgeLabelRect(e, FS)).toEqual({ x: 200 - w / 2, y: 30 - h / 2, w, h });
    // 앵커가 없으면 폴리라인의 가운데 점(floor(n/2))
    const e2 = edge("a", "db", [P(0, 0), P(10, 0), P(20, 0)], { labelAnchor: undefined });
    const w2 = estimateTextWidth(e2.label!, FS) + EDGE_LABEL_PAD_X * 2;
    expect(edgeLabelRect(e2, FS)?.x).toBeCloseTo(10 - w2 / 2, 9);
  });

  it("한글 라벨 상자는 글자 폭(전각)을 덮고 좌우에 여백을 둔다", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "결제 승인", labelAnchor: P(200, 30) });
    const r = edgeLabelRect(e, FS)!;
    expect(r.w).toBeGreaterThanOrEqual(4 * FS + EDGE_LABEL_PAD_X * 2); // 한글 4자 = 4em 이상
  });

  it("라벨이 노드 상자와 겹치면 알린다 — 자기 끝점 상자도 센다", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "SQL 조회", labelAnchor: P(300, 30) });
    const ds = only(lint(scene([a, db], [e])), "W404");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe('Edge label "SQL 조회" overlaps node db');
  });

  it("라벨끼리 겹치면 나중 엣지에 한 번 낸다", () => {
    const e1 = edge("a", "db", [P(100, 30), P(300, 30)], { label: "x", labelAnchor: P(200, 200) });
    const e2 = edge("db", "a", [P(300, 40), P(100, 40)], { label: "y", labelAnchor: P(204, 202) });
    const ds = only(lint(scene([a, db], [e1, e2])), "W404");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges", "db->a~0"]);
    expect(ds[0]!.message).toBe('Edge label "y" overlaps edge label "x"(a -> db)');
  });

  it("빈 공간의 라벨은 알리지 않는다", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "SQL", labelAnchor: P(200, 30) });
    expect(only(lint(scene([a, db], [e])), "W404")).toEqual([]);
  });
});

// ── W405 ─────────────────────────────────────────────────────────

describe("W405 — 라벨 없는 엣지", () => {
  it("라벨이 없거나 공백뿐이면 알린다", () => {
    const ds = only(
      lint(
        scene(
          [],
          [
            edge("a", "b", [P(0, 0), P(10, 0)], { label: undefined }),
            edge("c", "d", [P(0, 50), P(10, 50)], { label: "  " }),
          ],
        ),
      ),
      "W405",
    );
    expect(ds.map((d) => d.message)).toEqual(["Edge a -> b has no label", "Edge c -> d has no label"]);
    expect(ds[0]!.hint).toBe("Say what flows along it with a | label");
  });

  it("라벨이 있으면 알리지 않는다", () => {
    expect(only(lint(scene([], [edge("a", "b", [P(0, 0), P(10, 0)])])), "W405")).toEqual([]);
  });

  it("병합 엣지는 하나로 세고 경로는 첫 원본 엣지다", () => {
    const merged = edge("g", "b", [P(0, 0), P(10, 0)], {
      id: "g->b~merged",
      label: undefined,
      mergedCount: 3,
      sources: ["g1->b~0", "g2->b~0", "g3->b~0"],
    });
    const ds = only(lint(scene([], [merged])), "W405");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges", "g1->b~0"]);
  });
});

// ── W406 ─────────────────────────────────────────────────────────

describe("W406 — 리프 상자 수", () => {
  const leaves = (n: number) => Array.from({ length: n }, (_, i) => node(`n${i}`, R(i * 200, 0, 160, 84)));

  it(`${LINT_MAX_LEAVES}개를 넘으면 알린다 — 접힌 컨테이너는 리프로 센다`, () => {
    const collapsed = node("g", R(0, 500, 160, 84), { isContainer: true, collapsed: true });
    const ds = only(lint(scene([...leaves(LINT_MAX_LEAVES), collapsed])), "W406");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["nodes"]);
    expect(ds[0]!.message).toBe(`${LINT_MAX_LEAVES + 1} leaf boxes are too many for one diagram`);
  });

  it(`${LINT_MAX_LEAVES}개까지는 괜찮다 — 펼친 컨테이너는 세지 않는다`, () => {
    const open = node("g", R(0, 500, 400, 300), { isContainer: true, header: header() });
    expect(only(lint(scene([...leaves(LINT_MAX_LEAVES), open])), "W406")).toEqual([]);
  });
});

// ── W407 ─────────────────────────────────────────────────────────

describe("W407 — 노드 겹침", () => {
  it("관계없는 두 노드가 겹치면 나중 노드에 낸다", () => {
    const ds = only(lint(scene([node("a", R(0, 0, 100, 60)), node("b", R(50, 30, 100, 60))])), "W407");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("Node b overlaps node a");
    expect(ds[0]!.path).toEqual(["nodes", "b"]);
  });

  it("컨테이너끼리의 겹침도 센다", () => {
    const g1 = node("g1", R(0, 0, 300, 300), { isContainer: true, header: header() });
    const g2 = node("g2", R(250, 0, 300, 300), { isContainer: true, header: header() });
    expect(only(lint(scene([g1, g2])), "W407")).toHaveLength(1);
  });

  it("조상·자손과 경계 맞닿음은 겹침이 아니다", () => {
    const g = node("g", R(0, 0, 400, 300), { isContainer: true, header: header() });
    const inner = node("inner", R(10, 10, 100, 100), { parentId: "g", isContainer: true, header: header() });
    const leaf = node("leaf", R(20, 50, 50, 40), { parentId: "inner" });
    const touching = node("touching", R(400, 0, 100, 60));
    expect(only(lint(scene([g, inner, leaf, touching])), "W407")).toEqual([]);
  });
});

// ── W408 ─────────────────────────────────────────────────────────

describe("W408 — row/column 순서가 엣지를 형제 너머로 돌게 한다", () => {
  /**
   * `stage`(row) 의 세 자식 [k0, k1, k2] 를 가로로 놓고, `k0 → k2` 엣지 두 개가 `k1` 을 위아래로
   * 돌아가게 한다. 바깥 노드 `z` 로 가는 수직 엣지 두 개가 그 우회로를 하나씩 가로지른다(교차 2곳).
   * `z` 는 stage 밖이라 W408 의 형제 계산에는 들어가지 않고 교차만 만든다.
   */
  const setup = (kids: [string, string, string], over: { mode?: "row" | "column" | "grid"; crossings?: 1 | 2; extra?: SceneEdge[] } = {}) => {
    const [k0, k1, k2] = kids;
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        {
          id: "stage",
          layout: { mode: over.mode ?? "row" },
          children: kids.map((id) => ({ id })),
        },
        { id: "z" },
      ],
      edges: [],
    };
    const model = resolve(doc);
    const box = (id: string, i: number) => node(id, R(i * 200, 0, 160, 84), { parentId: "stage" });
    const nodes = [
      node("stage", R(-20, -150, 600, 400), { isContainer: true, header: header() }),
      box(k0, 0),
      box(k1, 1),
      box(k2, 2),
      node("z", R(1000, 1000, 160, 84)),
    ];
    const edges = [
      edge(k0, k2, [P(80, 84), P(80, 200), P(480, 200), P(480, 84)], { id: "below" }),
      edge(k0, k2, [P(80, 0), P(80, -100), P(480, -100), P(480, 0)], { id: "above" }),
      edge(k1, "z", [P(280, 84), P(280, 300)], { id: "down" }),
      ...(over.crossings === 1 ? [] : [edge(k1, "z", [P(300, 0), P(300, -130)], { id: "up" })]),
      ...(over.extra ?? []),
    ];
    return { model, s: scene(nodes, edges) };
  };
  const lintWith = (x: ReturnType<typeof setup>) => only(lintScene(x.s, { ...ctx, model: x.model }), "W408");

  it("건너뛰는 쌍과 끼어 있는 형제를 이름으로 알리고, 경로는 그 컨테이너의 layout 이다", () => {
    const ds = lintWith(setup(["a", "b", "c"]));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("The row order of stage makes 2 edges skip over siblings: a ↔ c ×2 (skips b)");
    expect(ds[0]!.path).toEqual(["nodes", "stage", "layout"]);
    expect(ds[0]!.severity).toBe("warning");
  });

  it("사슬 순서가 없으면 mode 를 빼라고 한다", () => {
    // b 를 a·c 양쪽에 이으면 a·b·c 가 서로 다 이어져, 셋 중 누군가는 반드시 건너뛴다.
    const ab = edge("a", "b", [P(160, 40), P(200, 40)], { id: "ab" });
    const bc = edge("b", "c", [P(360, 40), P(400, 40)], { id: "bc" });
    const ds = lintWith(setup(["a", "b", "c"], { extra: [ab, bc] }));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.hint).toBe(
      "No order avoids the skipping edges. Remove mode: row from layout so auto layout places the siblings along their edges (leave it as is if the order stands for tiers or steps)",
    );
  });

  it("사슬 순서가 있으면 흐름을 거스르지 않는 순서를 제안한다", () => {
    // a → c → b 사슬: 지금 순서 [a, b, c] 에서 a → c 가 b 를 건너뛴다. [a, c, b] 면 둘 다 이웃이고 정방향이다.
    const cb = edge("c", "b", [P(400, 40), P(360, 40)], { id: "cb" });
    const ds = lintWith(setup(["a", "b", "c"], { extra: [cb] }));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.hint).toBe(
      "Reorder children to [a, c, b] and no edge skips a sibling (leave it as is if the order stands for tiers or steps)",
    );
  });

  it(`건너뛰는 엣지의 교차가 ${LINT_FIXED_ORDER_MIN_CROSSINGS}곳 미만이면 순서를 뜻으로 보고 내지 않는다`, () => {
    expect(lintWith(setup(["a", "b", "c"], { crossings: 1 }))).toEqual([]);
  });

  it("column 은 사슬 순서가 없으면 내지 않는다 — 단계 순서를 풀라고 하면 읽기 나빠진다", () => {
    const ab = edge("a", "b", [P(160, 40), P(200, 40)], { id: "ab" });
    const bc = edge("b", "c", [P(360, 40), P(400, 40)], { id: "bc" });
    expect(lintWith(setup(["a", "b", "c"], { mode: "column", extra: [ab, bc] }))).toEqual([]);
  });

  it("column 도 사슬 순서가 있으면 그 순서를 제안한다", () => {
    const cb = edge("c", "b", [P(400, 40), P(360, 40)], { id: "cb" });
    const ds = lintWith(setup(["a", "b", "c"], { mode: "column", extra: [cb] }));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("The column order of stage makes 2 edges skip over siblings: a ↔ c ×2 (skips b)");
    expect(ds[0]!.hint).toContain("Reorder children to [a, c, b]");
  });

  it("grid·free 와 model 없는 호출에는 내지 않는다", () => {
    expect(lintWith(setup(["a", "b", "c"], { mode: "grid" }))).toEqual([]);
    const x = setup(["a", "b", "c"]);
    expect(only(lintScene(x.s, ctx), "W408")).toEqual([]);
  });
});

// ── 공통 계약 ─────────────────────────────────────────────────────

describe("lintScene — 공통 계약", () => {
  const busy = () =>
    scene(
      [
        node("a", R(0, 0, 100, 60), { label: "a".repeat(40) }),
        node("b", R(50, 30, 100, 60)),
        node("c", R(300, 0, 100, 60)),
        node("d", R(600, 0, 100, 60)),
      ],
      [
        edge("c", "d", [P(350, 30), P(650, 30)], { label: undefined }),
        edge("a", "d", [P(50, 30), P(650, 30)], { label: "x", labelAnchor: P(650, 30) }),
        edge("b", "c", [P(100, -50), P(100, 100)]),
      ],
    );

  it("결정적이다 — 같은 입력이면 같은 배열", () => {
    const first = lint(busy());
    const second = lint(busy());
    expect(second).toEqual(first);
    expect(first.length).toBeGreaterThan(3);
  });

  it("코드 → 경로 순으로 정렬한다", () => {
    const ds = lint(busy());
    for (let i = 1; i < ds.length; i++) {
      const [a, b] = [ds[i - 1]!, ds[i]!];
      expect(a.code < b.code || (a.code === b.code && comparePaths(a.path, b.path) <= 0)).toBe(true);
    }
    expect(new Set(ds.map((d) => d.code))).toEqual(new Set(["W401", "W402", "W403", "W404", "W405", "W407"]));
  });

  it("배열 인덱스는 숫자로 비교한다 — edges.2 가 edges.10 앞", () => {
    expect(comparePaths(["edges", 2], ["edges", 10])).toBeLessThan(0);
    expect(comparePaths(["edges"], ["edges", 0])).toBeLessThan(0);
  });

  it("숨은 노드·엣지는 보지 않는다", () => {
    const ds = lint(
      scene(
        [
          node("a", R(0, 0, 100, 60)),
          node("ghost", R(50, 30, 100, 60), { hidden: true, label: "a".repeat(80) }),
          node("c", R(200, 0, 100, 60), { hidden: true }),
          node("b", R(400, 0, 100, 60)),
        ],
        [
          edge("a", "b", [P(50, 30), P(450, 30)]),
          edge("x", "y", [P(200, -50), P(200, 100)], { hidden: true, label: undefined }),
        ],
      ),
    );
    expect(ds).toEqual([]);
  });

  it(`나열은 ${LINT_MAX_LIST}개에서 끊는다`, () => {
    const many = Array.from({ length: LINT_MAX_LIST + 2 }, (_, i) =>
      edge(`v${i}`, `w${i}`, [P(10 + i * 10, 0), P(10 + i * 10, 100)]),
    );
    const ds = only(lint(scene([], [edge("h", "k", [P(0, 50), P(500, 50)]), ...many])), "W403");
    expect(ds[0]!.message).toMatch(/^12 edge crossings: .* and 2 more$/);
    expect(ds[0]!.message.split(" × ")).toHaveLength(LINT_MAX_LIST + 1);
  });
});

// ── 스모크: compile 이 만든 Scene ─────────────────────────────────
// 실제 YAML → layout(ELK) → routing 파이프라인은 scene 패키지가 의존하지 않는 패키지라 여기서 돌리지
// 않는다. 대신 resolve → (손으로 만든 LayoutResult) → compile 산출물에 예외 없이 도는지만 본다.

function layoutOf(rects: Record<NodeId, Rect>): LayoutResult {
  return { rects: new Map(Object.entries(rects)), contentBounds: R(0, 0, 800, 400), autoPositioned: [] };
}

describe("lintScene — compile 산출 Scene 스모크", () => {
  it("resolve → compile 결과에 예외 없이 진단을 낸다", () => {
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        { id: "web" },
        { id: "svc", children: [{ id: "svc-a" }, { id: "svc-b" }] },
        { id: "db", label: "Amazon Relational Database Service Primary Cluster" },
      ],
      edges: [
        { from: "web", to: "svc-a", label: "HTTPS" },
        { from: "svc-a", to: "db" },
        { from: "svc-b", to: "db", label: "SQL" },
      ],
    };
    const model = resolve(doc);
    const layout = layoutOf({
      web: R(0, 100, 160, 84),
      svc: R(220, 0, 220, 300),
      "svc-a": R(230, 44, 160, 84),
      "svc-b": R(230, 180, 160, 84),
      db: R(500, 100, 160, 84),
    });
    const s = compile(model, layout, { activeViewId: null, sessionCollapsed: new Map() }, { router: straightRouter });
    const ds = lintScene(s, { nodePath: () => [], edgePath: () => [], fontSize: 13 });
    expect(Array.isArray(ds)).toBe(true);
    expect(ds.every((d) => d.severity === "warning" && /^W40[1-8]$/.test(d.code))).toBe(true);
    expect(only(ds, "W405")).toHaveLength(1);
  });
});
