/**
 * checkSource 회귀 가드 — 소스 편집 파이프라인(03-ux §2.1)의 커밋 게이트.
 *
 * 리뷰가 잡은 세 가지 실패 모드를 고정한다: (1) validate 가 타이핑 중간 상태에서 던져 파이프라인이
 * 침묵 사망, (2) 비인용 EdgeString 의 #tag 가 무경고 소실된 채 커밋, (3) 기존 오류를 품은 채 열리는
 * 파일이 패널에서는 주석 한 글자도 못 고치는 문서가 되는 것.
 */
import { describe, expect, it } from "vitest";
import { checkSource } from "./document.js";

const errorsOf = (r: ReturnType<typeof checkSource>) =>
  r.issues.filter((i) => i.diagnostic.severity === "error");

describe("checkSource", () => {
  it("유효한 문서는 ok", () => {
    const r = checkSource("version: 1\nnodes:\n  - {id: a}\n");
    expect(r.ok).toBe(true);
    expect(errorsOf(r)).toEqual([]);
  });

  it("문법 오류는 E000 + 파서 pos 를 span 으로", () => {
    const r = checkSource("version: 1\nnodes:\n  - {id: a\n");
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.diagnostic.code).toBe("E000");
    expect(r.issues[0]?.span).not.toBeNull();
  });

  // validate 는 타이핑 중간 상태에 방어적이지 않다 — `to` 없는 객체 엣지에서 suggest() 가
  // undefined.length 로 던진다(실측). 여기서 안 잡으면 unhandled rejection 으로 배너·마커가 동결된다.
  it("validate 가 던지는 입력에서도 던지지 않고 커밋만 막는다", () => {
    const midTyping = "version: 1\nnodes: [{id: a}]\nedges:\n  - from: a\n";
    const r = checkSource(midTyping);
    expect(r.ok).toBe(false);
    expect(errorsOf(r).length).toBeGreaterThan(0);
    // 비인용 EdgeString 이 맵으로 파싱되는 경우도 같은 부류다
    const unquoted = "version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - a -> b : default\n";
    expect(() => checkSource(unquoted)).not.toThrow();
    expect(checkSource(unquoted).ok).toBe(false);
  });

  // R4: `- a -> b : k #tag` (비인용) 의 #tag 는 YAML 주석으로 파싱돼 조용히 사라진다.
  it("비인용 EdgeString 의 #tag 소실을 커밋 전에 잡는다", () => {
    const src = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - a -> b #critical\n';
    const r = checkSource(src);
    expect(r.ok).toBe(false);
    expect(errorsOf(r).length).toBeGreaterThan(0);
  });

  it("기준선에 이미 있던 문법 오류는 경고로 강등되어 편집을 막지 않는다", () => {
    // 중복 키 — 파스는 되고(데이터 유효) 로드 경로는 열어준다. 이 오류 때문에 주석 편집까지
    // 막히면 안 된다.
    const dup = "version: 1\nnodes:\n  - {id: a}\nmeta: {t: 1}\nmeta: {t: 2}\n";
    const edited = dup.replace("version: 1", "version: 1 # touched");
    const withBaseline = checkSource(edited, dup);
    expect(withBaseline.ok).toBe(true);
    expect(withBaseline.issues.some((i) => i.diagnostic.severity === "warning")).toBe(true);
    // 기준선 없이는(신규 문서 취급) 같은 입력이 막힌다
    expect(checkSource(edited).ok).toBe(false);
  });

  it("기존 오류가 있어도 **새** 문법 오류는 커밋을 막는다", () => {
    const dup = "version: 1\nnodes:\n  - {id: a}\nmeta: {t: 1}\nmeta: {t: 2}\n";
    const broken = dup + "x: [\n";
    const r = checkSource(broken, dup);
    expect(r.ok).toBe(false);
  });

  it("빈 문서·주석만·null 은 E000 으로 막는다(던지지 않는다)", () => {
    for (const src of ["", "# hi\n", "null\n"]) {
      const r = checkSource(src);
      expect(r.ok).toBe(false);
      expect(errorsOf(r)[0]?.diagnostic.code).toBe("E000");
    }
  });

  /**
   * #30 회귀 기준. `validate` 가 던지던 입력들은 `checkData` 의 try/catch 에 걸려 **위치 없는**
   * E000 "Could not validate" 하나로 뭉개졌다 — 커밋은 막았지만 사용자는 어느 줄이 문제인지 알 수
   * 없었다. 이제 validate 가 진단으로 보고하므로 **거터 마커가 그 줄에 찍힌다**.
   */
  describe("validate 가 던지던 입력이 위치 있는 진단을 갖는다 (#30)", () => {
    const located = (src: string) => {
      const r = checkSource(src);
      expect(r.ok).toBe(false);
      const errs = errorsOf(r);
      expect(errs.length).toBeGreaterThan(0);
      // 뭉개진 E000 이 아니라 구체적인 코드여야 하고, 전부 위치를 가져야 한다
      expect(errs.some((e) => e.diagnostic.message.startsWith("Could not validate"))).toBe(false);
      for (const e of errs) expect(e.span, `${e.diagnostic.code} ${e.diagnostic.path.join("/")}`).not.toBeNull();
      return errs.map((e) => [e.diagnostic.code, src.slice(e.span!.start, e.span!.end)] as const);
    };

    it("`to` 없는 객체 엣지", () => {
      const marks = located("version: 1\nnodes: [{id: a}]\nedges:\n  - from: a\n");
      expect(marks.every(([, text]) => text.includes("from: a"))).toBe(true);
    });

    it("비인용 EdgeString 이 맵으로 파싱된 경우", () => {
      const marks = located("version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - a -> b : default\n");
      expect(marks.every(([, text]) => text.includes("a -> b"))).toBe(true);
    });

    it("스칼라 match.nodes", () => {
      located("version: 1\nnodes: [{id: a}]\nviews:\n  - {id: v, match: {nodes: a}}\n");
    });

    it("null 노드·null 뷰 항목", () => {
      located("version: 1\nnodes:\n  - null\n  - {id: a}\nviews:\n  - null\n");
    });
  });

  /**
   * #30-3: 엣지 의미 진단의 인덱스는 **원문 배열 기준**이어야 한다. 파스 실패한 EdgeString 이
   * 앞에 있으면 정규화 배열에서는 뒤 엣지의 인덱스가 하나 밀리고, 그 밀린 인덱스로 경로를 만들면
   * 마커가 **엉뚱한 줄**(앞의 실패한 엣지)에 찍힌다.
   */
  it("파스 실패 엣지가 앞에 있어도 뒤 엣지의 마커가 제 줄에 찍힌다 (#30-3)", () => {
    const src = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - "쓰레기"\n  - a -> nope\n';
    const r = checkSource(src);
    const e201 = errorsOf(r).find((e) => e.diagnostic.code === "E201")!;
    expect(e201).toBeDefined();
    expect(e201.diagnostic.path).toEqual(["edges", 1, "to"]);
    expect(src.slice(e201.span!.start, e201.span!.end)).toBe("a -> nope");
  });

  it("스키마 위반의 path 가 span 으로 해석된다", () => {
    const src = "version: 1\nnodes:\n  - {id: a, variant: nope}\n";
    const r = checkSource(src);
    expect(r.ok).toBe(false);
    const err = errorsOf(r)[0]!;
    expect(err.span).not.toBeNull();
    expect(src.slice(err.span!.start, err.span!.end)).toContain("nope");
  });
});

