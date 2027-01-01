/**
 * Sets or removes `theme.mode` in the YAML source. It is a text splice and not a re-serialization, so
 * comments, quoting, key order and blank lines stay as the author wrote them.
 */
import { isAlias, isMap, isScalar, parseDocument, type Pair, type Scalar, type YAMLMap } from "yaml";
import type { ThemeMode } from "@archflow/core";

export type ThemeModeEdit = { ok: true; source: string } | { ok: false; message: string };

type Range = [number, number, number];
const rangeOf = (node: unknown): Range => (node as { range: Range }).range;

const parse = (source: string) => parseDocument(source, { merge: true });

const lineStart = (s: string, at: number): number => s.lastIndexOf("\n", at - 1) + 1;
/** Index after the newline that ends the line of `at`. */
const lineEnd = (s: string, at: number): number => {
  const i = s.indexOf("\n", at);
  return i < 0 ? s.length : i + 1;
};
const splice = (s: string, from: number, to: number, text: string): string => s.slice(0, from) + text + s.slice(to);

const keyIs = (pair: Pair, name: string): boolean => isScalar(pair.key) && pair.key.value === name;
const findPair = (map: YAMLMap, name: string): Pair | undefined => map.items.find((p) => keyIs(p as Pair, name)) as Pair | undefined;

/** Removes the line of a block pair, keeping its comment on a line of its own. */
function removeLine(s: string, at: number): string {
  const from = lineStart(s, at);
  const to = lineEnd(s, at);
  const comment = /(?:^|\s)(#.*)$/.exec(s.slice(at, to).trimEnd())?.[1];
  const indent = s.slice(from, at);
  return splice(s, from, to, comment ? `${indent}${comment}\n` : "");
}

function addBlock(source: string, mode: ThemeMode): string {
  const gap = source === "" || source.endsWith("\n") ? "" : "\n";
  return `${source}${gap}theme:\n  mode: ${mode}\n`;
}

function setDark(source: string, theme: Pair | undefined): string {
  if (!theme) return addBlock(source, "dark");
  const value = theme.value;
  if (isMap(value)) {
    const mode = findPair(value, "mode");
    if (mode) {
      const [from, to] = rangeOf(mode.value);
      return splice(source, from, to, from === to ? " dark" : "dark");
    }
    if (value.flow) {
      const after = rangeOf(value)[0] + 1;
      return splice(source, after, after, value.items.length === 0 ? " mode: dark " : " mode: dark,");
    }
    const first = rangeOf((value.items[0] as Pair).key)[0];
    const indent = " ".repeat(first - lineStart(source, first));
    // Right under `theme:`, so a comment above the first key stays with that key.
    const under = lineEnd(source, rangeOf(theme.key)[0]);
    return splice(source, under, under, `${indent}mode: dark\n`);
  }
  // `theme:` with no value.
  const [from, to] = rangeOf(value);
  return splice(source, from, to, from === to ? " { mode: dark }" : "{ mode: dark }");
}

function removeMode(source: string, theme: Pair): string {
  const value = theme.value as YAMLMap;
  const mode = findPair(value, "mode")!;
  const keyAt = rangeOf(theme.key)[0];
  const modeAt = rangeOf(mode.key)[0];
  const only = value.items.length === 1;
  if (!value.flow) {
    const without = removeLine(source, modeAt);
    return only ? removeLine(without, keyAt) : without;
  }
  if (only) return removeLine(source, keyAt);
  const index = value.items.indexOf(mode);
  const next = value.items[index + 1] as Pair | undefined;
  if (next) return splice(source, modeAt, rangeOf(next.key)[0], "");
  const previous = value.items[index - 1] as Pair;
  return splice(source, rangeOf(previous.value)[1], rangeOf(mode.value)[1], "");
}

/** The data of a document with `theme.mode` taken out, and a `theme` left empty by that too. */
function withoutMode(data: unknown): unknown {
  const doc = { ...(data as Record<string, unknown> | null) };
  const theme = { ...(doc.theme as Record<string, unknown> | null) };
  delete theme.mode;
  if (Object.keys(theme).length > 0) doc.theme = theme;
  else delete doc.theme;
  return doc;
}

const modeOf = (data: unknown): unknown => (data as { theme?: { mode?: unknown } | null } | null)?.theme?.mode;

/**
 * `mode: "light"` removes the key, light being the default. The source comes back unchanged when there
 * is nothing to do.
 */
export function withThemeModeInSource(source: string, mode: ThemeMode): ThemeModeEdit {
  const refused: ThemeModeEdit = {
    ok: false,
    message: "`theme` is written in a way this command cannot edit (an alias or a merge key). Edit `theme.mode` in the source",
  };
  const before = parse(source);
  const root = before.contents;
  if (!isMap(root) || root.flow || before.errors.length > 0) {
    return { ok: false, message: "This document cannot be edited here. Edit `theme.mode` in the source" };
  }
  const theme = findPair(root, "theme");
  if (theme && isAlias(theme.value)) return refused;
  const current = theme && isMap(theme.value) ? findPair(theme.value, "mode") : undefined;
  if (current && (!isScalar(current.value) || (current.value as Scalar).anchor !== undefined)) return refused;

  let next = source;
  if (mode === "dark") {
    if (!current || (current.value as Scalar).value !== "dark") next = setDark(source, theme);
  } else if (current) {
    next = removeMode(source, theme!);
  }
  if (next === source) {
    return modeOf(before.toJS()) === (mode === "dark" ? "dark" : undefined) ? { ok: true, source } : refused;
  }

  // The splice must change the mode and nothing else.
  const after = parse(next);
  if (after.errors.length > 0) return refused;
  const result: unknown = after.toJS();
  const expected = mode === "dark" ? "dark" : undefined;
  const same = JSON.stringify(withoutMode(result)) === JSON.stringify(withoutMode(before.toJS()));
  return same && modeOf(result) === expected ? { ok: true, source: next } : refused;
}
