import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { hashValue, validate, type NodeDef } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

/** 소스 → 검증된 doc (의미 비교용). */
function parseAndValidate(source: string) {
  return validate(parseDocument(source).data).doc;
}

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolvePath(here, "../../../../fixtures/platform.arch.yaml");
const fixtureSource = readFileSync(fixturePath, "utf-8");

function makeStore(): EditorStore {
  const port = new MemoryFilePort("platform.arch.yaml", fixtureSource);
  return createEditorStore(port);
}

describe("createEditorStore", () => {
  it("load 는 fixture 를 파싱해 진단 없이 Scene 을 만든다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const state = store.getState();
    expect(state.doc).not.toBeNull();
    expect(state.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(state.scene).not.toBeNull();
    expect(state.rf?.nodes.length).toBeGreaterThan(0);
    expect(state.dirty).toBe(false);
  });

  it("dispatch(node.set) → undo → redo 는 core.hashValue 기준으로 원래 doc 으로 복귀한다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const originalHash = hashValue(store.getState().doc);

    await store.dispatch({ op: "node.set", id: "crm", field: "position", value: { x: 999, y: 111 } });
    const afterDispatch = store.getState();
    expect(afterDispatch.dirty).toBe(true);
    expect(afterDispatch.canUndo).toBe(true);
    const dispatchedHash = hashValue(afterDispatch.doc);
    expect(dispatchedHash).not.toBe(originalHash);

    await store.undo();
    const afterUndo = store.getState();
    expect(hashValue(afterUndo.doc)).toBe(originalHash);
    expect(afterUndo.dirty).toBe(false);
    expect(afterUndo.canRedo).toBe(true);

    await store.redo();
    const afterRedo = store.getState();
    expect(hashValue(afterRedo.doc)).toBe(dispatchedHash);
    expect(afterRedo.dirty).toBe(true);
  });

  it("dirty 상태에서 externalChange 가 오면 conflict 상태로 전이하고 로컬 편집을 보존한다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "crm", field: "sublabel", value: "changed-locally" });
    const localSource = store.getState().source;
    expect(store.getState().dirty).toBe(true);

    const diskSource = fixtureSource.replace("CRM (FastAPI)", "CRM (FastAPI) v2");
    await store.externalChange(diskSource);
    const state = store.getState();
    expect(state.conflict).not.toBeNull();
    expect(state.conflict?.diskSource).toBe(diskSource);
    expect(state.source).toBe(localSource); // 택일 전까지는 로컬 유지
  });

  it("dirty 아닐 때 externalChange 는 자동 리로드되고 conflict 가 생기지 않는다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const diskSource = fixtureSource.replace("CRM (FastAPI)", "CRM (FastAPI) v2");

    await store.externalChange(diskSource);
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toBe(diskSource);
    expect(state.dirty).toBe(false);
  });

  it("resolveConflict('disk') 는 디스크 버전을 불러오고 conflict 를 해제한다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "crm", field: "sublabel", value: "changed-locally" });
    const diskSource = fixtureSource.replace("CRM (FastAPI)", "CRM (FastAPI) v2");
    await store.externalChange(diskSource);
    expect(store.getState().conflict).not.toBeNull();

    await store.resolveConflict("disk");
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toBe(diskSource);
    expect(state.dirty).toBe(false);
  });

  it("resolveConflict('mine') 은 로컬 편집을 유지한 채 conflict 만 해제한다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "crm", field: "sublabel", value: "changed-locally" });
    const localSource = store.getState().source;
    const diskSource = fixtureSource.replace("CRM (FastAPI)", "CRM (FastAPI) v2");
    await store.externalChange(diskSource);

    await store.resolveConflict("mine");
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toBe(localSource);
    expect(state.dirty).toBe(true);
  });

  it("resolveConflict('coords') 는 디스크 구조를 취하되 로컬 position 은 재적용한다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "crm", field: "position", value: { x: 321, y: 654 } });
    const diskSource = fixtureSource.replace("CRM (FastAPI)", "CRM (FastAPI) v2 (disk)");
    await store.externalChange(diskSource);

    await store.resolveConflict("coords");
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toContain("CRM (FastAPI) v2 (disk)"); // disk 구조 채택
    const crm = findNode(state.doc!.nodes, "crm");
    expect(crm?.position).toEqual({ x: 321, y: 654 }); // 로컬 좌표는 보존
    expect(state.coordsDropped).toBeNull(); // 부모가 그대로면 버린 것이 없다
  });

  /**
   * 좌표는 **부모 content-box 상대**라(01-schema §4.1) 부모가 달라지면 같은 숫자가 다른 자리를
   * 뜻한다. 그래서 병합은 부모가 같은 노드에만 얹는다 — 안 그러면 노드가 엉뚱한 곳으로 가는데
   * **진단이 0건**이라 아무도 모른다. 캔버스 재부모화(`planReparent`)는 이미 같은 이유로 좌표를
   * 지우거나 다시 잰다. 병합만 그 판례를 우회하고 있었다.
   */
  describe("resolveConflict('coords') — 부모가 바뀐 좌표는 버린다", () => {
    const SRC = [
      "version: 1",
      "nodes:",
      "  - id: zone-a",
      "    children:",
      "      - {id: n1}",
      "      - {id: n2}",
      "  - id: zone-b",
      "    children: []",
      "",
    ].join("\n");
    /** 에이전트가 `n2` 를 `zone-b` 로 옮긴 파일. `n1` 은 그대로 둔다. */
    const MOVED = [
      "version: 1",
      "nodes:",
      "  - id: zone-a",
      "    children:",
      "      - {id: n1}",
      "  - id: zone-b",
      "    children:",
      "      - {id: n2}",
      "",
    ].join("\n");

    async function merged() {
      const store = createEditorStore(new MemoryFilePort("t.arch.yaml", SRC));
      await store.load(SRC);
      // 드래그+bake 가 만드는 모양 — 한 배열에 형제 둘의 좌표.
      await store.dispatch([
        { op: "node.set", id: "n1", field: "position", value: { x: 10, y: 10 } },
        { op: "node.set", id: "n2", field: "position", value: { x: 40, y: 40 } },
      ]);
      await store.externalChange(MOVED);
      await store.resolveConflict("coords");
      return store.getState();
    }

    it("부모가 그대로인 노드의 좌표는 얹는다", async () => {
      const state = await merged();
      expect(findNode(state.doc!.nodes, "n1")?.position).toEqual({ x: 10, y: 10 });
    });

    it("부모가 바뀐 노드의 좌표는 얹지 않는다 — 옛 부모 프레임의 값이다", async () => {
      const state = await merged();
      expect(findNode(state.doc!.nodes, "n2")?.position).toBeUndefined();
    });

    it("버린 개수를 알린다 — 사용자는 '좌표 유지' 를 골랐으므로 말해야 한다", async () => {
      const state = await merged();
      expect(state.coordsDropped?.count).toBe(1);
    });

    it("auto 부모로 옮겨졌으면 죽은 좌표(W303)를 만들지 않는다", async () => {
      const toAuto = [
        "version: 1",
        "nodes:",
        "  - id: zone-a",
        "    children:",
        "      - {id: n1}",
        "  - id: stack",
        "    layout: {mode: column}",
        "    children:",
        "      - {id: n2}",
        "",
      ].join("\n");
      const store = createEditorStore(new MemoryFilePort("t.arch.yaml", SRC));
      await store.load(SRC);
      await store.dispatch({ op: "node.set", id: "n2", field: "position", value: { x: 40, y: 40 } });
      await store.externalChange(toAuto);
      await store.resolveConflict("coords");
      const state = store.getState();
      expect(findNode(state.doc!.nodes, "n2")?.position).toBeUndefined();
      expect(state.diagnostics.filter((d) => d.code === "W303")).toHaveLength(0);
    });
  });

  it("reload-then-undo 는 conflict 상태로 전이하고 자동저장을 정지한다(R32)", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const diskSource = fixtureSource.replace("CRM (FastAPI)", "CRM (FastAPI) v2");
    await store.externalChange(diskSource); // 자동 리로드(dirty 아니었으므로)
    expect(store.getState().source).toBe(diskSource);

    await store.undo();
    const state = store.getState();
    expect(state.source).toBe(fixtureSource);
    expect(state.conflict).not.toBeNull();
    expect(state.autoSaveSuspended).toBe(true);
  });

  it("setActiveView 는 doc 을 바꾸지 않고(dirty 없음) Scene 투영만 바꾼다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    // **`전체` 를 기준선으로 명시한다.** 픽스처에 `auth-view … default: true` 가 있어서 `load` 는
    // 그 뷰로 연다(#75, 01-schema §218) — 예전엔 아무도 `default` 를 읽지 않아 이 테스트가 "열면
    // dim 없음" 을 공짜로 얻었다. 그건 이 테스트의 주제가 아니라 그때의 결함이었다.
    await store.setActiveView(null);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    expect(before.scene?.nodes.some((n) => n.dimmed)).toBe(false);

    await store.setActiveView("auth-view");
    const after = store.getState();
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.dirty).toBe(false);
    expect(after.viewState.activeViewId).toBe("auth-view");
    expect(after.scene?.nodes.some((n) => n.dimmed)).toBe(true);
  });

  it("previewNodeDrag 는 rf 노드를 즉시 이동하고 엣지를 재라우팅하되 doc/source/히스토리는 불변", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    const rdsBefore = before.rf?.nodes.find((n) => n.id === "rds");
    const edgeBefore = before.rf?.edges.find((e) => e.source === "rds" || e.target === "rds");
    expect(rdsBefore).toBeDefined();
    expect(edgeBefore).toBeDefined();
    if (!rdsBefore || !edgeBefore) return;

    store.previewNodeDrag("rds", { x: rdsBefore.position.x + 200, y: rdsBefore.position.y + 80 });

    const after = store.getState();
    const rdsAfter = after.rf?.nodes.find((n) => n.id === "rds");
    expect(rdsAfter?.position).toEqual({ x: rdsBefore.position.x + 200, y: rdsBefore.position.y + 80 });
    const edgeAfter = after.rf?.edges.find((e) => e.id === edgeBefore.id);
    expect(edgeAfter?.data?.svgPath).not.toBe(edgeBefore.data?.svgPath); // 선이 실시간으로 따라온다
    // 미리보기는 문서·소스·히스토리를 건드리지 않는다
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.source).toBe(before.source);
    expect(after.dirty).toBe(false);
    expect(after.canUndo).toBe(false);
  });

  it("previewNodeDrag 컨테이너 드래그는 자손 전체가 같은 델타로 추종한다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const containerBefore = before.rf?.nodes.find((n) => n.id === "crm-server");
    const childBefore = before.rf?.nodes.find((n) => n.id === "crm");
    const outsideBefore = before.rf?.nodes.find((n) => n.id === "user");
    expect(containerBefore && childBefore && outsideBefore).toBeTruthy();
    if (!containerBefore || !childBefore || !outsideBefore) return;

    store.previewNodeDrag("crm-server", { x: containerBefore.position.x + 60, y: containerBefore.position.y - 30 });

    const after = store.getState();
    const childAfter = after.rf?.nodes.find((n) => n.id === "crm");
    const outsideAfter = after.rf?.nodes.find((n) => n.id === "user");
    expect(childAfter?.position).toEqual({ x: childBefore.position.x + 60, y: childBefore.position.y - 30 });
    expect(outsideAfter?.position).toEqual(outsideBefore.position); // 서브트리 밖은 불변
  });

  /**
   * **엔드포인트가 고정된 엣지를 쓴다**(#65). `user`·`vpn` 은 픽스처에 `position` 이 있다.
   * `crm->rds` 로는 이 테스트가 성립하지 않는다 — `crm` 은 자리를 ELK 가 정하므로 씬이 절대
   * waypoints 를 **무시한다**(01-schema §450 `"waypoints 무시됨"` · W308). 그 무시는 아래 별도
   * 테스트가 고정한다.
   */
  it("previewEdgeWaypoints 는 해당 엣지만 재라우팅하고 doc/source/히스토리는 불변", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    const edgeBefore = before.rf?.edges.find((e) => e.id === "user->vpn~0");
    expect(edgeBefore).toBeDefined();
    if (!edgeBefore) return;

    store.previewEdgeWaypoints("user->vpn~0", [{ x: 500, y: 900 }]);

    const after = store.getState();
    const edgeAfter = after.rf?.edges.find((e) => e.id === "user->vpn~0");
    expect(edgeAfter?.data?.svgPath).not.toBe(edgeBefore.data?.svgPath);
    expect(edgeAfter?.data?.points.some((p) => p.x === 500 && p.y === 900)).toBe(true);
    expect(edgeAfter?.data?.waypoints).toEqual([{ x: 500, y: 900 }]);
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.source).toBe(before.source);
    expect(after.canUndo).toBe(false);
  });

  it("edge.set waypoints 커밋 — 문자열 엣지가 객체로 승격되고 undo 로 원복된다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const sourceBefore = store.getState().source;

    await store.dispatch({
      op: "edge.set",
      id: "user->vpn~0",
      field: "waypoints",
      value: [{ x: 500, y: 900 }],
    });
    const after = store.getState();
    expect(after.source).toContain("waypoints");
    expect(after.source).toContain("{x: 500, y: 900}");
    const edge = after.rf?.edges.find((e) => e.id === "user->vpn~0");
    expect(edge?.data?.points.some((p) => p.x === 500 && p.y === 900)).toBe(true);
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    await store.undo();
    /**
     * **바이트까지 복원된다**(#74). 예전에는 승격→강등 정규화를 거쳐 `"user -> vpn       : access"` 로
     * 돌아왔고(손으로 맞춘 컬럼 정렬이 사라졌다) 이 테스트가 그 손실을 고정하고 있었다. 이제
     * patch undo 는 편집 직전 소스 텍스트를 되돌리므로 정렬까지 그대로다.
     */
    const undone = store.getState();
    expect(undone.source).not.toContain("waypoints");
    expect(undone.source).toBe(sourceBefore);
    expect(hashValue(undone.doc)).toBe(hashValue(parseAndValidate(sourceBefore)));
  });

  // io 가 소스 손상을 감지해 던지면 doc 만 갱신되어 doc↔source 가 어긋나면 안 된다 —
  // 이후 모든 편집·저장이 잘못된 소스를 기준으로 돌기 때문이다.
  it("소스 패치가 실패하면 doc·source·히스토리를 모두 건드리지 않는다", async () => {
    // views 가 시퀀스가 아닌 문서 — view.upsert 가 중복 키를 만들려다 io 가드에 막힌다.
    const source = `version: 1
nodes:
  - {id: a, label: A}
views: {}
`;
    const port = new MemoryFilePort("t.arch.yaml", source);
    const store = createEditorStore(port);
    await store.load(source);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);

    await store.dispatch({ op: "view.upsert", view: { id: "v1", label: "V" } });

    const after = store.getState();
    expect(after.source).toBe(before.source); // 소스 불변
    expect(hashValue(after.doc)).toBe(beforeHash); // doc 도 불변 (원자성)
    expect(after.canUndo).toBe(false); // 히스토리도 안 쌓임
    expect(after.diagnostics.some((d) => d.code === "E999")).toBe(true); // 실패는 알린다
  });

  // NodeInspector 가 만드는 op 의 계약 — studio 에는 컴포넌트 테스트 인프라가 없어(vitest
  // environment: node) 인스펙터가 dispatch 하는 op 을 스토어 레벨에서 검증한다.
  describe("노드 인스펙터가 만드는 node.set (텍스트 필드)", () => {
    it("label 편집이 소스·doc 에 반영되고 undo 1회로 원복된다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const sourceBefore = store.getState().source;
      const hashBefore = hashValue(store.getState().doc);

      await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "웹 서버" });
      const after = store.getState();
      expect(after.source).toContain("웹 서버");
      expect(findNode(after.doc!.nodes, "nginx")?.label).toBe("웹 서버");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

      await store.undo();
      expect(store.getState().source).toBe(sourceBefore);
      expect(hashValue(store.getState().doc)).toBe(hashBefore);
    });

    it("빈 문자열은 필드 삭제로 커밋된다 (기본값 = 파일 최소화)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "sublabel", value: undefined });
      const after = store.getState();
      expect(findNode(after.doc!.nodes, "nginx")).not.toHaveProperty("sublabel");
      expect(parseAndValidate(after.source)?.nodes).toBeDefined();
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("endpoint 편집도 진단 없이 통과한다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "endpoint", value: ":8443" });
      const after = store.getState();
      expect(findNode(after.doc!.nodes, "nginx")?.endpoint).toBe(":8443");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    // 인스펙터는 텍스트 필드에 아무 문자열이나 받는다 — 예약 스칼라·특수문자가 소스를 깨거나
    // 타입이 바뀌지 않아야 한다(io 인용 계약에 의존).
    for (const value of ["true", "NULL", "no", "# 주석처럼", "a: b", "- 대시", "'인용'", "여러 줄\n두번째"]) {
      it(`label ${JSON.stringify(value)} 를 넣어도 문자열로 되살아난다`, async () => {
        const store = makeStore();
        await store.load(fixtureSource);
        await store.dispatch({ op: "node.set", id: "nginx", field: "label", value });
        const after = store.getState();
        expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(findNode(parseAndValidate(after.source)!.nodes, "nginx")?.label).toBe(value);
      });
    }

    // 인스펙터의 Enter 핸들러는 commit 후 blur() 를 부르고, blur() 는 focusout 을 **동기** 디스패치해
    // onBlur → commit 이 재진입한다. 재진입이 같은 op 을 또 보내면 히스토리가 2건이 되어 undo 1회가
    // 씹힌다 — core 의 node.set 은 값이 같아도 inverse 를 돌려주므로 스토어가 걸러주지 않는다.
    it("같은 값을 두 번 dispatch 하면 히스토리가 2건이 된다 (인스펙터가 재진입을 막아야 하는 이유)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "X" });
      await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "X" });
      await store.undo();
      // 첫 undo 로는 원복되지 않는다 — 두 번째 엔트리가 무효 엔트리다.
      expect(findNode(store.getState().doc!.nodes, "nginx")?.label).toBe("X");
      await store.undo();
      expect(findNode(store.getState().doc!.nodes, "nginx")?.label).toBe("nginx");
    });

    it("여러 필드를 한 배열로 커밋하면 undo 1회에 전부 원복된다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const hashBefore = hashValue(store.getState().doc);
      await store.dispatch([
        { op: "node.set", id: "nginx", field: "label", value: "L" },
        { op: "node.set", id: "nginx", field: "sublabel", value: "S" },
      ]);
      expect(store.getState().canUndo).toBe(true);
      await store.undo();
      expect(hashValue(store.getState().doc)).toBe(hashBefore);
    });
  });

  describe("노드 인스펙터가 만드는 node.set (variant·icon)", () => {
    it("variant 를 후보 집합 값으로 바꾸면 E204 없이 통과한다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "variant", value: "external" });
      const after = store.getState();
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      expect(findNode(after.doc!.nodes, "nginx")?.variant).toBe("external");
    });

    it("variant 를 default 로 되돌리면 필드가 삭제된다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "variant", value: undefined });
      const after = store.getState();
      expect(findNode(after.doc!.nodes, "nginx")).not.toHaveProperty("variant");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    // resolve 의 `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? n.id : undefined)` 때문에
    // "없음"(빈 문자열)과 "자동"(필드 삭제)은 실효 결과가 다르다 — 인스펙터가 두 상태를 구분하는 근거.
    it("icon 빈 문자열은 아이콘을 억제하고, 필드 삭제는 자동추론으로 복원한다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const iconOf = () => store.getState().scene?.nodes.find((n) => n.id === "nginx")?.icon;
      const auto = iconOf();
      expect(auto).toBeTruthy(); // nginx 는 id 로 자동추론된다

      await store.dispatch({ op: "node.set", id: "nginx", field: "icon", value: "" });
      expect(store.getState().source).toContain('icon: ""');
      expect(iconOf()).toBeUndefined(); // 억제

      await store.dispatch({ op: "node.set", id: "nginx", field: "icon", value: undefined });
      expect(iconOf()).toBe(auto); // 복원
    });

    it("icon 팩 키를 지정하면 실효 아이콘이 그 키가 된다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "icon", value: "aws/rds" });
      const after = store.getState();
      // 슬래시는 plain 스칼라로 유효하다 — 인용하지 않는다(#84). 픽스처의 `icon: rds` 와 같은 표기다.
      expect(after.source).toContain("icon: aws/rds");
      expect(after.scene?.nodes.find((n) => n.id === "nginx")?.icon).toBe("aws/rds");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });
  });

  describe("노드 인스펙터가 만드는 node.set (size·tags)", () => {
    it("size 를 지정하면 rect 와 부모 크기가 함께 바뀐다 — 진단 없이", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const rectOf = (id: string) => store.getState().scene?.nodes.find((n) => n.id === id)?.rect;
      const before = { ...rectOf("crm")! };
      const parentBefore = { ...rectOf("crm-server")! };

      await store.dispatch({ op: "node.set", id: "crm", field: "size", value: { w: 320, h: 180 } });
      const after = store.getState();
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      expect(rectOf("crm")).toMatchObject({ w: 320, h: 180 });
      expect(before.w).not.toBe(320); // 픽스처가 이미 그 크기였다면 이 테스트는 아무것도 증명하지 않는다
      // 자동 크기 컨테이너는 자식이 커지면 함께 커진다 — 인스펙터가 "레이아웃이 결정" 이라 말하는 근거
      expect(rectOf("crm-server")!.w).toBeGreaterThan(parentBefore.w);
    });

    // `normalizeSize` 가 "auto" 와 필드 부재를 똑같이 undefined 로 만드는 것이 인스펙터의 2상태 근거.
    it("size 를 'auto' 로 쓰는 것과 필드 삭제는 같은 rect 를 만든다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const rect = () => ({ ...store.getState().scene!.nodes.find((n) => n.id === "crm")!.rect });
      const autoRect = rect();

      await store.dispatch({ op: "node.set", id: "crm", field: "size", value: { w: 320, h: 180 } });
      expect(rect()).not.toMatchObject({ w: autoRect.w });

      await store.dispatch({ op: "node.set", id: "crm", field: "size", value: "auto" });
      expect(rect()).toMatchObject({ w: autoRect.w, h: autoRect.h });
      expect(nodeLine(store.getState().source, "crm")).toContain("size: auto");

      await store.dispatch({ op: "node.set", id: "crm", field: "size", value: undefined });
      expect(rect()).toMatchObject({ w: autoRect.w, h: autoRect.h });
      expect(nodeLine(store.getState().source, "crm")).not.toContain("size");
    });

    it("마지막 태그를 지우면 `tags: []` 가 아니라 필드가 사라진다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "crm", field: "tags", value: ["bedrock"] });
      expect(findNode(store.getState().doc!.nodes, "crm")?.tags).toEqual(["bedrock"]);

      // 인스펙터는 빈 배열을 필드 삭제로 투영한다(emptyAsAbsent) — 소스에 빈 시퀀스를 남기지 않는다.
      await store.dispatch({ op: "node.set", id: "crm", field: "tags", value: undefined });
      expect(findNode(store.getState().doc!.nodes, "crm")).not.toHaveProperty("tags");
      // 소스 전체가 아니라 **그 노드 줄**을 본다 — 픽스처의 뷰가 `match: {tags: [bedrock]}` 를 갖고 있다.
      expect(nodeLine(store.getState().source, "crm")).not.toContain("tags");
      expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("tags 는 뷰 투영에 영향을 준다 — 표시용 값이 아니다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      // 픽스처의 인증 뷰는 match.tags 로 노드를 고른다. 태그를 달면 그 뷰의 포커스에 들어온다.
      const view = store.getState().doc?.views?.find((v) => (v.match?.tags?.length ?? 0) > 0);
      expect(view).toBeDefined();
      const tag = view!.match!.tags![0]!;
      await store.setActiveView(view!.id);
      const dimmedBefore = store.getState().scene?.nodes.find((n) => n.id === "rds")?.dimmed;

      await store.dispatch({ op: "node.set", id: "rds", field: "tags", value: [tag] });
      const dimmedAfter = store.getState().scene?.nodes.find((n) => n.id === "rds")?.dimmed;
      expect(dimmedBefore).toBe(true);
      expect(dimmedAfter).toBe(false);
    });
  });

  describe("노드 인스펙터가 만드는 node.set (컨테이너 layout)", () => {
    /**
     * 이 테스트가 지키는 것: **인스펙터가 쓴 layout 은 다음 로드에서도 열린다.**
     *
     * `dispatch` 는 validate 를 다시 돌리지 않으므로 스키마 위반 값은 커밋 순간엔 조용하다. grid 를
     * cols 없이 쓰면 런타임은 기본 열 수로 그려주지만 재로드에서 E101+E104 가 나 scene 이 null 이
     * 되고, 그때는 값을 되돌려도 회복되지 않는다. 그래서 소스를 **다시 검증**해서 확인한다.
     */
    it("grid 로 전환하면 cols 가 함께 쓰여 재로드가 깨지지 않는다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const childCount = findNode(store.getState().doc!.nodes, "svcs")!.children!.length;
      const cols = Math.max(1, Math.ceil(Math.sqrt(childCount)));

      // 인스펙터의 mode 세그먼트가 만드는 op — grid 와 cols 를 한 번에 쓴다.
      await store.dispatch({ op: "node.set", id: "svcs", field: "layout", value: { mode: "grid", cols } });
      expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);

      // 재검증: 저장했다가 다시 열었을 때 error 가 없어야 한다.
      const reDiags = validate(parseDocument(store.getState().source).data).diagnostics;
      expect(reDiags.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("cols 없이 grid 를 쓰면 커밋 순간에 잡힌다 — 위 테스트가 막는 대상", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "svcs", field: "layout", value: { mode: "grid" } });
      // **예전에는 여기가 조용했다** — `dispatch` 가 문서를 재검증하지 않아 진단 0건이었고, 오류는
      // 저장하고 다시 열 때에야 나타났다(그때 `scene: null`). 지금은 커밋 순간에 뜬다(#54 조사).
      expect(store.getState().diagnostics.some((d) => d.severity === "error" && d.code === "E101")).toBe(true);
      // 소스를 다시 검증해도 같은 오류다 — 두 표현이 같은 말을 한다
      const reDiags = validate(parseDocument(store.getState().source).data).diagnostics;
      expect(reDiags.some((d) => d.severity === "error" && d.code === "E101")).toBe(true);
    });

    // node.set 은 최상위 키를 통째 교체한다 — mergeInto 없이 mode 만 쓰면 gap·padding 이 사라진다.
    it("mode 만 바꿔도 gap·padding 이 보존된다 (병합해서 넘기므로)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({
        op: "node.set",
        id: "svcs",
        field: "layout",
        value: { mode: "row", gap: 20, padding: 12 },
      });
      const before = findNode(store.getState().doc!.nodes, "svcs")!.layout;
      expect(before).toEqual({ mode: "row", gap: 20, padding: 12 });

      // 인스펙터는 mergeInto(layout, {mode:"column"}) 를 보낸다
      await store.dispatch({
        op: "node.set",
        id: "svcs",
        field: "layout",
        value: { ...before, mode: "column" },
      });
      expect(findNode(store.getState().doc!.nodes, "svcs")!.layout).toEqual({
        mode: "column",
        gap: 20,
        padding: 12,
      });
    });
  });

  describe("접기 — 문서 기본값 vs 세션 오버라이드", () => {
    const collapsedOf = (store: EditorStore, id: string) =>
      store.getState().scene?.nodes.find((n) => n.id === id)?.collapsed;

    it("문서 collapsed 를 켜면 화면이 접힌다 (세션 오버라이드가 없을 때)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      expect(collapsedOf(store, "svcs")).toBe(false);
      expect(store.collapseOrigin("svcs")).toBe("doc");

      await store.dispatch({ op: "node.set", id: "svcs", field: "collapsed", value: true });
      expect(collapsedOf(store, "svcs")).toBe(true);
    });

    /**
     * 세션 오버라이드는 우선순위 최상위다(R20 — "문서 기본값, 세션이 오버라이드"). 그래서 한 번
     * 토글한 노드는 문서 값을 고쳐도 화면이 안 바뀐다 — **이것이 의도된 동작**이고, 인스펙터는
     * 문서 편집의 부수효과로 세션 값을 지우지 않는다(펼쳐서 작업 중인 컨테이너가 닫히면 안 된다).
     */
    it("세션 오버라이드가 있으면 문서 값을 고쳐도 화면은 그대로다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.toggleSessionCollapse("svcs"); // 사용자가 캔버스에서 접었다
      expect(collapsedOf(store, "svcs")).toBe(true);
      expect(store.collapseOrigin("svcs")).toBe("session");

      // 문서 기본값을 "펼침" 으로 되돌려도 지금 화면은 접힌 채다
      await store.dispatch({ op: "node.set", id: "svcs", field: "collapsed", value: undefined });
      expect(collapsedOf(store, "svcs")).toBe(true);
      expect(store.collapseOrigin("svcs")).toBe("session");
    });

    it("세션 값을 버리면 문서 값이 다시 드러난다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "svcs", field: "collapsed", value: true });
      await store.toggleSessionCollapse("svcs"); // 세션에서 펼침
      expect(collapsedOf(store, "svcs")).toBe(false);

      await store.clearSessionCollapse("svcs");
      expect(collapsedOf(store, "svcs")).toBe(true); // 문서 값(접힘)으로 복귀
      expect(store.collapseOrigin("svcs")).toBe("doc");
    });

    it("세션 값 버리기는 문서를 건드리지 않는다 — dirty 도 히스토리도 없다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.toggleSessionCollapse("svcs");
      expect(store.getState().dirty).toBe(false);
      await store.clearSessionCollapse("svcs");
      expect(store.getState().dirty).toBe(false);
      expect(store.getState().canUndo).toBe(false);
    });

    // 픽스처가 `collapsed: false` 를 사람이 손으로 적어 뒀다 — 인스펙터의 `펼침` 재선택이 그 줄을
    // 지우면 안 된다. 투영(falseAsAbsent)을 양쪽에 적용하면 no-op 이 된다.
    it("문서에 명시된 `collapsed: false` 는 `펼침` 재선택으로 사라지지 않는다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const withFalse = findNodeWithCollapsedFalse(store.getState().doc!.nodes);
      expect(withFalse).not.toBeNull();
      expect(nodeLine(store.getState().source, withFalse!.id)).toBeDefined();
      // 인스펙터는 planCommit(falseAsAbsent, false, false) = null 이라 dispatch 자체를 하지 않는다.
      expect(findNode(store.getState().doc!.nodes, withFalse!.id)).toHaveProperty("collapsed", false);
    });
  });

  it("previewNodeResize 는 엣지를 새 경계로 재라우팅하되 doc/source/히스토리는 불변", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    const beforeSource = before.source;
    const rect = before.scene!.nodes.find((n) => n.id === "rds")!.rect;
    const edgeBefore = before.rf?.edges.find((e) => e.source === "rds" || e.target === "rds");
    expect(edgeBefore).toBeDefined();

    store.previewNodeResize("rds", { ...rect, w: rect.w + 180, h: rect.h + 90 });

    const after = store.getState();
    const rfNode = after.rf?.nodes.find((n) => n.id === "rds");
    expect(rfNode?.width).toBe(rect.w + 180);
    expect(rfNode?.height).toBe(rect.h + 90);
    // 선이 새 경계에 따라붙는다 — 이 미리보기가 존재하는 유일한 이유다(박스는 RF 가 늘려준다)
    const edgeAfter = after.rf?.edges.find((e) => e.id === edgeBefore!.id);
    expect(edgeAfter?.data?.svgPath).not.toBe(edgeBefore!.data?.svgPath);
    // 문서·소스·히스토리는 건드리지 않는다
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.source).toBe(beforeSource);
    expect(after.canUndo).toBe(false);
    expect(after.dirty).toBe(false);
  });

  it("previewNodeResize 는 원점 이동분만큼 자손을 함께 옮긴다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const rectOf = (id: string) => ({ ...store.getState().scene!.nodes.find((n) => n.id === id)!.rect });
    const box = rectOf("svcs");
    const kidBefore = rectOf("shop");

    // 좌상단 핸들 드래그: 원점이 -40,-20 이동하고 크기가 그만큼 늘어난다
    store.previewNodeResize("svcs", { x: box.x - 40, y: box.y - 20, w: box.w + 40, h: box.h + 20 });

    expect(rectOf("svcs")).toMatchObject({ x: box.x - 40, y: box.y - 20 });
    expect(rectOf("shop")).toMatchObject({ x: kidBefore.x - 40, y: kidBefore.y - 20 });
    // 자식 크기는 그대로 — 크기 변화를 자손에 배분하는 것은 레이아웃의 일이다(커밋 후)
    expect(rectOf("shop")).toMatchObject({ w: kidBefore.w, h: kidBefore.h });
  });

  describe("소스 텍스트 편집 (applySourceEdit, §2.1)", () => {
    it("유효한 편집은 doc·scene 을 교체하고 히스토리 1건을 만든다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const edited = fixtureSource.replace("CRM (FastAPI)", "CRM v2");

      const check = await store.applySourceEdit(edited);
      expect(check.ok).toBe(true);
      const s = store.getState();
      expect(s.source).toBe(edited);
      expect(findNode(s.doc!.nodes, "crm")?.sublabel).toBe("CRM v2");
      expect(s.scene?.nodes.find((n) => n.id === "crm")?.sublabel).toBe("CRM v2");
      expect(s.dirty).toBe(true);
      expect(s.canUndo).toBe(true);
    });

    it("소스 편집의 undo 는 평범한 되돌리기다 — reload 와 달리 충돌 배너를 만들지 않는다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.applySourceEdit(fixtureSource.replace("CRM (FastAPI)", "CRM v2"));

      await store.undo();
      const s = store.getState();
      expect(s.source).toBe(fixtureSource);
      expect(s.conflict).toBeNull(); // reload-undo 였다면 R32 로 충돌 상태가 됐을 것
      expect(s.autoSaveSuspended).toBe(false);
      expect(s.dirty).toBe(false);

      await store.redo();
      expect(store.getState().source).toContain("CRM v2");
    });

    // §2.1: 실패 시 캔버스는 마지막 유효 상태 유지. 우리 구현은 더 강하다 — 깨진 소스는
    // 스토어에 아예 들어오지 않는다(후보는 에디터에만). 저장이 못 여는 파일을 쓰지 않기 위해서다.
    it("깨진 YAML 은 스토어를 전혀 건드리지 않는다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const before = store.getState();

      const check = await store.applySourceEdit("nodes:\n  - {id: broken\n");
      expect(check.ok).toBe(false);
      expect(check.issues.some((i) => i.diagnostic.code === "E000")).toBe(true);
      expect(check.issues[0]?.span).not.toBeNull(); // 거터 마커용 위치가 있다

      const after = store.getState();
      expect(after.source).toBe(before.source);
      expect(after.doc).toBe(before.doc);
      expect(after.scene).toBe(before.scene);
      expect(after.canUndo).toBe(false);
      expect(after.diagnostics).toEqual(before.diagnostics); // 스토어 진단도 오염되지 않는다
    });

    it("스키마 위반(문법은 유효)도 커밋을 막고 경로가 span 으로 해석된다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      // 문법은 완벽하지만 미정의 variant — 커밋되면 다음 로드에서 파일을 못 연다(E204)
      const bad = fixtureSource.replace("variant: service", "variant: no-such-variant");

      const check = await store.applySourceEdit(bad);
      expect(check.ok).toBe(false);
      const issue = check.issues.find((i) => i.diagnostic.severity === "error");
      expect(issue).toBeDefined();
      expect(issue!.span).not.toBeNull();
      expect(bad.slice(issue!.span!.start, issue!.span!.end)).toContain("no-such-variant");
      expect(store.getState().source).toBe(fixtureSource); // 불변
    });

    it("주석만 고친 편집도 dirty 가 되고 저장할 수 있다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const commented = fixtureSource.replace("# AI 서비스", "# (수정) AI 서비스");

      const check = await store.applySourceEdit(commented);
      expect(check.ok).toBe(true);
      // docHash 는 동일하다(주석은 데이터가 아니다) — 소스 비교가 없으면 여기서 dirty=false 가 되어
      // 저장 유도가 안 되고, 외부 변경이 오면 이 편집이 조용히 덮인다.
      expect(store.getState().dirty).toBe(true);

      await store.save();
      expect(store.getState().dirty).toBe(false);
    });

    // §7.1 합류: 타이핑 burst 는 모델 히스토리에 `소스 편집` 1건이다 — 커밋은 400ms 마다 오지만
    // 2초 안의 연속 커밋은 forward 만 갱신해 합친다(에디터 밖 undo 가 조각이 아니라 burst 단위).
    it("연속 소스 편집은 한 히스토리 엔트리로 합쳐진다 (§7.1)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.applySourceEdit(fixtureSource.replace("CRM (FastAPI)", "CRM v2"));
      await store.applySourceEdit(fixtureSource.replace("CRM (FastAPI)", "CRM v23"));
      await store.applySourceEdit(fixtureSource.replace("CRM (FastAPI)", "CRM v234"));

      expect(store.getState().source).toContain("CRM v234");
      await store.undo(); // 한 번의 undo 로 burst 전체가 되감긴다
      expect(store.getState().source).toBe(fixtureSource);
      expect(store.getState().canUndo).toBe(false);
    });

    // 미커밋 후보(에디터에만 있는 타이핑)는 스토어가 모른다 — 패널이 알려줘야 외부 파일 변경이
    // 무경고 자동 리로드로 타이핑을 덮지 않는다(R32 의 대칭 구멍, 리뷰 실측).
    it("편집 후보가 있으면 외부 변경이 자동 리로드 대신 충돌 배너를 탄다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      expect(store.getState().dirty).toBe(false);

      store.setEditingCandidate(true); // 사용자가 패널에서 타이핑 중(아직 커밋 전)
      expect(store.getState().dirty).toBe(true);

      const diskSource = fixtureSource.replace("CRM (FastAPI)", "CRM (agent-edit)");
      await store.externalChange(diskSource);
      const s = store.getState();
      expect(s.conflict).not.toBeNull(); // 자동 리로드였다면 null + source 교체였을 것
      expect(s.source).toBe(fixtureSource); // 로컬 보존

      store.setEditingCandidate(false);
      expect(store.getState().dirty).toBe(false); // 후보 소멸 — 판정 원복(단, conflict 는 택일 대기)
    });

    it("값 동일 편집은 히스토리를 만들지 않는다", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const check = await store.applySourceEdit(fixtureSource);
      expect(check.ok).toBe(true);
      expect(store.getState().canUndo).toBe(false);
    });
  });

  it("save 는 FilePort 에 기록하고 dirty 를 해제한다", async () => {
    const port = new MemoryFilePort("platform.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "crm", field: "sublabel", value: "changed-locally" });
    expect(store.getState().dirty).toBe(true);

    await store.save();
    expect(store.getState().dirty).toBe(false);
    const written = await port.read();
    expect(written.content).toBe(store.getState().source);
  });
});

