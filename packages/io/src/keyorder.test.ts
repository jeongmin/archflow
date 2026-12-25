/**
 * 새 키 삽입 위치 = 정준 순서(01-schema §10.2 첫 불릿 — 백로그 #20).
 *
 * > 기존 키 순서는 절대 재배열하지 않고, **새 키만** 정준 순서표상 가장 가까운 위치에 삽입 → diff 안정성.
 *
 * 이 계약을 잠그는 테스트가 리포에 **하나도 없었다**. `valuestyle.test.ts` 의 신규 키 케이스는
 * `fieldLines` 가 정규식으로 줄을 모아서 순서 비민감이고, 의미 동치성·property 테스트는 `hashValue`
 * (키 정렬) 비교라 원리적으로 면역이다. 그래서 구현이 무조건 **첫 pair 뒤**에 넣고 있었는데도
 * 스위트가 초록이었다 — 이 파일을 먼저 쓰고 그 다음에 구현을 고쳤다.
 *
 * 순서의 SSOT 는 `KNOWN_KEYS`(core) 다. 별도 상수를 새로 만들지 않았다 — 같은 순서가 이미 코드에
 * 네 번(스키마 선언 순서 · KNOWN_KEYS · NodeDef 인터페이스 · §3.1 표) 있어서 다섯 번째를 만들면
 * 드리프트 지점이 하나 더 생긴다. 대신 `keyorder.sync` 가 KNOWN_KEYS ↔ 스키마 선언 순서를 묶는다.
 */
import { describe, expect, it } from "vitest";
import { KNOWN_KEYS, SCHEMA, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource } from "./document.js";

/** 그 노드의 본문 줄들만(들여쓰기 4 이상). 순서를 그대로 보려면 줄 배열이어야 한다. */
const bodyOf = (src: string, id: string): string[] => {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.includes(`id: ${id}`));
  if (start < 0) return [];
  const out = [lines[start]!];
  for (let i = start + 1; i < lines.length && /^\s{4,}\S/.test(lines[i]!) && !/^\s+- /.test(lines[i]!); i++) {
    out.push(lines[i]!);
  }
  return out;
};
/** 본문에서 키 이름만 순서대로. */
const keysOf = (src: string, id: string): string[] =>
  bodyOf(src, id)
    .map((l) => /^\s*-?\s*([a-zA-Z][\w-]*):/.exec(l)?.[1])
    .filter((k): k is string => k !== undefined);

const blockNode = (lines: string[]): string =>
  ["version: 1", "nodes:", "  - id: a", ...lines.map((l) => `    ${l}`), "  - {id: z, label: Z}", ""].join("\n");
const setA = (field: string, value: unknown): DocPatchOp => ({ op: "node.set", id: "a", field: field as never, value });

describe("정준 순서 — 새 키가 순서표 자리에 들어간다 (block 맵)", () => {
  it("`position` 은 `notes` 뒤 · `size` 앞", () => {
    const out = applyOpsToSource(blockNode(["label: A", "notes: n", "size: auto", "children: []"]), [
      setA("position", { x: 1, y: 2 }),
    ]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "notes", "position", "size", "children"]);
  });

  it("`variant` 는 `sublabel` 뒤 · `icon` 앞 — 첫 pair 뒤가 아니다", () => {
    const out = applyOpsToSource(blockNode(["label: A", "sublabel: S", "icon: docker", "children: []"]), [
      setA("variant", "external"),
    ]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "sublabel", "variant", "icon", "children"]);
  });

  it("순서표에서 가장 뒤인 키는 맨 뒤로", () => {
    const out = applyOpsToSource(blockNode(["label: A", "position: [1, 2]"]), [setA("style", { fill: "#fff" })]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "position", "style"]);
  });

  it("`children` 앞에 들어간다 — 자식 블록 뒤로 밀려나지 않는다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    label: A",
      "    children:",
      "      - {id: kid, label: K}",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [setA("size", { w: 1, h: 2 })]);
    const lines = out.split("\n");
    expect(lines.findIndex((l) => l.includes("size:"))).toBeLessThan(lines.findIndex((l) => l.includes("children:")));
    // 자식은 그대로
    expect(out).toContain("      - {id: kid, label: K}");
  });

  it("**기존 키는 재배열하지 않는다** — 순서표를 어기고 적힌 파일도 그대로 둔다", () => {
    // `tags` 는 순서표에서 `endpoint` 뒤인데 여기서는 `layout` 뒤에 적혀 있다(픽스처의 svcs 가 그렇다)
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    label: A",
      "    layout: {mode: row}",
      "    tags: [svc]",
      "    children: []",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [setA("variant", "band")]);
    // variant 는 label 뒤로 들어가고, 기존 layout·tags 의 (어긋난) 순서는 보존된다
    expect(keysOf(out, "a")).toEqual(["id", "label", "variant", "layout", "tags", "children"]);
  });

  it("순서표에 없는 키는 맨 뒤 — 랭크 Infinity", () => {
    const out = applyOpsToSource(blockNode(["label: A", "position: [1, 2]"]), [setA("x-custom", 1)]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "position", "x-custom"]);
  });

  it("미지 키가 여러 개면 **넣은 순서대로** 뒤에 쌓인다 — mutant 가 드러낸 역순 결함", () => {
    // 랭크가 둘 다 Infinity 라 앵커 비교가 `<` 면 두 번째가 첫 번째 **앞**에 꽂힌다.
    const out = applyOpsToSource(blockNode(["label: A"]), [setA("x-a", 1), setA("x-b", 2)]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "x-a", "x-b"]);
  });

  it("들여쓰기와 줄끝 주석이 보존된다", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    label: A   # 손으로 붙인 주석", "    children: []", ""].join("\n");
    const out = applyOpsToSource(src, [setA("variant", "external")]);
    expect(out).toContain("label: A   # 손으로 붙인 주석");
    // 들여쓰기는 형제와 같아야 한다 — 앵커가 아니라 **첫 pair** 의 키 컬럼에서 뽑는다
    expect(out).toContain("\n    variant: external\n");
  });

  /**
   * **알려진 결함(백로그 #43)을 여기서 고정한다** — 삽입 경로가 줄종결자를 `\n` 으로 하드코딩해서
   * CRLF 문서에 새 키를 넣으면 그 줄만 LF 가 된다. #20 이 만든 것이 아니다(삽입 텍스트는 그대로다).
   *
   * 스토어는 디스크에서 들어올 때 LF 로 접고 저장할 때 되돌리므로(#32) 앱 경로에서는 드러나지
   * 않는다 — `applyOpsToSource` 를 CRLF 문자열에 직접 쓰는 소비자가 생길 때가 #43 을 닫을 때다.
   * 그때 이 검사가 실패해서 신호를 준다.
   */
  it("CRLF 문서에 넣은 새 줄은 아직 LF 다 (#43)", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    label: A", "    children: []", ""].join("\r\n");
    const out = applyOpsToSource(src, [setA("variant", "external")]);
    expect(out).toContain("\n    variant: external\n");
    expect(out).not.toContain("\r\n    variant: external\r\n");
    // 건드리지 않은 줄들의 CRLF 는 그대로다
    expect(out).toContain("    label: A\r\n");
  });

  it("**다음 키의 앞 주석을 훔치지 않는다** — 백로그 #38 과 같은 결함을 만들지 않는다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    label: A",
      "    # size 는 일부러 auto 로 둔다",
      "    size: auto",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [setA("notes", "n")]);
    // notes 는 label 뒤(순서표: notes < position < size)에 들어가고, 주석은 size 앞에 남아야 한다
    const lines = out.split("\n");
    const comment = lines.findIndex((l) => l.includes("# size 는"));
    expect(lines[comment + 1]).toContain("size: auto");
  });
});

