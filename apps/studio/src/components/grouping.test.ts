/**
 * 그룹 묶기·해제 — 백로그 #59.
 *
 * **바이트가 이 기능의 진짜 오라클이다.** 합성 우회는 `node.move` 로 서브트리를 옮기는데, io 가
 * 재직렬화 폴백으로 떨어지면 dispatch 는 성공하고 진단도 0건인 채로 **주석과 표기가 사라진다**.
 * 그 실패는 트리 비교로는 안 보인다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type NodeDef, type ResolvedModel, type Scene, type Vec2 } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { contentOffset, resolveOptions, toLayoutOptions } from "@archflow/layout";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { groupScope, planGroup, planUngroup } from "./grouping.js";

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
const sel = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }));
const reErrors = (s: EditorStore) =>
  validate(parseDocument(s.getState().source).data).diagnostics.filter((d) => d.severity === "error");

/** 스토어가 쓰는 것과 **같은** 레이아웃 옵션으로 오프셋을 계산한다(리터럴 16 금지 — #35). */
const offsetOf = (s: EditorStore) => {
  const opts = resolveOptions(toLayoutOptions(s.getState().doc?.defaults?.layout));
  return (def: Readonly<NodeDef>): Vec2 => contentOffset(def, opts);
};

const group = (s: EditorStore, ids: string[], label?: string) =>
  planGroup({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    ...(label === undefined ? {} : { label }),
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
    contentOffsetOf: offsetOf(s),
  });

const ungroup = (s: EditorStore, id: string) =>
  planUngroup({
    model: M(s),
    scene: S(s),
    doc: s.getState().doc,
    containerId: id,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
  });

/** 절대 rect 스냅샷 — 이탈 판정용. */
const rects = (s: EditorStore) => new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));

/**
 * 형제가 **전부 좌표를 갖고 있는** 문서 — `bakeTargets` 가 빈 배열이다.
 *
 * 왕복 바이트를 논하려면 이것이 필요하다: bake 는 좌표 없는 형제를 문서에 굳히는 **의도된 영구
 * 변경**이라(정렬과 같다) 해제해도 되돌아가지 않는다. 그 잡음을 뺀 구조 왕복만 본다.
 */
const NO_BAKE = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    position: {x: 0, y: 0}",
  "    size: {w: 600, h: 400}",
  "    children:",
  "      - {id: a, position: {x: 0, y: 0}}",
  "      - {id: b, position: {x: 300, y: 0}}",
  "      - {id: c, position: {x: 0, y: 200}}",
  "",
].join("\n");

describe("groupScope — 다섯 가드 중 넷", () => {
  it("두 개 미만은 거부", async () => {
    const s = await loaded();
    expect(groupScope({ model: M(s), scene: S(s), targets: sel("rds") }).ok).toBe(false);
  });

  it("부모가 다르면 거부 — **합성 경로는 그냥 통과시킨다**", async () => {
    const s = await loaded();
    const r = groupScope({ model: M(s), scene: S(s), targets: sel("rds", "nginx") });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("mixed-parent");
  });

  it("row/column 부모 안에서는 거부 — 자식 절대좌표를 지킬 수 없다", async () => {
    const s = await loaded();
    const r = groupScope({ model: M(s), scene: S(s), targets: sel("blog", "wiki") });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("managed");
  });

  it("free 형제는 통과", async () => {
    const s = await loaded();
    const r = groupScope({ model: M(s), scene: S(s), targets: sel("rds", "crm-server") });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.parentId).toBe("cloud");
  });
});

