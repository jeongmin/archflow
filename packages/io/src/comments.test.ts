/**
 * 주석 소유권 — **앞줄 주석은 그 다음 항목의 것이다**(백로그 #38).
 *
 * YAML 에서 항목 앞 자기 줄에 있는 `#` 주석은 그 항목의 `commentBefore` 다(파서 모델). 그런데
 * `itemLineStart` 가 항목 **range** 의 줄 시작을 삽입점으로 주는데 **주석 줄은 range 밖**이라,
 * index 삽입이 주석과 그 주인 사이를 파고들어 **주석이 새 항목의 것으로 바뀌었다**.
 *
 * 결과 YAML 이 유효해서 손상 가드(ADR 0005)가 못 잡고 진단도 0건이다 — 저장하면 주석의 의미가
 * 조용히 바뀐다. 픽스처의 `svcs` 자식엔 주석이 없어 기존 테스트로도 안 잡혔다. 그래서 이 파일을
 * 먼저 쓰고(전부 실패) 구현을 고쳤다.
 *
 * 세 경로가 같은 삽입점을 쓴다: `node.add`(index) · `edge.add`(index) · `node.move`(목적지).
 *
 * > [!note] **제거 쪽은 일부러 대칭으로 만들지 않았다** — 아래 마지막 describe 가 그 현재 동작을
 * > 고정한다. 근거는 `docs/backlog.md` #52.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import * as YAML from "yaml";
import { applyOps, hashValue, validate, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

/** 자식 시퀀스만 있는 최소 문서. */
const doc = (kids: string[]): string =>
  // 빈 줄은 **진짜로 비워** 둔다 — 들여쓰기만 있는 줄은 `trim()` 검사와 원문 단정이 서로 달라진다.
  ["version: 1", "nodes:", "  - id: p", "    children:", ...kids.map((k) => (k === "" ? "" : `      ${k}`)), ""].join("\n");
/** 자식 영역 줄들만 — 주석과 항목의 **상대 순서**를 보려면 줄 배열이어야 한다. */
const kidsOf = (src: string): string[] =>
  src
    .split("\n")
    .filter((l) => /^ {6}\S/.test(l))
    .map((l) => l.trim());

const addAt = (index: number): DocPatchOp => ({ op: "node.add", parentId: "p", node: { id: "new" }, index });

describe("node.add(index) — 주석과 그 주인 사이를 파고들지 않는다", () => {
  it("대상 항목 앞 주석은 **대상에게** 남는다", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b 는 결제 게이트웨이다", "- {id: b}"]), [addAt(1)]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "- id: new", "# b 는 결제 게이트웨이다", "- {id: b}"]);
  });

  it("주석이 여러 줄이면 블록 전체가 대상에게 남는다", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# 첫 줄", "# 둘째 줄", "- {id: b}"]), [addAt(1)]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "- id: new", "# 첫 줄", "# 둘째 줄", "- {id: b}"]);
  });

  it("index 0 — 첫 항목 앞 주석도 그 항목에게 남는다", () => {
    const out = applyOpsToSource(doc(["# a 는 첫 서비스다", "- {id: a}", "- {id: b}"]), [addAt(0)]);
    expect(kidsOf(out)).toEqual(["- id: new", "# a 는 첫 서비스다", "- {id: a}", "- {id: b}"]);
  });

  it("빈 줄 + 주석이면 그 묶음 전체 앞으로 들어간다 — 시각적 그룹이 깨지지 않는다", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "", "# b 설명", "- {id: b}"]), [addAt(1)]);
    // 빈 줄은 `kidsOf` 가 걸러내므로 원문으로 확인한다
    expect(out).toContain("      - {id: a}\n      - id: new\n\n      # b 설명\n      - {id: b}");
  });

  it("주석 뒤 빈 줄도 함께 넘긴다", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b 설명", "", "- {id: b}"]), [addAt(1)]);
    expect(out).toContain("      - {id: a}\n      - id: new\n      # b 설명\n\n      - {id: b}");
  });

  it("주석이 없으면 예전과 같다 — 빈 줄만 있는 경우를 건드리지 않는다", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "", "- {id: b}"]), [addAt(1)]);
    expect(out).toContain("      - {id: a}\n\n      - id: new\n      - {id: b}");
  });

  it("앞 항목의 **줄끝** 주석은 원래도 문제가 없었다 — 회귀 방지", () => {
    const out = applyOpsToSource(doc(["- {id: a}   # a 설명", "- {id: b}"]), [addAt(1)]);
    expect(kidsOf(out)).toEqual(["- {id: a}   # a 설명", "- id: new", "- {id: b}"]);
  });

  it("append(index 없음)는 마지막 항목 뒤 — 주석과 무관", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b 설명", "- {id: b}"]), [
      { op: "node.add", parentId: "p", node: { id: "new" } },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "# b 설명", "- {id: b}", "- id: new"]);
  });
});

