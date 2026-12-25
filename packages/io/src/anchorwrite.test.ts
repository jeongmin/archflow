/**
 * 앵커된 값에 **쓰는** 편집 — ADR 0006 Phase 2 / 백로그 #9.
 *
 * Phase 1 은 앵커를 **지우는·가로채는** 편집만 다뤘다(그래프 + 통일 가드). 여기서 남은 절반을
 * 닫는다: 앵커된 값을 **고칠 때** core(메모리)와 io(텍스트)가 갈리던 것.
 *
 * ## 두 정책
 *
 * | 배치가 무엇을 담고 있나 | io 가 하는 일 | 결과 |
 * |---|---|---|
 * | 정의 사이트만 | **전개-후-편집** — 별칭 자리마다 옛 값 바이트를 복사하고 정의만 새 값 | 공유가 끊긴다. core 와 일치 |
 * | 정의 + **모든** 별칭 사이트를 같은 값으로 | 정의만 쓰고 별칭 op 는 **건너뛴다** | 공유가 유지된다. core 와 일치 |
 *
 * 두 번째가 이 파일의 핵심 단정이다. ADR 은 [전부]를 "N개 op 팬아웃" 으로 설계했는데 **그대로
 * 구현하면 앵커가 죽는다** — 별칭 사이트의 값 range 가 곧 `*v` 자체라 치환이 그것을 덮어쓴다.
 * 문서 해시는 맞지만 `&v` 가 별칭 0개 고아로 남아 다음 편집부터 공유가 안 된다.
 *
 * ## 전개는 재직렬화가 아니라 **바이트 복사**다
 *
 * 정의 값의 소스 바이트를 그대로 별칭 자리에 넣는다. 표기(`[10, 20]` vs `{x: 10, y: 20}`)가
 * 공짜로 보존되고 `styledValue` 를 거치지 않는다. 대신 **여러 줄 값은 복사할 수 없다** — 인라인
 * 자리에 넣으면 들여쓰기가 깨진다. 그런 앵커의 정의 사이트 편집은 거부한다.
 *
 * ## 앵커 토큰은 남긴다
 *
 * 전개 후 `&v` 는 별칭 0개인 고아가 되지만 **완전히 유효하다**(진단 0건). 지우려면 값이 같은
 * 줄이냐 다음 줄이냐로 갈리는 스팬 헬퍼가 필요하고(무조건 지우면 `BLOCK_AS_IMPLICIT_KEY`),
 * 사람이 손으로 쓴 이름을 버리게 된다. P6(최소 침습)대로 **안 건드린다**.
 */
import { describe, expect, it } from "vitest";
import { applyOps, hashValue, validate, type ArchDoc, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const docOf = (src: string): ArchDoc => {
  const d = validate(parseDocument(src).data).doc;
  if (!d) throw new Error(`기준 문서가 유효하지 않다: ${src}`);
  return d;
};

/** io 결과와 core 결과가 **같은 문서**인가. 두 장부의 유일한 계약이다. */
const converges = (src: string, ops: DocPatchOp[]): boolean => {
  const io = validate(parseDocument(applyOpsToSource(src, ops)).data).doc;
  const core = validate(applyOps(docOf(src), ops).doc).doc;
  return io !== null && hashValue(io) === hashValue(core);
};

const set = (id: string, field: string, value: unknown): DocPatchOp =>
  ({ op: "node.set", id, field, value }) as DocPatchOp;

describe("정의 사이트만 편집 — 전개-후-편집", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";

  it("별칭 자리에 옛 값을 박고 정의만 새 값이 된다", () => {
    expect(applyOpsToSource(SRC, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: L}]\n",
    );
  });

  it("core 와 수렴한다 (이것이 #9 의 본체)", () => {
    expect(converges(SRC, [set("a", "label", "NEW")])).toBe(true);
  });

  it("별칭이 여럿이면 전부 전개된다", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}, {id: c, label: *v}]\n";
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: L}, {id: c, label: L}]\n",
    );
    expect(converges(src, [set("a", "label", "NEW")])).toBe(true);
  });

  it("전개는 **바이트 복사**라 표기가 보존된다 — 시퀀스 단축 좌표(#50)", () => {
    const src = "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: *p}]\n";
    expect(applyOpsToSource(src, [set("a", "position", { x: 30, y: 40 })])).toBe(
      "version: 1\nnodes: [{id: a, position: &p [30, 40]}, {id: b, position: [10, 20]}]\n",
    );
  });

  it("앵커 토큰은 남는다 — 별칭 0개 고아는 유효한 YAML 이다", () => {
    const out = applyOpsToSource(SRC, [set("a", "label", "NEW")]);
    expect(out).toContain("&v NEW");
    expect(validate(parseDocument(out).data).diagnostics).toEqual([]);
  });

  it("정의가 노드 밖(kinds)에 있어도 노드 쪽 별칭만 다룬다", () => {
    const src = "version: 1\nkinds: {sync: {label: &v L}}\nnodes: [{id: a, label: *v}]\n";
    // 별칭 사이트 편집 — 정의는 건드리지 않으므로 전개가 아니라 평범한 치환이다.
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nkinds: {sync: {label: &v L}}\nnodes: [{id: a, label: NEW}]\n",
    );
    expect(converges(src, [set("a", "label", "NEW")])).toBe(true);
  });

  it("별칭이 op 로 **도달 불가**한 곳(kinds·meta·views)에 있어도 수렴한다", () => {
    // 바이트 전개는 core 의 op 어휘와 무관하다 — kinds 는 옛 값을 그대로 유지하면 되고
    // core 도 그것을 안 건드리므로 두 장부가 같아진다. 오늘은 조용히 갈렸다.
    for (const src of [
      "version: 1\nnodes: [{id: a, label: &v L}]\nkinds: {sync: {label: *v}}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nmeta: {note: *v}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nx-ref: *v\n",
    ]) {
      expect(converges(src, [set("a", "label", "NEW")]), src).toBe(true);
    }
  });

  it("같은 노드 안에 정의와 별칭이 함께 있어도 수렴한다", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}]\n";
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW, sublabel: L}]\n",
    );
    expect(converges(src, [set("a", "label", "NEW")])).toBe(true);
  });

  it("맵 값도 전개된다", () => {
    const src = "version: 1\nnodes: [{id: a, style: &s {fill: red}}, {id: b, style: *s}]\n";
    expect(applyOpsToSource(src, [set("a", "style", { fill: "blue" })])).toBe(
      "version: 1\nnodes: [{id: a, style: &s {fill: blue}}, {id: b, style: {fill: red}}]\n",
    );
    expect(converges(src, [set("a", "style", { fill: "blue" })])).toBe(true);
  });
});

