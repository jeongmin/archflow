/** Validates a YAML source string → diagnostics + exit code (R34). */
import { parse } from "yaml";
import { validate } from "@archflow/core";
import type { Diagnostic } from "@archflow/core";
import { exitCodeFor } from "./format-diagnostics.js";

export interface ValidateResult {
  diagnostics: Diagnostic[];
  exitCode: 0 | 1 | 2;
}

/** YAML parsing. Returns an E000 diagnostic on failure; kept here so validate and render match. */
export function parseSource(source: string): { data: unknown } | { error: Diagnostic } {
  try {
    return { data: parse(source) };
  } catch (e) {
    const why = (e as Error).message;
    const message = `Could not parse YAML: ${why}`;
    return { error: { code: "E000", severity: "error", path: [], message } };
  }
}

export function runValidate(source: string, opts: { strict?: boolean } = {}): ValidateResult {
  const parsed = parseSource(source);
  if ("error" in parsed) return { diagnostics: [parsed.error], exitCode: 1 };
  const { diagnostics } = validate(parsed.data);
  return { diagnostics, exitCode: exitCodeFor(diagnostics, opts.strict) };
}
