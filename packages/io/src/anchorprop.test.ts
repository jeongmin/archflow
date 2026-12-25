/**
 * 앵커가 든 문서에 대한 property — ADR 0006 / 백로그 #56.
 *
 * IMPLEMENTATION_STATUS 가 오래 전부터 남은 위험으로 적어 둔 사각지대를 닫는다:
 * *"fast-check property 가 앵커를 생성하지 않아 못 잡는다."* `document.test.ts` 의 property 는
 * 픽스처 하나(앵커 0개)를 쓰므로 앵커 경로를 **한 번도 밟지 않는다**.
 *
 * ## 계약
 *
 *   모든 op 는 **(성공 ∧ core≡io)** 이거나 **명확한 거부**다. "성공했는데 두 장부가 갈린다" 는 금지.
 *
 * ## 왜 기대값 표가 필요한가
 *
 * 거부를 그냥 허용하면(`catch { return true }`) **가드가 전부 거부로 후퇴해도 초록**이 된다 —
 * 오늘 잡히는 분기를 내일 거부로 바꿔 놓고 통과시키는 것이 가장 쉬운 자기기만이다. 그래서 문서별로
 * 기대 결과를 적고, 끝에 **통계로** 검사한다(거부만 잔뜩 나오면 실패).
 *
 * `diverges` 로 표시한 것은 **Phase 2(#9) 사안**이다 — 앵커된 값을 편집하면 io 는 별칭 사이트까지
 * 바꾸고 core 는 한 곳만 바꾼다. Phase 1 은 쓰기 정책을 바꾸지 않으므로 그 분기를 **오늘의 사실로
 * 고정**해 둔다. Phase 2 가 이 표를 뒤집을 것이다.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyOps, hashValue, validate, type ArchDoc, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

type Outcome = "eq" | "diverge" | "refused";

interface Doc {
  src: string;
  why: string;
}

/**
 * 소형 앵커 문서들. 픽스처 변형이 아니라 **결함 표면만** 담는다 — 픽스처는 `nodes:` 가 block 이라
 * flow 삽입·제거 경로에 애초에 닿지 않는다(실측).
 *
 * 별칭 홀더로 루트 미지 키(`x-ref`)를 쓴다: `checkSource` 진단을 하나도 내지 않고 validate 가
 * 조용히 버리므로 core 쪽 해시에 영향이 없다(실측).
 */
