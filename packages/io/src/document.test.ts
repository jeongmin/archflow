import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import fc from "fast-check";
import * as YAML from "yaml";
import { validate, applyOps, hashValue, type ArchDoc, type DocPatchOp, type NodeDef } from "@archflow/core";
import { parseDocument, serialize, roundtrip, applyOpsToSource, detectUnquotedEdgeTag } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(here, "../../../fixtures/platform.arch.yaml");
const MINIMAL = resolve(here, "../../../fixtures/minimal.arch.yaml");
const src = readFileSync(FIXTURE, "utf8");
const minimalSrc = readFileSync(MINIMAL, "utf8");

function baseDoc(source: string): ArchDoc {
  const { data } = parseDocument(source);
  const { doc } = validate(data);
  if (!doc) throw new Error("fixture invalid");
  return doc;
}

/**
 * 패치 결과를 다시 읽어 문법·의미 모두 온전한지 확인하고 doc 을 돌려준다.
 * 소스가 깨졌으면 여기서 실패해 호출부의 단정이 undefined 를 비교하는 일이 없다.
 */
function reparseValid(out: string): ArchDoc {
  const { data, doc: parsed } = parseDocument(out);
  expect(parsed.errors.map((e) => e.code)).toEqual([]);
  const { doc, diagnostics } = validate(data);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  if (!doc) throw new Error("validate 가 doc 을 반환하지 않음");
  return doc;
}

/** 중첩 깊이와 무관하게 id 로 노드 찾기. */
function findNodeDeep(nodes: readonly NodeDef[], id: string): NodeDef | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = n.children ? findNodeDeep(n.children, id) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

/** 두 경로(core.applyOps vs applyOpsToSource) 를 모두 validate 로 정규화 후 해시 비교. */
function semanticHashes(source: string, base: ArchDoc, ops: DocPatchOp[]): { a: string; b: string; out: string } {
  const docA = validate(applyOps(base, ops).doc).doc;
  const out = applyOpsToSource(source, ops);
  const docB = validate(parseDocument(out).data).doc;
  if (!docA || !docB) throw new Error("validate returned no doc");
  return { a: hashValue(docA), b: hashValue(docB), out };
}

// ══════════════════════════════════════════════════════════════════
describe("roundtrip — 바이트 보존", () => {
  it("fixture 를 바이트 동일하게 복원 (주석·키순서·정렬 공백·따옴표)", () => {
    expect(roundtrip(src)).toBe(src);
  });

  // EOL 변형 카나리(#32). **오늘 이미 전부 통과한다** — 수정이 아니라 회귀 감시다.
  // `roundtrip` 은 CST 토큰을 그대로 다시 쓰므로 줄종결자를 볼 일이 없고, 그 성질이 studio 의
  // "내부는 LF, 저장 시 복원" 경계가 서는 전제다. 여기가 깨지면 `cli fmt --write` 가 조용히
  // 파일의 EOL 을 바꾼다(`fmt` 는 `roundtrip` 만 쓴다).
  describe("EOL 변형 — 카나리", () => {
    const lf = src.replace(/\r\n/g, "\n");
    const variants: [string, string][] = [
      ["CRLF", lf.replace(/\n/g, "\r\n")],
      ["CR-only", lf.replace(/\n/g, "\r")],
      ["BOM+CRLF", "﻿" + lf.replace(/\n/g, "\r\n")],
      ["혼합(CRLF 지배 + 단독 LF 2)", lf.replace(/\n/g, "\r\n").replace("\r\n", "\n").replace("\r\n", "\n")],
      ["트레일링 개행 없음(CRLF)", lf.replace(/\n/g, "\r\n").replace(/\r\n$/, "")],
    ];
    for (const [name, variant] of variants) {
      it(`바이트 동일 — ${name}`, () => {
        expect(roundtrip(variant)).toBe(variant);
      });
      it(`applyOpsToSource(op 0개) 도 바이트 동일 — ${name}`, () => {
        expect(applyOpsToSource(variant, [])).toBe(variant);
      });
    }
  });

  it("minimal fixture 도 바이트 동일", () => {
    expect(roundtrip(minimalSrc)).toBe(minimalSrc);
  });

  it("트레일링 개행 없는 소스도 바이트 동일", () => {
    const noTrail = "version: 1\nnodes:\n  - {id: a}";
    expect(roundtrip(noTrail)).toBe(noTrail);
  });

  it("앵커·flow 정렬을 보존", () => {
    const s = "version: 1\nnodes:\n  - {id: a,   label: A}\n  - {id: b}\n";
    expect(roundtrip(s)).toBe(s);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("parseDocument / serialize", () => {
  it("data 는 core.validate 로 유효 ArchDoc 이 된다", () => {
    const { data, doc } = parseDocument(src);
    expect(doc).toBeDefined();
    const { doc: validated, diagnostics } = validate(data);
    expect(validated).toBeDefined();
    expect(diagnostics.some((d) => d.severity === "error")).toBe(false);
  });

  it("serialize 는 Document 를 문자열로 반환", () => {
    const { doc } = parseDocument(minimalSrc);
    expect(typeof serialize(doc)).toBe("string");
    expect(serialize(doc)).toContain("version: 1");
  });
});

// ══════════════════════════════════════════════════════════════════
describe("detectUnquotedEdgeTag — R4", () => {
  it("비인용 #tag 소스에서 에러 반환", () => {
    const bad = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - a -> b : k #tag", ""].join("\n");
    const diags = detectUnquotedEdgeTag(bad);
    expect(diags.length).toBeGreaterThan(0);
    expect(diags[0]!.severity).toBe("error");
    expect(diags[0]!.code).toBe("E106");
    expect(diags[0]!.path).toEqual(["edges", 0]);
  });

  it("인용된 EdgeString 은 안전 (에러 없음)", () => {
    const good = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", '  - "a -> b : k #tag"', ""].join("\n");
    expect(detectUnquotedEdgeTag(good)).toHaveLength(0);
  });

  it("fixture(전부 인용) 는 진단 없음", () => {
    expect(detectUnquotedEdgeTag(src)).toHaveLength(0);
  });

  it("비인용이지만 tag 없는 엣지는 오탐하지 않음", () => {
    const s = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - a -> b", ""].join("\n");
    expect(detectUnquotedEdgeTag(s)).toHaveLength(0);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource — 위치 보존 (minimal-invasive)", () => {
  function diffLines(a: string, b: string): number[] {
    const la = a.split("\n");
    const lb = b.split("\n");
    const changed: number[] = [];
    const n = Math.max(la.length, lb.length);
    for (let i = 0; i < n; i++) if (la[i] !== lb[i]) changed.push(i);
    return changed;
  }

  it("node.set position (기존 position 치환) 은 한 라인만 바꾼다", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } }]);
    const changed = diffLines(src, out);
    expect(changed).toHaveLength(1);
    const line = out.split("\n")[changed[0]!]!;
    expect(line).toContain("nginx");
    // **적혀 있던 표기를 지킨다**(#50) — 픽스처의 nginx 는 `position: [280, 20]` 단축 표기다.
    // 예전에는 `{x: 300, y: 40}` 로 바뀌어, 값만 바뀌어야 할 diff 에 구두점 변경이 섞였다.
    expect(line).toContain("[300, 40]");
  });

  it("node.set position (position 없던 flow 노드에 추가) 은 한 라인만 바꾼다", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "rds", field: "position", value: { x: 5, y: 6 } }]);
    const changed = diffLines(src, out);
    expect(changed).toHaveLength(1);
    const line = out.split("\n")[changed[0]!]!;
    expect(line).toContain("id: rds");
    expect(line).toContain("position: {x: 5, y: 6}");
  });

  it("주석·다른 노드 라인은 불변", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "position", value: { x: 1, y: 2 } }]);
    expect(out).toContain("# ── 외부 ──────────────────────────────");
    expect(out).toContain("- {id: user,   label: 사용자, variant: external, position: [40, 470]}");
    expect(out).toContain('"svcs -> apigw        : call #bedrock"');
  });
});

