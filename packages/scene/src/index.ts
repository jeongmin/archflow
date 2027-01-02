/**
 * @archflow/scene public API: compile(ResolvedModel+LayoutResult+ViewState→Scene).
 * Settles view projection, collapse lift/merge and routing. Pure TS, no DOM/React dependency
 * (IR stage 3, R27).
 */
export { compile } from "./compile.js";
export type { CompileOptions } from "./compile.js";
export { straightRouter } from "./router.js";
export type { Projection } from "./projection.js";
export { assignCorners, endShape } from "./corners.js";
export type { EndShape } from "./corners.js";
export { lintScene } from "./lint.js";
export type { LintContext } from "./lint.js";
