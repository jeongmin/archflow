/** @archflow/mcp 프로그램 API — 서버 구성과 테스트 가능한 순수 모듈. */
export { createServer, INSTRUCTIONS } from "./mcp.js";
export { guardCoordinates, lostComments } from "./guard.js";
export type { GuardResult, GuardViolation, CoordField } from "./guard.js";
export { expandOps } from "./expand.js";
export type { ExpandResult } from "./expand.js";
export { buildOutline } from "./outline.js";
export * from "./tools.js";
