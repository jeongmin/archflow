/**
 * 편집 범위 토글이 읽는 모델 — ADR 0006 Phase 2.
 *
 * 두 가지가 조용히 틀리기 쉬워서 여기서 고정한다:
 * 1. **필드 키**를 사이트 path 의 마지막 칸에서 뽑으면 `size.w` → `w`, `tags[0]` → `0` 이 나온다.
 * 2. 별칭이 `kinds`·`meta` 처럼 op 로 못 닿는 자리에 있으면 팬아웃이 **불완전**해진다 — 일부만
 *    보내면 나머지가 앵커를 따라 함께 바뀌어 두 장부가 갈린다. 그럴 땐 아예 막아야 한다.
 */
import { describe, expect, it } from "vitest";
import { validate, type ArchDoc } from "@archflow/core";
import { extractAnchorGraph, parseDocument, type AnchorGraph } from "@archflow/io";
import { nodeFieldAtPath, scopeSummaryOf, sharedFieldsOf } from "./anchorScope.js";

function load(src: string): { graph: AnchorGraph; doc: ArchDoc } {
  const { data, doc: ydoc } = parseDocument(src);
  const doc = validate(data).doc;
  if (!doc) throw new Error(`유효하지 않은 문서: ${src}`);
  return { graph: extractAnchorGraph(ydoc, src), doc };
}

describe("sharedFieldsOf", () => {
  it("정의를 가진 필드만 담는다 — 빌려 쓰는 자리는 고를 것이 없다", () => {
    const { graph, doc } = load("version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n");
    const atA = sharedFieldsOf(graph, doc, ["nodes", 0]);
    expect([...atA.keys()]).toEqual(["label"]);
    expect(atA.get("label")).toEqual({ aliasCount: 1, targets: [{ id: "b", field: "label" }], canFanOut: true });
    expect(sharedFieldsOf(graph, doc, ["nodes", 1]).size).toBe(0);
  });

  it("별칭이 여럿이면 대상도 여럿", () => {
    const { graph, doc } = load(
      "version: 1\nnodes: [{id: a, style: &s {fill: red}}, {id: b, style: *s}, {id: c, style: *s}]\n",
    );
    expect(sharedFieldsOf(graph, doc, ["nodes", 0]).get("style")?.targets).toEqual([
      { id: "b", field: "style" },
      { id: "c", field: "style" },
    ]);
  });

  it("자손(children) 아래 앵커는 그 노드의 것이지 부모 것이 아니다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a, label: &v L}",
      "      - {id: b, label: *v}",
      "",
    ].join("\n");
    const { graph, doc } = load(src);
    expect(sharedFieldsOf(graph, doc, ["nodes", 0]).size).toBe(0);
    expect(sharedFieldsOf(graph, doc, ["nodes", 0, "children", 0]).get("label")?.targets).toEqual([
      { id: "b", field: "label" },
    ]);
  });

  it("정의와 별칭이 **같은 노드 안**에 있어도 센다 — '이 노드만' 이 성립하지 않는 경우", () => {
    const { graph, doc } = load("version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}]\n");
    const s = sharedFieldsOf(graph, doc, ["nodes", 0]).get("label");
    expect(s).toEqual({ aliasCount: 1, targets: [{ id: "a", field: "sublabel" }], canFanOut: true });
  });

  it("op 로 못 닿는 별칭이 있으면 팬아웃을 막는다", () => {
    for (const src of [
      "version: 1\nnodes: [{id: a, label: &v L}]\nkinds: {sync: {label: *v}}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nmeta: {note: *v}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nx-ref: *v\n",
      "version: 1\nnodes: [{id: a, label: &v L}, {id: b}]\nedges: [{from: a, to: b, label: *v}]\n",
    ]) {
      const { graph, doc } = load(src);
      expect(sharedFieldsOf(graph, doc, ["nodes", 0]).get("label")?.canFanOut, src).toBe(false);
    }
  });

  it("앵커가 있어도 별칭이 0개면 고를 것이 없다", () => {
    const { graph, doc } = load("version: 1\nnodes: [{id: a, label: &v L}]\n");
    expect(sharedFieldsOf(graph, doc, ["nodes", 0]).size).toBe(0);
  });
});

describe("nodeFieldAtPath", () => {
  const { doc } = load(
    "version: 1\nnodes:\n  - id: box\n    children: [{id: a, label: L}]\n  - {id: b, size: {w: 10, h: 20}, tags: [x]}\n",
  );

  it("중첩 노드의 필드를 짚는다", () => {
    expect(nodeFieldAtPath(doc, ["nodes", 0, "children", 0, "label"])).toEqual({ id: "a", field: "label" });
  });

  it("**필드 안쪽**은 op 로 만들 수 없다 — size.w · tags[0]", () => {
    expect(nodeFieldAtPath(doc, ["nodes", 1, "size", "w"])).toBeNull();
    expect(nodeFieldAtPath(doc, ["nodes", 1, "tags", 0])).toBeNull();
    // 필드 자체는 짚을 수 있다.
    expect(nodeFieldAtPath(doc, ["nodes", 1, "size"])).toEqual({ id: "b", field: "size" });
  });

  it("nodes 밖·미지 필드·없는 인덱스는 null", () => {
    expect(nodeFieldAtPath(doc, ["kinds", "sync", "label"])).toBeNull();
    expect(nodeFieldAtPath(doc, ["nodes", 1, "id"])).toBeNull();
    expect(nodeFieldAtPath(doc, ["nodes", 9, "label"])).toBeNull();
    expect(nodeFieldAtPath(null, ["nodes", 0, "label"])).toBeNull();
  });
});

describe("scopeSummaryOf", () => {
  it("공유가 없으면 토글을 그리지 않는다", () => {
    expect(scopeSummaryOf(new Map())).toBeNull();
  });

  it("여러 필드가 공유되면 **최댓값**을 보여 주고, 하나라도 못 닿으면 전체를 막는다", () => {
    const { graph, doc } = load(
      "version: 1\nnodes: [{id: a, label: &v L, style: &s {fill: red}}, {id: b, label: *v, style: *s}, {id: c, style: *s}]\n",
    );
    const shared = sharedFieldsOf(graph, doc, ["nodes", 0]);
    expect(scopeSummaryOf(shared)).toEqual({ maxAliases: 2, canFanOut: true, fields: ["label", "style"] });

    const blocked = load("version: 1\nnodes: [{id: a, label: &v L}]\nmeta: {note: *v}\n");
    const s2 = sharedFieldsOf(blocked.graph, blocked.doc, ["nodes", 0]);
    expect(scopeSummaryOf(s2)?.canFanOut).toBe(false);
  });
});