/**
 * 좌표 커밋이 **문서의** content-box 를 기준으로 하는가 (R10 · 02-boxmodel §40 · 백로그 #35).
 *
 * 픽스처를 쓰지 않고 인라인 소스를 쓴다 — 픽스처의 `defaults.layout` 은 `direction` 만 줘서
 * **padding 기본값이 아닌 문서를 한 번도 통과시키지 않는다**. 그 공백이 이 결함(studio 가 padding
 * 기본값 16을 하드코딩해 `defaults.layout.padding` 을 무시)을 초록불로 덮고 있었다.
 *
 * > [!warning] 테스트 이름의 `defaults.layout.padding` 문자열을 지우지 말 것
 * > 리포에 패키지 경계/상수 중복을 막는 자동 장치가 없다(dependency-cruiser·eslint-boundaries 미설치).
 * > 나중에 누가 "픽스처로 통일" 하면서 이 커버리지를 조용히 지우는 것을 막는 유일한 표식이다.
 *
 * 컨테이너는 **반드시 `position` 을 핀한다.** 핀하지 않으면 루트 레벨이 `placeFree` → ELK 를 타고,
 * 자식이 들어와 컨테이너 크기가 바뀌면 ELK 가 다시 돌아 **padding 과 무관한 이유로 오라클이 흔들린다**.
 * 그리고 컨테이너를 auto(row/column/grid)로 두면 layout 이 자식 좌표를 무시해 결함이 가려진다 —
 * free(=`layout.mode` 미지정)여야 좌표가 실제로 쓰인다.
 */
