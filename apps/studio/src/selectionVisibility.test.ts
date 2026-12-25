/**
 * §2.2 소스 → 캔버스 선택이 **화면에 없는 것을 고르지 않는다**는 계약.
 *
 * 캔버스 클릭은 보이는 것만 고를 수 있어 이 불변식이 공짜였는데, 소스 캐럿은 접힌 자손·숨은
 * 노드의 정의에도 놓일 수 있어 깨진다(실측: 조감도 뷰에서 접힌 `svcs` 의 자손 `shop` 줄을
 * 클릭하면 상태바만 "노드 1개 선택" 이고 링·인스펙터·핸들이 전부 없었다).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "./store/editorStore.js";
import {
  ancestorChain,
  applyClick,
  edgeIdsOf,
  nodeIdsOf,
  pruneSelection,
  visibleTarget,
  type SelectionTarget,
} from "./selectionVisibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}

describe("ancestorChain", () => {
  it("가까운 부모부터 루트 순으로 준다", async () => {
    const { doc } = (await loadedStore()).getState();
    expect(ancestorChain(doc!.nodes, "shop")).toEqual(["svcs", "app-server", "cloud"]);
  });

  it("최상위 노드는 빈 배열, 없는 id 도 빈 배열", async () => {
    const { doc } = (await loadedStore()).getState();
    expect(ancestorChain(doc!.nodes, "cloud")).toEqual([]);
    expect(ancestorChain(doc!.nodes, "nope")).toEqual([]);
  });
});

describe("visibleTarget", () => {
  it("보이는 노드는 그대로 통과한다", async () => {
    const { doc, scene } = (await loadedStore()).getState();
    expect(visibleTarget(doc, scene, { kind: "node", id: "crm" })).toEqual({ kind: "node", id: "crm" });
  });

  it("접힌 컨테이너의 자손은 그 컨테이너로 대체된다", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview"); // collapse: [llm-path, svcs]
    const { doc, scene } = store.getState();
    // 전제: shop 는 이 뷰에서 캔버스에 없다
    expect(scene!.nodes.some((n) => n.id === "shop" && !n.hidden)).toBe(false);
    expect(visibleTarget(doc, scene, { kind: "node", id: "shop" })).toEqual({ kind: "node", id: "svcs" });
  });

  it("여러 단계 위로도 올라간다 — 가장 가까운 보이는 조상", async () => {
    const store = await loadedStore();
    await store.toggleSessionCollapse("app-server"); // svcs 의 부모를 접는다 → svcs 도 안 보인다
    const { doc, scene } = store.getState();
    expect(scene!.nodes.some((n) => n.id === "svcs" && !n.hidden)).toBe(false);
    expect(visibleTarget(doc, scene, { kind: "node", id: "shop" })).toEqual({ kind: "node", id: "app-server" });
  });

  // 승격만 된 엣지는 **원본 id 를 유지**한다(실측: overview 뷰에서 `svcs->apigw~0` 이 그대로
  // 남고 from/to 만 `svcs->llm-path` 로 바뀐다) — 그래서 직접 찾히고 대체가 필요 없다.
  it("승격된 엣지는 id 가 그대로라 직접 통과한다", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview"); // collapse: [llm-path, svcs]
    const { doc, scene } = store.getState();
    const promoted = scene!.edges.find((e) => e.to === "llm-path")!;
    expect(promoted.id).toBe("svcs->apigw~0"); // 승격 전 이름 그대로
    expect(visibleTarget(doc, scene, { kind: "edge", id: promoted.id })).toEqual({
      kind: "edge",
      id: promoted.id,
    });
  });

  // 두 엣지가 같은 컨테이너로 승격되면 하나로 병합된다(R8 §4.4, ×N 뱃지) — 이때만 원본 id 가
  // scene 에서 사라지므로 `sources` 로 대리자를 찾아야 한다. 픽스처에는 이 조합이 없어 합성한다.
  it("병합된 엣지는 원본을 담은 가시 엣지로 대체된다", async () => {
    const merging = [
      "version: 1",
      "kinds: {call: {label: call}}",
      "nodes:",
      "  - {id: outside}",
      "  - id: box",
      "    collapsed: true",
      "    children: [{id: in1}, {id: in2}]",
      "edges:",
      '  - "outside -> in1 : call"',
      '  - "outside -> in2 : call"',
      "",
    ].join("\n");
    const store = createEditorStore(new MemoryFilePort("m.yaml", merging));
    await store.load(merging);
    const { doc, scene } = store.getState();
    expect(scene, "합성 문서가 유효해야 한다").not.toBeNull();
    const merged = scene!.edges.find((e) => e.mergedCount > 1);
    expect(merged, "두 엣지가 box 로 승격돼 병합돼야 한다").toBeDefined();
    const lost = merged!.sources.find((s) => s !== merged!.id)!;
    expect(scene!.edges.some((e) => e.id === lost)).toBe(false); // 원본은 scene 에 없다
    expect(visibleTarget(doc, scene, { kind: "edge", id: lost })).toEqual({ kind: "edge", id: merged!.id });
  });

  // 접힌 컨테이너 **안쪽** 엣지는 승격도 병합도 아니라 통째로 사라진다 — 같은 종류의 대리자가
  // 없으므로 선택 해제다(컨테이너 노드를 고르면 엣지 클릭에 노드 인스펙터가 뜨는 비약이 된다).
  it("접힌 컨테이너 내부 엣지는 대리자가 없어 선택 해제", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview");
    const { doc, scene } = store.getState();
    const inner = "apigw->lambda~0"; // llm-path 내부 — 접히면 사라진다
    expect(scene!.edges.some((e) => e.id === inner || e.sources.includes(inner))).toBe(false);
    expect(visibleTarget(doc, scene, { kind: "edge", id: inner })).toBeNull();
  });

  it("대리자가 없으면 선택 해제 — 없는 id·null·scene 없음", async () => {
    const { doc, scene } = (await loadedStore()).getState();
    expect(visibleTarget(doc, scene, { kind: "node", id: "ghost" })).toBeNull();
    expect(visibleTarget(doc, scene, { kind: "edge", id: "ghost->nope~0" })).toBeNull();
    expect(visibleTarget(doc, scene, null)).toBeNull();
    expect(visibleTarget(doc, null, { kind: "node", id: "crm" })).toBeNull();
  });
});

// ── 다중 선택 (백로그: 다중 선택) ────────────────────────────────────
//
// 위의 `visibleTarget` 과 아래 `pruneSelection` 은 **방향이 반대**다. 저쪽은 소스 캐럿이 가리킨
// 정의를 화면의 대리자로 **승격**하고, 이쪽은 이미 고른 것 중 화면에 없는 것을 **버린다**.
// 다중 선택을 만들 때 저쪽에 그냥 map 하고 싶어지는데 그러면 N→1 로 뭉개진다 — 아래 첫 테스트가
// 그 붕괴를 실측으로 박는다.

const nodeT = (id: string): SelectionTarget => ({ kind: "node", id });
const edgeT = (id: string): SelectionTarget => ({ kind: "edge", id });

describe("pruneSelection — 필터이지 승격이 아니다", () => {
  it("접힌 컨테이너의 자식 넷은 **0개**로 걸러진다 (승격했다면 1개가 된다)", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview"); // collapse: [llm-path, svcs]
    const { scene, doc } = store.getState();
    const kids = [nodeT("shop"), nodeT("blog"), nodeT("wiki"), nodeT("chat")];

    const promoted = kids.map((k) => visibleTarget(doc, scene, k));
    expect(new Set(promoted.map((p) => p?.id)).size).toBe(1);
    expect(promoted[0]?.id).toBe("svcs");

    expect(pruneSelection(scene, kids)).toEqual([]);
  });

  it("보이는 것만 남기고 **순서를 지킨다**", async () => {
    const store = await loadedStore();
    const kept = pruneSelection(store.getState().scene, [
      nodeT("crm"),
      nodeT("nope"),
      nodeT("rds"),
      nodeT("nginx"),
    ]);
    expect(nodeIdsOf(kept)).toEqual(["crm", "rds", "nginx"]);
  });

  it("같은 대상이 두 번 들어와도 한 번만 센다", async () => {
    const store = await loadedStore();
    expect(pruneSelection(store.getState().scene, [nodeT("crm"), nodeT("crm")])).toEqual([nodeT("crm")]);
  });

  it("노드와 엣지를 섞어도 각자 자기 목록으로 판정한다", async () => {
    const store = await loadedStore();
    const scene = store.getState().scene!;
    const anEdge = scene.edges.find((e) => !e.hidden)!.id;
    const kept = pruneSelection(scene, [nodeT("crm"), edgeT(anEdge), edgeT("nope->nope~0")]);
    expect(nodeIdsOf(kept)).toEqual(["crm"]);
    expect(edgeIdsOf(kept)).toEqual([anEdge]);
  });

  it("scene 이 없으면 아무것도 선택되지 않는다", () => {
    expect(pruneSelection(null, [nodeT("crm")])).toEqual([]);
  });

  it("**엣지에도 가드가 걸린다** — 예전에는 엣지만 무가드였다", async () => {
    // 픽스처에는 이 조건이 없어(모든 문서 엣지가 자기 id 로 씬에 있다) 목적에 맞는 문서를 만든다.
    // 평행 엣지는 화면에서 선 하나로 **병합**되므로 대표가 아닌 원본 id 는 씬에 없다(실측).
    const src = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - "a -> b"\n  - "a -> b"\n';
    const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
    await store.load(src);
    const scene = store.getState().scene!;
    expect(scene.edges.map((e) => e.id)).toEqual(["a->b~0"]);
    expect(scene.edges[0]!.sources).toEqual(["a->b~0", "a->b~1"]);

    // 문서에는 있지만 화면에는 자기 이름으로 없는 id — 선택으로 남으면 유령이다.
    expect(pruneSelection(scene, [edgeT("a->b~1")])).toEqual([]);
    expect(pruneSelection(scene, [edgeT("a->b~0")])).toEqual([edgeT("a->b~0")]);
  });
});

describe("applyClick — §3.1 Shift 는 토글이다", () => {
  it("평클릭은 교체", () => {
    expect(applyClick([nodeT("a"), nodeT("b")], nodeT("c"), false)).toEqual([nodeT("c")]);
  });

  it("Shift 클릭은 없으면 추가", () => {
    expect(applyClick([nodeT("a")], nodeT("b"), true)).toEqual([nodeT("a"), nodeT("b")]);
  });

  it("Shift 클릭은 **있으면 제거** — 잘못 고른 것을 같은 제스처로 물린다", () => {
    expect(applyClick([nodeT("a"), nodeT("b"), nodeT("c")], nodeT("b"), true)).toEqual([
      nodeT("a"),
      nodeT("c"),
    ]);
  });

  it("같은 id 라도 kind 가 다르면 다른 대상이다", () => {
    expect(applyClick([nodeT("x")], edgeT("x"), true)).toEqual([nodeT("x"), edgeT("x")]);
  });

  it("마지막 하나를 Shift 로 빼면 빈 선택이 된다", () => {
    expect(applyClick([nodeT("a")], nodeT("a"), true)).toEqual([]);
  });

  it("**빈 캔버스 클릭(null)은 선택 해제** — Shift 여부와 무관하다", () => {
    // 이 분기를 호출부에만 두었을 때 빈 캔버스를 누르면 앱이 백지가 됐다(실브라우저 실측).
    expect(applyClick([nodeT("a"), nodeT("b")], null, false)).toEqual([]);
    expect(applyClick([nodeT("a")], null, true)).toEqual([]);
  });
});
