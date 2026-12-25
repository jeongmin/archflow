/** @archflow/cli 프로그램 API (테스트 가능한 순수 진입점). */
export * from "./format-diagnostics.js";
export { runValidate } from "./validate.js";
export type { ValidateResult } from "./validate.js";
export { render } from "./render.js";
export type { RenderResult } from "./render.js";
export { runCheck } from "./check.js";
export type { CheckResult } from "./check.js";
export { svgToPng } from "./png.js";
