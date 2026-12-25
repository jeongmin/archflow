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
  - "api -> db : data | 두 번째"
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
  it("노드·자손을 참조하는 엣지를 내림차순으로 지우고 뷰 참조를 걷어낸 뒤 검증을 통과한다", () => {
    const r = expandOk(DOC, [{ op: "node.remove", id: "zone" }]);
    // zone 자손(api, worker)을 참조하는 엣지 4개 — 문서 인덱스 내림차순, 같은 쌍은 ~1 이 ~0 보다 먼저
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

  it("자손 노드 하나만 지워도 그 노드를 참조하는 엣지만 지운다", () => {
    const r = expandOk(DOC, [{ op: "node.remove", id: "worker" }]);
    expect(r.ops).toEqual([
      { op: "edge.remove", id: "worker->db~0" },
      { op: "node.remove", id: "worker" },
    ]);
  });

  it("연속 op 는 앞 op 가 만든 상태에 대해 전개한다", () => {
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

  it("없는 노드는 io 의 거부 사유를 그대로 돌려준다", () => {
    const r = expandOps(DOC, [{ op: "node.remove", id: "ghost" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain("ghost");
  });
});

describe("expandOps — 부모가 바뀌면 position 을 지운다", () => {
  it("node.move 로 부모가 바뀌면 position 제거 op 를 뒤에 붙인다", () => {
    const r = expandOk(DOC, [{ op: "node.move", id: "api", parentId: null }]);
    expect(r.ops).toEqual([
      { op: "node.move", id: "api", parentId: null },
      { op: "node.set", id: "api", field: "position", value: undefined },
    ]);
    const after = applyOpsToSource(DOC, r.ops);
    expect(after).toContain("- {id: api, label: API}");
  });

  it("같은 부모 안의 순서 변경이거나 position 이 없으면 붙이지 않는다", () => {
    expect(expandOk(DOC, [{ op: "node.move", id: "api", parentId: "zone", index: 1 }]).ops).toHaveLength(1);
    expect(expandOk(DOC, [{ op: "node.move", id: "worker", parentId: null }]).ops).toHaveLength(1);
  });

  it("node.wrap·node.unwrap 도 부모가 바뀌는 노드의 position 을 지운다", () => {
    const wrap = expandOk(DOC, [{ op: "node.wrap", ids: ["free-a", "free-b"], container: { id: "grp", label: "G" } }]);
    expect(wrap.ops.slice(1)).toEqual([{ op: "node.set", id: "free-a", field: "position", value: undefined }]);
    const unwrap = expandOk(DOC, [{ op: "node.unwrap", id: "box" }]);
    expect(unwrap.ops.slice(1)).toEqual([{ op: "node.set", id: "free-a", field: "position", value: undefined }]);
  });
});

describe("expandOps — 좌표 쓰기 op 거부", () => {
  it.each<[string, DocPatchOp]>([
    ["node.set position", { op: "node.set", id: "db", field: "position", value: { x: 1, y: 2 } }],
    ["node.set size", { op: "node.set", id: "db", field: "size", value: { w: 1, h: 2 } }],
    ["node.add 의 position", { op: "node.add", parentId: null, node: { id: "n", position: { x: 0, y: 0 } } }],
    [
      "node.add 자식의 size",
      { op: "node.add", parentId: null, node: { id: "n", children: [{ id: "m", size: { w: 9, h: 9 } }] } },
    ],
    ["node.wrap 컨테이너의 position", { op: "node.wrap", ids: ["db"], container: { id: "g", position: { x: 0, y: 0 } } }],
  ])("%s", (_name, op) => {
    const r = expandOps(DOC, [{ op: "node.set", id: "db", field: "label", value: "ok" }, op]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/^op #1 /);
  });

  it("node.rename 은 배치 안에서 합성해 보고한다", () => {
    const r = expandOk(DOC, [
      { op: "node.rename", id: "api", newId: "gw" },
      { op: "node.rename", id: "gw", newId: "gateway" },
    ]);
    expect([...r.renames]).toEqual([["api", "gateway"]]);
  });
});
