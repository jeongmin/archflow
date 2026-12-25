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
  it("saves once when the source stays unchanged for 2 seconds", async () => {
    const t = setup();
    t.update("a");
    await idle(AUTO_SAVE_IDLE_MS - 1);
    expect(t.autoSave).not.toHaveBeenCalled();
    await idle(1);
    expect(t.autoSave).toHaveBeenCalledTimes(1);
  });

  it("restarts the clock on every edit, and updates unrelated to the source leave the clock alone", async () => {
    const t = setup();
    t.update("a");
    await idle(1500);
    t.update("b"); // Edit → another 2 seconds
    await idle(1500);
    expect(t.autoSave).not.toHaveBeenCalled();
    t.update("b"); // Updates such as selection or view switching
    await idle(500);
    expect(t.autoSave).toHaveBeenCalledTimes(1);
  });

  it("stops a pending clock too when autosave is off or saving is not possible", async () => {
    const t = setup();
    t.update("a", { enabled: false });
    t.update("a");
    t.update("a", { ready: false }); // The conflict banner appeared
    await idle(AUTO_SAVE_IDLE_MS * 2);
    expect(t.autoSave).not.toHaveBeenCalled();
  });

  it("does not retry a source that failed to write, and retries once it is edited", async () => {
    const t = setup(() => Promise.reject(new Error("permission denied")));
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

  it("stops without a failure notice when rejected for document errors, since diagnostics give the reason", async () => {
    const t = setup(() => Promise.resolve("refused"));
    t.update("a");
    await idle();
    t.update("a");
    await idle(AUTO_SAVE_IDLE_MS * 3);
    expect(t.autoSave).toHaveBeenCalledTimes(1);
    expect(t.onFail).not.toHaveBeenCalled();
  });

  it("retries the failed source too after being turned off and on", async () => {
    const t = setup(() => Promise.reject(new Error("permission denied")));
    t.update("a");
    await idle();
    t.update("a", { enabled: false });
    t.update("a");
    await idle();
    expect(t.autoSave).toHaveBeenCalledTimes(2);
  });

  it("saves even when the source returns to a previously saved one (A → B → A)", async () => {
    const t = setup();
    for (const s of ["a", "b", "a"]) {
      t.update(s);
      await idle();
      t.update(s, { ready: false }); // It was saved and dirty was cleared
    }
    expect(t.autoSave).toHaveBeenCalledTimes(3);
  });
});
