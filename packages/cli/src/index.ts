/** Programmatic API of @archflow/cli (testable, pure entry point). */
export * from "./format-diagnostics.js";
export { runValidate } from "./validate.js";
export type { ValidateResult } from "./validate.js";
export { render } from "./render.js";
export type { RenderResult } from "./render.js";
export { runCheck } from "./check.js";
export type { CheckResult } from "./check.js";
export { svgToPng, pngBackground } from "./png.js";
