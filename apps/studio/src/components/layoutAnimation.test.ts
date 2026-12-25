/**
 * 배치 변환 애니메이션 — 03-ux §4.3:644 (백로그 #73).
 *
 * 이 항목의 사실 대부분은 **실측이 백로그를 뒤집은 것**이라 여기서 못 박는다:
 * - 움직이는 것은 "자식" 이 아니라 **후손 전부**다(실측 14/18). 백로그는 "자식 990~1382px" 이라 적었다.
 * - 컨테이너는 **자리가 아니라 크기**로 변한다(1036x776 → 1640x400, 위치 불변).
 * - 컨테이너 밖은 **하나도 안 움직인다** — 백로그의 "문서 전체가 흐른다(bounds y 470 → −28)" 는
 *   재현되지 않았다.
 *
 * 연출 자체(200ms 가 실제로 부드러운가)는 DOM 이 필요해 이 층에서 볼 수 없다. 대신 **무엇을 어디서
 * 어디로 옮기라고 지시했는가**를 전부 고정한다 — 그것이 이 파일이 소유한 정책이다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeDef, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { contentOffset, resolveOptions, toLayoutOptions } from "@archflow/layout";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import {
  MOVE_EASING,
  MOVE_MS,
  armLayoutAnimation,
  capturePlacements,
  planLayoutAnimation,
  takeArmedPlacements,
  type Placement,
} from "./layoutAnimation.js";
import { planLayoutMode, type LayoutTarget } from "./layoutMode.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<string> => s.getState().writableNodes;

/** 변환을 실제로 적용하고 (직전 자리, 새 씬)을 준다 — 진입점이 하는 그대로다. */
async function convert(s: EditorStore, ids: string[], target: LayoutTarget) {
  const offsetOf = (def: Readonly<NodeDef>): Vec2 =>
    contentOffset(def, resolveOptions(toLayoutOptions(s.getState().doc?.defaults?.layout)));
  const p = planLayoutMode({
    model: M(s),
    scene: S(s),
    writable: W(s),
    targets: ids.map((id): SelectionTarget => ({ kind: "node", id })),
    target,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
    contentOffsetOf: offsetOf,
  });
  expect(p.ok, `계획 실패: ${p.ok ? "" : p.message}`).toBe(true);
  const before = capturePlacements(S(s));
  if (!p.ok) throw new Error("unreachable");
  expect(await s.dispatch(p.ops)).toBe(true);
  return { before, after: S(s) };
}

const at = (x: number, y: number, w = 10, h = 10): Placement => ({ x, y, w, h });

/** 최소 씬 — 규칙 하나만 보는 데 쓴다. */
function scene(nodes: { id: string; r: Placement; hidden?: boolean }[], edges: { id: string; from: string; to: string; hidden?: boolean }[] = []): Scene {
  return {
    nodes: nodes.map((n) => ({ id: n.id, rect: { ...n.r }, hidden: n.hidden === true }) as unknown as Scene["nodes"][number]),
    edges: edges.map((e) => ({ id: e.id, from: e.from, to: e.to, hidden: e.hidden === true }) as unknown as Scene["edges"][number]),
    bounds: { x: 0, y: 0, w: 0, h: 0 },
    revision: 1,
  };
}

describe("capturePlacements", () => {
  it("씬이 없으면 빈 지도다 — 문서를 열기 전에도 무장 경로가 터지지 않아야 한다", () => {
    expect(capturePlacements(null).size).toBe(0);
  });

  it("숨은 노드는 뺀다 — 렌더되지 않으니 날아올 자리가 없다", () => {
    const got = capturePlacements(scene([{ id: "a", r: at(0, 0) }, { id: "h", r: at(5, 5), hidden: true }]));
    expect([...got.keys()]).toEqual(["a"]);
  });

  it("rect 를 복사한다 — 씬이 교체돼도 옛 자리가 살아 있어야 한다", () => {
    const s = scene([{ id: "a", r: at(1, 2, 3, 4) }]);
    const got = capturePlacements(s)!.get("a")!;
    expect(got).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(got).not.toBe(s.nodes[0]!.rect);
  });
});

