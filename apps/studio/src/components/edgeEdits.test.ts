/**
 * 엣지 일괄 편집 — 백로그 #60 (03-ux §8.2).
 *
 * 오라클 셋:
 * 1. **op 수** — 이 항목의 결함이 "op 이 0개 나간다"(조용한 무동작)와 "이미 그 값인데도 op 이
 *    나간다"(과잉) 양쪽이었다. 개수를 정확히 고정한다.
 * 2. **진단** — 없는 kind 는 `E203`(error)이라 다음 로드에서 문서를 못 읽는다. 커밋 후 0건이어야 한다.
 * 3. **바이트** — `grouping.test.ts`·`layoutMode.test.ts` 와 같은 이유. kind 변경은 EdgeString 을
 *    다시 쓰므로 정렬·주석·`#tag` 가 어떻게 되는지가 트리 비교로는 안 보인다.
 *
 * ## 병합 엣지는 **픽스처로 재현할 수 없다**
 *
 * `compileEdges` 의 병합 키는 `${visFrom} ${visTo} ${kind}` 셋 전부 일치다. 픽스처의 어느 뷰에서도
 * 병합이 0건이다(실측) — `overview` 에서 씬 엣지가 14→12 로 줄지만 그 둘은 자기루프가 되어 버려진
 * 것이고 병합된 것은 없다. 그래서 대표-비교 결함의 테스트는 **합성 문서**(`MERGED`)를 쓴다.
 * 이 세션이 반복해 만난 "픽스처가 그 조건을 한 번도 통과시키지 않아 골든이 침묵했다" 의 또 한 사례다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type ResolvedModel, type Scene } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { autoAsAbsent } from "./inspectorEdits.js";
import {
  commonEdgeValue,
  describeEdgeKind,
  edgeTagBuckets,
  edgeTargets,
  planAddEdgeTag,
  planEdgeFieldForAll,
  planEdgeKind,
  planEdgeReverse,
  planRemoveEdgeTag,
} from "./edgeEdits.js";
import { blankAsAbsent } from "./inspectorEdits.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}

/**
 * 병합은 `box` 를 접는 뷰에서만 생긴다 — `MERGED` 는 그 뷰에 `default: true` 를 달아 두었고
 * 스토어가 문서를 열 때 그것을 적용한다(01-schema §218 · #75).
 *
 * **`setActiveView` 를 부르지 않는 것이 요점이다.** #60 을 쓸 때는 스토어가 `default` 를 읽지
 * 않아서(그때 세운 #75) 여기서 뷰를 명시해야 했다. 이제 열기만 하면 되고, 그 사실을 아래
 * `expect` 로 못 박는다 — #75 가 되돌아가면 이 헬퍼를 쓰는 테스트 전부가 병합을 잃어 무너진다.
 */
async function folded(): Promise<EditorStore> {
  const store = await loaded(MERGED);
  expect(store.getState().viewState.activeViewId).toBe("folded");
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const sel = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "edge", id }));
const diags = (s: EditorStore) => validate(parseDocument(s.getState().source).data).diagnostics;
const errors = (s: EditorStore) => diags(s).filter((d) => d.severity === "error");
const targetsOf = (s: EditorStore, ids: string[]) =>
  edgeTargets({ model: M(s), scene: S(s), targets: sel(...ids) });

/**
 * **병합이 일어나는** 합성 문서 — `box` 를 접으면 `a`·`b` 가 `box` 로 승격돼
 * `(box, out, access)` 가 같아져 씬 엣지 하나로 합쳐진다(sources 2개).
 * 그리고 `a->out` 만 `fromSide: top` 을 갖게 해 **값이 갈린 그룹**을 만든다.
 */
