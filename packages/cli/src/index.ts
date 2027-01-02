/** Programmatic API of @archflow/cli (testable, pure entry point). */
export * from "./format-diagnostics.js";
export { COMMANDS, helpText, parseArgs } from "./commands.js";
export type { CommandSpec, FlagSpec, HostCommand, Parsed } from "./commands.js";
export { version, readDoc } from "./release.js";
export type { DocFile } from "./release.js";
export { runValidate } from "./validate.js";
export type { ValidateResult } from "./validate.js";
export { render } from "./render.js";
export type { RenderResult } from "./render.js";
export { runCheck } from "./check.js";
export type { CheckResult } from "./check.js";
export { svgToPng, pngBackground } from "./png.js";
