import { describe, it, expect } from "vitest";
import { reparentOp } from "./reparentOp.js";

describe("reparentOp", () => {
  it("index 없이 호출하면 index 필드가 없는 node.move op 를 낸다", () => {
    const op = reparentOp("child-1", "group-a");
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: "group-a" });
    expect("index" in op).toBe(false);
  });

  it("index 를 지정하면 그대로 포함된다", () => {
    const op = reparentOp("child-1", "group-a", 2);
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: "group-a", index: 2 });
  });

  it("newParentId=null 이면 루트로 승격하는 op 를 낸다", () => {
    const op = reparentOp("child-1", null);
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: null });
  });

  it("index:0 은 falsy 지만 명시적으로 보존된다", () => {
    const op = reparentOp("child-1", "group-a", 0);
    expect(op).toEqual({ op: "node.move", id: "child-1", parentId: "group-a", index: 0 });
  });
});