const MERGED = [
  "version: 1",
  "kinds:",
  "  access: {label: 접근}",
  "  data: {label: 데이터}",
  "nodes:",
  "  - id: box",
  "    position: {x: 0, y: 0}",
  "    children:",
  "      - {id: a, position: {x: 0, y: 0}}",
  "      - {id: b, position: {x: 200, y: 0}}",
  "  - {id: out, position: {x: 500, y: 0}}",
  "edges:",
  "  - {from: a, to: out, kind: access, fromSide: top}",
  '  - "b -> out : access"',
  "views:",
  "  - {id: folded, label: 접힘, match: {}, collapse: [box], default: true}",
  "",
].join("\n");

describe("병합 엣지의 실태 — 이 결함의 전제", () => {
  it("픽스처에는 병합 엣지가 **하나도 없다** — 합성 문서가 필요하다", async () => {
    const s = await loaded();
    for (const view of [null, "overview", "auth-view", "bedrock-view"]) {
      await s.setActiveView(view);
      const merged = S(s).edges.filter((e) => e.sources.length > 1);
      expect(merged, `view=${view}`).toEqual([]);
    }
  });

  it("합성 문서는 sources 2개짜리 씬 엣지를 만든다 — 대표는 문서 순서 첫째", async () => {
    const s = await folded();
    const merged = S(s).edges.filter((e) => e.sources.length > 1);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.sources).toEqual(["a->out~0", "b->out~0"]);
    // 대표 id = sources[0] = 문서 순서 첫째. `compileEdges` 가 `group[0].edge.id` 를 쓴다.
    expect(merged[0]!.id).toBe("a->out~0");
    expect(merged[0]!.mergedCount).toBe(2);
  });
});

describe("대표-비교 결함 — op 수를 고정한다 (#60의 본체)", () => {
  it("**값이 갈린 그룹에서 대표가 이미 그 값이면** 예전 코드는 op 0개였다", async () => {
    const s = await folded();
    const se = S(s).edges.find((e) => e.sources.length > 1)!;
    const sources = se.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    expect(sources.map((e) => e.fromSide)).toEqual(["top", "auto"]);

    // 고친 규칙: 대상마다 따로 판정 → `b` 만 바뀐다.
    const ops = planEdgeFieldForAll(sources, "fromSide", (e) => e.fromSide, autoAsAbsent, "top");
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({ op: "edge.set", id: "b->out~0", field: "fromSide", value: "top" });
  });

  it("반대쪽도 고쳐진다 — 이미 그 값인 대상에 **과잉 op** 를 내지 않는다", async () => {
    const s = await folded();
    const sources = S(s).edges.find((e) => e.sources.length > 1)!.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    // `auto` 를 고르면 `a`(top) 만 바뀌어야 한다 — 예전에는 둘 다에 op 를 냈다.
    const ops = planEdgeFieldForAll(sources, "fromSide", (e) => e.fromSide, autoAsAbsent, "auto");
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ id: "a->out~0", value: undefined });
  });

  it("전원이 이미 그 값이면 op 0개 — 팬텀 히스토리 금지", async () => {
    const s = await folded();
    const sources = S(s).edges.find((e) => e.sources.length > 1)!.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    expect(planEdgeFieldForAll(sources, "kind", (e) => e.kind, (v) => v, "access")).toEqual([]);
  });

  it("실제로 커밋해 보면 **두 소스가 모두** 원하는 값이 된다", async () => {
    const s = await folded();
    const se = S(s).edges.find((e) => e.sources.length > 1)!;
    const sources = se.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    const ops = planEdgeFieldForAll(sources, "fromSide", (e) => e.fromSide, autoAsAbsent, "top");
    expect(await s.dispatch(ops)).toBe(true);
    for (const id of ["a->out~0", "b->out~0"]) {
      expect(M(s).edges.find((e) => e.id === id)!.fromSide, id).toBe("top");
    }
    expect(errors(s)).toEqual([]);
  });
});