/**
 * 합성 문서가 아니라 **실제 픽스처**로 확인한다 — 이 결함이 위험한 이유가 픽스처에 그대로 있다:
 * `# ── 외부 ──` 와 `# ── AWS 운영망 ──` 는 항목 설명이 아니라 **구역 헤더**다. index 삽입이 그것을
 * 파고들면 헤더가 새 노드의 것이 되어 문서 구조가 잘못 읽힌다.
 */
describe("실제 픽스처의 구역 헤더", () => {
  const FIXTURE = readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/platform.arch.yaml"), "utf-8");

  it("최상위 index 2 삽입이 `# ── AWS 운영망 ──` 헤더를 훔치지 않는다", () => {
    // 최상위 index 2 = `cloud` 자리. 그 앞에 빈 줄 + 구역 헤더가 있다.
    const out = applyOpsToSource(FIXTURE, [{ op: "node.add", parentId: null, node: { id: "newbox" }, index: 2 }]);
    const lines = out.split("\n");
    const header = lines.findIndex((l) => l.includes("── AWS 운영망"));
    const newNode = lines.findIndex((l) => l.includes("id: newbox"));
    const awsProd = lines.findIndex((l) => l.includes("id: cloud"));
    // 새 노드 → (빈 줄) → 헤더 → cloud 순서여야 한다
    expect(newNode).toBeLessThan(header);
    expect(header).toBeLessThan(awsProd);
    // `# ── 외부 ──` 는 그대로 user 앞에 있다
    const outer = lines.findIndex((l) => l.includes("── 외부"));
    expect(outer).toBeLessThan(lines.findIndex((l) => l.includes("id: user")));
    expect(lines.findIndex((l) => l.includes("id: vpn"))).toBeLessThan(newNode);
  });

  it("`# ── 외부 ──` 앞(index 0)에 넣으면 헤더가 user 에게 남는다", () => {
    const out = applyOpsToSource(FIXTURE, [{ op: "node.add", parentId: null, node: { id: "first" }, index: 0 }]);
    const lines = out.split("\n");
    expect(lines.findIndex((l) => l.includes("id: first"))).toBeLessThan(lines.findIndex((l) => l.includes("── 외부")));
  });

  it("주석 개수가 변하지 않는다 — 복제도 소실도 없다", () => {
    const count = (t: string): number => (t.match(/^\s*#/gm) ?? []).length;
    const out = applyOpsToSource(FIXTURE, [{ op: "node.add", parentId: null, node: { id: "newbox" }, index: 2 }]);
    expect(count(out)).toBe(count(FIXTURE));
  });
});

describe("edge.add(index) — 같은 삽입점을 쓴다", () => {
  const edgeDoc = (items: string[]): string =>
    ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", ...items.map((i) => `  ${i}`), ""].join("\n");

  it("대상 엣지 앞 주석은 그 엣지에게 남는다", () => {
    const out = applyOpsToSource(edgeDoc(['- "a -> b"', "# 두 번째 엣지 설명", '- "b -> a"']), [
      { op: "edge.add", edge: { from: "a", to: "b", kind: "x" }, index: 1 },
    ]);
    // `nodes:` 항목도 같은 2칸 들여쓰기라 **edges 섹션 이후**만 본다
    const lines = out.split("\n");
    const from = lines.findIndex((l) => l.startsWith("edges:"));
    expect(
      lines
        .slice(from + 1)
        .filter((l) => /^ {2}\S/.test(l))
        .map((l) => l.trim()),
    ).toEqual(['- "a -> b"', '- "a -> b : x"', "# 두 번째 엣지 설명", '- "b -> a"']);
  });
});

describe("node.move(목적지) — 같은 삽입점을 쓴다", () => {
  it("옮겨 온 노드가 목적지 주석 앞에 놓인다", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b 설명", "- {id: b}", "- {id: c}"]), [
      { op: "node.move", id: "c", parentId: "p", index: 1 },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "- {id: c}", "# b 설명", "- {id: b}"]);
  });

  it("문서 전체가 다시 파싱되고 의미가 보존된다", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b 설명", "- {id: b}", "- {id: c}"]), [
      { op: "node.move", id: "c", parentId: "p", index: 1 },
    ]);
    expect(out).toContain("# b 설명");
    // 주석이 한 번만 나온다 — 복제되지 않았다
    expect(out.split("# b 설명").length - 1).toBe(1);
  });
});