describe("정준 순서 — flow 맵", () => {
  it("한 줄 안에서도 순서표 자리에 넣는다", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: A, children: []}\n";
    const out = applyOpsToSource(src, [setA("position", { x: 1, y: 2 })]);
    expect(out).toBe("version: 1\nnodes:\n  - {id: a, label: A, position: {x: 1, y: 2}, children: []}\n");
  });

  it("맨 뒤가 맞는 키는 맨 뒤에 붙인다 (기존 동작 유지)", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: A}\n";
    const out = applyOpsToSource(src, [setA("position", { x: 5, y: 6 })]);
    expect(out).toBe("version: 1\nnodes:\n  - {id: a, label: A, position: {x: 5, y: 6}}\n");
  });

  it("정렬 공백을 건드리지 않는다", () => {
    const src = "version: 1\nnodes:\n  - {id: a,   label: A,   children: []}\n";
    const out = applyOpsToSource(src, [setA("variant", "external")]);
    expect(out).toContain("{id: a,   label: A,   variant: external, children: []}");
  });
});

describe("정준 순서 — 엣지", () => {
  it("`label` 은 `tags` 뒤 · `fromSide` 앞 — from/to 를 갈라놓지 않는다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - {id: a}",
      "  - {id: b}",
      "edges:",
      "  - from: a",
      "    to: b",
      "    fromSide: top",
      "    waypoints: [[1, 2]]",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "a->b~0", field: "label" as never, value: "L" }]);
    const keys = out
      .split("\n")
      .filter((l) => /^\s{4}[a-zA-Z]+:|^\s{2}- [a-zA-Z]+:/.test(l))
      .map((l) => /([a-zA-Z]+):/.exec(l)?.[1]);
    expect(keys).toEqual(["from", "to", "label", "fromSide", "waypoints"]);
  });
});

describe("순서의 SSOT — KNOWN_KEYS ↔ 스키마 선언 순서", () => {
  /**
   * `KNOWN_KEYS` 는 원래 did-you-mean 용 **허용 키 목록**이었다(schema.ts 주석). #20 이 그것을 **순서
   * 계약**으로도 쓰기 시작했으므로, 스키마 선언 순서와 어긋나면 삽입 위치가 조용히 틀린다.
   * 새 상수를 만들지 않은 대가로 이 가드를 둔다.
   */
  const propsOf = (def: string): string[] =>
    Object.keys((SCHEMA.$defs as Record<string, { properties?: Record<string, unknown> }>)[def]?.properties ?? {});

  it("node — KNOWN_KEYS 순서 == 스키마 properties 선언 순서", () => {
    expect([...KNOWN_KEYS.node]).toEqual(propsOf("node"));
  });

  it("edge — 같다", () => {
    expect([...KNOWN_KEYS.edge]).toEqual(propsOf("edge"));
  });

  it("view — 같다", () => {
    expect([...KNOWN_KEYS.view]).toEqual(propsOf("view"));
  });

  it("§10.2 가 예시로 든 부분 순서가 실제로 성립한다", () => {
    const i = (k: string): number => (KNOWN_KEYS.node as readonly string[]).indexOf(k);
    for (const [a, b] of [
      ["id", "label"],
      ["label", "sublabel"],
      ["sublabel", "variant"],
      ["variant", "icon"],
      ["position", "size"],
      ["size", "layout"],
      ["layout", "children"],
    ] as const) {
      expect(i(a), `${a} < ${b}`).toBeLessThan(i(b));
    }
  });
});
