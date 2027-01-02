/**
 * Handlers of the four MCP tools: file I/O happens only in this module (spec ai-feedback-loop §6).
 *
 * - `diagram_read`   reads the structure (outline · yaml · normalized)
 * - `diagram_render` validation + layout + W4xx diagnostics + PNG image (`runCheck` + `svgToPng`)
 * - `diagram_write`  writes the full YAML (transaction)
 * - `diagram_patch`  applies a DocPatchOp list (transaction, cascade expansion)
 *
 * Diagnostics leave this module grouped by code (`groupDiagnostics`), so that a repeated one does not
 * repeat its message and hint.
 *
 * **Writes are transactions.** If the result has validation errors or trips the position guard, not
 * a single byte of the file changes and only the diagnostics are returned.
 *
 * **EOL is handled only at the disk boundary** (the decision that closes #43 at the consumer
 * boundary). The original EOL is read with `readEolInfo`, everything is processed as LF internally,
 * and `restoreEol` puts it back on write. This is the same structure as the studio `editorStore`
 * folding to LF at the disk boundary (#32, "only LF inside the app"), so io still receives only LF.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { parse } from "yaml";
import { plural } from "@archflow/core";
import type { Diagnostic, DocPatchOp } from "@archflow/core";
import {
  applyOpsToSourceReported, checkSource, lineAt, readEolInfo, restoreEol, toLf, validateSource, withLines,
} from "@archflow/io";
import type { EolInfo, SourceIssue } from "@archflow/io";
import { runCheck, svgToPng, pngBackground, groupDiagnostics } from "@archflow/cli";
import { guardCoordinates } from "./guard.js";
import type { GuardViolation } from "./guard.js";
import { expandOps } from "./expand.js";
import { buildOutline } from "./outline.js";

// ══════════════════════════════════════════════════════════════════
// Result types (structurally compatible with the SDK's CallToolResult)
// ══════════════════════════════════════════════════════════════════

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  [key: string]: unknown;
  content: ToolContent[];
  isError?: boolean;
}

const text = (t: string): ToolContent => ({ type: "text", text: t });
// JSON without indentation saves tokens (there can be dozens of diagnostics).
const json = (v: unknown): ToolContent => text(JSON.stringify(v));
const fail = (message: string): ToolResult => ({ content: [text(message)], isError: true });

// ══════════════════════════════════════════════════════════════════
// Input schemas
// ══════════════════════════════════════════════════════════════════

const fileArg = z
  .string()
  .describe("**Absolute path** of the diagram file. Must end in `.arch.yaml` (relative paths and other extensions are rejected)");

const nodeId = z.string().describe("Node id (starts with a lowercase letter; lowercase letters, digits, _ and -)");
const parentId = z.string().nullable().describe("Parent container id. null for the top level");
const index = z.number().int().min(0).optional().describe("Position among the siblings, from 0. Omit to append");
const nodeDef = z
  .looseObject({ id: nodeId })
  .describe("NodeDef: id, label, sublabel, variant, icon, tags, children, and so on. **Do not write position or size**");

/** Position fields (`position`, `size`) are left out on purpose: writing them is rejected (AGENTS.md §1). */
const NODE_SET_FIELDS = [
  "label", "sublabel", "variant", "icon", "endpoint", "tags", "z", "header", "layout", "collapsed", "style", "badges",
] as const;
const EDGE_SET_FIELDS = ["kind", "tags", "label", "fromSide", "toSide", "routing", "style", "waypoints"] as const;
const edgeId = z.string().describe("Edge id: the explicit id, or `from->to~n` (the nth edge of the same from/to pair, from 0)");

