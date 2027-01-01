/**
 * The **command list** of the command palette (03-ux §6 action table).
 *
 * ## List only what works
 *
 * The §6 table is all of v1. Features the app does not have yet (save as, recent files, PNG/PDF, auto
 * layout, focus mode, creating a new view, filter bar, source lock, onboarding, sample files) are
 * **left out of the list**. Listing them would make the palette advertise missing features, and the
 * shortcut sheet ([[ShortcutSheet]]) lists only working keys for the same reason. When a feature
 * arrives, add one entry here.
 *
 * ## Do not rewrite availability checks
 *
 * Availability of align, spacing, group and layout conversion calls the same check functions the
 * toolbar and inspector use (`alignScope` · `spacingScope` · `groupScope` · `layoutModeScope`). They
 * also provide the rejection message: if only the palette were blocked for a different reason, the
 * same command would behave differently per entry point.
 *
 * Execution is delegated to App via `CommandActions`. This file only reads state to produce the
 * **list and the checks**.
 */
import type { ResolvedModel, Scene, ThemeMode, ThemeName } from "@archflow/core";
import type { CameraCommand } from "./camera.js";
import type { PaletteCommand } from "./commandPalette.js";
import type { PanelName, PanelState } from "./panels.js";
import { nodeIdsOf, type SelectionTarget } from "./selectionVisibility.js";
import type { Settings } from "./settings.js";
import { alignScope, spacingScope, suggestGap, type AlignOp, type SpacingAxis } from "./components/alignment.js";
import { groupScope } from "./components/grouping.js";
import { layoutModeScope, type LayoutTarget } from "./components/layoutMode.js";
import { connectedTargets, sameTagTargets, sameVariantTargets } from "./components/selectionExpand.js";

export interface CommandActions {
  openFile(): void;
  save(): void;
  exportSvg(): void;
  exportHtml(): void;
  undo(): void;
  redo(): void;
  duplicate(): void;
  deleteSelection(): void;
  editLabel(nodeId: string): void;
  toggleConnect(): void;
  selectAll(): void;
  deselect(): void;
  selectParent(nodeId: string): void;
  /** The result of an expanded-selection command becomes the selection; App adjusts the context. */
  selectTargets(targets: readonly SelectionTarget[]): void;
  align(op: AlignOp): void;
  evenSpacing(axis: SpacingAxis, gap: number): void;
  group(): void;
  ungroup(containerId: string): void;
  layoutMode(target: LayoutTarget): void;
  toggleOthers(): void;
  toggleCollapse(nodeId: string): void;
  setAllCollapsed(collapsed: boolean): void;
  hideSelection(): void;
  clearHidden(): void;
  camera(cmd: CameraCommand): void;
  togglePanel(name: PanelName): void;
  revealSource(): void;
  setSettings(patch: Partial<Settings>): void;
  setTheme(name: ThemeName): void;
  /** The colors of the diagram (`theme.mode` of the document), not of the app. */
  setDiagramMode(mode: ThemeMode): void;
  showShortcuts(): void;
  /** Switches to `@` or `:` mode without closing the palette. */
  switchMode(prefix: "@" | ":"): void;
}

export interface CommandEnv {
  model: ResolvedModel | null;
  scene: Scene | null;
  /** The current selection (already passed through `pruneSelection`). */
  selection: readonly SelectionTarget[];
  canUndo: boolean;
  canRedo: boolean;
  /** Is the File System Access API present? If not, opening is blocked. */
  canOpenFile: boolean;
  othersMode: "dim" | "hide";
  hiddenCount: number;
  panels: PanelState;
  settings: Settings;
  theme: ThemeName;
  act: CommandActions;
}

const ALIGN_ITEMS: readonly { op: AlignOp; title: string; shortcut: string; keywords: readonly string[] }[] = [
  { op: "left", title: "Align left", shortcut: "Alt+A", keywords: ["left align", "align left"] },
  { op: "hcenter", title: "Align horizontal centers", shortcut: "Alt+H", keywords: ["center horizontally", "align center"] },
  { op: "right", title: "Align right", shortcut: "Alt+D", keywords: ["right align", "align right"] },
  { op: "top", title: "Align top", shortcut: "Alt+W", keywords: ["top align", "align top"] },
  { op: "vcenter", title: "Align vertical centers", shortcut: "Alt+V", keywords: ["center vertically", "align middle"] },
  { op: "bottom", title: "Align bottom", shortcut: "Alt+S", keywords: ["bottom align", "align bottom"] },
  { op: "distributeH", title: "Distribute horizontally", shortcut: "Alt+Shift+H", keywords: ["even horizontal spread", "distribute horizontal"] },
  { op: "distributeV", title: "Distribute vertically", shortcut: "Alt+Shift+V", keywords: ["even vertical spread", "distribute vertical"] },
];

