/**
 * 위치 제스처가 문서를 통째로 재배치하던 것 — 백로그 #81 (03-ux §3.4 · §4.4).
 *
 * 사용자 보고에서 시작했다: *"컴포넌트 하나를 움직이면 나머지가 너무 크게 따라 재배치된다."*
 * 실측(20px 드래그): `app-server` → 형제 11개 흔들림, `llm-path` 서브트리 **902px** 이동.
 *
 * 이 파일의 오라클은 **"끈 것 말고는 안 움직인다"** 하나다. 그것을 실제 스토어에 dispatch 해서
 * 씬 좌표로 확인한다 — 플래너가 op 를 그럴듯하게 만들어도 ELK 를 다시 돌리면 드러나는 종류의
 * 결함이라(#58 이 같은 이유로 같은 방식으로 검증했다) 단위 수준 단정으로는 부족하다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeId, ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeBake, planBake } from "./bake.js";
import { planCreationBake, planFreeMove, planResizeCommit } from "./freeMove.js";
import { planReparent } from "./reparent.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  await store.setActiveView(null);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<NodeId> => s.getState().writableNodes;
const rel = (s: EditorStore) => (pid: NodeId | null, abs: { x: number; y: number }) => s.toRelativePositionIn(pid, abs);
const rects = (s: EditorStore) => new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));

/** 끈 노드를 뺀 **나머지 전부**의 이동량 최대치. 이 파일의 오라클. */
function maxDriftExcept(before: ReturnType<typeof rects>, after: ReturnType<typeof rects>, moved: readonly NodeId[]) {
  let worst = { id: "", d: 0 };
  for (const [id, b] of before) {
    if (moved.includes(id)) continue;
    const a = after.get(id);
    if (a === undefined) continue;
    const d = Math.round(Math.hypot(a.x - b.x, a.y - b.y));
    if (d > worst.d) worst = { id, d };
  }
  return worst;
}

