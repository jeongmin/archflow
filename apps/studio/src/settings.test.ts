import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, getSettings, gridStep, parseSettings, setSettings, subscribeSettings } from "./settings.js";

afterEach(() => setSettings(DEFAULT_SETTINGS));

describe("parseSettings", () => {
  it("저장값이 없거나 JSON 이 아니면 기본값이다", () => {
    for (const raw of [null, "", "{", "null", "3", "[]"]) expect(parseSettings(raw), String(raw)).toEqual(DEFAULT_SETTINGS);
  });

  it("기본값은 스펙을 따른다 — 스냅 8px 켬, 자동 저장·카메라 동기화 끔", () => {
    expect(DEFAULT_SETTINGS).toEqual({ snap: true, snapStep: 8, autoSave: false, cameraSync: false });
  });

  it("손상된 항목만 기본값으로 바꾸고 나머지는 지킨다", () => {
    expect(parseSettings('{"snap":"no","snapStep":7,"autoSave":true,"cameraSync":true}')).toEqual({
      snap: true,
      snapStep: 8,
      autoSave: true,
      cameraSync: true,
    });
  });
});

describe("설정 스토어", () => {
  it("바뀐 때만 새 참조를 만들고 통지한다 (useSyncExternalStore 계약)", () => {
    const before = getSettings();
    const seen = vi.fn();
    const off = subscribeSettings(seen);
    setSettings({ snap: true });
    expect(getSettings()).toBe(before);
    expect(seen).not.toHaveBeenCalled();
    setSettings({ autoSave: true });
    expect(getSettings()).not.toBe(before);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it("스냅을 껐다 켜도 간격을 기억한다", () => {
    setSettings({ snapStep: 16 });
    setSettings({ snap: false });
    expect(gridStep()).toBe(1);
    setSettings({ snap: true });
    expect(gridStep()).toBe(16);
  });
});
