/**
 * 자동배치로 되돌리기 + 겹침 예보 — 백로그 #81-D.
 *
 * bake(#58 · #81)가 좌표를 심는 만큼 **지우는 길**이 있어야 편도 티켓이 아니다. 이 파일의 오라클은
 * 둘이다: (1) 되돌린 문서가 **처음 바이트와 같아진다**, (2) 굳은 레벨에서 새로 생긴 겹침만 말한다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeId, ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { countSiblingOverlaps, describeNewOverlap } from "./bake.js";
import { planFreeMove } from "./freeMove.js";
import { describeUnbake, planUnbake } from "./unbake.js";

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

describe("planUnbake — 좌표를 지워 자동배치로", () => {
  it("드래그로 굳은 문서를 되돌리면 **원본 바이트와 같아진다**", async () => {
    const s = await loaded();
    const src0 = s.getState().source;
    const cur = S(s).nodes.find((n) => n.id === "app-server")!.rect;
    const move = planFreeMove({
      model: M(s), scene: S(s), writable: W(s), nodeId: "app-server",
      absolute: { x: cur.x + 20, y: cur.y + 20 }, toRelativeIn: rel(s),
    });
    if (!move.ok) throw new Error("이동 실패");
    await s.dispatch(move.ops);
    expect(s.getState().source).not.toBe(src0);

    // 굳은 것 + 끈 것 전부 — 루트 레벨과 cloud 레벨 둘 다 훑는다.
    for (const container of [null, "cloud"]) {
      const plan = planUnbake({ model: M(s), nodeId: container ?? "cloud", scope: container === null ? "self" : "children" });
      if (plan.ok) await s.dispatch(plan.ops);
    }
    const child = planUnbake({ model: M(s), nodeId: "app-server", scope: "self" });
    if (child.ok) await s.dispatch(child.ops);

    expect(s.getState().source).toBe(src0);
  });

  it("`self` 는 그 노드만 지운다", async () => {
    const s = await loaded();
    const plan = planUnbake({ model: M(s), nodeId: "user", scope: "self" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.count).toBe(1);
    expect(plan.ops).toEqual([{ op: "node.set", id: "user", field: "position", value: undefined }]);
  });

  it("`children` 은 **직계 자식만** — 손자는 건드리지 않는다", async () => {
    const s = await loaded();
    // `svcs` 의 자식들에 좌표를 심어 둔다.
    await s.dispatch([
      { op: "node.set", id: "shop", field: "position", value: { x: 1, y: 1 } },
      { op: "node.set", id: "blog", field: "position", value: { x: 2, y: 2 } },
      { op: "node.set", id: "nginx", field: "position", value: { x: 3, y: 3 } },
    ]);
    const plan = planUnbake({ model: M(s), nodeId: "svcs", scope: "children" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const ids = plan.ops.map((o) => (o as { id: string }).id);
    expect(ids).toEqual(expect.arrayContaining(["shop", "blog"]));
    expect(ids).not.toContain("nginx"); // `app-server` 의 자식 — `svcs` 의 형제다
  });

  it("`children` 은 **자기 좌표는 안 지운다** — 컨테이너 자신은 별도 버튼이다", async () => {
    const s = await loaded();
    await s.dispatch([
      { op: "node.set", id: "svcs", field: "position", value: { x: 9, y: 9 } },
      { op: "node.set", id: "blog", field: "position", value: { x: 2, y: 2 } },
    ]);
    const plan = planUnbake({ model: M(s), nodeId: "svcs", scope: "children" });
    if (!plan.ok) return;
    expect(plan.ops.map((o) => (o as { id: string }).id)).not.toContain("svcs");
  });

  it("이미 자동배치면 거부한다 — '먹지 않는 버튼' 을 만들지 않는다", async () => {
    const s = await loaded();
    const plan = planUnbake({ model: M(s), nodeId: "app-server", scope: "self" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toBe("none");
  });

  it("없는 노드·문서 없음을 거부한다", () => {
    expect(planUnbake({ model: null, nodeId: "x", scope: "self" }).ok).toBe(false);
  });

  it("배너는 지운 개수를 말한다", async () => {
    const s = await loaded();
    const plan = planUnbake({ model: M(s), nodeId: "user", scope: "self" });
    if (!plan.ok) return;
    expect(describeUnbake(plan)).toContain("1 position");
    expect(describeUnbake(plan)).toContain("auto layout");
  });
});

describe("겹침 예보 — bake 가 잃은 자동 회피", () => {
  const OVERLAP = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: a, position: {x: 0, y: 0}}",
    "      - {id: b, position: {x: 0, y: 0}}",
    "      - {id: c, position: {x: 400, y: 400}}",
    "",
  ].join("\n");

  it("같은 자리에 겹친 형제를 센다", async () => {
    const s = await loaded(OVERLAP);
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(1);
  });

  it("겹치지 않으면 0 이다", async () => {
    const s = await loaded(OVERLAP.replace("{id: b, position: {x: 0, y: 0}}", "{id: b, position: {x: 400, y: 0}}"));
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(0);
  });

  it("문서·씬이 없으면 0 이다", () => {
    expect(countSiblingOverlaps(null, null, null)).toBe(0);
  });

  it("**딱 맞닿은 것은 겹침이 아니다** — 정렬 결과가 늘 경고를 띄우면 안 된다", async () => {
    // `a` 는 (0,0) 160×84. `b` 를 x=160 에 두면 변이 정확히 맞닿는다.
    const s = await loaded(OVERLAP.replace("{id: b, position: {x: 0, y: 0}}", "{id: b, position: {x: 160, y: 0}}"));
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(0);
  });

  it("접힌 컨테이너는 세지 않는다 — rect 가 축소 카드라 거짓 경보가 난다", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a, position: {x: 0, y: 0}}",
      "      - id: grp",
      "        collapsed: true",
      "        position: {x: 0, y: 0}",
      "        children: [{id: g1}]",
      "",
    ].join("\n");
    const s = await loaded(src);
    // 같은 자리인데도 접혀 있으므로 세지 않는다.
    expect(S(s).nodes.find((n) => n.id === "grp")?.collapsed).toBe(true);
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(0);
  });

  it("**늘었을 때만** 말한다 — 원래 겹쳐 있던 것은 이 제스처 탓이 아니다", () => {
    expect(describeNewOverlap(0, 0)).toBeNull();
    expect(describeNewOverlap(2, 2)).toBeNull();
    expect(describeNewOverlap(3, 1)).toBeNull();
    expect(describeNewOverlap(0, 2)).toContain("2 more pairs");
  });

  it("드래그로 형제를 덮으면 예보가 뜬다 — 진단은 0건인 상황이다", async () => {
    const s = await loaded(OVERLAP.replace("{id: b, position: {x: 0, y: 0}}", "{id: b, position: {x: 400, y: 0}}"));
    const before = countSiblingOverlaps(M(s), S(s), "box");
    expect(before).toBe(0);
    const a = S(s).nodes.find((n) => n.id === "a")!.rect;
    const plan = planFreeMove({
      model: M(s), scene: S(s), writable: W(s), nodeId: "b",
      absolute: { x: a.x, y: a.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) throw new Error("이동 실패");
    await s.dispatch(plan.ops);
    const after = countSiblingOverlaps(M(s), S(s), "box");
    expect(after).toBeGreaterThan(before);
    expect(describeNewOverlap(before, after)).toContain("pair of nodes overlaps");
    // 그리고 진단은 조용하다 — 그래서 배너가 필요하다.
    expect(s.getState().diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
  });
});