describe("edgeTargets — 선택은 씬 엣지, 편집 대상은 문서 엣지", () => {
  it("병합 씬 엣지 1개 선택이 문서 엣지 2개를 가리킨다", async () => {
    const s = await folded();
    const got = targetsOf(s, ["a->out~0"]);
    expect(got.map((e) => e.id)).toEqual(["a->out~0", "b->out~0"]);
  });

  it("병합이 없으면 1:1 이다", async () => {
    const s = await loaded();
    expect(targetsOf(s, ["user->vpn~0"]).map((e) => e.id)).toEqual(["user->vpn~0"]);
  });

  it("여러 개 선택은 합집합이고 중복이 없다", async () => {
    const s = await loaded();
    const got = targetsOf(s, ["user->vpn~0", "vpn->sso~0"]);
    expect(got.map((e) => e.id)).toEqual(["user->vpn~0", "vpn->sso~0"]);
  });

  it("노드 선택은 무시한다 — 엣지만 담는다", async () => {
    const s = await loaded();
    const mixed: SelectionTarget[] = [{ kind: "node", id: "rds" }, { kind: "edge", id: "user->vpn~0" }];
    expect(edgeTargets({ model: M(s), scene: S(s), targets: mixed }).map((e) => e.id)).toEqual(["user->vpn~0"]);
  });

  it("씬에 없는 낡은 id 는 조용히 버린다", async () => {
    const s = await loaded();
    expect(targetsOf(s, ["nosuch->edge~0"])).toEqual([]);
  });
});

describe("commonEdgeValue — 혼합 표시", () => {
  it("값이 같으면 그 값, 갈리면 mixed", async () => {
    const s = await loaded();
    const same = targetsOf(s, ["user->vpn~0", "vpn->sso~0"]); // 둘 다 access
    expect(commonEdgeValue(same, (e) => e.kind, (v) => v)).toEqual({ kind: "same", value: "access" });
    const mixed = targetsOf(s, ["user->vpn~0", "nginx->svcs~0"]); // access / proxy
    expect(commonEdgeValue(mixed, (e) => e.kind, (v) => v)).toEqual({ kind: "mixed" });
  });

  it("빈 선택은 same/undefined", () => {
    expect(commonEdgeValue([], (e) => e.kind, (v) => v)).toEqual({ kind: "same", value: undefined });
  });
});

describe("planEdgeKind — 가드와 op 수", () => {
  it("엣지가 없으면 거부", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: [{ kind: "node", id: "rds" }], kind: "data" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("noedge");
  });

  it("**문서에 없는 kind 는 거부** — 통과시키면 E203 으로 다음 로드에서 문서를 못 읽는다", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->vpn~0"), kind: "nosuchkind" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("Define it in kinds first");
  });

  it("가드가 없으면 조용히 통과한다 (대조군) — E203 이 뜬다", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "edge.set", id: "user->vpn~0", field: "kind", value: "nosuchkind" }]);
    expect(diags(s).filter((d) => d.code === "E203")).toHaveLength(1);
  });

  it("전원이 이미 그 kind 면 거부 — 빈 배너를 띄우지 않는다", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->vpn~0"), kind: "access" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
  });

  it("일부만 다르면 **그 일부만** op 이 나간다", async () => {
    const s = await loaded();
    // user->vpn=access · nginx->svcs=proxy → data 로 바꾸면 둘 다 바뀐다.
    const both = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->vpn~0", "nginx->svcs~0"), kind: "data" });
    expect(both.ok).toBe(true);
    if (both.ok) expect(both.changedCount).toBe(2);
    // svcs->rds 는 이미 data 다 — 셋을 골라 data 로 바꾸면 2개만 나간다.
    const three = planEdgeKind({
      model: M(s),
      scene: S(s),
      targets: sel("user->vpn~0", "nginx->svcs~0", "svcs->rds~0"),
      kind: "data",
    });
    expect(three.ok).toBe(true);
    if (three.ok) {
      expect(three.targetCount).toBe(3);
      expect(three.changedCount).toBe(2);
    }
  });

  it("병합 엣지는 sources 전체가 대상이다", async () => {
    const s = await folded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("a->out~0"), kind: "data" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.selectedCount).toBe(1);
    expect(r.targetCount).toBe(2);
    expect(r.changedCount).toBe(2);
    expect(await s.dispatch(r.ops)).toBe(true);
    for (const id of ["a->out~0", "b->out~0"]) {
      expect(M(s).edges.find((e) => e.id === id)!.kind, id).toBe("data");
    }
    expect(errors(s)).toEqual([]);
  });
});

