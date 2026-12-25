/**
 * Command palette: 03-ux §6 (`Mod+K`). Mockup D: translucent scrim + modal at top center (w=560), a
 * result list with group headers (scrolls at a height of up to 12 rows), shortcut badges on the right,
 * bold matched characters, a hint line below.
 *
 * All decisions live in [[commandPalette]] (input parsing, ranking, search) and [[commands]] (command
 * list). This file only draws, takes keys and hands the selection to App.
 *
 * ## Keys
 *
 * While the input field has focus, **this box eats every key** (`stopPropagation`). If the canvas
 * shortcuts behind it received them, `Delete` would remove the selection and arrows would push nodes.
 * `Esc` is closed here directly because App's capture-phase arbiter yields to edit fields ([[escape]]
 * `yieldsToEditor`). So that it can close even if focus leaves the box, it registers on the overlay
 * stack with `useDismissable` (which also handles outside clicks).
 *
 * **Keys during Hangul composition are ignored.** If the `Enter` by which the IME commits a character
 * ran the command directly, typing `정렬` (Korean for "align") and pressing Enter would commit the
 * composition and execute at once, running the wrong first row (results lag one character during
 * composition). The same goes for arrows.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ACCENT, ELEVATION, INK, LINE, RADIUS, STATE, SURFACE } from "@archflow/core";
import type { NodeId, ResolvedModel, Scene } from "@archflow/core";
import {
  parseInput,
  rankCommands,
  searchNodes,
  searchViews,
  type NodeHit,
  type PaletteCommand,
  type RankedCommand,
  type ViewHit,
} from "../commandPalette.js";
import { displayShortcut, normalizeKey } from "../keys.js";
import { useDismissable } from "./useDismissable.js";

export interface CommandPaletteProps {
  /** Value to put in the input at first: used to open directly with `@` or `:`. */
  initialInput: string;
  commands: readonly PaletteCommand[];
  recent: readonly string[];
  model: ResolvedModel | null;
  scene: Scene | null;
  activeViewId: string | null;
  /** Run a command; the value if it went through an argument step. Closing the palette is App's job. */
  onRunCommand(cmd: PaletteCommand, arg?: number): void;
  onPickNode(id: NodeId): void;
  onPickView(id: string | null): void;
  onClose(): void;
}

type Row =
  | { kind: "header"; title: string }
  /**
   * `section` goes into the row key: with an empty query the same command appears **twice**, in `Recent`
   * and in its own group. A key from the command id alone makes the two collide, so React cannot remove
   * old rows, and the row stayed in the list after changing modes (measured in a real browser:
   * `Collapse all` at the top of the `@lambda` list).
   */
  | { kind: "command"; item: RankedCommand; section: string }
  | { kind: "node"; hit: NodeHit }
  | { kind: "view"; hit: ViewHit };

/** Row height: 12 rows is the list's maximum height (§6 *"scroll at up to 12 rows"*). */
const ROW_H = 30;
const MAX_ROWS = 12;

const HINT: Record<"command" | "node" | "view", string> = {
  command: "@ go to node · : switch view · ↑↓ choose · Enter run · Esc close",
  node: "Enter select and go · Backspace search commands · Esc close",
  view: "Enter switch view · Backspace search commands · Esc close",
};

/** Bold the matched characters. */
function highlight(text: string, indices: readonly number[]): ReactNode {
  if (indices.length === 0) return text;
  const set = new Set(indices);
  const out: ReactNode[] = [];
  let buf = "";
  let bold = false;
  const flush = (key: number): void => {
    if (buf === "") return;
    out.push(bold ? <b key={key} style={{ color: ACCENT.base }}>{buf}</b> : buf);
    buf = "";
  };
  for (let i = 0; i < text.length; i++) {
    const b = set.has(i);
    if (b !== bold) {
      flush(i);
      bold = b;
    }
    buf += text[i];
  }
  flush(text.length);
  return out;
}

/** Is it a key during IME composition? Enter and arrows then belong to the composer. */
const composing = (e: KeyboardEvent): boolean => e.nativeEvent.isComposing || e.keyCode === 229;

