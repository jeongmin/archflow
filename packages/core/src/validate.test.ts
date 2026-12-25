import { describe, it, expect } from "vitest";
import { validate } from "./validate.js";
import type { Diagnostic } from "./types.js";

const codes = (ds: Diagnostic[]) => ds.map((d) => d.code);
const has = (ds: Diagnostic[], code: string) => ds.some((d) => d.code === code);

describe("validate — 정상 문서", () => {
  it("최소 문서 통과", () => {
    const { doc, diagnostics } = validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b"] });
    expect(doc).toBeDefined();
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc!.edges).toEqual([{ from: "a", to: "b" }]);
  });
});

describe("validate — 구조 오류", () => {
  it("E101 version 누락", () => {
    expect(has(validate({ nodes: [] }).diagnostics, "E101")).toBe(true);
  });
  it("E105 id 패턴 위반", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "BadId" }] });
    expect(has(diagnostics, "E105")).toBe(true);
  });
  it("E101 grid 인데 cols 없음", () => {
    const { diagnostics } = validate({
      version: 1,
      nodes: [{ id: "g", layout: { mode: "grid" }, children: [{ id: "c1" }] }],
    });
    expect(has(diagnostics, "E101")).toBe(true);
  });
});

describe("validate — 의미 오류", () => {
  it("E202 노드 id 중복", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }, { id: "a" }] }).diagnostics, "E202")).toBe(true);
  });
  it("E201 엣지 미존재 참조 + did-you-mean", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "nginx" }, { id: "b" }], edges: ["nginx2 -> b"] });
    const e = diagnostics.find((d) => d.code === "E201");
    expect(e).toBeDefined();
    expect(e!.suggestions).toContain("nginx");
  });
  it("E206 from==to", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }], edges: ["a -> a"] }).diagnostics, "E206")).toBe(true);
  });
  it("E203 미정의 kind", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b : nope"] }).diagnostics, "E203")).toBe(true);
  });
  it("E204 미정의 variant", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a", variant: "ghost" }] }).diagnostics, "E204")).toBe(true);
  });
  it("E207 view id all 예약", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "all" }] }).diagnostics, "E207")).toBe(true);
  });
  it("E208 default 뷰 2개", () => {
    const { diagnostics } = validate({
      version: 1, nodes: [{ id: "a" }],
      views: [{ id: "v1", default: true }, { id: "v2", default: true }],
    });
    expect(has(diagnostics, "E208")).toBe(true);
  });
  it("E210 variant extends 순환", () => {
    const { diagnostics } = validate({
      version: 1, variants: { x: { extends: "y" }, y: { extends: "x" } }, nodes: [{ id: "a", variant: "x" }],
    });
    expect(has(diagnostics, "E210")).toBe(true);
  });
  it("E211 조상↔자손 엣지 (R12)", () => {
    const { diagnostics } = validate({
      version: 1, nodes: [{ id: "p", children: [{ id: "c" }] }], edges: ["p -> c"],
    });
    expect(has(diagnostics, "E211")).toBe(true);
  });
  it("E102 미지 키 did-you-mean 승격 (sublable→sublabel)", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "a", sublable: "x" }] });
    const e = diagnostics.find((d) => d.code === "E102");
    expect(e).toBeDefined();
    expect(e!.suggestions).toContain("sublabel");
  });
  it("W102 미지 키(제안 없음)는 경고", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "a", zzzzzzz: 1 }] });
    expect(has(diagnostics, "W102")).toBe(true);
  });
});

describe("validate — 픽스처", () => {
  it("minimal/platform 는 error 0", async () => {
    const { readFileSync } = await import("node:fs");
    const { parse } = await import("yaml");
    for (const f of ["minimal", "platform"]) {
      const raw = parse(readFileSync(new URL(`../../../fixtures/${f}.arch.yaml`, import.meta.url), "utf8"));
      const { diagnostics } = validate(raw);
      const errs = diagnostics.filter((d) => d.severity === "error");
      expect({ f, errs }).toEqual({ f, errs: [] });
    }
  });
});

