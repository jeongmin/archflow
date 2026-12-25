/**
 * Inspector commit planning: the only implementation of the "do not commit if the value is the same"
 * rule.
 *
 * The inspector **expresses defaults as field deletion** (`value: undefined`), to keep files minimal. So
 * the domain of values a control makes (`undefined | actual value`) does not line up with that of values
 * already in the document (`undefined | actual value | an explicitly stated default`). Comparing
 * **before projection**, or **projecting only one side**, emits a commit although the value is the same,
 * which creates a meaningless history entry (one undo is swallowed) and a source rewrite.
 * `node.set`/`edge.set` return an inverse even for an identical value, so the store does not filter it.
 *
 * That is why this file exists: written by hand per control, the projection gets missed (it actually was
 * missed twice: reselecting `Auto` for the attachment side, and committing empty input on a `label: ""`
 * document).
 */
import { canonicalJson, normalizeSize, type SideHint, type Size } from "@archflow/core";

/** The value to commit. `null` means no commit (same value). */
export type CommitPlan = { value: unknown } | null;

/**
 * Commits the plan as an op; does nothing if `null`.
 *
 * The inspector's **only dispatch point**. Section components do not send values directly but pass the
 * plan made by `planCommit`: that way the projection rule above cannot be bypassed.
 */
export type FieldCommitter<F extends string> = (field: F, plan: CommitPlan) => void;

/**
 * A projection that brings UI values and document values into one domain. Applied **equally** to both.
 *
 * `Out` is separate because some fields have document notations wider than the UI value: `size` can be
 * written as `"auto"`, `{w,h}` or `[w,h]` in the document (schema §6.1) while the UI handles only `{w,h}`.
 */
export type Projection<In, Out = In> = (v: In | undefined) => Out | undefined;

/**
 * Projects `next` (the value the control made) and `current` (the value in the document) into one domain
 * and compares them. `null` if equal; if different, returns the projected value as the commit plan.
 *
 * The comparison is **structural** (`canonicalJson`: sorted keys, undefined removed). With `===`, two
 * `{w:120,h:80}` always look different, so object and array fields (size, tags, layout, badges) would be
 * committed every time. It uses the same function as core's `docHash`, so "same value as the inspector
 * sees it" and "same document as the store sees it" (ELK cache key, dirty check) cannot drift apart.
 */
export function planCommit<In, Out>(
  project: Projection<In, Out>,
  // The domain is inferred **only from the projection** (`NoInfer`) and the two values are checked against
  // it. Inferring from the value side makes TS merge the two into a union (`string | number`), so
  // comparing values of different types compiles: code committing a number to a string field would pass.
  // Blocking only one value would narrow the domain to that literal for literal arguments and reject the
  // other side.
  current: NoInfer<In> | undefined,
  next: NoInfer<In> | undefined,
): CommitPlan {
  const value = project(next);
  return canonicalJson(value) === canonicalJson(project(current)) ? null : { value };
}

/** Empty string = field deletion: label, sublabel, endpoint. */
export const blankAsAbsent: Projection<string> = (v) => (v === "" ? undefined : v);

/** `"auto"` = field deletion: edge attachment side (the R26 default). */
export const autoAsAbsent: Projection<SideHint> = (v) => (v === "auto" ? undefined : v);

/**
 * `"inherit"` = field deletion: edge `routing` (backlog #15).
 *
 * **Differs** from `"auto"` for attachment sides: `auto` is a real value in the schema, valid even when
 * written in the document (so the projection expresses "better not to write it"), while `routing` has no
 * such value: only absence means "leave it to the kind". So a sentinel that exists only in the segmented
 * control is used and never goes into the document.
 */
export const inheritAsAbsent = <V,>(v: V | "inherit" | undefined): V | undefined =>
  v === "inherit" || v === undefined ? undefined : v;

/**
 * Empty array = field deletion: tags, badges.
 *
 * Every consumer reads with `?? []` (`node.def.tags ?? []` in `projection.ts`), so an empty array and an
 * absent field mean the same. Removing the last tag leaves no `tags: []`.
 */
export const emptyAsAbsent = <V,>(v: readonly V[] | undefined): readonly V[] | undefined =>
  v === undefined || v.length === 0 ? undefined : v;

/** `"default"` = field deletion: variant (the built-in default variant). */
export const defaultAsAbsent: Projection<string> = (v) => (v === "default" ? undefined : v);

/**
 * `false` = field deletion: collapsed (expanded by default).
 *
 * The fixture has `collapsed: false` written **by hand**: unchecking must not delete that line, so both
 * sides are folded by the same projection (it then becomes a no-op). The same problem was solved for
 * `size: auto`.
 */
export const falseAsAbsent: Projection<boolean> = (v) => (v === false ? undefined : v);

/**
 * No projection: icon and routing.
 *
 * icon is the only field where the empty string **has a meaning**, `None` (icon suppressed)
 * ([[01-schema]] §6.3): the `??` in `resolve` lets the empty string through, so only `icon: ""` beats
 * both the variant icon and id auto-inference. Using `blankAsAbsent` here would collapse `None` into
 * `Auto`.
 *
 * The domain must be **stated at the call site** (`asWritten<RoutingMode>`): the projection deciding the
 * domain is the contract of `planCommit`, and an exception for the identity projection alone would let
 * comparisons of different types through.
 */
export function asWritten<V>(v: V | undefined): V | undefined {
  return v;
}

/**
 * Normalises size notation: `"auto"` = field deletion, `[w,h]` = `{w,h}`.
 *
 * `"auto"` and an absent field mean exactly the same in `resolve` and `layout` (`normalizeSize` turns
 * both into `undefined`), so picking `Auto` again does not touch the document: a document that says
 * `size: auto` is not erased.
 *
 * The array notation (`[w,h]`, schema §defs.size) is already folded into `{w,h}` by `normalizeNode` of
 * `validate` before it reaches the store, so it does not come this way: `normalizeSize` is still used so
 * that size is read by **the same reader** as `layout` (if the two split, the UI lies).
 */
export const sizeAsAbsent: Projection<NonNullable<Parameters<typeof normalizeSize>[0]>, Size> = normalizeSize;

/**
 * **Partial update** of an object field. `node.set` replaces a top-level key wholesale, so a control that
 * sends only its own key loses sibling keys: measured, writing `{mode:"row"}` to `layout` loses the
 * existing `gap` and `padding`. So it merges with the existing object.
 *
 * An `undefined` value means **delete the key** (`{gap: undefined}` = remove gap): a spread cannot
 * express this (the key stays as undefined), so it is deleted directly. If the merged result is an empty
 * object, the field itself is deleted (no reason to keep `layout: {}`).
 *
 * The caller gets the equality check via `planCommit(asWritten<T>, current, mergeInto(current, patch))`:
 * if the merged result is structurally equal to the existing one, nothing is committed.
 */
export function mergeInto<T extends object>(current: T | undefined, patch: Partial<T>): T | undefined {
  const next: Record<string, unknown> = { ...(current ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return Object.keys(next).length === 0 ? undefined : (next as T);
}
