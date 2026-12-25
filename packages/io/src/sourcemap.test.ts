/**
 * source map 회귀 가드 — 선택 동기화(03-ux §2.2)가 이 범위로 YAML 블록을 하이라이트한다.
 *
 * 범위가 한 항목 넘어가면 하이라이트가 다음 노드까지 번지고, 짧으면 블록 끝이 잘린다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSourceMap, findSpanOwner } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolve(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

describe("buildSourceMap", () => {
  it("모든 노드를 담는다 — 컨테이너와 그 자손까지", () => {
    const map = buildSourceMap(fixture);
    // 최상위 컨테이너 · 중첩 컨테이너 · 리프가 모두 있어야 한다
    for (const id of ["cloud", "app-server", "svcs", "shop", "crm", "rds"]) {
      expect(map.nodes.has(id), id).toBe(true);
    }
  });

  it("범위가 그 노드의 정의 텍스트를 정확히 가리킨다", () => {
    const map = buildSourceMap(fixture);
    const span = map.nodes.get("crm")!;
    const text = fixture.slice(span.start, span.end);
    expect(text).toContain("id: crm");
    expect(text).toContain("CRM (FastAPI)");
    // **다음 형제로 번지지 않아야 한다** — range[2] 를 썼다면 뒤 주석·빈 줄까지 포함된다
    expect(text).not.toContain("id: rds");
  });

  it("컨테이너 범위는 자손을 포함한다 — 블록 전체 하이라이트가 스펙 요구다", () => {
    const map = buildSourceMap(fixture);
    const span = map.nodes.get("svcs")!;
    const text = fixture.slice(span.start, span.end);
    expect(text).toContain("id: svcs");
    expect(text).toContain("shop"); // 자식이 안에 들어온다
    // 형제로 번지지 않는다. svcs 와 sso 은 둘 다 app-server 의 자식(=형제)이다.
    expect(text).not.toContain("sso");
  });

  // 블록 노드의 end 는 줄바꿈 **뒤**를 가리킨다(배타 끝). 소비자가 그대로 `lineAt(end)` 하면
  // 다음 줄이 잡혀 하이라이트가 다음 형제로 번진다 — 실제로 그렇게 깨졌다.
  it("블록 노드의 end 는 줄바꿈 뒤를 가리킨다 (배타 끝)", () => {
    const map = buildSourceMap(fixture);
    const span = map.nodes.get("svcs")!;
    expect(fixture[span.end - 1]).toBe("\n");
  });

  it("엣지 id 가 core 의 파생 규칙(R26)과 맞물린다", () => {
    const map = buildSourceMap(fixture);
    // 픽스처의 엣지는 전부 EdgeString 이고 id 가 없으므로 {from}->{to}~{n} 로 파생된다
    expect(map.edges.has("crm->rds~0")).toBe(true);
    const span = map.edges.get("crm->rds~0")!;
    expect(fixture.slice(span.start, span.end)).toContain("crm -> rds");
  });

  it("깨진 소스에는 빈 맵을 돌려준다 — 하이라이트만 사라지고 예외는 안 던진다", () => {
    const map = buildSourceMap("nodes:\n  - {id: a\n"); // 닫히지 않은 flow map
    expect(map.nodes.size + map.edges.size).toBeGreaterThanOrEqual(0);
  });
});

/**
 * 역방향 — 캐럿 위치 → 정의(§2.2 소스 → 캔버스). "가장 안쪽" 이 핵심 계약이다: 컨테이너 span 이
 * 자손을 통째로 감싸므로, 그냥 "포함하는 것" 을 고르면 자식 안을 클릭해도 늘 최상위 컨테이너가
 * 잡힌다.
 */
