/**
 * 삭제 플래너 — 백로그 #54.
 *
 * **수용 기준을 스토어 진단으로 잡지 않는다.** 조사에서 드러났듯 `dispatch` 는 (이 커밋 전까지)
 * 문서를 재검증하지 않았고, 그래서 연쇄를 빠뜨려도 진단 패널은 깨끗했다. 여기서는 두 오라클을
 * 쓴다 — (1) 결과 **소스를 다시 validate** 해서 error 0, (2) core·io 의 의미 동일성(`hashValue`).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { hashValue, validate, type ResolvedModel, type Scene } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeDeletion, planDeletion, planEdgeDeletion, planNodeDeletion } from "./deletion.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(source = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", source));
  await store.load(source);
  return store;
}
const modelOf = (s: EditorStore): ResolvedModel => s.getState().model!;
const sceneOf = (s: EditorStore): Scene => s.getState().scene!;
/** 커밋된 소스를 **다시** 검증한다 — 이것이 유일하게 믿을 수 있는 오라클이다. */
const reErrors = (s: EditorStore) =>
  validate(parseDocument(s.getState().source).data).diagnostics.filter((d) => d.severity === "error");

describe("planNodeDeletion — 연쇄", () => {
  it("컨테이너를 지우면 자손·부수 엣지·뷰 참조가 한 op 열로 정리된다", async () => {
    const store = await loaded();
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "svcs" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    // svcs 의 자식 4개 + 자신
    expect(plan.removedNodes).toContain("svcs");
    expect(plan.removedNodes.length).toBe(5);
    // svcs 를 가리키는 엣지 + 자식을 가리키는 엣지
    expect(plan.removedEdges.length).toBeGreaterThan(0);
    // `overview` 뷰의 collapse 가 svcs 를 담고 있다
    expect(plan.rewrittenViews).toContain("overview");
    // 마지막 op 가 node.remove 여야 한다(엣지·뷰가 먼저)
    expect(plan.ops[plan.ops.length - 1]).toEqual({ op: "node.remove", id: "svcs" });

    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().model!.nodes.has("svcs")).toBe(false);
  });

  it("연쇄를 빼먹으면 소스가 무효가 된다 — 이 플래너가 막는 대상", async () => {
    const store = await loaded();
    await store.dispatch({ op: "node.remove", id: "svcs" });
    const errs = reErrors(store);
    expect(errs.some((d) => d.code === "E201")).toBe(true);
    expect(errs.some((d) => d.code === "E205")).toBe(true);
  });

  it("undo 한 번이면 **바이트까지** 복원된다 — op 열이 엔트리 1개다", async () => {
    const store = await loaded();
    const before = hashValue(store.getState().doc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "svcs" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    expect(hashValue(store.getState().doc)).not.toBe(before);
    await store.undo();
    expect(hashValue(store.getState().doc)).toBe(before);
    /**
     * **바이트도 복원된다**(#74). 예전에는 되살아난 서브트리가 재직렬화되어 원문과 달라졌고 이
     * 테스트가 그 손실을 `not.toBe` 로 고정하고 있었다. patch undo 가 편집 직전 소스 텍스트를
     * 되돌리게 되면서 컨테이너 하나와 그 자손 전체를 지웠다 되살려도 원문 그대로다.
     */
    expect(store.getState().source).toBe(fixture);
    expect(reErrors(store)).toEqual([]);
  });

  it("리프 삭제는 자기 엣지만 건드린다", async () => {
    const store = await loaded();
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "rds" });
    if (!plan.ok) return;
    expect(plan.removedNodes).toEqual(["rds"]);
    expect(plan.rewrittenViews).toEqual([]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
  });

  it("없는 노드·모델 없음은 거부한다", () => {
    expect(planNodeDeletion({ model: null, scene: null, nodeId: "a" })).toMatchObject({ ok: false, reason: "nomodel" });
  });

  it("서브트리 **내부** 엣지도 지운다 — 남기면 E201 이 두 건 난다", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a}",
      "      - {id: b}",
      "edges:",
      '  - "a -> b"',
      "",
    ].join("\n");
    const store = await loaded(src);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "box" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["a->b~0"]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().source).toContain("edges: []");
  });
});

