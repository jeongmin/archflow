import { describe, it, expect } from "vitest";
import { resolve } from "@archflow/core";
import type { ArchDoc, LayoutResult, ViewState, NodeDef, Rect, NodeId, RouteFn } from "@archflow/core";
import { compile } from "./compile.js";
import { straightRouter } from "./router.js";

// ── 테스트 하네스 ─────────────────────────────────────────────────
const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** rects 맵에서 LayoutResult 를 hand-build (레이아웃 패키지 불필요). */
function layoutOf(rects: Record<NodeId, Rect>): LayoutResult {
  const map = new Map<NodeId, Rect>(Object.entries(rects));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of map.values()) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return {
    rects: map,
    contentBounds: R(minX, minY, maxX - minX, maxY - minY),
    autoPositioned: [],
  };
}

function viewState(partial: Partial<ViewState> = {}): ViewState {
  return {
    activeViewId: null,
    sessionCollapsed: new Map(),
    ...partial,
  };
}

const nodeById = (scene: ReturnType<typeof compile>, id: NodeId) => {
  const n = scene.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`node ${id} not found`);
  return n;
};

// ── DoD 1: 증분 == 전체 ────────────────────────────────────────────
describe("compile — 증분==전체 (dirty 무시)", () => {
  it("임의 dirty 집합이 전체 계산과 동일한 Scene 을 낸다", () => {
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        { id: "web" },
        { id: "svc-a", children: [{ id: "svc-a-1" }, { id: "svc-a-2" }] },
        { id: "db" },
      ],
      edges: [
        { from: "web", to: "svc-a" },
        { from: "svc-a-1", to: "db" },
        { from: "svc-a-2", to: "db" },
      ],
      views: [{ id: "focus-db", match: { nodes: ["db"] }, others: "dim" }],
    };
    const model = resolve(doc);
    const layout = layoutOf({
      web: R(0, 0, 100, 60),
      "svc-a": R(200, 0, 220, 220),
      "svc-a-1": R(210, 40, 90, 50),
      "svc-a-2": R(210, 120, 90, 50),
      db: R(500, 0, 100, 60),
    });
    const view = viewState({ activeViewId: "focus-db" });

    const full = compile(model, layout, view, { router: straightRouter });
    const incr = compile(model, layout, view, {
      router: straightRouter,
      dirty: new Set(["svc-a-1", "web"]),
    });
    expect(incr).toEqual(full);

    const incr2 = compile(model, layout, view, { router: straightRouter, dirty: new Set() });
    expect(incr2).toEqual(full);
  });
});

