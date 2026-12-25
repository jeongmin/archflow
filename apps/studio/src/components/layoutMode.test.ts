/**
 * free ↔ row/column/grid 변환 — 백로그 #63 (03-ux §4.3).
 *
 * 오라클 셋을 함께 본다:
 * 1. **좌표** — 역변환은 렌더 위치를 정확히 동결해야 한다(§4.3:571). 이탈 1px 도 실패다.
 * 2. **진단** — 변환 후 `validate` 가 0건이어야 한다. W303(죽은 자식 좌표)·E101(grid cols 누락)이
 *    이 기능의 두 조용한 실패다.
 * 3. **바이트** — `grouping.test.ts` 와 같은 이유다. dispatch 가 성공하고 진단도 0건인 채로 주석·표기가
 *    사라지는 실패는 트리 비교로 안 보인다.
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
import { detectCols, describeLayoutMode, layoutModeScope, modeOf, planLayoutMode, type LayoutTarget } from "./layoutMode.js";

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
const diags = (s: EditorStore) => validate(parseDocument(s.getState().source).data).diagnostics;
const errors = (s: EditorStore) => diags(s).filter((d) => d.severity === "error");
const rects = (s: EditorStore) => new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));

const offsetOf = (s: EditorStore) => {
  const opts = resolveOptions(toLayoutOptions(s.getState().doc?.defaults?.layout));
  return (def: Readonly<NodeDef>): Vec2 => contentOffset(def, opts);
};

const plan = (s: EditorStore, ids: string[], target: LayoutTarget, label?: string) =>
  planLayoutMode({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    target,
    ...(label === undefined ? {} : { label }),
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
    contentOffsetOf: offsetOf(s),
  });

/** 계획을 적용하고 진단·바이트를 확인할 수 있는 상태로 만든다. */
async function apply(s: EditorStore, ids: string[], target: LayoutTarget) {
  const p = plan(s, ids, target);
  expect(p.ok, `계획 실패: ${p.ok ? "" : p.message}`).toBe(true);
  if (!p.ok) throw new Error("unreachable");
  expect(await s.dispatch(p.ops)).toBe(true);
  return p;
}

/** 좌표만 있는 최소 문서 — bake 잡음 없이 구조만 본다(`grouping.test.ts` 의 `NO_BAKE` 와 같은 이유). */
const NO_BAKE = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    position: {x: 0, y: 0}",
  "    size: {w: 900, h: 600}",
  "    children:",
  "      - {id: a, position: {x: 0, y: 0}}      # 첫째",
  "      - {id: b, position: {x: 300, y: 0}}    # 둘째",
  "      - {id: c, position: {x: 600, y: 0}}    # 셋째",
  "",
].join("\n");

/** 자식 좌표가 **단축 표기**(`[x, y]`)인 문서 — 삭제·undo 의 표기 보존을 본다(#50). */
const SHORTHAND = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    position: [0, 0]",
  "    size: [900, 600]",
  "    children:",
  "      - {id: a, position: [0, 0]}",
  "      - {id: b, position: [300, 0]}",
  "",
].join("\n");

