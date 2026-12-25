/**
 * "This value is shared with other places" badge: the read-only half of ADR 0006 Phase 1.
 *
 * It is **per node or edge, not per field**. Per field would require changing the signatures of five
 * inspector sections (21 label row sites), and yet anchors under `kinds`/`variants` have no matching
 * field and could not be shown anyway. One header badge saying "some values of this item are shared",
 * with a tooltip listing the fields, carries practically the same information.
 *
 * The text states the **consequence** ("Editing this value changes N places"): Phase 1 does not block
 * that edit (a matter for #9 Phase 2), so stating only a status like "shared ×N" would not tell the
 * user what to be careful about.
 */
import type { CSSProperties, ReactNode } from "react";
import { STATE, plural } from "@archflow/core";
import type { AnchorGraph, AnchorSite } from "@archflow/io";

const badgeStyle: CSSProperties = {
  fontSize: 11,
  color: STATE.warn.text,
  background: STATE.warn.bg,
  border: `1px solid ${STATE.warn.line}`,
  borderRadius: 6,
  padding: "1px 6px",
  flex: "none",
};

/** Sites under this path prefix; descendants (under `children`) belong to that node, so excluded. */
function ownSites(sites: readonly AnchorSite[], prefix: readonly (string | number)[]): AnchorSite[] {
  return sites.filter(
    (s) =>
      s.path.length > prefix.length &&
      prefix.every((seg, i) => s.path[i] === seg) &&
      !s.path.slice(prefix.length).includes("children"),
  );
}

/**
 * Counts the anchors and aliases this item (node or edge) owns and builds the badge. `undefined` if
 * none, leaving the `badge` slot of `InspectorPanel` empty.
 */
export function anchorBadge(graph: AnchorGraph, prefix: readonly (string | number)[]): ReactNode | undefined {
  if (graph.entries.length === 0) return undefined;
  let shared = 0; // Number of outside references where this item holds the **definition**
  let borrowed = 0; // Number of places where this item borrows another's value as an **alias**
  const fields = new Set<string>();
  for (const e of graph.entries) {
    for (const s of ownSites([e.definition], prefix)) {
      if (e.aliases.length === 0) continue;
      shared += e.aliases.length;
      fields.add(String(s.path[s.path.length - 1]));
    }
    for (const s of ownSites(e.aliases, prefix)) {
      borrowed += 1;
      fields.add(String(s.path[s.path.length - 1]));
    }
  }
  if (shared === 0 && borrowed === 0) return undefined;
  const where = fields.size > 0 ? ` (${[...fields].join(", ")})` : "";
  const text =
    shared > 0
      ? `editing changes ${plural(shared, "other place")}`
      : `value borrowed from ${plural(borrowed, "place")}`;
  const title =
    shared > 0
      ? `This item's value is shared through a YAML anchor${where}; editing it here also changes ${plural(shared, "alias", "aliases")}`
      : `This item's value refers to an anchor elsewhere${where}`;
  return (
    <span style={badgeStyle} title={title}>
      {text}
    </span>
  );
}
