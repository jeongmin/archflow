/**
 * 앵커 통일 규칙의 회귀 가드 — ADR 0006 / 백로그 #56·#39·#53.
 *
 * > 별칭이 편집 스팬 **밖**에 남는 앵커 정의는 지우지도 대체하지도 않는다.
 *
 * **단정을 진단이나 해시로 쓰면 안 된다.** 이 결함들의 위험은 정확히 "조용하다" 는 것이다 —
 * #39 의 가로채기도 #53 의 재바인딩도 **YAML 오류 0건 · 진단 0건 · core↔io 해시 동일**이다
 * (실측). 그래서 여기서는 **별칭의 해소값**(`*x` 가 실제로 무엇을 가리키는가)과 **출력 바이트**로
 * 고정한다. 그것만이 재바인딩을 본다.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { applyOpsToSource } from "./document.js";
import type { DocPatchOp } from "@archflow/core";

/** 결과를 파싱해 별칭 홀더가 가리키는 값을 꺼낸다 — 재바인딩을 보는 유일한 창. */
function resolved(out: string, holder = "x-ref"): unknown {
  return (YAML.parse(out) as Record<string, unknown>)[holder];
}
const errs = (out: string): string[] => YAML.parseDocument(out).errors.map((e) => e.code as string);

describe("#39 flow 시퀀스 삽입이 앵커를 가로채지 않는다", () => {
  const src = 'version: 1\nnodes: [&an {id: a}, {id: c}]\nx-ref: *an\n';

  it("삽입점이 앵커 **앞**이라 앵커가 원래 항목에 남는다", () => {
    const out = applyOpsToSource(src, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    expect(errs(out)).toEqual([]);
    // 예전에는 `[&an {id: new}, {id: a}, …]` 가 되어 `*an` 이 **새 항목**을 가리켰다.
    expect(resolved(out)).toEqual({ id: "a" });
    expect(out).toContain("[{id: new}, &an {id: a}");
  });

  it("그 삽입의 역연산이 성립한다 — 예전에는 undo 가 막다른 길이었다", () => {
    // 새 항목에는 앵커가 없으므로 제거가 거부되지 않는다(예전에는 앵커가 새 항목에 붙어
    // "앵커·태그가 붙은 flow 항목은 제거를 지원하지 않습니다" 로 `Mod+Z` 가 영영 실패했다).
    const added = applyOpsToSource(src, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    const back = applyOpsToSource(added, [{ op: "node.remove", id: "new" }]);
    expect(errs(back)).toEqual([]);
    expect(resolved(back)).toEqual({ id: "a" });
    expect(back).toBe(src);
  });

  it("태그도 같다 — 타입이 다음 항목으로 옮겨가지 않는다", () => {
    const t = "version: 1\nnodes: [!!map {id: a}, {id: c}]\n";
    const out = applyOpsToSource(t, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    expect(out).toContain("[{id: new}, !!map {id: a}");
  });

  it("block 시퀀스 삽입은 원래 옳았다 — 건드리지 않았음을 고정한다", () => {
    const b = "version: 1\nnodes:\n  - &an {id: a}\n  - {id: c}\nx-ref: *an\n";
    const out = applyOpsToSource(b, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    expect(errs(out)).toEqual([]);
    expect(resolved(out)).toEqual({ id: "a" });
  });
});

describe("#53 맵 pair 제거가 키 앵커를 남기지 않는다", () => {
  it("없던 빈 키를 만들지 않는다", () => {
    const src = "version: 1\nnodes: [{id: a, &k label: L}]\n";
    const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(errs(out)).toEqual([]);
    // 예전: `{id: a, &k }` — `""` 키가 생겨 E102.
    expect(out).toBe("version: 1\nnodes: [{id: a}]\n");
  });

  it("**뒤따르는 pair 로 재바인딩되지 않는다** — 진단이 0건이라 이것으로만 잡힌다", () => {
    const src = 'version: 1\nnodes: [{id: a, &k label: L, sublabel: S}]\nx-ref: *k\n';
    const before = resolved(src);
    expect(before).toBe("label"); // 앵커는 **키** 에 붙어 있다
    // 예전: `&k` 가 남아 **`sublabel` 키에 재바인딩** → `*k` 의 해소값이 "label" 에서
    // "sublabel" 로 조용히 바뀌었다(YAML 오류 0건 · 진단 0건). 지금은 별칭이 밖에 남으므로
    // **이유를 말하며 거부**한다 — 예전에는 손상 가드가 사후에 `UNREADABLE` 로만 잡았다.
    expect(() =>
      applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]),
    ).toThrow(/alias \*k/);
  });

  it("값에 붙은 앵커는 원래 스팬 안이라 그대로 동작한다", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L}]\n";
    const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(out).toBe("version: 1\nnodes: [{id: a}]\n");
  });

  it("block 맵 경로는 원래 옳았다", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    &k label: L\n";
    const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(errs(out)).toEqual([]);
    expect(out).toBe("version: 1\nnodes:\n  - id: a\n");
  });
});