/**
 * **제거·이동-출발 쪽은 대칭으로 만들지 않았다** — 그 판단을 여기서 고정한다(백로그 #52).
 *
 * ADR 0004 가 "삽입만 고치면 제거가 그 상태를 만든다" 는 교훈을 남겼지만, 그 사례는 제거 경로가
 * **무효 YAML** 을 쓰는 정확성 결함이었다. 여기는 다르다 — 양쪽 다 유효한 YAML 이고, "주석을 누가
 * 소유하는가" 라는 **판단**이다. 그리고 파서는 섹션 헤더와 항목 설명을 구분할 수 없다:
 *
 * ```yaml
 * nodes:
 *   # ── 외부 ──────────────
 *   - {id: user}      ← 이 주석은 user 의 것이 아니라 **구역**의 것이다(픽스처가 그렇게 쓴다)
 * ```
 *
 * `user` 를 지울 때 주석을 함께 지우면 **구역 헤더가 사라진다** — 눈에 보이지 않는 데이터 손실이다.
 * 남기면 다음 항목을 설명하는 것처럼 읽히지만 그것은 diff 에 보이고 되돌릴 수 있다. 둘 다 불완전한데,
 * 되돌릴 수 있는 쪽을 골랐다.
 */
describe("제거·이동-출발은 주석을 남긴다 (의도된 비대칭, #52)", () => {
  it("node.remove — 주석은 남는다(지우지 않는다)", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b 설명", "- {id: b}", "- {id: c}"]), [
      { op: "node.remove", id: "b" },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "# b 설명", "- {id: c}"]);
  });

  it("node.move — 주석은 출발지에 남는다(따라가지 않는다)", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b 설명", "- {id: b}", "- {id: c}"]), [
      { op: "node.move", id: "b", parentId: "p", index: 2 },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "# b 설명", "- {id: c}", "- {id: b}"]);
  });

  it("픽스처의 구역 헤더가 이 판단의 근거다 — 지우면 안 되는 주석이 실제로 있다", () => {
    // `# ── 외부 ──` 는 `user` 의 설명이 아니라 그 아래 묶음의 헤더다.
    const src = ["version: 1", "nodes:", "  # ── 외부 ──", "  - {id: user}", "  - {id: vpn}", ""].join("\n");
    const out = applyOpsToSource(src, [{ op: "node.remove", id: "user" }]);
    expect(out).toContain("# ── 외부 ──");
  });
});

