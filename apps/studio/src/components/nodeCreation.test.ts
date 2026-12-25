/**
 * 팔레트 노드 생성의 순수 계약(§1.3) + `node.add` 가 스토어를 통과하는지.
 *
 * 이 경로에서 틀리면 **다음 로드에서 문서가 깨진다** — 중복 id 는 스키마 위반이고, 좌표를
 * 부모 상대로 안 바꾸면 컨테이너 안에 만든 노드가 화면 밖으로 날아간다(R10).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { BASIC_ITEMS, planNodeCreation, resolvePaletteItem, uniqueNodeId } from "./nodeCreation.js";
import { containerAt } from "./insertionIndex.js";
import { planCreationBake } from "./freeMove.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}

const rectOf = (store: Awaited<ReturnType<typeof loadedStore>>, id: string) =>
  store.getState().scene!.nodes.find((n) => n.id === id)!.rect;

describe("uniqueNodeId", () => {
  it("안 쓰인 이름은 그대로", () => {
    expect(uniqueNodeId("node", new Set())).toBe("node");
  });

  it("충돌하면 -2, -3 … 으로 비켜간다", () => {
    expect(uniqueNodeId("node", new Set(["node"]))).toBe("node-2");
    expect(uniqueNodeId("node", new Set(["node", "node-2", "node-3"]))).toBe("node-4");
  });
});

describe("containerAt", () => {
  it("컨테이너 안쪽 점은 가장 안쪽 컨테이너를 준다", async () => {
    const store = await loadedStore();
    const svcs = rectOf(store, "svcs");
    const center = { x: svcs.x + svcs.w / 2, y: svcs.y + svcs.h / 2 };
    // svcs 는 app-server ⊂ cloud 안에 있다 — 가장 안쪽이 잡혀야 한다
    expect(containerAt(store.getState().scene, store.getState().model, center)).toBe("svcs");
  });

  it("아무 컨테이너 밖은 null — 최상위에 만든다", async () => {
    const store = await loadedStore();
    expect(containerAt(store.getState().scene, store.getState().model, { x: -9999, y: -9999 })).toBeNull();
  });

  it("접힌 컨테이너는 대상에서 빠진다 — 안 보이는 곳에 만들지 않는다", async () => {
    const store = await loadedStore();
    const before = containerAt(store.getState().scene, store.getState().model, centerOf(rectOf(store, "svcs")));
    expect(before).toBe("svcs");

    await store.toggleSessionCollapse("svcs");
    const after = containerAt(store.getState().scene, store.getState().model, centerOf(rectOf(store, "svcs")));
    expect(after).not.toBe("svcs");
    // 보이는 조상으로 떨어진다(최상위이거나 그 사이 컨테이너)
    expect(after === null || store.getState().scene!.nodes.some((n) => n.id === after && !n.hidden)).toBe(true);
  });

  it("scene 이 없으면 null", () => {
    expect(containerAt(null, null, { x: 0, y: 0 })).toBeNull();
  });

  // 정리 리뷰가 잡은 결함: `resolve` 는 `children.length > 0` 일 때만 `isContainer` 를 세우므로,
  // 그 플래그로 판정하면 **팔레트로 방금 만든 빈 컨테이너에 아무것도 넣을 수 없다**(실측: 항목 5개
  // 전부 isContainer=false, 160×84 리프 카드). 판정 기준은 "컨테이너를 선언했는가" 여야 한다.
  it("방금 만든 **빈** 컨테이너도 드롭 대상이다", async () => {
    const store = await loadedStore();
    const item = BASIC_ITEMS.find((i) => i.key === "container-free")!;
    await store.dispatch({ op: "node.add", parentId: null, node: item.make("box") });

    const s = store.getState();
    const box = s.scene!.nodes.find((n) => n.id === "box")!;
    // 전제 확인: scene 은 이걸 컨테이너로 안 본다(자식이 없으니 카드로 그린다 — 그건 옳다)
    expect(box.isContainer).toBe(false);
    // 그래도 드롭 대상이어야 한다
    expect(containerAt(s.scene, s.model, centerOf(box.rect))).toBe("box");

    // 실제로 자식이 들어가고, 그 순간부터 진짜 컨테이너가 된다
    await store.dispatch({ op: "node.add", parentId: "box", node: { id: "inner", label: "inner" } });
    const after = store.getState();
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(after.scene!.nodes.find((n) => n.id === "box")!.isContainer).toBe(true);
    expect(after.scene!.nodes.find((n) => n.id === "inner")!.parentId).toBe("box");
  });

  it("리프는 드롭 대상이 아니다 — children 을 선언하지 않았다", async () => {
    const store = await loadedStore();
    const s = store.getState();
    const crm = s.scene!.nodes.find((n) => n.id === "crm")!;
    expect(containerAt(s.scene, s.model, centerOf(crm.rect))).not.toBe("crm");
  });
});

const centerOf = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

describe("팔레트 항목 → node.add", () => {
  it("모든 기본 항목이 유효한 문서를 만든다 (진단 0)", async () => {
    for (const item of BASIC_ITEMS) {
      const store = await loadedStore();
      const id = uniqueNodeId(item.key, store.getState().model!.nodes);
      await store.dispatch({ op: "node.add", parentId: null, node: item.make(id) });

      const s = store.getState();
      expect(s.diagnostics.filter((d) => d.severity === "error"), item.key).toEqual([]);
      expect(s.scene!.nodes.some((n) => n.id === id), item.key).toBe(true);
      // 소스에도 최소침습으로 들어갔다(P1)
      expect(s.source, item.key).toContain(id);
    }
  });

  // 정책은 **플래너를 통과해서** 검증한다. 처음엔 여기서 op 를 손으로 조립했는데, 그러다 row
  // 컨테이너인 `svcs` 에 `position` 을 써 넣어 **정책이 막으려는 동작을 고정**했다(`dispatch` 는
  // validate 를 다시 안 돌리므로 W303 도 안 떠서 초록불이었다). 정리 리뷰가 잡은 구멍이다.
  it("자동배치(row) 부모에는 position 을 쓰지 않는다", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    const svcs = rectOf(store, "svcs");
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: { x: svcs.x + 40, y: svcs.y + 20 },
      toRelative: (p, a) => store.toRelativePositionIn(p, a),
    });
    const op = plan.ops[0]!;
    expect(op.op).toBe("node.add");
    if (op.op !== "node.add") return;
    expect(op.parentId).toBe("svcs"); // 드롭 지점의 가장 안쪽 컨테이너
    expect(op.node.position, "row 부모는 자식 좌표를 무시한다").toBeUndefined();
    // 좌표 대신 **삽입 인덱스**가 실린다(§39). x = svcs.x+40 = 312 는 첫 자식 중점 368 보다
    // 왼쪽이므로 맨 앞이다 — 예전엔 이 드롭이 무조건 끝에 붙었다.
    expect(op.index, "auto 부모에는 index 가 실려야 한다").toBe(0);
  });

  // §39 의 본론 — 드롭 위치가 **순서**로 반영되는가. 플래너 반환값만 보면 부족하다(index 를
  // 실어도 io/core 가 다른 자리에 넣을 수 있다). 재컴파일된 문서 순서까지 확인한다.
  it("자동배치(row) 부모에 드롭한 위치가 children 순서로 반영된다", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    // blog 중점과 wiki 중점 사이 → index 2. 절대 x 를 박지 않는다 — svcs 원점은 상위 배치가 정한다.
    const mag = rectOf(store, "blog");
    const lin = rectOf(store, "wiki");
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: { x: (mag.x + mag.w / 2 + lin.x + lin.w / 2) / 2, y: mag.y + 40 },
      toRelative: () => {
        throw new Error("auto 부모에서는 좌표 변환을 부르지 않아야 한다");
      },
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("node.add 여야 한다");
    expect(op.index).toBe(2);

    await store.dispatch(plan.ops);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // 문서 순서(SSOT)가 그 자리에 꽂혔다
    expect(s.model!.nodes.get("svcs")!.childIds).toEqual([
      "shop",
      "blog",
      plan.id,
      "wiki",
      "chat",
    ]);
    // 레이아웃도 그 순서로 재배치했다 — blog 오른쪽, wiki 왼쪽
    const made = s.scene!.nodes.find((n) => n.id === plan.id)!.rect;
    expect(made.x).toBeGreaterThan(s.scene!.nodes.find((n) => n.id === "blog")!.rect.x);
    expect(made.x).toBeLessThan(s.scene!.nodes.find((n) => n.id === "wiki")!.rect.x);
  });

  it("맨 앞 삽입도 실제로 맨 앞에 꽂힌다 — index 0 이 생략으로 새지 않는다", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    const first = rectOf(store, "shop");
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: { x: first.x - 1, y: first.y + 10 },
      toRelative: () => {
        throw new Error("auto 부모에서는 좌표 변환을 부르지 않아야 한다");
      },
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("node.add 여야 한다");
    expect(op.index).toBe(0);
    await store.dispatch(plan.ops);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("svcs")!.childIds[0]).toBe(plan.id);
  });

  it("드롭 지점이 NaN 이면 최상위에 만든다 — 근거 없는 부모를 고르지 않는다", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    expect(containerAt(scene, model, { x: Number.NaN, y: Number.NaN })).toBeNull();
  });

  it("자유배치 부모에는 부모 content-box 상대좌표를 쓴다 (R10)", async () => {
    const store = await loadedStore();
    // 자유배치 컨테이너를 하나 만들어 그 안에 드롭한다
    await store.dispatch({ op: "node.add", parentId: null, node: resolvePaletteItem("container-free")!.make("box") });
    const { model, scene } = store.getState();
    const box = scene!.nodes.find((n) => n.id === "box")!.rect;
    const at = { x: box.x + 30, y: box.y + 40 };
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at,
      toRelative: (p, a) => store.toRelativePositionIn(p, a),
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("node.add 여야 한다");
    expect(op.parentId).toBe("box");
    // 좌표와 index 는 배타적이다(§6 해결책 4) — free 부모는 좌표만 쓴다
    expect(op.index, "free 부모에는 index 를 싣지 않는다").toBeUndefined();
    // 부모 원점 + content offset 만큼 빠진 값이어야 한다 → 절대좌표보다 작다
    expect(op.node.position).toBeDefined();
    expect(op.node.position!.x).toBeLessThan(at.x);
    expect(op.node.position!.y).toBeLessThan(at.y);

    // App 과 같은 경로로 적용한다 — 생성은 조상 레벨의 형제를 굳힌다(#81). 굳히지 않으면 커진 `box`
    // 를 최상위 ELK 가 다시 놓아 드롭 지점이 통째로 어긋난다(컨테이너 간 엣지가 최상위 배치에
    // 반영된 뒤 실측 64px). 이 테스트가 보는 것은 R10 상대좌표 왕복이지 bake 생략 경로가 아니다.
    const bake = planCreationBake({
      model,
      scene,
      writable: store.getState().writableNodes,
      parentId: plan.parentId,
      toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
    });
    await store.dispatch([...bake.ops, ...plan.ops]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const made = s.scene!.nodes.find((n) => n.id === plan.id)!;
    expect(made.parentId).toBe("box");
    // 레이아웃이 되돌린 절대좌표가 드롭 지점과 일치해야 한다(free 는 좌표를 그대로 쓴다)
    expect(Math.abs(made.rect.x - at.x)).toBeLessThan(2);
    expect(Math.abs(made.rect.y - at.y)).toBeLessThan(2);
  });

  // 위 케이스는 픽스처(padding 기본 16)를 쓰고 부등호(`< 2`)로 단정해서, 문서가 padding 을 주면
  // 좌표가 통째로 어긋나는 결함(백로그 #35)을 못 잡았다. 같은 왕복을 `defaults.layout.padding: 40`
  // 에서 **정수 일치**로 단정한다. 기존 케이스는 16 경로 감시용으로 그대로 둔다.
  it("자유배치 부모 좌표가 문서 defaults.layout.padding 을 반영한다 (R10 · #35)", async () => {
    const source = `version: 1
meta: {title: pad}
defaults:
  layout: {padding: 40}
nodes:
  - id: box
    label: box
    variant: container
    position: {x: 100, y: 100}
    children: []
`;
    // 컨테이너를 **핀한다** — 핀하지 않으면 자식이 들어와 크기가 바뀔 때 루트 ELK 가 다시 돌아
    // 오라클이 padding 과 무관한 이유로 흔들린다.
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    const { model, scene } = store.getState();
    const box = scene!.nodes.find((n) => n.id === "box")!.rect;
    const at = { x: box.x + 45, y: box.y + 75 };

    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at,
      toRelative: (p, a) => store.toRelativePositionIn(p, a),
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("node.add 여야 한다");
    expect(op.parentId).toBe("box");
    // contentOffset = (40, 28+40=68) → 상대좌표 (45−40, 75−68) = (5, 7)
    // 결함이 있던 동안(하드코딩 16) 이 값은 (29, 31) 이었다
    expect(op.node.position).toEqual({ x: 5, y: 7 });

    await store.dispatch(plan.ops);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // 레이아웃이 되돌린 절대좌표가 드롭 지점과 **정확히** 일치해야 한다
    const made = s.scene!.nodes.find((n) => n.id === plan.id)!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at);
  });

  it("좌표가 없으면(뷰포트 중심 미확보) position 없이 만든다 — ELK 가 배치한다", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: null,
      toRelative: () => {
        throw new Error("좌표가 없으면 변환을 부르지 않아야 한다");
      },
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("node.add 여야 한다");
    expect(op.parentId).toBeNull();
    expect(op.node.position).toBeUndefined();
    expect(op.index, "최상위는 인덱스 해석이 아니다").toBeUndefined();
  });

  it("resolvePaletteItem — 없는 key 는 null", () => {
    expect(resolvePaletteItem("nope")).toBeNull();
    expect(resolvePaletteItem("leaf")?.key).toBe("leaf");
  });

  it("중복 id 를 만들지 않는다 — 같은 항목을 두 번 만들면 -2 가 붙는다", async () => {
    const store = await loadedStore();
    const first = uniqueNodeId("leaf", store.getState().model!.nodes);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: first, label: first } });
    const second = uniqueNodeId("leaf", store.getState().model!.nodes);
    expect(second).not.toBe(first);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: second, label: second } });
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("undo 로 생성이 되돌아간다", async () => {
    const store = await loadedStore();
    const before = store.getState().source;
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "temp", label: "temp" } });
    expect(store.getState().source).not.toBe(before);
    await store.undo();
    expect(store.getState().source).toBe(before);
    expect(store.getState().scene!.nodes.some((n) => n.id === "temp")).toBe(false);
  });
});