export const patchOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("node.add"), parentId, index, node: nodeDef }),
  z
    .object({ op: z.literal("node.remove"), id: nodeId })
    .describe("Deletes the node and all its descendants. The server also removes references from edges and views (cascade)"),
  z
    .object({ op: z.literal("node.move"), id: nodeId, parentId, index })
    .describe("Moves the node to another parent or changes its order. If the parent changes, the server clears position"),
  z.object({
    op: z.literal("node.set"),
    id: nodeId,
    field: z.enum(NODE_SET_FIELDS),
    value: z.unknown().describe("New value. Omit to remove the field"),
  }),
  z
    .object({ op: z.literal("node.rename"), id: nodeId, newId: nodeId })
    .describe("Changes the id. References in edges and views change too"),
  z
    .object({ op: z.literal("node.wrap"), ids: z.array(nodeId).min(1), container: nodeDef })
    .describe("Wraps sibling nodes in a new container"),
  z.object({ op: z.literal("node.unwrap"), id: nodeId }).describe("Dissolves the container and moves its children up one level"),
  z.object({
    op: z.literal("edge.add"),
    edge: z.looseObject({ from: nodeId, to: nodeId }).describe("EdgeDef: from, to, kind, tags, label, and so on"),
    index,
  }),
  z.object({ op: z.literal("edge.remove"), id: edgeId }),
  z.object({
    op: z.literal("edge.set"),
    id: edgeId,
    field: z.enum(EDGE_SET_FIELDS),
    value: z.unknown().describe("New value. Omit to remove the field"),
  }),
  z.object({ op: z.literal("edge.reverse"), id: edgeId }).describe("Reverses the direction"),
  z
    .object({ op: z.literal("view.upsert"), view: z.looseObject({ id: z.string() }) })
    .describe("Sets the whole view to this value (adds it if missing)"),
  z.object({ op: z.literal("view.remove"), id: z.string() }),
]);

export const readInput = {
  file: fileArg,
  format: z
    .enum(["outline", "yaml", "normalized"])
    .optional()
    .describe("outline (default): node tree, edges, and names only, fewest tokens · yaml: full source · normalized: validated, normalized document as JSON"),
};

export const renderInput = {
  file: fileArg,
  view: z.string().optional().describe("Id of the view to check and render; all is the whole document. Omit to check the whole document, plus what only its default view has wrong, and get the picture a person sees on opening it: the view with default: true, or everything if there is none. An id the document does not define is an error"),
  image: z.boolean().optional().describe("Whether to return a PNG image as well. Default true"),
  theme: z
    .enum(["light", "dark"])
    .optional()
    .describe("Renders in this mode instead of the theme.mode of the document; the file is not changed. Omit to follow the document"),
};

export const writeInput = {
  file: fileArg,
  yaml: z.string().describe("The full YAML to write. Copy existing position, size, and comments as they are"),
  create: z
    .boolean()
    .optional()
    .describe("true creates a new file (rejected if it exists). false or omitted overwrites an existing file only (rejected if missing)"),
};

export const patchInput = {
  file: fileArg,
  ops: z.array(patchOpSchema).min(1).describe("DocPatchOps to apply in order. If any fails, all are canceled"),
};

type Infer<T extends z.ZodRawShape> = z.infer<z.ZodObject<T>>;
export type ReadArgs = Infer<typeof readInput>;
export type RenderArgs = Infer<typeof renderInput>;
export type WriteArgs = Infer<typeof writeInput>;
/** `ops` is `DocPatchOp[]` so that direct calls (tests) that skip the schema are accepted too. */
export type PatchArgs = { file: string; ops: DocPatchOp[] };

// ══════════════════════════════════════════════════════════════════
// Common
// ══════════════════════════════════════════════════════════════════

/** The reason a path rule is violated, or null if it passes. */
export function checkFilePath(file: unknown): string | null {
  if (typeof file !== "string" || file === "") return "file is empty";
  if (!path.isAbsolute(file)) return `file must be an absolute path: ${file}`;
  if (!file.endsWith(".arch.yaml")) return `file must end in .arch.yaml: ${file}`;
  return null;
}

function readRaw(file: string): string {
  // Node does not strip a leading BOM when reading as utf8, so the bytes are preserved on rewrite.
  return fs.readFileSync(file, "utf8");
}

