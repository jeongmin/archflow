/**
 * **patch undo 는 편집 직전 바이트로 되돌린다** — 백로그 #74.
 *
 * 역연산 op 은 값만 담고 표기·인용·키 자리를 모른다. 실측한 손실 셋을 여기서 직접 고정한다
 * (기존 테스트 여섯 곳은 그 손실을 `not.toBe` 로 고정하고 있었고 #74 로 뒤집혔다):
 *
 * | 실측 | 예전 손실 |
 * |---|---|
 * | `position: [280, 20]` 삭제→undo | `{x: 280, y: 20}` (컬렉션 표기) |
 * | `sublabel: 리버스 프록시` 삭제→undo | `"리버스 프록시"` (plain → 인용) |
 * | `layout` 삭제→undo | 원래 자리가 아니라 §10.2 정준 자리 |
 *
 * 셋 다 의미는 같고 진단 0건이라 **골든이 침묵했다** — 그래서 `source` 를 직접 비교하는 이 파일이
 * 유일한 오라클이다.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import { hashValue, type DocPatchOp } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = FIXTURE): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
  await store.load(src);
  await store.setActiveView(null);
  return store;
}

/** 편집 → undo 왕복이 바이트 동일한가. 편집이 실제로 소스를 바꿨는지도 함께 확인한다. */
async function roundTrip(store: EditorStore, ops: DocPatchOp[]): Promise<{ same: boolean; changed: boolean }> {
  const before = store.getState().source;
  const applied = await store.dispatch(ops);
  expect(applied).toBe(true);
  const changed = store.getState().source !== before;
  await store.undo();
  return { same: store.getState().source === before, changed };
}