// ── DoD 2: collapse 승격/병합 ──────────────────────────────────────
describe("compile — collapse 승격/병합 (§4.4, R15)", () => {
  const doc: ArchDoc = {
    version: 1,
    nodes: [
      { id: "ext" },
      { id: "cont", children: [{ id: "c1" }, { id: "c2" }] },
    ],
    edges: [
      { from: "ext", to: "c1" }, // 동일 (from,to,kind) 로 승격 병합 대상
      { from: "ext", to: "c2" },
    ],
  };
  const model = resolve(doc);
  const layout = layoutOf({
    ext: R(0, 0, 100, 60),
    cont: R(200, 0, 200, 200),
    c1: R(210, 40, 80, 50),
    c2: R(210, 120, 80, 50),
  });

  it("collapsed 컨테이너는 160×84 축소 카드 + 자손 hidden", () => {
    const scene = compile(model, layout, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    const cont = nodeById(scene, "cont");
    expect(cont.collapsed).toBe(true);
    expect(cont.rect.w).toBe(160);
    expect(cont.rect.h).toBe(84);
    expect(cont.rect.x).toBe(200); // 위치는 layout 유지
    expect(cont.header).toBeUndefined(); // 축소 카드엔 헤더 없음
    expect(nodeById(scene, "c1").hidden).toBe(true);
    expect(nodeById(scene, "c2").hidden).toBe(true);
  });

  it("childCount 는 문서 기준 직계 자식 수 — 문서에서 접어 자식이 Scene 에 없어도 같다(+N 뱃지)", () => {
    const session = compile(model, layout, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    expect(nodeById(session, "cont").childCount).toBe(2);
    expect(nodeById(session, "c1").childCount).toBeUndefined(); // 리프에는 없다

    const docCollapsed: ArchDoc = { ...doc, nodes: [{ id: "ext" }, { id: "cont", collapsed: true, children: [{ id: "c1" }, { id: "c2" }] }] };
    const scene = compile(resolve(docCollapsed), layoutOf({ ext: R(0, 0, 100, 60), cont: R(200, 0, 160, 84) }), viewState(), {
      router: straightRouter,
    });
    expect(scene.nodes.some((n) => n.id === "c1")).toBe(false); // 좌표가 없어 Scene 에 없다
    expect(nodeById(scene, "cont").childCount).toBe(2);
  });

  it("외부 엣지가 컨테이너로 승격되고 (from,to,kind) 병합된다", () => {
    const scene = compile(model, layout, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    expect(scene.edges).toHaveLength(1);
    const e = scene.edges[0]!;
    expect(e.from).toBe("ext");
    expect(e.to).toBe("cont");
    expect(e.mergedCount).toBe(2);
    expect([...e.sources]).toEqual(["ext->c1~0", "ext->c2~0"]);
  });

  it("펼치면 승격/병합이 사라지고 원래 두 엣지가 c1/c2 로 향한다", () => {
    const scene = compile(model, layout, viewState(), { router: straightRouter });
    expect(nodeById(scene, "cont").collapsed).toBe(false);
    expect(nodeById(scene, "c1").hidden).toBe(false);
    expect(scene.edges).toHaveLength(2);
    const tos = scene.edges.map((e) => e.to).sort();
    expect(tos).toEqual(["c1", "c2"]);
    for (const e of scene.edges) expect(e.mergedCount).toBe(1);
  });

  it("collapse 후 자기루프가 되는 자손간 엣지는 숨겨진다", () => {
    const doc2: ArchDoc = {
      version: 1,
      nodes: [{ id: "cont", children: [{ id: "c1" }, { id: "c2" }] }],
      edges: [{ from: "c1", to: "c2" }],
    };
    const m2 = resolve(doc2);
    const l2 = layoutOf({
      cont: R(0, 0, 200, 200),
      c1: R(10, 40, 80, 50),
      c2: R(10, 120, 80, 50),
    });
    const scene = compile(m2, l2, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    expect(scene.edges).toHaveLength(0);
  });
});

// ── DoD 3: 뷰 dim/hide 투영 ────────────────────────────────────────
describe("compile — 뷰 투영 정확성 (R18)", () => {
  const doc: ArchDoc = {
    version: 1,
    nodes: [
      { id: "web", tags: ["frontend"], variant: "external" },
      { id: "api", tags: ["backend"] },
      { id: "db", tags: ["backend"] },
    ],
    edges: [
      { from: "web", to: "api" },
      { from: "api", to: "db", kind: "data" },
    ],
    kinds: { data: { color: "#ff0000" } },
    views: [
      { id: "be-dim", match: { tags: ["backend"] }, others: "dim" },
      { id: "be-hide", match: { tags: ["backend"] }, others: "hide" },
      { id: "by-kind", match: { kinds: ["data"] }, others: "dim", highlight: true },
      // #83 — `focus` 가 정본 이름이다. 픽스처가 처음부터 이 표기를 썼는데 읽는 쪽이 `highlight` 만 봤다.
      { id: "focus-canon", match: { kinds: ["data"] }, others: "dim", focus: "highlight" as const },
      { id: "focus-normal", match: { kinds: ["data"] }, others: "dim", focus: "normal" as const },
      // 옛 표기와 새 표기가 반대를 말하면 — 강조 쪽이 이긴다(디프리케이션은 동작을 안 줄인다).
      { id: "focus-both", match: { kinds: ["data"] }, others: "dim", focus: "normal" as const, highlight: true },
      { id: "by-glob", match: { nodes: ["db"] }, others: "dim" },
      { id: "by-variant", match: { variants: ["external"] }, others: "dim" },
    ],
  };
  const model = resolve(doc);
  const layout = layoutOf({
    web: R(0, 0, 100, 60),
    api: R(200, 0, 100, 60),
    db: R(400, 0, 100, 60),
  });

  it("tags 매칭: 비포커스 노드는 dim, 포커스 노드는 정상", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "be-dim" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "web").dimmed).toBe(true);
    expect(nodeById(scene, "api").dimmed).toBe(false);
    expect(nodeById(scene, "db").dimmed).toBe(false);
    // api->db 는 선택 노드 사이 엣지라 포커스, web->api 는 dim
    const eApiDb = scene.edges.find((e) => e.to === "db")!;
    const eWebApi = scene.edges.find((e) => e.from === "web")!;
    expect(eApiDb.dimmed).toBe(false);
    expect(eWebApi.dimmed).toBe(true);
  });

  it("others=hide: 비포커스 노드/엣지 숨김", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "be-hide" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "web").hidden).toBe(true);
    expect(nodeById(scene, "api").hidden).toBe(false);
    // web->api 는 비포커스 → hide. web 은 조상 없음(승격 실패) → 어차피 숨김.
    expect(scene.edges.some((e) => e.from === "web")).toBe(false);
    expect(scene.edges.some((e) => e.to === "db")).toBe(true);
  });

  it("othersOverride(세션)가 뷰 others 를 이긴다 (R22)", () => {
    const scene = compile(
      model,
      layout,
      viewState({ activeViewId: "be-dim", othersOverride: "hide" }),
      { router: straightRouter },
    );
    expect(nodeById(scene, "web").hidden).toBe(true);
    expect(nodeById(scene, "web").dimmed).toBe(false);
  });

  it("kinds 매칭 + highlight: data 엣지 포커스, 엔드포인트 highlighted", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "by-kind" }), {
      router: straightRouter,
    });
    const eData = scene.edges.find((e) => e.kind === "data")!;
    expect(eData.dimmed).toBe(false);
    expect(eData.highlighted).toBe(true);
    // 엔드포인트 api, db 는 coreNodes → highlighted
    expect(nodeById(scene, "api").highlighted).toBe(true);
    expect(nodeById(scene, "db").highlighted).toBe(true);
    expect(nodeById(scene, "web").highlighted).toBe(false);
    expect(nodeById(scene, "web").dimmed).toBe(true);
  });

  /**
   * #83 — 스펙(§5.1)·JSON Schema·픽스처는 `focus` 를 쓰는데 `compile` 은 `highlight` 만 봤다.
   * 그래서 출하 픽스처의 `focus: highlight` 가 **무동작**이었고 진단도 안 떴다(스키마가 둘 다 허용).
   * R19 의 이름 조항을 `focus` 로 번복하고 `highlight` 는 읽기만 유지한다(W305).
   */
  it("focus: highlight 가 highlight: true 와 같은 결과를 낸다 (#83)", () => {
    const canon = compile(model, layout, viewState({ activeViewId: "focus-canon" }), { router: straightRouter });
    const legacy = compile(model, layout, viewState({ activeViewId: "by-kind" }), { router: straightRouter });
    expect(canon.edges.find((e) => e.kind === "data")!.highlighted).toBe(true);
    expect(nodeById(canon, "api").highlighted).toBe(true);
    // 같은 match·같은 others 라면 두 표기의 결과가 구별되지 않아야 한다.
    expect(canon.nodes.map((n) => [n.id, n.highlighted, n.dimmed])).toEqual(
      legacy.nodes.map((n) => [n.id, n.highlighted, n.dimmed]),
    );
  });

  it('focus: "normal" 은 강조하지 않는다 — 기본값이 그것이다', () => {
    const scene = compile(model, layout, viewState({ activeViewId: "focus-normal" }), { router: straightRouter });
    expect(scene.edges.find((e) => e.kind === "data")!.highlighted).toBe(false);
    expect(nodeById(scene, "api").highlighted).toBe(false);
    // dim 은 그대로 — focus 는 강조만 가르고 others 를 건드리지 않는다.
    expect(nodeById(scene, "web").dimmed).toBe(true);
  });

  it("옛 highlight 는 계속 읽힌다 — 둘이 반대를 말하면 강조가 이긴다", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "focus-both" }), { router: straightRouter });
    expect(nodeById(scene, "api").highlighted).toBe(true);
  });

  it("nodes glob 매칭", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "by-glob" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "db").dimmed).toBe(false);
    expect(nodeById(scene, "web").dimmed).toBe(true);
    expect(nodeById(scene, "api").dimmed).toBe(true);
  });

  it("variants 매칭", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "by-variant" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "web").dimmed).toBe(false); // external variant
    expect(nodeById(scene, "api").dimmed).toBe(true);
  });

  it("활성 뷰 없음/all → 프로젝션 없음(전부 정상)", () => {
    for (const activeViewId of [null, "all"] as const) {
      const scene = compile(model, layout, viewState({ activeViewId }), { router: straightRouter });
      for (const n of scene.nodes) {
        expect(n.dimmed).toBe(false);
        expect(n.hidden).toBe(false);
        expect(n.highlighted).toBe(false);
      }
    }
  });
});