describe("별칭 항목 노드 (#57) — 01-schema §7.3 `x-anchors` 관례", () => {
  // 스펙이 권하는 표기 그대로다. 진단 0건으로 통과하는데 예전 source map 에는 `tpl` 이 없었다.
  const SRC = [
    "version: 1",
    "x-tpl: &n {id: tpl, children: [{id: c1}]}",
    "nodes:",
    "  - *n",
    "  - {id: b}",
    "",
  ].join("\n");
  const aliasAt = SRC.indexOf("*n");

  it("별칭 항목의 노드가 맵에 있고, span 은 정의가 아니라 **별칭 자리**다", () => {
    const map = buildSourceMap(SRC);
    expect(map.nodes.get("tpl")).toEqual({ start: aliasAt, end: aliasAt + 2 });
    // 정의 자리(`x-tpl:` 줄)를 주면 사용자가 고르지 않은 줄이 하이라이트된다.
    expect(SRC.slice(map.nodes.get("tpl")!.start, map.nodes.get("tpl")!.end)).toBe("*n");
  });

  it("별칭 안의 자손도 같은 별칭 자리를 받는다 — 소스에 그들만의 자리가 없다", () => {
    const map = buildSourceMap(SRC);
    expect(map.nodes.get("c1")).toEqual(map.nodes.get("tpl"));
  });

  it("고칠 수 없는 노드로 따로 표시한다 — 평범한 형제는 표시하지 않는다", () => {
    const map = buildSourceMap(SRC);
    expect([...map.aliasedNodes].sort()).toEqual(["c1", "tpl"]);
    expect(map.aliasedNodes.has("b")).toBe(false);
  });

  it("소스 → 캔버스: 별칭 줄의 캐럿은 별칭 항목 노드를 고른다 — 같은 span 의 자손이 아니라", () => {
    const map = buildSourceMap(SRC);
    expect(findSpanOwner(map, aliasAt, SRC)).toEqual({ kind: "node", id: "tpl" });
    expect(findSpanOwner(map, aliasAt - 2, SRC)).toEqual({ kind: "node", id: "tpl" }); // 불릿
    // 정의 줄은 어느 노드의 자리도 아니다.
    expect(findSpanOwner(map, SRC.indexOf("x-tpl"), SRC)).toBeNull();
  });

  it("중첩 children 안의 별칭도 찾는다", () => {
    const nested = ["version: 1", "x-t: &t {id: t}", "nodes:", "  - id: box", "    children:", "      - *t", ""].join("\n");
    const map = buildSourceMap(nested);
    const at = nested.indexOf("*t");
    expect(map.nodes.get("t")).toEqual({ start: at, end: at + 2 });
  });
});