describe("layoutModeScope — 툴바·인스펙터 활성 판정 그 자체", () => {
  it("선택 없음은 거부", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: [], target: "row" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("few");
  });

  it("리프 단일 선택은 거부 — layout 을 쓰면 W304(효과 없음)다", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("rds"), target: "row" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("nochildren");
  });

  it("free 컨테이너 단일 선택은 변환 경로", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("cloud"), target: "row" });
    expect(r.ok).toBe(true);
    if (r.ok && r.kind === "convert") expect(r.containerId).toBe("cloud");
    else throw new Error("convert 경로여야 한다");
  });

  it("두 개 이상 선택은 그룹 경로", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("rds", "crm-server"), target: "row" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.kind).toBe("group");
  });

  it("**같은 mode 를 다시 고르면 거부** — 팬텀 히스토리 방지", async () => {
    const s = await loaded();
    // `svcs` 는 이미 row 다.
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("svcs"), target: "row" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
    // free 컨테이너에 free 를 다시 고르는 것도 같다.
    const r2 = layoutModeScope({ model: M(s), scene: S(s), targets: sel("cloud"), target: "free" });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toBe("same");
  });

  it("다중선택 → free 는 거부 — 새 그룹은 이미 free 다(Mod+G 의 일)", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("rds", "crm-server"), target: "free" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("group");
  });

  it("접힌 컨테이너는 거부 — 자식 rect 가 프리셋 카드라 순서·간격을 읽을 수 없다", async () => {
    // 스톡 픽스처에는 **기본으로 접힌 컨테이너가 없다**(`llm-path` 는 `collapsed: false` 로 적혀 있고,
    // `collapse: [llm-path, svcs]` 는 기본이 아닌 `overview` 뷰의 값이다) — 그 조건을 직접 만든다.
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    collapsed: true",
        "    children:",
        "      - {id: a, position: {x: 0, y: 0}}",
        "      - {id: b, position: {x: 200, y: 0}}",
        "",
      ].join("\n"),
    );
    expect(S(s).nodes.find((n) => n.id === "box")?.collapsed).toBe(true);
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("box"), target: "row" });
    expect(r.ok).toBe(false);
    // **사유가 접힘이어야 한다** — 뒤의 "자식이 화면에 없다" 가드도 같은 조건에 걸리지만 해결
    // 방법이 다르다(펼치기 vs 숨김 해제). 문구까지 확인해 두 가드를 구분한다.
    if (!r.ok) {
      expect(r.reason).toBe("collapsed");
      expect(r.message).toContain("expand it and try again");
    }
  });
});

