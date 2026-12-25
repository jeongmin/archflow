import { describe, expect, it } from "vitest";
import { guardCoordinates, lostComments } from "./guard.js";

const BASE = `version: 1
nodes:
  # 영역
  - id: zone
    label: Zone
    children:
      - {id: api, label: API, position: [40, 20], size: {w: 200, h: 90}}
      - {id: db, label: DB}
  - {id: other, label: Other}
edges:
  - "api -> db"
`;

describe("guardCoordinates — spec §6 좌표 가드 표", () => {
  it("변경 없음은 통과", () => {
    expect(guardCoordinates(BASE, BASE)).toEqual({ violations: [], warnings: [] });
  });

  it("경우 1: 양쪽에 있는 노드의 position/size 가 다르면 거부", () => {
    const moved = BASE.replace("position: [40, 20]", "position: [41, 20]");
    const resized = BASE.replace("size: {w: 200, h: 90}", "size: {w: 240, h: 90}");
    const dropped = BASE.replace(", size: {w: 200, h: 90}", "");
    expect(guardCoordinates(BASE, moved).violations).toMatchObject([{ nodeId: "api", field: "position", kind: "changed" }]);
    expect(guardCoordinates(BASE, resized).violations).toMatchObject([{ nodeId: "api", field: "size", kind: "changed" }]);
    expect(guardCoordinates(BASE, dropped).violations).toMatchObject([{ nodeId: "api", field: "size", kind: "removed" }]);
  });

  it("경우 1 예외: 부모가 바뀌고 새 쪽에 position 이 없으면 허용", () => {
    const reparented = `version: 1
nodes:
  # 영역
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

  it("부모가 바뀌어도 size 를 고치거나, 부모가 그대로인데 position 을 지우면 거부", () => {
    const sameParentDrop = BASE.replace("position: [40, 20], ", "");
    expect(guardCoordinates(BASE, sameParentDrop).violations).toMatchObject([{ field: "position", kind: "removed" }]);
    const reparentedResize = `version: 1
nodes:
  - {id: zone, label: Zone, children: [{id: db, label: DB}]}
  - {id: other, label: Other, children: [{id: api, label: API, size: {w: 10, h: 10}}]}
`;
    expect(guardCoordinates(BASE, reparentedResize).violations).toMatchObject([{ nodeId: "api", field: "size" }]);
  });

  it("부모가 바뀌었는데 같은 position 이 남으면 거부하지 않고 경고", () => {
    const kept = `version: 1
nodes:
  # 영역
  - {id: zone, label: Zone, children: [{id: db, label: DB}]}
  - {id: other, label: Other, children: [{id: api, label: API, position: [40, 20], size: {w: 200, h: 90}}]}
`;
    const r = guardCoordinates(BASE, kept);
    expect(r.violations).toEqual([]);
    expect(r.warnings.some((w) => w.includes("api") && w.includes("position"))).toBe(true);
  });

  it("경우 2: 이전에 없던 position/size 가 생기면 거부(기존 노드·새 노드 모두)", () => {
    const onExisting = BASE.replace("{id: db, label: DB}", "{id: db, label: DB, position: [0, 0]}");
    expect(guardCoordinates(BASE, onExisting).violations).toMatchObject([{ nodeId: "db", field: "position", kind: "added" }]);
    const onNew = BASE.replace("  - {id: other, label: Other}", "  - {id: other, label: Other}\n  - {id: cache, size: [100, 50]}");
    expect(guardCoordinates(BASE, onNew).violations).toMatchObject([{ nodeId: "cache", field: "size", kind: "added" }]);
    // 새 파일(before = null)도 같은 규칙
    expect(guardCoordinates(null, "version: 1\nnodes:\n  - {id: a, position: [1, 2]}\n").violations).toHaveLength(1);
  });

  it("경우 3: 노드가 사라지면 그 좌표도 함께 사라진다 — 허용", () => {
    const removed = BASE.replace("      - {id: api, label: API, position: [40, 20], size: {w: 200, h: 90}}\n", "");
    expect(guardCoordinates(BASE, removed).violations).toEqual([]);
  });

  it("경우 4: 주석이 사라지면 거부하지 않고 경고", () => {
    const r = guardCoordinates(BASE, BASE.replace("  # 영역\n", ""));
    expect(r.violations).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("# 영역");
  });

  it("표기 차이는 같은 값이다: [x, y] ↔ {x, y}, size: auto ↔ 생략", () => {
    const flow = BASE.replace("position: [40, 20]", "position: {y: 20, x: 40}").replace(
      "{id: db, label: DB}",
      "{id: db, label: DB, size: auto}",
    );
    expect(guardCoordinates(BASE, flow).violations).toEqual([]);
  });

  it("renames 를 주면 이름이 바뀐 노드를 옛 노드와 맞춘다", () => {
    const renamed = BASE.replace("id: api", "id: gateway").replace('"api -> db"', '"gateway -> db"');
    expect(guardCoordinates(BASE, renamed).violations.length).toBeGreaterThan(0);
    expect(guardCoordinates(BASE, renamed, { renames: new Map([["api", "gateway"]]) }).violations).toEqual([]);
  });
});

describe("lostComments", () => {
  it("따옴표 안의 # 과 블록 스칼라 본문은 주석이 아니다", () => {
    const before = 'a: "x #tag" # real\nb: |\n  # body\n';
    expect(lostComments(before, 'a: "x #tag"\nb: |\n  changed\n')).toEqual(["# real"]);
  });
});