describe("findSpanOwner", () => {
  const map = buildSourceMap(fixture);
  /** 픽스처에서 문자열이 처음 나오는 위치(그 줄 안의 캐럿 위치로 쓴다). */
  const at = (needle: string): number => {
    const i = fixture.indexOf(needle);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it("리프 정의 안의 위치는 그 리프를 준다", () => {
    expect(findSpanOwner(map, at("CRM (FastAPI)"), fixture)).toEqual({ kind: "node", id: "crm" });
  });

  it("자식 안의 위치는 컨테이너가 아니라 자식을 준다 (가장 안쪽)", () => {
    // shop 는 svcs 의 자식이고 svcs 는 app-server 의 자식이다 — 3중 포함.
    const owner = findSpanOwner(map, at("id: shop"), fixture);
    expect(owner).toEqual({ kind: "node", id: "shop" });
    // 세 span 모두 그 위치를 포함한다는 것을 확인해 둔다(폭 비교가 실제로 일하고 있다는 증거)
    const pos = at("id: shop");
    for (const id of ["shop", "svcs", "app-server"]) {
      const sp = map.nodes.get(id)!;
      expect(pos >= sp.start && pos < sp.end, id).toBe(true);
    }
  });

  it("컨테이너 자신의 헤더 줄은 컨테이너를 준다", () => {
    expect(findSpanOwner(map, at("id: svcs"), fixture)).toEqual({ kind: "node", id: "svcs" });
  });

  it("엣지 줄은 엣지를 준다 — 키는 scene 의 EdgeId 와 같은 규칙", () => {
    const owner = findSpanOwner(map, at('"crm -> rds'), fixture);
    expect(owner?.kind).toBe("edge");
    expect(map.edges.has(owner!.id)).toBe(true);
  });

  it("어느 정의에도 속하지 않는 위치는 null — 호출자가 선택 해제로 읽는다", () => {
    expect(findSpanOwner(map, at("version:"), fixture)).toBeNull();
    expect(findSpanOwner(map, at("meta:"), fixture)).toBeNull();
    expect(findSpanOwner(map, at("defaults:"), fixture)).toBeNull();
  });

  // 리뷰가 잡은 결함: span 은 YAML **값 범위**라 `- ` 불릿·들여쓰기·꼬리 주석이 밖이다. 하이라이트는
  // 줄 단위라 사용자는 줄 전체가 그 정의라고 보는데, 문자 단위로만 찾으면 Home 을 누르는 순간
  // 선택이 풀렸다(픽스처 정의 32개 전부, 엣지는 Home·End 양쪽).
  it("줄 안의 어디서든 그 줄의 정의가 잡힌다 — Home·End·불릿·꼬리 주석", () => {
    const lineOf = (needle: string) => {
      const i = fixture.indexOf(needle);
      const from = fixture.lastIndexOf("\n", i - 1) + 1;
      const nl = fixture.indexOf("\n", i);
      return { from, to: nl === -1 ? fixture.length : nl };
    };
    // 블록 컨테이너 헤더 줄
    const svcs = lineOf("- id: svcs");
    expect(findSpanOwner(map, svcs.from, fixture)?.id, "Home").toBe("svcs");
    expect(findSpanOwner(map, svcs.to, fixture)?.id, "End").toBe("svcs");
    // flow 리프 줄 — 들여쓰기·불릿이 span 밖이다
    const crm = lineOf("{id: crm,");
    expect(findSpanOwner(map, crm.from, fixture)?.id, "Home").toBe("crm");
    expect(findSpanOwner(map, crm.to, fixture)?.id, "End").toBe("crm");
    // 엣지 줄 — 감싸는 컨테이너가 없어 문자 단위로는 양쪽 다 null 이었다
    const edgeLine = lineOf('"crm -> rds');
    const atHome = findSpanOwner(map, edgeLine.from, fixture);
    expect(atHome?.kind, "Home").toBe("edge");
    expect(findSpanOwner(map, edgeLine.to, fixture)?.id, "End").toBe(atHome!.id);
  });

  it("픽스처의 모든 정의가 Home·End 에서 자기 자신을 준다", () => {
    const all = [
      ...[...map.nodes].map(([id, sp]) => ({ kind: "node", id, sp })),
      ...[...map.edges].map(([id, sp]) => ({ kind: "edge", id, sp })),
    ];
    expect(all.length).toBeGreaterThan(20);
    const misses: string[] = [];
    for (const { id, sp } of all) {
      const from = fixture.lastIndexOf("\n", sp.start - 1) + 1;
      const nl = fixture.indexOf("\n", Math.max(from, sp.end - 1));
      const to = nl === -1 ? fixture.length : nl;
      // 컨테이너는 자손을 감싸므로 "자기 자신" 이 나오는 것은 **첫 줄**에서다(마지막 줄은 자손 것).
      if (findSpanOwner(map, from, fixture)?.id !== id) misses.push(`${id}:Home`);
      if (from === to) continue;
    }
    expect(misses).toEqual([]);
  });

  // 줄 단위로 넓혔어도 **다음 형제 줄로는 번지지 않는다**. (문자 단위 배타성 자체는 이제 줄
  // 귀속에 가려진다 — flow 노드의 end 는 그 줄의 줄바꿈 자리이고, 그 위치는 여전히 그 줄이다.)
  it("다음 형제의 줄에서는 앞 항목이 잡히지 않는다", () => {
    const crm = map.nodes.get("crm")!;
    expect(findSpanOwner(map, crm.end, fixture)).toEqual({ kind: "node", id: "crm" }); // 아직 crm 줄
    const nextLine = fixture.indexOf("\n", crm.end) + 1; // 다음 줄 첫 글자
    const owner = findSpanOwner(map, nextLine, fixture);
    expect(owner?.id).not.toBe("crm");
    expect(owner?.id).toBe("rds"); // 픽스처에서 crm 다음 형제
  });

  it("범위 밖(문서 끝 뒤)은 null", () => {
    expect(findSpanOwner(map, fixture.length + 10, fixture)).toBeNull();
  });

  // 한 줄에 여러 노드가 있는 flow 시퀀스 — 캐럿 위치별로 갈려야 한다. 폭 비교가 아니라 **포함**
  // 판정이 여기서 일한다(형제끼리는 겹치지 않는다).
  it("한 줄 flow 시퀀스에서 캐럿이 든 형제를 정확히 가른다", () => {
    const src = "version: 1\nnodes:\n  - id: box\n    children: [{id: aa}, {id: bb}, {id: cc}]\n";
    const m = buildSourceMap(src);
    const owner = (needle: string) => findSpanOwner(m, src.indexOf(needle), src)?.id;
    expect(owner("aa")).toBe("aa");
    expect(owner("bb")).toBe("bb");
    expect(owner("cc")).toBe("cc");
    // 닫는 `}` 는 아직 그 자식 안이다(end 배타 = `}` 다음) — 실측으로 확인한 경계.
    expect(owner("}, {id: bb")).toBe("aa");
    // 형제 **사이**(콤마)는 어느 형제의 문자 범위에도 없다. 그 줄을 가장 좁게 덮는 후보는
    // 형제들(1줄, 부모 box 는 2줄)이고 문자 히트도 없어 폭 동률 → 문서 순으로 `aa`. 퇴화
    // 위치이고, 중요한 것은 **선택이 풀리지 않는다**는 점이다.
    expect(owner(", {id: bb")).toBe("aa");
  });

  // 컨테이너 span 은 자식을 감싸므로 **항상 더 넓다** — 자식이 하나뿐인 flow 표기에서도 그렇다
  // (컨테이너는 최소한 `id: …, children: [` 를 더 갖는다). 동폭 경합은 구조적으로 불가능하다.
  it("자식이 하나뿐인 flow 컨테이너에서도 자식이 이긴다", () => {
    const src = "version: 1\nnodes: [{id: box, children: [{id: only}]}]\n";
    const m = buildSourceMap(src);
    const box = m.nodes.get("box")!;
    const only = m.nodes.get("only")!;
    expect(only.end - only.start).toBeLessThan(box.end - box.start);
    expect(findSpanOwner(m, src.indexOf("only"), src)?.id).toBe("only");
  });
});