// ══════════════════════════════════════════════════════════════════
// 블록 스타일 값은 끝 줄종결자를 value range 안에 포함한다 — flow 한 줄로 치환할 때 그 종결자를
// 되돌려주지 않으면 다음 형제 키·항목이 값 줄에 붙어 문서가 깨진다. 값 치환 경로 전부를 덮는다.
describe("applyOpsToSource — 블록 스타일 값 치환", () => {
  it("블록 맵(layout)을 치환해도 다음 형제 키가 값 줄에 붙지 않는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    layout:
      mode: row
      gap: 20
    variant: band
    children:
      - {id: leaf}
`,
      [{ op: "node.set", id: "grp", field: "layout", value: { mode: "column", gap: 8 } }],
    );
    const grp = findNodeDeep(reparseValid(out).nodes, "grp");
    expect(grp?.layout).toEqual({ mode: "column", gap: 8 });
    expect(grp?.variant).toBe("band"); // 형제 키 보존
    expect(grp?.children).toHaveLength(1);
  });

  it("블록 시퀀스(tags)를 치환해도 형제 키가 보존된다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    tags:
      - alpha
      - beta
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "tags", value: ["x", "y"] }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.tags).toEqual(["x", "y"]);
    expect(leaf?.variant).toBe("external");
  });

  it("블록 스칼라(folded label)를 치환해도 형제 키가 보존된다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    label: >-
      아주 긴 라벨
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "label", value: "짧은라벨" }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.label).toBe("짧은라벨");
    expect(leaf?.variant).toBe("external");
  });

  it("블록 맵이 노드의 마지막 키여도 깨지지 않는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:
      - {id: leaf}
    layout:
      mode: row
`,
      [{ op: "node.set", id: "grp", field: "layout", value: { mode: "grid", cols: 2 } }],
    );
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.layout).toEqual({ mode: "grid", cols: 2 });
  });

  it("블록 맵 엣지의 waypoints 를 지워 문자열로 강등해도 다음 엣지가 살아남는다", () => {
    const out = applyOpsToSource(
      `version: 1
kinds:
  call: {}
  data: {}
nodes:
  - {id: a}
  - {id: b}
edges:
  - from: a
    to: b
    kind: call
    waypoints:
      - {x: 10, y: 20}
  - "a -> b : data"
`,
      [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }],
    );
    const doc = reparseValid(out);
    expect(doc.edges).toHaveLength(2);
    expect(doc.edges?.[0]).toMatchObject({ from: "a", to: "b", kind: "call" });
    expect(doc.edges?.[0]?.waypoints).toBeUndefined();
    expect(doc.edges?.[1]).toMatchObject({ from: "a", to: "b", kind: "data" });
  });

  it("블록 스칼라 엣지 문자열을 객체로 승격해도 다음 엣지가 살아남는다", () => {
    const out = applyOpsToSource(
      `version: 1
kinds:
  call: {}
  data: {}
nodes:
  - {id: a}
  - {id: b}
edges:
  - >-
    a -> b : call
  - "a -> b : data"
`,
      [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: [{ x: 1, y: 2 }] }],
    );
    const doc = reparseValid(out);
    expect(doc.edges).toHaveLength(2);
    expect(doc.edges?.[0]?.waypoints).toEqual([{ x: 1, y: 2 }]);
    expect(doc.edges?.[1]).toMatchObject({ kind: "data" });
  });

  it("블록 스칼라 id 를 rename 해도 형제 키가 보존된다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: >-
      grp
    label: G
`,
      [{ op: "node.rename", id: "grp", newId: "grp2" }],
    );
    const doc = reparseValid(out);
    expect(findNodeDeep(doc.nodes, "grp2")?.label).toBe("G");
    expect(findNodeDeep(doc.nodes, "grp")).toBeUndefined();
  });

  // YAML 은 블록 시퀀스가 키와 같은 열에 오는 것을 허용한다(js-yaml/pyyaml 기본 덤프, k8s 매니페스트).
  // 이 스타일에서 값은 키 다음 줄·같은 열에서 시작하므로, 그 자리에 flow 를 두면 매핑 값으로
  // 성립하지 못한다 — 값을 키 줄로 끌어올려야 한다.
  it("블록 시퀀스가 키와 같은 열이어도(표준 스타일) 치환이 유효하다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    tags:
    - alpha
    - beta
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "tags", value: ["x", "y"] }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.tags).toEqual(["x", "y"]);
    expect(leaf?.variant).toBe("external");
  });

  it("같은 열 블록 시퀀스가 마지막 키여도 유효하다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    variant: external
    tags:
    - alpha
`,
      [{ op: "node.set", id: "leaf", field: "tags", value: ["x"] }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.tags).toEqual(["x"]);
    expect(leaf?.variant).toBe("external");
  });

  // `layout:` 처럼 값이 비면 yaml 이 폭 0 값 노드를 만든다. 제자리 치환하면 콜론에 그대로 붙어
  // `layout:{mode: row}` 가 되고, 파싱은 되지만 키가 뭉개져 조용히 데이터가 사라진다.
  it("값이 비어 있는 키를 치환해도 콜론 뒤 구분 공백이 들어간다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    layout:
    children:
      - {id: leaf}
`,
      [{ op: "node.set", id: "grp", field: "layout", value: { mode: "row" } }],
    );
    const grp = findNodeDeep(reparseValid(out).nodes, "grp");
    expect(grp?.layout).toEqual({ mode: "row" });
    expect(grp?.children).toHaveLength(1);
  });

  it("값이 비어 있는 스칼라 키도 같은 키를 두 번 쓰지 않는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    label:
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "label", value: "새 라벨" }],
    );
    expect(out.match(/^\s*label:/gm)).toHaveLength(1);
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.label).toBe("새 라벨");
    expect(leaf?.variant).toBe("external");
  });

  it("flow 값 치환은 개행을 끼워넣지 않는다 (한 라인 유지)", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: leaf, position: [40, 470], variant: external}
`,
      [{ op: "node.set", id: "leaf", field: "position", value: { x: 1, y: 2 } }],
    );
    // 이 테스트의 요지는 "개행이 끼어들지 않는다" 이고 그것은 그대로다. 값 표기는 원문을 따른다(#50).
    expect(out).toBe(`version: 1
nodes:
  - {id: leaf, position: [1, 2], variant: external}
`);
  });

  it("CRLF 소스의 줄종결자를 LF 로 바꾸지 않는다", () => {
    const crlf = "version: 1\r\nnodes:\r\n  - id: leaf\r\n    tags:\r\n      - a\r\n    variant: external\r\n";
    const out = applyOpsToSource(crlf, [{ op: "node.set", id: "leaf", field: "tags", value: ["b"] }]);
    expect(out).not.toMatch(/[^\r]\n/); // 모든 개행이 CRLF
    expect(findNodeDeep(reparseValid(out).nodes, "leaf")?.tags).toEqual(["b"]);
  });
});

