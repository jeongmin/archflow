/**
 * 앵커 그래프 추출 — ADR 0006 / 백로그 #56.
 *
 * 토큰 스팬은 **역스캔**으로 얻는다(`srcToken.props` 가 노드 레벨에서 undefined 라서). 그래서
 * 변칙 표기가 이 파일의 본체다 — 스캐너가 헷갈리면 **불투명(null)** 으로 후퇴해야 하고, 틀린
 * 오프셋을 주면 안 된다.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { anchorTokenSpan, danglingAliases, extractAnchorGraph } from "./anchors.js";

const graphOf = (src: string) => extractAnchorGraph(YAML.parseDocument(src, { keepSourceTokens: true }), src);
/** 이름으로 항목 찾기 — 중복 이름 문서에서는 문서 순서상 **첫** 것. */
const byName = (src: string, name: string) => graphOf(src).entries.find((e) => e.name === name)!;
const allNamed = (src: string, name: string) => graphOf(src).entries.filter((e) => e.name === name);
/** 앵커 이름 → 소스에서 잘라 낸 토큰 문자열(스팬이 맞는지 눈으로 확인 가능한 형태). */
const tokens = (src: string): Record<string, string | null> => {
  const out: Record<string, string | null> = {};
  for (const e of graphOf(src).entries) {
    out[e.name] = e.token === null ? null : src.slice(e.token[0], e.token[1]);
  }
  return out;
};

describe("앵커 토큰 스팬 — 표기 변칙", () => {
  const cases: [string, string][] = [
    ["스칼라", "a: &x hello\n"],
    ["flow 맵", "a: &x {v: 1}\n"],
    ["block 맵", "a: &x\n  v: 1\n"],
    ["flow 시퀀스 항목", "list: [&x one, two]\n"],
    ["block 시퀀스 항목", "list:\n  - &x {id: a}\n  - {id: b}\n"],
    ["앵커 뒤 태그", "a: &x !!str hello\n"],
    ["태그 뒤 앵커", "a: !!str &x hello\n"],
    ["앵커 뒤 줄바꿈", "a: &x\n  hello\n"],
    ["앵커 뒤 줄끝 주석", "a: &x # 설명\n  v: 1\n"],
    ["이름에 하이픈·밑줄·숫자", "a: &my-anchor_1 hello\n"],
    ["중첩", "a:\n  b: &x {v: 1}\n"],
  ];
  for (const [name, src] of cases) {
    it(name, () => {
      const t = tokens(src);
      const only = Object.values(t)[0] as string;
      expect(only, `${name}: ${JSON.stringify(src)}`).toBe(`&${Object.keys(t)[0]}`);
    });
  }

  it("주석 속 가짜 앵커에 속지 않는다", () => {
    // 1행의 `&x` 는 주석 안이라 앵커가 아니다 — 2행의 진짜를 찾아야 한다.
    const src = "a: # &x 가짜\n  &x real\n";
    const e = byName(src, "x");
    expect(src.slice(e.token![0], e.token![1])).toBe("&x");
    expect(e.token![0]).toBeGreaterThan(src.indexOf("\n")); // 2행이다
  });

  /**
   * **주석의 마지막 토큰이 같은 이름의 `&x`** 인 경우. 주석을 "만나면 건너뛴다" 식으로 처리하면
   * 스캐너가 주석 안의 것을 먼저 집는다 — 그 오프셋으로 삽입하면 새 항목이 주석에 먹혀 **조용히
   * 사라지고**(결과가 유효 YAML 이라 손상 가드도 침묵) 제거하면 다음 dash 까지 흡수된다(실측).
   * 그래서 스캔 **전에** 주석을 마스킹한다.
   */
  it("주석의 마지막 토큰이 같은 앵커여도 진짜를 집는다", () => {
    for (const src of [
      "list:\n  - &x # ref &x\n    {id: a}\n",
      "a: &x # &x\n  v: 1\n",
      "a: &x # one\n  # two &x\n  v: 1\n",
    ]) {
      const e = byName(src, "x");
      expect(e.token, src).not.toBeNull();
      // 진짜는 **첫** `&x` 다 — 주석 안의 것이 아니라
      expect(e.token![0], src).toBe(src.indexOf("&x"));
    }
  });

  it("`#` 이 든 앵커 이름을 주석으로 오인하지 않는다 — 이름 종료 문자는 공백과 `,[]{}` 뿐", () => {
    const src = "a: &a#b # 진짜 주석\n  v: 1\n";
    const e = byName(src, "a#b");
    expect(src.slice(e.token![0], e.token![1])).toBe("&a#b");
  });

  it("앞 항목 문자열에 든 앵커 이름에 속지 않는다", () => {
    const src = 'list: ["&x 아님", &x two]\n';
    const e = byName(src, "x");
    expect(e.token![0]).toBe(src.lastIndexOf("&x"));
  });

  it("키에 붙은 앵커도 찾는다", () => {
    expect(tokens("&k key: value\n")).toEqual({ k: "&k" });
  });

  it("접두가 겹치는 이름을 혼동하지 않는다", () => {
    const src = "a: &xy one\nb: *xy\n";
    const e = byName(src, "xy");
    expect(src.slice(e.token![0], e.token![1])).toBe("&xy");
  });
});

