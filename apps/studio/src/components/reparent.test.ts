/**
 * 재부모화 정책(02-boxmodel §1 · §40) — 캔버스 드래그와 아웃라인 행 DnD 가 **같은 정책**을 통과하는가.
 *
 * 이 정책이 Canvas 안에 인라인으로 있던 동안 테스트는 op 를 손으로 만들어 검증했고, #34 정리 리뷰에서
 * 그것이 **정책이 막으려는 케이스를 그대로 고정**하고 있었던 것이 드러났다(row 컨테이너에 position 을
 * 써 넣는 회귀 테스트). `dispatch` 는 validate 를 다시 돌리지 않아 W303 도 안 뜨고 초록불이었다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import type { Vec2 } from "@archflow/core";
import { createEditorStore } from "../store/editorStore.js";
import { isAutoParent, planReparent } from "./reparent.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}
type Store = Awaited<ReturnType<typeof loadedStore>>;
const modelOf = (s: Store) => s.getState().model;
const rectOf = (s: Store, id: string) => s.getState().scene!.nodes.find((n) => n.id === id)!.rect;
/** 변환은 스토어가 소유한다 — 테스트도 실제 구현을 통과시킨다(미러를 만들면 #35 부류가 재발한다). */
const relIn = (s: Store) => (parentId: string | null, abs: Vec2) => s.toRelativePositionIn(parentId, abs);

describe("isAutoParent", () => {
  it("row/column/grid 는 auto, free·미지정·최상위는 아니다", async () => {
    const model = modelOf(await loadedStore());
    expect(isAutoParent(model, "svcs")).toBe(true); // row
    expect(isAutoParent(model, "llm-path")).toBe(true); // column
    expect(isAutoParent(model, null)).toBe(false); // 최상위 — ELK 가 좌표를 존중한다
    expect(isAutoParent(model, "cloud")).toBe(false); // free
  });
});

describe("planReparent — auto 부모", () => {
  it("좌표를 **지운다** — 무시될 죽은 필드다(W303)", async () => {
    const store = await loadedStore();
    // `user` 는 최상위(좌표 있음)이고 `svcs` 와 포함 관계가 되는 엣지가 없다. `nginx` 를 쓰면
    // `nginx -> svcs` 엣지 때문에 `hierarchy` 로 거부된다(아래 별도 테스트).
    const a = planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index: 0, toRelativeIn: relIn(store) });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.ops).toEqual([
      { op: "node.move", id: "user", parentId: "svcs", index: 0 },
      { op: "node.set", id: "user", field: "position", value: undefined },
    ]);
  });

  it("좌표가 애초에 없으면 지우는 op 를 만들지 않는다 — 빈 op 로 소스를 건드리지 않는다", async () => {
    const store = await loadedStore();
    const first = modelOf(store)!.nodes.get("svcs")!.childIds[0]!;
    const r = planReparent({ model: modelOf(store), nodeId: first, parentId: "llm-path", index: 0, toRelativeIn: relIn(store) });
    expect(r.ok && r.ops).toEqual([{ op: "node.move", id: first, parentId: "llm-path", index: 0 }]);
  });

  it("`anchor` 를 줘도 auto 부모에는 좌표를 쓰지 않는다", async () => {
    const store = await loadedStore();
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "svcs",
      index: 1,
      anchor: { x: 999, y: 999 },
      toRelativeIn: relIn(store),
    });
    expect(r.ok && r.ops.some((o) => o.op === "node.set" && o.value !== undefined)).toBe(false);
  });
});