// ══════════════════════════════════════════════════════════════════
// 빈 시퀀스에는 들여쓰기를 유도할 형제 항목이 없고, "키 없음" 으로 보고 키를 새로 쓰면 같은 키가
// 두 번 생긴다(DUPLICATE_KEY). 값 자체를 블록 시퀀스로 치환해야 한다.
describe("applyOpsToSource — 빈 시퀀스에 항목 삽입", () => {
  it("빈 children 에 node.add — children 키가 두 번 생기지 않는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children: []
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out.match(/^\s*children:/gm)).toHaveLength(1);
    const grp = findNodeDeep(reparseValid(out).nodes, "grp");
    expect(grp?.children).toEqual([{ id: "leaf" }]);
  });

  it("값이 없는 children 키(`children:`)에 node.add", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out.match(/^\s*children:/gm)).toHaveLength(1);
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("빈 최상위 nodes 에 node.add — 항목이 컬럼 0 에 놓이지 않는다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: []\n`, [
      { op: "node.add", parentId: null, node: { id: "leaf" } },
    ]);
    expect(out.match(/^nodes:/gm)).toHaveLength(1);
    expect(reparseValid(out).nodes).toEqual([{ id: "leaf" }]);
  });

  it("빈 edges 에 edge.add — edges 키가 두 번 생기지 않는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
  - {id: b}
edges: []
`,
      [{ op: "edge.add", edge: { from: "a", to: "b" } }],
    );
    expect(out.match(/^edges:/gm)).toHaveLength(1);
    expect(reparseValid(out).edges).toEqual([{ from: "a", to: "b" }]);
  });

  it("빈 views 에 view.upsert — views 키가 두 번 생기지 않는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
views: []
`,
      [{ op: "view.upsert", view: { id: "v1", label: "V" } }],
    );
    expect(out.match(/^views:/gm)).toHaveLength(1);
    expect(reparseValid(out).views).toEqual([{ id: "v1", label: "V" }]);
  });

  // flow 맵 안에는 블록 시퀀스를 쓸 수 없다(BLOCK_IN_FLOW). minimal 픽스처는 노드 전부가
  // flow 맵이라 이 경로가 현실이다 — 스타일을 유지해 인라인으로 채워야 한다.
  it("flow 맵 부모의 빈 children 은 인라인으로 채운다", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: grp, children: []}\n`, [
      { op: "node.add", parentId: "grp", node: { id: "leaf" } },
    ]);
    expect(out).toBe(`version: 1\nnodes:\n  - {id: grp, children: [{id: leaf}]}\n`);
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("flow 맵 부모에 children 키가 없으면 인라인 키를 추가한다", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: web, label: Web}\n`, [
      { op: "node.add", parentId: "web", node: { id: "side" } },
    ]);
    expect(findNodeDeep(reparseValid(out).nodes, "web")?.children).toEqual([{ id: "side" }]);
  });

  it("minimal 픽스처(노드 전부 flow 맵)에 자식을 추가해도 깨지지 않는다", () => {
    const out = applyOpsToSource(minimalSrc, [
      { op: "node.add", parentId: "web", node: { id: "sidecar" } },
    ]);
    expect(findNodeDeep(reparseValid(out).nodes, "web")?.children).toEqual([{ id: "sidecar" }]);
  });

  // flow 로 쓰인 `[]` 는 flow 로 채우므로 주석이 값 뒤 제자리에 남는다.
  it("flow 빈 시퀀스를 채워도 줄끝 주석이 남는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children: []  # 아직 없음
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf", label: "l1\nl2" } }],
    );
    expect(out).toContain("# 아직 없음");
    expect(findNodeDeep(reparseValid(out).nodes, "leaf")?.label).toBe("l1\nl2");
  });

  // 값이 아예 없는 키(block)는 블록 시퀀스로 채운다 — 이때 주석은 항목 줄로 밀리면 안 되고
  // (블록 스칼라 안이면 문자열 값에 흡수된다) 키 줄에 남아야 한다.
  it("값 없는 키를 블록으로 채울 때 줄끝 주석은 키 줄에 남는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:  # 아직 없음
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf", label: "l1\nl2" } }],
    );
    expect(out).toContain("children:  # 아직 없음");
    expect(findNodeDeep(reparseValid(out).nodes, "leaf")?.label).toBe("l1\nl2");
  });

  it("빈 시퀀스 값의 앵커는 보존된다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children: &c []
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out).toContain("children: &c");
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("CRLF 소스의 빈 시퀀스를 채워도 줄종결자가 유지된다", () => {
    const out = applyOpsToSource("version: 1\r\nnodes:\r\n  - id: grp\r\n    children: []\r\n", [
      { op: "node.add", parentId: "grp", node: { id: "leaf" } },
    ]);
    expect(out).not.toMatch(/[^\r]\n/);
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("children 값이 시퀀스가 아니면 도메인 오류로 실패한다 (조용한 손상 금지)", () => {
    for (const bad of ["nope", "{}"]) {
      expect(() =>
        applyOpsToSource(`version: 1\nnodes:\n  - id: grp\n    children: ${bad}\n`, [
          { op: "node.add", parentId: "grp", node: { id: "leaf" } },
        ]),
      ).toThrow(/children is not a sequence/);
    }
  });

  it("비어 있지 않은 시퀀스 삽입은 기존 동작을 유지한다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:
      - {id: first}
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out).toBe(`version: 1
nodes:
  - id: grp
    children:
      - {id: first}
      - id: leaf
`);
  });
});

