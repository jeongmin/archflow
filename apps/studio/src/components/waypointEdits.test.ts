/**
 * W308 — 자동배치 엔드포인트의 waypoints (백로그 #65).
 *
 * 스펙은 **경고와 무시를 짝으로** 정의했는데(01-schema §168·§450) 구현은 **둘 다 없었다** — 실측:
 * 진단 0건이고 낡은 절대좌표로 선이 우회했다. ADR 0002 는 *"현재는 조용히 무시하므로"* 라고 적어
 * 뒀지만 조용히 **쓰고** 있었다.
 *
 * 그 규칙을 그대로 켜면 출하된 경유점 편집이 거의 죽는다(실측: platform 엣지 14개 중 유효 1개,
 * minimal 8개 중 0개). 그래서 커밋이 **엔드포인트를 고정해 전제를 만들어 준다**(사용자 결정 (C)).
 * 이 파일이 그 세 조각을 고정한다: 진단 · 씬의 무시 · 커밋의 bake.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import { validate, type Vec2 } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeWaypointCommit, endpointIsLoose, planWaypointCommit } from "./waypointEdits.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src: string): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
  await store.load(src);
  await store.setActiveView(null);
  return store;
}

const WP: Vec2[] = [{ x: 9999, y: 9999 }];
const diagsOf = (src: string) => validate(parseDocument(src).data).diagnostics;

/** `b` 는 position 이 없다 → ELK 가 놓는다. */
const LOOSE = [
  "version: 1",
  "nodes:",
  "  - {id: a, label: A, position: [0, 0]}",
  "  - {id: b, label: B}",
  "edges:",
  '  - {from: a, to: b, waypoints: [[9999, 9999]]}',
  "",
].join("\n");

const PINNED = LOOSE.replace("{id: b, label: B}", "{id: b, label: B, position: [600, 0]}");

/** row 부모의 자식은 position 이 있어도 무시된다(W303) → 고정으로 유효화할 수 없다. */
const MANAGED = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    label: Box",
  "    layout: {mode: row, gap: 20}",
  "    children:",
  "      - {id: a, label: A}",
  "      - {id: b, label: B}",
  "edges:",
  '  - {from: a, to: b, waypoints: [[9999, 9999]]}',
  "",
].join("\n");