/**
 * **의미 오류도 기준선 대비로 본다** (백로그 #55). 문법 오류에는 강등이 있었지만(위 describe)
 * 스키마·의미 오류에는 없어서, **E201 을 품은 채 열리는 파일은 소스 패널에서 주석 한 글자도 못
 * 고치는 문서**가 됐다 — 문법 오류에서 이미 한 번 고친 그 실패 양식 그대로다.
 *
 * `#54` 의 dispatch 재검증이 이 구멍을 눈에 보이게 만들었다: 이제 무효 문서가 만들어지는 순간
 * 진단이 뜨는데, 정작 그것을 **고칠 통로**가 막혀 있었다.
 */
describe("의미 오류의 기준선 강등 (#55)", () => {
  // `nope` 는 없는 노드 — E201. 이 문서는 열리지만 error 를 품고 있다.
  const broken = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> nope"\n';

  it("기준선에 이미 있던 의미 오류는 편집을 막지 않는다", () => {
    const edited = broken.replace("version: 1", "version: 1 # 주석을 붙인다");
    const r = checkSource(edited, broken);
    expect(r.ok).toBe(true);
    // 강등돼도 **보이기는 해야 한다** — 사라지면 사용자가 고칠 대상을 잃는다
    const e201 = r.issues.find((i) => i.diagnostic.code === "E201");
    expect(e201?.diagnostic.severity).toBe("warning");
    expect(e201?.diagnostic.message).toContain("already present");
    expect(e201?.span).not.toBeNull();
  });

  it("**새로** 생긴 의미 오류는 막는다", () => {
    const worse = broken.replace('  - "a -> nope"', '  - "a -> nope"\n  - "a -> alsonope"');
    const r = checkSource(worse, broken);
    expect(r.ok).toBe(false);
    expect(r.issues.filter((i) => i.diagnostic.severity === "error").length).toBe(1);
  });

  it("기준선이 깨끗하면 예전과 같다 — 오류 하나로 막힌다", () => {
    expect(checkSource(broken, "version: 1\nnodes: [{id: a}]\n").ok).toBe(false);
    expect(checkSource(broken).ok).toBe(false); // 기준선 없음 = 신규 문서
  });

  it("오류를 고치면 통과한다 — 예산이 남아도 새 오류가 없으면 ok", () => {
    const fixed = broken.replace("nope", "a");
    const r = checkSource(fixed, broken);
    // `a -> a` 는 자기 루프(E206) — 하나를 고치고 다른 하나를 만든 셈이라 막힌다
    expect(r.issues.some((i) => i.diagnostic.code === "E206")).toBe(true);
    // 진짜로 고친 경우
    const good = 'version: 1\nnodes: [{id: a}, {id: nope}]\nedges:\n  - "a -> nope"\n';
    expect(checkSource(good, broken).ok).toBe(true);
    expect(checkSource(good, broken).issues.filter((i) => i.diagnostic.severity === "error")).toEqual([]);
  });

  it("같은 코드가 여러 개면 개수만큼만 강등한다", () => {
    const two = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> x"\n  - "a -> y"\n';
    const three = two.replace('  - "a -> y"', '  - "a -> y"\n  - "a -> z"');
    expect(checkSource(two, two).ok).toBe(true);
    expect(checkSource(three, two).ok).toBe(false);
  });
});