/**
 * **엣지 op 는 문서 인덱스 내림차순**이어야 한다. 파생 id 의 서수는 op 마다 다시 세므로 오름차순은
 * 조용히 엉뚱한 엣지를 지운다(실측: `[a->b~0, a->b~1]` → 첫째와 셋째가 사라진다).
 */
describe("planNodeDeletion — 파생 id 서수 밀림", () => {
  const parallel = [
    "version: 1",
    "nodes: [{id: a}, {id: b}, {id: c}]",
    "edges:",
    '  - "a -> b : one"',
    '  - "a -> b : two"',
    '  - "a -> b : three"',
    '  - "c -> b"',
    "",
  ].join("\n");
  const kindsDoc = parallel.replace("edges:", "kinds:\n  one: {}\n  two: {}\n  three: {}\nedges:");

  it("같은 쌍의 평행 엣지 세 개를 한 번에 지운다", async () => {
    const store = await loaded(kindsDoc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "a" });
    if (!plan.ok) return;
    // 내림차순 — `~2` 가 먼저다
    expect(plan.ops.slice(0, 3)).toEqual([
      { op: "edge.remove", id: "a->b~2" },
      { op: "edge.remove", id: "a->b~1" },
      { op: "edge.remove", id: "a->b~0" },
    ]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    // `c -> b` 만 남아야 한다 — 서수가 밀렸다면 엉뚱한 것이 남는다
    expect(store.getState().model!.edges.map((e) => e.id)).toEqual(["c->b~0"]);
  });

  it("오름차순으로 내면 틀린다 — 순서가 계약임을 고정한다", async () => {
    const store = await loaded(kindsDoc);
    await store.dispatch([
      { op: "edge.remove", id: "a->b~0" },
      { op: "edge.remove", id: "a->b~1" },
    ]);
    // 의도는 one·two 삭제였는데 실제로 남은 것은 two 다(one·three 가 지워졌다)
    const kinds = store.getState().model!.edges.map((e) => e.kind);
    expect(kinds).toContain("two");
    expect(kinds).not.toContain("one");
  });
});

describe("planNodeDeletion — 뷰 참조", () => {
  const viewDoc = [
    "version: 1",
    "nodes: [{id: keep}, {id: gone}]",
    "views:",
    "  - id: v1",
    "    collapse: [gone, keep]",
    "    expand: [gone]",
    '    match: {nodes: [gone, "go*", keep]}',
    "",
  ].join("\n");

  it("정확 일치만 뺀다 — 글롭은 건드리지 않는다", async () => {
    const store = await loaded(viewDoc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "gone" });
    if (!plan.ok) return;
    const upsert = plan.ops.find((o) => o.op === "view.upsert") as unknown as { view: Record<string, unknown> };
    expect(upsert.view.collapse).toEqual(["keep"]);
    expect(upsert.view.expand).toBeUndefined(); // 비면 필드를 지운다
    expect((upsert.view.match as { nodes: string[] }).nodes).toEqual(["go*", "keep"]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
  });

  it("참조가 없는 뷰는 다시 쓰지 않는다 — 주석 손실을 최소로", async () => {
    const store = await loaded(viewDoc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "keep" });
    if (!plan.ok) return;
    expect(plan.rewrittenViews).toEqual(["v1"]); // keep 도 참조돼 있으므로 이 문서에선 다시 쓴다
    const other = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "gone" });
    expect(other.ok && other.rewrittenViews).toEqual(["v1"]);
  });

  it("뷰가 노드를 안 가리키면 view.upsert 가 없다", async () => {
    const store = await loaded("version: 1\nnodes: [{id: a}, {id: b}]\nviews: [{id: v1, match: {tags: [x]}}]\n");
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "a" });
    if (!plan.ok) return;
    expect(plan.ops.some((o) => o.op === "view.upsert")).toBe(false);
    expect(plan.rewrittenViews).toEqual([]);
  });
});

