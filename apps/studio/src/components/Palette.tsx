/**
 * Left palette: the entry point for creating nodes (03-ux §1.1 w=248, §1.3 two tabs).
 *
 * Without it, the only way to add a node was **to type the source by hand**. The canvas had no
 * creation entry point at all.
 *
 * Present now: tab A `Basic` section, the **connect tool** pinned at the bottom (§8.1), and tab B
 * **outline** (tree + reparenting DnD + edge list, `OutlineTab.tsx`). What remains is the icon catalog
 * (AWS, general), variant presets and fuzzy search; the catalog only adds items, so it can go on top
 * of this skeleton.
 *
 * Two ways to create (§1.3): **drag → drop position**, **click → viewport center**. The drop is passed
 * on via HTML5 DnD: converting coordinates to flow coordinates is only possible inside
 * ReactFlowProvider, so the canvas receives it.
 */
import { memo, useState } from "react";
import { ACCENT, INK, LINE, SURFACE } from "@archflow/core";
import { BASIC_ITEMS, PALETTE_DND_MIME, type PaletteItem } from "./nodeCreation.js";
import type { ConnectMode, KindOption } from "./edgeCreation.js";
import { KindPicker } from "./KindPicker.js";
import { OutlineTab, type OutlineTabProps } from "./OutlineTab.js";
import { muted, rowLabel } from "./inspectorShell.js";

/** The width specified by §1.1. */
export const PALETTE_WIDTH = 248;

export interface PaletteProps {
  /** Click creation: create at the viewport center, with the same `key` contract as the drop path. */
  onCreate(key: string, at: null): void;
  /** Connect tool state (§8.1): `null` = off. Sees the same state as the canvas. */
  connect: ConnectMode | null;
  onToggleConnect(): void;
  onSelectKind(kind: string): void;
  /**
   * The list of kinds the document defines. **App must memoize it**: a new array on every render makes
   * this component's `memo` useless (60 re-renders per second while dragging a node).
   */
  kinds: readonly KindOption[];
  /** Everything tab B outline (§1.3) needs: document, scene, selection, canvas command channel. */
  outline: OutlineTabProps;
}

type Tab = "nodes" | "outline";

/**
 * Why `memo`: this component reads nothing from the store (items are module constants), yet it
 * re-rendered whole on every App re-render, **60 times a second while dragging a node**. With 5 tiles
 * now it is harmless, but once the §1.3 icon catalog (hundreds of items) lands, frame budget is spent
 * on a subtree that cannot change. `onCreate` must be a stable reference for this to work (App pins it
 * with `[store]` deps).
 */
function PaletteImpl({ onCreate, connect, onToggleConnect, onSelectKind, kinds, outline }: PaletteProps) {
  const [tab, setTab] = useState<Tab>("nodes");
  return (
    <aside
      style={{
        flex: `0 0 ${PALETTE_WIDTH}px`,
        width: PALETTE_WIDTH,
        minHeight: 0,
        borderRight: `1px solid ${LINE.border}`,
        background: SURFACE.panel,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <div style={{ flex: "0 0 auto", display: "flex", borderBottom: `1px solid ${LINE.hairline}` }}>
        <TabButton active={tab === "nodes"} onClick={() => setTab("nodes")}>
          Nodes
        </TabButton>
        <TabButton active={tab === "outline"} onClick={() => setTab("outline")}>
          Outline
        </TabButton>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 10 }}>
        {tab === "nodes" ? <NodesTab onCreate={onCreate} /> : <OutlineTab {...outline} />}
      </div>
      {/* §1.3 "pinned at the bottom: connect tool (E)": same place regardless of the tab. */}
      <ConnectTool connect={connect} onToggle={onToggleConnect} onSelectKind={onSelectKind} kinds={kinds} />
    </aside>
  );
}

/**
 * Connect tool (§8.1): toggle button + kind swatches when active.
 *
 * Why kind selection is here: the kind of the edge to make must be chosen **in advance**. The
 * inspector cannot edit kind yet (§8.2 not implemented), so there is no way to change it afterwards:
 * if only the default kind could be made, you would draw many grey lines and then fix the source by
 * hand.
 */