describe("좌표 커밋 — 부모 content-box 상대 (R10 · #35)", () => {
  const src = (padding: number | string | null) => `version: 1
meta: {title: pad}
${padding === null ? "" : `defaults:\n  layout: {padding: ${padding}}\n`}nodes:
  - id: box
    label: box
    variant: container
    position: {x: 100, y: 100}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
`;

  async function loaded(padding: number | string | null) {
    const source = src(padding);
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return { store, s };
  }

  const rect = (store: EditorStore, id: string) => store.getState().scene!.nodes.find((n) => n.id === id)!.rect;

  it("padding 미지정 — 왕복이 원래 좌표를 되돌린다", async () => {
    const { store } = await loaded(null);
    expect(rect(store, "kid")).toMatchObject({ x: 134, y: 172 }); // 100+24+10, 100+52+20 (padding 24)
    expect(store.toRelativePositionIn("box", { x: 134, y: 172 })).toEqual({ x: 10, y: 20 });
  });

  it("defaults.layout.padding: 40 — 왕복이 원래 좌표를 되돌린다", async () => {
    const { store } = await loaded(40);
    // layout 은 문서 padding 을 쓴다: offset (40, 28+40=68)
    expect(rect(store, "kid")).toMatchObject({ x: 150, y: 188 });
    // 미러가 16을 하드코딩하던 동안 이 값은 {34, 44} 였다 — 정확히 padding−16 만큼 어긋난다
    expect(store.toRelativePositionIn("box", { x: 150, y: 188 })).toEqual({ x: 10, y: 20 });
  });

  it("defaults.layout.padding 이 방향별 객체여도 축마다 옳다", async () => {
    const { store } = await loaded("{top: 40, left: 8}");
    // normalizePadding 은 미지정 축을 기본값 16으로 채운다 → offset (8, 28+40=68)
    expect(rect(store, "kid")).toMatchObject({ x: 118, y: 188 });
    // 하드코딩 16이던 동안 x 는 맞고 y 만 24 어긋났다({10, 44}) — 축별로 갈리는 결함이었다
    expect(store.toRelativePositionIn("box", { x: 118, y: 188 })).toEqual({ x: 10, y: 20 });
  });

  it("defaults.layout.padding: 40 — 좌표 커밋이 멱등이다 (노드가 튀지 않는다)", async () => {
    const { store } = await loaded(40);
    const before = rect(store, "kid");
    // 드래그가 제자리에서 끝난 것과 같다 — 현재 절대좌표를 그대로 커밋한다
    await store.dispatch({
      op: "node.set",
      id: "kid",
      field: "position",
      value: store.toRelativePositionIn("box", { x: before.x, y: before.y }),
    });
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // 결함이 있던 동안 (150,188) → (174,212) 로 +24,+24 튀었다
    expect(rect(store, "kid")).toMatchObject({ x: before.x, y: before.y });
  });

  it("최상위(parentId null)는 절대좌표 그대로 — 반올림만", async () => {
    const { store } = await loaded(40);
    expect(store.toRelativePositionIn(null, { x: 12.4, y: 34.6 })).toEqual({ x: 12, y: 35 });
  });

  it("sublabel 이 있는 컨테이너는 헤더 가산(+16)까지 반영한다", async () => {
    const source = `version: 1
meta: {title: pad}
defaults:
  layout: {padding: 40}
nodes:
  - id: box
    label: box
    sublabel: 보조
    variant: container
    position: {x: 100, y: 100}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
`;
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    // offset (40, 28+16+40 = 84)
    expect(rect(store, "kid")).toMatchObject({ x: 150, y: 204 });
    expect(store.toRelativePositionIn("box", { x: 150, y: 204 })).toEqual({ x: 10, y: 20 });
  });

  it("header.place: outside 는 헤더분을 예약하지 않는다", async () => {
    const source = `version: 1
meta: {title: pad}
defaults:
  layout: {padding: 40}
nodes:
  - id: box
    label: box
    sublabel: 보조
    variant: container
    header: {place: outside}
    position: {x: 100, y: 100}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
`;
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    // offset (40, 40) — sublabel 이 있어도 outside 면 헤더분 0
    expect(rect(store, "kid")).toMatchObject({ x: 150, y: 160 });
    expect(store.toRelativePositionIn("box", { x: 150, y: 160 })).toEqual({ x: 10, y: 20 });
  });
});

