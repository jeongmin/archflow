/** Helpers MCP shares when walking parsed YAML data (plain JS). */
import { deriveEdgeId, parseEdgeString } from "@archflow/core";

export function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export interface EdgeRef {
  /** Position within the `edges` array. */
  index: number;
  id: string;
  from: string;
  to: string;
  /** Whether the id is written explicitly in the document. */
  explicit: boolean;
  /** Which one this is among those with the same `from->to` pair (from 0). */
  ordinal: number;
}

/**
 * `edges` array → an id for each readable item. The derivation rule **must match** io
 * (`edgeInfos`), since io uses this id to find the item to delete or change. That includes not
 * counting unreadable items in the ordinals.
 * (io walks YAML Document nodes and this walks parsed values, so the code cannot be shared.)
 */
export function edgeRefs(edges: unknown): EdgeRef[] {
  const out: EdgeRef[] = [];
  if (!Array.isArray(edges)) return out;
  const counter = new Map<string, number>();
  edges.forEach((item, index) => {
    let from: string | undefined;
    let to: string | undefined;
    let explicit: string | undefined;
    if (typeof item === "string") {
      const p = parseEdgeString(item);
      if ("error" in p) return;
      ({ from, to } = p.edge);
    } else if (isObj(item)) {
      if (typeof item.from === "string") from = item.from;
      if (typeof item.to === "string") to = item.to;
      if (typeof item.id === "string") explicit = item.id;
    }
    if (from === undefined || to === undefined) return;
    const key = `${from}->${to}`;
    const ordinal = counter.get(key) ?? 0;
    counter.set(key, ordinal + 1);
    out.push({
      index, from, to, ordinal,
      id: explicit ?? deriveEdgeId(from, to, ordinal),
      explicit: explicit !== undefined,
    });
  });
  return out;
}
