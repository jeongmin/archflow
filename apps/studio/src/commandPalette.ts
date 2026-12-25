/**
 * The **pure decision part** of the command palette (03-ux §6 · `Mod+K`): input parsing, command
 * ranking, node and view search, recent use.
 *
 * The screen (`components/CommandPalette.tsx`) only draws these results. This repo has no DOM test
 * environment (see the header comment of [[escape]]), so order, filtering and scoring are all decided
 * and tested here.
 *
 * ## Prefixes
 *
 * | Input | Mode |
 * |---|---|
 * | (none) | command search |
 * | `@` | go to node: Enter = select + camera |
 * | `:` | switch view |
 *
 * The spec's `#` (filter by tag → inject into the filter bar) is **not accepted**. The filter bar to
 * inject into (§5.5) does not exist yet, so accepting it would advertise a mode where pressing Enter
 * does nothing (same "only what works" principle as the shortcut sheet). When the filter bar exists,
 * add one line to `parseInput`.
 */
import type { NodeId, ResolvedModel, Scene } from "@archflow/core";
import { fuzzyMatch } from "./fuzzy.js";

// ── Input parsing ─────────────────────────────────────────────────

export type PaletteMode = "command" | "node" | "view";

export interface ParsedInput {
  mode: PaletteMode;
  /** The query without its prefix. Leading spaces are stripped too (`@ api` = `@api`). */
  query: string;
}

export function parseInput(raw: string): ParsedInput {
  if (raw.startsWith("@")) return { mode: "node", query: raw.slice(1).trimStart() };
  if (raw.startsWith(":")) return { mode: "view", query: raw.slice(1).trimStart() };
  return { mode: "command", query: raw.trim() };
}

// ── Commands ─────────────────────────────────────────────────────

/** Groups of the spec §6 table: this is the display order for an empty query. */
export const COMMAND_GROUPS = ["File", "Edit", "Select", "Arrange", "View", "Go to", "Source", "Panels & settings", "Help"] as const;
export type CommandGroup = (typeof COMMAND_GROUPS)[number];

/** Argument input step (§6 *"a command that needs an argument switches the palette to an input step"*). */
export interface CommandArg {
  /** The question shown above the input field. */
  prompt: string;
  /** Initial pre-filled value: pressing Enter as is runs with that value. */
  initial: string;
  /** Input → value, or a rejection message. */
  parse(input: string): { ok: true; value: number } | { ok: false; message: string };
}

export interface PaletteCommand {
  /** Key of the recent-use record: a change would break the history, so it is a fixed id, not the name. */
  id: string;
  group: CommandGroup;
  title: string;
  /** Words that match besides the title (English names, synonyms). Not displayed. */
  keywords?: readonly string[];
  /** Notation such as `Mod+S`. List only keys that are actually bound. */
  shortcut?: string;
  /** Current state shown faintly after the row (`on`, `Dim`). */
  state?: string;
  /** `null` = runnable. A string = why it is unavailable now (the row stays dim; Enter shows the reason). */
  disabled: string | null;
  arg?: CommandArg;
  run(arg?: number): void;
}

export interface RankedCommand {
  cmd: PaletteCommand;
  score: number;
  /** Positions of matched characters in the title; empty if matched by keyword. */
  indices: number[];
}

export interface CommandSection {
  title: string;
  items: RankedCommand[];
}

/** Number of recent commands shown at the top for an empty query. */
export const RECENT_SHOWN = 5;
/** A keyword-only match ranks below a title match: users type the text they see. */
const KEYWORD_FACTOR = 0.8;
/** Recent-use weight (§6 *"recent-use weighting"*): the most recent gets this much, then it decays. */
const RECENT_BONUS = 80;
/** Unavailable commands rank below available ones in the same score band; not removed (show why). */
const DISABLED_PENALTY = 120;