// ── 노드 확정 세부 ─────────────────────────────────────────────────
describe("compile — SceneNode 확정", () => {
  it("label 폴백, sublabel/endpoint/icon/header, topological 순서", () => {
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        {
          id: "grp",
          label: "그룹",
          header: { align: "center" },
          children: [{ id: "leaf", sublabel: "sub", endpoint: ":8080", icon: "aws/rds" }],
        },
      ],
    };
    const model = resolve(doc);
    const layout = layoutOf({ grp: R(0, 0, 300, 200), leaf: R(20, 40, 120, 60) });
    const scene = compile(model, layout, viewState(), { router: straightRouter });

    const grp = nodeById(scene, "grp");
    expect(grp.label).toBe("그룹");
    expect(grp.isContainer).toBe(true);
    expect(grp.header).toEqual({ show: true, place: "inside", align: "center" });

    const leaf = nodeById(scene, "leaf");
    expect(leaf.label).toBe("leaf"); // label 생략 → id
    expect(leaf.sublabel).toBe("sub");
    expect(leaf.endpoint).toBe(":8080");
    expect(leaf.icon).toBe("aws/rds");
    expect(leaf.header).toBeUndefined();

    // 부모 선행 순서
    expect(scene.nodes.map((n) => n.id)).toEqual(["grp", "leaf"]);
  });
});

