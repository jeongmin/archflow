import { describe, expect, it } from "vitest";
import { guardCoordinates, lostComments } from "./guard.js";

const BASE = `version: 1
nodes:
  # area
  - id: zone
    label: Zone
    children:
      - {id: api, label: API, position: [40, 20], size: {w: 200, h: 90}}
      - {id: db, label: DB}
  - {id: other, label: Other}
edges:
  - "api -> db"
`;

describe("guardCoordinates: spec §6 position guard table", () => {
  it("no change passes", () => {
    expect(guardCoordinates(BASE, BASE)).toEqual({ violations: [], warnings: [] });
  });

  it("case 1: rejects when position/size differs for a node present on both sides", () => {
    const moved = BASE.replace("position: [40, 20]", "position: [41, 20]");
    const resized = BASE.replace("size: {w: 200, h: 90}", "size: {w: 240, h: 90}");
    const dropped = BASE.replace(", size: {w: 200, h: 90}", "");
    expect(guardCoordinates(BASE, moved).violations).toMatchObject([{ nodeId: "api", field: "position", kind: "changed" }]);
    expect(guardCoordinates(BASE, resized).violations).toMatchObject([{ nodeId: "api", field: "size", kind: "changed" }]);
    expect(guardCoordinates(BASE, dropped).violations).toMatchObject([{ nodeId: "api", field: "size", kind: "removed" }]);
  });

  it("case 1 exception: allowed when the parent changes and the new side has no position", () => {
    const reparented = `version: 1
nodes:
  # area
  - id: zone
    label: Zone
    children:
      - {id: db, label: DB}
  - {id: other, label: Other, children: [{id: api, label: API, size: {w: 200, h: 90}}]}
edges:
  - "api -> db"
`;
    expect(guardCoordinates(BASE, reparented).violations).toEqual([]);
  });

  it("rejects changing size even with a new parent, or removing position with the same parent", () => {
    const sameParentDrop = BASE.replace("position: [40, 20], ", "");
    expect(guardCoordinates(BASE, sameParentDrop).violations).toMatchObject([{ field: "position", kind: "removed" }]);
    const reparentedResize = `version: 1
nodes:
  - {id: zone, label: Zone, children: [{id: db, label: DB}]}
  - {id: other, label: Other, children: [{id: api, label: API, size: {w: 10, h: 10}}]}
`;
    expect(guardCoordinates(BASE, reparentedResize).violations).toMatchObject([{ nodeId: "api", field: "size" }]);
  });

  it("warns instead of rejecting when the parent changed but the same position remains", () => {
    const kept = `version: 1
nodes:
  # area
  - {id: zone, label: Zone, children: [{id: db, label: DB}]}
  - {id: other, label: Other, children: [{id: api, label: API, position: [40, 20], size: {w: 200, h: 90}}]}
`;
    const r = guardCoordinates(BASE, kept);
    expect(r.violations).toEqual([]);
    expect(r.warnings.some((w) => w.includes("api") && w.includes("position"))).toBe(true);
  });

  it("case 2: rejects a position/size that did not exist before (both existing and new nodes)", () => {
    const onExisting = BASE.replace("{id: db, label: DB}", "{id: db, label: DB, position: [0, 0]}");
    expect(guardCoordinates(BASE, onExisting).violations).toMatchObject([{ nodeId: "db", field: "position", kind: "added" }]);
    const onNew = BASE.replace("  - {id: other, label: Other}", "  - {id: other, label: Other}\n  - {id: cache, size: [100, 50]}");
    expect(guardCoordinates(BASE, onNew).violations).toMatchObject([{ nodeId: "cache", field: "size", kind: "added" }]);
    // The same rule for a new file (before = null)
    expect(guardCoordinates(null, "version: 1\nnodes:\n  - {id: a, position: [1, 2]}\n").violations).toHaveLength(1);
  });

  it("case 3: when a node disappears its position goes with it, which is allowed", () => {
    const removed = BASE.replace("      - {id: api, label: API, position: [40, 20], size: {w: 200, h: 90}}\n", "");
    expect(guardCoordinates(BASE, removed).violations).toEqual([]);
  });

  it("case 4: warns instead of rejecting when comments disappear", () => {
    const r = guardCoordinates(BASE, BASE.replace("  # area\n", ""));
    expect(r.violations).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("# area");
  });

  it("notation differences are the same value: [x, y] ↔ {x, y}, size: auto ↔ omitted", () => {
    const flow = BASE.replace("position: [40, 20]", "position: {y: 20, x: 40}").replace(
      "{id: db, label: DB}",
      "{id: db, label: DB, size: auto}",
    );
    expect(guardCoordinates(BASE, flow).violations).toEqual([]);
  });

  it("with renames, matches a renamed node against its old node", () => {
    const renamed = BASE.replace("id: api", "id: gateway").replace('"api -> db"', '"gateway -> db"');
    expect(guardCoordinates(BASE, renamed).violations.length).toBeGreaterThan(0);
    expect(guardCoordinates(BASE, renamed, { renames: new Map([["api", "gateway"]]) }).violations).toEqual([]);
  });
});

describe("lostComments", () => {
  it("a # inside quotes and block scalar bodies are not comments", () => {
    const before = 'a: "x #tag" # real\nb: |\n  # body\n';
    expect(lostComments(before, 'a: "x #tag"\nb: |\n  changed\n')).toEqual(["# real"]);
  });
});