describe("변환 규칙 (§4.3:571)", () => {
  it("row 는 x 오름차순, column 은 y 오름차순으로 children 순서를 정한다", async () => {
    const s = await loaded(NO_BAKE);
    // 문서 순서를 x 역순으로 만든다 — 규칙이 좌표를 본다는 것을 증명해야 한다.
    await s.dispatch([
      { op: "node.set", id: "a", field: "position", value: { x: 600, y: 0 } },
      { op: "node.set", id: "c", field: "position", value: { x: 0, y: 0 } },
    ]);
    await apply(s, ["box"], "row");
    expect(M(s).nodes.get("box")!.childIds).toEqual(["c", "b", "a"]);
  });

  it("**gap 은 양수일 때만 쓴다** — 2차원 배치의 평균 간격은 음수다", async () => {
    const s = await loaded(NO_BAKE);
    // 한 줄 배치(0/300/600, 폭 160) → 인접 간격 140 → 그대로 쓴다.
    const p = await apply(s, ["box"], "row");
    expect(p.gap).toBe(140);
    expect(M(s).nodes.get("box")!.def.layout?.gap).toBe(140);
  });

  it("2차원 배치에서도 **양수 gap 의 median** 을 건져 낸다 — 평균은 음수라 못 쓴다", async () => {
    const s = await loaded();
    // `app-server` 의 세 자식은 2차원이다 — svcs 밴드가 nginx 아래로 넓게 깔려 x 순서(svcs → nginx →
    // sso)의 인접 간격이 [음수, 양수] 가 된다. 평균은 음수, 양수 median 은 nginx → sso 간격.
    const r = rects(s);
    const svcs = r.get("svcs")!;
    const nginx = r.get("nginx")!;
    const portal = r.get("sso")!;
    const gaps = [nginx.x - (svcs.x + svcs.w), portal.x - (nginx.x + nginx.w)];
    // 전제: 평균이 음수여야 이 테스트가 "평균을 못 쓴다" 를 증명한다.
    expect(gaps[0]! + gaps[1]!).toBeLessThan(0);
    expect(gaps[1]!).toBeGreaterThan(0);
    const p = await apply(s, ["app-server"], "row");
    expect(p.gap).toBe(gaps[1]);
    expect(M(s).nodes.get("app-server")!.def.layout?.gap).toBe(gaps[1]);
    expect(errors(s)).toEqual([]);
  });

  it("양수 간격이 하나도 없으면 gap 을 생략하고 엔진 기본값(24)에 맡긴다", async () => {
    // 자식이 서로 겹쳐 있으면 인접 간격이 전부 음수다.
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    size: {w: 600, h: 400}",
        "    children:",
        "      - {id: a, position: {x: 0, y: 0}}",
        "      - {id: b, position: {x: 40, y: 0}}",
        "",
      ].join("\n"),
    );
    const p = await apply(s, ["box"], "row");
    expect(p.gap).toBeNull();
    expect(M(s).nodes.get("box")!.def.layout?.gap).toBeUndefined();
  });

  it("문서가 이미 gap 을 적어 뒀으면 건드리지 않는다 (P6)", async () => {
    const s = await loaded();
    // `svcs` 는 row + gap 이 문서에 있다. column 으로 바꿔도 그 gap 이 살아야 한다.
    const before = M(s).nodes.get("svcs")!.def.layout?.gap;
    await apply(s, ["svcs"], "column");
    expect(M(s).nodes.get("svcs")!.def.layout?.gap).toBe(before);
  });

  it("grid 는 cols 를 **반드시** 쓴다 — 없으면 다음 로드에서 E101+E104", async () => {
    const s = await loaded(NO_BAKE);
    const p = await apply(s, ["box"], "grid");
    expect(p.cols?.value).toBeGreaterThanOrEqual(1);
    expect(M(s).nodes.get("box")!.def.layout?.cols).toBe(p.cols!.value);
    expect(errors(s)).toEqual([]);
  });

  it("2차원 배치에서는 **가장 넓은 행**이 cols 다 — 클러스터링이 √N 보다 정확하다", () => {
    // 3+3+2 = 8개. `ceil(8/rows)` 와 우연히 같지만, 5개가 4+1 이면 최대 폭(4)만 원본을 재현한다.
    const grid = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 200, y: 0, w: 100, h: 50 }],
      ["c", { x: 400, y: 0, w: 100, h: 50 }],
      ["d", { x: 0, y: 200, w: 100, h: 50 }],
      ["e", { x: 200, y: 200, w: 100, h: 50 }],
      ["f", { x: 400, y: 200, w: 100, h: 50 }],
      ["g", { x: 0, y: 400, w: 100, h: 50 }],
      ["h", { x: 200, y: 400, w: 100, h: 50 }],
    ]);
    expect(detectCols([...grid.keys()], grid)).toEqual({ value: 3, from: "cluster" });
    const partial = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 200, y: 0, w: 100, h: 50 }],
      ["c", { x: 400, y: 0, w: 100, h: 50 }],
      ["d", { x: 600, y: 0, w: 100, h: 50 }],
      ["e", { x: 0, y: 200, w: 100, h: 50 }],
    ]);
    expect(detectCols([...partial.keys()], partial)).toEqual({ value: 4, from: "cluster" });
  });

  it("**1차원 배치는 √N 으로 떨어진다** — 감지값이 지금 그림을 재현하면 격자가 무동작이 된다", () => {
    const line = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 200, y: 0, w: 100, h: 50 }],
      ["c", { x: 400, y: 0, w: 100, h: 50 }],
      ["d", { x: 600, y: 0, w: 100, h: 50 }],
    ]);
    // cols=4 로 잡으면 row 와 똑같이 그려져 사용자가 고른 `격자` 가 아무 일도 하지 않는다.
    expect(detectCols([...line.keys()], line)).toEqual({ value: 2, from: "sqrt" });
    const column = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 0, y: 200, w: 100, h: 50 }],
      ["c", { x: 0, y: 400, w: 100, h: 50 }],
    ]);
    // cols=1 도 같은 이유로 무동작이다.
    expect(detectCols([...column.keys()], column)).toEqual({ value: 2, from: "sqrt" });
  });

  it("모두 한 점에 겹치면 √N 으로 떨어진다", () => {
    const pile = new Map([
      ["a", { x: 10, y: 10, w: 100, h: 50 }],
      ["b", { x: 10, y: 10, w: 100, h: 50 }],
      ["c", { x: 20, y: 20, w: 100, h: 50 }],
      ["d", { x: 20, y: 20, w: 100, h: 50 }],
    ]);
    expect(detectCols([...pile.keys()], pile)).toEqual({ value: 2, from: "sqrt" });
  });

  it("±32px 안의 y 차이는 **같은 행**으로 보고 그 안에서 x 로 정렬한다", async () => {
    // 엄격한 (y, x) 사전식이면 `b`(y=20) 가 `a`(y=0) 뒤로 가서 시각적 행의 x 순서가 뒤집힌다.
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    size: {w: 900, h: 600}",
        "    children:",
        "      - {id: a, position: {x: 300, y: 0}}",
        "      - {id: b, position: {x: 0, y: 20}}",
        "",
      ].join("\n"),
    );
    await apply(s, ["box"], "column");
    // 같은 행(Δy=20 ≤ 32) 안에서 x 오름차순 → b 가 먼저다.
    expect(M(s).nodes.get("box")!.childIds).toEqual(["b", "a"]);
  });
});