/**
 * **엣지 강등의 무손실 조건** — §10.1 은 객체 엣지의 문자열 강등을 *"무손실 왕복이 확인될 때만"*
 * 으로 조건화했는데, 구현은 필드 표현 가능성만 보고 **주석은 세지 않았다**. 그래서 항목을 통째로
 * 문자열로 갈아치우며 그 안 주석이 조용히 사라졌다 — 진단 0건, 손상 가드도 침묵(유효 YAML).
 *
 * 이 경로는 **출하된 버튼 둘**이 밟는다: 엣지 인스펙터 waypoints "모두 제거"(`EdgeInspector`)와
 * 마지막 waypoint 더블클릭 제거(`InteractiveEdge`). 둘 다 `edge.set waypoints undefined` 를 낸다.
 */
describe("엣지 강등은 주석을 잃지 않는다 (#11 · §10.1)", () => {
  const withComments = [
    "version: 1",
    "nodes: [{id: a}, {id: b}]",
    "edges:",
    "  - from: a",
    "    to: b            # 목적지는 손으로 골랐다",
    "    waypoints: [[100, 200]]",
    "",
  ].join("\n");

  it("주석이 있으면 강등하지 않고 객체 표기를 유지한다", () => {
    const out = applyOpsToSource(withComments, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("# 목적지는 손으로 골랐다");
    expect(out).toContain("from: a"); // 객체 표기 유지
    expect(out).not.toContain('"a -> b"');
    // 데이터는 core 와 같다
    const core = applyOps(validate(parseDocument(withComments).data).doc!, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]).doc;
    expect(hashValue(validate(YAML.parse(out)).doc)).toBe(hashValue(core));
  });

  it("앞줄 주석도 지킨다", () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - from: a",
      "    to: b",
      "    # 이 경유점은 겹침을 피하려고 넣었다",
      "    waypoints: [[100, 200]]",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "a->b~0", field: "style", value: { width: 2 } }]);
    expect(out).toContain("# 이 경유점은");
  });

  it("주석이 없으면 예전처럼 강등한다 — 규범 표기 복귀는 유지된다", () => {
    const clean = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - from: a",
      "    to: b",
      "    waypoints: [[100, 200]]",
      "",
    ].join("\n");
    const out = applyOpsToSource(clean, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]);
    expect(out).toContain('- "a -> b"');
    expect(out).not.toContain("from: a");
  });

  /**
   * 앵커 쪽은 **고친 결함이 아니라 보수적 선택**이다. 앵커는 항목 range 밖이라 강등해도 살아남고
   * (`&e1 "a -> b"`) 별칭도 해소된다 — 그래서 이 단정은 mutant 로 되돌려도 실패하지 않는다.
   * 그럼에도 막는 이유: 같은 앵커를 **엣지 항목으로** 별칭한 문서(`edges: [&e1 {...}, *e1]`)에서
   * 강등은 별칭 사이트까지 문자열로 바꾸는데 `core.applyOps` 는 한 항목만 바꾼다 → doc↔source
   * 분기(#9 의 가족). 덜 고쳐 쓰는 쪽이 안전하고, ADR 0004 가 앵커 붙은 flow 항목 제거를 거부한
   * 선례와 같은 방향이다. #9 가 정해지면 다시 볼 자리다.
   */
  it("앵커가 붙은 엣지도 강등하지 않는다 — 보수적 선택(#9)", () => {
    const anchored = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - &e1 {from: a, to: b, waypoints: [[1, 2]]}",
      "x-ref: *e1",
      "",
    ].join("\n");
    const out = applyOpsToSource(anchored, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("&e1");
  });
});