// ══════════════════════════════════════════════════════════════════
// 유일 항목을 라인 단위로 지우면 `edges:` 처럼 키가 값 없이 남아 array 가 아니게 되고(E104),
// core.applyOps(빈 배열 유지)와도 의미가 갈린다 — 값 전체를 `[]` 로 치환해야 한다.
describe("applyOpsToSource — 유일 항목 제거는 빈 컬렉션을 남긴다", () => {
  it("edges 의 마지막 엣지를 지우면 `edges: []` 가 된다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
  - {id: b}
edges:
  - "a -> b"
`,
      [{ op: "edge.remove", id: "a->b~0" }],
    );
    expect(reparseValid(out).edges).toEqual([]);
  });

  it("views 의 마지막 뷰를 지우면 `views: []` 가 된다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
views:
  - {id: v1, label: V}
`,
      [{ op: "view.remove", id: "v1" }],
    );
    expect(reparseValid(out).views).toEqual([]);
  });

  it("최상위 nodes 의 마지막 노드를 지우면 `nodes: []` 가 된다", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n`, [{ op: "node.remove", id: "a" }]);
    expect(reparseValid(out).nodes).toEqual([]);
  });

  it("항목이 둘 이상이면 라인만 지운다 (기존 동작)", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n  - {id: b}\n`, [
      { op: "node.remove", id: "b" },
    ]);
    expect(out).toBe(`version: 1\nnodes:\n  - {id: a}\n`);
  });
});

