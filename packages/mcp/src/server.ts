#!/usr/bin/env node
/**
 * stdio entry point of the archflow MCP server: spec ai-feedback-loop §6.
 *
 * The file is the source of truth, so it does not talk to the studio. The studio picks up changes by
 * watching files.
 * Run: `npx tsx packages/mcp/src/server.ts` (the global command is `bin/archflow-mcp`).
 * stdout is reserved for JSON-RPC: logs go to stderr only.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./mcp.js";

createServer()
  .connect(new StdioServerTransport())
  .catch((e: unknown) => {
    process.stderr.write(`archflow-mcp: ${(e as Error).stack ?? String(e)}\n`);
    process.exit(1);
  });
