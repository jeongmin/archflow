/**
 * Regression guard for commit planning.
 *
 * This table guards one thing: **in a control that expresses a default as field deletion, picking the
 * value the document already has emits no commit.** studio has no component test infrastructure (vitest
 * environment: "node") so the UI path cannot be run, and the judgment that broke is pulled out into a
 * pure function and pinned.
 */
import { describe, expect, it } from "vitest";
import type { RoutingMode, Size } from "@archflow/core";
import {
  asWritten,
  autoAsAbsent,
  blankAsAbsent,
  defaultAsAbsent,
  inheritAsAbsent,
  mergeInto,
  planCommit,
  sizeAsAbsent,
} from "./inspectorEdits.js";

describe("planCommit", () => {
  it("does not commit when the values are equal after projection", () => {
    // No field in the document and the UI at its default: the most common case
    expect(planCommit(autoAsAbsent, undefined, "auto")).toBeNull();
    expect(planCommit(blankAsAbsent, undefined, "")).toBeNull();
    expect(planCommit(defaultAsAbsent, undefined, "default")).toBeNull();
  });

  it("is a no-op even when the document **states** the default (one-sided projection breaks here)", () => {
    // Repro: pressing `Auto` again on an edge with fromSide: auto adds 1 history entry and loses redo
    expect(planCommit(autoAsAbsent, "auto", "auto")).toBeNull();
    // Repro: committing an empty input on a node with label: "" deletes the field (the label becomes the id)
    expect(planCommit(blankAsAbsent, "", "")).toBeNull();
    expect(planCommit(defaultAsAbsent, "default", "default")).toBeNull();
  });

  it("is a no-op when the actual values are equal", () => {
    expect(planCommit(autoAsAbsent, "top", "top")).toBeNull();
    expect(planCommit(blankAsAbsent, "encoder", "encoder")).toBeNull();
    expect(planCommit(asWritten<string>, "aws/rds", "aws/rds")).toBeNull();
    expect(planCommit(asWritten<string>, undefined, undefined)).toBeNull();
  });

  it("commits the **projected** value when different, with defaults as field deletion", () => {
    expect(planCommit(autoAsAbsent, "auto", "top")).toEqual({ value: "top" });
    expect(planCommit(autoAsAbsent, "top", "auto")).toEqual({ value: undefined });
    expect(planCommit(blankAsAbsent, undefined, "Encoder")).toEqual({ value: "Encoder" });
    expect(planCommit(blankAsAbsent, "Encoder", "")).toEqual({ value: undefined });
    expect(planCommit(defaultAsAbsent, undefined, "service")).toEqual({ value: "service" });
    expect(planCommit(defaultAsAbsent, "service", "default")).toEqual({ value: undefined });
  });

  it("compares objects and arrays structurally, or `===` would commit every time", () => {
    // Another instance of the same value (size and position edits create a new object every time)
    expect(planCommit(asWritten<Size>, { w: 120, h: 80 }, { w: 120, h: 80 })).toBeNull();
    // Different key order is still the same value: commits must not depend on YAML notation order
    expect(planCommit(asWritten<Size>, { h: 80, w: 120 }, { w: 120, h: 80 })).toBeNull();
    expect(planCommit(asWritten<string[]>, ["a", "b"], ["a", "b"])).toBeNull();
    // Arrays in a different order are different values (tag order is visible information in the document)
    expect(planCommit(asWritten<string[]>, ["a", "b"], ["b", "a"])).toEqual({ value: ["b", "a"] });
    expect(planCommit(asWritten<Size>, { w: 120, h: 80 }, { w: 120, h: 90 })).toEqual({ value: { w: 120, h: 90 } });
  });

  it("size folds the 3 document notations into one domain", () => {
    // `"auto"` and an absent field mean exactly the same in resolve: reselecting `Auto` must not touch it
    expect(planCommit(sizeAsAbsent, "auto", "auto")).toBeNull();
    expect(planCommit(sizeAsAbsent, undefined, "auto")).toBeNull();
    // The `[w,h]` notation folds to the same value: the schema allows it but the type does not know it
    expect(planCommit(sizeAsAbsent, [120, 80], { w: 120, h: 80 })).toBeNull();
    // `Custom` → `Auto` is field deletion
    expect(planCommit(sizeAsAbsent, { w: 120, h: 80 }, "auto")).toEqual({ value: undefined });
    // Changing one axis still writes the whole object (node.set replaces the top-level key wholesale)
    expect(planCommit(sizeAsAbsent, { w: 120, h: 80 }, { w: 200, h: 80 })).toEqual({ value: { w: 200, h: 80 } });
  });

  /**
   * The `Custom` segment must be **idempotent**. Seeding from the rendered rect lets a second click
   * overwrite the user's value when the rect does not reflect the document value: a collapsed container
   * (rect = 160×84 reduced card), an axis stretched by stretch, a fractional size (rect 160.4 vs round
   * 160). So it seeds with `explicit ?? rendered`.
   */
  it("clicking `Custom` again on a node already `Custom` does not overwrite the document value", () => {
    const doc = { w: 260, h: 84 };
    const collapsedRect = { w: 160, h: 84 }; // Collapsed card: unrelated to the document value
    const seed = (explicit: Size | undefined, rendered: Size) => explicit ?? rendered;

    expect(planCommit(sizeAsAbsent, doc, seed(doc, collapsedRect))).toBeNull();
    // A fractional document value is not overwritten with the rounded rect either
    const fractional = { w: 160.4, h: 84 };
    expect(planCommit(sizeAsAbsent, fractional, seed(fractional, { w: 160, h: 84 }))).toBeNull();
    // In the `Auto` state, on the other hand, seeding from the rect is right (makes the visible size explicit)
    expect(planCommit(sizeAsAbsent, undefined, seed(undefined, collapsedRect))).toEqual({ value: collapsedRect });
  });

  it("an empty icon string is not folded into deletion: `None` collapsing into `Auto` would break 3 states", () => {
    // `Auto` (no field) → `None` (suppressed): the empty string must be written to beat variant/id icons
    expect(planCommit(asWritten<string>, undefined, "")).toEqual({ value: "" });
    // `None` → `Auto`: only this is deletion
    expect(planCommit(asWritten<string>, "", undefined)).toEqual({ value: undefined });
    // Treating the same input with blankAsAbsent loses both transitions: the projection changes the meaning
    expect(planCommit(blankAsAbsent, undefined, "")).toBeNull();
  });

  /**
   * `node.set` replaces a top-level key wholesale: measured, writing `{mode:"row"}` to `layout` loses the
   * existing `gap` and `padding`. A control that sends only its own key must still keep sibling keys alive.
   */
  it("mergeInto keeps sibling keys", () => {
    expect(mergeInto({ mode: "row", gap: 20, padding: 12 }, { mode: "column" })).toEqual({
      mode: "column",
      gap: 20,
      padding: 12,
    });
    expect(mergeInto(undefined, { mode: "row" })).toEqual({ mode: "row" });
  });

  it("undefined in mergeInto deletes the key (a spread cannot express this)", () => {
    // Resetting align to the default: if the key stayed undefined, the source would get `align: null`
    const merged = mergeInto({ mode: "row", align: "center" as const }, { align: undefined });
    expect(merged).toEqual({ mode: "row" });
    expect(merged && "align" in merged).toBe(false);
  });

  it("deletes the field itself when the mergeInto result is empty", () => {
    expect(mergeInto({ align: "center" as const }, { align: undefined })).toBeUndefined();
    expect(mergeInto(undefined, {})).toBeUndefined();
  });

  it("does not commit when the merge result equals the existing value", () => {
    const layout = { mode: "row" as const, gap: 20 };
    expect(planCommit(asWritten<typeof layout>, layout, mergeInto(layout, { mode: "row" }))).toBeNull();
    expect(planCommit(asWritten<typeof layout>, layout, mergeInto(layout, { gap: 24 }))).toEqual({
      value: { mode: "row", gap: 24 },
    });
  });
});

/**
 * Returning edge `routing` to the default (backlog #15): does the segment sentinel `"inherit"` go out as
 * **field deletion**?
 *
 * Without it, once routing was picked the field stayed in the document and the UI had no way back to the
 * kind default (03-ux §8.2 recorded it as unresolved). It differs from `auto` for attachment sides in
 * that `auto` is a real value in the schema while routing has no such value: only absence means "leave it
 * to the kind".
 */
describe("inheritAsAbsent: returning edge routing to the default (#15)", () => {
  it("`inherit` goes out as field deletion", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "straight", "inherit")).toEqual({ value: undefined });
  });

  it("an actual mode goes out as is", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "inherit", "bezier")).toEqual({ value: "bezier" });
    expect(planCommit(inheritAsAbsent<RoutingMode>, "orthogonal", "straight")).toEqual({ value: "straight" });
  });

  it("**does not commit** when `Default` is picked while already absent, so history stays clean", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "inherit", "inherit")).toBeNull();
    expect(planCommit(inheritAsAbsent<RoutingMode>, undefined, "inherit")).toBeNull();
  });

  it("does not commit when the same mode is picked again", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "bezier", "bezier")).toBeNull();
  });
});