/**
 * 그 노드를 정의하는 소스 줄. 픽스처의 노드는 flow map 한 줄이라 필드 유무를 줄 단위로 볼 수 있다 —
 * 소스 전체에 `grep` 하면 뷰·다른 노드의 같은 키에 걸린다.
 */
function nodeLine(source: string, id: string): string {
  const line = source.split("\n").find((l) => l.includes(`id: ${id},`) || l.trim() === `- id: ${id}`);
  if (line === undefined) throw new Error(`노드 ${id} 의 정의 줄을 찾지 못했습니다`);
  return line;
}

/** `collapsed: false` 를 명시한 첫 노드 — 픽스처에 사람이 손으로 적어 둔 줄이 있다. */
function findNodeWithCollapsedFalse(nodes: readonly NodeDef[]): NodeDef | null {
  for (const n of nodes) {
    if (n.collapsed === false) return n;
    if (n.children) {
      const hit = findNodeWithCollapsedFalse(n.children);
      if (hit) return hit;
    }
  }
  return null;
}

function findNode(nodes: readonly NodeDef[], id: string): NodeDef | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children) {
      const hit = findNode(n.children, id);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * **패치 실패가 캔버스를 영구히 얼리지 않는다** (백로그 #11 조사에서 실측).
 *
 * 예전에는 실패한 패치의 E999 를 `this.diagnostics` 에 **누적**했는데, `recompute` 는 error 가
 * 하나라도 있으면 조기 반환하므로(§2.1) 그 뒤로 **성공한 모든 편집이 캔버스에 닿지 않았다** —
 * 문서·소스는 옳게 바뀌는데 화면만 멈춰 "편집이 먹지 않는 에디터" 가 된다. 탈출구는 소스 패널
 * 타이핑·리로드·파일 열기뿐이었다.
 */
describe("연산 실패는 문서 진단이 아니다 (#11)", () => {
  /** io 가 확실히 던지는 op — 소수 index 는 삽입점 계산에서 TypeError 다. */
  const failing = { op: "node.add", parentId: "svcs", node: { id: "boom" }, index: 0.5 } as const;

  it("실패한 패치 뒤에도 다음 편집이 캔버스에 닿는다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    expect(before.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    await store.dispatch(failing as never);
    const failed = store.getState();
    // 실패는 보인다
    expect(failed.diagnostics.some((d) => d.code === "E999")).toBe(true);
    // 그러나 doc·source 는 그대로다(원자성)
    expect(failed.source).toBe(before.source);
    expect(hashValue(failed.doc)).toBe(hashValue(before.doc));

    // 다음 편집은 성공하고 **캔버스가 갱신된다**
    await store.dispatch({ op: "node.set", id: "crm", field: "position", value: { x: 777, y: 333 } });
    const after = store.getState();
    expect(after.diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(after.scene).not.toBe(failed.scene); // 새 Scene 객체 = 재계산이 돌았다
    const crm = after.scene!.nodes.find((n) => n.id === "crm");
    expect(crm).toBeDefined();
    expect(hashValue(after.doc)).not.toBe(hashValue(before.doc));
  });

  it("실패한 그 순간에도 캔버스는 재계산된다 — 문서는 여전히 유효하다", () => {
    // 패치 실패는 doc·source 를 건드리지 않으므로 문서는 직전과 똑같이 유효하다. 그런데도 재계산을
    // 건너뛰면(= 연산 오류에 차단 자격을 주면) 화면이 이유 없이 멈춘 상태로 남는다.
    return (async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const before = store.getState().scene;
      await store.dispatch(failing as never);
      const after = store.getState();
      expect(after.diagnostics.some((d) => d.code === "E999")).toBe(true);
      expect(after.scene).not.toBeNull();
      expect(after.scene).not.toBe(before); // 재계산이 돌았다(같은 doc → 동등하지만 새 객체)
      expect(after.scene!.nodes.length).toBe(before!.nodes.length);
    })();
  });

  it("실패한 undo 도 스택을 지키고 다음 편집을 막지 않는다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "crm", field: "label", value: "O" });
    await store.dispatch(failing as never);
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(true);
    // 성공한 첫 편집은 되돌릴 수 있어야 한다
    await store.undo();
    const s = store.getState();
    expect(s.diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(s.doc!.nodes.flatMap((n) => n.children ?? []).find((n) => n.id === "crm")?.label)
      .not.toBe("O");
  });

  it("문서 오류는 여전히 차단한다 — 이 분리가 그 규칙을 약화시키지 않는다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const ok = store.getState().scene;
    // 미존재 노드를 가리키는 엣지 = E201(문서 오류)
    await store.applySourceEdit(fixtureSource.replace("edges:", "edges:\n  - \"nope -> crm\""));
    const s = store.getState();
    if (s.diagnostics.some((d) => d.severity === "error")) expect(s.scene).toBe(ok);
  });
});

