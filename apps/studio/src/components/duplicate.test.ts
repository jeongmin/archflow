/**
 * 복제(§9.1 `Mod+D` · R25 `Alt+드래그`).
 *
 * 잠그는 계약 넷:
 * 1. **원본 `def` 를 복사한다** — 해석된 값이 아니다(기본값을 파일에 박으면 P5 위반).
 * 2. **id 는 전부 새로 딴다** — 자손까지. 겹치면 E202 로 문서가 무효가 된다.
 * 3. **auto 부모에는 좌표를 안 쓴다**(W303) — 대신 원본 바로 뒤 index.
 * 4. **엣지는 건너뛴다** — 사본의 선을 어디로 이을지가 모호하다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeDef, Vec2 } from "@archflow/core";
import { createEditorStore } from "../store/editorStore.js";
import { MemoryFilePort } from "@archflow/io";
import { describeDuplicate, DUPLICATE_OFFSET, planDuplicate } from "./duplicate.js";
import type { SelectionTarget } from "../selectionVisibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function storeOf(source: string) {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
  await store.load(source);
  return { store, ...store.getState() };
}

const idToRel = (_p: string | null, abs: Vec2): Vec2 => abs;
const nodes = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }) as const);

describe("planDuplicate", () => {
  it("free 부모의 노드를 복제하면 id 가 새로 나오고 좌표가 오프셋된다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("user"), toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["user-2"]);
    expect(plan.ops).toHaveLength(1);
    const op = plan.ops[0] as { op: "node.add"; parentId: string | null; node: NodeDef };
    expect(op.op).toBe("node.add");
    expect(op.parentId).toBeNull(); // 원본과 같은 부모
    const src = scene!.nodes.find((n) => n.id === "user")!.rect;
    expect(op.node.position).toEqual({ x: src.x + DUPLICATE_OFFSET, y: src.y + DUPLICATE_OFFSET });
  });

  it("**원본 def 만 복사한다** — 상속으로 채워지는 값이 파일에 박히지 않는다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // 픽스처의 `nginx` 는 variant 를 안 적었다(실측). 사본에도 없어야 한다.
    const plan = planDuplicate({ model, scene, targets: nodes("nginx"), toRelativeIn: idToRel });
    const node = (plan.ops[0] as { node: NodeDef }).node;
    expect(Object.keys(node).sort()).toEqual(["id", "label", "position", "sublabel"]);
    expect(model!.nodes.get("nginx")!.effectiveStyle).toBeDefined(); // 해석값은 존재하지만
    expect("variant" in node).toBe(false); // 사본에는 안 들어간다
  });

  it("컨테이너는 **서브트리째** 오고 자손 id 도 전부 새로 딴다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("svcs"), toRelativeIn: idToRel });
    const node = (plan.ops[0] as { node: NodeDef }).node;
    expect(node.id).toBe("svcs-2");
    const kids = node.children!.map((k) => k.id);
    expect(kids).toEqual(["shop-2", "blog-2", "wiki-2", "chat-2"]);
    // 원본 id 는 사본 어디에도 남지 않는다 — 남으면 E202 다.
    const all = JSON.stringify(node);
    for (const orig of ["\"shop\"", "\"blog\"", "\"wiki\"", "\"chat\"", "\"svcs\""]) {
      expect(all.includes(orig), orig).toBe(false);
    }
  });

  it("자손이 함께 선택되면 **조상만** 복제한다 — 서브트리가 이미 온다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("svcs", "wiki"), toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["svcs-2"]);
    expect(plan.ops).toHaveLength(1);
  });

  it("auto 부모(row)의 자식은 **좌표 없이, 원본 바로 뒤**로 간다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const src = model!.nodes.get("blog")!;
    expect(model!.nodes.get(src.parentId!)!.def.layout?.mode).toBe("row"); // 전제 확인
    const plan = planDuplicate({ model, scene, targets: nodes("blog"), toRelativeIn: idToRel });
    const op = plan.ops[0] as { node: NodeDef; index?: number; parentId: string | null };
    expect(op.node.position).toBeUndefined(); // W303 — 쓰면 죽은 필드다
    expect(op.index).toBe(src.orderIndex + 1);
    expect(op.parentId).toBe("svcs");
  });

  it("엣지는 건너뛴다 — 노드와 섞여 있으면 노드만 복제한다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const targets: SelectionTarget[] = [{ kind: "node", id: "user" }, { kind: "edge", id: "user->vpn~0" }];
    const plan = planDuplicate({ model, scene, targets, toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["user-2"]);
    expect(plan.skippedEdges).toBe(1);
    expect(describeDuplicate(plan)).toBe("Duplicated: user-2 (skipped 1 edge)");
  });

  it("엣지만 고르면 아무 op 도 없고 사유를 말한다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: [{ kind: "edge", id: "user->vpn~0" }], toRelativeIn: idToRel });
    expect(plan.ops).toEqual([]);
    expect(describeDuplicate(plan)).toContain("Edges cannot be duplicated");
  });

  it("드롭 지점·부모를 주면 그쪽으로 간다 (`Alt+드래그` 경로)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({
      model, scene, targets: nodes("user"), at: { x: 777, y: 888 }, parentId: null, toRelativeIn: idToRel,
    });
    const op = plan.ops[0] as { node: NodeDef };
    expect(op.node.position).toEqual({ x: 777, y: 888 });
  });

  it("다른 auto 부모로 떨어지면 **끝에** 붙는다 — 원본의 형제 순서는 의미가 없다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({
      model, scene, targets: nodes("user"), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel,
    });
    const op = plan.ops[0] as { index?: number; node: NodeDef };
    expect(op.index).toBeUndefined(); // 생략 = 끝에 추가
    expect(op.node.position).toBeUndefined(); // svcs 는 row 다
  });

  /**
   * 물려온 좌표 처리 — **양방향**을 다 본다. 아래 첫 케이스가 실물 버그였다(테스트가 잡았다):
   * `def` 를 그대로 복사하니 free 부모의 좌표가 auto 부모로 따라 들어가 죽은 필드(W303)가 됐다.
   */
  it("free → auto 로 복제하면 물려온 position 을 지운다 (W303)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(model!.nodes.get("user")!.def.position).toBeDefined(); // 전제: 원본은 좌표를 갖는다
    const plan = planDuplicate({
      model, scene, targets: nodes("user"), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel,
    });
    expect((plan.ops[0] as { node: NodeDef }).node.position).toBeUndefined();
  });

  it("auto → free 로 복제하면 좌표를 새로 준다 — 없으면 ELK 가 어딘가에 놓는다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(model!.nodes.get("blog")!.def.position).toBeUndefined(); // 전제: 원본은 좌표가 없다
    const plan = planDuplicate({
      model, scene, targets: nodes("blog"), parentId: null, at: { x: 500, y: 600 }, toRelativeIn: idToRel,
    });
    expect((plan.ops[0] as { node: NodeDef }).node.position).toEqual({ x: 500, y: 600 });
  });

  it("`size` 는 지우지 않는다 — row/column 도 자식 크기를 존중한다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // 합성이 아니라 실제로 size 를 가진 노드를 찾는다.
    const sized = [...model!.nodes.values()].find((n) => n.def.size !== undefined && n.def.position !== undefined);
    if (sized === undefined) return; // 픽스처에 없으면 이 계약은 여기서 잠글 수 없다
    const plan = planDuplicate({
      model, scene, targets: nodes(sized.id), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel,
    });
    const node = (plan.ops[0] as { node: NodeDef }).node;
    expect(node.size).toEqual(sized.def.size);
    expect(node.position).toBeUndefined();
  });

  it("여러 개를 한 번에 — id 가 서로 겹치지 않는다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("user", "vpn"), toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["user-2", "vpn-2"]);
    expect(new Set(plan.ids).size).toBe(2);
    expect(describeDuplicate(plan)).toBe("Duplicated 2 nodes");
  });

  /**
   * **`level` 은 원본의 부모다** — 사본 id 로는 구할 수 없다(아직 문서에 없으므로
   * `model.nodes.get` 이 undefined 다). 초기 배선이 정확히 그 함정에 빠져 bake·겹침 예보의
   * 레벨이 늘 루트(`null`)가 됐다. 자체 리뷰가 잡았고 이 테스트가 다시 못 빠지게 한다.
   */
  it("level 이 원본의 부모를 가리킨다 — 사본 id 로는 구할 수 없는 값이다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // auto 부모 안의 노드
    expect(planDuplicate({ model, scene, targets: nodes("blog"), toRelativeIn: idToRel }).level).toBe("svcs");
    // free 최상위 노드
    expect(planDuplicate({ model, scene, targets: nodes("user"), toRelativeIn: idToRel }).level).toBeNull();
    // 중첩 컨테이너
    expect(planDuplicate({ model, scene, targets: nodes("svcs"), toRelativeIn: idToRel }).level).toBe(
      model!.nodes.get("svcs")!.parentId,
    );
    // 드래그 복제로 부모를 지정하면 그쪽이 레벨이다
    expect(
      planDuplicate({ model, scene, targets: nodes("user"), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel }).level,
    ).toBe("svcs");
  });

  it("빈 계획의 level 은 null", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(planDuplicate({ model, scene, targets: [], toRelativeIn: idToRel }).level).toBeNull();
  });

  it("모델이 없거나 없는 id 면 조용히 빈 계획", async () => {
    expect(planDuplicate({ model: null, scene: null, targets: nodes("a"), toRelativeIn: idToRel }).ops).toEqual([]);
    const { model, scene } = await storeOf(fixtureSource);
    expect(planDuplicate({ model, scene, targets: nodes("nope"), toRelativeIn: idToRel }).ops).toEqual([]);
  });
});

describe("복제 결과가 실제로 유효한 문서인가", () => {
  it("dispatch 해도 진단 오류 0 — id 충돌이 없다", async () => {
    const { store, model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({
      model, scene, targets: nodes("svcs"),
      toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
    });
    expect(await store.dispatch([...plan.ops])).toBe(true);
    const after = store.getState();
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(after.model!.nodes.has("svcs-2")).toBe(true);
    expect(after.model!.nodes.has("wiki-2")).toBe(true);
  });

  it("**두 번 연속 복제**해도 id 가 계속 새로 나온다", async () => {
    const { store } = await storeOf(fixtureSource);
    for (const expected of ["user-2", "user-3"]) {
      const st = store.getState();
      const plan = planDuplicate({
        model: st.model, scene: st.scene, targets: nodes("user"),
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      expect(plan.ids).toEqual([expected]);
      expect(await store.dispatch([...plan.ops])).toBe(true);
    }
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});
