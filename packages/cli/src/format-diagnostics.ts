/** Diagnostic formatter (R34, 01-schema §8.2): text for people and agents / --json. */
import type { Diagnostic } from "@archflow/core";

function ptr(path: (string | number)[]): string {
  return path.length ? path.map(String).join(".") : "(root)";
}

export function formatDiagnosticsText(diags: Diagnostic[], max = 50): string {
  if (diags.length === 0) return "✓ no problems found";
  const shown = diags.slice(0, max);
  const lines: string[] = [];
  for (const d of shown) {
    const sev = d.severity === "error" ? "E" : "W";
    const loc = d.line != null ? ` (line ${d.line})` : "";
    const sug = d.suggestions?.length ? ` (similar: ${d.suggestions.join(", ")})` : "";
    lines.push(`${d.code}  ${sev} ${ptr(d.path)}${loc}  ${d.message}${sug}`);
    if (d.hint) lines.push(`      ↳ ${d.hint}`);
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