describe("`default` 는 필드 삭제여야 한다 — doc↔source 발산 방지", () => {
  it("`default` 를 고르면 EdgeString 에서 kind 표기가 사라진다", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->vpn~0"), kind: "default" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 투영이 `default` → `undefined`(필드 삭제)로 접는다.
    expect(r.ops[0]).toMatchObject({ field: "kind", value: undefined });
    expect(await s.dispatch(r.ops)).toBe(true);
    expect(s.getState().source).toContain('"user -> vpn"');
    expect(errors(s)).toEqual([]);
  });

  /**
   * 예전에는 이 경로가 **doc↔source 를 갈랐다** — io 가 재직렬화하며 `: default` 를 지우는데 core 는
   * `kind: "default"` 를 남겨 `hashValue` 가 불일치했다(진단 0건으로 조용했다). 같은 커밋의 io 수정
   * (`inPlaceEdgeFieldEdit`)이 그것을 없앴다: 제자리 교체는 토큰을 그대로 쓴다.
   */
  it("문자열로 써도 doc 과 source 가 일치한다 — io 제자리 교체가 발산을 없앴다", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "edge.set", id: "user->vpn~0", field: "kind", value: "default" }]);
    const fromSource = validate(parseDocument(s.getState().source).data).doc!;
    const inStore = s.getState().doc!;
    const kindIn = (d: typeof inStore) => (d.edges![0] as { kind?: string }).kind;
    expect(kindIn(inStore)).toBe("default");
    expect(kindIn(fromSource)).toBe("default"); // 갈리지 않는다
    expect(s.getState().source).toContain(": default");
    expect(diags(s).filter((d) => d.severity === "error")).toEqual([]);
  });

  it("`default` 인 엣지에 `default` 를 다시 골라도 op 이 안 나간다", async () => {
    const s = await loaded(
      [
        "version: 1",
        "nodes: [{id: a}, {id: b}]",
        "edges:",
        '  - "a -> b"',
        "",
      ].join("\n"),
    );
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("a->b~0"), kind: "default" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
  });
});

describe("바이트 — kind 변경이 문서를 어떻게 바꾸는가", () => {
  it("`#tag` 가 보존된다", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("call #bedrock");
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("svcs->apigw~0"), kind: "auth" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    expect(s.getState().source).toContain("auth #bedrock");
    expect(errors(s)).toEqual([]);
  });

  it("줄끝 주석이 살아남는다", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("# ← 컨테이너(row 밴드)가 엔드포인트");
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("sso->svcs~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    expect(s.getState().source).toContain("# ← 컨테이너(row 밴드)가 엔드포인트");
  });

  it("파생 id 가 안 바뀐다 — 일괄 변경 직후에도 선택이 살아 있다", async () => {
    const s = await loaded();
    const before = M(s).edges.map((e) => e.id);
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->vpn~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    expect(M(s).edges.map((e) => e.id)).toEqual(before);
  });

  it("undo 가 문서를 되돌린다", async () => {
    const s = await loaded();
    const kindBefore = M(s).edges.find((e) => e.id === "user->vpn~0")!.kind;
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->vpn~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    await s.undo();
    expect(M(s).edges.find((e) => e.id === "user->vpn~0")!.kind).toBe(kindBefore);
    expect(errors(s)).toEqual([]);
  });
});