describe("별칭 수집", () => {
  it("별칭 사이트를 문서 순서로 모은다", () => {
    const src = "def: &x {v: 1}\na: *x\nb: [*x, *x]\n";
    const e = byName(src, "x");
    expect(e.aliases).toHaveLength(3);
    expect(e.aliases.map((s) => s.path)).toEqual([["a"], ["b", 0], ["b", 1]]);
  });

  it("정의 path 는 진단 좌표계다", () => {
    const src = "nodes:\n  - {id: a, style: &s {fill: red}}\n";
    const e = byName(src, "s");
    expect(e.definition.path).toEqual(["nodes", 0, "style"]);
  });

  it("별칭 0개인 앵커도 항목으로 남는다 — 그것이 '지워도 되는가' 의 답이다", () => {
    const e = byName("a: &x 1\n", "x");
    expect(e.aliases).toEqual([]);
  });

  it("미해소 별칭은 그래프에 없다 — 파서·손상 가드 소관", () => {
    // 정의 없는 `*ghost` 는 파싱 자체가 실패한다. 그래프는 그것을 흉내내지 않는다.
    const g = graphOf("a: 1\n");
    expect(g.entries).toEqual([]);
  });

  it("앵커가 없으면 빈 그래프를 공유한다", () => {
    expect(graphOf("a: 1\n").entries).toEqual([]);
  });

  it("같은 이름 재정의 — 별칭은 **자기 앞의 가장 가까운** 정의에 묶인다", () => {
    // YAML 은 재정의에 오류도 경고도 내지 않는다(실측). 이름을 키로 한 맵이었으면 정의 하나가
    // 조용히 사라지고, 첫 정의를 지울 때 그 사이 별칭이 끊기는데도 통과시킨다.
    const src = "a: &x 1\nc: *x\nb: &x 2\nd: *x\n";
    const both = allNamed(src, "x");
    expect(both).toHaveLength(2);
    expect(both[0]!.definition.path).toEqual(["a"]);
    expect(both[0]!.aliases.map((s) => s.path)).toEqual([["c"]]);
    expect(both[1]!.definition.path).toEqual(["b"]);
    expect(both[1]!.aliases.map((s) => s.path)).toEqual([["d"]]);
  });
});

describe("danglingAliases — 여섯 가드의 유일한 판정식", () => {
  const src = "def: &x {v: 1}\nuse: *x\n";
  const g = graphOf(src);
  const defRange = byName(src, "x").definition.range;

  it("정의를 지우는데 별칭이 밖에 남으면 잡는다", () => {
    const hits = danglingAliases(g, defRange[0], defRange[1]);
    expect(hits.map((h) => h.name)).toEqual(["x"]);
    expect(hits[0]!.site.path).toEqual(["use"]);
  });

  it("정의와 별칭이 **함께** 사라지면 안전하다", () => {
    expect(danglingAliases(g, 0, src.length)).toEqual([]);
  });

  it("정의를 안 건드리면 아무것도 없다", () => {
    expect(danglingAliases(g, src.indexOf("use"), src.length)).toEqual([]);
  });

  it("**앵커 토큰만** 스팬에 들어가도 잡는다 — 값이 남아도 별칭은 해소되지 않는다", () => {
    const e = byName(src, "x");
    const hits = danglingAliases(g, e.token![0], e.token![1]);
    expect(hits.map((h) => h.name)).toEqual(["x"]);
  });

  it("별칭이 0개면 정의를 지워도 비어 있다 — 그래서 지울 수 있다", () => {
    const s2 = "def: &x {v: 1}\nother: 1\n";
    const g2 = graphOf(s2);
    const r = byName(s2, "x").definition.range;
    expect(danglingAliases(g2, r[0], r[1])).toEqual([]);
  });
});

describe("불투명 후퇴 — 모르면 null 을 준다", () => {
  it("토큰을 못 찾으면 null 이고, 그때도 항목 자체는 남는다", () => {
    // 인위적으로 range 를 어긋나게 만들어 스캐너를 실패시킨다.
    const fake = { anchor: "zz", range: [0, 1, 1] } as unknown as YAML.Node;
    expect(anchorTokenSpan("no anchor here", fake)).toBeNull();
  });

  it("이름이 안 맞으면 null — 틀린 오프셋보다 불투명이 낫다", () => {
    const src = "a: &other 1\n";
    const fake = { anchor: "x", range: [10, 11, 11] } as unknown as YAML.Node;
    expect(anchorTokenSpan(src, fake)).toBeNull();
  });
});
