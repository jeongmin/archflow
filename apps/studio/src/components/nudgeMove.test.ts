/**
 * 미세 이동 플래너(§4.4) — free 는 좌표, auto 는 순서.
 *
 * 잠그는 계약:
 * 1. **auto 자식에 좌표를 쓰지 않는다**(W303) — 대신 순서를 옮긴다.
 * 2. **교차축은 무동작** — row 에서 ↑ 는 아무 일도 없어야 한다(억지로 옮기면 방향과 결과가 어긋난다).
 * 3. **목록 끝을 넘지 않는다** — 되돌릴 것 없는 op 로 undo 스택을 더럽히지 않는다.
 * 4. **순서 이동은 단일 선택만** — 여럿이면 서로의 인덱스를 밟는다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { Vec2 } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { describeNudge, planNudge } from "./nudgeMove.js";
import type { SelectionTarget } from "../selectionVisibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function storeOf() {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return { store, ...store.getState() };
}
const idToRel = (_p: string | null, abs: Vec2): Vec2 => abs;
const nodes = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }) as const);

async function planOf(targets: SelectionTarget[], dir: "left" | "right" | "up" | "down", step = 1) {
  const { model, scene, writableNodes } = await storeOf();
  return planNudge({ model, scene, targets, dir, step, writable: writableNodes, toRelativeIn: idToRel });
}

describe("free 부모 — 좌표를 쓴다", () => {
  it("오른쪽 1px", async () => {
    const { model, scene, writableNodes } = await storeOf();
    const r = scene!.nodes.find((n) => n.id === "user")!.rect;
    const plan = planNudge({ model, scene, targets: nodes("user"), dir: "right", step: 1, writable: writableNodes, toRelativeIn: idToRel });
    expect(plan.ops).toEqual([{ op: "node.set", id: "user", field: "position", value: { x: r.x + 1, y: r.y } }]);
    expect(plan.wrotePosition).toBe(true);
    expect(plan.skipped).toBe(0);
  });

  it("Shift 는 10px, 위로는 y 가 준다", async () => {
    const { model, scene, writableNodes } = await storeOf();
    const r = scene!.nodes.find((n) => n.id === "user")!.rect;
    const plan = planNudge({ model, scene, targets: nodes("user"), dir: "up", step: 10, writable: writableNodes, toRelativeIn: idToRel });
    expect((plan.ops[0] as { value: Vec2 }).value).toEqual({ x: r.x, y: r.y - 10 });
  });

  it("여럿이면 전부 함께 움직인다 — 정렬과 같다", async () => {
    const plan = await planOf(nodes("user", "vpn"), "right");
    expect(plan.ops).toHaveLength(2);
    expect(plan.skipped).toBe(0);
  });
});

describe("auto 부모 — 순서를 옮긴다", () => {
  it("row 에서 → 는 인덱스 +1", async () => {
    const { model } = await storeOf();
    const src = model!.nodes.get("blog")!;
    const plan = await planOf(nodes("blog"), "right");
    expect(plan.ops).toEqual([{ op: "node.move", id: "blog", parentId: "svcs", index: src.orderIndex + 1 }]);
    expect(plan.wrotePosition).toBe(false); // 좌표를 안 썼다 — bake 도 안 붙는다
    expect(plan.reordered).toBe(1);
  });

  it("row 에서 ← 는 인덱스 −1", async () => {
    const { model } = await storeOf();
    const src = model!.nodes.get("blog")!;
    const plan = await planOf(nodes("blog"), "left");
    expect((plan.ops[0] as { index: number }).index).toBe(src.orderIndex - 1);
  });

  it("**row 의 교차축(↑↓)은 무동작**이다 — 방향과 결과가 어긋나면 안 된다", async () => {
    for (const dir of ["up", "down"] as const) {
      const plan = await planOf(nodes("blog"), dir);
      expect(plan.ops, dir).toEqual([]);
      expect(plan.skipped, dir).toBe(1);
      expect(plan.block, dir).toBe("cross-axis");
      expect(describeNudge(plan)).toContain("cross axis");
    }
  });

  it("목록 양 끝을 넘지 않는다", async () => {
    const first = await planOf(nodes("shop"), "left"); // orderIndex 0
    expect(first.ops).toEqual([]);
    expect(describeNudge(first)).toBe("This is the end of the list");
    const last = await planOf(nodes("chat"), "right"); // 마지막
    expect(last.ops).toEqual([]);
    expect(last.block).toBe("list-end");
  });

  it("순서 이동은 **단일 선택만** — 여럿이면 건너뛰고 사유를 말한다", async () => {
    const plan = await planOf(nodes("blog", "wiki"), "right");
    expect(plan.ops).toEqual([]);
    expect(plan.skipped).toBe(2);
    expect(plan.block).toBe("multi-auto");
    expect(describeNudge(plan)).toContain("one at a time");
  });
});

describe("가드", () => {
  it("엣지 선택은 건너뛴다", async () => {
    const plan = await planOf([{ kind: "edge", id: "user->vpn~0" }], "right");
    expect(plan.ops).toEqual([]);
    expect(plan.skipped).toBe(1);
    expect(describeNudge(plan)).toContain("select a node");
  });

  it("소스에 못 쓰는 노드는 건너뛴다 (#81 과 같은 가드)", async () => {
    const { model, scene } = await storeOf();
    const plan = planNudge({
      model, scene, targets: nodes("user"), dir: "right", step: 1,
      writable: new Set<string>(), // 아무것도 못 쓴다
      toRelativeIn: idToRel,
    });
    expect(plan.ops).toEqual([]);
    expect(plan.skipped).toBe(1);
    expect(plan.block).toBe("unwritable");
  });

  it("모델·씬이 없으면 빈 계획", async () => {
    const plan = planNudge({
      model: null, scene: null, targets: nodes("a"), dir: "right", step: 1,
      writable: new Set<string>(), toRelativeIn: idToRel,
    });
    expect(plan).toEqual({ ops: [], wrotePosition: false, reordered: 0, skipped: 0, block: null });
  });

  it("성공만 하면 조용하다 — 배너는 건너뛴 것이 있을 때만", async () => {
    expect(describeNudge(await planOf(nodes("user"), "right"))).toBeNull();
  });
});

describe("결과가 실제로 유효한 문서인가", () => {
  it("좌표 이동을 dispatch 해도 진단 오류 0", async () => {
    const { store } = await storeOf();
    const st = store.getState();
    const plan = planNudge({
      model: st.model, scene: st.scene, targets: nodes("user"), dir: "right", step: 10,
      writable: st.writableNodes, toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    expect(await store.dispatch([...plan.ops])).toBe(true);
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("순서 이동을 dispatch 하면 문서 순서가 실제로 바뀐다", async () => {
    const { store } = await storeOf();
    const st = store.getState();
    const before = st.model!.nodes.get("svcs")!.childIds;
    const plan = planNudge({
      model: st.model, scene: st.scene, targets: nodes("blog"), dir: "right", step: 1,
      writable: st.writableNodes, toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    expect(await store.dispatch([...plan.ops])).toBe(true);
    const after = store.getState();
    expect(after.model!.nodes.get("svcs")!.childIds).not.toEqual(before);
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // **좌표는 하나도 안 생겼다** — 순서 이동이 파일에 죽은 필드를 남기지 않는다.
    expect(after.source.includes("position")).toBe(st.source.includes("position"));
  });
});

/**
 * 합친 연타(`times`) — [[editQueue]] 가 아직 시작하지 않은 입력을 한 작업으로 합칠 때 쓴다.
 * free 는 합친 이동량이 이미 `step` 에 있으므로 `times` 를 안 보고, auto 는 입력 수만큼 걸음을 옮긴다.
 */
