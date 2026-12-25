import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_SAVE_IDLE_MS, createAutoSaver } from "./autoSave.js";
import type { AutoSaveResult } from "./store/editorStore.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(result: () => Promise<AutoSaveResult> = () => Promise.resolve("saved")) {
  const autoSave = vi.fn(result);
  const onFail = vi.fn();
  const saver = createAutoSaver(onFail);
  const target = { autoSave };
  const update = (source: string, over: { enabled?: boolean; ready?: boolean } = {}): void =>
    saver.update({ enabled: true, ready: true, source, target, ...over });
  return { saver, autoSave, onFail, update };
}

const idle = (ms = AUTO_SAVE_IDLE_MS): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe("createAutoSaver (§7.2)", () => {
  it("소스가 2초 동안 그대로면 한 번 저장한다", async () => {
    const t = setup();
    t.update("a");
    await idle(AUTO_SAVE_IDLE_MS - 1);
    expect(t.autoSave).not.toHaveBeenCalled();
    await idle(1);
    expect(t.autoSave).toHaveBeenCalledTimes(1);
  });

  it("고칠 때마다 시계가 다시 돈다 — 소스와 무관한 갱신은 시계를 건드리지 않는다", async () => {
    const t = setup();
    t.update("a");
    await idle(1500);
    t.update("b"); // 편집 → 다시 2초
    await idle(1500);
    expect(t.autoSave).not.toHaveBeenCalled();
    t.update("b"); // 선택·뷰 전환 같은 갱신
    await idle(500);
    expect(t.autoSave).toHaveBeenCalledTimes(1);
  });

  it("꺼져 있거나 저장할 수 없는 상태면 걸어 둔 시계도 멈춘다", async () => {
    const t = setup();
    t.update("a", { enabled: false });
    t.update("a");
    t.update("a", { ready: false }); // 충돌 배너가 떴다
    await idle(AUTO_SAVE_IDLE_MS * 2);
    expect(t.autoSave).not.toHaveBeenCalled();
  });

  it("쓰지 못한 소스는 되풀이해 시도하지 않고, 고치면 다시 시도한다", async () => {
    const t = setup(() => Promise.reject(new Error("권한 없음")));
    t.update("a");
    await idle();
    expect(t.onFail).toHaveBeenCalledTimes(1);
    t.update("a");
    await idle(AUTO_SAVE_IDLE_MS * 3);
    expect(t.autoSave).toHaveBeenCalledTimes(1);
    t.update("b");
    await idle();
    expect(t.autoSave).toHaveBeenCalledTimes(2);
  });

  it("문서 오류로 거부되면 실패 알림 없이 멈춘다 — 사유는 진단이 이미 말한다", async () => {
    const t = setup(() => Promise.resolve("refused"));
    t.update("a");
    await idle();
    t.update("a");
    await idle(AUTO_SAVE_IDLE_MS * 3);
    expect(t.autoSave).toHaveBeenCalledTimes(1);
    expect(t.onFail).not.toHaveBeenCalled();
  });

  it("껐다 켜면 실패했던 소스도 다시 시도한다", async () => {
    const t = setup(() => Promise.reject(new Error("권한 없음")));
    t.update("a");
    await idle();
    t.update("a", { enabled: false });
    t.update("a");
    await idle();
    expect(t.autoSave).toHaveBeenCalledTimes(2);
  });

  it("저장했던 소스로 되돌아와도 저장한다 (A → B → A)", async () => {
    const t = setup();
    for (const s of ["a", "b", "a"]) {
      t.update(s);
      await idle();
      t.update(s, { ready: false }); // 저장되어 dirty 가 풀렸다
    }
    expect(t.autoSave).toHaveBeenCalledTimes(3);
  });
});