describe("죽은 좌표를 지운다 — W303 이 이 기능의 조용한 실패다", () => {
  it("free→row 가 자식 position 을 일괄 삭제한다", async () => {
    const s = await loaded();
    // `app-server` 의 자식 `nginx` 는 position 을 갖고 있다(픽스처 실측).
    expect(M(s).nodes.get("nginx")!.def.position).toBeDefined();
    const p = await apply(s, ["app-server"], "row");
    expect(p.clearedPositions).toBe(1);
    expect(M(s).nodes.get("nginx")!.def.position).toBeUndefined();
    expect(diags(s).filter((d) => d.code === "W303")).toEqual([]);
  });

  it("지우지 않으면 W303 이 뜬다 (대조군)", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "node.set", id: "app-server", field: "layout", value: { mode: "row" } }]);
    expect(diags(s).filter((d) => d.code === "W303").length).toBe(1);
  });

  it("좌표가 없는 자식에는 삭제 op 을 내지 않는다 — 팬텀 히스토리 방지", async () => {
    const s = await loaded();
    // `cloud` 의 네 자식은 전부 좌표가 없다(ELK 배치분).
    const p = plan(s, ["cloud"], "row");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.clearedPositions).toBe(0);
    expect(p.ops.filter((o) => o.op === "node.set" && o.field === "position" && o.value === undefined)).toEqual([]);
  });
});

describe("역변환(→ free) — 현재 렌더 좌표를 동결한다 (§4.3:571)", () => {
  it("자식이 **1px 도 움직이지 않는다**", async () => {
    const s = await loaded();
    const before = rects(s);
    const p = await apply(s, ["svcs"], "free");
    expect(p.frozenPositions).toBe(4);
    const after = rects(s);
    for (const [id, r] of before) {
      const b = after.get(id);
      expect(b, `${id} 가 사라졌다`).toBeDefined();
      expect({ id, ...b! }).toEqual({ id, ...r });
    }
    expect(errors(s)).toEqual([]);
  });

  it("동결하지 않으면 자식이 이동한다 (대조군 — 오늘 인스펙터의 결함)", async () => {
    const s = await loaded();
    const before = rects(s);
    // `NodeLayoutSection.pickMode("free")` 가 내는 op 그대로 — 동결도 bake 도 없다.
    await s.dispatch([{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    const after = rects(s);
    const moved = [...before]
      .filter(([id, r]) => {
        const b = after.get(id);
        return b !== undefined && (b.x !== r.x || b.y !== r.y);
      })
      .map(([id]) => id);
    // ELK 가 자식을 다시 놓고(wiki·chat 가 다음 줄로), 크기가 바뀐 `svcs` 때문에 **형제 `sso`
    // 까지** 움직인다. 컨테이너 간 엣지가 상위 배치에 반영되므로 흔들림은 그 너머로도 번진다 —
    // 집합 전체를 박지 않고 이 대조군이 보여야 할 노드만 단정한다.
    expect(moved).toEqual(expect.arrayContaining(["sso", "wiki", "chat"]));
  });

  it("**`mode` 키만 뺀다** — gap·padding 은 free 에서도 실효한다", async () => {
    const s = await loaded();
    // `svcs` 는 `{mode: row, gap: 20}` — gap 이 살아야 한다.
    await apply(s, ["svcs"], "free");
    expect(M(s).nodes.get("svcs")!.def.layout).toEqual({ gap: 20 });
    expect(modeOf(M(s).nodes.get("svcs")!.def)).toBe("free");
  });

  it("mode 가 유일한 키였으면 `layout` 자체가 사라진다", async () => {
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    layout: {mode: row}",
        "    children:",
        "      - {id: a}",
        "      - {id: b}",
        "",
      ].join("\n"),
    );
    await apply(s, ["box"], "free");
    expect(M(s).nodes.get("box")!.def.layout).toBeUndefined();
  });

  it("`padding` 이 있는 문서에서 통째 삭제는 자식을 옮긴다 (대조군)", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    position: {x: 0, y: 0}",
      "    layout: {mode: row, gap: 20, padding: 40}",
      "    children:",
      "      - {id: a}",
      "      - {id: b}",
      "      - {id: c}",
      "",
    ].join("\n");
    // 통째 삭제 — `padding: 40` 이 사라져 content-box 원점이 (40,·) → 기본값(24,·) 으로 당겨진다.
    const bad = await loaded(src);
    const beforeBad = rects(bad);
    await bad.dispatch([{ op: "node.set", id: "box", field: "layout", value: undefined }]);
    const afterBad = rects(bad);
    expect(afterBad.get("a")!.x - beforeBad.get("a")!.x).toBe(-16); // 40 → 24

    // `mode` 만 제거 — 이동 없음.
    const good = await loaded(src);
    const beforeGood = rects(good);
    await apply(good, ["box"], "free");
    for (const [id, r] of beforeGood) expect({ id, ...rects(good).get(id)! }).toEqual({ id, ...r });
  });

  it("헤더 높이를 하드코딩하지 않는다 — padding 이 큰 문서에서도 동결이 정확하다", async () => {
    const s = await loaded(
      [
        "version: 1",
        "defaults:",
        "  layout: {padding: 40}",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    layout: {mode: row, gap: 12}",
        "    children:",
        "      - {id: a}",
        "      - {id: b}",
        "",
      ].join("\n"),
    );
    const before = rects(s);
    await apply(s, ["box"], "free");
    const after = rects(s);
    for (const [id, r] of before) expect({ id, ...after.get(id)! }).toEqual({ id, ...r });
  });
});

