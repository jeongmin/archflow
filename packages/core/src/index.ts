/**
 * Public API of @archflow/core: contract types + validation, resolution and patching (pure TS, no
 * DOM or React dependency).
 */
export * from "./types.js";
export * from "./route-contract.js";
export * from "./polyline.js";
export * from "./constants.js";
// App chrome tokens: a different layer from the document theme (constants; see its header table).
export * from "./tokens.js";
export * from "./normalize.js";
// Header band height: one implementation shared by coordinates, canvas and export rendering (#40).
export * from "./header.js";
// Label text width estimate and padding, shared by automatic width, export and lint.
export * from "./text.js";
export * from "./shape.js";
// Leaf content geometry, shared by export and canvas.
export * from "./leafContent.js";
// Label tag colors derived from the line color, shared by export and canvas.
export * from "./color.js";
// Dark mode: the color conversion, and the colors renderers add themselves, per mode.
export * from "./scheme.js";
// Arrowhead shapes and the shortened line under them, shared by export and canvas.
export * from "./marker.js";
export * from "./hash.js";
export * from "./edgestring.js";
export { SCHEMA, KNOWN_KEYS } from "./schema.js";
export { validate, globMatch } from "./validate.js";
export { resolve } from "./resolve.js";
export { applyOps, isValidInsertIndex, reverseEdgeDef } from "./patch.js";
