/**
 * 정렬·분산 플래너 — 백로그 #58.
 *
 * 오라클이 둘이다: (1) 순수 산술의 목표값, (2) **스토어에 태워 실제로 재계산한 뒤 비선택 노드가
 * 안 움직이는가**. 후자가 이 기능의 존재 이유다 — bake 없이 정렬하면 좌표를 1px 도 안 바꾸는
 * 정렬조차 비선택 형제를 `(-392, +792)px` 날린다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type Rect, type ResolvedModel, type Scene } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import {
  alignScope,
  describeAlign,
  describeForecast,
  describeSpacing,
  forecastOverlap,
  planAlign,
  planEvenSpacing,
  spacingScope,
  suggestGap,
  type AlignOp,
  type SpacingAxis,
} from "./alignment.js";
import { bakeScan, bakeTargets } from "./bake.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");
/** #64 의 실측 근거가 이 픽스처다 — 최상위 8개가 x 로 240px 간격, y 는 거의 같다. */
const minimal = readFileSync(resolvePath(here, "../../../../fixtures/minimal.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<string> => s.getState().writableNodes;
const sel = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }));
const rectsOf = (s: EditorStore): Map<string, Rect> =>
  new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));
const plan = (s: EditorStore, ids: string[], op: AlignOp) =>
  planAlign({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    op,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
  });

/** 정렬 전후로 **선택 밖** 노드가 움직였는가. 이 기능의 유일한 안전 계약이다. */
function movedOutside(before: Map<string, Rect>, after: Map<string, Rect>, selected: readonly string[]): string[] {
  const kin = new Set(selected);
  const out: string[] = [];
  for (const [id, b] of before) {
    if (kin.has(id)) continue;
    const a = after.get(id);
    if (a === undefined) continue;
    if (a.x !== b.x || a.y !== b.y) out.push(`${id}:(${a.x - b.x},${a.y - b.y})`);
  }
  return out;
}

describe("alignScope — 언제 쓸 수 있는가", () => {
  it("두 개 미만은 거부", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds"), op: "left" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("few");
  });

  it("부모가 다르면 거부 — **스펙 원문 문구**", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds", "nginx"), op: "left" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("mixed-parent");
      expect(r.message).toBe("Only items in the same container can be aligned");
    }
  });

  it("row/column 부모는 거부 — 통과시키면 죽은 `position` 만 쌓인다", async () => {
    const s = await loaded();
    // svcs 는 row 밴드, llm-path 는 column 밴드다.
    for (const ids of [["blog", "wiki"], ["apigw", "lambda"]]) {
      const r = alignScope({ model: M(s), scene: S(s), targets: sel(...ids), op: "left" });
      expect(r.ok, ids.join(",")).toBe(false);
      if (!r.ok) expect(r.reason).toBe("managed");
    }
  });

  it("free 형제는 통과한다", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds", "crm-server"), op: "left" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.parentId).toBe("cloud");
  });

  it("접힌 컨테이너는 **크기를 쓰는 동작만** 막는다 — 좌·상은 x·y 만 본다", async () => {
    const s = await loaded();
    await s.setActiveView("overview"); // collapse: [llm-path, svcs]
    const targets = sel("app-server", "llm-path");
    expect(alignScope({ model: M(s), scene: S(s), targets, op: "left" }).ok).toBe(true);
    expect(alignScope({ model: M(s), scene: S(s), targets, op: "top" }).ok).toBe(true);
    for (const op of ["right", "bottom", "hcenter", "vcenter"] as const) {
      const r = alignScope({ model: M(s), scene: S(s), targets, op });
      expect(r.ok, op).toBe(false);
      if (!r.ok) expect(r.reason).toBe("collapsed");
    }
  });

  it("분산은 셋 미만이면 거부", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds", "crm-server"), op: "distributeH" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("few");
  });

  it("폭 합이 범위보다 크면 분산을 거부한다 — 통과시키면 **순서가 뒤집힌다**", async () => {
    const s = await loaded();
    // `rds` 와 `llm-path` 가 같은 열에 쌓여 있어 셋의 폭 합이 x 범위보다 크다.
    const ids = ["crm-server", "rds", "llm-path"];
    const rs = ids.map((id) => rectsOf(s).get(id)!);
    const span = Math.max(...rs.map((r) => r.x + r.w)) - Math.min(...rs.map((r) => r.x));
    expect(rs.reduce((a, r) => a + r.w, 0)).toBeGreaterThan(span); // 전제
    const r = alignScope({
      model: M(s),
      scene: S(s),
      targets: sel(...ids),
      op: "distributeH",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("degenerate");
      // 구제책이 생겼으므로 문구가 그쪽을 가리켜야 한다(#62) — "미구현" 이라고 적어 두면 거짓말이다.
      expect(r.message).toContain("Spacing ▾");
    }
  });
});