describe("planReparent — free 부모·최상위", () => {
  it("`anchor` 를 새 부모 상대로 바꿔 넣는다 (§40)", async () => {
    const store = await loadedStore();
    const anchor = rectOf(store, "nginx"); // 지금 있는 자리 — 아웃라인이 주는 값
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "cloud",
      anchor: { x: anchor.x, y: anchor.y },
      toRelativeIn: relIn(store),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ops[0]).toEqual({ op: "node.move", id: "nginx", parentId: "cloud" });
    const set = r.ops[1];
    expect(set?.op).toBe("node.set");
    // 변환이 실제로 일어났다 — 절대값이 그대로 실리면 R10 위반이다
    expect(set).not.toEqual({ op: "node.set", id: "nginx", field: "position", value: { x: anchor.x, y: anchor.y } });
  });

  it("`anchor` 가 없는데 부모가 바뀌면 좌표를 **지운다** — 낡은 값이 새 프레임에서 재해석되지 않게", async () => {
    const store = await loadedStore();
    // 앵커가 없는 유일한 이유는 그 노드에 scene rect 이 없는 것이고(문서 `collapsed` 서브트리),
    // 그러면 보존할 화면 위치가 없다. 남기면 이전 부모 기준 값이 새 부모 기준으로 읽힌다(실측 916px).
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: null, toRelativeIn: relIn(store) });
    expect(r.ok && r.ops).toEqual([
      { op: "node.move", id: "nginx", parentId: null },
      { op: "node.set", id: "nginx", field: "position", value: undefined },
    ]);
  });

  it("좌표가 애초에 없으면 지우는 op 도 없다 — 빈 op 로 소스를 건드리지 않는다", async () => {
    const store = await loadedStore();
    const inRow = modelOf(store)!.nodes.get("svcs")!.childIds[0]!; // row 자식 → position 없음
    const r = planReparent({ model: modelOf(store), nodeId: inRow, parentId: null, toRelativeIn: relIn(store) });
    expect(r.ok && r.ops).toEqual([{ op: "node.move", id: inRow, parentId: null }]);
  });

  it("최상위는 auto 가 아니다 — 좌표를 보존한다", async () => {
    const store = await loadedStore();
    const a = rectOf(store, "crm");
    const r = planReparent({
      model: modelOf(store),
      nodeId: "crm",
      parentId: null,
      anchor: { x: a.x, y: a.y },
      toRelativeIn: relIn(store),
    });
    expect(r.ok && r.ops.length).toBe(2);
    expect(r.ok && r.ops[1]!.op).toBe("node.set");
  });
});

describe("planReparent — 거부", () => {
  it("자기 자신 안으로 (사이클)", async () => {
    const r = planReparent({ model: modelOf(await loadedStore()), nodeId: "svcs", parentId: "svcs", toRelativeIn: () => ({ x: 0, y: 0 }) });
    expect(!r.ok && r.reason).toBe("cycle");
  });

  it("자기 자손 안으로 (사이클) — 손자까지", async () => {
    const store = await loadedStore();
    const model = modelOf(store)!;
    // cloud ⊃ app-server ⊃ svcs
    for (const target of ["app-server", "svcs"]) {
      const r = planReparent({ model, nodeId: "cloud", parentId: target, toRelativeIn: relIn(store) });
      expect(!r.ok && r.reason, target).toBe("cycle");
    }
  });

  it("반대 방향(자손을 조상 안으로)은 정상이다 — 과잉 차단 회귀 방지", async () => {
    const store = await loadedStore();
    expect(planReparent({ model: modelOf(store), nodeId: "svcs", parentId: "cloud", toRelativeIn: relIn(store) }).ok).toBe(true);
  });

  it("음수·소수 index 는 거부한다 — core 와 io 가 갈리는 정의역이다(#11)", async () => {
    const store = await loadedStore();
    for (const index of [-1, 1.5, NaN]) {
      const r = planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index, toRelativeIn: relIn(store) });
      expect(!r.ok && r.reason, String(index)).toBe("index");
    }
    // 0 과 형제 수 초과는 합법이다(core·io 가 일치하는 범위)
    expect(planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index: 0, toRelativeIn: relIn(store) }).ok).toBe(true);
    expect(planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index: 99, toRelativeIn: relIn(store) }).ok).toBe(true);
  });

  it("없는 노드·없는 부모·모델 없음", async () => {
    const store = await loadedStore();
    expect(!planReparent({ model: modelOf(store), nodeId: "ghost", parentId: "svcs", toRelativeIn: relIn(store) }).ok).toBe(true);
    expect(!planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "ghost", toRelativeIn: relIn(store) }).ok).toBe(true);
    expect(!planReparent({ model: null, nodeId: "a", parentId: null, toRelativeIn: relIn(store) }).ok).toBe(true);
  });
});