const DOCS: Record<string, Doc> = {
  flowAnchorNoAlias: {
    src: "version: 1\nnodes: [&an {id: a}, {id: b}]\n",
    why: "#39 삽입 가로채기 · flow 제거의 앵커 잔류. 별칭이 없으니 전부 성공해야 한다",
  },
  flowAnchorAlias: {
    src: "version: 1\nnodes: [&an {id: a}, {id: b}]\nx-ref: *an\n",
    why: "별칭이 밖에 있다 — 그 항목을 건드리는 제거는 거부, 나머지는 성공",
  },
  blockAnchorAlias: {
    src: "version: 1\nnodes:\n  - &an {id: a}\n  - {id: b}\nx-ref: *an\n",
    why: "block 도 flow 와 같은 규칙이어야 한다(예전에는 block 만 조용히 지웠다)",
  },
  keyAnchor: {
    src: "version: 1\nnodes: [{id: a, &k label: L, sublabel: S}, {id: b}]\n",
    why: "#53 키 앵커 — 별칭이 없으니 앵커째 지우고 빈 키를 만들지 않아야 한다",
  },
  keyAnchorAlias: {
    src: "version: 1\nnodes: [{id: a, &k label: L, sublabel: S}, {id: b}]\nx-ref: *k\n",
    why: "#53 재바인딩 — 그 필드 제거는 거부되어야 한다",
  },
  innerAnchorBothInside: {
    src: "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &v L}\n      - {id: b, label: *v}\n",
    // 서브트리 통째 삭제는 과잉 거부하지 않는다(그 단정은 `anchorguard.test.ts` 가 바이트로 고정).
    // property 가 여기서 더 넓은 사실을 찾았었다 — 값 편집도 분기한다는 것. **Phase 2 가 닫았다**
    // (전개-후-편집). `allowDiverge` 를 뗀 것이 그 증거다.
    why: "정의·별칭이 같은 서브트리 안 — 삭제도 값 편집도 수렴해야 한다",
  },
  valueAnchorAlias: {
    src: "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n",
    // #9 의 본체였다. io 가 앵커 정의를 치환해 별칭 사이트까지 바꾸고 core 는 그 노드만 바꿨다.
    // Phase 2 의 전개-후-편집이 두 장부를 만나게 했다(`anchorwrite.ts`).
    why: "#9 — 앵커된 값 편집. Phase 2 이후 분기 0건이어야 한다",
  },
  // 별칭이 **편집 불가능한 곳**(kinds·meta·루트 미지 키)을 가리켜도 수렴해야 한다 — 전개는
  // core 의 op 어휘와 무관한 **바이트 복사**라 도달 가능성을 묻지 않는다.
  unreachableAliasKinds: {
    src: "version: 1\nnodes: [{id: a, label: &v L}]\nkinds: {sync: {label: *v}}\n",
    why: "op 로 못 닿는 별칭 — 오늘은 조용히 갈렸다(hash 불일치, 진단 0건)",
  },
  unreachableAliasMeta: {
    src: "version: 1\nnodes: [{id: a, style: &s {fill: red}}]\nmeta: {note: *s}\n",
    why: "맵 값 + 도달 불가 별칭",
  },
  sameNodeTwoSites: {
    src: "version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}, {id: b}]\n",
    why: "정의와 별칭이 **같은 노드 안** — '이 노드만' 이라는 말이 성립하지 않는 문서",
  },
  seqShorthandAnchor: {
    src: "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: *p}]\n",
    why: "전개·치환 모두 시퀀스 단축 표기를 지켜야 한다(#50 의 앵커 경로 판)",
  },
  // 별칭이 **항목·키** 를 가리키는 문서는 Phase 1 이 전부 처리한다 — 분기 0건이어야 한다.
  // (위 `flowAnchorAlias`·`blockAnchorAlias`·`keyAnchorAlias` 가 그 부류다.)
};

const baseOf = (src: string): ArchDoc => {
  const doc = validate(parseDocument(src).data).doc;
  if (!doc) throw new Error(`기준 문서가 유효하지 않다: ${src}`);
  return doc;
};

/** 한 op 열의 결과를 셋 중 하나로 분류한다. */
function outcomeOf(src: string, base: ArchDoc, ops: DocPatchOp[]): { outcome: Outcome; message?: string } {
  let out: string;
  try {
    out = applyOpsToSource(src, ops);
  } catch (err) {
    return { outcome: "refused", message: err instanceof Error ? err.message : String(err) };
  }
  let a: string;
  try {
    a = hashValue(validate(applyOps(base, ops).doc).doc);
  } catch (err) {
    // core 가 거부한 op 열(없는 노드 등) — io 도 던졌어야 하지만 여기서는 비교 대상이 아니다.
    return { outcome: "refused", message: err instanceof Error ? err.message : String(err) };
  }
  const docB = validate(parseDocument(out).data).doc;
  if (!docB) return { outcome: "diverge", message: "io 결과가 유효한 문서가 아니다" };
  return { outcome: hashValue(docB) === a ? "eq" : "diverge" };
}

/** 문서의 노드 id 들 — op 대상 고르기용. */
const idsOf = (base: ArchDoc): string[] => {
  const out: string[] = [];
  const walk = (ns: readonly { id: string; children?: readonly never[] }[]): void => {
    for (const n of ns) {
      out.push(n.id);
      if (n.children) walk(n.children);
    }
  };
  walk(base.nodes as never);
  return out;
};

const cmdArb = fc.record({
  t: fc.integer({ min: 0, max: 7 }),
  i: fc.nat({ max: 100 }),
  j: fc.nat({ max: 3 }),
  x: fc.integer({ min: -50, max: 300 }),
});
type Cmd = { t: number; i: number; j: number; x: number };