// ══════════════════════════════════════════════════════════════════
describe("validate — 형태가 어긋난 입력에도 크래시하지 않는다", () => {
  // Ajv 가 E104 를 내지만 semanticChecks 는 계속 돌기 때문에, 배열이 아닌 컬렉션을 그대로
  // 넘기면 forEach 에서 예외가 나 진단 대신 크래시가 된다.
  for (const key of ["views", "edges", "nodes"]) {
    for (const bad of [{}, "nope", 3] as unknown[]) {
      it(`${key}: ${JSON.stringify(bad)} 는 예외 없이 진단으로 보고된다`, () => {
        const raw: Record<string, unknown> = { version: 1, nodes: [{ id: "a" }] };
        raw[key] = bad;
        const { diagnostics } = validate(raw);
        expect(diagnostics.some((d) => d.severity === "error")).toBe(true);
      });
    }
  }
});

/**
 * W309 — **선언만 되어 있고 렌더되지 않는 필드**(백로그 #18).
 *
 * `badges` 는 스키마·타입·`KNOWN_KEYS`·`node.set` 필드 유니온에 모두 있어서 깨끗하게 검증을 통과하는데
 * `SceneNode` 에 필드가 없어 캔버스도 export 도 볼 수 없었다 — 적어 넣으면 **조용히 사라졌다**.
 * 렌더 경로를 만드는 대신(03-ux §1.5 가 이미 "렌더 경로가 생기면 그때 붙인다" 고 결정해 뒀다)
 * 조용함을 없앴다. `icons.inline` 이 같은 부류의 두 번째 필드다.
 */
/**
 * W305 — `view.highlight` 디프리케이션(#83 · §8.4 디프리케이션 사이클).
 *
 * 스펙(§5.1)·JSON Schema·픽스처는 `focus` 를 쓰는데 읽는 쪽(`compile`)은 `highlight` 만 봤다.
 * 그래서 출하 픽스처의 `focus: highlight` 가 **무동작**이었고 스키마가 둘 다 허용해 **진단도
 * 안 떴다**. `focus` 를 정본으로 하고 옛 이름은 읽기만 유지한다 — 그 사실을 W305 가 말한다.
 *
 * W305 는 카탈로그에 "deprecated 필드 사용" 으로 적혀 있으면서 **한 번도 쓰이지 않았고**, 코드는
 * 그 번호를 view match 글롭 0건에 빌려 쓰고 있었다. 글롭은 W310 으로 옮겨 카탈로그와 맞췄다.
 */
describe("W305 — view.highlight 는 deprecated 다", () => {
  const w305 = (view: Record<string, unknown>): Diagnostic[] =>
    validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", ...view }] }).diagnostics.filter(
      (d) => d.code === "W305",
    );

  it("highlight 를 쓰면 경고 — 오류는 아니다(읽기는 유지된다)", () => {
    const r = validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", highlight: true }] });
    expect(r.doc).not.toBeNull();
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const w = r.diagnostics.filter((d) => d.code === "W305");
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["views", 0, "highlight"]);
    expect(w[0]!.message).toContain('focus: "highlight"');
  });

  it("**`highlight: false` 도 경고한다** — 값이 아니라 필드가 deprecated 다", () => {
    expect(w305({ highlight: false })).toHaveLength(1);
  });

  it("focus 만 쓰면 조용하다 — 정본을 쓴 사람을 괴롭히지 않는다", () => {
    expect(w305({ focus: "highlight" })).toEqual([]);
    expect(w305({ focus: "normal" })).toEqual([]);
    expect(w305({})).toEqual([]);
  });

  it("둘이 함께 있으면 **누가 이기는지 말한다**", () => {
    const w = w305({ focus: "normal", highlight: true });
    expect(w).toHaveLength(1);
    expect(w[0]!.message).toContain("focus takes precedence");
  });
});

/**
 * W310 — view match 글롭이 0건(#83 에서 W305 로부터 갈라져 나왔다).
 *
 * 미존재 **이름**은 E205(오류)지만 글롭은 경고다 — 사람이 미래를 보고 적어 둔 선택자일 수 있고,
 * 그래서 삭제 플래너도 글롭을 건드리지 않는다(`deletion.ts`).
 */
