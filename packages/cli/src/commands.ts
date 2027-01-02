/**
 * The commands of the CLI and their flags. The argument parser and the help text both read this
 * table, so a flag cannot exist in one and be missing from the other.
 */
import { suggest } from "@archflow/core";

export interface FlagSpec {
  name: string;
  /** Present when the flag takes a value: how the value is shown in usage. */
  value?: string;
  /** The only values accepted. */
  values?: readonly string[];
  help: string;
}

export type CommandName = "validate" | "check" | "fmt" | "export";

export interface CommandSpec {
  name: CommandName;
  summary: string;
  file: string;
  flags: readonly FlagSpec[];
  example: string;
  exits: readonly (readonly [number, string])[];
}

const JSON_FLAG: FlagSpec = { name: "--json", help: "Print the diagnostics as a JSON array, one entry per item" };
const STRICT: FlagSpec = { name: "--strict", help: "Exit 2 when there are warnings" };
const VIEW: FlagSpec = {
  name: "--view", value: "id",
  help: "Draw this view (all: everything). Without it: the view with default: true, or else everything",
};
const CHECK_VIEW: FlagSpec = {
  name: "--view", value: "id",
  help: "Check and draw this view only. Without it: check everything, and draw the default view if there is one"
    + " (defects that only it has are marked \"in view <id>\")",
};
const THEME: FlagSpec = {
  name: "--theme", value: "light|dark", values: ["light", "dark"],
  help: "Draw in this mode instead of the theme.mode of the document",
};
const EXPORT_THEME: FlagSpec = {
  name: "--theme", value: "light|dark|both", values: ["light", "dark", "both"],
  help: `${THEME.help}. both: the light picture goes to each output path and the dark one to the same path `
    + "with -dark before its last extension (out.png and out-dark.png); needs an output flag",
};
const OUTPUT_FLAGS = ["--svg", "--html", "--png"];
const CHECK_EXITS = [
  [0, "no errors"], [1, "errors, or the file cannot be read"], [2, "warnings under --strict, or a usage error"],
] as const;

export const COMMANDS: readonly CommandSpec[] = [
  {
    name: "validate",
    summary: "Check syntax and references (no layout)",
    file: "file.arch.yaml",
    flags: [JSON_FLAG, STRICT],
    example: "archflow validate diagram.arch.yaml --json",
    exits: CHECK_EXITS,
  },
  {
    name: "check",
    summary: "Validate, lay out and report layout problems",
    file: "file.arch.yaml",
    flags: [JSON_FLAG, STRICT, CHECK_VIEW, THEME, { name: "--png", value: "out.png", help: "Also save the picture as a PNG" }],
    example: "archflow check diagram.arch.yaml --png diagram.png",
    exits: CHECK_EXITS,
  },
  {
    name: "fmt",
    summary: "Print the document as the editor would save it",
    file: "file",
    flags: [{ name: "--write", help: "Rewrite the file instead of printing (not with -)" }],
    example: "archflow fmt diagram.arch.yaml --write",
    exits: [[0, "done"], [1, "the file cannot be read or parsed"], [2, "usage error"]],
  },
  {
    name: "export",
    summary: "Render to SVG, HTML or PNG (SVG on stdout without an output flag)",
    file: "file",
    flags: [
      { name: "--svg", value: "out.svg", help: "Save as SVG" },
      { name: "--html", value: "out.html", help: "Save as a standalone HTML page" },
      { name: "--png", value: "out.png", help: "Save as PNG" },
      VIEW,
      EXPORT_THEME,
      { name: "--no-motion", help: "Leave the flow dots out of the SVG and HTML" },
    ],
    example: "archflow export diagram.arch.yaml --png diagram.png --theme dark",
    exits: [[0, "written"], [1, "errors in the document or the view, or the file cannot be read"], [2, "usage error"]],
  },
];

const shown = (f: FlagSpec): string => (f.value === undefined ? f.name : `${f.name} ${f.value}`);

export function usageLine(c: CommandSpec): string {
  return `archflow ${c.name} <${c.file}> ${c.flags.map((f) => `[${shown(f)}]`).join(" ")}`;
}

