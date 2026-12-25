/**
 * flow 컬렉션에서 항목·pair 를 지울 때 **구분자 하나**를 함께 먹는 스팬 — 그 스캔이 주석에 눈이
 * 멀어 있었다(백로그 #11 의 "`removeFlowSeqItem` 중복" 이 감추고 있던 정확성 결함).
 *
 * 두 증상이 있고 각각 다른 함수에서 난다:
 *
 * 1. **구분자 뒤 주석** — `removeFlowSeqItem` 이 구분자 뒤 공백을 전부 먹어 `[` 와 `#` 가 붙는다.
 *    YAML 에서 주석은 앞에 공백이 있어야 하므로 `MISSING_CHAR` 로 문서가 깨진다. 손상 가드(ADR
 *    0005)가 잡아 파일은 안 망가지지만, studio 에서는 op 전체가 취소되고 `E999` 만 뜬다 —
 *    **그 노드를 지울 수도 옮길 수도 없다.**
 * 2. **구분자 앞 주석** — 앞뒤 스캔이 `/\s/` 라 `#` 에서 멈춰 구분자를 못 찾는다. 첫 항목을 지우면
 *    쉼표가 고아로 남아 `[ , {id: b}]` → `UNEXPECTED_TOKEN`. 이쪽은 시퀀스·맵 **양쪽**에 있다.
 *
 * 이 파일은 두 증상을 고정하고, 주석이 없는 모양의 **바이트가 그대로임**도 함께 고정한다 —
 * `document.test.ts:632` 의 "구분자와 공백까지 흡수한다" 골든이 그 미용을 계약으로 들고 있다.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { applyOpsToSource } from "./document.js";
import { applyOps, validate } from "@archflow/core";
import { parseDocument } from "./document.js";
import type { DocPatchOp } from "@archflow/core";

/** 소스 패치 결과가 유효 YAML 인지 + core 와 의미가 같은지. */
function bothWays(src: string, ops: DocPatchOp[]): { out: string; errors: string[]; same: boolean } {
  const out = applyOpsToSource(src, ops);
  const re = YAML.parseDocument(out);
  const { data } = parseDocument(src);
  const { doc } = validate(data);
  const core = applyOps(doc!, ops).doc;
  const fromSource = validate(YAML.parse(out)).doc;
  return {
    out,
    errors: re.errors.map((e) => e.code as string),
    same: JSON.stringify(fromSource) === JSON.stringify(core),
  };
}

