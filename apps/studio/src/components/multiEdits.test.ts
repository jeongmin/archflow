/**
 * 다중 일괄 편집 정책 — 03-ux §1.5.
 *
 * 핵심 계약 하나: **대상마다 따로 판정한다.** `EdgeInspector` 는 대표 하나로 `planCommit` 을 돌려
 * 값이 갈린 그룹에서 커밋을 통째로 삼키는데(별건 #60), 그 실패를 여기서 반복하지 않는다는 것을
 * "이미 그 값인 것만 건너뛰고 나머지는 나간다" 로 박아 둔다.
 */
import { describe, expect, it } from "vitest";
import type { NodeDef } from "@archflow/core";
import { commonValue, planAddTag, planFieldForAll, planRemoveTag, tagBuckets } from "./multiEdits.js";
import { blankAsAbsent } from "./inspectorEdits.js";

const n = (id: string, extra: Partial<NodeDef> = {}): NodeDef => ({ id, ...extra }) as NodeDef;
const readVariant = (d: NodeDef) => d.variant;
const identity = <T,>(v: T | undefined) => v;

describe("commonValue", () => {
  it("전부 같으면 그 값", () => {
    const defs = [n("a", { variant: "service" }), n("b", { variant: "service" })];
    expect(commonValue(defs, readVariant, identity)).toEqual({ kind: "same", value: "service" });
  });

  it("하나라도 다르면 mixed", () => {
    const defs = [n("a", { variant: "service" }), n("b", { variant: "aws" })];
    expect(commonValue(defs, readVariant, identity)).toEqual({ kind: "mixed" });
  });

  it("전부 부재도 '같음' 이다 — `혼합` 이 아니라 빈 값이어야 한다", () => {
    expect(commonValue([n("a"), n("b")], readVariant, identity)).toEqual({ kind: "same", value: undefined });
  });

  it("일부만 부재면 mixed", () => {
    expect(commonValue([n("a", { variant: "aws" }), n("b")], readVariant, identity)).toEqual({ kind: "mixed" });
  });

  it("**구조 비교**다 — `===` 였다면 객체 필드가 언제나 혼합으로 뜬다", () => {
    const defs = [n("a", { size: { w: 120, h: 80 } }), n("b", { size: { w: 120, h: 80 } })];
    expect(commonValue(defs, (d) => d.size, identity)).toEqual({ kind: "same", value: { w: 120, h: 80 } });
    // 키 순서가 달라도 같다(canonicalJson).
    const flipped = [n("a", { size: { w: 1, h: 2 } }), n("b", { size: { h: 2, w: 1 } as never })];
    expect(commonValue(flipped, (d) => d.size, identity).kind).toBe("same");
  });

  it("투영을 거쳐 비교한다 — 빈 문자열과 부재는 같은 값이다", () => {
    const defs = [n("a", { label: "" }), n("b")];
    expect(commonValue(defs, (d) => d.label, blankAsAbsent)).toEqual({ kind: "same", value: undefined });
  });

  it("빈 선택은 빈 값", () => {
    expect(commonValue([], readVariant, identity)).toEqual({ kind: "same", value: undefined });
  });
});

describe("planFieldForAll — 이미 그 값인 것만 건너뛴다", () => {
  it("갈린 선택에서 **다른 것만** op 가 나간다", () => {
    const defs = [n("a", { variant: "aws" }), n("b", { variant: "service" }), n("c", { variant: "aws" })];
    const ops = planFieldForAll(defs, "variant", readVariant, identity, "aws");
    expect(ops).toEqual([{ op: "node.set", id: "b", field: "variant", value: "aws" }]);
  });

  it("전부 이미 그 값이면 **빈 배열** — 호출자가 dispatch 를 건너뛴다", () => {
    const defs = [n("a", { variant: "aws" }), n("b", { variant: "aws" })];
    expect(planFieldForAll(defs, "variant", readVariant, identity, "aws")).toEqual([]);
  });

  it("대표가 이미 그 값이어도 **나머지는 나간다** — EdgeInspector 버그의 역", () => {
    // 대표(첫째)만 보고 판정했다면 `planCommit` 이 null 을 내고 커밋이 통째로 사라진다.
    const defs = [n("rep", { variant: "aws" }), n("x", { variant: "service" }), n("y", { variant: "service" })];
    const ops = planFieldForAll(defs, "variant", readVariant, identity, "aws");
    expect(ops.map((o) => (o as { id: string }).id)).toEqual(["x", "y"]);
  });

  it("빈 문자열은 투영을 거쳐 **필드 삭제**로 나간다", () => {
    const defs = [n("a", { label: "L" }), n("b")];
    const ops = planFieldForAll(defs, "label", (d) => d.label, blankAsAbsent, "");
    expect(ops).toEqual([{ op: "node.set", id: "a", field: "label", value: undefined }]);
  });
});

describe("tagBuckets — 전원 보유 vs 일부 보유", () => {
  it("전원이 가진 것과 일부만 가진 것을 가른다", () => {
    const defs = [n("a", { tags: ["core", "web"] }), n("b", { tags: ["core"] }), n("c", { tags: ["core", "db"] })];
    expect(tagBuckets(defs)).toEqual({ all: ["core"], some: ["db", "web"] });
  });

  it("한 노드가 같은 태그를 두 번 적어도 한 번만 센다", () => {
    const defs = [n("a", { tags: ["x", "x"] }), n("b", { tags: ["x"] })];
    expect(tagBuckets(defs)).toEqual({ all: ["x"], some: [] });
  });

  it("태그가 하나도 없으면 둘 다 빈 배열", () => {
    expect(tagBuckets([n("a"), n("b")])).toEqual({ all: [], some: [] });
  });
});

describe("planAddTag / planRemoveTag", () => {
  it("추가는 **없는 대상에만** 나가고 기존 태그를 지키다", () => {
    const defs = [n("a", { tags: ["core"] }), n("b"), n("c", { tags: ["core", "web"] })];
    expect(planAddTag(defs, "core")).toEqual([{ op: "node.set", id: "b", field: "tags", value: ["core"] }]);
    expect(planAddTag(defs, "web")).toEqual([
      { op: "node.set", id: "a", field: "tags", value: ["core", "web"] },
      { op: "node.set", id: "b", field: "tags", value: ["web"] },
    ]);
  });

  it("제거는 **가진 대상에만** 나가고, 마지막 하나면 필드를 지운다", () => {
    const defs = [n("a", { tags: ["core"] }), n("b", { tags: ["core", "web"] }), n("c")];
    expect(planRemoveTag(defs, "core")).toEqual([
      { op: "node.set", id: "a", field: "tags", value: undefined },
      { op: "node.set", id: "b", field: "tags", value: ["web"] },
    ]);
  });

  it("아무도 안 가진 태그를 지우면 빈 배열", () => {
    expect(planRemoveTag([n("a"), n("b")], "nope")).toEqual([]);
  });
});
