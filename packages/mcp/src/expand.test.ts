import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import type { DocPatchOp } from "@archflow/core";
import { applyOpsToSource, checkSource } from "@archflow/io";
import { expandOps } from "./expand.js";

const DOC = `version: 1
kinds:
  data: {color: "#2563eb"}
nodes:
  - id: zone
    label: Zone
    children:
      - {id: api, label: API, position: [40, 20]}
      - {id: worker, label: Worker}
  - {id: db, label: DB}
  - {id: user, label: User}
  - id: box
    label: Box
    children:
      - {id: free-a, label: A, position: [10, 10]}
      - {id: free-b, label: B}
edges:
  - "user -> api : data"
  - "api -> db : data"
  - "api -> db : data | second"
  - "worker -> db"
  - "user -> db"
views:
  - id: core
    match: {nodes: [api, db, "zo*"]}
    collapse: [zone]
  - id: other
    match: {nodes: [user]}
    expand: [zone]
`;

function expandOk(source: string, ops: DocPatchOp[]) {
  const r = expandOps(source, ops);
  if (!r.ok) throw new Error(r.errors.join("\n"));
  return r;
}

describe("expandOps — node.remove cascade (S6)", () => {
  it("deletes edges to the node and descendants in descending order, strips view refs, passes validation", () => {
    const r = expandOk(DOC, [{ op: "node.remove", id: "zone" }]);
    // 4 edges referencing zone descendants (api, worker): descending document index; within the same
    // pair, ~1 comes before ~0
    expect(r.ops).toEqual([
      { op: "edge.remove", id: "worker->db~0" },
      { op: "edge.remove", id: "api->db~1" },
      { op: "edge.remove", id: "api->db~0" },
      { op: "edge.remove", id: "user->api~0" },
      { op: "node.remove", id: "zone" },
      { op: "view.upsert", view: { id: "core", match: { nodes: ["db", "zo*"] } } },
      { op: "view.upsert", view: { id: "other", match: { nodes: ["user"] } } },
    ]);

    const after = applyOpsToSource(DOC, r.ops);
    expect(checkSource(after, DOC).ok).toBe(true);
    const data = parse(after) as { edges: string[]; views: unknown[] };
    expect(data.edges).toEqual(["user -> db"]);
  });

  it("deleting a single descendant node removes only the edges that reference it", () => {
    const r = expandOk(DOC, [{ op: "node.remove", id: "worker" }]);
    expect(r.ops).toEqual([
      { op: "edge.remove", id: "worker->db~0" },
      { op: "node.remove", id: "worker" },
    ]);
  });

  it("consecutive ops expand against the state the previous op produced", () => {
    const r = expandOk(DOC, [
      { op: "edge.remove", id: "user->db~0" },
      { op: "node.remove", id: "user" },
    ]);
    expect(r.ops).toEqual([
      { op: "edge.remove", id: "user->db~0" },
      { op: "edge.remove", id: "user->api~0" },
      { op: "node.remove", id: "user" },
      { op: "view.upsert", view: { id: "other", match: {}, expand: ["zone"] } },
    ]);
    expect(checkSource(applyOpsToSource(DOC, r.ops), DOC).ok).toBe(true);
  });

  it("returns io's rejection reason as is for a missing node", () => {
    const r = expandOps(DOC, [{ op: "node.remove", id: "ghost" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain("ghost");
  });
});

describe("expandOps: removes position when the parent changes", () => {
  it("appends a position removal op when node.move changes the parent", () => {
    const r = expandOk(DOC, [{ op: "node.move", id: "api", parentId: null }]);
    expect(r.ops).toEqual([
      { op: "node.move", id: "api", parentId: null },
      { op: "node.set", id: "api", field: "position", value: undefined },
    ]);
    const after = applyOpsToSource(DOC, r.ops);
    expect(after).toContain("- {id: api, label: API}");
  });

  it("appends nothing for a reorder within the same parent or when there is no position", () => {
    expect(expandOk(DOC, [{ op: "node.move", id: "api", parentId: "zone", index: 1 }]).ops).toHaveLength(1);
    expect(expandOk(DOC, [{ op: "node.move", id: "worker", parentId: null }]).ops).toHaveLength(1);
  });

  it("node.wrap and node.unwrap also remove the position of nodes whose parent changes", () => {
    const wrap = expandOk(DOC, [{ op: "node.wrap", ids: ["free-a", "free-b"], container: { id: "grp", label: "G" } }]);
    expect(wrap.ops.slice(1)).toEqual([{ op: "node.set", id: "free-a", field: "position", value: undefined }]);
    const unwrap = expandOk(DOC, [{ op: "node.unwrap", id: "box" }]);
    expect(unwrap.ops.slice(1)).toEqual([{ op: "node.set", id: "free-a", field: "position", value: undefined }]);
  });
});

describe("expandOps: rejects ops that write positions", () => {
  it.each<[string, DocPatchOp]>([
    ["node.set position", { op: "node.set", id: "db", field: "position", value: { x: 1, y: 2 } }],
    ["node.set size", { op: "node.set", id: "db", field: "size", value: { w: 1, h: 2 } }],
    ["position in node.add", { op: "node.add", parentId: null, node: { id: "n", position: { x: 0, y: 0 } } }],
    [
      "size of a node.add child",
      { op: "node.add", parentId: null, node: { id: "n", children: [{ id: "m", size: { w: 9, h: 9 } }] } },
    ],
    ["position of a node.wrap container", { op: "node.wrap", ids: ["db"], container: { id: "g", position: { x: 0, y: 0 } } }],
  ])("%s", (_name, op) => {
    const r = expandOps(DOC, [{ op: "node.set", id: "db", field: "label", value: "ok" }, op]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/^op #1 /);
  });

  it("composes node.rename within a batch and reports it", () => {
    const r = expandOk(DOC, [
      { op: "node.rename", id: "api", newId: "gw" },
      { op: "node.rename", id: "gw", newId: "gateway" },
    ]);
    expect([...r.renames]).toEqual([["api", "gateway"]]);
  });
});