describe("정의 + 모든 별칭을 같은 값으로 — 공유를 유지한 채 전부 바꾼다", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";
  const FANOUT = [set("a", "label", "NEW"), set("b", "label", "NEW")];

  it("별칭 op 를 건너뛰어 `*v` 가 살아남는다 — **핵심 단정**", () => {
    expect(applyOpsToSource(SRC, FANOUT)).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: *v}]\n",
    );
  });

  it("core 와 수렴한다", () => {
    expect(converges(SRC, FANOUT)).toBe(true);
  });

  it("op 순서가 뒤집혀도 같다", () => {
    expect(applyOpsToSource(SRC, [FANOUT[1]!, FANOUT[0]!])).toBe(applyOpsToSource(SRC, FANOUT));
  });

  it("undo 가 **바이트로** 왕복한다", () => {
    const { inverse } = applyOps(docOf(SRC), FANOUT);
    expect(applyOpsToSource(applyOpsToSource(SRC, FANOUT), inverse)).toBe(SRC);
  });

  it("별칭 셋이면 셋 다 실려야 유지된다 — 하나만 빠지면 전개로 후퇴하되 수렴한다", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}, {id: c, label: *v}]\n";
    const partial = [set("a", "label", "NEW"), set("b", "label", "NEW")];
    expect(applyOpsToSource(src, partial)).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: NEW}, {id: c, label: L}]\n",
    );
    expect(converges(src, partial)).toBe(true);
    // 부분 팬아웃은 오늘 **진단 0건으로 조용히 갈렸다** — 그 침묵이 이 단정의 존재 이유다.
    expect(converges(src, [...partial, set("c", "label", "NEW")])).toBe(true);
    expect(applyOpsToSource(src, [...partial, set("c", "label", "NEW")])).toContain("*v");
  });

  it("정의와 별칭이 **같은 노드 안**이어도 팬아웃이 성립한다", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}]\n";
    const ops = [set("a", "label", "NEW"), set("a", "sublabel", "NEW")];
    expect(applyOpsToSource(src, ops)).toBe("version: 1\nnodes: [{id: a, label: &v NEW, sublabel: *v}]\n");
    expect(converges(src, ops)).toBe(true);
  });

  it("값이 서로 다르면 팬아웃이 아니다 — 전개로 간다", () => {
    const out = applyOpsToSource(SRC, [set("a", "label", "NEW"), set("b", "label", "OTHER")]);
    expect(out).toBe("version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: OTHER}]\n");
    expect(converges(SRC, [set("a", "label", "NEW"), set("b", "label", "OTHER")])).toBe(true);
  });

  it("**같은 자리를 배치 안에서 여러 번 쓰면 마지막 값이 이긴다** — property 가 잡은 회귀", () => {
    // fast-check 가 20000+ 회 만에 찾은 반례: 정의(a)를 두 번, 별칭(b)을 두 번 쓰되 각각의
    // *최종* 값이 다르면(a→SHARED0, b→L140) 팬아웃이 아니다. 옛 판정은 "이 op 가 쓰려는 값이
    // 배치 어딘가에도 있는가" 를 봐서 a 의 **중간값**(L140)이 b 의 **최종값**(L140)과 우연히
    // 일치하는 것을 팬아웃으로 오인해 b 를 skip 했다 — a 의 최종값은 SHARED0 인데 b 는 앵커를
    // 통해 그 값을 따라가 core(a=SHARED0, b=L140)와 갈렸다.
    const src = "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &v L}\n      - {id: b, label: *v}\n";
    const ops = [
      set("a", "label", "L140"),
      set("box", "label", "SHARED0"),
      set("a", "label", "SHARED0"),
      set("b", "label", "SHARED0"),
      set("b", "label", "L140"),
    ];
    expect(converges(src, ops)).toBe(true);
  });

  it("정의를 여러 번 써도 **최종값**을 기준으로 판정한다 (역방향 회귀)", () => {
    // 위와 대칭 — 정의 쪽 최종값과 별칭 쪽 최종값이 실제로 **같으면** 팬아웃이어야 한다(앵커 보존).
    // 중간값만 보고 성급히 "다르다" 고 판단해 불필요하게 전개하면 안 된다.
    const ops = [set("a", "label", "TEMP"), set("a", "label", "NEW"), set("b", "label", "NEW")];
    expect(applyOpsToSource(SRC, ops)).toBe("version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: *v}]\n");
    expect(converges(SRC, ops)).toBe(true);
  });
});