describe("planEdgeDeletion", () => {
  /**
   * **지목한 엣지는 "함께 지워지는 것" 이 아니다.** 인스펙터 삭제 버튼이 `removedEdges` 를 통째로
   * 세어 선 하나를 고르면 `삭제 (엣지 1개 함께)` 라고 적었다 — 지운 그 선을 곁다리로 부르는 문장이다.
   * `explicitEdges` 가 그 구분을 준다.
   */
  it("지목한 엣지가 explicitEdges 에 들어간다 — 부수분과 구분된다", async () => {
    const store = await loaded();
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "svcs->rds~0" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["svcs->rds~0"]);
    expect(plan.explicitEdges).toEqual(["svcs->rds~0"]);
    // 라벨이 세는 값: 부수분 = 전체 − 지목분 = 0 → "함께" 문구가 안 붙는다.
    expect(plan.removedEdges.length - plan.explicitEdges.length).toBe(0);
  });

  it("노드 삭제의 부수 엣지는 explicitEdges 가 비어 있다 — 전부 '함께' 다", async () => {
    const store = await loaded();
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "rds" });
    if (!plan.ok) return;
    expect(plan.removedEdges.length).toBeGreaterThan(0);
    expect(plan.explicitEdges).toEqual([]);
  });

  it("문서 엣지 하나를 지운다", async () => {
    const store = await loaded();
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "svcs->rds~0" });
    if (!plan.ok) return;
    expect(plan.ops).toEqual([{ op: "edge.remove", id: "svcs->rds~0" }]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().model!.edges.some((e) => e.id === "svcs->rds~0")).toBe(false);
  });

  /**
   * **화면의 선 하나가 문서 엣지 N개일 수 있다.** 접힌 컨테이너 밖으로 나가는 자식 엣지들이 그
   * 컨테이너로 승격되면서 하나로 병합되고(`sources`·`mergedCount`) 선택 id 는 그 **대표**다.
   * 대표만 지우면 선이 안 사라지고 `×N` 뱃지만 줄어든다 — `EdgeInspector` 가 편집을 `sources`
   * 전체에 전파하는 선례를 그대로 따른다.
   *
   * 픽스처로는 이 상태가 만들어지지 않는다(처음 이 테스트는 그래서 **조용히 건너뛰고 있었다** —
   * 프로브로 확인해 전용 문서로 바꿨다).
   */
  const mergeDoc = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: a}",
    "      - {id: b}",
    "  - {id: out}",
    "edges:",
    '  - "a -> out"',
    '  - "b -> out"',
    "",
  ].join("\n");

  it("병합 엣지는 sources 전체를 지운다 — 대표만 지우면 선이 안 사라진다", async () => {
    const store = await loaded(mergeDoc);
    await store.toggleSessionCollapse("box");
    const merged = sceneOf(store).edges.find((e) => e.mergedCount > 1);
    expect(merged, "이 문서는 병합 엣지를 만들어야 한다").toBeDefined();
    expect(merged!.sources).toEqual(["a->out~0", "b->out~0"]);

    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: merged!.id });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["b->out~0", "a->out~0"]); // 내림차순
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().model!.edges).toEqual([]);
    expect(sceneOf(store).edges).toEqual([]);
  });

  it("병합의 **비대표** id 로 지워도 그룹 전체가 지워진다 — 아웃라인 행이 그 id 를 준다", async () => {
    const store = await loaded(mergeDoc);
    await store.toggleSessionCollapse("box");
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "b->out~0" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["b->out~0", "a->out~0"]);
  });

  it("접혀 있지 않으면 각 엣지가 따로다 — 하나만 지운다", async () => {
    const store = await loaded(mergeDoc);
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "b->out~0" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["b->out~0"]);
  });

  it("없는 엣지는 거부한다", async () => {
    const store = await loaded();
    expect(planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "no->such~0" })).toMatchObject({
      ok: false,
      reason: "missing",
    });
  });
});

describe("describeDeletion", () => {
  it("개수를 문장으로 만든다 — 되돌리기 안내를 붙인다", () => {
    expect(
      describeDeletion({
        ok: true,
        ops: [],
        removedNodes: ["a", "b"],
        removedEdges: ["a->b~0"],
        explicitEdges: [],
        invisibleEdges: [],
        rewrittenViews: [],
      }),
    ).toBe("Deleted 2 nodes · 1 edge · Mod+Z to undo");
  });

  it("화면에 없던 엣지 수를 밝힌다", () => {
    const s = describeDeletion({
      ok: true,
      ops: [],
      removedNodes: ["a"],
      removedEdges: ["x~0", "y~0"],
      explicitEdges: [],
      invisibleEdges: ["y~0"],
      rewrittenViews: [],
    });
    expect(s).toContain("1 not on screen");
  });

  it("뷰 재작성은 되돌릴 수 없다고 말한다 — undo 안내로 대체하지 않는다", () => {
    const s = describeDeletion({
      ok: true,
      ops: [],
      removedNodes: ["a"],
      removedEdges: [],
      explicitEdges: [],
      invisibleEdges: [],
      rewrittenViews: ["overview"],
    });
    expect(s).toContain("overview");
    expect(s).toContain("undo does not restore");
  });
});