describe("#74 손실 셋이 전부 닫혔다", () => {
  it("컬렉션 표기 — `position: [280, 20]` 을 지웠다 되돌리면 단축 표기가 살아 있다", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("position: [280, 20]");
    const r = await roundTrip(s, [{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
    expect(s.getState().source).toContain("position: [280, 20]");
    expect(s.getState().source).not.toContain("{x: 280, y: 20}");
  });

  it("스칼라 인용 — plain 으로 적힌 한글 값이 되돌아올 때 인용되지 않는다", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("sublabel: 리버스 프록시");
    const r = await roundTrip(s, [{ op: "node.set", id: "nginx", field: "sublabel", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
    expect(s.getState().source).not.toContain('"리버스 프록시"');
  });

  it("키 자리 — `layout` 이 §10.2 정준 자리가 아니라 **원래 자리**로 돌아온다", async () => {
    const s = await loaded();
    // 픽스처는 `layout` 을 `tags` **앞**에 손으로 적었다(정준 순서는 그 반대다).
    const before = s.getState().source;
    const layoutAt = before.indexOf("layout: {mode: row");
    const tagsAt = before.indexOf("tags: [svc]");
    expect(layoutAt).toBeLessThan(tagsAt);

    const r = await roundTrip(s, [{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
    const after = s.getState().source;
    expect(after.indexOf("layout: {mode: row")).toBeLessThan(after.indexOf("tags: [svc]"));
  });

  it("`tags` 삭제도 같다", async () => {
    const s = await loaded();
    const r = await roundTrip(s, [{ op: "node.set", id: "svcs", field: "tags", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
  });
});

describe("#74 op 배열 하나 = undo 하나 (R35) — 바이트까지", () => {
  it("여러 필드를 한 배열로 지우고 한 번 되돌리면 원문이다", async () => {
    const s = await loaded();
    const r = await roundTrip(s, [
      { op: "node.set", id: "nginx", field: "position", value: undefined },
      { op: "node.set", id: "nginx", field: "sublabel", value: undefined },
      { op: "node.set", id: "svcs", field: "layout", value: undefined },
    ]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
  });

  it("노드 서브트리를 지웠다 되돌려도 원문이다", async () => {
    const s = await loaded();
    const r = await roundTrip(s, [
      { op: "edge.remove", id: "sso->svcs~0" },
      { op: "edge.remove", id: "nginx->svcs~0" },
      { op: "edge.remove", id: "svcs->sso~0" },
      { op: "edge.remove", id: "svcs->rds~0" },
      { op: "edge.remove", id: "svcs->apigw~0" },
      { op: "node.remove", id: "svcs" },
    ]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
  });
});

describe("#74 undo/redo 왕복이 안정적이다", () => {
  it("undo → redo → undo 가 두 바이트열 사이를 왕복한다", async () => {
    const s = await loaded();
    const before = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    const edited = s.getState().source;
    expect(edited).not.toBe(before);

    await s.undo();
    expect(s.getState().source).toBe(before);
    await s.redo();
    expect(s.getState().source).toBe(edited); // 같은 텍스트에 같은 op → 같은 결과
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  it("여러 단계를 연속으로 되돌리면 각 단계의 바이트가 나온다", async () => {
    const s = await loaded();
    const s0 = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "nginx", field: "label", value: "A" }]);
    const s1 = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    const s2 = s.getState().source;
    expect(new Set([s0, s1, s2]).size).toBe(3);

    await s.undo();
    expect(s.getState().source).toBe(s1);
    await s.undo();
    expect(s.getState().source).toBe(s0);
  });

  it("dirty 가 함께 되돌아온다 — 되돌린 뒤에는 저장 상태다", async () => {
    const s = await loaded();
    expect(s.getState().dirty).toBe(false);
    await s.dispatch([{ op: "node.set", id: "nginx", field: "label", value: "A" }]);
    expect(s.getState().dirty).toBe(true);
    await s.undo();
    expect(s.getState().dirty).toBe(false);
  });
});

describe("#74 가 덤으로 닫은 것 — 앵커가 되살아난다", () => {
  /**
   * ADR 0006: 앵커된 값을 편집하면 io 가 별칭 자리를 **리터럴로 전개**한다(그것이 기본 정책이다).
   * 역연산 op 은 값만 아므로 그 전개를 되돌릴 수 없었다 — `*v` 가 리터럴로 굳은 채 남는다.
   * 소스 스냅샷은 텍스트를 되돌리므로 **별칭 표기까지** 살아난다.
   */
  const ANCHORED = [
    "version: 1",
    "nodes:",
    "  - {id: a, label: A, size: &sz {w: 200, h: 100}}",
    "  - {id: b, label: B, size: *sz}",
    "",
  ].join("\n");

  it("전개된 별칭이 undo 로 `*sz` 로 돌아온다", async () => {
    const s = await loaded(ANCHORED);
    const before = s.getState().source;
    expect(before).toContain("*sz");

    await s.dispatch([{ op: "node.set", id: "a", field: "size", value: { w: 300, h: 100 } }]);
    // 전개가 일어났다 — `b` 의 `*sz` 가 리터럴로 굳었다(또는 앵커가 사라졌다).
    expect(s.getState().source).not.toBe(before);

    await s.undo();
    expect(s.getState().source).toBe(before);
    expect(s.getState().source).toContain("*sz");
  });

  it("undo 가 앵커 공유 끊김을 **다시 알리지 않는다**", async () => {
    const s = await loaded(ANCHORED);
    await s.dispatch([{ op: "node.set", id: "a", field: "size", value: { w: 300, h: 100 } }]);
    const seqAfterEdit = s.getState().sharingBreak?.seq ?? 0;
    await s.undo();
    // 되돌리기는 공유를 끊는 편집이 아니다 — 같은 사건을 두 번 알리면 배너가 거짓말을 한다.
    expect(s.getState().sharingBreak?.seq ?? 0).toBe(seqAfterEdit);
  });
});

describe("#74 의미도 함께 복원된다 — 바이트만 맞추는 것이 아니다", () => {
  it("doc 해시가 편집 전과 같다", async () => {
    const s = await loaded();
    const before = hashValue(s.getState().doc);
    await s.dispatch([{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    expect(hashValue(s.getState().doc)).not.toBe(before);
    await s.undo();
    expect(hashValue(s.getState().doc)).toBe(before);
  });

  it("되돌린 뒤 진단이 0건이다 — 텍스트에서 doc 을 다시 유도하므로 어긋날 수 없다", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    await s.undo();
    expect(s.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.getState().scene).not.toBeNull();
  });
});