export function CommandPalette(props: CommandPaletteProps) {
  const { commands, recent, model, scene, activeViewId, onRunCommand, onPickNode, onPickView, onClose } = props;
  const [input, setInput] = useState(props.initialInput);
  const [active, setActive] = useState(0);
  /** Text that briefly replaces the hint line: the reason for a blocked command. */
  const [notice, setNotice] = useState<string | null>(null);
  /** Argument step (§6): the chosen command and the input value. */
  const [argStep, setArgStep] = useState<{ cmd: PaletteCommand; value: string; error: string | null } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useDismissable(true, box, onClose);

  const parsed = parseInput(input);
  const rows = useMemo<Row[]>(() => {
    if (parsed.mode === "node") return searchNodes(model, scene, parsed.query).map((hit) => ({ kind: "node", hit }));
    if (parsed.mode === "view") {
      return searchViews(model, activeViewId, parsed.query).map((hit) => ({ kind: "view", hit }));
    }
    return rankCommands(commands, parsed.query, recent).flatMap((s): Row[] => [
      { kind: "header", title: s.title },
      ...s.items.map((item): Row => ({ kind: "command", item, section: s.title })),
    ]);
  }, [parsed.mode, parsed.query, model, scene, activeViewId, commands, recent]);
  /** Positions within `rows` of the selectable rows. */
  const selectable = useMemo(() => rows.flatMap((r, i) => (r.kind === "header" ? [] : [i])), [rows]);
  const activeRow = selectable[Math.min(active, selectable.length - 1)];

  // Go to the first row when the query changes, so a leftover position does not point at an unrelated row
  // in the new list.
  useEffect(() => {
    setActive(0);
    setNotice(null);
  }, [input]);

  // Keep the selected row visible in the list. For the first row, scroll to the very top so the group
  // header above shows too.
  useEffect(() => {
    const list = listRef.current;
    if (list === null || activeRow === undefined) return;
    if (active === 0) {
      list.scrollTop = 0;
      return;
    }
    list.querySelector<HTMLElement>(`[data-row="${activeRow}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, activeRow]);

  const choose = (rowIndex: number | undefined): void => {
    if (rowIndex === undefined) return;
    const row = rows[rowIndex];
    if (row === undefined || row.kind === "header") return;
    if (row.kind === "node") return onPickNode(row.hit.id);
    if (row.kind === "view") return onPickView(row.hit.id);
    const cmd = row.item.cmd;
    if (cmd.disabled !== null) {
      setNotice(cmd.disabled);
      return;
    }
    if (cmd.arg !== undefined) {
      setArgStep({ cmd, value: cmd.arg.initial, error: null });
      return;
    }
    onRunCommand(cmd);
  };

  const submitArg = (): void => {
    if (argStep === null || argStep.cmd.arg === undefined) return;
    const r = argStep.cmd.arg.parse(argStep.value);
    if (!r.ok) {
      setArgStep({ ...argStep, error: r.message });
      return;
    }
    onRunCommand(argStep.cmd, r.value);
  };

  // Moving into or out of the argument step changes the input: focus the new field and select the whole
  // value (ready to overwrite).
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [argStep?.cmd]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // So the canvas shortcuts behind do not receive it: header comment above.
    e.stopPropagation();
    if (composing(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && normalizeKey(e.key, e.code) === "k") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      // In the argument step go back one step, so a wrong pick does not require reopening the palette.
      if (argStep !== null) setArgStep(null);
      else onClose();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault(); // Nowhere to go: keep focus from leaking to the canvas behind
      return;
    }
    if (argStep !== null) {
      if (e.key === "Enter") {
        e.preventDefault();
        submitArg();
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = selectable.length;
      if (n === 0) return;
      setActive((cur) => (Math.min(cur, n - 1) + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
      setNotice(null);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      choose(activeRow);
    }
  };

  const mode = parsed.mode;
  const empty =
    mode === "node" ? "No matching nodes" : mode === "view" ? "No matching views" : "No matching commands";

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 40, background: SURFACE.scrim, display: "flex", justifyContent: "center" }}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onKeyDown}
        style={{
          marginTop: "12vh",
          alignSelf: "flex-start",
          width: "min(560px, calc(100vw - 48px))",
          background: SURFACE.panel,
          color: INK.strong,
          border: `1px solid ${LINE.border}`,
          borderRadius: RADIUS.lg,
          boxShadow: ELEVATION.high,
          overflow: "hidden",
          fontSize: 13,
        }}
      >
        {argStep === null ? (
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search commands (@ nodes, : views)"
            aria-label="Search commands"
            aria-controls="af-palette-list"
            aria-activedescendant={activeRow === undefined ? undefined : `af-palette-row-${activeRow}`}
            spellCheck={false}
            autoComplete="off"
            style={inputStyle}
          />
        ) : (
          <div>
            <div style={{ padding: "10px 14px 0", color: INK.muted, fontSize: 12 }}>
              {argStep.cmd.title.replace(/…$/, "")} — {argStep.cmd.arg?.prompt}
            </div>
            <input
              ref={inputRef}
              value={argStep.value}
              onChange={(e) => setArgStep({ ...argStep, value: e.target.value, error: null })}
              aria-label={argStep.cmd.arg?.prompt}
              inputMode="numeric"
              spellCheck={false}
              autoComplete="off"
              style={inputStyle}
            />
          </div>
        )}

        {argStep === null && (
          <div
            id="af-palette-list"
            ref={listRef}
            role="listbox"
            aria-label="Results"
            style={{ maxHeight: ROW_H * MAX_ROWS, overflowY: "auto", borderTop: `1px solid ${LINE.hairline}`, padding: "4px 0" }}
          >
            {selectable.length === 0 && <div style={{ padding: "10px 14px", color: INK.muted }}>{empty}</div>}
            {rows.map((row, i) =>
              row.kind === "header" ? (
                <div
                  key={`h:${row.title}`}
                  role="presentation"
                  style={{ padding: "6px 14px 2px", fontSize: 11, color: INK.muted, fontWeight: 600 }}
                >
                  {row.title}
                </div>
              ) : (
                <div
                  key={rowKey(row)}
                  id={`af-palette-row-${i}`}
                  data-row={i}
                  role="option"
                  aria-selected={i === activeRow}
                  aria-disabled={row.kind === "command" && row.item.cmd.disabled !== null ? true : undefined}
                  onMouseMove={() => {
                    const at = selectable.indexOf(i);
                    if (at !== active) setActive(at);
                  }}
                  // Pressing the pointer does not steal focus from the input, so keyboard use can continue.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(i)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minHeight: ROW_H,
                    boxSizing: "border-box",
                    padding: "4px 14px",
                    cursor: "pointer",
                    background: i === activeRow ? ACCENT.wash : "transparent",
                    boxShadow: i === activeRow ? `inset 2px 0 0 ${ACCENT.base}` : "none",
                  }}
                >
                  {renderRow(row)}
                </div>
              ),
            )}
          </div>
        )}

        <div
          role="status"
          style={{
            borderTop: `1px solid ${LINE.hairline}`,
            padding: "6px 14px",
            fontSize: 11,
            color: argStep?.error != null || notice !== null ? STATE.warn.text : INK.muted,
            background: SURFACE.raised,
          }}
        >
          {argStep !== null ? (argStep.error ?? "Enter run · Esc back") : (notice ?? HINT[mode])}
        </div>
      </div>
    </div>
  );
}

const inputStyle = {
  width: "100%",
  boxSizing: "border-box",
  border: "none",
  outline: "none",
  padding: "12px 14px",
  fontSize: 15,
  background: "transparent",
  color: INK.strong,
  fontFamily: "inherit",
} as const;

function rowKey(row: Exclude<Row, { kind: "header" }>): string {
  if (row.kind === "command") return `c:${row.section}:${row.item.cmd.id}`;
  if (row.kind === "node") return `n:${row.hit.id}`;
  return `v:${row.hit.id ?? ""}`;
}

const muted = { color: INK.muted, fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

const FIELD_LABEL: Record<NodeHit["field"], string> = {
  label: "",
  id: "id",
  sublabel: "Sublabel",
  endpoint: "Endpoint",
  tag: "Tag",
};

function renderRow(row: Exclude<Row, { kind: "header" }>): ReactNode {
  if (row.kind === "command") {
    const { cmd, indices } = row.item;
    const off = cmd.disabled !== null;
    return (
      <>
        <span style={{ color: off ? INK.faint : INK.strong, flex: "none" }}>{highlight(cmd.title, indices)}</span>
        {cmd.state !== undefined && <span style={muted}>({cmd.state})</span>}
        <span style={{ flex: 1 }} />
        {cmd.shortcut !== undefined && (
          <kbd
            style={{
              fontFamily: "inherit",
              fontSize: 11,
              color: INK.muted,
              background: SURFACE.sunken,
              border: `1px solid ${LINE.hairline}`,
              borderRadius: RADIUS.sm,
              padding: "1px 6px",
              whiteSpace: "nowrap",
            }}
          >
            {displayShortcut(cmd.shortcut)}
          </kbd>
        )}
      </>
    );
  }
  if (row.kind === "node") {
    const h = row.hit;
    return (
      <>
        <span style={{ flex: "none", color: h.hidden ? INK.muted : INK.strong }}>{highlight(h.label, h.indices)}</span>
        {h.label !== h.id && <span style={{ ...muted, flex: "none" }}>({h.id})</span>}
        {h.field !== "label" && h.field !== "id" && (
          <span style={{ ...muted, flex: "none" }}>
            {FIELD_LABEL[h.field]}: {h.matched}
          </span>
        )}
        {h.hidden && <span style={{ ...muted, flex: "none", fontSize: 11 }}>· not visible</span>}
        <span style={{ flex: 1 }} />
        <span style={{ ...muted, maxWidth: 220 }} title={h.parentPath}>
          {h.parentPath}
        </span>
      </>
    );
  }
  const v = row.hit;
  return (
    <>
      <span>{highlight(v.label, v.indices)}</span>
      {v.id !== null && v.id !== v.label && <span style={muted}>({v.id})</span>}
      <span style={{ flex: 1 }} />
      {v.active && <span style={muted}>Current</span>}
    </>
  );
}