describe("왕복 바이트 — 진단이 침묵하는 실패를 잡는 유일한 오라클", () => {
  it("변환 → undo 가 원문 바이트를 정확히 복원한다", async () => {
    const s = await loaded(NO_BAKE);
    const before = s.getState().source;
    await apply(s, ["box"], "row");
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  /**
   * **그 손실은 #74 가 닫았다** — 단축 표기 좌표가 삭제→undo 에서 `{x, y}` 로 정규화되던 것.
   *
   * 원인은 io 가 아니라 파이프라인 앞단이었다: `normalizeNode` 가 스토어 진입 전에 `[x, y]` 를
   * 접으므로 **어떤 op 의 역연산도 원문 표기를 들고 있지 않았다**. #74 는 표기를 기억시키는 대신
   * patch undo 가 **편집 직전 소스 텍스트**를 되돌리게 했다 — 표기·인용·키 자리 세 손실을 한 번에
   * 닫는다. 이 테스트는 그 손실을 고정하던 것에서 **복원을 고정하는 것**으로 뒤집혔다.
   */
  it("단축 표기 좌표가 삭제→undo 에서 그대로 돌아온다 (#74)", async () => {
    const s = await loaded(SHORTHAND);
    const before = s.getState().source;
    expect(before).toContain("{id: b, position: [300, 0]}");
    await apply(s, ["box"], "row");
    expect(s.getState().source).not.toContain("position: [300, 0]");
    await s.undo();
    expect(s.getState().source).toBe(before);
    expect(s.getState().source).toContain("{id: b, position: [300, 0]}");
    expect(validate(parseDocument(s.getState().source).data).diagnostics).toEqual([]);
  });

  it("삭제 op 하나만으로도 바이트가 돌아온다 — 변환 경로와 무관하다 (#74)", async () => {
    const s = await loaded(SHORTHAND);
    const before = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "b", field: "position", value: undefined }]);
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  /**
   * 역변환이 `layout` 을 통째로 지우지 않고 **`mode` 만 빼는** 이유는 그대로다(#63): `padding`·`gap` 이
   * free 에서도 실효해 통째로 지우면 자식이 움직인다. undo 바이트는 이제 #74 가 별도로 보장하므로
   * 이 테스트는 **앞으로 가는 방향**의 성질(자식이 안 움직인다)을 지키는 쪽에 의미가 있다.
   */
  it("역변환 → undo 가 바이트를 정확히 복원한다 (mode 만 빼기의 부수 효과)", async () => {
    const s = await loaded();
    const before = s.getState().source;
    await apply(s, ["svcs"], "free");
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  it("통째 삭제로 되돌려도 키 자리가 그대로다 (#74 — 예전엔 정준 자리로 갔다)", async () => {
    // 예전에는 `layout` 재삽입이 §10.2 정준 자리로 가서 픽스처의 `layout` → `tags` 순서가 뒤집혔다
    // (줄 집합은 같고 순서만 달랐다). #74 로 편집 직전 텍스트를 되돌리므로 자리까지 그대로다.
    const s = await loaded();
    const before = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  it("자식 주석·flow 표기가 변환에서 살아남는다", async () => {
    const s = await loaded(NO_BAKE);
    await apply(s, ["box"], "column");
    const src = s.getState().source;
    expect(src).toContain("# 첫째");
    expect(src).toContain("# 둘째");
    expect(src).toContain("# 셋째");
  });
});

describe("그룹 경로 — 다중선택은 먼저 묶는다 (§4.3:570)", () => {
  it("묶고 그 그룹에 mode 를 준다", async () => {
    const s = await loaded();
    const p = await apply(s, ["rds", "crm-server"], "row");
    expect(p.created).toBe(true);
    const g = M(s).nodes.get(p.containerId);
    expect(g).toBeDefined();
    expect(modeOf(g!.def)).toBe("row");
    expect(g!.childIds).toHaveLength(2);
    expect(errors(s)).toEqual([]);
  });

  /**
   * **자식 순서가 §4.3 의 좌표 순서여야 한다** — 실브라우저가 잡은 결함이다.
   *
   * `planGroup` 은 왕복 바이트를 지키려고 `inDocOrder` 로 자식을 넣는데, 관리 배치에서는 배열
   * 순서가 곧 화면 순서라 그대로 두면 좌우가 뒤집힌다. 픽스처(`app-server` 안)의 문서 순서는
   * `nginx` → `svcs` 인데 화면 x 순서는 `svcs` → `nginx` 라 이 그룹이 정확히 그 반례다.
   * (2026-12-20 전에는 `crm-server`·`rds` 가 반례였다 — 컨테이너 간 엣지가 배치에 반영되며 풀렸다.)
   */
  it("묶은 자식 순서가 **x 오름차순**이다 (문서 순서가 아니다)", async () => {
    const s = await loaded();
    const before = rects(s);
    expect(before.get("svcs")!.x).toBeLessThan(before.get("nginx")!.x);
    // 문서 순서는 반대임을 명시해 둔다 — 이 전제가 깨지면 테스트가 무의미해진다.
    expect(M(s).nodes.get("nginx")!.orderIndex).toBeLessThan(M(s).nodes.get("svcs")!.orderIndex);

    const p = await apply(s, ["svcs", "nginx"], "row");
    expect(M(s).nodes.get(p.containerId)!.childIds).toEqual(["svcs", "nginx"]);
    // 화면에서도 왼→오 순서가 유지된다.
    const after = rects(s);
    expect(after.get("svcs")!.x).toBeLessThan(after.get("nginx")!.x);
  });

  it("그룹 자식에 죽은 좌표를 남기지 않는다", async () => {
    const s = await loaded();
    const p = await apply(s, ["rds", "crm-server"], "row");
    for (const id of M(s).nodes.get(p.containerId)!.childIds) {
      expect(M(s).nodes.get(id)!.def.position, `${id} 에 죽은 좌표가 남았다`).toBeUndefined();
    }
    expect(diags(s).filter((d) => d.code === "W303")).toEqual([]);
  });

  it("부모가 관리 배치면 거부한다 — `groupScope` 의 가드를 물려받는다", async () => {
    const s = await loaded();
    const p = plan(s, ["blog", "wiki"], "row");
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.reason).toBe("managed");
  });
});

describe("describeLayoutMode — 배너 문장", () => {
  it("무엇이 바뀌었는지와 되돌리는 법을 말한다", async () => {
    const s = await loaded(NO_BAKE);
    const p = plan(s, ["box"], "row");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const msg = describeLayoutMode(p);
    expect(msg).toContain("layout to row");
    expect(msg).toContain("Mod+Z");
  });

  it("동결·삭제·고정 수를 밝힌다", async () => {
    const s = await loaded();
    const p = plan(s, ["svcs"], "free");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(describeLayoutMode(p)).toContain("froze 4 positions");
  });
});
