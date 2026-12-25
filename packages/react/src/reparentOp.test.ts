import { describe, it, expect } from "vitest";
import { reparentOp } from "./reparentOp.js";

describe("reparentOp", () => {
  it("without index it produces a node.move op with no index field", () => {
    const op = reparentOp("child-1", "group-a");
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: "group-a" });
    expect("index" in op).toBe(false);
  });

  it("a given index is included as is", () => {
    const op = reparentOp("child-1", "group-a", 2);
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: "group-a", index: 2 });
  });

  it("newParentId=null produces an op that promotes to the root", () => {
    const op = reparentOp("child-1", null);
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: null });
  });

  it("index:0 is falsy but is explicitly preserved", () => {
    const op = reparentOp("child-1", "group-a", 0);
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: "group-a", index: 0 });
  });
});