describe("W310 — view match 글롭 0건", () => {
  const codes = (sel: string): string[] =>
    validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", match: { nodes: [sel] } }] }).diagnostics.map(
      (d) => d.code,
    );

  it("0건 글롭은 W310 경고", () => {
    expect(codes("zzz-*")).toContain("W310");
    expect(codes("zzz-*")).not.toContain("E205");
  });

  it("매치되는 글롭은 조용하다", () => {
    expect(codes("a*")).not.toContain("W310");
  });

  it("글롭이 아닌 미존재 이름은 여전히 E205 오류다", () => {
    expect(codes("zzz")).toContain("E205");
    expect(codes("zzz")).not.toContain("W310");
  });
});

describe("W309 — 렌더되지 않는 선언 필드", () => {
  const w309 = (doc: unknown): Diagnostic[] =>
    validate(doc).diagnostics.filter((d) => d.code === "W309");

  it("badges 를 쓰면 경고한다 — 그리고 **오류는 아니다**(값은 보존된다)", () => {
    const r = validate({ version: 1, nodes: [{ id: "a", badges: ["PII"] }] });
    expect(r.doc).not.toBeNull();
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const w = r.diagnostics.filter((d) => d.code === "W309");
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["nodes", 0, "badges"]);
  });

  it("객체 표기 badges 도 같다", () => {
    expect(w309({ version: 1, nodes: [{ id: "a", badges: [{ text: "PII", color: "#f00" }] }] })).toHaveLength(1);
  });

  it("빈 배열·부재는 경고하지 않는다 — 쓰지 않은 사람을 괴롭히지 않는다", () => {
    expect(w309({ version: 1, nodes: [{ id: "a", badges: [] }] })).toEqual([]);
    expect(w309({ version: 1, nodes: [{ id: "a" }] })).toEqual([]);
  });

  it("자손 노드에서도 경로가 정확하다", () => {
    const w = w309({ version: 1, nodes: [{ id: "p", children: [{ id: "c", badges: ["x"] }] }] });
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["nodes", 0, "children", 0, "badges"]);
  });

  it("`icons.inline` 도 같은 코드로 경고한다 — 소비자가 0명인 두 번째 필드", () => {
    const w = w309({ version: 1, nodes: [{ id: "a" }], icons: { inline: { foo: "<svg/>" } } });
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["icons", "inline"]);
  });

  it("`icons.aliases` 는 소비되므로 경고하지 않는다", () => {
    expect(w309({ version: 1, nodes: [{ id: "a" }], icons: { aliases: { rds: "aws/rds.svg" } } })).toEqual([]);
    expect(w309({ version: 1, nodes: [{ id: "a" }], icons: { inline: {} } })).toEqual([]);
  });

  it("두 필드를 함께 쓰면 두 건이 나온다 — 서로 독립이다", () => {
    const w = w309({
      version: 1,
      nodes: [{ id: "a", badges: ["x"] }],
      icons: { inline: { foo: "<svg/>" } },
    });
    expect(w.map((d) => d.path)).toEqual([["nodes", 0, "badges"], ["icons", "inline"]]);
  });
});

/**
 * #30 — `validate(input: unknown)` 은 **던지지 않는 계약**이다. 던지지 않는 것 자체는
 * `validate.fuzz.test.ts` 가 property 로 지키고, 여기서는 **던지지 않는 대신 무엇을 말해야 하고
 * 무엇을 말하면 안 되는지**를 고정한다 — mutant 스윕이 이 단정들 없이는 가드를 되돌려도 아무
 * 테스트도 울지 않는다는 것을 보여줬다.
 */