// ══════════════════════════════════════════════════════════════════
// flow 시퀀스는 라인 단위로 다룰 수 없다 — 항목을 라인째 지우면 컬렉션이 통째로 사라지고,
// 블록 dash 항목을 붙이면 대괄호 안에 블록이 끼어 문서가 깨진다.
describe("applyOpsToSource — flow 시퀀스 삽입·제거", () => {
  it("flow nodes 에서 항목을 제거해도 컬렉션이 유지된다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}, {id: b}]\n`, [{ op: "node.remove", id: "b" }]);
    expect(out).toBe(`version: 1\nnodes: [{id: a}]\n`);
  });

  it("flow nodes 첫 항목 제거는 뒤의 구분자와 공백까지 흡수한다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}, {id: b}]\n`, [{ op: "node.remove", id: "a" }]);
    expect(out).toBe(`version: 1\nnodes: [{id: b}]\n`);
  });

  // 닫는 `]` 앞에 삽입하면 `]` 이 자기 줄에 있을 때 새 항목이 그 열에 놓여 flow 연속행
  // 들여쓰기 규칙을 위반하고 항목이 조용히 소실된다 — 마지막 항목 끝에 붙여야 한다.
  it("닫는 `]` 이 자기 줄에 있는 여러 줄 flow 에 append 해도 유효하다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [\n  {id: a},\n  {id: b}\n]\n`, [
      { op: "node.add", parentId: null, node: { id: "zz" } },
    ]);
    expect(reparseValid(out).nodes.map((n) => n.id)).toEqual(["a", "b", "zz"]);
  });

  it("닫는 `]` 이 키 열에 정렬된 children 에 append 해도 유효하다", () => {
    const out = applyOpsToSource(
      `version: 1\nnodes:\n  - id: p\n    children: [\n      {id: a}\n    ]\n`,
      [{ op: "node.add", parentId: "p", node: { id: "b" } }],
    );
    expect(findNodeDeep(reparseValid(out).nodes, "p")?.children?.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("여러 줄 flow edges·views 에 append 해도 유효하다", () => {
    const e = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n  - {id: b}\nedges: [\n  "a -> b"\n]\n`, [
      { op: "edge.add", edge: { from: "b", to: "a" } },
    ]);
    expect(reparseValid(e).edges).toHaveLength(2);
    const v = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\nviews: [\n  {id: v1, label: V}\n]\n`, [
      { op: "view.upsert", view: { id: "v2", label: "W" } },
    ]);
    expect(reparseValid(v).views).toHaveLength(2);
  });

  // YAML 은 후행 쉼표를 허용한다 — 구분자를 또 넣으면 `,,` 가 되어 파스 에러.
  it("후행 쉼표가 있는 flow 에 append 해도 `,,` 를 만들지 않는다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a},]\n`, [
      { op: "node.add", parentId: null, node: { id: "b" } },
    ]);
    expect(out).toBe(`version: 1\nnodes: [{id: a}, {id: b}]\n`);
  });

  it("flow 로 쓰인 빈 시퀀스는 다시 채울 때도 flow 를 유지한다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}]\n`, [
      { op: "node.remove", id: "a" },
      { op: "node.add", parentId: null, node: { id: "b" } },
    ]);
    expect(out).toBe(`version: 1\nnodes: [{id: b}]\n`);
  });

  /**
   * 예전에는 **앵커·태그가 있으면 무조건** 거부했다. 이제 판정은 "별칭이 남는가" 다(ADR 0006) —
   * 별칭이 없으면 앵커째 지우는 것이 안전하고, 같은 문서에서 항목이 1개일 때는 원래도 조용히
   * 지우고 있었다(그 비일관을 없앤다).
   */
  it("별칭이 밖에 남는 앵커 항목 제거는 거부한다", () => {
    expect(() =>
      applyOpsToSource(`version: 1\nnodes: [&a {id: x}, {id: y}]\nx-ref: *a\n`, [{ op: "node.remove", id: "x" }]),
    ).toThrow(/alias \*a/);
  });

  it("별칭이 없으면 앵커 토큰까지 함께 지운다 — 남기면 다음 항목에 재바인딩된다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [&a {id: x}, {id: y}]\n`, [{ op: "node.remove", id: "x" }]);
    // 예전 거부를 그냥 풀었다면 `nodes: [&a {id: y}]` 가 나왔을 것이다 — 유효한 YAML 이라 가드도
    // 진단도 침묵하는 조용한 재바인딩이다.
    expect(out).toBe(`version: 1\nnodes: [{id: y}]\n`);
  });

  it("태그만 있는 항목은 이제 통과한다 — 태그는 별칭 대상이 아니다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [!!map {id: x}, {id: y}]\n`, [{ op: "node.remove", id: "x" }]);
    expect(out).toBe(`version: 1\nnodes: [{id: y}]\n`);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource — 빈 컬렉션 치환은 키 줄을 보존한다", () => {
  it("시퀀스 값의 앵커를 지우지 않는다 (별칭이 해소되어야 한다)", () => {
    const out = applyOpsToSource(`version: 1\nmeta: {title: T}\nnodes: &nl\n  - {id: a}\n`, [
      { op: "node.remove", id: "a" },
    ]);
    expect(out).toContain("nodes: &nl []");
    expect(reparseValid(out).nodes).toEqual([]); // 별칭 해소 실패면 여기서 예외
  });

  it("컬렉션 키 줄끝 주석을 지우지 않는다", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: g
    children:            # free 모드
      - {id: rds}
`,
      [{ op: "node.remove", id: "rds" }],
    );
    expect(out).toContain("children: []  # free 모드");
    expect(findNodeDeep(reparseValid(out).nodes, "g")?.children).toEqual([]);
  });

  it("flow nodes 에 인라인으로 삽입한다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}]\n`, [
      { op: "node.add", parentId: null, node: { id: "b" } },
    ]);
    expect(out).toBe(`version: 1\nnodes: [{id: a}, {id: b}]\n`);
  });

  it("flow nodes 에 index 를 지정하면 그 앞에 삽입한다", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}, {id: c}]\n`, [
      { op: "node.add", parentId: null, node: { id: "b" }, index: 1 },
    ]);
    expect(reparseValid(out).nodes.map((n) => n.id)).toEqual(["a", "b", "c"]);
  });

  it("flow edges 에 인라인으로 삽입한다", () => {
    const out = applyOpsToSource(
      `version: 1\nnodes:\n  - {id: a}\n  - {id: b}\nedges: ["a -> b"]\n`,
      [{ op: "edge.add", edge: { from: "b", to: "a" } }],
    );
    expect(out).toContain(`edges: ["a -> b", "b -> a"]`);
    expect(reparseValid(out).edges).toHaveLength(2);
  });

  it("flow views 의 기존 뷰를 인라인으로 치환한다", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\nviews: [{id: v1, label: Old}]\n`, [
      { op: "view.upsert", view: { id: "v1", label: "New" } },
    ]);
    expect(reparseValid(out).views).toEqual([{ id: "v1", label: "New" }]);
  });

  it("flow 맵 안 유일 자식을 지우면 `children: []` 가 된다", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: grp, children: [{id: c}]}\n`, [
      { op: "node.remove", id: "c" },
    ]);
    expect(out).toBe(`version: 1\nnodes:\n  - {id: grp, children: []}\n`);
  });
});

// ══════════════════════════════════════════════════════════════════
// 범위 기반 splice 는 표기에 따라 유효하지 않은 편집을 낼 수 있고, 재파싱이 관대해서 그 손상이
// 진단 없이 통과하기 쉽다. 조용히 깨진 소스를 반환하는 대신 실패한다.
describe("applyOpsToSource — 손상 검출 가드", () => {
  it("컬렉션 키가 시퀀스가 아니면 중복 키를 만들지 않고 던진다", () => {
    for (const [collection, op] of [
      ["views: {}", { op: "view.upsert", view: { id: "v1", label: "V" } } as DocPatchOp],
      ["views: nope", { op: "view.upsert", view: { id: "v1", label: "V" } } as DocPatchOp],
      ["edges: {}", { op: "edge.add", edge: { from: "a", to: "a" } } as DocPatchOp],
      ["edges: nope", { op: "edge.add", edge: { from: "a", to: "a" } } as DocPatchOp],
    ] as const) {
      expect(() => applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n${collection}\n`, [op])).toThrow(
        /would corrupt the source.*DUPLICATE_KEY/,
      );
    }
  });

  it("입력이 이미 갖고 있던 YAML 오류는 기준선으로 빼서 편집을 막지 않는다", () => {
    // 뒤쪽에 들여쓰기 오류가 있는 문서 — 앞쪽 노드 편집은 계속 되어야 한다.
    const broken = `version: 1\nnodes:\n  - {id: a}\nzz: [1, 2\n`;
    expect(YAML.parseDocument(broken).errors.length).toBeGreaterThan(0);
    const out = applyOpsToSource(broken, [{ op: "node.set", id: "a", field: "label", value: "L" }]);
    expect(out).toContain("label: L");
    // 오류 개수가 늘지 않았다
    expect(YAML.parseDocument(out).errors.map((e) => e.code)).toEqual(
      YAML.parseDocument(broken).errors.map((e) => e.code),
    );
  });

  it("탭 들여쓰기 오류가 있는 문서도 편집된다", () => {
    const broken = "version: 1\nnodes:\n  - {id: a}\nzz:\n\tbad: 1\n";
    const out = applyOpsToSource(broken, [{ op: "node.set", id: "a", field: "label", value: "L" }]);
    expect(out).toContain("label: L");
  });

  it("문서를 읽을 수 없게 만드는 편집(미해소 별칭)도 잡는다", () => {
    // 앵커가 사라지면 doc.errors 에는 안 잡히지만 toJS 가 던진다 — UNREADABLE 로 센다.
    // (현재 구현은 앵커를 보존하므로 이 경로는 통과해야 한다 — 가드가 과잉 발동하지 않는지 확인)
    const out = applyOpsToSource(`version: 1\nmeta: {t: T}\nnodes: &nl\n  - {id: a}\nx: *nl\n`, [
      { op: "node.remove", id: "a" },
    ]);
    expect(out).toContain("nodes: &nl []");
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource — YAML 예약 스칼라 인용", () => {
  // 비인용으로 나가면 재파싱 때 bool·null 로 태그되어 문자열이 아니게 되는 값들.
  for (const value of ["true", "True", "TRUE", "false", "False", "FALSE", "null", "Null", "NULL"]) {
    it(`label ${JSON.stringify(value)} 는 인용되어 문자열로 되살아난다`, () => {
      const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "label", value }]);
      const nginx = findNodeDeep(reparseValid(out).nodes, "nginx");
      expect(typeof nginx?.label).toBe("string");
      expect(nginx?.label).toBe(value);
    });
  }

  // 계약은 YAML 1.2 core(schema §0) — yes/no/on/off 는 1.1 전용 bool 이라 core 에선 문자열이다.
  // 과잉 인용하지 않는다. `%YAML 1.1` 문서는 계약 밖(우리가 쓰는 `{x, y}` 키까지 bool 이 되어
  // 인용으로 보호할 수 없다).
  it("YAML 1.1 전용 토큰(yes/no/on/off)은 core 에서 문자열이라 인용하지 않는다", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "label", value: "no" }]);
    expect(out).toContain("label: no");
    expect(findNodeDeep(reparseValid(out).nodes, "nginx")?.label).toBe("no");
    expect(YAML.parse("k: no")).toEqual({ k: "no" }); // 1.2 core 기준 근거
  });

  it("예약어가 아닌 plain 값은 계속 비인용이다 (불필요한 인용 없음)", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "variant", value: "service" }]);
    expect(out).toContain("variant: service");
    expect(out).not.toContain('variant: "service"');
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource — 개별 op 의미 동치성 (core.applyOps 대비)", () => {
  const base = baseDoc(src);

  it("node.set position", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.set", id: "crm", field: "position", value: { x: 12, y: 34 } },
    ]);
    expect(a).toBe(b);
  });

  it("node.add (루트)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.add", parentId: null, node: { id: "newsvc", label: "New Service" } },
    ]);
    expect(a).toBe(b);
  });

  it("node.add (기존 컨테이너 children)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.add", parentId: "svcs", node: { id: "extra", label: "Extra", variant: "service" } },
    ]);
    expect(a).toBe(b);
  });

  // #34(자동배치 컨테이너 드롭 = 삽입 인덱스)가 `index` 를 처음 실제로 쓴다. 그전까지 이 파일은
  // append 만 검증해서 **중간 삽입 경로가 doc↔source 동치인지 확인된 적이 없었다**.
  // `svcs` 는 자식 4개(shop·blog·wiki·chat)가 flow 맵으로 적힌 block 시퀀스다.
  describe("node.add index — 중간 삽입도 doc↔source 동치", () => {
    for (const index of [0, 1, 2, 3, 4]) {
      it(`index=${index}`, () => {
        const { a, b } = semanticHashes(src, base, [
          { op: "node.add", parentId: "svcs", index, node: { id: "ins", label: "Ins", variant: "service" } },
        ]);
        expect(a).toBe(b);
      });
    }

    // 범위 초과는 **양쪽 다** 끝으로 clamp 해야 한다. 음수는 갈리므로(core=splice(-1) 의미,
    // io=append) `autoInsertionIndex` 가 그 정의역을 구조적으로 배제한다 — 백로그 #11.
    it("범위 초과(99)는 양쪽 다 끝으로", () => {
      const { a, b } = semanticHashes(src, base, [
        { op: "node.add", parentId: "svcs", index: 99, node: { id: "ins", label: "Ins", variant: "service" } },
      ]);
      expect(a).toBe(b);
    });
  });

  it("edge.add (kind 지정)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "edge.add", edge: { from: "crm", to: "rds", kind: "data" } },
    ]);
    expect(a).toBe(b);
  });

  it("edge.add (tag 포함 — 인용되어 R4 안전)", () => {
    const { a, b, out } = semanticHashes(src, base, [
      { op: "edge.add", edge: { from: "nginx", to: "rds", kind: "call", tags: ["bedrock"] } },
    ]);
    expect(a).toBe(b);
    expect(detectUnquotedEdgeTag(out)).toHaveLength(0);
  });

  it("node.remove (리프)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.remove", id: "lambda" }]);
    expect(a).toBe(b);
  });

  it("node.remove (컨테이너 서브트리)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.remove", id: "crm-server" }]);
    expect(a).toBe(b);
  });

  it("node.rename (엣지·뷰 참조 rewrite)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.rename", id: "svcs", newId: "svcs-new" }]);
    expect(a).toBe(b);
  });

  it("node.rename (리프, 엣지 rewrite)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.rename", id: "nginx", newId: "nginx2" }]);
    expect(a).toBe(b);
  });

  it("node.move (컨테이너 자식 → 루트)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.move", id: "lambda", parentId: null }]);
    expect(a).toBe(b);
  });

  it("edge.remove (파생 id)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "edge.remove", id: "nginx->crm~0" }]);
    expect(a).toBe(b);
  });

  it("edge.set (문자열 엣지 → 객체 승격 후 label)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "edge.set", id: "user->vpn~0", field: "label", value: "접속" },
    ]);
    expect(a).toBe(b);
  });

  it("view.upsert (신규)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "view.upsert", view: { id: "svc-view", label: "서비스", match: { tags: ["svc"] } } },
    ]);
    expect(a).toBe(b);
  });

  it("view.upsert (기존 치환)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "view.upsert", view: { id: "auth-view", label: "인증(수정)", match: { kinds: ["auth"] } } },
    ]);
    expect(a).toBe(b);
  });

  it("view.remove", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "view.remove", id: "overview" }]);
    expect(a).toBe(b);
  });

  it("복합 op 열 (add → set → edge.add → remove)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.add", parentId: null, node: { id: "gw", label: "Gateway" } },
      { op: "node.set", id: "gw", field: "position", value: { x: 100, y: 200 } },
      { op: "edge.add", edge: { from: "gw", to: "rds", kind: "data" } },
      { op: "node.remove", id: "bedrock" },
    ]);
    expect(a).toBe(b);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource — 동치성 property (fast-check)", () => {
  const base = baseDoc(src);

  // base 의 리프 id 목록 (컨테이너는 제외 — remove 캐스케이드 회피)
  function collectLeaves(nodes: ArchDoc["nodes"]): string[] {
    const out: string[] = [];
    for (const n of nodes) {
      if (n.children && n.children.length > 0) out.push(...collectLeaves(n.children));
      else out.push(n.id);
    }
    return out;
  }
  const KINDS = ["proxy", "auth", "data", "call", "cicd", "access"];

  interface Cmd {
    t: number;
    i: number;
    j: number;
    x: number;
    y: number;
    k: number;
  }

  /** 커맨드 시드 → 항상 유효한 op 열 (live id 추적). */
  function buildOps(seeds: Cmd[]): DocPatchOp[] {
    const live = collectLeaves(base.nodes);
    const ops: DocPatchOp[] = [];
    let counter = 0;
    const pick = (idx: number) => live[((idx % live.length) + live.length) % live.length]!;
    for (const c of seeds) {
      let t = c.t % 4;
      if (live.length === 0) t = 1; // 반드시 add
      if (t === 0) {
        ops.push({ op: "node.set", id: pick(c.i), field: "position", value: { x: c.x, y: c.y } });
      } else if (t === 1) {
        const id = `gen-${counter++}`;
        // `index` 를 섞는다 — #34(자동배치 컨테이너 드롭 = 삽입 인덱스)가 이 필드를 처음 실제로
        // 쓰기 시작했고, 그 전까지 이 property 는 append 만 훑어서 **중간 삽입 경로를 한 번도
        // 밟지 않았다**. 0…7 은 in-range 와 범위 초과를 함께 덮는다(초과는 양쪽 다 끝으로 clamp).
        // 음수·소수는 **일부러 넣지 않는다** — 거기서는 core 와 io 가 실제로 갈리고(백로그 #11),
        // 그 정의역은 `autoInsertionIndex` 가 카운팅으로 구조적으로 배제한다.
        ops.push({ op: "node.add", parentId: null, index: c.j % 8, node: { id, label: `L${counter}` } });
        live.push(id);
      } else if (t === 2) {
        const from = pick(c.i);
        const to = live.length > 1 ? pick(c.i + 1) : from;
        const kind = KINDS[c.k % KINDS.length]!;
        ops.push({ op: "edge.add", edge: { from, to, kind } });
      } else {
        if (live.length <= 1) {
          const id = `gen-${counter++}`;
          ops.push({ op: "node.add", parentId: null, node: { id, label: `L${counter}` } });
          live.push(id);
        } else {
          const idx = ((c.i % live.length) + live.length) % live.length;
          const id = live[idx]!;
          ops.push({ op: "node.remove", id });
          live.splice(idx, 1);
        }
      }
    }
    return ops;
  }

  const cmdArb = fc.record({
    t: fc.integer({ min: 0, max: 3 }),
    i: fc.nat({ max: 1000 }),
    j: fc.nat({ max: 1000 }),
    x: fc.integer({ min: -500, max: 2000 }),
    y: fc.integer({ min: -500, max: 2000 }),
    k: fc.nat({ max: 100 }),
  });

  it("임의 op 열: parseDocument(applyOpsToSource).data 는 core.applyOps 와 의미 동일", () => {
    fc.assert(
      fc.property(fc.array(cmdArb, { minLength: 1, maxLength: 12 }), (seeds) => {
        const ops = buildOps(seeds);
        const { a, b } = semanticHashes(src, base, ops);
        return a === b;
      }),
      { numRuns: 400 },
    );
  });

  it("커버리지: 4대 op 종류를 모두 포함하는 열이 통과", () => {
    const ops: DocPatchOp[] = [
      { op: "node.add", parentId: null, node: { id: "cov1", label: "Cov" } },
      { op: "node.set", id: "cov1", field: "position", value: { x: 7, y: 8 } },
      { op: "edge.add", edge: { from: "cov1", to: "crm", kind: "data" } },
      { op: "node.remove", id: "rds" },
    ];
    const { a, b } = semanticHashes(src, base, ops);
    expect(a).toBe(b);
  });
});