/**
 * **무효 문서를 디스크에 쓰지 않는다** (백로그 #55). 예전에는 `save()` 에 가드가 없어서, 편집이
 * 문서를 무효로 만든 상태에서 저장하면 깨진 파일이 그대로 나가고 `dirty` 까지 풀렸다 — 다음에
 * 열면 `scene: null`. 판정은 소스 패널과 같은 규칙이다(기준선 대비 **새** 오류만 막는다).
 */
describe("save 유효성 가드 (#55)", () => {
  /** 디스크에 실제로 쓰인 바이트를 본다. */
  async function diskOf(port: MemoryFilePort): Promise<string> {
    return (await port.read()).content;
  }

  it("새 오류가 생긴 문서는 저장하지 않고 이유를 남긴다", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);

    // 연쇄 없이 노드만 지운다 → 끊긴 엣지로 E201 (삭제 UI 를 우회한 op)
    await store.dispatch({ op: "node.remove", id: "svcs" });
    expect(store.getState().diagnostics.some((d) => d.code === "E201")).toBe(true);

    await store.save();
    expect(await diskOf(port)).toBe(fixtureSource); // 디스크 불변
    expect(store.getState().dirty).toBe(true); // dirty 가 풀리지 않는다
    expect(store.getState().diagnostics.some((d) => d.code === "E999" && d.message.includes("Not saved"))).toBe(true);
  });

  it("정상 문서는 그대로 저장된다", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "crm", field: "label", value: "O" });
    await store.save();
    expect(await diskOf(port)).toContain("label: O");
    expect(store.getState().dirty).toBe(false);
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(false);
  });

  it("**이미 오류를 품은 파일**은 고치는 중에도 저장할 수 있다 — 전부 막으면 고칠 수가 없다", async () => {
    const broken = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> nope"\n';
    const port = new MemoryFilePort("f.arch.yaml", broken);
    const store = createEditorStore(port);
    await store.load(broken);
    expect(store.getState().diagnostics.some((d) => d.code === "E201")).toBe(true);

    // 오류와 무관한 편집(라벨 추가) 후 저장 — 통과해야 한다
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "A" });
    await store.save();
    expect(await diskOf(port)).toContain("label: A");
    expect(store.getState().dirty).toBe(false);
  });

  it("오류를 더 만들면 그때는 막는다", async () => {
    const broken = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> nope"\n';
    const port = new MemoryFilePort("f.arch.yaml", broken);
    const store = createEditorStore(port);
    await store.load(broken);
    await store.dispatch({ op: "edge.add", edge: { from: "a", to: "alsonope" } });
    await store.save();
    expect(await diskOf(port)).toBe(broken);
    expect(store.getState().dirty).toBe(true);
  });

  it("성공한 저장은 직전 **패치 실패** 메시지도 지운다 — 지난 시도의 잔상을 남기지 않는다", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    // io 가 거부하는 op(소수 index) → 문서·소스는 그대로, E999(패치 실패)만 남는다
    await store.dispatch({ op: "node.add", parentId: "svcs", node: { id: "boom" }, index: 0.5 } as never);
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(true);
    // 문서는 여전히 유효하므로 저장은 성공해야 하고, 그 순간 잔상이 사라져야 한다
    await store.save();
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(await diskOf(port)).toBe(fixtureSource);
  });

  it("실패한 저장의 메시지는 다음 시도에서 지워진다", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.remove", id: "svcs" });
    await store.save();
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(true);
    await store.undo(); // 되돌리면 문서가 다시 유효하다
    await store.save();
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(store.getState().dirty).toBe(false);
  });
});