// ── 라우팅/폴백 ────────────────────────────────────────────────────
describe("compile — 라우팅", () => {
  const doc: ArchDoc = {
    version: 1,
    nodes: [{ id: "a" }, { id: "b" }],
    edges: [{ from: "a", to: "b", label: "L" }],
  };
  const model = resolve(doc);
  const layout = layoutOf({ a: R(0, 0, 100, 60), b: R(300, 0, 100, 60) });

  it("straight 폴백 라우터로 points/svgPath/sides 채움", () => {
    const scene = compile(model, layout, viewState(), { router: straightRouter });
    const e = scene.edges[0]!;
    expect(e.points).toEqual([
      { x: 50, y: 30 },
      { x: 350, y: 30 },
    ]);
    expect(e.svgPath).toBe("M 50 30 L 350 30");
    expect(e.sourceSide).toBe("right");
    expect(e.targetSide).toBe("left");
    expect(e.label).toBe("L");
    expect(e.mergedCount).toBe(1);
    expect([...e.sources]).toEqual(["a->b~0"]);
  });

  it("주입된 커스텀 router 를 사용한다", () => {
    const stub: RouteFn = () => ({
      points: [{ x: 1, y: 1 }],
      svgPath: "STUB",
      sourceSide: "top",
      targetSide: "bottom",
    });
    const scene = compile(model, layout, viewState(), { router: stub });
    expect(scene.edges[0]!.svgPath).toBe("STUB");
    expect(scene.edges[0]!.labelAnchor).toBeUndefined();
  });

  /**
   * 회피 장애물 수집 계약([[edges]] `related`) — 라우터가 받는 obstacles 는
   * "가시 rect − 양 끝 자신 − 양 끝의 조상 − 양 끝의 자손" 이다. 조상을 남기면 안에서 밖으로
   * 나가는 통로가 막히고, 자손을 남기면 컨테이너 부착점의 진출로가 막히고, 남의 컨테이너를
   * 빼면 밴드 관통이 되살아난다 — 세 방향 모두 실측에서 나온 제외 근거다.
   */
  describe("회피 장애물 수집 — 양 끝·조상·자손 제외", () => {
    const hierDoc: ArchDoc = {
      version: 1,
      nodes: [
        { id: "outer", children: [{ id: "inner" }] },
        { id: "mid" },
        { id: "tgt", children: [{ id: "tgt-child" }] },
      ],
      edges: [{ from: "inner", to: "tgt" }],
    };
    const hierModel = resolve(hierDoc);
    const hierLayout = layoutOf({
      outer: R(0, 0, 140, 100),
      inner: R(20, 20, 100, 60),
      mid: R(200, 0, 60, 100),
      tgt: R(400, 0, 140, 100),
      "tgt-child": R(420, 20, 100, 60),
    });

    it("무관한 노드만 남는다", () => {
      const seen: Rect[][] = [];
      const spy: RouteFn = (input) => {
        seen.push([...(input.obstacles ?? [])]);
        return straightRouter(input);
      };
      compile(hierModel, hierLayout, viewState(), { router: spy });
      expect(seen).toHaveLength(1);
      // inner(자신)·outer(조상)·tgt(자신)·tgt-child(자손) 제외 → mid 만
      expect(seen[0]).toEqual([R(200, 0, 60, 100)]);
    });

    it("숨은 노드는 장애물이 아니다 — 화면에 없는 것을 피해 돌지 않는다", () => {
      const seen: Rect[][] = [];
      const spy: RouteFn = (input) => {
        seen.push([...(input.obstacles ?? [])]);
        return straightRouter(input);
      };
      compile(hierModel, hierLayout, viewState({ hidden: new Set(["mid"]) }), { router: spy });
      expect(seen[0]).toEqual([]);
    });
  });

  it("bounds 는 가시 노드 rect + 엣지 포인트의 합집합", () => {
    const scene = compile(model, layout, viewState(), { router: straightRouter });
    expect(scene.bounds).toEqual({ x: 0, y: 0, w: 400, h: 60 });
    expect(scene.revision).toBe(0);
  });

  /**
   * 02-boxmodel §8(S8-C) — *"`outside` 는 content 오프셋 0이지만 **export 경계 = border-box ∪
   * outside 레이블 rect**로 계산해야 함"*(백로그 #41).
   *
   * border-box 만 union 하면 박스 **위**에 그려지는 레이블이 경계 밖이라 잘린다. 실측으로는 기본
   * 여백(24)이 가려 주고 `padding: 0` 으로 내보내면 잘렸다 — 여백에 의존한 우연이었다.
   */
  describe("outside 헤더 밴드가 bounds 에 들어간다 (§8 S8-C · #41)", () => {
    const withHeader = (place: "inside" | "outside", extra: Partial<NodeDef> = {}): ArchDoc => ({
      version: 1,
      nodes: [
        {
          id: "box",
          label: "박스",
          header: { place },
          children: [{ id: "kid", position: { x: 0, y: 0 } }],
          ...extra,
        },
      ],
    });
    const sceneOf = (doc: ArchDoc): ReturnType<typeof compile> =>
      compile(
        resolve(doc),
        layoutOf({ box: R(100, 100, 200, 150), kid: R(120, 160, 100, 50) }),
        viewState(),
        { router: straightRouter },
      );

    it("inside 헤더는 경계를 넓히지 않는다 — 밴드가 박스 안이다", () => {
      expect(sceneOf(withHeader("inside")).bounds).toEqual({ x: 100, y: 100, w: 200, h: 150 });
    });

    it("outside 헤더는 박스 **위로** 밴드 하나만큼 넓힌다", () => {
      // 밴드 28 → y 가 100 에서 72 로, 높이가 150 에서 178 로
      expect(sceneOf(withHeader("outside")).bounds).toEqual({ x: 100, y: 72, w: 200, h: 178 });
    });

    it("sublabel 이 있으면 그만큼 더 넓힌다 — 렌더 밴드와 같은 값(#40)", () => {
      // 밴드 44 → y 56, h 194
      expect(sceneOf(withHeader("outside", { sublabel: "보조" })).bounds).toEqual({
        x: 100,
        y: 56,
        w: 200,
        h: 194,
      });
    });

    it("header.show: false 면 넓히지 않는다 — 그릴 것이 없다", () => {
      const doc: ArchDoc = {
        version: 1,
        nodes: [
          {
            id: "box",
            label: "박스",
            header: { place: "outside", show: false },
            children: [{ id: "kid", position: { x: 0, y: 0 } }],
          },
        ],
      };
      expect(sceneOf(doc).bounds).toEqual({ x: 100, y: 100, w: 200, h: 150 });
    });

  });

  it("fromSide/toSide 힌트가 router 에 전달된다 (R26)", () => {
    const sideDoc: ArchDoc = {
      version: 1,
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", fromSide: "bottom", toSide: "top" }],
    };
    const seen: Array<{ s: string; t: string }> = [];
    const spy: RouteFn = (input) => {
      seen.push({ s: input.sourceSideHint, t: input.targetSideHint });
      return straightRouter(input);
    };
    compile(resolve(sideDoc), layout, viewState(), { router: spy });
    expect(seen).toEqual([{ s: "bottom", t: "top" }]);
  });

  it("승격된 엔드포인트에는 변 힌트를 적용하지 않는다(auto 강등)", () => {
    const promoDoc: ArchDoc = {
      version: 1,
      nodes: [{ id: "box", collapsed: true, children: [{ id: "inner" }] }, { id: "b" }],
      edges: [{ from: "inner", to: "b", fromSide: "bottom", toSide: "top" }],
    };
    const seen: Array<{ s: string; t: string }> = [];
    const spy: RouteFn = (input) => {
      seen.push({ s: input.sourceSideHint, t: input.targetSideHint });
      return straightRouter(input);
    };
    const promoLayout = layoutOf({ box: R(0, 0, 200, 160), inner: R(20, 40, 90, 50), b: R(400, 0, 100, 60) });
    compile(resolve(promoDoc), promoLayout, viewState(), { router: spy });
    // inner 는 collapse 로 숨어 box 로 승격 → fromSide 는 auto 강등, toSide 는 원본 유지
    expect(seen).toEqual([{ s: "auto", t: "top" }]);
  });
});