/**
 * **`view.upsert` 는 이제 필드 단위로 고친다** (백로그 #80 — 2026-08-07).
 *
 * 이 자리에는 "항목을 통째로 다시 쓴다 — 지금은 그것이 수용된 한계다" 를 **현행 고정**하는 검사가
 * 있었다. 그 독블록이 근거 셋을 적어 뒀고 *"결정이 내려져 동작이 바뀌면 여기서 신호가 온다"* 고
 * 했는데, 실제로 그 신호가 왔다. 셋 중 둘이 닫혔다:
 *
 * - 필드 단위는 앵커를 **보존**하게 되어 **#9**(앵커 값 치환의 doc↔source 의미 분기)에 정면으로
 *   들어간다 → **#9 는 #56 Phase 2 가 닫았다**(2026-08-02). 이제 `planAnchorWrite`(ADR 0006
 *   Phase 2)가 그 정책을 갖는다.
 * - 주석 "소실" 을 "낡음" 으로 바꾸는 판단은 **#52** 미결 → **#52 는 (a) 현행 유지로 확정**됐다
 *   (2026-08-01).
 *
 * 셋째("core 는 `structuredClone` 통째 교체라 필드 단위는 op 의미의 재정의다")는 여전히 유효한
 * 지적이라 **결과 문서 동일성으로 답한다** — 아래 마지막 검사가 `hashValue` 로 그것을 고정한다.
 *
 * 무엇이 좋아졌나(실측, `platform`): **값을 안 바꾼 `view.upsert` 가 바이트를 하나도 안 건드린다**.
 * 예전에는 그것만으로 한 줄 flow 뷰가 6줄 블록으로 폭발했다(101줄 → 106줄).
 */