function matchCommand(cmd: PaletteCommand, query: string): { score: number; indices: number[] } | null {
  const title = fuzzyMatch(query, cmd.title);
  let best = title === null ? null : { score: title.score, indices: title.indices };
  for (const k of cmd.keywords ?? []) {
    const m = fuzzyMatch(query, k);
    if (m !== null && (best === null || m.score * KEYWORD_FACTOR > best.score)) {
      best = { score: m.score * KEYWORD_FACTOR, indices: [] };
    }
  }
  return best;
}

/**
 * Command list → sections to draw on screen.
 *
 * - **Empty query**: `Recent` (up to 5), then everything in §6 group order. Commands already shown in
 *   recent are not removed below: if positions within a group changed every time, it would become
 *   "where was it?". Instead the recent section is kept short.
 * - **With a query**: only matches. Groups are ordered by **the best score in the group**, rows within
 *   a group by score. Keeping group headers follows the spec (§6 *"with group headers"*) and the
 *   shape of mockup D.
 */
export function rankCommands(
  commands: readonly PaletteCommand[],
  query: string,
  recent: readonly string[],
): CommandSection[] {
  const recentRank = new Map(recent.map((id, i) => [id, i] as const));
  if (query.trim().length === 0) {
    const byId = new Map(commands.map((c) => [c.id, c] as const));
    const recentItems = recent
      .map((id) => byId.get(id))
      .filter((c): c is PaletteCommand => c !== undefined)
      .slice(0, RECENT_SHOWN)
      .map((cmd) => ({ cmd, score: 0, indices: [] }));
    const sections: CommandSection[] = [];
    if (recentItems.length > 0) sections.push({ title: "Recent", items: recentItems });
    for (const g of COMMAND_GROUPS) {
      const items = commands.filter((c) => c.group === g).map((cmd) => ({ cmd, score: 0, indices: [] }));
      if (items.length > 0) sections.push({ title: g, items });
    }
    return sections;
  }

  const ranked: RankedCommand[] = [];
  for (const cmd of commands) {
    const m = matchCommand(cmd, query);
    if (m === null) continue;
    const r = recentRank.get(cmd.id);
    const bonus = r === undefined ? 0 : RECENT_BONUS * (1 - r / Math.max(recent.length, 1));
    const score = m.score + bonus - (cmd.disabled === null ? 0 : DISABLED_PENALTY);
    ranked.push({ cmd, score, indices: m.indices });
  }
  const groups = new Map<CommandGroup, RankedCommand[]>();
  for (const r of ranked) {
    const list = groups.get(r.cmd.group) ?? [];
    list.push(r);
    groups.set(r.cmd.group, list);
  }
  return [...groups.entries()]
    .map(([title, items]) => ({ title, items: items.sort((a, b) => b.score - a.score) }))
    .sort((a, b) => b.items[0]!.score - a.items[0]!.score);
}

// ── Node search (`@`) ─────────────────────────────────────────────

/**
 * The field weights of §5.4 *"label>id>sub>tag"*. endpoint is in the §5.4 target list but not in the
 * ordering, so it sits between sublabel and tag (an address is remembered less than a label but is
 * more distinctive than a tag).
 */
const FIELD_WEIGHT = { label: 1, id: 0.9, sublabel: 0.7, endpoint: 0.6, tag: 0.5 } as const;
export type NodeField = keyof typeof FIELD_WEIGHT;

export interface NodeHit {
  id: NodeId;
  label: string;
  /** Which field matched: if it is not the label, the row also shows that value. */
  field: NodeField;
  /** Value of the matched field (shown when it is not the label). */
  matched: string;
  /** Positions within the label, only when `field === "label"`. */
  indices: number[];
  /** Ancestor labels joined with `›`. Empty string at the top level. */
  parentPath: string;
  /** Not visible on screen now (inside a collapsed container, hidden by the view or individually). */
  hidden: boolean;
  score: number;
}

/** Maximum rows shown in `@` mode: what scrolling can reach. */
export const NODE_HIT_LIMIT = 50;

/**
 * Node search. The target is **every node in the document**, including ones not on screen (finding
 * things inside collapsed containers is a major use of this feature). Such rows are marked `hidden`;
 * picking one makes the caller select its visible proxy (the nearest visible ancestor).
 *
 * An empty query returns rows from the start in document order.
 */
