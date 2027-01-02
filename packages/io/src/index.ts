/**
 * Public API of @archflow/io.
 * WP0: FilePort contract + in-memory/OPFS implementations + polling watch. YAML Document round trip (§10) is WP1.
 */
export * from "./fileport.js";
export * from "./memory-fileport.js";
export * from "./opfs-fileport.js";
export * from "./document.js";
export * from "./unquoted.js";
export * from "./lines.js";
// Anchor graph: the single source of anchor and alias decisions (ADR 0006). Owned by io (byte offsets
// are its concept, so it lives outside core).
export * from "./anchors.js";
// Sole owner of the EOL policy (#32). studio and cli both depend on `@archflow/io`, so this is its place.
export * from "./eol.js";
