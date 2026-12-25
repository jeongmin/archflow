/**
 * 아웃라인 트리 모델(03-ux §1.3 탭B) — 행 목록 · 드롭 구간 · 드롭 해석 · 엣지 목록.
 *
 * 트리 DnD 에서 가장 조용히 틀리는 곳은 **삽입 인덱스**다. `node.move` 의 index 는 제거 후 리스트
 * 기준인데(core 가 remove → insert), 행 인덱스를 그대로 실으면 같은 부모 안에서 아래로 옮길 때 한 칸
 * 앞에 꽂힌다. 캔버스는 `insertionAt` 의 `exclude` 로 그것을 구조적으로 막았고(#42), 트리도 같은
 * 성질을 가져야 한다 — 그래서 여기서 스윕으로 잠근다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import type { NodeId } from "@archflow/core";
import { createEditorStore } from "../store/editorStore.js";
import { allContainers, edgeRows, outlineRows, resolveDrop, withAncestorsExpanded, zoneAt } from "./outline.js";
import { planReparent } from "./reparent.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}
type Store = Awaited<ReturnType<typeof loadedStore>>;
const st = (s: Store) => s.getState();
const rowsOf = (s: Store, expanded?: ReadonlySet<NodeId>) =>
  outlineRows({
    model: st(s).model,
    scene: st(s).scene,
    expanded: expanded ?? allContainers(st(s).model),
    manualHidden: st(s).viewState.hidden,
  });

describe("outlineRows", () => {
  it("문서 계층을 DFS 부모 선행 순서로 평탄화한다", async () => {
    const store = await loadedStore();
    const rows = rowsOf(store);
    const ids = rows.map((r) => r.id);
    // 부모가 자식보다 먼저 나온다
    const model = st(store).model!;
    for (const r of rows) {
      const p = model.nodes.get(r.id)!.parentId;
      if (p !== null) expect(ids.indexOf(p), r.id).toBeLessThan(ids.indexOf(r.id));
    }
    // 문서의 모든 노드가 있다(전부 펼친 상태)
    expect(rows.length).toBe(model.nodes.size);
  });

  it("depth 는 조상 수와 같다", async () => {
    const store = await loadedStore();
    const model = st(store).model!;
    for (const r of rowsOf(store)) {
      let d = 0;
      for (let p = model.nodes.get(r.id)!.parentId; p !== null; p = model.nodes.get(p)!.parentId) d++;
      expect(d, r.id).toBe(r.depth);
    }
  });

  it("접힌 컨테이너의 자손은 빠진다 — 그리고 **손자까지** 빠진다", async () => {
    const store = await loadedStore();
    const all = allContainers(st(store).model);
    const collapsed = new Set(all);
    collapsed.delete("cloud"); // cloud ⊃ app-server ⊃ svcs
    const ids = rowsOf(store, collapsed).map((r) => r.id);
    expect(ids).toContain("cloud");
    expect(ids).not.toContain("app-server");
    expect(ids).not.toContain("svcs");
  });

  it("**빈 컨테이너도 컨테이너다** — 선언(children 키)으로 판정한다", async () => {
    const store = await loadedStore();
    await store.dispatch([{ op: "node.add", parentId: null, node: { id: "empty-box", children: [] } }]);
    const row = rowsOf(store).find((r) => r.id === "empty-box");
    expect(row?.container).toBe(true); // scene.isContainer 로 판정하면 false 가 된다
    expect(row?.childCount).toBe(0);
  });

  it("라벨 생략 시 id 를 쓴다 · 아이콘은 씬이 해석한 값이다", async () => {
    const store = await loadedStore();
    const rows = rowsOf(store);
    const scene = st(store).scene!;
    for (const r of rows) {
      const sn = scene.nodes.find((n) => n.id === r.id)!;
      expect(r.label, r.id).toBe(st(store).model!.nodes.get(r.id)!.def.label ?? r.id);
      if (sn.icon !== undefined && sn.icon !== "") expect(r.icon, r.id).toBe(sn.icon);
    }
  });

  it("수동 숨김이 `manuallyHidden` 과 `hidden` 을 함께 세운다 — 자손은 hidden 만", async () => {
    const store = await loadedStore();
    await store.toggleHidden("svcs");
    const rows = rowsOf(store);
    const svcs = rows.find((r) => r.id === "svcs")!;
    expect(svcs.manuallyHidden).toBe(true);
    expect(svcs.hidden).toBe(true);
    const child = st(store).model!.nodes.get("svcs")!.childIds[0]!;
    const childRow = rows.find((r) => r.id === child)!;
    // 자손은 함께 숨지만 **직접 지목된 것은 아니다** — 눈 아이콘은 지목 여부를 보여야 한다
    expect(childRow.hidden).toBe(true);
    expect(childRow.manuallyHidden).toBe(false);
  });

  it("모델이 없으면 빈 목록", () => {
    expect(outlineRows({ model: null, scene: null, expanded: new Set() })).toEqual([]);
  });

  /**
   * 문서 `collapsed: true` 컨테이너의 자손은 **씬에 아예 없다** — layout 이 rect 을 만들지 않아
   * `compileNodes` 가 `SceneNode` 를 생략한다. 픽스처에는 이 조건이 없어서(전부 `collapsed: false`)
   * 골든이 침묵했고, `hidden: sn?.hidden ?? false` 가 "보임" 으로 답해 **캔버스에 없는 노드가 있는
   * 노드와 똑같이** 그려졌다. 리뷰가 실측으로 잡은 것이다.
   */
  it("씬에 없는 노드(문서 접힘 자손)는 `hidden` 이다 — 기본값 '보임' 은 거짓말이었다", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    label: Box",
      "    position: [900, 600]",
      "    collapsed: true",
      "    children:",
      "      - {id: inner, label: Inner, position: [40, 30]}",
      "  - {id: other, label: Other, position: [40, 40]}",
      "",
    ].join("\n");
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
    await store.load(src);
    // 전제: 씬에 inner 가 없다
    expect(st(store).scene!.nodes.map((n) => n.id)).not.toContain("inner");
    const rows = rowsOf(store);
    expect(rows.map((r) => r.id)).toContain("inner"); // 행은 있다(트리 확장은 캔버스 접힘과 독립)
    expect(rows.find((r) => r.id === "inner")!.hidden, "씬에 없다 = 그려지지 않는다").toBe(true);
    expect(rows.find((r) => r.id === "other")!.hidden).toBe(false);
  });

  it("문서 접힘 자손을 다른 부모로 옮기면 좌표가 **재해석되지 않는다** — 916px 점프 회귀", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    label: Box",
      "    position: [900, 600]",
      "    collapsed: true",
      "    children:",
      "      - {id: inner, label: Inner, position: [40, 30]}",
      "  - {id: other, label: Other, position: [40, 40]}",
      "",
    ].join("\n");
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
    await store.load(src);
    const target = resolveDrop({ model: st(store).model, dragId: "inner", rowId: null, zone: "into" })!;
    const plan = planReparent({
      model: st(store).model,
      nodeId: "inner",
      parentId: target.parentId,
      index: target.index,
      anchor: null, // 씬 rect 이 없으므로 아웃라인이 주는 값
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    // 낡은 `{x:40,y:30}` 이 남으면 최상위 (40,30) 으로 읽혀 `other`(40,40) 위에 겹친다
    expect(st(store).model!.nodes.get("inner")!.def.position).toBeUndefined();
    const inner = st(store).scene!.nodes.find((n) => n.id === "inner")!.rect;
    const other = st(store).scene!.nodes.find((n) => n.id === "other")!.rect;
    expect(inner.x === other.x && inner.y === other.y, "두 노드가 같은 자리에 겹치지 않는다").toBe(false);
  });
});