describe("bakeTargets — 조상 체인까지", () => {
  it("선택의 부모 레벨 + 루트까지 각 레벨의 **좌표 없는** 형제를 담는다", async () => {
    const s = await loaded();
    const got = bakeTargets(M(s), S(s), "app-server", W(s)).sort();
    // app-server 레벨(자식) + cloud 레벨(형제) + 루트 레벨.
    expect(got).toEqual(["sso", "cloud", "app-server", "llm-path", "crm-server", "rds", "svcs"].sort());
  });

  it("**조상 사슬에 밴드가 끼면 그 층은 건너뛴다** — 굳혀도 무시되는 죽은 필드다", async () => {
    // free > row 밴드 > free > 잎둘. 가운데 밴드의 자식(`inner`·`sibling`)은 좌표가 무시되므로
    // 굳히면 안 된다. 픽스처만으로는 이 조합이 없어(밴드 자식이 전부 잎) 합성 문서를 쓴다.
    const src = [
      "version: 1",
      "nodes:",
      "  - id: outer",
      "    children:",
      "      - id: band",
      "        layout: {mode: row}",
      "        children:",
      "          - id: inner",
      "            children: [{id: a}, {id: b}]",
      "          - {id: sibling}",
      "      - {id: outer-sib}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const got = new Set(bakeTargets(M(s), S(s), "inner", W(s)));
    // inner 레벨(a·b)과 outer 레벨(band·outer-sib)은 담고, **band 레벨(inner·sibling)은 건너뛴다**.
    expect(got.has("a")).toBe(true);
    expect(got.has("b")).toBe(true);
    expect(got.has("band")).toBe(true);
    expect(got.has("outer-sib")).toBe(true);
    expect(got.has("inner"), "밴드의 자식은 좌표가 무시된다").toBe(false);
    expect(got.has("sibling"), "밴드의 자식은 좌표가 무시된다").toBe(false);
  });

  it("픽스처의 밴드 자식도 담지 않는다", async () => {
    const s = await loaded();
    const got = new Set(bakeTargets(M(s), S(s), "svcs", W(s)));
    for (const banded of ["shop", "blog", "wiki", "chat"]) {
      expect(got.has(banded), banded).toBe(false);
    }
  });

  it("이미 좌표가 있는 노드는 담지 않는다", async () => {
    const s = await loaded();
    // 픽스처의 루트 노드 user 는 position 이 있다.
    expect(M(s).nodes.get("user")?.def.position).toBeDefined();
    expect(bakeTargets(M(s), S(s), null, W(s))).not.toContain("user");
  });

  /**
   * **숨은 형제도 굳힌다.** 예전 이 자리에는 "숨은 노드는 rect 가 없어 담지 않는다" 가 있었는데
   * 전제가 사실이 아니었다 — `hidden` 은 플래그일 뿐이고 rect 는 ELK 값 그대로 남는다(아래가 그것을
   * 함께 단정한다). 담지 않으면 숨은 형제가 ELK 입력에는 그대로 들어가므로 **화면 밖에서 재배치된다**.
   * 세션 상태가 문서로 새는 것도 아니다: 레이아웃은 뷰를 입력받지 않아 숨은 rect = 전체 뷰 좌표다.
   */
  it("**숨은 형제도 굳힌다** — 안 굳히면 화면 밖에서 재배치된다", async () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}, {id: ghost}]",
      "views:",
      "  - {id: only, label: 둘만, match: {nodes: [a, b]}}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const rectBefore = { ...S(s).nodes.find((n) => n.id === "ghost")!.rect };
    await s.setActiveView("only");
    // 뷰 밖 노드의 기본은 **흐리게**(dim)라 숨기려면 명시해야 한다(§5.4).
    await s.setOthersOverride("hide");
    const ghost = S(s).nodes.find((n) => n.id === "ghost")!;
    expect(ghost.hidden).toBe(true);
    expect(ghost.rect).toEqual(rectBefore); // 숨겨도 좌표는 그대로다 — 옛 전제가 틀렸던 지점

    const got = new Set(bakeTargets(M(s), S(s), null, W(s)));
    expect(got.has("a")).toBe(true);
    expect(got.has("ghost"), "숨은 형제도 굳혀야 한다").toBe(true);

    // 그리고 그 상태에서 정렬이 **던지지 않아야** 한다.
    const p = plan(s, ["a", "b"], "left");
    expect(p.ok).toBe(true);
  });

  /**
   * 소스가 못 고치는 노드는 굳히지 않는다 — 담으면 `applyOpsToSource` 가 던지고 dispatch 가
   * **배열 전체를 취소**해서, 사용자가 만진 적 없는 형제 하나 때문에 제스처가 통째로 죽는다(#57).
   */
  it("**소스가 고칠 수 없는 노드(별칭 항목)는 굳히지 않는다** — 담으면 제스처 전체가 취소된다", async () => {
    const src = [
      "version: 1",
      "x-tpl: &tpl {id: tpl, label: 템플릿}",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - *tpl",
      "      - {id: a}",
      "      - {id: b}",
      "",
    ].join("\n");
    const s = await loaded(src);
    expect(validate(parseDocument(src).data).diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    // 모델은 세 형제를 다 알고 셋 다 좌표가 없다 — 그런데 소스는 `tpl` 을 고칠 수 없다. #57 이후
    // 소스맵은 `tpl` 을 찾지만(선택 동기화용, span 은 별칭 자리) `aliasedNodes` 로 따로 표시한다.
    expect(M(s).nodes.get("tpl")?.def.position).toBeUndefined();
    expect(s.getState().writableNodes.has("tpl")).toBe(false);

    const scan = bakeScan(M(s), S(s), "box", W(s));
    expect(scan.targets).not.toContain("tpl");
    expect(scan.skipped).toEqual(["tpl"]);
    // 대조군: 굳힐 수 있는 형제는 그대로 담긴다.
    expect(scan.targets).toContain("a");

    // 그리고 그 문서에서 정렬이 **실제로 적용돼야** 한다(예전에는 E999 로 통째 취소).
    const p = plan(s, ["a", "b"], "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
  });
});