/**
 * **적용되지 않은 dispatch 를 호출자가 알 수 있어야 한다** (#56 실브라우저 실측).
 *
 * io 거부(앵커 가드 등)는 던지지 않고 `opError` 로 표시된다. `dispatch` 가 그것을 안 알려주면
 * 호출자가 성공을 전제하고 후속 UI 를 진행한다 — 삭제 UI 가 "삭제됨" 배너를 띄우는데 노드는
 * 그대로 있는 상태가 실제로 나왔다.
 */
describe("dispatch 는 적용 여부를 돌려준다 (#56)", () => {
  it("성공하면 true, io 가 거부하면 false", async () => {
    const anchored = "version: 1\nnodes: [&an {id: a}, {id: b}]\nx-ref: *an\n";
    const store = createEditorStore(new MemoryFilePort("f.arch.yaml", anchored));
    await store.load(anchored);

    expect(await store.dispatch({ op: "node.set", id: "b", field: "label", value: "B" })).toBe(true);
    // `a` 는 밖에서 별칭되고 있다 — 앵커 가드가 거부한다
    const before = store.getState().source;
    expect(await store.dispatch({ op: "node.remove", id: "a" })).toBe(false);
    expect(store.getState().source).toBe(before); // 원자성
    expect(store.getState().diagnostics.some((d) => d.code === "E999" && d.message.includes("alias"))).toBe(true);
  });

  it("빈 op 열은 false — 아무것도 안 했다", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    expect(await store.dispatch([])).toBe(false);
  });
});