describe("별칭 사이트 단독 편집 — 오늘의 동작 그대로", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";

  it("그 자리만 리터럴이 되고 정의는 그대로다", () => {
    expect(applyOpsToSource(SRC, [set("b", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: NEW}]\n",
    );
    expect(converges(SRC, [set("b", "label", "NEW")])).toBe(true);
  });

  it("별칭 자리에 쓸 때도 **정의의 표기**를 따른다 (#50 회귀 가드)", () => {
    const src = "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: *p}]\n";
    expect(applyOpsToSource(src, [set("b", "position", { x: 30, y: 40 })])).toBe(
      "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: [30, 40]}]\n",
    );
  });
});

describe("전개할 수 없으면 거부한다", () => {
  it("정의 값이 여러 줄이면 인라인 자리에 복사할 수 없다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    style: &s",
      "      fill: red",
      "  - {id: b, style: *s}",
      "",
    ].join("\n");
    expect(() => applyOpsToSource(src, [set("a", "style", { fill: "blue" })])).toThrow(/&s/);
  });

  it("별칭이 없으면 여러 줄 정의도 평범하게 고칠 수 있다", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    style: &s", "      fill: red", ""].join("\n");
    expect(() => applyOpsToSource(src, [set("a", "style", { fill: "blue" })])).not.toThrow();
    // **삭제도** 막히면 안 된다 — 전개할 별칭이 없으므로 여러 줄이라는 사실이 무관하다.
    // (`aliases.length === 0` 조기 반환이 없으면 삭제만 이 경로에서 거부된다 — 치환은
    // 팬아웃 판정이 공집합 `every` 로 참이 되어 우연히 통과하므로 삭제가 유일한 신호다.)
    expect(applyOpsToSource(src, [set("a", "style", undefined)])).toBe(
      ["version: 1", "nodes:", "  - id: a", ""].join("\n"),
    );
  });
});

describe("필드 삭제", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";

  it("정의 사이트 삭제는 전개가 먼저다 — 별칭이 미해소로 남지 않는다", () => {
    expect(applyOpsToSource(SRC, [set("a", "label", undefined)])).toBe(
      "version: 1\nnodes: [{id: a}, {id: b, label: L}]\n",
    );
    expect(converges(SRC, [set("a", "label", undefined)])).toBe(true);
  });

  it("정의+별칭 동시 삭제는 **어느 순서로도** 성공한다", () => {
    const both = [set("a", "label", undefined), set("b", "label", undefined)];
    const want = "version: 1\nnodes: [{id: a}, {id: b}]\n";
    expect(applyOpsToSource(SRC, both)).toBe(want);
    expect(applyOpsToSource(SRC, [both[1]!, both[0]!])).toBe(want);
    expect(converges(SRC, both)).toBe(true);
  });

  it("별칭 사이트만 삭제하면 정의는 그대로다", () => {
    expect(applyOpsToSource(SRC, [set("b", "label", undefined)])).toBe(
      "version: 1\nnodes: [{id: a, label: &v L}, {id: b}]\n",
    );
    expect(converges(SRC, [set("b", "label", undefined)])).toBe(true);
  });
});

describe("앵커가 없는 문서는 아무것도 달라지지 않는다", () => {
  it("평범한 치환·삭제·추가", () => {
    const src = "version: 1\nnodes: [{id: a, label: L}, {id: b}]\n";
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: NEW}, {id: b}]\n",
    );
    expect(applyOpsToSource(src, [set("a", "label", undefined)])).toBe(
      "version: 1\nnodes: [{id: a}, {id: b}]\n",
    );
    expect(applyOpsToSource(src, [set("b", "label", "X")])).toBe(
      "version: 1\nnodes: [{id: a, label: L}, {id: b, label: X}]\n",
    );
  });
});