describe("planGroup — 바이트 보존이 계약이다", () => {
  it("주석·flow 표기가 **원문 그대로** 남는다", async () => {
    const s = await loaded();
    const p = group(s, ["svcs", "sso"]);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
    const src = s.getState().source;
    // 옮겨진 서브트리 안의 주석이 **컬럼 정렬까지** 살아 있어야 한다.
    expect(src).toContain("# ← row 밴드: 순서만 관리, 좌표 없음");
    expect(reErrors(s)).toEqual([]);
  });

  it("(대조군) 빈 컨테이너로 옮기는 합성은 재직렬화로 떨어진다 — io 의 합성 폴백이 플레이스홀더를 두는 이유", async () => {
    const s = await loaded();
    const before = s.getState().source;
    // 플래너를 거치지 않고 `children: []` 로 손수 만든다 — 이것이 우리가 피하는 경로다.
    await s.dispatch([
      { op: "node.add", parentId: "cloud", index: 0, node: { id: "bad", children: [] } as NodeDef },
      { op: "node.move", id: "rds", parentId: "bad" },
    ]);
    const after = s.getState().source;
    expect(after).not.toBe(before);
    // rds 의 원문 flow 한 줄이 살아남지 못한다.
    const hadInline = /- \{id: rds,[^\n]*variant: aws\}/.test(before);
    expect(hadInline).toBe(true);
    expect(/- \{id: rds,[^\n]*variant: aws\}/.test(after), "플레이스홀더 없이는 표기가 깨진다").toBe(false);
  });

  it("자식 절대좌표가 유지된다 — 이탈 0px", async () => {
    const s = await loaded();
    const before = rects(s);
    const p = group(s, ["rds", "crm-server"]);
    if (!p.ok) throw new Error("plan failed");
    expect(await s.dispatch(p.ops)).toBe(true);
    const after = rects(s);
    for (const [id, b] of before) {
      const a = after.get(id);
      if (a === undefined) continue;
      expect({ id, x: a.x, y: a.y }, id).toEqual({ id, x: b.x, y: b.y });
    }
  });

  it("undo 가 **바이트로** 돌아온다", async () => {
    const s = await loaded();
    const src = s.getState().source;
    const p = group(s, ["rds", "crm-server"]);
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    expect(s.getState().source).not.toBe(src);
    await s.undo();
    expect(s.getState().source).toBe(src);
    expect(s.getState().dirty).toBe(false);
  });

  it("op 열의 모양 — 구조 op 는 `node.wrap` 하나이고 ids 는 문서 순서다 (#67)", async () => {
    const s = await loaded();
    // 일부러 **역순**으로 준다 — 플래너가 문서 순서로 정렬해야 한다.
    const p = group(s, ["llm-path", "rds"]);
    if (!p.ok) throw new Error("plan failed");
    const structural = p.ops.filter((o) => o.op !== "node.set");
    expect(structural).toEqual([{ op: "node.wrap", ids: ["rds", "llm-path"], container: { id: p.containerId, label: "Group" } }]);
    // 컨테이너는 첫 선택 자리에 들어간다.
    const rdsIdx = M(s).nodes.get("rds")!.orderIndex;
    expect(await s.dispatch(p.ops)).toBe(true);
    expect(M(s).nodes.get(p.containerId)!.orderIndex).toBe(rdsIdx);
  });

  it("묶인 항목 위의 주석이 그 항목을 따라 그룹 안으로 간다 — 합성 시절엔 다음 형제 위에 남았다 (#67)", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    position: {x: 0, y: 0}",
      "    size: {w: 600, h: 400}",
      "    children:",
      "      # a 설명",
      "      - {id: a, position: {x: 0, y: 0}}",
      "      - {id: b, position: {x: 300, y: 0}}",
      "      # c 설명",
      "      - {id: c, position: {x: 0, y: 200}}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    expect(await s.dispatch(p.ops)).toBe(true);
    const out = s.getState().source;
    expect(out).toMatch(/children:\n {10}# a 설명\n {10}- \{id: a,/);
    expect(out).toMatch(/ {6}# c 설명\n {6}- \{id: c,/);
    expect(out).not.toContain("-tmp");
    await s.undo();
    expect(s.getState().source).toBe(src);
  });

  it("**선택 순서를 안 지키면 왕복이 깨진다** — 정렬 가드의 존재 이유", async () => {
    // 형제가 전부 좌표를 갖고 있어 **bake 가 0** 인 문서를 쓴다 — bake 가 남기는 `position` 은
    // 정렬과 같은 의도된 영구 변경이라 왕복 바이트를 논할 때 잡음이 된다.
    const s = await loaded(NO_BAKE);
    const src = s.getState().source;
    const p = group(s, ["b", "a"]); // 문서 순서는 a → b
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const gid = p.containerId;
    const u = ungroup(s, gid);
    expect(u.ok).toBe(true);
    if (!u.ok) return;
    await s.dispatch(u.ops);
    // 정렬이 없었다면 a 와 b 의 순서가 뒤바뀌어 바이트가 달라진다.
    expect(s.getState().source).toBe(src);
  });

  it("컨테이너 id 가 충돌하지 않는다", async () => {
    const src = "version: 1\nnodes: [{id: group}, {id: a}, {id: b}]\n";
    const s = await loaded(src);
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    expect(p.containerId).not.toBe("group");
    expect(await s.dispatch(p.ops)).toBe(true);
    expect(reErrors(s)).toEqual([]);
  });

  it("`contentOffset` 을 주입받는다 — padding 이 다른 문서에서도 이탈 0", async () => {
    // 리터럴 16 을 쓰면 여기서 (24,24) 어긋난다(#35 가 고친 결함).
    const src = [
      "version: 1",
      "defaults: {layout: {padding: 40}}",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a, position: {x: 0, y: 0}}",
      "      - {id: b, position: {x: 300, y: 0}}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const before = rects(s);
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const after = rects(s);
    for (const id of ["a", "b"]) {
      expect({ id, ...after.get(id)! }, id).toMatchObject({ x: before.get(id)!.x, y: before.get(id)!.y });
    }
  });
});

describe("planUngroup", () => {
  it("자식을 조부모로 올리고 컨테이너를 지운다", async () => {
    const s = await loaded();
    const p = ungroup(s, "svcs");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.promotedCount).toBe(4);
    expect(await s.dispatch(p.ops)).toBe(true);
    expect(M(s).nodes.has("svcs")).toBe(false);
    expect(M(s).nodes.get("blog")?.parentId).toBe("app-server");
    expect(reErrors(s)).toEqual([]);
  });

  it("컨테이너를 가리키던 엣지가 함께 지워진다 — 남기면 E201 이다", async () => {
    const s = await loaded();
    const p = ungroup(s, "svcs");
    if (!p.ok) throw new Error("plan failed");
    expect(p.removedEdges.length).toBeGreaterThan(0);
    await s.dispatch(p.ops);
    expect(reErrors(s)).toEqual([]);
  });

  it("**그림자 모델을 안 쓰면 자식을 가리키던 엣지까지 지워진다**", async () => {
    // 스톡 픽스처는 우연히 통과한다 — 자식에 엣지를 하나 더한 변형이 필요하다.
    const src = fixture.replace(
      '  - "svcs -> rds          : data"',
      '  - "svcs -> rds          : data"\n  - "shop -> rds     : data"',
    );
    expect(src).not.toBe(fixture);
    const s = await loaded(src);
    const p = ungroup(s, "svcs");
    if (!p.ok) throw new Error("plan failed");
    // shop 는 조부모로 **올라가므로** 그 엣지는 살아야 한다.
    expect(p.removedEdges).not.toContain("shop->rds~0");
    await s.dispatch(p.ops);
    expect(reErrors(s)).toEqual([]);
    expect(s.getState().source).toContain("shop -> rds");
  });

  it("자식이 없는 컨테이너·리프는 거부", async () => {
    const s = await loaded();
    expect(ungroup(s, "rds").ok).toBe(false);
    expect(ungroup(s, "nope").ok).toBe(false);
  });

  it("묶기 → 해제 왕복이 **바이트 동일** (bake 가 없을 때)", async () => {
    const s = await loaded(NO_BAKE);
    const src = s.getState().source;
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const u = ungroup(s, p.containerId);
    if (!u.ok) throw new Error("ungroup failed");
    await s.dispatch(u.ops);
    expect(s.getState().source).toBe(src);
  });

  it("op 순서 — `node.remove` 는 모든 `node.move` 뒤여야 한다", async () => {
    const s = await loaded();
    const p = ungroup(s, "svcs");
    if (!p.ok) throw new Error("plan failed");
    const lastMove = p.ops.map((o) => o.op).lastIndexOf("node.move");
    const removeAt = p.ops.findIndex((o) => o.op === "node.remove" && (o as { id: string }).id === "svcs");
    expect(removeAt).toBeGreaterThan(lastMove);
  });
});
