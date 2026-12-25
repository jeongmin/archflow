/**
 * `validate` 는 **`unknown` 을 받는 계약**이다 — 어떤 입력에도 던지지 않고 진단으로 보고해야 한다
 * (백로그 #30). 던지면 위치 정보가 사라지고, 호출자(`io.checkSource`)가 try/catch 로 감싸 위치 없는
 * `E000 "검증 불가 상태"` 하나로 뭉갠다 — 사용자는 어느 줄이 문제인지 알 수 없다.
 *
 * 케이스를 손으로 열거하지 않고 **fuzz 로 찾는다**. 손 열거는 내가 상상한 모양만 덮고, 이 함수의
 * 위험은 정확히 "상상하지 못한 모양" 이다. 그래서 이 파일은 회귀 가드이면서 탐색 도구다.
 *
 * 구조는 그럴듯하게, **값은 적대적으로** 만든다. 완전 무작위 JSON 은 `version` 검사에서 대부분
 * 조기 탈락해 엣지·뷰 코드에 도달하지 못한다 — 스키마 모양을 흉내내면서 잎 위치에만 임의 값을
 * 넣어야 깊은 경로가 열린다.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validate } from "./validate.js";

/** 잎 위치에 들어갈 적대적 값 — 타입 가정이 깨지는 지점을 만든다. */
const hostile = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.boolean(),
  fc.integer({ min: -5, max: 5 }),
  fc.double({ min: -2, max: 2, noNaN: false }),
  fc.string({ maxLength: 4 }),
  fc.constant(""),
  fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 }),
  fc.array(fc.constant(null), { maxLength: 2 }),
  fc.dictionary(fc.string({ maxLength: 2 }), fc.string({ maxLength: 2 }), { maxKeys: 2 }),
  fc.constant({}),
  fc.constant([]),
);

/** 있을 수도, 적대적일 수도, 그럴듯할 수도. */
const maybe = <T>(sane: fc.Arbitrary<T>): fc.Arbitrary<unknown> => fc.oneof(sane, hostile);

const ID = fc.constantFrom("a", "b", "c", "aa", "nope");

const nodeArb: fc.Arbitrary<unknown> = fc.record(
  {
    id: maybe(ID),
    label: maybe(fc.string({ maxLength: 3 })),
    variant: maybe(fc.constantFrom("default", "container", "band", "external", "zzz")),
    icon: maybe(fc.string({ maxLength: 3 })),
    badges: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
    tags: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
    position: maybe(fc.record({ x: fc.integer(), y: fc.integer() })),
    size: maybe(fc.constantFrom("auto")),
    layout: maybe(fc.record({ mode: fc.constantFrom("free", "row", "column", "grid") }, { requiredKeys: [] })),
    header: maybe(fc.record({ show: fc.boolean() }, { requiredKeys: [] })),
    collapsed: maybe(fc.boolean()),
    children: fc.constant(undefined), // 재귀는 아래에서 얹는다
    style: maybe(fc.record({ fill: fc.string({ maxLength: 3 }) }, { requiredKeys: [] })),
    meta: maybe(fc.constant({})),
  },
  { requiredKeys: [] },
);

/** 자식 한 겹 — `children` 이 적대적 값일 수도, 노드 배열일 수도 있다. */
const nodeTreeArb: fc.Arbitrary<unknown> = fc.oneof(
  nodeArb,
  fc.record({ id: ID, children: maybe(fc.array(nodeArb, { maxLength: 2 })) }, { requiredKeys: ["id"] }),
);

const edgeArb: fc.Arbitrary<unknown> = fc.oneof(
  // 문자열 엣지 — 파스 가능한 것과 불가능한 것
  fc.constantFrom("a -> b", "a->b", "a -> b : k", "쓰레기", "", "a -> ", " -> b", "a <-> b", "a -- b"),
  // 비인용 EdgeString 이 **맵으로** 파싱된 모양(백로그 #30 의 2번)
  fc.constant({ "a -> b": "default" }),
  fc.constant({ "a -> b : k": null }),
  // 객체 엣지 — 필드가 빠지거나 적대적
  fc.record(
    {
      id: maybe(fc.string({ maxLength: 3 })),
      from: maybe(ID),
      to: maybe(ID),
      kind: maybe(fc.constantFrom("default", "k")),
      tags: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      label: maybe(fc.string({ maxLength: 3 })),
      fromSide: maybe(fc.constantFrom("auto", "top")),
      toSide: maybe(fc.constantFrom("auto", "left")),
      waypoints: maybe(fc.array(fc.record({ x: fc.integer(), y: fc.integer() }), { maxLength: 2 })),
      routing: maybe(fc.constantFrom("orthogonal", "straight", "bezier")),
      style: maybe(fc.constant({})),
      meta: maybe(fc.constant({})),
    },
    { requiredKeys: [] },
  ),
  hostile,
);

const matcherArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record(
    {
      kinds: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      tags: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      nodes: maybe(fc.array(fc.constantFrom("a", "b", "a*"), { maxLength: 2 })),
      variants: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      mode: maybe(fc.constantFrom("any", "all")),
    },
    { requiredKeys: [] },
  ),
  hostile,
);

const viewArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record(
    {
      id: maybe(fc.constantFrom("v1", "all")),
      label: maybe(fc.string({ maxLength: 3 })),
      default: maybe(fc.boolean()),
      match: matcherArb,
      others: maybe(fc.constantFrom("dim", "hide")),
      focus: maybe(fc.constantFrom("highlight", "isolate")),
      collapse: maybe(fc.array(fc.constantFrom("a", "b"), { maxLength: 2 })),
      expand: maybe(fc.array(fc.constantFrom("a", "b"), { maxLength: 2 })),
    },
    { requiredKeys: [] },
  ),
  hostile,
);

const docArb: fc.Arbitrary<unknown> = fc.oneof(
  hostile,
  fc.record(
    {
      version: maybe(fc.constant(1)),
      meta: maybe(fc.constant({ title: "t" })),
      defaults: maybe(fc.constant({ layout: { direction: "RIGHT" } })),
      kinds: maybe(fc.dictionary(fc.constantFrom("k", "default"), fc.constant({ color: "#fff" }), { maxKeys: 2 })),
      variants: maybe(fc.dictionary(fc.constantFrom("v", "band"), fc.constant({}), { maxKeys: 2 })),
      // `inline` 도 적대적이어야 한다 — `{}` 만 넣었을 때는 `Object.keys(null)` 던짐을 놓쳤다
      // (mutant 스윕이 그 공백을 드러냈다).
      icons: maybe(fc.record({ aliases: maybe(fc.constant({})), inline: maybe(fc.constant({ a: "<svg/>" })) },
        { requiredKeys: [] })),
      theme: maybe(fc.constant({})),
      nodes: fc.oneof(fc.array(nodeTreeArb, { maxLength: 3 }), hostile),
      edges: fc.oneof(fc.array(edgeArb, { maxLength: 3 }), hostile),
      views: fc.oneof(fc.array(viewArb, { maxLength: 2 }), hostile),
    },
    { requiredKeys: [] },
  ),
);

describe("validate — 임의 입력에 던지지 않는다 (#30)", () => {
  it("어떤 문서 모양에도 던지지 않고 진단을 돌려준다", () => {
    fc.assert(
      fc.property(docArb, (raw) => {
        const r = validate(raw);
        // 계약: 던지지 않는다 + 항상 진단 배열을 준다 + `doc` 이 있으면 최소한 version 은 수다.
        // (version 이 1 이 아닌 문서도 doc 을 받는다 — Ajv 의 E103 이 커밋을 막는 쪽 책임이다.)
        expect(Array.isArray(r.diagnostics)).toBe(true);
        if (r.doc !== undefined) expect(typeof r.doc.version).toBe("number");
      }),
      { numRuns: 4000 },
    );
  });

  it("진단은 언제나 code·severity·path 를 갖는다 — 위치를 줄 수 있어야 한다", () => {
    fc.assert(
      fc.property(docArb, (raw) => {
        for (const d of validate(raw).diagnostics) {
          expect(typeof d.code).toBe("string");
          expect(["error", "warning", "info"]).toContain(d.severity);
          expect(Array.isArray(d.path)).toBe(true);
          // path 요소는 문자열 키 또는 배열 인덱스여야 한다 — sourcemap 이 그것으로 span 을 찾는다
          for (const seg of d.path) expect(["string", "number"]).toContain(typeof seg);
        }
      }),
      { numRuns: 2000 },
    );
  });

  /** 백로그 #30 이 실측으로 적어 둔 세 입력 — fuzz 가 놓치지 않게 못박아 둔다. */
  describe("#30 이 지목한 입력", () => {
    it("`to` 없는 객체 엣지 — suggest(undefined) 가 levenshtein 에서 던졌다", () => {
      expect(() => validate({ version: 1, nodes: [{ id: "a" }], edges: [{ from: "a" }] })).not.toThrow();
      const r = validate({ version: 1, nodes: [{ id: "a" }], edges: [{ from: "a" }] });
      expect(r.diagnostics.some((d) => d.severity === "error")).toBe(true);
    });

    it("비인용 EdgeString 이 맵으로 파싱된 경우", () => {
      expect(() => validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: [{ "a -> b": "default" }] })).not.toThrow();
    });

    it("스칼라 `match.nodes` — forEach is not a function", () => {
      expect(() =>
        validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", match: { nodes: "a" } }] }),
      ).not.toThrow();
      expect(() =>
        validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", match: { kinds: 1, tags: true, variants: {} } }] }),
      ).not.toThrow();
    });

    it("`nodes` 가 배열이 아니거나 항목이 null", () => {
      for (const nodes of [null, "a", 1, {}, [null], [1], ["a"], [{ id: null }], [{ id: 1 }]]) {
        expect(() => validate({ version: 1, nodes }), JSON.stringify(nodes)).not.toThrow();
      }
    });

    it("`edges`·`views` 가 배열이 아니거나 항목이 null", () => {
      for (const v of [null, "a", 1, {}, [null], [1]]) {
        expect(() => validate({ version: 1, nodes: [{ id: "a" }], edges: v }), `edges ${JSON.stringify(v)}`).not.toThrow();
        expect(() => validate({ version: 1, nodes: [{ id: "a" }], views: v }), `views ${JSON.stringify(v)}`).not.toThrow();
      }
    });
  });
});