describe("제자리 드롭은 op 를 내지 않는다 (undo 오염 방지)", () => {
  it("같은 부모의 원래 자리에 놓으면 `noop` 으로 거부된다", async () => {
    const store = await loadedStore();
    const kids = st(store).model!.nodes.get("svcs")!.childIds;
    const first = kids[0]!;
    const second = kids[1]!;
    // 첫 자식을 **다음 형제의 before** 에 = 원래 자리
    const t1 = resolveDrop({ model: st(store).model, dragId: first, rowId: second, zone: "before" })!;
    const p1 = planReparent({
      model: st(store).model,
      nodeId: first,
      parentId: t1.parentId,
      index: t1.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(p1.ok).toBe(false);
    expect(!p1.ok && p1.reason).toBe("noop");

    // 마지막 자식을 그 부모의 `into`(= 끝) 에 = 원래 자리
    const last = kids[kids.length - 1]!;
    const t2 = resolveDrop({ model: st(store).model, dragId: last, rowId: "svcs", zone: "into" })!;
    const p2 = planReparent({
      model: st(store).model,
      nodeId: last,
      parentId: t2.parentId,
      index: t2.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(!p2.ok && p2.reason).toBe("noop");
  });

  it("실제로 움직이는 드롭은 거부되지 않는다 — 과잉 차단 회귀 방지", async () => {
    const store = await loadedStore();
    const kids = st(store).model!.nodes.get("svcs")!.childIds;
    const t = resolveDrop({ model: st(store).model, dragId: kids[0]!, rowId: kids[2]!, zone: "after" })!;
    const p = planReparent({
      model: st(store).model,
      nodeId: kids[0]!,
      parentId: t.parentId,
      index: t.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(p.ok).toBe(true);
  });

  it("스토어를 통과해도 히스토리가 더러워지지 않는다", async () => {
    const store = await loadedStore();
    expect(st(store).canUndo).toBe(false);
    const kids = st(store).model!.nodes.get("svcs")!.childIds;
    const t = resolveDrop({ model: st(store).model, dragId: kids[0]!, rowId: kids[1]!, zone: "before" })!;
    const p = planReparent({
      model: st(store).model,
      nodeId: kids[0]!,
      parentId: t.parentId,
      index: t.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    if (p.ok) await store.dispatch(p.ops); // 거부됐으면 아무 일도 안 한다
    expect(st(store).canUndo, "제자리 드롭 후에도 undo 할 것이 없다").toBe(false);
    expect(st(store).dirty).toBe(false);
  });
});

describe("수동 숨김이 모델과 대조된다", () => {
  it("숨긴 노드가 문서에서 사라지면 집합에서도 빠진다 — 되돌릴 수 없는 카운터가 남지 않게", async () => {
    const store = await loadedStore();
    await store.toggleHidden("chat");
    expect(st(store).viewState.hidden?.has("chat")).toBe(true);
    // 그 노드를 문서에서 지운다 — 아웃라인에 행이 없어지므로 눈 아이콘으로 되돌릴 수 없다
    await store.dispatch({ op: "node.remove", id: "chat" });
    expect(st(store).viewState.hidden?.has("chat"), "고아 id 가 남으면 상태바가 영구히 `숨김 1`").toBe(false);
    expect(st(store).viewState.hidden?.size).toBe(0);
  });

  it("undo 로 노드가 사라져도 마찬가지다", async () => {
    const store = await loadedStore();
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "temp", label: "T" } });
    await store.toggleHidden("temp");
    expect(st(store).viewState.hidden?.size).toBe(1);
    await store.undo();
    expect(st(store).viewState.hidden?.size).toBe(0);
  });

  it("살아 있는 id 는 건드리지 않는다 — 관계없는 편집이 숨김을 풀어 버리면 안 된다", async () => {
    const store = await loadedStore();
    await store.toggleHidden("chat");
    await store.dispatch({ op: "node.set", id: "crm", field: "label", value: "crm2" });
    expect(st(store).viewState.hidden?.has("chat")).toBe(true);
  });
});

describe("zoneAt", () => {
  it("컨테이너는 25/50/25 로 나뉜다", () => {
    const o = { canAcceptInto: true, suppressAfter: false };
    expect(zoneAt(0.1, o)).toBe("before");
    expect(zoneAt(0.5, o)).toBe("into");
    expect(zoneAt(0.9, o)).toBe("after");
  });

  it("리프는 '안' 이 없어 위/아래 절반으로 접힌다", () => {
    const o = { canAcceptInto: false, suppressAfter: false };
    expect(zoneAt(0.4, o)).toBe("before");
    expect(zoneAt(0.6, o)).toBe("after");
    expect(zoneAt(0.5, o)).toBe("after"); // 경계는 아래쪽
  });

  it("펼쳐진 컨테이너의 아래 띠는 `into` 로 흡수된다 — 예고와 결과가 갈리지 않게", () => {
    expect(zoneAt(0.9, { canAcceptInto: true, suppressAfter: true })).toBe("into");
    expect(zoneAt(0.1, { canAcceptInto: true, suppressAfter: true })).toBe("before"); // 위 띠는 그대로
  });
});

describe("resolveDrop", () => {
  it("`into` = 그 컨테이너의 끝", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const n = model!.nodes.get("svcs")!.childIds.length;
    expect(resolveDrop({ model, dragId: "nginx", rowId: "svcs", zone: "into" })).toEqual({ parentId: "svcs", index: n });
  });

  it("`before`/`after` = 대상의 형제 자리", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const kids = model!.nodes.get("svcs")!.childIds;
    const second = kids[1]!;
    expect(resolveDrop({ model, dragId: "nginx", rowId: second, zone: "before" })).toEqual({ parentId: "svcs", index: 1 });
    expect(resolveDrop({ model, dragId: "nginx", rowId: second, zone: "after" })).toEqual({ parentId: "svcs", index: 2 });
  });

  it("**인덱스는 끌고 있는 노드를 뺀 뒤 센다** — 같은 부모 안 이동에서 한 칸 앞에 꽂히지 않게", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const kids = model!.nodes.get("svcs")!.childIds; // [a, b, c, d]
    const a = kids[0]!;
    const c = kids[2]!;
    // a 를 c 뒤로 — 제거 후 리스트는 [b, c, d] 이므로 c 뒤 = 2
    expect(resolveDrop({ model, dragId: a, rowId: c, zone: "after" })).toEqual({ parentId: "svcs", index: 2 });
    // 제거를 잊으면 3 이 되어 d 뒤에 꽂힌다 — 그 실수를 이 값이 잡는다
  });

  it("같은 부모 안 모든 (드래그, 대상, 구간) 조합에서 index 가 0…형제수 정수다", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const kids = model!.nodes.get("svcs")!.childIds;
    for (const drag of kids) {
      for (const row of kids) {
        for (const zone of ["before", "after"] as const) {
          const r = resolveDrop({ model, dragId: drag, rowId: row, zone });
          if (r === null) continue; // 자기 자신 위 — 거부가 정답이다
          expect(Number.isInteger(r.index), `${drag}/${row}/${zone}`).toBe(true);
          expect(r.index, `${drag}/${row}/${zone}`).toBeGreaterThanOrEqual(0);
          expect(r.index, `${drag}/${row}/${zone}`).toBeLessThanOrEqual(kids.length - 1);
        }
      }
    }
  });

  it("자기 자신·자기 자손 안으로는 거부한다 (사이클)", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    expect(resolveDrop({ model, dragId: "cloud", rowId: "cloud", zone: "into" })).toBeNull();
    expect(resolveDrop({ model, dragId: "cloud", rowId: "app-server", zone: "into" })).toBeNull();
    expect(resolveDrop({ model, dragId: "cloud", rowId: "svcs", zone: "into" })).toBeNull();
    // 자손의 형제 자리도 부모가 자기 서브트리 안이라 거부
    expect(resolveDrop({ model, dragId: "cloud", rowId: "svcs", zone: "before" })).toBeNull();
  });

  it("자기 행의 위/아래 띠는 거부한다 — 끝으로 옮기는 것으로 해석하면 의도하지 않은 순서 변경이다", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    expect(resolveDrop({ model, dragId: "nginx", rowId: "nginx", zone: "before" })).toBeNull();
    expect(resolveDrop({ model, dragId: "nginx", rowId: "nginx", zone: "after" })).toBeNull();
  });

  it("빈 영역(rowId null) = 최상위 끝, 자기를 뺀 개수", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const roots = model!.rootIds;
    expect(resolveDrop({ model, dragId: "nginx", rowId: null, zone: "into" })).toEqual({
      parentId: null,
      index: roots.length, // nginx 는 최상위가 아니라 빠지지 않는다
    });
    expect(resolveDrop({ model, dragId: roots[0]!, rowId: null, zone: "into" })).toEqual({
      parentId: null,
      index: roots.length - 1, // 최상위였으므로 빠진다
    });
  });

  it("최상위 형제 자리도 해석한다", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const roots = model!.rootIds;
    expect(resolveDrop({ model, dragId: "nginx", rowId: roots[1]!, zone: "before" })).toEqual({ parentId: null, index: 1 });
  });
});