describe("describeEdgeKind — 배너 문장", () => {
  it("바뀐 개수와 되돌리는 법을 말한다", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->vpn~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    const msg = describeEdgeKind(r);
    expect(msg).toContain("1 edge to data");
    expect(msg).toContain("Mod+Z");
  });

  it("병합이면 그 사실을 밝힌다 — 고른 개수와 바뀐 개수가 다르다", async () => {
    const s = await folded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("a->out~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    expect(describeEdgeKind(r)).toContain("merged");
  });

  it("이미 그 값인 대상이 있으면 건너뛴 수를 밝힌다", async () => {
    const s = await loaded();
    const r = planEdgeKind({
      model: M(s),
      scene: S(s),
      targets: sel("user->vpn~0", "svcs->rds~0"),
      kind: "data",
    });
    if (!r.ok) throw new Error(r.message);
    expect(describeEdgeKind(r)).toContain("skipped 1 that already had that value");
  });
});

/**
 * label·tags 편집 — 백로그 #85 (§8.2 인스펙터 tag·label).
 *
 * 오라클은 **바이트**다. 문자열 엣지는 `a -> b : kind #tag | label` 한 줄이라, 태그 하나를 더하는
 * 일이 그 줄을 맵으로 승격시키거나 정렬·주석을 무너뜨리면 사용자의 손글씨가 사라진다. io 의
 * `inPlaceEdgeFieldEdit` 가 그 구간만 바꾸는지를 스튜디오 경로(op 계획 → dispatch)로 못 박는다.
 */
describe("엣지 label·tags 편집 (#85)", () => {
  const DOC = [
    "version: 1",
    "kinds:",
    "  access: {label: 접근}",
    "nodes:",
    "  - {id: a, position: {x: 0, y: 0}}",
    "  - {id: b, position: {x: 300, y: 0}}",
    "edges:",
    "  # 사용자 요청",
    '  - "a -> b : access #web"',
    "",
  ].join("\n");
  const edgeLine = (s: EditorStore) => s.getState().source.split("\n").find((l) => l.includes("a -> b"));
  const one = (s: EditorStore) => M(s).edges.filter((e) => e.id === "a->b~0");

  it("태그 추가는 문자열 표기를 지킨 채 #tag 만 늘린다 — 주석·id 불변", async () => {
    const s = await loaded(DOC);
    expect(await s.dispatch(planAddEdgeTag(one(s), "db"))).toBe(true);
    expect(edgeLine(s)).toBe('  - "a -> b : access #web #db"');
    expect(s.getState().source).toContain("  # 사용자 요청\n");
    expect(M(s).edges.map((e) => e.id)).toEqual(["a->b~0"]);
    expect(diags(s)).toEqual([]);
  });

  it("마지막 태그를 빼면 필드가 사라진다 — 빈 배열을 남기지 않는다", async () => {
    const s = await loaded(DOC);
    const ops = planRemoveEdgeTag(one(s), "web");
    expect(ops).toEqual([{ op: "edge.set", id: "a->b~0", field: "tags", value: undefined }]);
    expect(await s.dispatch(ops)).toBe(true);
    expect(edgeLine(s)).toBe('  - "a -> b : access"');
  });

  it("label 을 쓰고 지우는 왕복이 원래 바이트로 돌아온다", async () => {
    const s = await loaded(DOC);
    const set = planEdgeFieldForAll(one(s), "label", (e) => e.label, blankAsAbsent, "HTTPS");
    expect(await s.dispatch(set)).toBe(true);
    expect(edgeLine(s)).toBe('  - "a -> b : access #web | HTTPS"');
    expect(M(s).edges[0]!.label).toBe("HTTPS");
    const clear = planEdgeFieldForAll(one(s), "label", (e) => e.label, blankAsAbsent, "");
    expect(await s.dispatch(clear)).toBe(true);
    expect(s.getState().source).toBe(DOC);
  });

  it("같은 label 을 다시 커밋하면 op 이 없다 — 팬텀 히스토리 금지", async () => {
    const s = await loaded(DOC);
    expect(planEdgeFieldForAll(one(s), "label", (e) => e.label, blankAsAbsent, "")).toEqual([]);
  });

  it("병합 엣지: 태그가 갈리면 두 톤으로 나뉘고, 채우기는 없는 쪽에만 op 을 낸다", async () => {
    const s = await folded();
    await s.dispatch([{ op: "edge.set", id: "a->out~0", field: "tags", value: ["core"] }]);
    const srcs = M(s).edges.filter((e) => e.to === "out");
    expect(srcs).toHaveLength(2);
    expect(edgeTagBuckets(srcs)).toEqual({ all: [], some: ["core"] });
    // 대표(a) 목록을 통째로 쓰면 b 의 태그가 덮였을 것이다 — 대상마다 판정하므로 b 만 바뀐다.
    expect(planAddEdgeTag(srcs, "core")).toEqual([
      { op: "edge.set", id: "b->out~0", field: "tags", value: ["core"] },
    ]);
    expect(planRemoveEdgeTag(srcs, "nope")).toEqual([]);
  });

  it("병합 엣지: label 이 갈리면 mixed — 대표 값을 보여 주지 않는다", async () => {
    const s = await folded();
    await s.dispatch([{ op: "edge.set", id: "a->out~0", field: "label", value: "x" }]);
    const srcs = M(s).edges.filter((e) => e.to === "out");
    expect(commonEdgeValue(srcs, (e) => e.label, blankAsAbsent)).toEqual({ kind: "mixed" });
    expect(planEdgeFieldForAll(srcs, "label", (e) => e.label, blankAsAbsent, "x")).toHaveLength(1);
  });
});