/**
 * **죽은 세션 오버라이드가 부활하지 않는다** (#54). `pruneHidden` 은 `hidden` 만 걷고 있었다 —
 * 지운 노드의 `sessionCollapsed` 항목이 남으면, **undo 로 같은 id 가 돌아올 때 예전 세션 값이 다시
 * 문서 값을 덮는다**. `hidden` 이 정리되는 이유(§5.6 "되돌릴 수단이 없다")와 같은 부류다.
 *
 * 이 테스트를 처음엔 op 열을 손으로 만들어 썼는데 **재검증이 그것을 잡았다** — 뷰 참조를 안 고쳐
 * E205 가 남았고, `recompute` 가 조기 반환해 정리 자체가 돌지 않았다. 플래너를 쓰는 것이 요점이다.
 */
describe("삭제가 세션 오버라이드를 남기지 않는다 (#54)", () => {
  it("지운 노드의 sessionCollapsed 가 사라지고 undo 로도 부활하지 않는다", async () => {
    const store = await loaded();
    await store.toggleSessionCollapse("llm-path");
    expect(store.getState().viewState.sessionCollapsed.has("llm-path")).toBe(true);

    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "llm-path" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().viewState.sessionCollapsed.has("llm-path")).toBe(false);

    await store.undo();
    expect(store.getState().model!.nodes.has("llm-path")).toBe(true);
    // 노드는 돌아와도 세션 값은 안 돌아온다 — 문서 값이 이긴다
    expect(store.getState().viewState.sessionCollapsed.has("llm-path")).toBe(false);
  });
});

/**
 * **다중 선택 삭제 — 플래너를 N번 부르면 안 되는 이유를 바이트로 고정한다.**
 *
 * 셋 중 앞의 둘은 시끄럽게 실패하지만(`E999`, 원자 거부) **셋째는 성공한 얼굴로 무효 문서를
 * 만든다** — `view.upsert` 두 개가 같은 뷰를 각자 재작성해 나중 것이 앞 것이 지운 id 를 되살린다.
 * 그 침묵이 이 테스트 묶음의 존재 이유다.
 */