// ══════════════════════════════════════════════════════════════════
// edge.set 제자리 교체 — 정렬 보존 + 앵커 정책 (백로그 #60)
// ══════════════════════════════════════════════════════════════════

describe("edge.set 이 EdgeString 정렬을 보존한다 (#60)", () => {
  /** 픽스처 엣지 줄의 `:` 컬럼 — 사람이 손으로 맞춘 것이고 P6·§10.1 이 지키라고 한 그것이다. */
  const colonColumns = (source: string): number[] =>
    source
      .split("\n")
      .filter((l) => /^\s+- "/.test(l) && l.includes(" -> "))
      .map((l) => l.indexOf(" : "))
      .filter((i) => i >= 0);

  it("단일 kind 변경이 컬럼을 흩지 않는다", () => {
    const before = colonColumns(src);
    expect(new Set(before).size, "픽스처가 컬럼을 맞춰 두고 있어야 이 테스트가 의미 있다").toBe(1);
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "user->vpn~0", field: "kind", value: "data" }]);
    expect(colonColumns(out)).toEqual(before);
    expect(out).toContain('"user -> vpn          : data"');
  });

  it("**14개 일괄 변경**도 컬럼을 흩지 않는다 — #60 이 만드는 실제 시나리오", () => {
    const doc = baseDoc(src);
    const ops: DocPatchOp[] = (doc.edges ?? []).map((e, i) => ({
      op: "edge.set",
      id: `${e.from}->${e.to}~${(doc.edges ?? []).slice(0, i).filter((p) => p.from === e.from && p.to === e.to).length}`,
      field: "kind",
      value: "auth",
    }));
    const out = applyOpsToSource(src, ops);
    expect(colonColumns(out)).toEqual(colonColumns(src));
    // 전부 auth 가 됐다.
    expect(reparseValid(out).edges!.every((e) => e.kind === "auth")).toBe(true);
  });

  it("`#tag` 와 줄끝 주석이 살아남는다", () => {
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "svcs->apigw~0", field: "kind", value: "auth" }]);
    expect(out).toContain(": auth #bedrock");
    expect(out).toContain("# ← 컨테이너(row 밴드)가 엔드포인트");
  });

  it("**undo 가 바이트를 정확히 복원한다** — 재직렬화 경로는 72바이트를 잃었다", () => {
    const doc = baseDoc(src);
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "user->vpn~0", field: "kind", value: "data" }];
    const fwd = applyOps(doc, ops);
    const mid = applyOpsToSource(src, ops);
    expect(mid).not.toBe(src);
    expect(applyOpsToSource(mid, fwd.inverse)).toBe(src);
  });

  it("확신할 수 없는 형태는 재직렬화로 후퇴한다 — 태그가 kind 를 가른 경우", () => {
    const weird = ["version: 1", "kinds:", "  x: {}", "nodes: [{id: a}, {id: b}]", "edges:", '  - "a -> b : k1 #t k2"', ""].join("\n");
    // 폴백이라도 **의미는 옳아야** 한다(정렬만 잃는다).
    const out = applyOpsToSource(weird, [{ op: "edge.set", id: "a->b~0", field: "kind", value: "x" }]);
    const doc = reparseValid(out);
    expect(doc.edges![0]!.kind).toBe("x");
  });

  it("**이스케이프된 인용 값은 오프셋을 신뢰할 수 없다** — 폴백해도 의미는 옳다", () => {
    // `src.slice(r[0]+1, r[1]-1)` 이 파싱된 값과 다르므로(백슬래시가 접힌다) 스팬 산술이 어긋난다.
    // 오프셋 검사를 지우면 여기서 **엉뚱한 바이트를 자른다**.
    const esc = [
      "version: 1",
      "kinds:",
      "  x: {}",
      "  call: {}",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      '  - "a -> b : call | q\\"uote"',
      "",
    ].join("\n");
    const before = reparseValid(esc);
    expect(before.edges![0]!.label).toBe('q"uote');
    const out = applyOpsToSource(esc, [{ op: "edge.set", id: "a->b~0", field: "kind", value: "x" }]);
    const after = reparseValid(out);
    // 의미가 온전해야 한다 — kind 만 바뀌고 라벨의 따옴표가 살아 있어야 한다.
    expect(after.edges![0]!.kind).toBe("x");
    expect(after.edges![0]!.label).toBe('q"uote');
    expect(after.edges![0]!.from).toBe("a");
  });

  it("**비인용 스칼라에서 `#` 는 주석이다** — 사후 값 비교만이 그 손실을 잡는다", () => {
    // 비인용 + 콜론에 공백이 없어야 YAML 이 스칼라로 읽는다(` : ` 면 매핑이 된다).
    const plain = [
      "version: 1",
      "kinds:",
      "  k: {}",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - a -> b:k | 라벨",
      "",
    ].join("\n");
    expect(reparseValid(plain).edges![0]!.label).toBe("라벨");
    // **공백 뒤의 `#`** 여야 YAML 주석이 된다(`샵#포함` 은 주석이 아니다). 제자리 교체 결과가
    // 주석에 먹히므로 폴백해서 인용 문자열로 써야 한다.
    const out = applyOpsToSource(plain, [{ op: "edge.set", id: "a->b~0", field: "label", value: "샵 #포함" }]);
    const after = reparseValid(out);
    expect(after.edges![0]!.label, "라벨이 주석에 먹히면 안 된다").toBe("샵 #포함");
  });

  it("kind 제거는 정준화된다 — 콜론이 사라지므로 정렬 보존이 불가능하다", () => {
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "user->vpn~0", field: "kind", value: undefined }]);
    expect(out).toContain('"user -> vpn"');
    expect(reparseValid(out).edges![0]!.kind).toBeUndefined();
  });
});

