/** Diagnostic formatter (R34, 01-schema §8.2): text for people and agents / --json. */
import type { Diagnostic } from "@archflow/core";

function ptr(path: (string | number)[]): string {
  return path.length ? path.map(String).join(".") : "(root)";
}

export interface DiagnosticItem {
  path: Diagnostic["path"];
  /** What differs between the messages of the group: the part the group's `message` shows as `…`. */
  detail?: string;
  /** Only when the items of the group have different hints. */
  hint?: string;
  line?: number;
  suggestions?: string[];
}

/** The diagnostics of one code and severity, and of one `view`. */
export interface DiagnosticGroup {
  code: string;
  severity: Diagnostic["severity"];
  /** They are about the picture of this view: defects the whole document does not have. */
  view?: string;
  count: number;
  /** Absent when the messages share no wording; then each `detail` is a whole message. */
  message?: string;
  /** The hint all items share. */
  hint?: string;
  items: DiagnosticItem[];
}

/** Shared wording shorter than this says nothing on its own. */
const MIN_SHARED = 8;

/**
 * The wording the messages share at both ends, cut between words and never inside `a -> b`, so that
 * each item is named whole.
 */
function sharedEnds(messages: string[]): { head: string; tail: string } {
  const [first = "", ...others] = messages;
  const shortest = Math.min(...messages.map((m) => m.length));
  let h = 0;
  while (h < shortest && others.every((m) => m[h] === first[h])) h++;
  let t = 0;
  while (t < shortest - h && others.every((m) => m[m.length - 1 - t] === first[first.length - 1 - t])) t++;
  let head = first.slice(0, h).replace(/[^\s"(]+$/, "").replace(/(?:[^\s"(]+ (?:<->|->|--) )+$/, "");
  let tail = first.slice(first.length - t).replace(/^[^\s"):;,]+/, "").replace(/^(?: (?:<->|->|--) [^\s"):;,]+)+/, "");
  if ((head + tail).trim().length < MIN_SHARED) head = tail = "";
  return { head, tail };
}

/** Groups by code, severity and `view`, in the order of first appearance. */
export function groupDiagnostics(diags: Diagnostic[]): DiagnosticGroup[] {
  const byKey = new Map<string, Diagnostic[]>();
  for (const d of diags) {
    const key = `${d.code} ${d.severity} ${d.view ?? ""}`;
    const list = byKey.get(key);
    if (list) list.push(d);
    else byKey.set(key, [d]);
  }
  return [...byKey.values()].map((list) => {
    const { code, severity, view, message, hint } = list[0]!;
    const sameMessage = list.every((d) => d.message === message);
    const sameHint = list.every((d) => d.hint === hint);
    const { head, tail } = sameMessage ? { head: "", tail: "" } : sharedEnds(list.map((d) => d.message));
    const template = sameMessage ? message : head + tail === "" ? undefined : `${head}…${tail}`;
    return {
      code,
      severity,
      ...(view === undefined ? {} : { view }),
      count: list.length,
      ...(template === undefined ? {} : { message: template }),
      ...(sameHint && hint !== undefined ? { hint } : {}),
      items: list.map((d) => ({
        path: d.path,
        ...(sameMessage ? {} : { detail: d.message.slice(head.length, d.message.length - tail.length) }),
        ...(!sameHint && d.hint !== undefined ? { hint: d.hint } : {}),
        ...(d.line === undefined ? {} : { line: d.line }),
        ...(d.suggestions?.length ? { suggestions: d.suggestions } : {}),
      })),
    };
  });
}

const where = (i: DiagnosticItem): string => `${ptr(i.path)}${i.line != null ? ` (line ${i.line})` : ""}`;
const similar = (i: DiagnosticItem): string => (i.suggestions ? ` (similar: ${i.suggestions.join(", ")})` : "");

/** A code that repeats is written once, with its count, one line per item and the shared hint once. */
export function formatDiagnosticsText(diags: Diagnostic[], max = 50): string {
  if (diags.length === 0) return "✓ no problems found";
  const lines: string[] = [];
  let left = max;
  for (const g of groupDiagnostics(diags)) {
    if (left <= 0) break;
    const sev = g.severity === "error" ? "E" : "W";
    const items = g.items.slice(0, left);
    left -= items.length;
    const of = g.view === undefined ? "" : `  [in view ${g.view}]`;
    if (g.count === 1) {
      const i = g.items[0]!;
      lines.push(`${g.code}  ${sev} ${where(i)}${of}  ${g.message}${similar(i)}`);
      if (g.hint) lines.push(`      ↳ ${g.hint}`);
      continue;
    }
    lines.push(`${g.code}  ${sev} ×${g.count}${of}${g.message === undefined ? "" : `  ${g.message}`}`);
    for (const i of items) {
      lines.push(`      ${where(i)}${i.detail === undefined ? "" : `  ${i.detail}`}${similar(i)}`);
      if (i.hint) lines.push(`        ↳ ${i.hint}`);
    }
    if (g.hint) lines.push(`      ↳ ${g.hint}`);
  }
  if (diags.length > max) lines.push(`…and ${diags.length - max} more`);
  const e = diags.filter((d) => d.severity === "error").length;
  const w = diags.length - e;
  lines.push(`\n${e} error, ${w} warning`);
  return lines.join("\n");
}

export function formatDiagnosticsJson(diags: Diagnostic[]): string {
  return JSON.stringify(diags, null, 2);
}

/** R34: 1 if there are errors, 2 if there are warnings (with strict), 0 otherwise. */
export function exitCodeFor(diags: Diagnostic[], strict = false): 0 | 1 | 2 {
  if (diags.some((d) => d.severity === "error")) return 1;
  if (strict && diags.some((d) => d.severity === "warning")) return 2;
  return 0;
}