describe("flow 구분자 흡수 — 구분자 뒤 주석 (#11)", () => {
  it("첫 항목 제거가 `[` 와 `#` 를 붙이지 않는다", () => {
    const src = "version: 1\nnodes: [{id: a}, # b 는 왜 있나\n  {id: b}]\n";
    const r = bothWays(src, [{ op: "node.remove", id: "a" }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
    expect(r.out).toContain(" # b 는 왜 있나");
  });

  it("공백 여러 칸·탭도 한 칸은 남긴다", () => {
    for (const gap of ["  ", "   ", "\t"]) {
      const src = `version: 1\nnodes: [{id: a},${gap}# 주석\n  {id: b}]\n`;
      const r = bothWays(src, [{ op: "node.remove", id: "a" }]);
      expect(r.errors, JSON.stringify(gap)).toEqual([]);
      expect(r.same).toBe(true);
    }
  });

  it("엣지·뷰·자식 시퀀스에서도 같다", () => {
    const edges = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges: ["a -> b", # 왜 역방향인가\n  "b -> a"]\n';
    expect(bothWays(edges, [{ op: "edge.remove", id: "a->b~0" }]).errors).toEqual([]);

    const children = "version: 1\nnodes:\n  - id: p\n    children: [{id: a}, # a 는 임시\n      {id: b}]\n";
    const r = bothWays(children, [{ op: "node.remove", id: "a" }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });

  it("node.move 도 같은 스팬을 쓴다 — 옮길 수 있어야 한다", () => {
    const src = "version: 1\nnodes: [{id: a}, # a 설명\n  {id: b}]\n";
    const r = bothWays(src, [{ op: "node.move", id: "a", parentId: null, index: 1 }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });

  it("맵 pair 제거도 `{` 와 `#` 를 붙이지 않는다", () => {
    // 거울면 — 원래 정상이었다. 통합이 이쪽을 깨뜨리지 않는지 지킨다.
    const src = "version: 1\nnodes: [{label: L, # id 는 아래\n  id: a}]\n";
    const r = bothWays(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });
});

describe("flow 구분자 흡수 — 구분자 앞 주석 (#11)", () => {
  it("쉼표가 다음 줄에 있어도 첫 항목을 지울 수 있다", () => {
    // 주석이 항목과 그 뒤 구분자 **사이**에 있다. 예전에는 `/\s/` 스캔이 `#` 에서 멈춰 쉼표를
    // 못 먹고 `[ , {id: b}]` 를 남겼다 → UNEXPECTED_TOKEN.
    const src = "version: 1\nnodes: [{id: a} # a 설명\n  , {id: b}]\n";
    const r = bothWays(src, [{ op: "node.remove", id: "a" }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });

  it("맵 pair 쪽도 같다", () => {
    const src = "version: 1\nnodes: [{label: L # 라벨 설명\n  , id: a}]\n";
    const r = bothWays(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });
});

describe("flow 구분자 흡수 — 주석 없는 모양은 바이트가 그대로 (#11)", () => {
  const cases: [string, string, DocPatchOp[]][] = [
    [
      "첫 항목(골든 document.test.ts:632)",
      "version: 1\nnodes: [{id: a}, {id: b}]\n",
      [{ op: "node.remove", id: "a" }],
    ],
    ["중간 항목", "version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\n", [{ op: "node.remove", id: "b" }]],
    ["마지막 항목", "version: 1\nnodes: [{id: a}, {id: b}]\n", [{ op: "node.remove", id: "b" }]],
    ["후행 쉼표", "version: 1\nnodes: [{id: a}, {id: b},]\n", [{ op: "node.remove", id: "a" }]],
    ["변칙 공백", "version: 1\nnodes: [{id: a},{id: b} ,  {id: c}]\n", [{ op: "node.remove", id: "b" }]],
    [
      "여러 줄 flow",
      "version: 1\nnodes: [\n  {id: a},\n  {id: b}]\n",
      [{ op: "node.remove", id: "a" }],
    ],
    [
      "맵 첫 pair",
      "version: 1\nnodes: [{label: L, id: a}]\n",
      [{ op: "node.set", id: "a", field: "label", value: undefined }],
    ],
  ];
  const expected = new Map<string, string>([
    ["첫 항목(골든 document.test.ts:632)", "version: 1\nnodes: [{id: b}]\n"],
    ["마지막 항목", "version: 1\nnodes: [{id: a}]\n"],
  ]);

  for (const [name, src, ops] of cases) {
    it(name, () => {
      const out = applyOpsToSource(src, ops);
      expect(YAML.parseDocument(out).errors).toEqual([]);
      const want = expected.get(name);
      if (want !== undefined) expect(out).toBe(want);
    });
  }
});

/**
 * 삽입 `index` 정의역 — io 도 **core 와 같은 술어**로 거부한다(백로그 #11). 예전에는 음수가
 * 조용한 append(→ doc↔source 분기), 소수가 생 `TypeError` 로 나갔다.
 */
describe("삽입 index 정의역 — io (#11)", () => {
  const src = "version: 1\nnodes:\n  - id: p\n    children:\n      - {id: a}\n      - {id: b}\n";
  const bad = [-1, -2, 0.5, 1.5, NaN, Infinity];

  it("node.add·node.move·edge.add 를 SourcePatchError 로 거부한다", () => {
    for (const index of bad) {
      expect(() => applyOpsToSource(src, [{ op: "node.add", parentId: "p", node: { id: "c" }, index }]),
        String(index)).toThrow(/integer of 0 or more/);
      expect(() => applyOpsToSource(src, [{ op: "node.move", id: "a", parentId: null, index }]))
        .toThrow(/integer of 0 or more/);
      expect(() => applyOpsToSource(src, [{ op: "edge.add", edge: { from: "a", to: "b" }, index }]))
        .toThrow(/integer of 0 or more/);
    }
  });

  it("거부는 소스를 건드리지 않는다", () => {
    try {
      applyOpsToSource(src, [{ op: "node.add", parentId: "p", node: { id: "c" }, index: -1 }]);
    } catch {
      /* 기대된 거부 */
    }
    expect(applyOpsToSource(src, [])).toBe(src);
  });

  it("flow 표기에서도 같다 — 예전에는 표기별로 다른 결과를 냈다", () => {
    const flow = "version: 1\nnodes:\n  - id: p\n    children: [{id: a}, {id: b}]\n";
    expect(() => applyOpsToSource(flow, [{ op: "node.add", parentId: "p", node: { id: "c" }, index: -1 }]))
      .toThrow(/integer of 0 or more/);
    expect(() => applyOpsToSource(flow, [{ op: "node.move", id: "a", parentId: null, index: -1 }]))
      .toThrow(/integer of 0 or more/);
  });

  it("합법 정의역은 core 와 같은 결과를 낸다", () => {
    for (const index of [0, 1, 2, 99]) {
      const r = bothWays(src, [{ op: "node.add", parentId: "p", node: { id: "c" }, index }]);
      expect(r.errors, String(index)).toEqual([]);
      expect(r.same, String(index)).toBe(true);
    }
  });
});