describe("앵커된 EdgeString 도 ADR 0006 정책을 탄다 (#60 이 잡은 조용한 분기)", () => {
  const anchored = [
    "version: 1",
    "kinds:",
    "  call: {label: 호출}",
    "  auth: {label: 인증}",
    "nodes: [{id: a}, {id: b}, {id: c}]",
    "edges:",
    '  - &shared "a -> b : call"',
    "  - *shared",
    '  - "a -> c : call"',
    "",
  ].join("\n");

  it("정의 자리를 쓰면 **별칭이 전개된다** — core 와 갈리지 않는다", () => {
    const doc = baseDoc(anchored);
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "kind", value: "auth" }];
    const out = applyOpsToSource(anchored, ops);
    // 별칭 자리에 옛 값이 리터럴로 전개되고 정의만 새 값이 된다.
    expect(out).toContain('&shared "a -> b : auth"');
    expect(out).not.toContain("*shared");
    expect(hashValue(applyOps(doc, ops).doc)).toBe(hashValue(reparseValid(out)));
  });

  it("고치기 전이라면 갈렸다 — 이 성질을 잃으면 화면과 저장 바이트가 달라진다", () => {
    // `setValueRange` 가 스칼라에 null 을 돌려주던 동안에는 `planAnchorWrite` 가 `plain` 이 되어
    // 별칭이 정의를 따라가 **core(정의만) ≠ io(둘 다)** 였다(진단 0건). 위 테스트가 그 회귀 가드다.
    const doc = baseDoc(anchored);
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "kind", value: "auth" }];
    const io = reparseValid(applyOpsToSource(anchored, ops));
    const core = applyOps(doc, ops).doc;
    expect(io.edges!.map((e) => e.kind)).toEqual(core.edges!.map((e) => e.kind));
  });
});