function ConnectTool({
  connect,
  onToggle,
  onSelectKind,
  kinds,
}: {
  connect: ConnectMode | null;
  onToggle(): void;
  onSelectKind(kind: string): void;
  kinds: readonly KindOption[];
}) {
  const active = connect !== null;
  return (
    <div style={{ flex: "0 0 auto", borderTop: `1px solid ${LINE.hairline}`, padding: 10, background: SURFACE.panel }}>
      {active && kinds.length > 0 && (
        <>
          <div style={{ ...rowLabel, marginTop: 0 }}>kind (Tab to cycle)</div>
          <div style={{ marginBottom: 8 }}>
            {/* The color chip is **the same part** as the edge inspector (§8.2): two copies would drift. */}
            <KindPicker kinds={kinds} active={connect.kind} onPick={onSelectKind} />
          </div>
        </>
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={active}
        data-testid="connect-tool"
        title="Connect tool: click a source node, then a target node (E)"
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          padding: "7px 0",
          borderRadius: 8,
          border: `1px solid ${active ? ACCENT.base : LINE.border}`,
          background: active ? ACCENT.base : SURFACE.panel,
          color: active ? SURFACE.panel : INK.strong,
          cursor: "pointer",
          fontFamily: "inherit",
          fontSize: 12,
          fontWeight: active ? 600 : 400,
        }}
      >
        <span aria-hidden style={{ fontSize: 13 }}>⤳</span>
        Connect tool
        <kbd
          style={{
            padding: "0 4px",
            borderRadius: 3,
            border: `1px solid ${active ? LINE.onAccent : LINE.border}`,
            fontSize: 10,
            fontFamily: "inherit",
          }}
        >
          E
        </kbd>
      </button>
    </div>
  );
}

export const Palette = memo(PaletteImpl);

function TabButton({ active, onClick, children }: { active: boolean; onClick(): void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        padding: "7px 0",
        border: "none",
        borderBottom: active ? `2px solid ${ACCENT.base}` : "2px solid transparent",
        background: "none",
        cursor: "pointer",
        fontSize: 12,
        fontFamily: "inherit",
        fontWeight: active ? 600 : 400,
        color: active ? INK.strong : INK.muted,
      }}
    >
      {children}
    </button>
  );
}

function NodesTabImpl({ onCreate }: Pick<PaletteProps, "onCreate">) {
  return (
    <>
      <div style={rowLabel}>Basic</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {BASIC_ITEMS.map((item) => (
          <Tile key={item.key} item={item} onCreate={onCreate} />
        ))}
      </div>
      <p style={{ ...muted, margin: "12px 2px 0", lineHeight: 1.6 }}>
         <strong>Drag</strong> onto the canvas to place it there, or <strong>click</strong> to create it in the center.
Dropping it on a container makes it a child.
      </p>
      <p style={{ ...muted, margin: "10px 2px 0", lineHeight: 1.6 }}>
        The icon catalog (AWS and general), variant presets, and search are not implemented yet; see 03-ux §1.3.
      </p>
    </>
  );
}

/**
 * `memo` moved down here. Since the palette now **receives document data** for tab B, the memo of
 * `Palette` is invalidated on every recompute (correct, since the tree must update). What needs
 * protection is the node catalog, which cannot change, so it is protected inside. This is where the
 * §1.3 icon catalog (hundreds of items) will go.
 */
const NodesTab = memo(NodesTabImpl);

function Tile({ item, onCreate }: { item: PaletteItem } & Pick<PaletteProps, "onCreate">) {
  return (
    <button
      type="button"
      draggable
      title={item.hint}
      onClick={() => onCreate(item.key, null)}
      onDragStart={(e) => {
        e.dataTransfer.setData(PALETTE_DND_MIME, item.key);
        // text/plain too: some browsers do not start a drag with only a custom MIME.
        e.dataTransfer.setData("text/plain", item.key);
        e.dataTransfer.effectAllowed = "copy";
      }}
      // hover/focus via CSS: inline styles cannot express `:focus-visible`, so keyboard users got no
      // feedback at all (styles.css is already used as that escape hatch).
      className="af-palette-tile"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        padding: "8px 4px",
        borderRadius: 8,
        cursor: "grab",
        fontFamily: "inherit",
      }}
    >
      {/* §1.3 specifies 48×48 icons; until the catalog lands, glyph tiles of the same size. */}
      <span style={{ fontSize: 26, lineHeight: "48px", height: 48, color: INK.body }}>{item.glyph}</span>
      <span style={{ fontSize: 11, color: INK.strong }}>{item.label}</span>
    </button>
  );
}