describe("정렬이 **선택 밖을 안 움직인다** — 이 기능의 존재 이유", () => {
  it("bake 없이 좌표만 쓰면 비선택 형제가 날아간다 (재현)", async () => {
    const s = await loaded();
    const before = rectsOf(s);
    const r = S(s).nodes.find((n) => n.id === "app-server")!.rect;
    // **지금 있는 자리 그대로** 굳히기만 한다 — 좌표는 1px 도 안 바꾼다.
    await s.dispatch({
      op: "node.set",
      id: "app-server",
      field: "position",
      value: s.toRelativePositionIn("cloud", { x: r.x, y: r.y }),
    });
    expect(movedOutside(before, rectsOf(s), ["app-server"]).length).toBeGreaterThan(0);
  });

  it("플래너를 쓰면 선택 밖이 **하나도** 안 움직인다", async () => {
    const s = await loaded();
    const before = rectsOf(s);
    const ids = ["rds", "crm-server"];
    const p = plan(s, ids, "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
    // 선택분의 **자손**은 부모를 따라 움직인다 — 그것은 정상이다.
    const kin = [...ids, ...ids.flatMap((id) => [...(M(s).nodes.get(id)?.childIds ?? [])])];
    expect(movedOutside(before, rectsOf(s), kin)).toEqual([]);
  });

  it("상단 정렬도 화면을 흔들지 않는다 — bake 가 없으면 조상이 튀던 자리", async () => {
    const s = await loaded();
    const beforeBounds = { ...S(s).bounds };
    const p = plan(s, ["rds", "crm-server"], "top");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    await s.dispatch(p.ops);
    const after = S(s).bounds;
    expect({ x: after.x, y: after.y }).toEqual({ x: beforeBounds.x, y: beforeBounds.y });
  });

  it("결과 문서가 유효하고 W303 이 없다", async () => {
    const s = await loaded();
    const p = plan(s, ["rds", "crm-server"], "left");
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const diags = validate(parseDocument(s.getState().source).data).diagnostics;
    expect(diags.filter((d) => d.severity === "error")).toEqual([]);
    expect(diags.filter((d) => d.code === "W303")).toEqual([]);
  });

  it("bake + 정렬이 **undo 한 번**에 바이트로 돌아온다", async () => {
    const s = await loaded();
    const src = s.getState().source;
    const p = plan(s, ["rds", "crm-server"], "left");
    if (!p.ok) throw new Error("plan failed");
    expect(p.bakedCount).toBeGreaterThan(0); // 나눠 보냈다면 여기가 0 이다
    await s.dispatch(p.ops);
    expect(s.getState().source).not.toBe(src);
    await s.undo();
    expect(s.getState().source).toBe(src);
    expect(s.getState().dirty).toBe(false);
  });

  it("같은 정렬을 두 번 하면 두 번째는 아무것도 안 움직인다(멱등)", async () => {
    const s = await loaded();
    const p1 = plan(s, ["rds", "crm-server"], "left");
    if (!p1.ok) throw new Error("plan failed");
    await s.dispatch(p1.ops);
    const mid = rectsOf(s);
    const p2 = plan(s, ["rds", "crm-server"], "left");
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(p2.movedCount).toBe(0);
    if (p2.ops.length > 0) await s.dispatch(p2.ops);
    expect(rectsOf(s)).toEqual(mid);
  });
});

describe("정렬 산술", () => {
  /** 합성 문서 — 픽스처는 폭이 전부 짝수라 반올림 갈림이 재현되지 않는다. */
  const SYN = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: a, position: {x: 0, y: 0}, size: {w: 101, h: 51}}",
    "      - {id: b, position: {x: 200, y: 40}, size: {w: 60, h: 30}}",
    "      - {id: c, position: {x: 400, y: 90}, size: {w: 100, h: 50}}",
    "",
  ].join("\n");

  const originsAfter = async (op: AlignOp): Promise<Record<string, [number, number]>> => {
    const s = await loaded(SYN);
    const p = plan(s, ["a", "b", "c"], op);
    if (!p.ok) throw new Error(`refused: ${p.message}`);
    await s.dispatch(p.ops);
    const out: Record<string, [number, number]> = {};
    for (const id of ["a", "b", "c"]) {
      const d = M(s).nodes.get(id)!.def.position as { x: number; y: number };
      out[id] = [d.x, d.y];
    }
    return out;
  };

  it("좌 / 우 / 수평중앙", async () => {
    expect(await originsAfter("left")).toEqual({ a: [0, 0], b: [0, 40], c: [0, 90] });
    // bbox 우변 = max(x+w) = 500
    expect(await originsAfter("right")).toEqual({ a: [399, 0], b: [440, 40], c: [400, 90] });
    // 중심 250 → a: 250-50.5 = 199.5 → 반올림 200
    expect(await originsAfter("hcenter")).toEqual({ a: [200, 0], b: [220, 40], c: [200, 90] });
  });

  it("상 / 하 / 수직중앙", async () => {
    expect(await originsAfter("top")).toEqual({ a: [0, 0], b: [200, 0], c: [400, 0] });
    // bbox 하변 = max(y+h) = 140
    expect(await originsAfter("bottom")).toEqual({ a: [0, 89], b: [200, 110], c: [400, 90] });
    // 중심 70 → a: 70-25.5 = 44.5 → 45
    expect(await originsAfter("vcenter")).toEqual({ a: [0, 45], b: [200, 55], c: [400, 45] });
  });

  it("수평 분산 — 양끝 고정, 중간 등간격", async () => {
    // span = 500, 폭 합 = 261, gap = (500-261)/2 = 119.5
    // a: 0 / b: 101+119.5 = 220.5 → 221 / c: 500-100 = 400
    expect(await originsAfter("distributeH")).toEqual({ a: [0, 0], b: [221, 40], c: [400, 90] });
  });

  it("분산은 **누적 반올림을 하지 않는다** — 우끝이 밀리면 안 된다", async () => {
    const SEVEN = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      ...Array.from({ length: 7 }, (_, i) =>
        `      - {id: n${i}, position: {x: ${i * 150}, y: 0}, size: {w: 43, h: 30}}`,
      ),
      "",
    ].join("\n");
    const s = await loaded(SEVEN);
    const ids = Array.from({ length: 7 }, (_, i) => `n${i}`);
    const p = plan(s, ids, "distributeH");
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    const last = M(s).nodes.get("n6")!.def.position as { x: number };
    // 오른쪽 끝은 **정확히 제자리**여야 한다(900). 누적 반올림이면 여기가 밀린다.
    expect(last.x).toBe(900);
  });
});