// ══════════════════════════════════════════════════════════════════
// #76 — 강등은 **제거가 촉발한다**. 값 편집은 표기를 건드리지 않는다 (§10.1, 결정 (a))
// ══════════════════════════════════════════════════════════════════

/** flow 맵으로 적힌 엣지 하나. `label` 은 EdgeString 표현 가능, `waypoints` 는 불가. */
const MAP_EDGE = [
  "version: 1",
  "nodes:",
  "  - {id: a, label: A}",
  "  - {id: b, label: B}",
  "kinds:",
  "  auth: {label: 인증}",
  "  data: {label: 데이터}",
  "edges:",
  '  - {from: a, to: b, kind: auth, label: "세션"}',
  "",
].join("\n");

describe("#76 값 편집은 맵 표기를 지킨다", () => {
  const base = () => baseDoc(MAP_EDGE);

  it("**kind 를 바꿔도 맵으로 남는다** — 이것이 #76 이 고친 동작이다", () => {
    // 예전: `- {from: a, to: b, kind: auth, label: "세션"}` → `- "a -> b : data | 세션"` (실측)
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "kind", value: "data" }];
    const out = applyOpsToSource(MAP_EDGE, ops);
    expect(out).toContain("{from: a, to: b, kind: data");
    expect(out).not.toContain('"a -> b');
    const { a, b } = semanticHashes(MAP_EDGE, base(), ops);
    expect(a).toBe(b); // 표기는 지켜도 두 장부는 같은 문서를 말한다
  });

  it("label 을 바꿔도 맵으로 남는다", () => {
    const out = applyOpsToSource(MAP_EDGE, [{ op: "edge.set", id: "a->b~0", field: "label", value: "재인증" }]);
    expect(out).toContain("{from: a, to: b, kind: auth");
    expect(out).toContain("재인증");
    expect(out).not.toContain('"a -> b');
  });

  it("표현 불가 필드를 **추가**해도 맵으로 남는다(원래도 그랬다)", () => {
    const out = applyOpsToSource(MAP_EDGE, [{ op: "edge.set", id: "a->b~0", field: "fromSide", value: "top" }]);
    expect(out).toContain("fromSide: top");
    expect(out).not.toContain('"a -> b');
  });

  it("블록 맵으로 적힌 엣지도 값 편집 후 블록으로 남는다", () => {
    const block = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A}",
      "  - {id: b, label: B}",
      "kinds:",
      "  auth: {label: 인증}",
      "  data: {label: 데이터}",
      "edges:",
      "  - from: a",
      "    to: b",
      "    kind: auth",
      "",
    ].join("\n");
    const out = applyOpsToSource(block, [{ op: "edge.set", id: "a->b~0", field: "kind", value: "data" }]);
    expect(out).toContain("  - from: a");
    expect(out).toContain("    kind: data");
    expect(out).not.toContain('"a -> b');
    reparseValid(out);
  });

  it("**표현 가능한 필드를 지운 것은 촉발 조건이 아니다** — label 제거로 강등하지 않는다", () => {
    // 남은 필드가 {from,to,kind} 라 표현은 가능하지만, §10.1 이 말한 것은 *표현 불가* 필드의 제거다.
    const out = applyOpsToSource(MAP_EDGE, [{ op: "edge.set", id: "a->b~0", field: "label", value: undefined }]);
    expect(out).toContain("{from: a, to: b, kind: auth}");
    expect(out).not.toContain('"a -> b');
    reparseValid(out);
  });
});

describe("#76 표현 불가 필드를 지우면 여전히 강등한다 — 스펙의 그 조건", () => {
  const withWp = [
    "version: 1",
    "nodes:",
    "  - {id: a, label: A}",
    "  - {id: b, label: B}",
    "kinds:",
    "  auth: {label: 인증}",
    "edges:",
    '  - {from: a, to: b, kind: auth, waypoints: [[10, 20]]}',
    "",
  ].join("\n");

  it("waypoints 제거 → 문자열 표기로 되돌아온다", () => {
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }];
    const out = applyOpsToSource(withWp, ops);
    expect(out).toContain('"a -> b : auth"');
    expect(out).not.toContain("waypoints");
    const { a, b } = semanticHashes(withWp, baseDoc(withWp), ops);
    expect(a).toBe(b);
  });

  it("fromSide 제거도 촉발한다 — EdgeString 이 담을 수 없는 필드다", () => {
    const withSide = withWp.replace("waypoints: [[10, 20]]", "fromSide: top");
    const out = applyOpsToSource(withSide, [{ op: "edge.set", id: "a->b~0", field: "fromSide", value: undefined }]);
    expect(out).toContain('"a -> b : auth"');
  });

  it("표현 불가 필드가 **남아 있으면** 강등하지 않는다", () => {
    const two = withWp.replace("waypoints: [[10, 20]]", "waypoints: [[10, 20]], fromSide: top");
    const out = applyOpsToSource(two, [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }]);
    expect(out).toContain("fromSide: top");
    expect(out).not.toContain('"a -> b');
  });

  it("주석이 붙어 있으면 강등하지 않는다 — 무손실 조건(#11)", () => {
    const commented = withWp.replace(
      '  - {from: a, to: b, kind: auth, waypoints: [[10, 20]]}',
      '  - {from: a, to: b, kind: auth, waypoints: [[10, 20]]} # 손으로 맞춘 경유점',
    );
    const out = applyOpsToSource(commented, [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }]);
    expect(out).toContain("손으로 맞춘 경유점");
    expect(out).not.toContain('"a -> b');
  });
});