/** A syntax error has no path, so its line comes from the range the parser gave. */
function issueToJson(issue: SourceIssue, lfSource: string): Diagnostic {
  const d = { ...issue.diagnostic };
  if (d.path.length === 0 && issue.span !== null && d.line === undefined) {
    d.line = lineAt(lfSource, issue.span.start);
  }
  return d;
}

function eolNotes(info: EolInfo): string[] {
  if (!info.mixed) return [];
  const name = info.eol === "\r\n" ? "CRLF" : info.eol === "\r" ? "CR" : "LF";
  return [`The original file had mixed line endings, so it was written with the dominant one (${name})`];
}

interface WriteOutcome {
  applied: boolean;
  file: string;
  violations: GuardViolation[];
  warnings: string[];
  notes: string[];
  [extra: string]: unknown;
}

/** Error and warning counts next to the grouped diagnostics, with their lines in `source`. */
function report(source: string, diagnostics: Diagnostic[]) {
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  return { errorCount: errors, warningCount: diagnostics.length - errors, diagnostics: groupDiagnostics(withLines(source, diagnostics)) };
}

/** A document with everything on one line would repeat itself in every item. */
const PATCHED_TEXT_MAX = 200;

/**
 * `report` for a patch that was rejected. `source` exists nowhere: the caller sent ops, and the file is
 * unchanged. A line number in it would look like a line of the file, so each item gives the text of that
 * line instead. A line of the file is not derived from it: a patch can add, remove and rewrite lines.
 */
function reportOfPatched(source: string, diagnostics: Diagnostic[]) {
  const lines = source.split("\n");
  const textAt = (line: number): string => {
    const t = (lines[line - 1] ?? "").trim();
    return t.length > PATCHED_TEXT_MAX ? `${t.slice(0, PATCHED_TEXT_MAX)}…` : t;
  };
  const r = report(source, diagnostics);
  return {
    ...r,
    diagnostics: r.diagnostics.map((g) => ({
      ...g,
      items: g.items.map(({ line, ...item }) => (line === undefined ? item : { ...item, patchedText: textAt(line) })),
    })),
  };
}

const PATCHED_NOTE = "path and patchedText (the text of the line at path) in diagnostics are of the document the patch "
  + "would have produced, not of the file: change the ops, or read the file with diagram_read for its own lines";

/** What `view` on a diagnostic means, or undefined when none has it. */
function viewNote(diagnostics: readonly Diagnostic[]): string | undefined {
  const view = diagnostics.find((d) => d.view !== undefined)?.view;
  return view === undefined ? undefined
    : `diagnostics with view: "${view}" are defects of the default view that the whole document does not have; the others and stats are of the whole document`;
}

/**
 * The result of a write that went through: the file now holds `source`, so the check of
 * `diagram_render` runs on it (without the picture) and its layout diagnostics join the validation
 * diagnostics. A failing check does not fail the write, which has already happened.
 */
async function applied(outcome: WriteOutcome, source: string, validation: Diagnostic[]): Promise<ToolResult> {
  let diagnostics = validation;
  try {
    const checked = await runCheck(source);
    diagnostics = [...validation, ...checked.diagnostics.filter((d) => d.code.startsWith("W4"))];
    outcome.stats = checked.stats ?? null;
    const ofView = viewNote(diagnostics);
    outcome.notes.push(
      checked.stats
        ? "diagnostics include the layout check; call diagram_render to see the picture"
        : "The layout was not checked because the file still has errors; see diagnostics",
      ...(ofView === undefined ? [] : [ofView]),
    );
  } catch (e) {
    outcome.stats = null;
    outcome.notes.push(`The file was written, but the layout check failed: ${(e as Error).message}`);
  }
  return { content: [json({ ...outcome, ...report(source, diagnostics) })] };
}

/**
 * The last step of the transaction: writes only if the guard and validation pass. If the file changed
 * since it was read (a person saved it in an editor), it is not overwritten.
 */