describe("planEdgeReverse — 방향 반전 (#85)", () => {
  it("단일 엣지: 선택이 새 파생 id 를 따라간다, 픽스처 바이트는 `:` 컬럼을 지킨다", async () => {
    const s = await loaded();
    const src = M(s).edges.filter((e) => e.id === "user->vpn~0");
    const plan = planEdgeReverse(M(s), src)!;
    expect(plan).toEqual({ ops: [{ op: "edge.reverse", id: "user->vpn~0" }], selectId: "vpn->user~0" });
    expect(await s.dispatch(plan.ops)).toBe(true);
    expect(S(s).edges.some((e) => e.id === plan.selectId)).toBe(true);
    expect(s.getState().source).toContain('  - "vpn -> user          : access"\n');
    expect(diags(s)).toEqual([]);
  });

  it("평행 엣지 둘을 함께 뒤집으면 op 은 문서 뒤쪽부터 나간다 — 앞에서부터면 둘째 id 가 사라진다", async () => {
    const DOC = [
      "version: 1",
      "nodes:",
      "  - {id: a, position: {x: 0, y: 0}}",
      "  - {id: b, position: {x: 300, y: 0}}",
      "edges:",
      '  - "a -> b"',
      '  - "a -> b"',
      "",
    ].join("\n");
    const s = await loaded(DOC);
    const plan = planEdgeReverse(M(s), M(s).edges)!;
    expect(plan.ops).toEqual([
      { op: "edge.reverse", id: "a->b~1" },
      { op: "edge.reverse", id: "a->b~0" },
    ]);
    expect(plan.selectId).toBe("b->a~0");
    expect(await s.dispatch(plan.ops)).toBe(true);
    expect(M(s).edges.map((e) => e.id)).toEqual(["b->a~0", "b->a~1"]);
  });

  it("병합 엣지: sources 전부를 뒤집고, 선택은 다시 병합된 씬 엣지를 가리킨다", async () => {
    const s = await folded();
    const se = S(s).edges.find((e) => e.sources.length > 1)!;
    const srcs = se.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    const plan = planEdgeReverse(M(s), srcs)!;
    expect(plan.ops).toHaveLength(2);
    expect(await s.dispatch(plan.ops)).toBe(true);
    const after = S(s).edges.find((e) => e.id === plan.selectId);
    expect(after?.sources).toHaveLength(2);
    // 객체 표기 엣지의 `fromSide: top` 은 `toSide: top` 이 된다 — 반대 끝에 붙어 있어야 같은 모양이다.
    expect(s.getState().source).toContain("{from: out, to: a, kind: access, toSide: top}");
  });
});
