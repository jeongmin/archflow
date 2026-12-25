/**
 * 저장과 파일 감시가 함께 돌 때 — 03-ux §2.3(에코 무시) · §7.2(자동 저장) · R32.
 *
 * 여기 있는 것은 전부 **조용히 편집을 잃는** 경로다. 자동 저장이 켜지면 저장이 2초마다 일어나므로
 * 사람이 `Mod+S` 를 누르던 때의 드문 경합이 일상이 된다.
 */
import { describe, expect, it } from "vitest";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

const SRC = "version: 1\nnodes:\n  - {id: a}\n  - {id: b}\n";
const label = (id: string, value: string) => ({ op: "node.set", id, field: "label", value }) as const;

async function open(raw = SRC): Promise<{ store: EditorStore; port: MemoryFilePort; disk(): Promise<string> }> {
  const port = new MemoryFilePort("t.arch.yaml", raw);
  const store = createEditorStore(port);
  await store.load(raw);
  return { store, port, disk: async () => (await port.read()).content };
}

/** 쓰기를 손으로 끝내는 포트 — 저장이 진행되는 **동안**을 만든다. */
function holdWrites(port: MemoryFilePort): { release(): void; pending(): number } {
  const write = port.write.bind(port);
  const gates: (() => void)[] = [];
  port.write = (content) => new Promise<void>((go) => gates.push(go)).then(() => write(content));
  return { release: () => gates.shift()!(), pending: () => gates.length };
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("§2.3 에코 무시", () => {
  it("내가 저장한 내용이 감시로 돌아와도 히스토리와 다시 실행이 그대로다", async () => {
    for (const raw of [SRC, SRC.replace(/\n/g, "\r\n")]) {
      const { store, disk } = await open(raw);
      await store.dispatch(label("a", "A"));
      await store.dispatch(label("b", "B"));
      await store.undo();
      await store.save();
      await store.externalChange(await disk());
      expect(store.getState().canRedo).toBe(true);
      await store.undo(); // 리로드가 아니라 내 편집이 되돌아간다
      expect(store.getState().conflict).toBeNull();
      expect(store.getState().source).toBe(SRC);
    }
  });

  it("저장 뒤 더 고친 상태에서 에코가 와도 충돌이 아니다", async () => {
    const { store, disk } = await open();
    await store.dispatch(label("a", "A"));
    await store.save();
    await store.dispatch(label("b", "B"));
    await store.externalChange(await disk());
    expect(store.getState().conflict).toBeNull();
    expect(store.getState().source).toContain("label: B");
  });

  it("쓰기가 실패하면 그 내용은 디스크에 없다 — 같은 내용이 외부에서 오면 받아들인다", async () => {
    const { store, port } = await open();
    await store.dispatch(label("a", "A"));
    const mine = store.getState().source;
    port.write = () => Promise.reject(new Error("디스크 실패"));
    await expect(store.save()).rejects.toThrow("디스크 실패");
    expect(store.getState().dirty).toBe(true);
    await store.externalChange(mine);
    expect(store.getState().conflict).not.toBeNull();
  });
});

describe("저장하는 동안의 편집", () => {
  it("쓰는 사이에 고친 것은 저장된 것으로 치지 않는다", async () => {
    const { store, port, disk } = await open();
    const gate = holdWrites(port);
    await store.dispatch(label("a", "A"));
    const saving = store.save();
    await tick();
    await store.dispatch(label("b", "B"));
    gate.release();
    await saving;
    expect(await disk()).not.toContain("label: B");
    expect(store.getState().dirty).toBe(true);
  });

  it("겹친 저장은 순서대로 쓴다 — 마지막 내용이 디스크에 남는다", async () => {
    const { store, port, disk } = await open();
    const gate = holdWrites(port);
    await store.dispatch(label("a", "A"));
    const first = store.save();
    await tick();
    await store.dispatch(label("b", "B"));
    const second = store.save();
    await tick();
    expect(gate.pending()).toBe(1); // 둘째는 첫째를 기다린다
    gate.release();
    await first;
    await tick();
    gate.release();
    await second;
    expect(await disk()).toBe(store.getState().source);
    expect(store.getState().dirty).toBe(false);
  });
});

describe("autoSave (§7.2)", () => {
  it("dirty 면 쓰고, 아니면 아무것도 하지 않는다", async () => {
    const { store, disk } = await open();
    expect(store.getState().autoSaveReady).toBe(false);
    expect(await store.autoSave()).toBe("skipped");
    await store.dispatch(label("a", "A"));
    expect(store.getState().autoSaveReady).toBe(true);
    expect(await store.autoSave()).toBe("saved");
    expect(await disk()).toContain("label: A");
  });

  it("감시가 아직 못 본 외부 변경을 덮어쓰지 않고 충돌로 넘긴다", async () => {
    const { store, port, disk } = await open();
    await store.dispatch(label("a", "A"));
    const agent = SRC.replace("{id: b}", "{id: b, label: 에이전트}");
    port.externalWrite(agent);
    expect(await store.autoSave()).toBe("external");
    expect(await disk()).toBe(agent);
    expect(store.getState().conflict).not.toBeNull();
    expect(store.getState().autoSaveReady).toBe(false); // 배너가 떠 있는 동안 멈춘다
    expect(await store.autoSave()).toBe("skipped");

    await store.resolveConflict("mine"); // 사용자가 정하면 이어진다
    expect(await store.autoSave()).toBe("saved");
    expect(await disk()).toContain("label: A");
  });

  it("R32: 리로드를 되돌리면 멈추고, 내 변경을 유지하기로 하면 다시 돈다", async () => {
    const { store, port } = await open();
    const agent = SRC.replace("{id: b}", "{id: b, label: 에이전트}");
    port.externalWrite(agent);
    await store.externalChange(agent);
    await store.undo();
    expect(store.getState().autoSaveSuspended).toBe(true);
    expect(await store.autoSave()).toBe("skipped");
    await store.resolveConflict("mine");
    expect(store.getState().autoSaveSuspended).toBe(false);
    expect(await store.autoSave()).toBe("saved");
  });

  it("소스 패널에 미커밋 후보가 있으면 쓰지 않는다 — 써도 dirty 가 안 풀려 끝없이 되풀이된다", async () => {
    const { store } = await open();
    store.setEditingCandidate(true);
    expect(store.getState().dirty).toBe(true);
    expect(store.getState().autoSaveReady).toBe(false);
  });

  it("문서에 새 오류가 있으면 쓰지 않는다 (#55 와 같은 규칙)", async () => {
    const { store, disk } = await open(`${SRC}edges:\n  - "a -> b"\n`);
    const before = await disk();
    await store.dispatch({ op: "node.remove", id: "b" });
    expect(await store.autoSave()).toBe("refused");
    expect(await disk()).toBe(before);
  });
});

describe("R32 좌표만 병합", () => {
  it("병합 결과는 아직 디스크에 없다 — 저장 안 됨으로 보이고 저장하면 좌표가 남는다", async () => {
    const { store, port, disk } = await open();
    await store.dispatch({ op: "node.set", id: "a", field: "position", value: { x: 40, y: 40 } });
    const agent = SRC.replace("{id: b}", "{id: b, label: 에이전트}");
    port.externalWrite(agent);
    await store.externalChange(agent);
    await store.resolveConflict("coords");
    expect(store.getState().dirty).toBe(true);
    await store.undo();
    await store.redo();
    expect(store.getState().dirty).toBe(true);
    expect(await store.autoSave()).toBe("saved");
    expect(await disk()).toContain("에이전트");
    expect(await disk()).toContain("x: 40");
  });
});