async function commit(args: {
  file: string;
  /** The source as read (`null` for a new file): the comparison base, EOL and BOM come from it. */
  raw: string | null;
  /** The new source to apply (LF). */
  after: string;
  /** `after` comes from ops: the caller has not seen it, so a rejection must not give lines of it. */
  fromOps?: boolean;
  renames?: ReadonlyMap<string, string>;
  extra?: Record<string, unknown>;
  extraWarnings?: string[];
}): Promise<ToolResult> {
  const { file, raw, after } = args;
  const before = raw === null ? null : toLf(raw);
  const eol: EolInfo = raw === null ? { eol: "\n", mixed: false } : readEolInfo(raw);
  const guard = guardCoordinates(before, after, args.renames ? { renames: args.renames } : {});
  const check = checkSource(after, before ?? undefined);
  const diagnostics = check.issues.map((i) => issueToJson(i, after));
  const outcome: WriteOutcome = {
    applied: false,
    file,
    violations: guard.violations,
    warnings: [...(args.extraWarnings ?? []), ...guard.warnings],
    notes: [],
    ...args.extra,
  };
  const rejected = (): ToolResult => {
    if (args.fromOps && diagnostics.length > 0) outcome.notes.push(PATCHED_NOTE);
    const reported = args.fromOps ? reportOfPatched(after, diagnostics) : report(after, diagnostics);
    return { content: [json({ ...outcome, ...reported })], isError: true };
  };
  if (guard.violations.length > 0 || !check.ok) {
    outcome.notes.push(
      guard.violations.length > 0
        ? "The coordinate guard blocked this, and the file was not changed. Keep position and size as in the original"
        : "There are validation errors, and the file was not changed. Fix the errors in diagnostics and try again",
    );
    return rejected();
  }

  // The BOM is a byte property of the original: restore it if the original had it, even if the new
  // YAML does not.
  let body = after;
  if (raw?.startsWith("﻿") && !body.startsWith("﻿")) body = `﻿${body}`;
  const out = restoreEol(body, eol.eol);
  if (raw !== null && fs.existsSync(file) && readRaw(file) !== raw) {
    outcome.notes.push("The file changed after it was read (someone may be editing it). Read it again with diagram_read and retry");
    return rejected();
  }
  if (out === raw) {
    outcome.applied = true;
    outcome.notes.push("No change: the result is byte-for-byte identical to the original");
    return applied(outcome, after, diagnostics);
  }
  if (raw === null) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // A new file is created only if absent (wx), so a file that appeared after the check is not
    // overwritten.
    try {
      fs.writeFileSync(file, out, { encoding: "utf8", flag: "wx" });
    } catch {
      outcome.notes.push("A file appeared at this path in the meantime. Read it with diagram_read and retry without create");
      return rejected();
    }
  } else {
    fs.writeFileSync(file, out, "utf8");
  }
  outcome.applied = true;
  outcome.notes.push(...eolNotes(eol), "Applied");
  return applied(outcome, after, diagnostics);
}

// ══════════════════════════════════════════════════════════════════
// Handlers
// ══════════════════════════════════════════════════════════════════

/** Reads an existing file. A bad path or a missing file gives an error result. */
function readExisting(file: string): { raw: string } | { error: ToolResult } {
  const bad = checkFilePath(file);
  if (bad) return { error: fail(bad) };
  if (!fs.existsSync(file)) return { error: fail(`File not found: ${file}`) };
  return { raw: readRaw(file) };
}

export async function diagramRead(args: ReadArgs): Promise<ToolResult> {
  const r = readExisting(args.file);
  if ("error" in r) return r.error;
  const source = toLf(r.raw);
  switch (args.format ?? "outline") {
    case "yaml":
      return { content: [text(source)] };
    case "normalized": {
      let data: unknown;
      try {
        data = parse(source);
      } catch (e) {
        return fail(`Could not parse YAML: ${(e as Error).message}`);
      }
      const { doc, diagnostics } = validateSource(source, data);
      return { content: [json({ doc: doc ?? null, diagnostics: groupDiagnostics(withLines(source, diagnostics)) })] };
    }
    case "outline":
      return { content: [text(buildOutline(source, path.basename(args.file)))] };
  }
}

