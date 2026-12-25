/**
 * Position guard: the check that runs **before** the MCP write tools (`diagram_write`,
 * `diagram_patch`) change a file (spec ai-feedback-loop §6, "position guard" table).
 *
 * Positions (`position`, `size`) are the result of a person placing things in the UI, so an agent
 * must not create or change them (AGENTS.md §1). Writing the rule down for agents is not enough to
 * enforce it, so it is blocked mechanically at the consumer boundary.
 *
 * The comparison is made on **the data parsed separately from two source strings**. Nodes are
 * matched by id (moving within the tree keeps it the same node), and notation differences
 * (`[10, 20]` ↔ `{x: 10, y: 20}`, `size: auto` ↔ omitted) count as the same value: what is blocked
 * is a change in the **meaning** of positions, not in notation.
 */
import { Lexer, parse } from "yaml";
import { normalizeSize, normalizeVec2, plural } from "@archflow/core";

export type CoordField = "position" | "size";

export interface GuardViolation {
  nodeId: string;
  field: CoordField;
  /** changed = value changed · added = a new position · removed = deleted from a surviving node */
  kind: "changed" | "added" | "removed";
  before?: unknown;
  after?: unknown;
  message: string;
}

export interface GuardResult {
  violations: GuardViolation[];
  /** Things to report without rejecting (lost comments, a position left after a parent change). */
  warnings: string[];
}

interface NodeInfo {
  parentId: string | null;
  position: unknown;
  size: unknown;
}

/**
 * @param before source text before the change (`null` when creating a file that does not exist)
 * @param after source text after the change
 * @param opts.renames ids changed by `node.rename` (old id → new id). Only patch passes it; without
 *   it a renamed node looks like "a removed node plus a new node with a position" and is rejected.
 */
export function guardCoordinates(
  before: string | null,
  after: string,
  opts: { renames?: ReadonlyMap<string, string> } = {},
): GuardResult {
  const violations: GuardViolation[] = [];
  const warnings: string[] = [];
  const oldNodes = before === null ? new Map<string, NodeInfo>() : collectNodes(before);
  const newNodes = collectNodes(after);
  const renames = opts.renames ?? new Map<string, string>();
  const forward = (id: string | null): string | null => (id === null ? null : (renames.get(id) ?? id));

  // new id → old id (rename in reverse)
  const oldIdOf = new Map<string, string>();
  for (const id of oldNodes.keys()) oldIdOf.set(forward(id)!, id);

  for (const [id, cur] of newNodes) {
    const oldId = oldIdOf.get(id);
    const prev = oldId === undefined ? undefined : oldNodes.get(oldId);
    if (prev === undefined) {
      // A new node: if it has any position at all, that position was made up.
      for (const field of ["position", "size"] as const) {
        const v = norm(field, cur[field]);
        if (v !== undefined) {
          violations.push({
            nodeId: id, field, kind: "added", after: v,
            message: `${field} cannot be set on the new node "${id}"; auto layout decides coordinates (AGENTS.md §1)`,
          });
        }
      }
      continue;
    }
    const parentChanged = forward(prev.parentId) !== cur.parentId;
    for (const field of ["position", "size"] as const) {
      const a = norm(field, prev[field]);
      const b = norm(field, cur[field]);
      if (canon(a) === canon(b)) {
        if (field === "position" && parentChanged && b !== undefined) {
          warnings.push(
            `The parent of "${id}" changed but its position is still there. It is relative to the old parent and means a different place in the new one, so it should be removed (AGENTS.md §3)`,
          );
        }
        continue;
      }
      // AGENTS.md §3 "hierarchy changes": position is relative to the old parent, so removing it is right.
      if (field === "position" && parentChanged && b === undefined) continue;
      const kind = a === undefined ? "added" : b === undefined ? "removed" : "changed";
      const verb = kind === "added" ? "added" : kind === "removed" ? "removed" : "changed";
      violations.push({
        nodeId: id, field, kind, before: a, after: b,
        message: `${field} of "${id}" cannot be ${verb}; a person placed it there (AGENTS.md §1)`,
      });
    }
  }

  if (before !== null) {
    const lost = lostComments(before, after);
    if (lost.length > 0) {
      warnings.push(
        `${plural(lost.length, "comment")} disappeared (this can be fine if you deleted the node): ${lost.map((c) => JSON.stringify(c)).join(", ")}`,
      );
    }
  }
  return { violations, warnings };
}

/** All source nodes (with descendants) as id → {parent, position}. Unparsable: empty map (E000). */
function collectNodes(source: string): Map<string, NodeInfo> {
  const out = new Map<string, NodeInfo>();
  let data: unknown;
  try {
    data = parse(source);
  } catch {
    return out;
  }
  const walk = (list: unknown, parentId: string | null): void => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const n = raw as Record<string, unknown>;
      const id = typeof n.id === "string" ? n.id : undefined;
      // For duplicate ids only the first counts: validation rejects them with E202 anyway.
      if (id !== undefined && !out.has(id)) out.set(id, { parentId, position: n.position, size: n.size });
      walk(n.children, id ?? parentId);
    }
  };
  walk((data as { nodes?: unknown } | null)?.nodes, null);
  return out;
}

/** Position value with notation differences removed. `undefined` = none (incl. `size: auto`). */
function norm(field: CoordField, v: unknown): unknown {
  if (v === undefined || v === null) return undefined;
  try {
    if (field === "position") return normalizeVec2(v as Parameters<typeof normalizeVec2>[0]);
    return normalizeSize(v as Parameters<typeof normalizeSize>[0]);
  } catch {
    return v;
  }
}

/** A string for deep comparison independent of key order. */
function canon(v: unknown): string {
  if (v === undefined) return "undefined";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(",")}}`;
}

/**
 * Comments that were in the previous source but not in the new one (multiset difference). Comments
 * are extracted as YAML lexer tokens: looking for `#` with a regex would mistake a `#` inside
 * quotes (the `#tag` of an EdgeString) and block scalar bodies for comments.
 */
export function lostComments(before: string, after: string): string[] {
  const remaining = new Map<string, number>();
  for (const c of comments(after)) remaining.set(c, (remaining.get(c) ?? 0) + 1);
  const lost: string[] = [];
  for (const c of comments(before)) {
    const n = remaining.get(c) ?? 0;
    if (n > 0) remaining.set(c, n - 1);
    else lost.push(c);
  }
  return lost;
}

function comments(source: string): string[] {
  const out: string[] = [];
  for (const tok of new Lexer().lex(source)) {
    if (tok.startsWith("#")) out.push(tok.trim());
  }
  return out;
}