describe("통일 규칙 — 별칭 유무가 판정을 가른다", () => {
  const removeA: DocPatchOp[] = [{ op: "node.remove", id: "a" }];

  it("별칭 없음 → 앵커째 지운다(flow·block 같다)", () => {
    expect(applyOpsToSource("version: 1\nnodes: [&an {id: a}, {id: b}]\n", removeA)).toBe(
      "version: 1\nnodes: [{id: b}]\n",
    );
    expect(applyOpsToSource("version: 1\nnodes:\n  - &an {id: a}\n  - {id: b}\n", removeA)).toBe(
      "version: 1\nnodes:\n  - {id: b}\n",
    );
  });

  it("별칭 있음 → 거부한다(flow·block 같다) — 예전에는 flow 만 거부했다", () => {
    for (const src of [
      "version: 1\nnodes: [&an {id: a}, {id: b}]\nx-ref: *an\n",
      "version: 1\nnodes:\n  - &an {id: a}\n  - {id: b}\nx-ref: *an\n",
    ]) {
      expect(() => applyOpsToSource(src, removeA), src).toThrow(/alias \*an/);
    }
  });

  it("**항목이 1개**여도 같다 — 예전에는 2개면 거부, 1개면 조용히 삭제였다", () => {
    const one = "version: 1\nnodes:\n  - id: p\n    children: [&an {id: a}]\nx-ref: *an\n";
    expect(() => applyOpsToSource(one, removeA)).toThrow(/alias \*an/);
    // 별칭이 없으면 통과하고 빈 시퀀스가 된다
    const noAlias = "version: 1\nnodes:\n  - id: p\n    children: [&an {id: a}]\n";
    expect(applyOpsToSource(noAlias, removeA)).toContain("children: []");
  });

  it("서브트리 **안쪽** 앵커도 본다 — 통째로 지우면 그것도 끊긴다", () => {
    const src = "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &inner L}\nx-ref: *inner\n";
    expect(() => applyOpsToSource(src, [{ op: "node.remove", id: "box" }])).toThrow(/alias \*inner/);
  });

  it("정의와 별칭이 **함께** 사라지면 통과한다 — 과잉 거부하지 않는다", () => {
    const src =
      "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &inner L}\n      - {id: b, label: *inner}\n";
    const out = applyOpsToSource(src, [{ op: "node.remove", id: "box" }]);
    expect(errs(out)).toEqual([]);
    expect(out).toBe("version: 1\nnodes: []\n");
  });

  it("엣지·뷰 제거도 같은 규칙을 쓴다", () => {
    const e = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges: [&ed {from: a, to: b}]\nx-ref: *ed\n';
    expect(() => applyOpsToSource(e, [{ op: "edge.remove", id: "a->b~0" }])).toThrow(/alias \*ed/);
    const v = "version: 1\nnodes: [{id: a}]\nviews: [&vw {id: v1}]\nx-ref: *vw\n";
    expect(() => applyOpsToSource(v, [{ op: "view.remove", id: "v1" }])).toThrow(/alias \*vw/);
  });
});

