/**
 * Multi-selection bulk edit policy: 03-ux §1.5.
 *
 * One core contract: **each target is judged separately.** `EdgeInspector` runs `planCommit` on a
 * single representative and swallows the whole commit for a group with differing values (separate
 * item #60). That this failure is not repeated here is pinned down as "only targets already at the
 * value are skipped and the rest go out".
 */
import { describe, expect, it } from "vitest";
import type { NodeDef } from "@archflow/core";
import { commonValue, planAddTag, planFieldForAll, planRemoveTag, tagBuckets } from "./multiEdits.js";
import { blankAsAbsent } from "./inspectorEdits.js";

const n = (id: string, extra: Partial<NodeDef> = {}): NodeDef => ({ id, ...extra }) as NodeDef;
const readVariant = (d: NodeDef) => d.variant;
const identity = <T,>(v: T | undefined) => v;

describe("commonValue", () => {
  it("returns the value when all are equal", () => {
    const defs = [n("a", { variant: "service" }), n("b", { variant: "service" })];
    expect(commonValue(defs, readVariant, identity)).toEqual({ kind: "same", value: "service" });
  });

  it("returns mixed if even one differs", () => {
    const defs = [n("a", { variant: "service" }), n("b", { variant: "aws" })];
    expect(commonValue(defs, readVariant, identity)).toEqual({ kind: "mixed" });
  });

  it("all absent also counts as equal: it must be an empty value, not `Mixed`", () => {
    expect(commonValue([n("a"), n("b")], readVariant, identity)).toEqual({ kind: "same", value: undefined });
  });

  it("returns mixed if only some are absent", () => {
    expect(commonValue([n("a", { variant: "aws" }), n("b")], readVariant, identity)).toEqual({ kind: "mixed" });
  });

  it("is a **structural comparison**: with `===`, object fields would always show as mixed", () => {
    const defs = [n("a", { size: { w: 120, h: 80 } }), n("b", { size: { w: 120, h: 80 } })];
    expect(commonValue(defs, (d) => d.size, identity)).toEqual({ kind: "same", value: { w: 120, h: 80 } });
    // Equal even if the key order differs (canonicalJson).
    const flipped = [n("a", { size: { w: 1, h: 2 } }), n("b", { size: { h: 2, w: 1 } as never })];
    expect(commonValue(flipped, (d) => d.size, identity).kind).toBe("same");
  });

  it("compares after projection: an empty string and absence are the same value", () => {
    const defs = [n("a", { label: "" }), n("b")];
    expect(commonValue(defs, (d) => d.label, blankAsAbsent)).toEqual({ kind: "same", value: undefined });
  });

  it("an empty selection gives an empty value", () => {
    expect(commonValue([], readVariant, identity)).toEqual({ kind: "same", value: undefined });
  });
});

describe("planFieldForAll: skips only targets already at the value", () => {
  it("emits ops **only for the differing ones** in a mixed selection", () => {
    const defs = [n("a", { variant: "aws" }), n("b", { variant: "service" }), n("c", { variant: "aws" })];
    const ops = planFieldForAll(defs, "variant", readVariant, identity, "aws");
    expect(ops).toEqual([{ op: "node.set", id: "b", field: "variant", value: "aws" }]);
  });

  it("returns an **empty array** if all already have the value, so the caller skips dispatch", () => {
    const defs = [n("a", { variant: "aws" }), n("b", { variant: "aws" })];
    expect(planFieldForAll(defs, "variant", readVariant, identity, "aws")).toEqual([]);
  });

  it("**the rest still go out** when the representative already has the value (inverse of EdgeInspector bug)", () => {
    // Judging by the representative (first) alone, `planCommit` returns null and the commit is lost.
    const defs = [n("rep", { variant: "aws" }), n("x", { variant: "service" }), n("y", { variant: "service" })];
    const ops = planFieldForAll(defs, "variant", readVariant, identity, "aws");
    expect(ops.map((o) => (o as { id: string }).id)).toEqual(["x", "y"]);
  });

  it("an empty string goes out as **field deletion** through projection", () => {
    const defs = [n("a", { label: "L" }), n("b")];
    const ops = planFieldForAll(defs, "label", (d) => d.label, blankAsAbsent, "");
    expect(ops).toEqual([{ op: "node.set", id: "a", field: "label", value: undefined }]);
  });
});

describe("tagBuckets: held by all vs. held by some", () => {
  it("separates tags held by all from tags held by only some", () => {
    const defs = [n("a", { tags: ["core", "web"] }), n("b", { tags: ["core"] }), n("c", { tags: ["core", "db"] })];
    expect(tagBuckets(defs)).toEqual({ all: ["core"], some: ["db", "web"] });
  });

  it("counts a tag only once even if a node lists it twice", () => {
    const defs = [n("a", { tags: ["x", "x"] }), n("b", { tags: ["x"] })];
    expect(tagBuckets(defs)).toEqual({ all: ["x"], some: [] });
  });

  it("both arrays are empty when there are no tags", () => {
    expect(tagBuckets([n("a"), n("b")])).toEqual({ all: [], some: [] });
  });
});

describe("planAddTag / planRemoveTag", () => {
  it("adds **only to targets that lack it** and keeps existing tags", () => {
    const defs = [n("a", { tags: ["core"] }), n("b"), n("c", { tags: ["core", "web"] })];
    expect(planAddTag(defs, "core")).toEqual([{ op: "node.set", id: "b", field: "tags", value: ["core"] }]);
    expect(planAddTag(defs, "web")).toEqual([
      { op: "node.set", id: "a", field: "tags", value: ["core", "web"] },
      { op: "node.set", id: "b", field: "tags", value: ["web"] },
    ]);
  });

  it("removes **only from targets that have it**, deleting the field if it was the last one", () => {
    const defs = [n("a", { tags: ["core"] }), n("b", { tags: ["core", "web"] }), n("c")];
    expect(planRemoveTag(defs, "core")).toEqual([
      { op: "node.set", id: "a", field: "tags", value: undefined },
      { op: "node.set", id: "b", field: "tags", value: ["web"] },
    ]);
  });

  it("removing a tag nobody has returns an empty array", () => {
    expect(planRemoveTag([n("a"), n("b")], "nope")).toEqual([]);
  });
});
