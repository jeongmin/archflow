#!/usr/bin/env node
/**
 * archflow MCP 서버 stdio 진입점 — spec ai-feedback-loop §6.
 *
 * 파일이 정본이므로 스튜디오와 통신하지 않는다. 스튜디오는 파일 감시로 변경을 받는다.
 * 실행: `npx tsx packages/mcp/src/server.ts` (전역 명령은 `bin/archflow-mcp`).
 * stdout 은 JSON-RPC 전용이다 — 로그는 stderr 로만 쓴다.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./mcp.js";

createServer()
  .connect(new StdioServerTransport())
  .catch((e: unknown) => {
    process.stderr.write(`archflow-mcp: ${(e as Error).stack ?? String(e)}\n`);
    process.exit(1);
  });