const LAYOUT_ITEMS: readonly { target: LayoutTarget; title: string; keywords: readonly string[] }[] = [
  { target: "row", title: "Convert to row", keywords: ["lay out in a row", "side by side"] },
  { target: "column", title: "Convert to column", keywords: ["lay out in a column", "stack vertically"] },
  { target: "grid", title: "Convert to grid", keywords: ["lay out in a grid"] },
  { target: "free", title: "Convert to free", keywords: ["free layout"] },
];

const THEME_LABEL: Record<ThemeName, string> = { light: "Light", dark: "Dark", system: "System" };

const onOff = (v: boolean): string => (v ? "on" : "off");
const reason = (r: { ok: true } | { ok: false; message: string }): string | null => (r.ok ? null : r.message);

/** Gap argument: an integer px of 0 or more. Negative values would cause overlap, so are rejected. */
function parseGap(input: string): { ok: true; value: number } | { ok: false; message: string } {
  const t = input.trim().replace(/px$/i, "");
  if (!/^\d+$/.test(t)) return { ok: false, message: "Enter a whole number of pixels, 0 or more" };
  return { ok: true, value: Number(t) };
}

export function buildCommands(env: CommandEnv): PaletteCommand[] {
  const { model, scene, selection, act } = env;
  const nodes = nodeIdsOf(selection);
  const sole = selection.length === 1 ? selection[0]! : null;
  const soleNode = sole?.kind === "node" ? (scene?.nodes.find((n) => n.id === sole.id) ?? null) : null;
  const hasScene = scene !== null;
  const noDoc = hasScene ? null : "No document yet";
  const needNodes = nodes.length > 0 ? null : "Select a node first";
  const needSole = soleNode !== null ? null : "Select a single node";
  const containerCount = model === null ? 0 : [...model.nodes.values()].filter((n) => n.childIds.length > 0).length;
  const soleHasChildren = soleNode !== null && (model?.nodes.get(soleNode.id)?.childIds.length ?? 0) > 0;
  const cmds: PaletteCommand[] = [];
  const add = (c: Omit<PaletteCommand, "disabled"> & { disabled?: string | null }): void => {
    cmds.push({ ...c, disabled: c.disabled ?? null });
  };

  // ── File ──
  add({
    id: "file.open",
    group: "File",
    title: "Open file",
    keywords: ["open"],
    disabled: env.canOpenFile ? null : "This browser cannot open files. Use Chrome or Edge",
    run: act.openFile,
  });
  add({ id: "file.save", group: "File", title: "Save", keywords: ["save"], shortcut: "Mod+S", run: act.save });
  add({ id: "export.svg", group: "File", title: "Export as SVG", keywords: ["export svg"], disabled: noDoc, run: act.exportSvg });
  add({
    id: "export.html",
    group: "File",
    title: "Export as HTML",
    keywords: ["export html", "standalone"],
    disabled: noDoc,
    run: act.exportHtml,
  });

  // ── Edit ──
  add({
    id: "edit.undo",
    group: "Edit",
    title: "Undo",
    keywords: ["undo", "revert"],
    shortcut: "Mod+Z",
    disabled: env.canUndo ? null : "Nothing to undo",
    run: act.undo,
  });
  add({
    id: "edit.redo",
    group: "Edit",
    title: "Redo",
    keywords: ["redo"],
    shortcut: "Mod+Shift+Z",
    disabled: env.canRedo ? null : "Nothing to redo",
    run: act.redo,
  });
  add({ id: "edit.duplicate", group: "Edit", title: "Duplicate", keywords: ["duplicate", "copy"], shortcut: "Mod+D", disabled: needNodes, run: act.duplicate });
  add({
    id: "edit.delete",
    group: "Edit",
    title: "Delete",
    keywords: ["delete", "remove", "remove"],
    shortcut: "Delete",
    disabled: selection.length > 0 ? null : "Select something to delete first",
    run: act.deleteSelection,
  });
  add({
    id: "edit.label",
    group: "Edit",
    title: "Edit label",
    keywords: ["rename label", "rename"],
    shortcut: "F2",
    disabled: needSole,
    run: () => soleNode && act.editLabel(soleNode.id),
  });
  add({ id: "edit.connect", group: "Edit", title: "Connect tool", keywords: ["connect", "create edge", "draw a line"], shortcut: "E", disabled: noDoc, run: act.toggleConnect });

  // ── Select ──
  add({ id: "select.all", group: "Select", title: "Select all", keywords: ["select all"], shortcut: "Mod+A", disabled: noDoc, run: act.selectAll });
  add({
    id: "select.none",
    group: "Select",
    title: "Clear selection",
    keywords: ["deselect"],
    shortcut: "Esc",
    disabled: selection.length > 0 ? null : "Nothing is selected",
    run: act.deselect,
  });
  add({
    id: "select.parent",
    group: "Select",
    title: "Select parent",
    keywords: ["select parent"],
    shortcut: "Shift+Enter",
    disabled: needSole ?? (soleNode?.parentId == null ? "Already at the top level" : null),
    run: () => soleNode?.parentId != null && act.selectParent(soleNode.parentId),
  });
  const expanders = [
    { id: "select.sameVariant", title: "Select all with the same variant", keywords: ["same variant", "same type"], r: sameVariantTargets(model, scene, selection) },
    { id: "select.sameTags", title: "Select all with the same tag", keywords: ["same tag"], r: sameTagTargets(model, scene, selection) },
    { id: "select.connected", title: "Select all connected nodes", keywords: ["select connected", "neighbors", "1-hop"], r: connectedTargets(scene, selection) },
  ];
  for (const x of expanders) {
    add({
      id: x.id,
      group: "Select",
      title: x.title,
      keywords: x.keywords,
      disabled: reason(x.r),
      run: () => x.r.ok && act.selectTargets(x.r.targets),
    });
  }

  // ── Arrange ──
  for (const a of ALIGN_ITEMS) {
    add({
      id: `align.${a.op}`,
      group: "Arrange",
      title: a.title,
      keywords: a.keywords,
      shortcut: a.shortcut,
      disabled: reason(alignScope({ model, scene, targets: selection, op: a.op })),
      run: () => act.align(a.op),
    });
  }
  const spacing = reason(spacingScope({ model, scene, targets: selection }));
  for (const axis of ["h", "v"] as const) {
    add({
      id: `spacing.${axis}`,
      group: "Arrange",
      title: axis === "h" ? "Even horizontal spacing…" : "Even vertical spacing…",
      keywords: [axis === "h" ? "horizontal gap" : "vertical gap", "even spacing", "gap"],
      disabled: spacing,
      arg: {
        prompt: `${axis === "h" ? "Horizontal" : "Vertical"} spacing (px)`,
        initial: spacing === null ? String(suggestGap({ scene, targets: selection, axis })) : "",
        parse: parseGap,
      },
      run: (gap) => gap !== undefined && act.evenSpacing(axis, gap),
    });
  }
  add({
    id: "group.make",
    group: "Arrange",
    title: "Group",
    keywords: ["group"],
    shortcut: "Mod+G",
    disabled: reason(groupScope({ model, scene, targets: selection })),
    run: act.group,
  });
  add({
    id: "group.ungroup",
    group: "Arrange",
    title: "Ungroup",
    keywords: ["ungroup"],
    shortcut: "Mod+Shift+G",
    disabled: needSole ?? (soleHasChildren ? null : "Select a node that has children"),
    run: () => soleNode && act.ungroup(soleNode.id),
  });
  for (const l of LAYOUT_ITEMS) {
    add({
      id: `layout.${l.target}`,
      group: "Arrange",
      title: l.title,
      keywords: l.keywords,
      disabled: reason(layoutModeScope({ model, scene, targets: selection, target: l.target })),
      run: () => act.layoutMode(l.target),
    });
  }

  // ── View ──
  add({ id: "view.switch", group: "View", title: "Switch view…", keywords: ["view", "show view"], disabled: noDoc, run: () => act.switchMode(":") });
  add({
    id: "view.others",
    group: "View",
    title: "Toggle dim/hide",
    keywords: ["dim", "hide", "inactive elements"],
    state: env.othersMode === "hide" ? "Hide" : "Dim",
    run: act.toggleOthers,
  });
  add({
    id: "collapse.toggle",
    group: "View",
    title: soleNode?.collapsed === true ? "Expand selection" : "Collapse selection",
    keywords: ["collapse", "expand", "collapse", "expand"],
    shortcut: "Mod+.",
    disabled: needSole ?? (soleHasChildren ? null : "Select a node that has children"),
    run: () => soleNode && act.toggleCollapse(soleNode.id),
  });
  const noContainer = containerCount > 0 ? null : "No node has children";
  add({ id: "collapse.all", group: "View", title: "Collapse all", keywords: ["collapse all"], disabled: noContainer, run: () => act.setAllCollapsed(true) });
  add({ id: "expand.all", group: "View", title: "Expand all", keywords: ["expand all"], disabled: noContainer, run: () => act.setAllCollapsed(false) });
  add({ id: "hide.selection", group: "View", title: "Hide selection", keywords: ["hide"], shortcut: "H", disabled: needNodes, run: act.hideSelection });
  add({
    id: "hide.clear",
    group: "View",
    title: "Show all hidden nodes",
    keywords: ["unhide", "show all", "unhide"],
    shortcut: "Shift+H",
    ...(env.hiddenCount > 0 ? { state: `${env.hiddenCount} hidden` } : {}),
    disabled: env.hiddenCount > 0 ? null : "No hidden nodes",
    run: act.clearHidden,
  });

  // ── Go to ──
  add({ id: "camera.fit", group: "Go to", title: "Zoom to fit", keywords: ["fit", "zoom to fit"], shortcut: "Shift+1", disabled: noDoc, run: () => act.camera("fit") });
  add({
    id: "camera.selection",
    group: "Go to",
    title: "Zoom to selection",
    keywords: ["zoom to selection"],
    shortcut: "Shift+2",
    disabled: noDoc,
    run: () => act.camera("zoomSelection"),
  });
  add({ id: "camera.reset", group: "Go to", title: "Zoom to 100%", keywords: ["zoom reset", "actual size"], shortcut: "Shift+0", disabled: noDoc, run: () => act.camera("reset") });
  add({ id: "node.goto", group: "Go to", title: "Go to node…", keywords: ["go to node", "find", "search"], disabled: noDoc, run: () => act.switchMode("@") });

  // ── Source ──
  add({
    id: "panel.source",
    group: "Source",
    title: "Source panel",
    keywords: ["source", "yaml", "code"],
    shortcut: "Mod+\\",
    state: onOff(env.panels.source),
    run: () => act.togglePanel("source"),
  });
  add({
    id: "source.reveal",
    group: "Source",
    title: "Go to selection in YAML",
    keywords: ["reveal in source", "show in source"],
    disabled: selection.length > 0 ? null : "Nothing is selected",
    run: act.revealSource,
  });

  // ── Panels & settings ──
  add({ id: "panel.palette", group: "Panels & settings", title: "Palette panel", keywords: ["palette", "left panel"], shortcut: "Mod+B", state: onOff(env.panels.palette), run: () => act.togglePanel("palette") });
  add({
    id: "panel.inspector",
    group: "Panels & settings",
    title: "Inspector panel",
    keywords: ["inspector", "right panel", "properties"],
    shortcut: "Mod+Alt+B",
    state: onOff(env.panels.inspector),
    run: () => act.togglePanel("inspector"),
  });
  add({ id: "panel.diagnostics", group: "Panels & settings", title: "Diagnostics panel", keywords: ["diagnostics", "errors", "warnings"], state: onOff(env.panels.diagnostics), run: () => act.togglePanel("diagnostics") });
  add({
    id: "settings.snap",
    group: "Panels & settings",
    title: "Grid snap",
    keywords: ["snap", "grid"],
    state: env.settings.snap ? `${env.settings.snapStep}px` : "off",
    run: () => act.setSettings({ snap: !env.settings.snap }),
  });
  add({ id: "settings.autoSave", group: "Panels & settings", title: "Autosave", keywords: ["auto save"], state: onOff(env.settings.autoSave), run: () => act.setSettings({ autoSave: !env.settings.autoSave }) });
  add({
    id: "settings.cameraSync",
    group: "Panels & settings",
    title: "Camera follows source cursor",
    keywords: ["camera sync", "sync camera"],
    state: onOff(env.settings.cameraSync),
    run: () => act.setSettings({ cameraSync: !env.settings.cameraSync }),
  });
  for (const name of ["light", "dark", "system"] as const) {
    add({
      id: `theme.${name}`,
      group: "Panels & settings",
      title: `Theme: ${THEME_LABEL[name]}`,
      keywords: ["theme", name, name === "dark" ? "dark mode" : name === "light" ? "light mode" : "os"],
      ...(env.theme === name ? { state: "Current" } : {}),
      run: () => act.setTheme(name),
    });
  }

  // The picture itself, as exported. The app theme above is only the workbench around it.
  for (const mode of ["light", "dark"] as const) {
    add({
      id: `diagram.${mode}`,
      group: "View",
      title: `Diagram colors: ${THEME_LABEL[mode]}`,
      keywords: ["diagram theme", `${mode} diagram`, "theme.mode", "export colors"],
      disabled: noDoc,
      ...(scene?.theme.mode === mode ? { state: "Current" } : {}),
      run: () => act.setDiagramMode(mode),
    });
  }

  // ── Help ──
  add({ id: "help.shortcuts", group: "Help", title: "Keyboard shortcuts", keywords: ["shortcuts", "keyboard", "cheat sheet"], shortcut: "?", run: act.showShortcuts });

  return cmds;
}
