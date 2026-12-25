/** @archflow/mcp program API: server configuration and pure, testable modules. */
export { createServer, INSTRUCTIONS } from "./mcp.js";
export { guardCoordinates, lostComments } from "./guard.js";
export type { GuardResult, GuardViolation, CoordField } from "./guard.js";
export { expandOps } from "./expand.js";
export type { ExpandResult } from "./expand.js";
export { buildOutline } from "./outline.js";
export * from "./tools.js";
