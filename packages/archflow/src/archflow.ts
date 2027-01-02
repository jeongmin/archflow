#!/usr/bin/env node
/**
 * `archflow` of the published package: the CLI, plus `archflow mcp` for the server, so that
 * `npx -y @anitoy/archflow mcp` registers it in one line. The dispatch lives here because
 * `@archflow/mcp` depends on the CLI package, not the other way round.
 */
import type { HostCommand } from "../../cli/src/commands.js";

const MCP: HostCommand = { name: "mcp", summary: "Start the MCP server on stdio (takes no file; archflow-mcp is the same)" };

const HELP = `Usage: archflow mcp

Start the MCP server on stdio. An MCP client runs this; archflow-mcp is the same server.

Example:
  claude mcp add --scope user archflow -- npx -y @anitoy/archflow mcp`;

const argv = process.argv.slice(2);
const [first, ...rest] = argv;
const isHelp = (a: string) => a === "--help" || a === "-h";

if ((first === "help" && rest[0] === "mcp") || (first === "mcp" && rest.some(isHelp))) {
  process.stdout.write(HELP + "\n");
} else if (first === "mcp") {
  if (rest.length) {
    process.stderr.write(`archflow mcp takes no arguments, not "${rest[0]}"\n`);
    process.exitCode = 2;
  } else {
    // Importing the server entry starts it.
    await import("../../mcp/src/server.js");
  }
} else {
  const { runCli } = await import("../../cli/src/run.js");
  runCli(argv, [MCP]);
}