export function searchNodes(model: ResolvedModel | null, scene: Scene | null, query: string): NodeHit[] {
  if (model === null) return [];
  const visible = new Set((scene?.nodes ?? []).filter((n) => !n.hidden).map((n) => n.id));
  const labelOf = (id: NodeId): string => model.nodes.get(id)?.def.label ?? id;
  const pathOf = (id: NodeId): string => {
    const chain: string[] = [];
    const guard = new Set<NodeId>();
    let cur = model.nodes.get(id)?.parentId ?? null;
    while (cur !== null && !guard.has(cur)) {
      guard.add(cur);
      chain.unshift(labelOf(cur));
      cur = model.nodes.get(cur)?.parentId ?? null;
    }
    return chain.join(" › ");
  };

  const hits: NodeHit[] = [];
  for (const node of model.nodes.values()) {
    const def = node.def;
    const label = def.label ?? node.id;
    const fields: [NodeField, string][] = [["label", label], ["id", node.id]];
    if (def.sublabel) fields.push(["sublabel", def.sublabel]);
    if (def.endpoint) fields.push(["endpoint", def.endpoint]);
    for (const t of def.tags ?? []) fields.push(["tag", t]);

    let best: { field: NodeField; matched: string; score: number; indices: number[] } | null = null;
    for (const [field, value] of fields) {
      const m = fuzzyMatch(query, value);
      if (m === null) continue;
      const score = m.score * FIELD_WEIGHT[field];
      if (best === null || score > best.score) best = { field, matched: value, score, indices: m.indices };
    }
    if (best === null) continue;
    hits.push({
      id: node.id,
      label,
      field: best.field,
      matched: best.matched,
      indices: best.field === "label" ? best.indices : [],
      parentPath: pathOf(node.id),
      hidden: !visible.has(node.id),
      score: best.score,
    });
  }
  // Equal scores keep document order (the sort is stable).
  if (query.trim().length > 0) hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, NODE_HIT_LIMIT);
}

// ── View switching (`:`) ──────────────────────────────────────────

export interface ViewHit {
  /** `null` = the system `All` view. */
  id: string | null;
  label: string;
  indices: number[];
  active: boolean;
  score: number;
}

/** View list: keeps the chip order (= document array order); with a query, ordered by score. */
export function searchViews(model: ResolvedModel | null, activeViewId: string | null, query: string): ViewHit[] {
  const all: { id: string | null; label: string }[] = [
    { id: null, label: "All" },
    ...(model?.views ?? []).map((v) => ({ id: v.id, label: v.label ?? v.id })),
  ];
  const hits: ViewHit[] = [];
  for (const v of all) {
    const byLabel = fuzzyMatch(query, v.label);
    const byId = v.id === null ? null : fuzzyMatch(query, v.id);
    if (byLabel === null && byId === null) continue;
    const labelScore = byLabel?.score ?? -Infinity;
    const idScore = (byId?.score ?? -Infinity) * FIELD_WEIGHT.id;
    hits.push({
      id: v.id,
      label: v.label,
      indices: labelScore >= idScore ? (byLabel?.indices ?? []) : [],
      active: v.id === activeViewId,
      score: Math.max(labelScore, idScore),
    });
  }
  if (query.trim().length > 0) hits.sort((a, b) => b.score - a.score);
  return hits;
}

// ── Recent use ───────────────────────────────────────────────────

export const RECENT_LIMIT = 8;
const RECENT_KEY = "archflow.palette.recent";

/** Puts it at the front and removes duplicates. Length is capped at `RECENT_LIMIT`. */
export function pushRecent(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, RECENT_LIMIT);
}

/** A broken stored value must not stop the app: start with an empty list. */
export function parseRecent(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function loadRecent(): string[] {
  try {
    return parseRecent(localStorage.getItem(RECENT_KEY));
  } catch {
    return []; // A browser with storage blocked
  }
}

export function saveRecent(list: readonly string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // A browser with storage blocked: it just is not remembered beyond this session.
  }
}
