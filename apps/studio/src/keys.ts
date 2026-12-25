/**
 * Shared keyboard shortcut code: key detection independent of input source and keyboard layout.
 *
 * Moved out of `panels.ts`. With one more single-letter shortcut (§8.1 `E`), the same trap could be
 * hit twice: this is not a detail of panel toggles but **a premise of every bare-key shortcut**.
 */

/**
 * Maps `e.key` back to a form independent of layout and input source.
 *
 * With a Korean input source on, the physical backslash key arrives as **`₩`** (macOS 2-set) and
 * letter keys arrive as **jamo** (`ㄷ` and so on), so both `Mod+\` and `E` die silently. `e.code` is
 * the **physical key** and independent of layout, so fall back to it when `e.key` is not a shape we
 * know.
 *
 * **Digits are in the same class** (backlog #79): `Shift+1` arrives as `e.key === "!"` on US layouts,
 * and on AZERTY `Digit1` is `&` even without modifiers. Map `Digit([0-9])` back to the digit so camera
 * shortcuts are layout independent. It is checked **before** the letter branch: the two regexes do
 * not overlap, so order does not change behavior; the placement just shows the reader that there are
 * two code-based branches side by side.
 */
export function normalizeKey(key: string, code: string): string {
  const lower = key.toLowerCase();
  if (/^[a-z\\]$/.test(lower)) return lower; // Already a known shape (Latin letter or backslash)
  if (code === "Backslash") return "\\";
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit !== null) return digit[1]!;
  const letter = /^Key([A-Z])$/.exec(code);
  return letter === null ? lower : letter[1]!.toLowerCase();
}

/**
 * Should this `Mod+key` be **yielded to the editing surface**? (backlog #66)
 *
 * ## There were two rules here, and one was too broad
 *
 * The old rule:
 * - `INPUT`/`TEXTAREA` → **yield everything** (early return on the first line of the handler)
 * - `contenteditable` → yield `z`, `a`, `g` **only**
 *
 * The first is too broad. Measured: with focus in the inspector label field, pressing `Mod+S` is
 * **not handled** by the app (`defaultPrevented: false`, the document stays dirty), so for a real
 * user the **browser's save page dialog** opens at that moment. That is exactly the trap the comment
 * on the contenteditable branch had warned about, *"passing everything through makes Cmd+S open the
 * browser's 'save page' dialog instead of saving the store while the editor has focus"*, but the
 * lesson was not applied to input fields.
 *
 * So the decision is made **by key, not by kind of surface**: pass through only what the editor
 * legitimately owns:
 * - `z` (undo), `Shift+Z` (redo): undoing typing is not undoing the document
 * - `a` (select all): you cannot edit if you cannot select text
 * - `g` (group): the document **structure** must not change while typing
 *
 * The rest (`s` save, panel toggles, `.` collapse) are **global**. Save must mean save wherever you
 * press it.
 *
 * The `data-af-locked` exception stays: when the source panel is locked, CM is readOnly and does not
 * handle undo, so yielding would make `Mod+Z` a **dead key**. Then store undo is the only meaning.
 */
export function modKeyBelongsToEditor(target: EventTarget | null, key: string): boolean {
  const el = target as HTMLElement | null;
  if (el === null || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  const editable = tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable === true;
  if (!editable) return false;
  if (key !== "z" && key !== "a" && key !== "g") return false;
  // `z` in a locked source panel is not passed through: CM cannot handle it, so it would be a dead key.
  if (key === "z" && el.isContentEditable === true && el.closest?.("[data-af-locked]") != null) return false;
  return true;
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Turns shortcut notation (`Mod+Shift+Z`) into **this computer's key names**: `⌘`, `⌥` on macOS,
 * `Ctrl` elsewhere. Shared by the cheat sheet and the command palette shortcut badges (with two
 * copies, only one gets fixed).
 */
export function displayShortcut(keys: string, mac = IS_MAC): string {
  return mac ? keys.replaceAll("Mod", "⌘").replaceAll("Alt", "⌥") : keys.replaceAll("Mod", "Ctrl");
}
