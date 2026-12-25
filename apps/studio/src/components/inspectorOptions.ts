/**
 * Computes the **closed value sets** of the inspector dropdowns: pure functions, so testable.
 *
 * `dispatch` does not run `validate`, so a bad value reaches the document and disk **without a single
 * diagnostic**. It blows up on the next load and then there is no recovery (see the [[NodeInspector]]
 * header). Narrowing to a candidate set instead of free input, so that it cannot be made at all, is the
 * inspector's validation strategy.
 */
import { BUILTIN_VARIANTS, type ArchDoc, type NodeDef } from "@archflow/core";
import { iconKeys } from "@archflow/icons";

/**
 * The selectable variant names: the union of the 4 built-ins and document definitions (`doc.variants`),
 * without duplicates.
 *
 * Using a value outside this set makes `validate` raise E204 (severity=error) **the next time the file is
 * opened**, and scene becomes null: so no free input is given.
 * (core does not export this set. `resolve` and `validate` each build it internally.)
 */
export function variantOptions(doc: ArchDoc | null | undefined): string[] {
  const seen = new Set<string>(Object.keys(BUILTIN_VARIANTS));
  for (const name of Object.keys(doc?.variants ?? {})) seen.add(name);
  return [...seen];
}

/**
 * The registered icon pack keys. The pack is immutable for the life of the process, so it is computed
 * once and frozen against pollution (no reason to run `Object.keys` on every render).
 */
export const ICON_KEYS: readonly string[] = Object.freeze(iconKeys());

/**
 * Seed when switching to "Custom" with no effective icon.
 *
 * The first key alphabetically happens to be a vendor logo (`anthropic`): this path is **always** hit
 * from containers and the "None" state, so one misclick plants an unrelated logo in the document. A
 * neutral shape is chosen explicitly.
 */
export const NEUTRAL_ICON: string = ICON_KEYS.includes("circle") ? "circle" : (ICON_KEYS[0] ?? "");

/**
 * Candidates of the icon select: the union of pack keys and aliases the document defines
 * (`icons.aliases` keys).
 *
 * Leaving aliases out would be asymmetric with variant candidates, which include document definitions,
 * and in a document authored with aliases, as the fixture is, the user could not pick the name they used.
 * Values already in the document (including typos and unregistered ones) are added too, so the select
 * does not lose the current value.
 */
export function iconOptions(doc: ArchDoc | null | undefined, current: string | undefined): string[] {
  const out = new Set<string>(ICON_KEYS);
  for (const alias of Object.keys(doc?.icons?.aliases ?? {})) out.add(alias);
  if (current) out.add(current);
  return [...out];
}

/** Candidates of the variant select: includes a current value outside the set (e.g. a document typo). */
export function variantSelectOptions(doc: ArchDoc | null | undefined, current: string | undefined): string[] {
  const out = variantOptions(doc);
  if (current && !out.includes(current)) out.push(current);
  return out;
}

/**
 * The key to commit when switching to "Custom": makes **the currently visible icon** explicit.
 * The document value if any, else the effective key (only if in the pack), else a neutral shape.
 */
export function explicitIconSeed(docIcon: string | undefined, effective: string | undefined): string {
  if (docIcon) return docIcon;
  if (effective && ICON_KEYS.includes(effective)) return effective;
  return NEUTRAL_ICON;
}

/**
 * The three meanings a node's `icon` field can have. You pick an **intent**, not a value.
 *
 * `resolve` settles the icon with
 * `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? n.id : undefined)`.
 * `??` lets the empty string through, so **only the empty string** beats both the variant icon and id
 * auto-inference: "None" and "Auto" are different operations.
 */
export type IconChoice = "auto" | "none" | "key";

/** The node's current `icon` field value → which intent it is. */
export function iconChoiceOf(icon: string | undefined): IconChoice {
  if (icon === undefined) return "auto";
  if (icon === "") return "none";
  return "key";
}

/** Intent → value to put in `node.set icon`. `undefined` is field deletion. */
export function iconValueFor(choice: IconChoice, key: string): string | undefined {
  if (choice === "auto") return undefined;
  if (choice === "none") return "";
  return key;
}

/**
 * All tags already used in the document: the suggestion list of the tag input.
 *
 * tags are unconstrained strings in the schema, so there is no diagnostic (a typo silently creates a new
 * tag). Views select nodes by `match.tags` (R21 §5), so one typo drops that node from a view: there is no
 * ground to block free input, but plenty of reason to show the values already used.
 *
 * Scope: all nodes (recursing into children), edges, and `match.tags` of views. Views are included
 * because **a tag a view refers to but no node carries yet** is the one that most needs to be added.
 */
export function documentTags(doc: ArchDoc | null | undefined): string[] {
  const out = new Set<string>();
  const eat = (tags: unknown): void => {
    if (Array.isArray(tags)) for (const t of tags) if (typeof t === "string" && t) out.add(t);
    else if (typeof tags === "string" && tags) out.add(tags); // Scalar notation: may be the raw source before validate
  };
  const walk = (nodes: NodeDef[] | undefined): void => {
    for (const n of nodes ?? []) {
      eat(n.tags);
      walk(n.children);
    }
  };
  walk(doc?.nodes);
  for (const e of doc?.edges ?? []) eat(e.tags);
  for (const v of doc?.views ?? []) eat(v.match?.tags);
  return [...out].sort();
}

/**
 * Cleans up tag input: trims surrounding whitespace. `undefined` if empty (nothing is added).
 *
 * Tags differing only in whitespace look the same but are different (`"a"` ≠ `"a "`): view matching is
 * exact, so they silently miss. Lowercase is not forced (the schema does not require it, and it would
 * overturn existing documents).
 */
export function cleanTag(raw: string): string | undefined {
  const t = raw.trim();
  return t === "" ? undefined : t;
}