describe("validate — 타입이 어긋난 잎 (#30)", () => {
  it("from/to 가 없는 엣지에 자기 루프(E206)를 씌우지 않는다 — 원인을 잘못 지목하는 진단", () => {
    // 예전: `undefined === undefined` 라서 `from == to ("undefined")` 가 나왔다.
    const ds = validate({ version: 1, nodes: [{ id: "a" }], edges: [{}] }).diagnostics;
    expect(has(ds, "E206")).toBe(false);
    expect(has(ds, "E201")).toBe(false); // "알 수 없는 노드 id undefined" 도 아니다
    expect(has(ds, "E101")).toBe(true);  // 스키마가 from/to 누락을 말한다
  });

  it("한쪽만 없는 엣지도 같다 — 있는 쪽만 검사한다", () => {
    const ds = validate({ version: 1, nodes: [{ id: "a" }], edges: [{ from: "nope" }] }).diagnostics;
    expect(ds.filter((d) => d.code === "E201").map((d) => d.path)).toEqual([["edges", 0, "from"]]);
  });

  it("문자열이 아닌 variant·kind 에 E204/E203 을 겹쳐 내지 않는다 — 스키마가 이미 E104 를 냈다", () => {
    const v = validate({ version: 1, nodes: [{ id: "a", variant: 7 }] }).diagnostics;
    expect(has(v, "E204")).toBe(false);
    expect(has(v, "E104")).toBe(true);
    const k = validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b", kind: 7 }] }).diagnostics;
    expect(has(k, "E203")).toBe(false);
    expect(has(k, "E104")).toBe(true);
  });

  it("객체가 아닌 kinds/variants 에서 미사용 경고(W302)를 만들지 않는다", () => {
    // 예전: `Object.keys("ab")` → ["0","1"] → 미사용 kind "0" 같은 유령 경고
    const ds = validate({ version: 1, nodes: [{ id: "a" }], kinds: "ab", variants: "cd" }).diagnostics;
    expect(has(ds, "W302")).toBe(false);
    expect(has(ds, "E104")).toBe(true);
    // 반대 방향도 — 문자열 인덱스("0", "1")를 정의된 kind 로 착각해 E203 을 놓치면 안 된다
    const k = validate({
      version: 1, nodes: [{ id: "a" }, { id: "b" }], kinds: "ab", edges: [{ from: "a", to: "b", kind: "0" }],
    }).diagnostics;
    expect(has(k, "E203")).toBe(true);
  });

  it("배열로 적힌 엣지 항목에 유령 미지 키(\"0\", \"1\")를 만들지 않는다", () => {
    const ds = validate({ version: 1, nodes: [{ id: "a" }], edges: [["a", "b"]] }).diagnostics;
    expect(has(ds, "E102")).toBe(false);
    expect(has(ds, "W102")).toBe(false);
    expect(has(ds, "E104")).toBe(true);
  });

  it("객체가 아닌 노드 항목은 자리를 지킨다 — 뒤 형제의 경로가 밀리면 안 된다", () => {
    const ds = validate({ version: 1, nodes: [null, { id: "a" }, { id: "a" }] }).diagnostics;
    // 중복 id 는 3번째(index 2) 에서 나야 한다
    expect(ds.filter((d) => d.code === "E202").map((d) => d.path)).toEqual([["nodes", 2, "id"]]);
  });

  it("match/collapse 가 스칼라여도 진단만 낸다", () => {
    const ds = validate({
      version: 1, nodes: [{ id: "a" }],
      views: [{ id: "v", match: { nodes: "a", kinds: 1, variants: {} }, collapse: "a" }],
    }).diagnostics;
    expect(has(ds, "E104")).toBe(true);
    expect(has(ds, "E205")).toBe(false);
  });
});

/**
 * #30 — 잎 하나의 타입 오류가 **의미검사 전체를 끄던** 결함. `fatal` 이 경로의 첫 조각만 봐서
 * `nodes[0].z` 도 "nodes 붕괴" 로 취급했다.
 */
describe("validate — 잎 오류는 나머지 검사를 끄지 않는다 (#30)", () => {
  it("무관한 잎 타입 오류가 있어도 id 중복(E202)은 나온다", () => {
    const ds = validate({ version: 1, nodes: [{ id: "a", z: "x" }, { id: "a" }] }).diagnostics;
    expect(has(ds, "E104")).toBe(true);
    expect(has(ds, "E202")).toBe(true);
  });

  it("미존재 참조(E201)·조상↔자손(E211)도 살아 있다", () => {
    const ds = validate({
      version: 1,
      nodes: [{ id: "p", z: "x", children: [{ id: "c" }] }],
      edges: ["p -> nope", "p -> c"],
    }).diagnostics;
    expect(has(ds, "E201")).toBe(true);
    expect(has(ds, "E211")).toBe(true);
  });

  it("`nodes`·`version` **그 자체**가 붕괴하면 여전히 의미검사를 생략한다", () => {
    const ds = validate({ version: 1, nodes: "not-an-array" }).diagnostics;
    expect(codes(ds)).toEqual(["E104"]);
    expect(validate({ version: "1", nodes: [{ id: "a" }, { id: "a" }] }).diagnostics.some(
      (d) => d.code === "E202")).toBe(false);
  });
});