describe("스토어를 통과한다", () => {
  it("auto 부모로 옮기면 소스에 좌표가 남지 않고 순서가 바뀐다", async () => {
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "svcs", index: 0, toRelativeIn: relIn(store) });
    if (!r.ok) return;
    await store.dispatch(r.ops);
    const model = store.getState().model!;
    expect(model.nodes.get("nginx")!.parentId).toBe("svcs");
    expect(model.nodes.get("svcs")!.childIds[0]).toBe("nginx");
    expect(model.nodes.get("nginx")!.def.position).toBeUndefined();
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("free 부모로 옮기면 **화면 위치가 유지된다** — 그것이 이 정책의 목적이다", async () => {
    const store = await loadedStore();
    const before = rectOf(store, "nginx");
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "cloud",
      anchor: { x: before.x, y: before.y },
      toRelativeIn: relIn(store),
    });
    if (!r.ok) return;
    await store.dispatch(r.ops);
    const after = rectOf(store, "nginx");
    // R17 정수 반올림이 있으므로 1px 허용
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  });

  it("배열 하나로 나가므로 undo 1회에 전부 되돌아간다 (§40 원자 커맨드)", async () => {
    const store = await loadedStore();
    const source0 = store.getState().source;
    const before = rectOf(store, "nginx");
    const parent0 = modelOf(store)!.nodes.get("nginx")!.parentId;
    const pos0 = modelOf(store)!.nodes.get("nginx")!.def.position;
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "cloud",
      anchor: { x: before.x, y: before.y },
      toRelativeIn: relIn(store),
    });
    if (!r.ok) return;
    expect(r.ops.length).toBe(2); // move + position — **한 배열**이라 undo 한 번에 함께 되돌아간다
    await store.dispatch(r.ops);
    await store.undo();

    // 값은 완전히 되돌아온다 — 이것이 원자성 계약이다
    const model = store.getState().model!;
    expect(model.nodes.get("nginx")!.parentId).toBe(parent0);
    expect(model.nodes.get("nginx")!.def.position).toEqual(pos0);
    expect(store.getState().canUndo).toBe(false);

    // **바이트까지 되돌아온다**(#50). 전에는 여기서 한 줄이 달랐다 — `position: [280, 20]` 단축
    // 표기가 `{x: …, y: …}` 맵으로 바뀌어, 값은 복원돼도 구두점이 복원되지 않았다. 라이터가
    // 원문 표기를 지키게 되면서 undo 가 소스를 원문 그대로 되돌린다.
    expect(store.getState().source).toBe(source0);
  });
});

/**
 * **이동이 조상↔자손 엣지를 만들면 거부한다**(E211 / R12). `planEdgeCreation` 이 엣지를 만드는
 * 쪽에서 같은 규칙을 막고 있었는데 옮기는 쪽에는 없었다 — 같은 위반을 반대 방향에서 만들 수 있었다.
 * 예전에는 `dispatch` 가 재검증을 안 해 **진단 0건으로 통과했고** 무효 문서가 저장까지 갔다(#54).
 */
describe("planReparent — 포함 관계 엣지 (E211/R12)", () => {
  it("픽스처의 nginx → svcs 는 거부된다 — `nginx -> svcs` 엣지가 포함 관계가 된다", async () => {
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "svcs", index: 0, toRelativeIn: relIn(store) });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("hierarchy");
    expect(!r.ok && r.message).toContain("nginx");
  });

  it("자손을 데리고 가도 그 자손의 엣지까지 본다", async () => {
    // `llm-path` 안의 `apigw` 는 `svcs -> apigw` 를 갖는다 → llm-path 를 svcs 로 옮기면 포함 관계.
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "llm-path", parentId: "svcs", toRelativeIn: relIn(store) });
    expect(!r.ok && r.reason).toBe("hierarchy");
  });

  it("서브트리 **내부** 엣지는 관계가 바뀌지 않으므로 거부하지 않는다", async () => {
    // llm-path 안의 `apigw -> lambda` 는 둘 다 이동 대상이라 서로의 관계가 그대로다.
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "llm-path", parentId: null, toRelativeIn: relIn(store) });
    expect(r.ok).toBe(true);
  });

  it("정의역 검사가 먼저다 — 잘못된 index 는 hierarchy 보다 앞서 걸린다", async () => {
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "svcs", index: -1, toRelativeIn: relIn(store) });
    expect(!r.ok && r.reason).toBe("index");
  });
});