/**
 * **앵커 공유가 끊긴 것을 스토어가 알린다** — ADR 0006 Phase 2.
 *
 * 전개(별칭 자리에 옛 값을 박고 정의만 새 값)는 인스펙터에서 [이 자리만] 을 고른 결과일 수도 있고,
 * 캔버스 드래그처럼 **고를 UI 가 없는 경로**가 기본 정책으로 그렇게 한 것일 수도 있다. 어느 쪽이든
 * 결과가 화면에 안 보인다(다른 노드가 옛 값으로 굳는다) — 그래서 스토어가 세고 App 이 배너를 띄운다.
 */
describe("앵커 공유 끊김 신호 (#56 Phase 2)", () => {
  const SHARED = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";
  const load = async (src: string) => {
    const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
    await store.load(src);
    return store;
  };

  it("정의 사이트를 혼자 고치면 전개가 일어나고 그 수를 보고한다", async () => {
    const store = await load(SHARED);
    expect(store.getState().sharingBreak).toBeNull();

    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "NEW" });
    expect(store.getState().sharingBreak?.count).toBe(1);
    // 두 장부가 같은 말을 한다 — 소스에서 b 는 옛 값 리터럴이고 doc 의 b 도 그렇다.
    expect(store.getState().source).toContain("{id: b, label: L}");
    expect(store.getState().doc?.nodes[1]?.label).toBe("L");
  });

  it("[공유 전부] 팬아웃은 공유를 끊지 않는다 — 알리지 않는다", async () => {
    const store = await load(SHARED);
    await store.dispatch([
      { op: "node.set", id: "a", field: "label", value: "NEW" },
      { op: "node.set", id: "b", field: "label", value: "NEW" },
    ]);
    expect(store.getState().sharingBreak).toBeNull();
    expect(store.getState().source).toContain("*v"); // 앵커 공유가 살아 있다
    expect(store.getState().doc?.nodes.map((n) => n.label)).toEqual(["NEW", "NEW"]);
  });

  it("앵커가 없는 문서는 아무 신호도 내지 않는다", async () => {
    const store = await load("version: 1\nnodes: [{id: a, label: L}, {id: b}]\n");
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "NEW" });
    expect(store.getState().sharingBreak).toBeNull();
  });

  it("같은 사건을 두 번 알리지 않도록 seq 가 올라간다", async () => {
    const store = await load("version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}, {id: c, label: *v}]\n");
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "N1" });
    const first = store.getState().sharingBreak;
    expect(first).toEqual({ count: 2, seq: 1 });
    // 두 번째 편집은 이미 공유가 끊겼으므로 전개가 없다 — 신호가 **갱신되지 않는다**.
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "N2" });
    expect(store.getState().sharingBreak).toEqual(first);
  });
});
