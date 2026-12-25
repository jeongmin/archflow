/**
 * `Esc` priority chain (§3.3, #77): **the order is the contract.**
 *
 * This defect first arose because "the priority was scattered across if-else inside listeners and
 * nobody honored it", so here each pair is checked to confirm that every step **shadows the steps
 * below it**.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  closeTopOverlay,
  escapeStep,
  overlayCount,
  pushOverlay,
  resetOverlaysForTest,
  yieldsToEditor,
  type EscapeState,
} from "./escape.js";

/** The bottom state, with nothing to consume. */
const IDLE: EscapeState = { overlays: 0, connect: "off", selection: 0, inContext: false, focusMode: false };

describe("escapeStep: exactly one step", () => {
  it("consumes nothing in the bottom state", () => {
    expect(escapeStep(IDLE)).toBe("none");
  });

  it("① the overlay comes first: it wins even with everything else on", () => {
    expect(
      escapeStep({ overlays: 1, connect: "armed", selection: 3, inContext: true, focusMode: true }),
    ).toBe("overlay");
  });

  it("the connect tool is step 2: with a source set, only the source is canceled", () => {
    expect(escapeStep({ ...IDLE, connect: "armed" })).toBe("connect-source");
    expect(escapeStep({ ...IDLE, connect: "idle" })).toBe("connect-off");
  });

  it("the mode comes before clearing the selection", () => {
    expect(escapeStep({ ...IDLE, connect: "idle", selection: 2 })).toBe("connect-off");
  });

  it("③ clearing the selection comes before ④ leaving the context: the core of 'one at a time'", () => {
    expect(escapeStep({ ...IDLE, selection: 1, inContext: true })).toBe("deselect");
  });

  it("leaves the context once the selection is empty", () => {
    expect(escapeStep({ ...IDLE, selection: 0, inContext: true })).toBe("exit-context");
  });

  it("⑤ focus mode is last: a remaining context goes first", () => {
    expect(escapeStep({ ...IDLE, inContext: true, focusMode: true })).toBe("exit-context");
    expect(escapeStep({ ...IDLE, focusMode: true })).toBe("exit-focus");
  });

  it("two presses, two steps: clear the selection, then leave the context (real browser scenario)", () => {
    const s1: EscapeState = { ...IDLE, selection: 4, inContext: true };
    expect(escapeStep(s1)).toBe("deselect");
    const s2: EscapeState = { ...s1, selection: 0 };
    expect(escapeStep(s2)).toBe("exit-context");
    const s3: EscapeState = { ...s2, inContext: false };
    expect(escapeStep(s3)).toBe("none");
  });

  it("**regression lock**: does not turn off the connect tool while an overlay is open", () => {
    // This is the bug in #77: pressing Esc with `Layout ▾` open closed the menu and turned the tool off too.
    expect(escapeStep({ ...IDLE, overlays: 1, connect: "idle" })).toBe("overlay");
  });
});

describe("overlay stack: LIFO", () => {
  beforeEach(resetOverlaysForTest);

  it("register and unregister keep the count right", () => {
    expect(overlayCount()).toBe(0);
    const off1 = pushOverlay(() => {});
    const off2 = pushOverlay(() => {});
    expect(overlayCount()).toBe(2);
    off1();
    expect(overlayCount()).toBe(1);
    off2();
    expect(overlayCount()).toBe(0);
  });

  it("the one opened later closes first", () => {
    const closed: string[] = [];
    pushOverlay(() => closed.push("first"));
    pushOverlay(() => closed.push("second"));
    expect(closeTopOverlay()).toBe(true);
    expect(closed).toEqual(["second"]);
  });

  it("closing leaves the registration: unregistering is the owner's job (useEffect cleanup)", () => {
    // The close callback calls setState, and the resulting effect cleanup unregisters. Removing it here
    // too would make the cleanup try to remove something already gone and shift the indexes.
    pushOverlay(() => {});
    closeTopOverlay();
    expect(overlayCount()).toBe(1);
  });

  it("closing on an empty stack returns false and does not throw", () => {
    expect(closeTopOverlay()).toBe(false);
  });

  it("calling the unregister function twice does not remove someone else's registration", () => {
    const off1 = pushOverlay(() => {});
    off1();
    const off2 = pushOverlay(() => {});
    off1(); // already gone: must be harmless
    expect(overlayCount()).toBe(1);
    off2();
    expect(overlayCount()).toBe(0);
  });
});

describe("yieldsToEditor: ② belongs to the editing surface", () => {
  const el = (tag: string, editable = false): EventTarget =>
    ({ tagName: tag, isContentEditable: editable }) as unknown as EventTarget;

  it("yields to input-like elements", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) expect(yieldsToEditor(el(tag))).toBe(true);
  });

  it("yields to contenteditable too (CodeMirror in the source panel)", () => {
    expect(yieldsToEditor(el("DIV", true))).toBe(true);
  });

  it("does not yield to ordinary elements", () => {
    expect(yieldsToEditor(el("DIV"))).toBe(false);
    expect(yieldsToEditor(el("BUTTON"))).toBe(false);
  });

  it("does not throw on null or odd targets", () => {
    expect(yieldsToEditor(null)).toBe(false);
    expect(yieldsToEditor({} as EventTarget)).toBe(false);
  });
});