describe("합친 연타 — times", () => {
  const plan3 = async (id: string, dir: "left" | "right" | "up" | "down", times: number, step = 1) => {
    const { model, scene, writableNodes } = await storeOf();
    return planNudge({ model, scene, targets: nodes(id), dir, step, times, writable: writableNodes, toRelativeIn: idToRel });
  };

  it("free 는 times 를 안 본다 — 합친 이동량은 이미 step 에 있다", async () => {
    const { scene } = await storeOf();
    const r = scene!.nodes.find((n) => n.id === "user")!.rect;
    const plan = await plan3("user", "right", 3, 3);
    expect((plan.ops[0] as { value: Vec2 }).value).toEqual({ x: r.x + 3, y: r.y }); // 9 가 아니라 3
  });

  it("row 에서 times 만큼 칸을 옮긴다", async () => {
    const plan = await plan3("blog", "right", 2); // 1 → 3
    expect(plan.ops).toEqual([{ op: "node.move", id: "blog", parentId: "svcs", index: 3 }]);
  });

  it("끝을 넘는 걸음은 끝에서 멈춘다 — 연타가 목록 밖으로 새지 않는다", async () => {
    const plan = await plan3("blog", "right", 9);
    expect((plan.ops[0] as { index: number }).index).toBe(3); // 마지막 칸
  });

  it("이미 끝이면 무동작 — times 가 커도 같다", async () => {
    const plan = await plan3("chat", "right", 5);
    expect(plan.ops).toEqual([]);
    expect(plan.block).toBe("list-end");
  });
});

describe("합친 연타 — grid 는 행 단위를 지킨다", () => {
  // 0 1 / 2 3 / 4 — cols 2
  const gridSource = [
    "version: 1",
    "nodes:",
    "  - id: g",
    "    layout: {mode: grid, cols: 2}",
    "    children:",
    "      - {id: a}",
    "      - {id: b}",
    "      - {id: c}",
    "      - {id: d}",
    "      - {id: e}",
    "",
  ].join("\n");
  const planGrid = async (id: string, dir: "left" | "right" | "up" | "down", times = 1) => {
    const store = createEditorStore(new MemoryFilePort("g.arch.yaml", gridSource));
    await store.load(gridSource);
    const { model, scene, writableNodes } = store.getState();
    return planNudge({ model, scene, targets: nodes(id), dir, step: 1, times, writable: writableNodes, toRelativeIn: idToRel });
  };

  it("↓ 두 번은 두 행 — 들어갈 수 있는 만큼만 온전한 행으로 간다", async () => {
    expect((await planGrid("a", "down", 2)).ops).toEqual([{ op: "node.move", id: "a", parentId: "g", index: 4 }]);
    // b(1) 에서 두 행 아래(5)는 없다 — 한 행(3)까지만. 끝 인덱스(4)로 자르면 **다른 열**이 된다.
    expect((await planGrid("b", "down", 2)).ops).toEqual([{ op: "node.move", id: "b", parentId: "g", index: 3 }]);
  });

  it("맨 윗줄의 ↑ 는 무동작 — 끝에서 자르면 '위로' 가 '왼쪽으로' 가 된다", async () => {
    const plan = await planGrid("b", "up", 3);
    expect(plan.ops).toEqual([]);
    expect(plan.block).toBe("list-end");
  });
});