describe("결과 보고", () => {
  it("겹친 쌍을 센다 — 정렬은 한 축만 맞추므로 실제로 생긴다", async () => {
    const s = await loaded();
    // `crm-server` 과 `llm-path` 는 세로 범위가 겹치므로 왼쪽을 맞추면 실제로 포개진다.
    const p = plan(s, ["crm-server", "llm-path"], "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.overlapPairs).toBeGreaterThan(0);
    expect(describeAlign(p)).toContain("overlap");
  });

  it("배너 문구가 bake 를 알린다 — 좌표가 문서에 고정된 것은 되돌리기 어려운 변화다", async () => {
    const s = await loaded();
    const p = plan(s, ["rds", "crm-server"], "left");
    if (!p.ok) throw new Error("plan failed");
    expect(describeAlign(p)).toMatch(/\d+ positions? fixed in the document/);
    expect(describeAlign(p)).toContain("Mod+Z");
  });
});

// ══════════════════════════════════════════════════════════════════
// 간격 균등 (§4.2 · 백로그 #62)
// ══════════════════════════════════════════════════════════════════

const spacing = (s: EditorStore, ids: string[], axis: SpacingAxis, gap: number) =>
  planEvenSpacing({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    axis,
    gap,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
  });

describe("spacingScope — 분산이 못 하는 자리를 맡는다", () => {
  it("**분산이 거부하는 그룹에서 통과한다** — 이것이 이 도구의 존재 이유다", async () => {
    const s = await loaded();
    const ids = ["crm-server", "rds", "llm-path"];
    // 같은 선택에 분산은 degenerate 로 거부한다(위 테스트).
    expect(alignScope({ model: M(s), scene: S(s), targets: sel(...ids), op: "distributeH" }).ok).toBe(false);
    // 간격 균등은 첫 요소만 고정하고 뒤를 밀어내므로 언제나 성립한다.
    expect(spacingScope({ model: M(s), scene: S(s), targets: sel(...ids) }).ok).toBe(true);
  });

  it("**두 개부터** 된다 — 분산은 셋이 필요하다", async () => {
    const s = await loaded();
    const two = sel("rds", "crm-server");
    expect(alignScope({ model: M(s), scene: S(s), targets: two, op: "distributeH" }).ok).toBe(false);
    expect(spacingScope({ model: M(s), scene: S(s), targets: two }).ok).toBe(true);
  });

  it("정렬과 **같은 가드**를 물려받는다 — 부모 혼합·관리 배치·접힘", async () => {
    const s = await loaded();
    const mixed = spacingScope({ model: M(s), scene: S(s), targets: sel("rds", "nginx") });
    expect(mixed.ok).toBe(false);
    if (!mixed.ok) expect(mixed.reason).toBe("mixed-parent");

    const managed = spacingScope({ model: M(s), scene: S(s), targets: sel("blog", "wiki") });
    expect(managed.ok).toBe(false);
    if (!managed.ok) expect(managed.reason).toBe("managed");

    await s.setActiveView("overview"); // collapse: [llm-path, svcs]
    const collapsed = spacingScope({ model: M(s), scene: S(s), targets: sel("app-server", "llm-path") });
    expect(collapsed.ok).toBe(false);
    // 순차 배치가 w/h 를 읽으므로 프리셋 축소 카드를 쓰면 펼칠 때 어긋난다.
    if (!collapsed.ok) expect(collapsed.reason).toBe("collapsed");
  });
});

describe("suggestGap — 평균이 아니라 양수 median", () => {
  it("2차원 배치에서 음수 인접 간격을 걸러 낸다", async () => {
    const s = await loaded();
    // `crm-server` → `rds` 는 양수 간격, 같은 열에 쌓인 `rds` ↔ `llm-path` 는 음수 간격 — 평균은 음수다.
    const r = rectsOf(s);
    const crmServer = r.get("crm-server")!;
    const rds = r.get("rds")!;
    const llm = r.get("llm-path")!;
    const positive = rds.x - (crmServer.x + crmServer.w);
    const negative = llm.x - (rds.x + rds.w);
    expect(positive).toBeGreaterThan(0); // 전제
    expect(positive + negative).toBeLessThan(0); // 전제: 평균을 쓰면 음수가 나온다
    expect(suggestGap({ scene: S(s), targets: sel("crm-server", "rds", "llm-path"), axis: "h" })).toBe(positive);
  });

  it("양수 표본이 없으면 엔진 기본값 24", async () => {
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
    expect(suggestGap({ scene: S(s), targets: sel("a", "b"), axis: "h" })).toBe(24);
  });
});

describe("planEvenSpacing — 첫 요소 고정, 뒤를 밀어낸다", () => {
  it("주축 간격이 정확히 gap 이 되고 부축은 그대로다", async () => {
    const s = await loaded();
    const ids = ["app-server", "crm-server", "rds", "llm-path"];
    const before = rectsOf(s);
    const p = spacing(s, ids, "h", 40);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
    const after = rectsOf(s);

    const sorted = [...ids].sort((a, b) => before.get(a)!.x - before.get(b)!.x);
    // 첫 요소는 제자리.
    expect(after.get(sorted[0]!)!.x).toBe(before.get(sorted[0]!)!.x);
    for (let i = 1; i < sorted.length; i++) {
      const prev = after.get(sorted[i - 1]!)!;
      const cur = after.get(sorted[i]!)!;
      expect(cur.x - (prev.x + prev.w), `${sorted[i]} 의 간격`).toBe(40);
      // 부축(y)은 건드리지 않는다.
      expect(cur.y).toBe(before.get(sorted[i]!)!.y);
    }
    expect(validate(parseDocument(s.getState().source).data).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("수직축도 같다", async () => {
    const s = await loaded();
    const ids = ["app-server", "crm-server", "rds"];
    const before = rectsOf(s);
    const p = spacing(s, ids, "v", 12);
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    const after = rectsOf(s);
    const sorted = [...ids].sort((a, b) => before.get(a)!.y - before.get(b)!.y);
    for (let i = 1; i < sorted.length; i++) {
      const prev = after.get(sorted[i - 1]!)!;
      expect(after.get(sorted[i]!)!.y - (prev.y + prev.h)).toBe(12);
      expect(after.get(sorted[i]!)!.x).toBe(before.get(sorted[i]!)!.x);
    }
  });

  it("**선택 밖 노드가 안 움직인다** — 정렬과 같은 bake 계약", async () => {
    const s = await loaded();
    const ids = ["rds", "crm-server"];
    const before = rectsOf(s);
    const p = spacing(s, ids, "h", 30);
    if (!p.ok) throw new Error(p.message);
    expect(p.bakedCount).toBeGreaterThan(0);
    await s.dispatch(p.ops);
    // 선택분의 **자손**은 부모를 따라 움직인다 — 정상이다(위 정렬 테스트와 같은 규칙).
    const kin = [...ids, ...ids.flatMap((id) => [...(M(s).nodes.get(id)?.childIds ?? [])])];
    expect(movedOutside(before, rectsOf(s), kin)).toEqual([]);
  });

  it("**겹침이 생기지 않는다** — gap ≥ 0 의 순차 배치라 구조적으로 불가능하다", async () => {
    const s = await loaded();
    const ids = ["app-server", "crm-server", "rds", "llm-path"];
    const p = spacing(s, ids, "h", 0);
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    const r = rectsOf(s);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = r.get(ids[i]!)!;
        const b = r.get(ids[j]!)!;
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${ids[i]} ↔ ${ids[j]}`).toBe(false);
      }
    }
  });

  it("음수 gap 은 0 으로 클램프한다 — 겹치라는 지시를 받지 않는다", async () => {
    const s = await loaded();
    const p = spacing(s, ["rds", "crm-server"], "h", -50);
    if (!p.ok) throw new Error(p.message);
    expect(p.gap).toBe(0);
  });

  it("소수 gap 은 반올림한다 — 드래그가 아니라 타이핑이지만 소스를 깔끔하게 둔다", async () => {
    const s = await loaded();
    const p = spacing(s, ["rds", "crm-server"], "h", 17.6);
    if (!p.ok) throw new Error(p.message);
    expect(p.gap).toBe(18);
  });

  it("이미 그 간격이어도 **좌표 없는 노드는 굳힌다** — 없으면 ELK 가 다시 놓는다", async () => {
    const s = await loaded();
    const ids = ["rds", "crm-server"];
    // 두 노드 다 좌표가 없다(ELK 배치분).
    expect(M(s).nodes.get("rds")?.def.position).toBeUndefined();
    const gap = suggestGap({ scene: S(s), targets: sel(...ids), axis: "h" });
    const p = spacing(s, ids, "h", gap);
    if (!p.ok) throw new Error(p.message);
    expect(p.movedCount).toBe(0); // 이미 그 간격이다
    await s.dispatch(p.ops);
    for (const id of ids) expect(M(s).nodes.get(id)?.def.position, id).toBeDefined();
  });

  it("undo 가 바이트를 복원한다", async () => {
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    size: {w: 900, h: 600}",
        "    children:",
        "      - {id: a, position: {x: 0, y: 0}}      # 첫째",
        "      - {id: b, position: {x: 300, y: 0}}    # 둘째",
        "",
      ].join("\n"),
    );
    const src = s.getState().source;
    const p = spacing(s, ["a", "b"], "h", 8);
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    expect(s.getState().source).not.toBe(src);
    await s.undo();
    expect(s.getState().source).toBe(src);
  });

  it("배너가 축·간격·bake 를 밝힌다", async () => {
    const s = await loaded();
    const p = spacing(s, ["rds", "crm-server"], "h", 30);
    if (!p.ok) throw new Error(p.message);
    const msg = describeSpacing(p);
    expect(msg).toContain("horizontal spacing to 30");
    expect(msg).toMatch(/\d+ positions? fixed in the document/);
    expect(msg).toContain("Mod+Z");
  });
});

describe("#64 겹침 예보 — 누르기 전에 안다", () => {
  const ALL8 = ["user", "cdn", "lb", "web", "api", "worker", "db", "cache"];

  it("**같은 선택에서 방향에 따라 재앙과 무해가 갈린다** — 이 항목의 근거", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const f = (op: AlignOp) => forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op });
    // 8개가 x 로 퍼져 있고 y 는 거의 같다 → x 를 접으면 무너지고, y 를 접으면 손해가 없다.
    expect(f("left").pairs).toBe(21);
    expect(f("left").total).toBe(28);
    expect(f("top").pairs).toBe(1);
  });

  it("구제책 축은 정렬 축과 **수직**이다", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const f = (op: AlignOp) => forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op });
    expect(f("left").remedy).toBe("v");
    expect(f("hcenter").remedy).toBe("v");
    expect(f("right").remedy).toBe("v");
    expect(f("top").remedy).toBe("h"); // 1쌍이라도 겹치면 축을 준다
  });

  it("겹침이 없으면 remedy 도 없다 — 툴팁에 아무 말도 붙지 않는다", async () => {
    const s = await loaded();
    // platform 최상위 3개 중 user·vpn 은 나란하고 상단 정렬은 겹침을 만들지 않는다.
    const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel("user", "vpn"), op: "top" });
    expect(f.pairs).toBe(0);
    expect(f.remedy).toBeNull();
    expect(describeForecast(f)).toBeNull();
  });

  it("거부되는 선택은 0 을 준다 — 툴팁이 거부 문구를 우선한다", async () => {
    const s = await loaded();
    const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel("user"), op: "left" });
    expect(f).toEqual({ pairs: 0, total: 0, remedy: null });
  });

  it("**예보와 실행 결과가 같은 수다** — 두 벌이면 경고가 거짓말이 된다", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    for (const op of ["left", "top", "hcenter", "vcenter", "right", "bottom"] as const) {
      const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op });
      const p = plan(s, ALL8, op);
      expect(p.ok).toBe(true);
      if (!p.ok) continue;
      expect(p.overlapPairs).toBe(f.pairs);
      expect(p.remedy).toBe(f.remedy);
    }
  });

  it("**딱 맞닿은 것은 겹침이 아니다** — gap 0 균등 배치가 경고를 켜면 안 된다", async () => {
    // 두 카드가 경계를 정확히 공유하는 문서. `top` 정렬은 y 를 그대로 두므로 맞닿은 상태가 유지된다.
    const touching = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A, position: [0, 0], size: [160, 84]}",
      "  - {id: b, label: B, position: [160, 0], size: [160, 84]}",
      "",
    ].join("\n");
    const s = await loaded(touching);
    const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel("a", "b"), op: "top" });
    expect(f.pairs).toBe(0);
    expect(f.remedy).toBeNull();
    // 반대로 1px 이라도 파고들면 겹침이다.
    const over = touching.replace("position: [160, 0]", "position: [159, 0]");
    const s2 = await loaded(over);
    expect(forecastOverlap({ model: M(s2), scene: S(s2), targets: sel("a", "b"), op: "top" }).pairs).toBe(1);
  });

  it("예보 문구가 쌍 수와 구제 축을 말한다", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const msg = describeForecast(forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op: "left" }));
    expect(msg).toContain("21 of 28");
    expect(msg).toContain("vertical");
    expect(msg).toContain("Spacing ▾");
  });

  it("배너도 숫자로 끝내지 않고 구제책을 이름으로 말한다", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const p = plan(s, ALL8, "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const banner = describeAlign(p);
    expect(banner).toContain("21 pairs overlap");
    expect(banner).toContain("even vertical spacing");
  });

  it("**구제책이 실제로 듣는다** — 좌정렬 21쌍 → 세로 균등 → 0쌍", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const rel = (pid: string | null, abs: { x: number; y: number }) => s.toRelativePositionIn(pid, abs);
    const count = (): number => {
      const rs = ALL8.map((id) => S(s).nodes.find((n) => n.id === id)!.rect);
      let n = 0;
      for (let i = 0; i < rs.length; i++)
        for (let j = i + 1; j < rs.length; j++) {
          const a = rs[i]!, b = rs[j]!;
          if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) n++;
        }
      return n;
    };
    expect(count()).toBe(0);

    const a = plan(s, ALL8, "left");
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(await s.dispatch(a.ops)).toBe(true);
    expect(count()).toBe(21); // 예보한 그대로

    const axis: SpacingAxis = a.remedy!;
    const gap = suggestGap({ scene: S(s), targets: sel(...ALL8), axis });
    const sp = planEvenSpacing({ model: M(s), scene: S(s), writable: W(s), targets: sel(...ALL8), axis, gap, toRelativeIn: rel });
    expect(sp.ok).toBe(true);
    if (!sp.ok) return;
    expect(await s.dispatch(sp.ops)).toBe(true);
    expect(count()).toBe(0); // 구제 완료
  });
});