/** Target cap on a PNG side (px). Larger scales down: clients shrink it anyway, replies only grow. */
const PNG_MAX_EDGE = 2400;
const PNG_MAX_SCALE = 2;

export async function diagramRender(args: RenderArgs): Promise<ToolResult> {
  const r = readExisting(args.file);
  if ("error" in r) return r.error;
  const source = toLf(r.raw);
  const result = await runCheck(source, {
    view: args.view ?? null,
    ...(args.theme ? { theme: args.theme } : {}),
  });
  const errors = result.diagnostics.filter((d) => d.severity === "error").length;
  // Only with a picture: without one, the whole document is all that the result is about.
  const shown = args.image === false ? undefined : result.defaultView;
  const ofView = viewNote(result.diagnostics);
  const scope = ofView ?? "diagnostics and stats are of the whole document";
  const summary = {
    file: args.file,
    exitCode: result.exitCode,
    errors,
    warnings: result.diagnostics.length - errors,
    stats: result.stats ?? null,
    diagnostics: groupDiagnostics(withLines(source, result.diagnostics)),
    ...(result.svg === undefined ? { note: "Not rendered because of validation errors; fix the errors first" } : {}),
    ...(shown !== undefined ? {
      view: shown,
      note: `The picture shows "${shown}", the default view of the document; ${scope}. Use view: "all" to see everything, view: "${shown}" to check that view alone`,
    } : ofView !== undefined ? { note: ofView } : {}),
  };
  const content: ToolContent[] = [json(summary)];
  if (result.svg !== undefined && args.image !== false) {
    const b = result.scene?.bounds;
    const longest = b === undefined ? 0 : Math.max(b.w, b.h);
    const scale = longest > 0 ? Math.min(PNG_MAX_SCALE, PNG_MAX_EDGE / longest) : PNG_MAX_SCALE;
    const png = await svgToPng(result.svg, { scale, background: pngBackground(result.scene!.theme) });
    content.push({ type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" });
  }
  return { content };
}

export async function diagramWrite(args: WriteArgs): Promise<ToolResult> {
  const bad = checkFilePath(args.file);
  if (bad) return fail(bad);
  const exists = fs.existsSync(args.file);
  if (args.create === true && exists) return fail(`The file already exists (create: true is only for new files): ${args.file}`);
  if (args.create !== true && !exists) return fail(`File not found. To create it, use create: true: ${args.file}`);

  return commit({ file: args.file, raw: exists ? readRaw(args.file) : null, after: toLf(args.yaml) });
}

export async function diagramPatch(args: PatchArgs): Promise<ToolResult> {
  const r = readExisting(args.file);
  if ("error" in r) return r.error;
  if (!Array.isArray(args.ops) || args.ops.length === 0) return fail("ops is empty");

  const raw = r.raw;
  const before = toLf(raw);
  const expanded = expandOps(before, args.ops);
  if (!expanded.ok) {
    return {
      content: [json({ applied: false, file: args.file, errors: expanded.errors, notes: ["The file was not changed"] })],
      isError: true,
    };
  }
  let after: string;
  let expandedAliases = 0;
  try {
    const r = applyOpsToSourceReported(before, expanded.ops);
    after = r.source;
    expandedAliases = r.report.expandedAliases;
  } catch (e) {
    return {
      content: [json({ applied: false, file: args.file, errors: [(e as Error).message], notes: ["The file was not changed"] })],
      isError: true,
    };
  }
  return commit({
    file: args.file,
    raw,
    after,
    fromOps: true,
    renames: expanded.renames,
    extra: { appliedOps: expanded.ops },
    extraWarnings:
      expandedAliases > 0
        ? [`Expanded ${plural(expandedAliases, "YAML alias", "YAML aliases")} to literals; they no longer share the anchor`]
        : [],
  });
}
