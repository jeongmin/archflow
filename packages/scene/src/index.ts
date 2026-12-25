/**
 * @archflow/scene 공개 API — compile(ResolvedModel+LayoutResult+ViewState→Scene).
 * 뷰 투영·collapse 승격/병합·라우팅 확정. 순수 TS, DOM/React 무의존 (IR 3단, R27).
 */
export { compile } from "./compile.js";
export type { CompileOptions } from "./compile.js";
export { straightRouter } from "./router.js";
export type { Projection } from "./projection.js";
export { lintScene } from "./lint.js";
export type { LintContext } from "./lint.js";