describe("planFreeMove — 끈 것 말고는 안 움직인다", () => {
  it("자동배치 노드를 20px 끌어도 형제가 흔들리지 않는다 — 이 항목의 이유", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("app-server")!;
    const plan = planFreeMove({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "app-server",
      absolute: { x: cur.x + 20, y: cur.y + 20 },
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(await s.dispatch(plan.ops)).toBe(true);

    // 끈 노드와 **그 자손**은 함께 움직인다(서브트리는 부모를 따라간다).
    const subtree = ["app-server", "nginx", "svcs", "shop", "blog", "wiki", "chat", "sso"];
    const worst = maxDriftExcept(before, rects(s), subtree);
    expect(worst, `${worst.id} 가 ${worst.d}px 밀렸다`).toEqual({ id: "", d: 0 });

    // 그리고 끈 노드는 실제로 20px 갔다.
    const after = rects(s).get("app-server")!;
    expect([after.x - cur.x, after.y - cur.y]).toEqual([20, 20]);
  });

  it("bake 없이 같은 op 만 보내면 902px 흔들린다 — 대조군", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("app-server")!;
    await s.dispatch({
      op: "node.set",
      id: "app-server",
      field: "position",
      value: s.toRelativePosition("app-server", { x: cur.x + 20, y: cur.y + 20 }),
    });
    const subtree = ["app-server", "nginx", "svcs", "shop", "blog", "wiki", "chat", "sso"];
    const worst = maxDriftExcept(before, rects(s), subtree);
    expect(worst.d).toBeGreaterThan(500);
  });

  it("굳힌 좌표는 **지금 자리 그대로**다 — bake 자체는 아무것도 안 움직인다", async () => {
    const s = await loaded();
    const before = rects(s);
    const bake = planBake({
      model: M(s),
      scene: S(s),
      writable: W(s),
      levels: ["app-server"],
      exclude: new Set<NodeId>(),
      toRelativeIn: rel(s),
    });
    expect(bake.bakedCount).toBeGreaterThan(0);
    expect(await s.dispatch(bake.ops)).toBe(true);
    const worst = maxDriftExcept(before, rects(s), []);
    expect(worst).toEqual({ id: "", d: 0 });
  });

  it("제자리 드래그는 op 를 내지 않는다 — 0px 제스처에 히스토리를 더럽히지 않는다", async () => {
    const s = await loaded();
    // 먼저 좌표를 갖게 만든 뒤, 같은 자리로 다시 커밋한다.
    const cur = rects(s).get("app-server")!;
    const first = planFreeMove({ model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", absolute: { x: cur.x + 20, y: cur.y }, toRelativeIn: rel(s) });
    if (!first.ok) throw new Error("첫 이동 실패");
    await s.dispatch(first.ops);
    const at = rects(s).get("app-server")!;
    const again = planFreeMove({ model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", absolute: { x: at.x, y: at.y }, toRelativeIn: rel(s) });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe("noop");
  });

  it("bake 와 이동이 한 배열이라 undo 한 번에 전부 원복된다 (R35)", async () => {
    const s = await loaded();
    const src0 = s.getState().source;
    const cur = rects(s).get("app-server")!;
    const plan = planFreeMove({ model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", absolute: { x: cur.x + 20, y: cur.y + 20 }, toRelativeIn: rel(s) });
    if (!plan.ok) throw new Error("계획 실패");
    expect(plan.ops.length).toBeGreaterThan(1); // bake + 이동
    await s.dispatch(plan.ops);
    await s.undo();
    expect(s.getState().source).toBe(src0);
  });

  it("끈 노드에 좌표 op 는 **하나만** 간다 — bake 가 자신을 또 쓰면 안 된다", async () => {
    const s = await loaded();
    const cur = rects(s).get("app-server")!;
    const plan = planFreeMove({
      model: M(s), scene: S(s), writable: W(s), nodeId: "app-server",
      absolute: { x: cur.x + 20, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const mine = plan.ops.filter((o) => o.op === "node.set" && o.field === "position" && (o as { id: string }).id === "app-server");
    expect(mine).toHaveLength(1);
  });

  it("굳힐 것도 못 굳힌 것도 없으면 배너를 띄우지 않는다", () => {
    expect(describeBake({ ops: [], bakedCount: 0, skipped: [] })).toBeNull();
    expect(describeBake({ ops: [], bakedCount: 2, skipped: [] })).toContain("2 positions");
    expect(describeBake({ ops: [], bakedCount: 0, skipped: ["tpl"] })).toContain("could not be fixed");
  });
});

describe("planResizeCommit — 제외 규칙은 '끌던 노드' 가 아니라 'position 을 쓰는 노드'", () => {
  it("원점이 안 움직이면 **자신도 굳힌다** — 안 그러면 자기가 점프한다", async () => {
    const s = await loaded();
    const plan = planResizeCommit({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "app-server",
      sizeOp: { op: "node.set", id: "app-server", field: "size", value: { w: 1100, h: 400 } },
      origin: null,
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const bakedIds = plan.bake.ops.map((o) => (o as { id: string }).id);
    expect(bakedIds).toContain("app-server");
  });

  it("원점을 쓰면 자신은 제외된다 — 같은 노드에 op 두 개가 가면 안 된다", async () => {
    const s = await loaded();
    const cur = rects(s).get("app-server")!;
    const plan = planResizeCommit({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "app-server",
      sizeOp: null,
      origin: { x: cur.x - 10, y: cur.y },
      toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const positionOps = plan.ops.filter((o) => o.op === "node.set" && o.field === "position");
    const ids = positionOps.map((o) => (o as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length); // 중복 없음
    expect(ids.filter((id) => id === "app-server")).toHaveLength(1);
  });

  it("바뀐 것이 없으면 거부한다", async () => {
    const s = await loaded();
    const plan = planResizeCommit({
      model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", sizeOp: null, origin: null, toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(false);
  });
});

describe("planReparent — 두 사슬을 함께 굳힌다", () => {
  it("나간 부모와 들어간 부모를 둘 다 굳히고, 겹치는 조상은 한 번만 쓴다", async () => {
    const s = await loaded();
    const cur = rects(s).get("nginx")!;
    const plan = planReparent({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "nginx",
      parentId: "cloud", // app-server → cloud (조상 사슬이 겹친다)
      anchor: { x: cur.x, y: cur.y },
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const ids = plan.ops.filter((o) => o.op === "node.set" && o.field === "position").map((o) => (o as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length); // dedupe 확인
    expect(plan.bake.bakedCount).toBeGreaterThan(0);
    // 옮기는 노드 자신은 bake 가 아니라 본 op 가 좌표를 쓴다.
    expect(plan.bake.ops.map((o) => (o as { id: string }).id)).not.toContain("nginx");
  });

  it("이동 서브트리는 굳히지 않는다 — 새 부모 프레임에서 재해석된다", async () => {
    const s = await loaded();
    const cur = rects(s).get("svcs")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "svcs", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const baked = plan.bake.ops.map((o) => (o as { id: string }).id);
    for (const child of ["shop", "blog", "wiki", "chat"]) expect(baked).not.toContain(child);
  });

  /**
   * 이 셋이 재부모화의 오라클이다. `sso`(좌표 없음)을 `app-server` → `cloud` 로 옮긴다 —
   * **나간 부모 레벨**(`app-server` 의 형제 `svcs`)과 **들어간 부모 레벨**(`cloud` 의 형제
   * `crm-server`·`llm-path`·`rds`)이 둘 다 흔들릴 수 있는 배치다.
   */
  it("옮긴 노드 말고는 안 움직인다 — 실제 dispatch 로 확인", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("sso")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "sso", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(await s.dispatch(plan.ops)).toBe(true);
    const worst = maxDriftExcept(before, rects(s), ["sso"]);
    expect(worst, `${worst.id} 가 ${worst.d}px 밀렸다`).toEqual({ id: "", d: 0 });
  });

  it("**나간 부모 레벨**의 형제도 굳힌다 — 새 부모 사슬만 굳히면 그쪽이 흐른다", async () => {
    const s = await loaded();
    const cur = rects(s).get("sso")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "sso", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const baked = plan.bake.ops.map((o) => (o as { id: string }).id);
    expect(baked, "나간 부모(app-server) 레벨의 형제").toContain("svcs");
    expect(baked, "들어간 부모(cloud) 레벨의 형제").toContain("crm-server");
  });

  /**
   * 위 테스트들은 새 부모가 옛 부모의 **조상**이라 한쪽 사슬만 걸어도 우연히 덮인다. 사슬이 진짜로
   * 갈라지는 배치가 이것이다 — `sso`(`app-server` 안)을 **형제 컨테이너** `crm-server` 로 옮기면
   * `crm-server` 의 자식 `crm` 은 **새 사슬에만** 있다.
   */
  it("사슬이 갈라지면 양쪽을 다 걸어야 한다 — 한쪽만 걸면 `crm` 이 빠진다", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("sso")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "sso", parentId: "crm-server",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
    if (!plan.ok) return;
    const baked = plan.bake.ops.map((o) => (o as { id: string }).id);
    expect(baked, "새 부모 사슬에만 있는 형제").toContain("crm");
    expect(baked, "옛 부모 사슬에만 있는 형제").toContain("svcs");
  });

  it("옮기는 노드 자신은 bake 하지 않는다 — 본 op 가 좌표를 쓴다", async () => {
    const s = await loaded();
    const cur = rects(s).get("sso")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "sso", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const mine = plan.ops.filter((o) => o.op === "node.set" && o.field === "position" && (o as { id: string }).id === "sso");
    expect(mine).toHaveLength(1);
    expect(plan.bake.ops.map((o) => (o as { id: string }).id)).not.toContain("sso");
  });

  it("`scene`·`writable` 을 안 주면 bake 없이 예전처럼 동작한다", async () => {
    const s = await loaded();
    const plan = planReparent({
      model: M(s), nodeId: "nginx", parentId: "cloud", anchor: { x: 0, y: 0 }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    expect(plan.bake.bakedCount).toBe(0);
  });
});

describe("planCreationBake — 생성도 형제를 굳힌다", () => {
  it("free 부모에 만들면 그 레벨을 굳힌다", async () => {
    const s = await loaded();
    const bake = planCreationBake({ model: M(s), scene: S(s), writable: W(s), parentId: "cloud", toRelativeIn: rel(s) });
    expect(bake.bakedCount).toBeGreaterThan(0);
  });

  it("auto 부모에 만들어도 **조상 free 레벨**은 굳힌다 — auto 크기가 위로 번진다", async () => {
    const s = await loaded();
    const bake = planCreationBake({ model: M(s), scene: S(s), writable: W(s), parentId: "svcs", toRelativeIn: rel(s) });
    const ids = bake.ops.map((o) => (o as { id: string }).id);
    // `svcs` 자신(auto 레벨의 자식)은 안 굳고, 그 위 free 레벨은 굳는다.
    expect(ids).not.toContain("blog");
    expect(bake.bakedCount).toBeGreaterThan(0);
  });

  it("문서가 없으면 빈 계획이다", () => {
    const bake = planCreationBake({ model: null, scene: null, writable: new Set(), parentId: null, toRelativeIn: (_p, a) => a });
    expect(bake).toEqual({ ops: [], bakedCount: 0, skipped: [] });
  });
});