describe("resolveDrop → planReparent → 스토어 (경로 전체)", () => {
  it("컨테이너 안으로 끌어다 놓으면 문서가 그대로 바뀐다", async () => {
    const store = await loadedStore();
    const target = resolveDrop({ model: st(store).model, dragId: "nginx", rowId: "llm-path", zone: "into" });
    expect(target).not.toBeNull();
    const plan = planReparent({
      model: st(store).model,
      nodeId: "nginx",
      parentId: target!.parentId,
      index: target!.index,
      toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    const model = st(store).model!;
    expect(model.nodes.get("nginx")!.parentId).toBe("llm-path");
    expect(model.nodes.get("llm-path")!.childIds.at(-1)).toBe("nginx");
    expect(st(store).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("같은 부모 안에서 아래로 옮기면 **정확히 그 자리**로 간다 — off-by-one 이 없다", async () => {
    const store = await loadedStore();
    const kids0 = [...st(store).model!.nodes.get("svcs")!.childIds];
    const drag = kids0[0]!;
    const target = resolveDrop({ model: st(store).model, dragId: drag, rowId: kids0[2]!, zone: "after" });
    const plan = planReparent({
      model: st(store).model,
      nodeId: drag,
      parentId: target!.parentId,
      index: target!.index,
      toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    // [a,b,c,d] 에서 a 를 c 뒤로 → [b,c,a,d]
    expect(st(store).model!.nodes.get("svcs")!.childIds).toEqual([kids0[1], kids0[2], drag, kids0[3]]);
  });
});

describe("edgeRows", () => {
  it("문서의 **모든** 엣지가 행이 된다 — 씬으로 만들면 병합·승격으로 사라진다", async () => {
    const store = await loadedStore();
    const rows = edgeRows(st(store).model, st(store).scene);
    expect(rows.length).toBe(st(store).model!.edges.length);
    expect(rows.length).toBeGreaterThan(st(store).scene!.edges.length - 1); // 최소한 씬보다 적지 않다
  });

  it("from → to · kind · 색을 담는다", async () => {
    const store = await loadedStore();
    const row = edgeRows(st(store).model, st(store).scene).find((r) => r.kind === "auth")!;
    expect(row.from.length).toBeGreaterThan(0);
    expect(row.to.length).toBeGreaterThan(0);
    expect(row.color).toBe("#c0392b"); // 픽스처의 auth 색
  });

  it("접힘으로 승격·병합되면 `visible: false` 가 된다 — 목록에는 남고 흐려진다", async () => {
    const store = await loadedStore();
    const before = edgeRows(st(store).model, st(store).scene);
    expect(before.filter((r) => !r.visible).length).toBe(0);
    await store.toggleSessionCollapse("llm-path"); // apigw·lambda·bedrock 이 승격된다
    const after = edgeRows(st(store).model, st(store).scene);
    expect(after.length).toBe(before.length); // 행 수는 그대로
    expect(after.filter((r) => !r.visible).length).toBeGreaterThan(0);
  });

  it("수동 숨김은 엣지를 **보이는 조상으로 승격**시킨다 — 반대쪽 끝이 그 조상 밖일 때", async () => {
    const store = await loadedStore();
    // `vpn`(최상위) → `sso`(app-server ⊂ cloud). sso 을 숨기면 app-server 로 승격되고
    // vpn 은 그 밖이라 포함 관계가 아니다 → 살아남는다.
    await store.toggleHidden("sso");
    const rows = edgeRows(st(store).model, st(store).scene);
    const fromCircle = rows.filter((r) => r.from === "vpn" && r.to === "sso");
    expect(fromCircle.length).toBeGreaterThan(0);
    expect(fromCircle.every((r) => r.visible)).toBe(true);
    // 실제로 승격됐다 — 씬 엣지의 가시 엔드포인트가 sso 이 아니다
    const scene = st(store).scene!;
    for (const r of fromCircle) expect(scene.edges.find((e) => e.id === r.id)?.to).not.toBe("sso");
  });

  it("승격 결과가 **포함 관계**면 엣지를 버린다 — 그리면 출발 박스를 관통한다 (R12/E211)", async () => {
    const store = await loadedStore();
    // `svcs -> rds : data` 에서 rds 를 숨기면 rds → cloud 로 승격되는데 svcs 가 그 **안**이다.
    // 그 선은 "자기를 담고 있는 상자로 가는 선" 이라 라우팅이 정의되지 않는다(E211 이 금지하는 것).
    await store.toggleHidden("rds");
    const rows = edgeRows(st(store).model, st(store).scene);
    const toRds = rows.filter((r) => r.to === "rds");
    expect(toRds.length).toBeGreaterThan(0);
    expect(toRds.every((r) => !r.visible), "포함 관계 승격은 씬에서 빠진다").toBe(true);
    // 씬에 조상↔자손 엣지가 하나도 없어야 한다 — 이 불변식이 회귀를 잡는다
    const model = st(store).model!;
    const isAnc = (a: string, b: string): boolean => {
      for (let p = model.nodes.get(b)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
        if (p === a) return true;
      }
      return false;
    };
    for (const e of st(store).scene!.edges) {
      expect(isAnc(e.from, e.to) || isAnc(e.to, e.from), `${e.from}→${e.to}`).toBe(false);
    }
  });

  it("승격할 조상이 없으면(최상위 노드 숨김) 씬에서 빠져 `visible: false` 가 된다", async () => {
    const store = await loadedStore();
    const root = st(store).model!.rootIds.find((id) => edgeRows(st(store).model, st(store).scene).some((r) => r.from === id || r.to === id))!;
    await store.toggleHidden(root);
    const rows = edgeRows(st(store).model, st(store).scene);
    const touching = rows.filter((r) => r.from === root || r.to === root);
    expect(touching.length).toBeGreaterThan(0);
    expect(touching.every((r) => !r.visible)).toBe(true);
  });

  it("모델이 없으면 빈 목록", () => {
    expect(edgeRows(null, null)).toEqual([]);
  });
});

describe("withAncestorsExpanded", () => {
  it("선택된 노드의 조상을 전부 펼친다", async () => {
    const store = await loadedStore();
    const next = withAncestorsExpanded(st(store).model, new Set(), "svcs");
    expect(next.has("cloud")).toBe(true);
    expect(next.has("app-server")).toBe(true);
    expect(next.has("svcs")).toBe(false); // 자기 자신은 펼칠 필요가 없다
  });

  it("이미 다 펼쳐져 있으면 **같은 참조**를 준다 — 불필요한 리렌더를 만들지 않는다", async () => {
    const store = await loadedStore();
    const cur = allContainers(st(store).model);
    expect(withAncestorsExpanded(st(store).model, cur, "svcs")).toBe(cur);
  });

  it("최상위 노드는 펼칠 조상이 없다", async () => {
    const store = await loadedStore();
    const cur: ReadonlySet<NodeId> = new Set();
    expect(withAncestorsExpanded(st(store).model, cur, st(store).model!.rootIds[0]!)).toBe(cur);
  });
});

describe("allContainers", () => {
  it("컨테이너를 **선언한** 노드 전부(빈 것 포함)", async () => {
    const store = await loadedStore();
    const set = allContainers(st(store).model);
    expect(set.has("svcs")).toBe(true);
    expect(set.has("nginx")).toBe(false);
    expect(set.size).toBeGreaterThan(2);
  });
});