describe("불투명 후퇴 — 표기를 해석 못 하면 거부한다", () => {
  it("맵 range 가 첫 키 앵커 뒤라 토큰을 못 찾는 경우", () => {
    // `&mm` 을 찾으러 역스캔하면 `&k` 를 먼저 만난다 → 이름 불일치 → 불투명.
    const src = "version: 1\nnodes:\n  - &mm\n    &k id: a\n";
    // 이 문서에서 그 노드를 지우려 하면 바이트를 옮기지 않고 거부해야 한다.
    expect(() => applyOpsToSource(src, [{ op: "node.remove", id: "a" }])).toThrow(/could not interpret|alias/);
  });
});

/**
 * #70 — 이동은 제거가 아니다. 원문 이동은 앵커 토큰을 함께 옮기므로 "지우면 해소되지 않는다" 가
 * 거짓이고, 이동의 진짜 위험은 별칭이 정의보다 **앞**에 놓이는 것 하나다. 예전에는 앞의 경우를
 * 잘못된 이유로 거부했고, 뒤의 경우를 이유 없이(`UNREADABLE`) 거부했다.
 */
describe("#70 이동은 앵커를 들고 간다 — 거부는 별칭이 정의 앞에 놓일 때만", () => {
  const src = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: tpl, label: &lab 공유}",
    "  - {id: other}",
    "  - {id: user, label: *lab}",
    "",
  ].join("\n");
  const move = (s: string, id: string, parentId: string | null, index?: number) =>
    applyOpsToSource(s, [{ op: "node.move", id, parentId, index } as DocPatchOp]);
  const labelOf = (out: string, id: string): unknown => {
    const find = (ns: Array<Record<string, unknown>>): unknown => {
      for (const n of ns) {
        if (n.id === id) return n.label;
        const hit = n.children ? find(n.children as Array<Record<string, unknown>>) : undefined;
        if (hit !== undefined) return hit;
      }
      return undefined;
    };
    return find((YAML.parse(out) as { nodes: Array<Record<string, unknown>> }).nodes);
  };

  it("앵커 정의 노드를 다른 컨테이너로 옮겨도 된다 — 별칭보다 여전히 앞이면", () => {
    // 예전: "항목 제거: 앵커 &lab 를 지우면 별칭 *lab … 이 해소되지 않습니다" 로 거부.
    const out = move(src, "tpl", null, 0);
    expect(errs(out)).toEqual([]);
    expect(out).toContain("  - {id: tpl, label: &lab 공유}\n  - id: box");
    expect(labelOf(out, "user")).toBe("공유");
  });

  it("별칭을 정의 앞으로 옮기면 거부하고, **이유를 말한다**", () => {
    // 예전: "패치가 소스를 손상시켰습니다 (node.move): UNREADABLE" — 무엇이 왜 깨지는지 없다.
    expect(() => move(src, "user", null, 0)).toThrow(/alias \*lab before the definition of anchor &lab/);
  });

  it("앵커 정의 노드를 별칭 뒤로 옮겨도 같은 이유로 거부한다 — '지우면' 이 아니라 '앞에 놓인다'", () => {
    expect(() => move(src, "tpl", null)).toThrow(/alias \*lab before the definition of anchor &lab/);
    expect(() => move(src, "tpl", null)).not.toThrow(/removing anchor/);
  });

  it("진짜 제거는 그대로 거부한다 — 이동만 풀었다", () => {
    expect(() => applyOpsToSource(src, [{ op: "node.remove", id: "tpl" }])).toThrow(/Remove item: removing anchor &lab/);
  });

  it("원문을 옮길 수 없는 자리(flow 시퀀스)로 가는 이동은 재직렬화가 앵커를 잃으므로 거부하되, '이동' 이라고 말한다", () => {
    const flow = ["version: 1", "nodes: [{id: tpl, label: &lab 공유}, {id: user, label: *lab}]", ""].join("\n");
    expect(() => move(flow, "tpl", null)).toThrow(/^Move: .*drop anchor &lab/);
  });
});