describe("W308 진단 — 자동배치 엔드포인트를 지목한다", () => {
  it("position 없는 엔드포인트가 있으면 경고한다", () => {
    const d = diagsOf(LOOSE).filter((x) => x.code === "W308");
    expect(d).toHaveLength(1);
    expect(d[0]!.severity).toBe("warning");
    expect(d[0]!.message).toContain("b");
    expect(d[0]!.message).toContain("waypoints ignored");
    expect(d[0]!.path).toEqual(["edges", 0, "waypoints"]);
  });

  it("양쪽이 고정이면 경고하지 않는다", () => {
    expect(diagsOf(PINNED).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("auto 부모의 자식은 **position 이 있어도** 자동배치다 — 그것만이 이유가 되게 둘 다 고정한다", () => {
    // 한쪽만 고정하면 나머지의 "position 없음" 이 W308 을 내서 auto 부모 조건이 검증되지 않는다.
    const bothPinned = MANAGED
      .replace("{id: a, label: A}", "{id: a, label: A, position: [0, 0]}")
      .replace("{id: b, label: B}", "{id: b, label: B, position: [10, 10]}");
    const d = diagsOf(bothPinned).filter((x) => x.code === "W308");
    expect(d).toHaveLength(1);
    expect(d[0]!.message).toContain("a, b"); // row 가 둘의 자리를 정한다
    expect(diagsOf(bothPinned).map((x) => x.code)).toContain("W303"); // 그 position 자체도 무시된다
  });

  it("waypoints 가 없으면 경고하지 않는다 — 조건은 경유점의 존재다", () => {
    const noWp = LOOSE.replace(", waypoints: [[9999, 9999]]", "");
    expect(diagsOf(noWp).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("빈 배열도 경고하지 않는다", () => {
    const empty = LOOSE.replace("waypoints: [[9999, 9999]]", "waypoints: []");
    expect(diagsOf(empty).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("양쪽이 다 자동배치면 둘을 함께 지목한다", () => {
    const both = LOOSE.replace("{id: a, label: A, position: [0, 0]}", "{id: a, label: A}");
    const d = diagsOf(both).filter((x) => x.code === "W308");
    expect(d).toHaveLength(1);
    expect(d[0]!.message).toContain("a, b");
  });
});

describe("씬이 실제로 무시한다 — 경고 문구가 거짓이 되지 않게", () => {
  const usesWp = (s: EditorStore): boolean =>
    (s.getState().scene?.edges[0]?.points ?? []).some((p) => p.x > 5000 || p.y > 5000);

  it("자동배치 엔드포인트의 경유점은 반영되지 않는다", async () => {
    const s = await loaded(LOOSE);
    expect(usesWp(s)).toBe(false);
    expect(s.getState().scene!.edges[0]!.waypoints).toEqual([]);
  });

  it("고정 엔드포인트의 경유점은 반영된다 (대조군)", async () => {
    const s = await loaded(PINNED);
    expect(usesWp(s)).toBe(true);
  });

  it("auto 부모 안이면 반영되지 않는다", async () => {
    const s = await loaded(MANAGED);
    expect(usesWp(s)).toBe(false);
  });

  it("**승격**된 엣지도 반영되지 않는다 — 좌표가 다른 도형을 가리킨다", async () => {
    // 양쪽 다 고정이라 자동배치 조건은 걸리지 않는다. `box` 를 접으면 `b` 가 `box` 로 승격되고
    // 그때 절대 경유점은 무효다 — 그 무시는 문서 진단 없이 조용히 한다(세션 상태의 결과다).
    const nested = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A, position: [0, 0]}",
      "  - id: box",
      "    label: Box",
      "    position: [600, 0]",
      "    children:",
      "      - {id: b, label: B, position: [10, 10]}",
      "edges:",
      '  - {from: a, to: b, waypoints: [[9999, 9999]]}',
      "",
    ].join("\n");
    const s = await loaded(nested);
    expect(usesWp(s)).toBe(true); // 펼친 상태에서는 반영된다
    await s.toggleSessionCollapse("box");
    expect(usesWp(s)).toBe(false); // 승격 → 무시
    expect(diagsOf(s.getState().source).filter((x) => x.code === "W308")).toEqual([]);
  });
});

describe("planWaypointCommit — 커밋이 전제를 만들어 준다", () => {
  const rel = (s: EditorStore) => (pid: string | null, abs: Vec2) => s.toRelativePositionIn(pid, abs);

  /**
   * 숨은 형제도 굳힌다 — `bakeRectOf` 와 같은 이유다. 안 굳히면 그 형제만 ELK 입력에 남아
   * **화면 밖에서 재배치되고**, 사용자는 숨김을 풀어야 발견한다.
   */
  it("숨은 형제도 굳힌다 — 안 굳히면 화면 밖에서 재배치된다", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A, position: [0, 0]}",
      "  - {id: b, label: B}",
      "  - {id: ghost, label: G}",
      "edges:",
      "  - {from: a, to: b}",
      "",
    ].join("\n");
    const s = await loaded(src);
    await s.toggleHidden("ghost"); // 수동 숨김(§5.6) — 문서는 안 바뀐다
    expect(s.getState().scene!.nodes.find((n) => n.id === "ghost")?.hidden).toBe(true);

    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const baked = plan.ops.filter((o) => o.op === "node.set" && o.field === "position").map((o) => (o as { id: string }).id);
    expect(baked).toContain("ghost");
  });

  it("자동배치 엔드포인트를 지금 자리에 고정하고 경유점을 함께 커밋한다", async () => {
    const s = await loaded(LOOSE.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.bakedCount).toBeGreaterThan(0);
    // 한 배열이다 — bake 와 경유점이 undo 1엔트리로 묶인다(R35).
    expect(plan.ops.filter((o) => o.op === "edge.set")).toHaveLength(1);
    expect(plan.ops[plan.ops.length - 1]!.op).toBe("edge.set");

    expect(await s.dispatch(plan.ops)).toBe(true);
    // 이제 경유점이 유효하고 W308 도 없다.
    expect(diagsOf(s.getState().source).filter((x) => x.code === "W308")).toEqual([]);
    expect(s.getState().scene!.edges[0]!.waypoints).toEqual([{ x: 100, y: 200 }]);
  });

  it("이미 고정된 엣지는 굳히지 않는다 — 시키지 않은 좌표를 심지 않는다", async () => {
    const s = await loaded(PINNED.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.bakedCount).toBe(0);
    expect(plan.ops).toHaveLength(1);
    expect(describeWaypointCommit(plan)).toBeNull(); // 말할 것이 없다
  });

  it("**제거는 굳히지 않는다** — 지우는 동작이 남의 좌표를 심으면 안 된다", async () => {
    const s = await loaded(LOOSE);
    for (const wps of [undefined, [] as Vec2[]]) {
      const plan = planWaypointCommit({
        model: s.getState().model,
        scene: s.getState().scene,
        writable: s.getState().writableNodes,
        edgeId: "a->b~0",
        waypoints: wps,
        toRelativeIn: rel(s),
      });
      expect(plan.ok).toBe(true);
      if (!plan.ok) continue;
      expect(plan.bakedCount).toBe(0);
      expect(plan.ops).toEqual([{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }]);
    }
  });

  it("auto 부모 안이면 거부하고 이유를 말한다 — 고정해도 무시될 좌표다", async () => {
    const s = await loaded(MANAGED.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toBe("managed");
    expect(plan.message).toContain("row");
    expect(plan.message).toContain("free");
  });

  it("픽스처의 자동배치 엣지도 커밋 후 유효해진다 — 조상 층까지 굳힌다(#58 범위)", async () => {
    const s = await loaded(FIXTURE);
    expect(endpointIsLoose(s.getState().model!, "crm")).toBe(true);
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "crm->rds~0",
      waypoints: [{ x: 500, y: 900 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(await s.dispatch(plan.ops)).toBe(true);
    expect(endpointIsLoose(s.getState().model!, "crm")).toBe(false);
    const edge = s.getState().scene!.edges.find((e) => e.id === "crm->rds~0")!;
    expect(edge.waypoints).toEqual([{ x: 500, y: 900 }]);
    expect(diagsOf(s.getState().source).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("**엔드포인트 하나만 굳히지 않는다** — 조상 각 층의 free 형제 전부(#58 실측 범위)", async () => {
    const s = await loaded(FIXTURE);
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "crm->rds~0",
      waypoints: [{ x: 500, y: 900 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const pinned = plan.ops.filter((o) => o.op === "node.set").map((o) => (o as { id: string }).id);
    // 엔드포인트 둘 말고도 그 형제·조상 층이 함께 굳어야 한다 — 안 그러면 ELK 가 나머지를 재배치해
    // 방금 찍은 경유점이 엉뚱한 자리를 가리킨다(`alignment.ts` 머리의 실측 표).
    expect(pinned).toContain("crm");
    expect(pinned.length).toBeGreaterThan(2);
    for (const sibling of ["app-server", "crm-server", "llm-path"]) expect(pinned).toContain(sibling);
  });

  it("undo 한 번이면 bake 까지 되돌아온다 — 배열 하나가 엔트리 하나다", async () => {
    const s = await loaded(FIXTURE);
    const before = s.getState().source;
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "crm->rds~0",
      waypoints: [{ x: 500, y: 900 }],
      toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    await s.dispatch(plan.ops);
    await s.undo();
    expect(s.getState().source).toBe(before); // #74 의 바이트 복원까지
  });

  it("없는 엣지·문서 없음은 거부한다", async () => {
    const s = await loaded(LOOSE);
    const a = planWaypointCommit({ model: s.getState().model, scene: s.getState().scene, writable: s.getState().writableNodes, edgeId: "nope", waypoints: WP, toRelativeIn: rel(s) });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.reason).toBe("noedge");
    const b = planWaypointCommit({ model: null, scene: null, writable: new Set<string>(), edgeId: "a->b~0", waypoints: WP, toRelativeIn: rel(s) });
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toBe("nomodel");
  });

  it("배너는 굳힌 개수를 말한다", async () => {
    const s = await loaded(LOOSE.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model, scene: s.getState().scene, writable: s.getState().writableNodes, edgeId: "a->b~0",
      waypoints: [{ x: 1, y: 2 }], toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    expect(describeWaypointCommit(plan)).toContain(`${plan.bakedCount} position`);
  });
});
