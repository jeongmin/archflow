/**
 * @archflow/icons: pack registry (R7). Bundles official AWS architecture icons + simple-icons inline.
 * Example keys: "aws/rds", "aws/lambda", "docker", "nginx", "user". Icons are inlined in
 * registry.generated.ts, so there are 0 external requests (R30). core.resolve handles icon key
 * resolution (alias/autoById).
 */
export { ICON_SVGS, ICON_DATA_URIS } from "./registry.generated.js";
import { ICON_SVGS, ICON_DATA_URIS } from "./registry.generated.js";

/** The source SVG string for a key. undefined for unknown keys and PNG-shipped icons (aws/*). */
export function getIconSvg(key: string | undefined): string | undefined {
  return key ? ICON_SVGS[key] : undefined;
}

/** The data URI for a key (undefined if none). Usable directly in <img src>/<image href>. */
export function getIconDataUri(key: string | undefined): string | undefined {
  return key ? ICON_DATA_URIS[key] : undefined;
}

/** List of registered icon keys. */
export function iconKeys(): string[] {
  return Object.keys(ICON_DATA_URIS);
}