function table(rows: readonly (readonly [string, string])[]): string {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`).join("\n");
}

/** A command that the program around the CLI adds and runs itself (`mcp` in the published package). */
export interface HostCommand {
  name: string;
  summary: string;
}

export function helpText(command?: CommandSpec, host: readonly HostCommand[] = []): string {
  if (!command) {
    return [
      "Usage: archflow <command> <file> [flags]",
      "",
      "Commands:",
      table([...COMMANDS, ...host].map((c) => [c.name, c.summary])),
      "",
      "Help of a command: archflow <command> --help",
      "Version:           archflow --version",
      "A file of - reads standard input.",
    ].join("\n");
  }
  return [
    `Usage: ${usageLine(command)}`,
    "",
    `${command.summary}. A file of - reads standard input.`,
    "",
    "Flags:",
    table([...command.flags.map((f) => [shown(f), f.help] as const), ["-h, --help", "Show this help"]]),
    "",
    "Example:",
    `  ${command.example}`,
    "",
    "Exit codes:",
    table(command.exits.map(([code, meaning]) => [String(code), meaning])),
  ].join("\n");
}

export type Parsed =
  | { kind: "help"; command?: CommandSpec }
  | { kind: "version" }
  /** `message` is for stderr; exit 2. */
  | { kind: "error"; message: string }
  | { kind: "run"; command: CommandName; file: string; flags: ReadonlyMap<string, string> };

const isHelp = (a: string | undefined): boolean => a === "--help" || a === "-h";

export function parseArgs(argv: readonly string[], host: readonly HostCommand[] = []): Parsed {
  const [name, ...rest] = argv;
  const find = (n: string | undefined) => COMMANDS.find((c) => c.name === n);
  if (isHelp(name) || name === "help") {
    const command = find(rest[0]);
    return command ? { kind: "help", command } : { kind: "help" };
  }
  if (name === "--version") return { kind: "version" };
  const command = find(name);
  if (!command) {
    const unknown = name === undefined ? "" : `Unknown command "${name}"\n`;
    return { kind: "error", message: `${unknown}Commands: ${[...COMMANDS, ...host].map((c) => c.name).join(" | ")} (see archflow --help)` };
  }
  if (rest.some(isHelp)) return { kind: "help", command };

  const names = command.flags.map((f) => f.name);
  const fail = (message: string): Parsed => ({
    kind: "error",
    message: `${message}\nFlags of archflow ${command.name}: ${names.join(", ")}`,
  });
  const flags = new Map<string, string>();
  const files: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === "-" || !a.startsWith("-")) {
      files.push(a);
      continue;
    }
    const flag = command.flags.find((f) => f.name === a);
    if (!flag) {
      const [before] = a.split("=");
      const equals = command.flags.find((f) => f.name === before && f.value !== undefined);
      if (equals) return fail(`Unknown flag "${a}": write the value after a space, ${shown(equals)}`);
      const near = suggest(a, names, 2)[0];
      return fail(`Unknown flag "${a}"${near ? `; did you mean ${near}?` : ""}`);
    }
    if (flag.value === undefined) {
      flags.set(a, "");
      continue;
    }
    const next = rest[i + 1];
    const value = next === undefined || next.startsWith("--") ? undefined : next;
    if (flag.values && (value === undefined || !flag.values.includes(value))) {
      return fail(`${a} takes ${flag.values.join(" or ")}${value === undefined ? "" : `, not "${value}"`}`);
    }
    if (value === undefined) return fail(`${a} needs a value: ${shown(flag)}`);
    if (!flags.has(a)) flags.set(a, value);
    i++;
  }
  const [file, ...extra] = files;
  if (file === undefined) return { kind: "error", message: `Usage: ${usageLine(command)}` };
  if (extra.length) return fail(`One file at a time; unexpected argument "${extra[0]}"`);
  if (file === "-" && flags.has("--write")) return fail("--write cannot rewrite standard input (-)");
  if (flags.get("--theme") === "both" && !OUTPUT_FLAGS.some((f) => flags.get(f))) {
    return fail(`--theme both writes two files and needs an output flag: ${OUTPUT_FLAGS.join(", ")}`);
  }
  return { kind: "run", command: command.name, file, flags };
}