describe("planLayoutAnimation — 실제 변환(platform, cloud free→row)", () => {
  it("후손 전부가 움직인다 — 백로그의 '자식' 이 아니다", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const plan = planLayoutAnimation({ before, after });

    const moved = plan.moves.filter((m) => m.moved).map((m) => m.id);
    expect(moved).toEqual([
      "app-server",
      "nginx",
      "svcs",
      "shop",
      "blog",
      "wiki",
      "chat",
      "sso",
      "crm-server",
      "crm",
      "llm-path",
      "apigw",
      "lambda",
      "bedrock",
    ]);
    // 손자·증손자가 다 들어 있다: `svcs` 의 자식 4개, `llm-path` 의 자식 3개.
    expect(moved).toContain("blog");
    expect(moved).toContain("bedrock");
  });

  it("컨테이너 밖은 하나도 안 움직인다 — '문서 전체가 흐른다' 는 재현되지 않았다", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const ids = new Set(planLayoutAnimation({ before, after }).moves.map((m) => m.id));
    for (const outside of ["user", "vpn"]) expect(ids.has(outside)).toBe(false);
    expect(before.get("user")).toEqual(after.nodes.find((n) => n.id === "user")!.rect);
  });

  it("변환 대상 컨테이너는 자리가 아니라 **크기**로 변한다", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const box = planLayoutAnimation({ before, after }).moves.find((m) => m.id === "cloud")!;
    expect(box.moved).toBe(false);
    expect(box.resized).toBe(true);
    // 실측(2026-12-20, 컨테이너 간 엣지 반영 후): free 에서 이미 가로로 흐르므로 row 로 바꾸면
    // 더 넓고 낮아진다.
    expect([box.from.w, box.from.h]).toEqual([1850, 580]);
    expect([box.to.w, box.to.h]).toEqual([2114, 452]);
  });

  it("이동량은 서브트리별로 뭉친다 — 한 서브트리는 한 거리만큼 통째로 움직인다", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const model = s.getState().model!;
    // 각 노드가 속한 `cloud` 직속 자식 — 그 서브트리가 한 무리다.
    const topOf = (id: string): string => {
      let cur = id;
      while (model.nodes.get(cur)!.parentId !== "cloud") cur = model.nodes.get(cur)!.parentId!;
      return cur;
    };
    const byTop = new Map<string, Set<number>>();
    for (const m of planLayoutAnimation({ before, after }).moves.filter((m) => m.moved)) {
      const d = Math.round(Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y));
      const k = topOf(m.id);
      byTop.set(k, (byTop.get(k) ?? new Set()).add(d));
    }
    // 무리 수와 거리 값은 배치 기본값·엔진에 따라 바뀐다(2026-09-17 은 두 무리 442/1080,
    // 2026-12-20 엣지 반영 후 세 무리). 요점은 **서브트리마다 거리가 하나**라는 성질이다.
    expect(byTop.size).toBeGreaterThanOrEqual(2);
    for (const [top, ds] of byTop) expect([...ds], top).toHaveLength(1);
  });

  it("자리가 안 바뀐 노드는 계획에 없다 — 애니메이션할 것이 없다", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    // `rds` 는 row 의 첫 칸에 그대로 남는다(실측).
    expect(planLayoutAnimation({ before, after }).moves.find((m) => m.id === "rds")).toBeUndefined();
  });

  it("움직인 엔드포인트를 가진 엣지만 페이드한다", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const plan = planLayoutAnimation({ before, after });
    const movedIds = new Set(plan.moves.filter((m) => m.moved).map((m) => m.id));
    expect(plan.fadeEdgeIds.length).toBeGreaterThan(0);
    for (const id of plan.fadeEdgeIds) {
      const e = after.edges.find((x) => x.id === id)!;
      expect(movedIds.has(e.from) || movedIds.has(e.to)).toBe(true);
    }
    // 양 끝이 다 제자리인 엣지는 어긋나지 않는다 — `user->vpn` 이 그 경우다.
    expect(plan.fadeEdgeIds).not.toContain("user->vpn~0");
  });
});