/**
 * op 열을 만든다. `node.set field=undefined`(t=3)와 `node.add index`(t=1)가 핵심이다 —
 * 전자는 **pair 제거 경로**(#53), 후자는 **중간 삽입 경로**(#39)를 밟는 유일한 커맨드다.
 */
function buildOps(base: ArchDoc, seeds: Cmd[]): DocPatchOp[] {
  const ids = idsOf(base);
  if (ids.length === 0) return [];
  const pick = (n: number): string => ids[n % ids.length]!;
  const ops: DocPatchOp[] = [];
  let counter = 0;
  for (const c of seeds) {
    switch (c.t) {
      case 0:
        ops.push({ op: "node.set", id: pick(c.i), field: "position", value: { x: c.x, y: c.x } });
        break;
      case 1:
        ops.push({ op: "node.add", parentId: null, node: { id: `gen-${counter++}` }, index: c.j });
        break;
      case 2:
        ops.push({ op: "node.remove", id: pick(c.i) });
        break;
      case 3:
        // 필드 삭제 — `removePair` 를 밟는 유일한 커맨드(#53)
        ops.push({ op: "node.set", id: pick(c.i), field: (["label", "sublabel"] as const)[c.j % 2]!, value: undefined });
        break;
      case 4:
        // 값 치환을 **여러 필드**로 넓힌다 — 앵커 쓰기 정책은 label 특례가 아니라 전 필드 공통이다.
        ops.push({ op: "node.set", id: pick(c.i), field: "style", value: { fill: `#${c.j}0${c.j}0${c.j}0` } });
        break;
      case 5:
        ops.push({ op: "node.set", id: pick(c.i), field: "size", value: { w: 100 + c.j, h: 50 + c.j } });
        break;
      case 6:
        // **팬아웃** — 같은 값을 여러 노드에 한 배치로. [공유 전부] 경로를 property 가 밟게 한다.
        for (const id of ids) ops.push({ op: "node.set", id, field: "label", value: `SHARED${c.x}` });
        break;
      default:
        ops.push({ op: "node.set", id: pick(c.i), field: "label", value: `L${c.x}` });
    }
  }
  return ops;
}

describe("앵커 문서 property — 성공하면 core≡io, 아니면 명확한 거부 (#56)", () => {
  for (const [name, doc] of Object.entries(DOCS)) {
    it(`${name} — ${doc.why}`, () => {
      const base = baseOf(doc.src);
      const stats: Record<Outcome, number> = { eq: 0, diverge: 0, refused: 0 };
      const diverged: string[] = [];

      fc.assert(
        fc.property(fc.array(cmdArb, { minLength: 1, maxLength: 6 }), (seeds) => {
          const ops = buildOps(base, seeds as Cmd[]);
          if (ops.length === 0) return true;
          const r = outcomeOf(doc.src, base, ops);
          stats[r.outcome]++;
          if (r.outcome === "diverge") diverged.push(JSON.stringify(ops));
          // **조용한 분기 금지.** Phase 1 때는 `allowDiverge` 예외가 둘 있었다 — Phase 2 가
          // 그것을 닫았으므로 예외 자체를 없앴다(남겨 두면 다음 결함의 은신처가 된다).
          return r.outcome !== "diverge";
        }),
        { numRuns: 300 },
      );

      // 가드가 전부 거부로 후퇴하면 위 property 는 초록이다 — 그것을 여기서 막는다.
      expect(stats.eq, `${name}: 성공 사례가 하나도 없다(가드 과잉 거부?) ${JSON.stringify(stats)}`).toBeGreaterThan(0);
      expect(diverged, `${name}`).toEqual([]);
    });
  }

  it("#9 의 원래 재현이 이제 수렴한다 — 다시 갈리면 알려준다", () => {
    // Phase 1 시절 이 단정은 `toBe("diverge")` 였다(오늘의 사실 고정). Phase 2 가 뒤집었다.
    const doc = DOCS.valueAnchorAlias!;
    const base = baseOf(doc.src);
    const r = outcomeOf(doc.src, base, [{ op: "node.set", id: "a", field: "label", value: "CHANGED" }]);
    expect(r.outcome).toBe("eq");
  });
});