describe("view.upsert 는 필드 단위로 고친다 (#80)", () => {
  const src = readFileSync(
    resolvePath(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/platform.arch.yaml"),
    "utf-8",
  );
  const viewsOf = (text: string) => (parseDocument(text).data as { views: Record<string, unknown>[] }).views;

  it("**값을 안 바꾸면 바이트가 그대로다** — 세 뷰 전부", () => {
    for (const v of viewsOf(src)) {
      const out = applyOpsToSource(src, [{ op: "view.upsert", view: v as never }]);
      expect(out, `뷰 ${String(v.id)}`).toBe(src);
    }
  });

  it("바꾼 필드의 줄만 달라진다 — 항목 안 주석·표기가 산다", () => {
    // `overview` 에 이미 있는 필드를 고친다(없는 필드를 주면 추가라 줄이 는다 — 아래 따로 본다).
    const v = { ...viewsOf(src).find((x) => x.id === "overview")!, label: "Bird" };
    const out = applyOpsToSource(src, [{ op: "view.upsert", view: v as never }]);
    // 예전에는 이 둘이 사라졌다.
    expect(out).toContain("match: {}                                  # 전부 포커스");
    expect(out).toContain("# 저장된 collapse 상태");
    expect(out).toContain("collapse: [llm-path, svcs]"); // block 으로 안 펼쳐진다
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
  });

  it("한 줄 flow 뷰는 한 줄로 남는다 — 폭발하지 않는다", () => {
    expect(src).toContain("- {id: auth-view,");
    const v = { ...viewsOf(src).find((x) => x.id === "auth-view")!, label: "auth" };
    const out = applyOpsToSource(src, [{ op: "view.upsert", view: v as never }]);
    expect(out).toContain("- {id: auth-view,");
    expect(out).toContain("label: auth");
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
  });

  it("flow 항목 안 주석도 산다 — 예전에는 같이 사라졌다", () => {
    const flow = "version: 1\nnodes: [{id: a}]\nviews: [{id: v1, # 왜 이 뷰인가\n  others: dim}] # 뷰 목록\n";
    const out = applyOpsToSource(flow, [{ op: "view.upsert", view: { id: "v1", others: "hide" } }]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("# 왜 이 뷰인가");
    expect(out).toContain("# 뷰 목록");
    expect(out).toContain("others: hide");
  });

  it("flow 항목에 필드를 더해도 flow 로 남는다", () => {
    const flow = "version: 1\nnodes: [{id: a}]\nviews: [{id: v1, others: dim}]\n";
    const out = applyOpsToSource(flow, [
      { op: "view.upsert", view: { id: "v1", others: "dim", highlight: true } },
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("[{id: v1,");
    expect(out).toContain("highlight: true");
    expect(out.split("\n")).toHaveLength(flow.split("\n").length); // 줄이 안 는다
  });

  it("필드 추가·삭제도 그 줄만 건드린다", () => {
    const base = viewsOf(src).find((x) => x.id === "bedrock-view")!;
    const added = applyOpsToSource(src, [{ op: "view.upsert", view: { ...base, dimOpacity: 0.3 } as never }]);
    expect(added.split("\n")).toHaveLength(src.split("\n").length + 1);
    expect(added).toContain("dimOpacity: 0.3");

    const { focus: _drop, ...removed } = base;
    const out = applyOpsToSource(src, [{ op: "view.upsert", view: removed as never }]);
    expect(out.split("\n")).toHaveLength(src.split("\n").length - 1);
    expect(out).not.toContain("focus: highlight");
  });

  /**
   * 아래 둘은 **값이 늘어난** 경우다 — 같은 판정 함수가 "앞부분이 같으면 같다" 로 새면 편집을
   * 건너뛰어 **사용자가 시킨 변경이 조용히 사라진다**. mutant 스윕이 그 구멍을 드러냈다.
   */
  it("시퀀스에 원소가 늘어난 것을 '같다' 로 보지 않는다", () => {
    const doc = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "views:",
      "  - id: v1",
      "    collapse: [a]",
      "",
    ].join("\n");
    const out = applyOpsToSource(doc, [{ op: "view.upsert", view: { id: "v1", collapse: ["a", "b"] } }]);
    expect((parseDocument(out).data as { views: { collapse: string[] }[] }).views[0]!.collapse).toEqual(["a", "b"]);
  });

  it("중첩 맵에 키가 늘어난 것을 '같다' 로 보지 않는다", () => {
    const doc = [
      "version: 1",
      "nodes: [{id: a}]",
      "views:",
      "  - id: v1",
      "    match: {tags: [x]}",
      "",
    ].join("\n");
    const out = applyOpsToSource(doc, [
      { op: "view.upsert", view: { id: "v1", match: { tags: ["x"], mode: "all" } } },
    ]);
    expect((parseDocument(out).data as { views: { match: unknown }[] }).views[0]!.match).toEqual({
      tags: ["x"],
      mode: "all",
    });
  });

  it("**core 와 결과 문서가 같다** — 필드 단위가 op 의미를 바꾸지 않는다", () => {
    const view = { id: "overview", label: "바뀜", match: {}, collapse: ["svcs"] };
    const io = validate(parseDocument(applyOpsToSource(src, [{ op: "view.upsert", view: view as never }])).data).doc!;
    const core = applyOps(validate(parseDocument(src).data).doc!, [{ op: "view.upsert", view: view as never }]).doc;
    expect(hashValue(io)).toBe(hashValue(core));
  });
});


describe("제거의 끝 경계 — 뒤따르는 얕은 주석은 지우지 않는다 (#67 에서 발견)", () => {
  it("마지막 자식에 꼬리 주석이 있는 컨테이너를 지워도 다음 형제의 설명 주석과 들여쓰기가 남는다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: g",
      "    children:",
      "      - {id: a}",
      "      # a 꼬리",
      "  # c 설명",
      "  - {id: c}",
      "",
    ].join("\n");
    // 예전: "nodes:\n- {id: c}\n" — 주석이 사라지고 c 가 0칸으로 밀렸다.
    expect(applyOpsToSource(src, [{ op: "node.remove", id: "g" }])).toBe(
      ["version: 1", "nodes:", "  # c 설명", "  - {id: c}", ""].join("\n"),
    );
  });

  it("마지막 항목을 지워도 바로 아래의 최상위 주석은 남는다", () => {
    const src = ["version: 1", "nodes:", "  - {id: a}", "  - id: b", "    label: B", "    # b 꼬리", "# 엣지 구역", "edges: []", ""].join("\n");
    expect(applyOpsToSource(src, [{ op: "node.remove", id: "b" }])).toBe(
      ["version: 1", "nodes:", "  - {id: a}", "# 엣지 구역", "edges: []", ""].join("\n"),
    );
  });
});