describe("planLayoutAnimation — 규칙", () => {
  const before = new Map<string, Placement>([["a", at(0, 0)]]);

  it("씬이 없으면 빈 계획이다", () => {
    expect(planLayoutAnimation({ before, after: null })).toEqual({ moves: [], fadeEdgeIds: [] });
  });

  it("prefers-reduced-motion 이면 아무것도 연출하지 않는다", () => {
    const after = scene([{ id: "a", r: at(500, 0) }]);
    expect(planLayoutAnimation({ before, after, reducedMotion: true })).toEqual({ moves: [], fadeEdgeIds: [] });
    expect(planLayoutAnimation({ before, after }).moves).toHaveLength(1); // 대조군
  });

  it("직전에 없던 노드는 뺀다 — 변환이 만든 컨테이너는 날아올 자리가 없다", () => {
    const after = scene([{ id: "a", r: at(0, 0) }, { id: "새것", r: at(9, 9) }]);
    expect(planLayoutAnimation({ before, after }).moves).toHaveLength(0);
  });

  it("새 씬에서 숨은 노드는 뺀다 — 보이지 않는 것을 움직여도 의미가 없다", () => {
    const after = scene([{ id: "a", r: at(500, 0), hidden: true }]);
    expect(planLayoutAnimation({ before, after }).moves).toHaveLength(0);
  });

  it("눈에 안 보이는 이동(0.4px)은 무시하고 0.5px 부터 연출한다", () => {
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0.4, 0) }]) }).moves).toHaveLength(0);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0.5, 0) }]) }).moves).toHaveLength(1);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0.5) }]) }).moves).toHaveLength(1);
  });

  it("크기만 바뀐 것도 연출 대상이다 — 그리고 moved 는 거짓이다", () => {
    const plan = planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 99, 10) }]) });
    expect(plan.moves).toMatchObject([{ id: "a", moved: false, resized: true }]);
  });

  it("크기 판정도 0.5px 문턱을 쓴다 — 폭·높이 각각", () => {
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 10.4, 10) }]) }).moves).toHaveLength(0);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 10.5, 10) }]) }).moves).toHaveLength(1);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 10, 10.5) }]) }).moves).toHaveLength(1);
  });

  it("크기만 바뀐 노드는 엣지를 페이드시키지 않는다 — 선이 어긋나지 않는다", () => {
    const after = scene([{ id: "a", r: at(0, 0, 99, 10) }, { id: "b", r: at(50, 0) }], [{ id: "e", from: "a", to: "b" }]);
    const plan = planLayoutAnimation({ before: new Map([["a", at(0, 0)], ["b", at(50, 0)]]), after });
    expect(plan.moves).toHaveLength(1);
    expect(plan.fadeEdgeIds).toEqual([]);
  });

  it("숨은 엣지는 페이드 목록에 없다", () => {
    const after = scene(
      [{ id: "a", r: at(500, 0) }, { id: "b", r: at(50, 0) }],
      [{ id: "보임", from: "a", to: "b" }, { id: "숨김", from: "a", to: "b", hidden: true }],
    );
    const plan = planLayoutAnimation({ before: new Map([["a", at(0, 0)], ["b", at(50, 0)]]), after });
    expect(plan.fadeEdgeIds).toEqual(["보임"]);
  });

  it("움직인 것이 없으면 엣지도 건드리지 않는다", () => {
    const after = scene([{ id: "a", r: at(0, 0) }], [{ id: "e", from: "a", to: "a" }]);
    expect(planLayoutAnimation({ before, after })).toEqual({ moves: [], fadeEdgeIds: [] });
  });

  it("§4.3 이 규정한 값을 쓴다 — 200ms ease", () => {
    expect(MOVE_MS).toBe(200);
    expect(MOVE_EASING).toBe("ease");
  });
});

describe("무장 슬롯", () => {
  it("소비는 한 번뿐이다 — 다음 스냅샷이 또 연출하면 안 된다", () => {
    const p = new Map<string, Placement>([["a", at(0, 0)]]);
    armLayoutAnimation(p);
    expect(takeArmedPlacements()).toBe(p);
    expect(takeArmedPlacements()).toBeNull();
  });

  it("무장이 없으면 null 이다 — 평소 스냅샷은 여기서 끝난다", () => {
    expect(takeArmedPlacements()).toBeNull();
  });

  it("연달아 무장하면 나중 것이 이긴다", () => {
    const first = new Map<string, Placement>([["a", at(0, 0)]]);
    const second = new Map<string, Placement>([["b", at(1, 1)]]);
    armLayoutAnimation(first);
    armLayoutAnimation(second);
    expect(takeArmedPlacements()).toBe(second);
  });
});
