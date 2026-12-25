/**
 * Browser surface of unsaved work (§7.2): the tab title text.
 *
 * The `beforeunload` guard itself cannot be unit tested because this repo has no DOM test environment
 * (vitest `environment: "node"`): check it in a real browser and record the result in
 * IMPLEMENTATION_STATUS. The text is pure, so it is pinned here.
 */
import { describe, expect, it } from "vitest";
import { documentTitle } from "./unsaved.js";

describe("documentTitle", () => {
  it("file name + app name when clean", () => {
    expect(documentTitle("platform.arch.yaml", false)).toBe("platform.arch.yaml — archflow");
  });

  it("a dot at the very front when dirty: the last spot to be cut off even in a narrow tab", () => {
    expect(documentTitle("platform.arch.yaml", true)).toBe("● platform.arch.yaml — archflow");
  });

  it("leaves no debris when the file name is empty", () => {
    expect(documentTitle("", false)).toBe("archflow");
    expect(documentTitle("", true)).toBe("● archflow");
    expect(documentTitle("   ", true)).toBe("● archflow"); // a whitespace-only name counts as empty
  });

  it("the file name goes in as is, with the extension kept", () => {
    // The top bar shows the same name as is, so the two places must not diverge.
    expect(documentTitle("a.arch.yml", true)).toContain("a.arch.yml");
  });
});