describe("planDeletion — 다중 선택 합집합", () => {
  it("두 노드 사이의 엣지를 **두 번** 지우지 않는다", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const scene = sceneOf(store);

    // 개별 호출을 이어 붙이면 겹친다 — 그것이 오늘의 함정이다.
    const a = planNodeDeletion({ model, scene, nodeId: "rds" });
    const b = planNodeDeletion({ model, scene, nodeId: "crm" });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const naiveEdges = [...a.removedEdges, ...b.removedEdges];
    expect(naiveEdges.length).toBeGreaterThan(new Set(naiveEdges).size); // 중복이 실재한다

    const plan = planDeletion({ model, scene, nodeIds: ["rds", "crm"], edgeIds: [] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.removedEdges.length).toBe(new Set(plan.removedEdges).size);

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
  });

  it("조상과 자손을 함께 고르면 **최상위만** 지운다", async () => {
    const store = await loaded();
    const plan = planDeletion({
      model: modelOf(store),
      scene: sceneOf(store),
      nodeIds: ["svcs", "blog"],
      edgeIds: [],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const removes = plan.ops.filter((o) => o.op === "node.remove").map((o) => (o as { id: string }).id);
    expect(removes).toEqual(["svcs"]); // blog 은 자손이라 따로 내지 않는다
    expect(plan.removedNodes).toContain("blog");

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
  });

  it("같은 뷰를 건드리는 두 노드 — `view.upsert` 는 **정확히 하나**여야 한다", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const scene = sceneOf(store);

    // `overview` 뷰의 collapse 가 둘 다 담고 있다.
    const overview = model.views.find((v) => v.id === "overview");
    expect(overview?.collapse).toEqual(expect.arrayContaining(["llm-path", "svcs"]));

    const plan = planDeletion({ model, scene, nodeIds: ["llm-path", "svcs"], edgeIds: [] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const upserts = plan.ops.filter((o) => o.op === "view.upsert");
    expect(upserts.length).toBe(1);
    // 그 하나가 **둘 다** 걷어야 한다 — collapse 가 통째로 사라진다.
    expect((upserts[0] as { view: { collapse?: string[] } }).view.collapse).toBeUndefined();

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    // **이것이 핵심**: 개별 호출을 이어 붙였다면 여기서 E205(뷰가 없는 노드를 가리킴)가 남는다.
    expect(store.getState().doc?.views?.find((v) => v.id === "overview")?.collapse).toBeUndefined();
  });

  it("노드와 엣지를 섞어 골라도 된다", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const otherEdge = model.edges.find((e) => e.from !== "crm" && e.to !== "crm")!;
    const plan = planDeletion({
      model,
      scene: sceneOf(store),
      nodeIds: ["crm"],
      edgeIds: [otherEdge.id],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.removedEdges).toContain(otherEdge.id);
    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().doc?.edges?.length).toBe(
      (model.edges.length as number) - plan.removedEdges.length,
    );
  });

  it("명시 선택한 엣지가 노드 연쇄에 이미 들어 있으면 한 번만 낸다", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const touching = model.edges.find((e) => e.from === "crm" || e.to === "crm")!;
    const plan = planDeletion({
      model,
      scene: sceneOf(store),
      nodeIds: ["crm"],
      edgeIds: [touching.id],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const removeIds = plan.ops.filter((o) => o.op === "edge.remove").map((o) => (o as { id: string }).id);
    expect(removeIds.filter((id) => id === touching.id).length).toBe(1);
    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
  });

  it("병합된 평행 엣지는 **sources 전체**가 문서 인덱스 내림차순으로 나간다", async () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}, {id: c}]",
      "edges:",
      '  - "a -> b"',
      '  - "a -> b"',
      '  - "a -> b"',
      '  - "c -> b"',
      "",
    ].join("\n");
    const store = await loaded(src);
    // 평행 엣지는 화면에서 **선 하나**다(`sources` 셋, `×3` 뱃지) — 그 하나를 고르면 셋이 다 간다.
    expect(sceneOf(store).edges.find((e) => e.id === "a->b~0")?.sources).toEqual([
      "a->b~0",
      "a->b~1",
      "a->b~2",
    ]);

    const plan = planDeletion({ model: modelOf(store), scene: sceneOf(store), nodeIds: [], edgeIds: ["a->b~0"] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    // **내림차순** — 오름차순이면 앞을 지운 순간 뒤 서수가 당겨져 엉뚱한 것이 지워진다.
    expect(plan.ops.map((o) => (o as { id: string }).id)).toEqual(["a->b~2", "a->b~1", "a->b~0"]);

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    // 소스가 정본이다(P1) — 남은 줄을 바이트로 본다.
    expect(store.getState().source).toBe('version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\nedges:\n  - "c -> b"\n');
  });

  it("서로 다른 쌍을 함께 고르면 문서 순서 내림차순으로 합쳐진다", async () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}, {id: c}]",
      "edges:",
      '  - "a -> b"',
      '  - "c -> b"',
      '  - "a -> c"',
      "",
    ].join("\n");
    const store = await loaded(src);
    const plan = planDeletion({
      model: modelOf(store),
      scene: sceneOf(store),
      nodeIds: [],
      edgeIds: ["a->b~0", "a->c~0"],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.ops.map((o) => (o as { id: string }).id)).toEqual(["a->c~0", "a->b~0"]);
    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().source).toBe('version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\nedges:\n  - "c -> b"\n');
  });

  it("빈 선택은 거부한다", async () => {
    const store = await loaded();
    const plan = planDeletion({ model: modelOf(store), scene: sceneOf(store), nodeIds: [], edgeIds: [] });
    expect(plan.ok).toBe(false);
  });

  it("없는 id 는 거부한다 — 부분 적용을 만들지 않는다", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const scene = sceneOf(store);
    expect(planDeletion({ model, scene, nodeIds: ["crm", "nope"], edgeIds: [] }).ok).toBe(false);
    expect(planDeletion({ model, scene, nodeIds: [], edgeIds: ["a->b~9"] }).ok).toBe(false);
  });
});
