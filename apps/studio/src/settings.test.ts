import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, getSettings, gridStep, parseSettings, setSettings, subscribeSettings } from "./settings.js";

afterEach(() => setSettings(DEFAULT_SETTINGS));

describe("parseSettings", () => {
  it("gives the defaults when there is no stored value or it is not JSON", () => {
    for (const raw of [null, "", "{", "null", "3", "[]"]) expect(parseSettings(raw), String(raw)).toEqual(DEFAULT_SETTINGS);
  });

  it("the defaults follow the spec: snap 8px on, autosave and camera sync off", () => {
    expect(DEFAULT_SETTINGS).toEqual({ snap: true, snapStep: 8, autoSave: false, cameraSync: false });
  });

  it("replaces only corrupted items with defaults and keeps the rest", () => {
    expect(parseSettings('{"snap":"no","snapStep":7,"autoSave":true,"cameraSync":true}')).toEqual({
      snap: true,
      snapStep: 8,
      autoSave: true,
      cameraSync: true,
    });
  });
});

describe("settings store", () => {
  it("creates a new reference and notifies only on change (useSyncExternalStore contract)", () => {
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

  it("remembers the spacing across turning snap off and on", () => {
    setSettings({ snapStep: 16 });
    setSettings({ snap: false });
    expect(gridStep()).toBe(1);
    setSettings({ snap: true });
    expect(gridStep()).toBe(16);
  });
});
