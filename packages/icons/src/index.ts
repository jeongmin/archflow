/**
 * @archflow/icons: pack registry (R7). Bundles official AWS architecture icons + simple-icons inline.
 * Example keys: "aws/rds", "aws/lambda", "docker", "nginx", "user". Icons are inlined in
 * registry.generated.ts, so there are 0 external requests (R30). core.resolve handles icon key
 * resolution (alias/autoById).
 */
export { ICON_SVGS, ICON_DATA_URIS, ICON_DARK_DATA_URIS } from "./registry.generated.js";
import { ICON_SVGS, ICON_DATA_URIS, ICON_DARK_DATA_URIS } from "./registry.generated.js";

/** The source SVG string for a key. undefined for unknown keys and PNG-shipped icons (aws/*). */
export function getIconSvg(key: string | undefined): string | undefined {
  return key ? ICON_SVGS[key] : undefined;
}

/**
 * The data URI for a key (undefined if none). Usable directly in <img src>/<image href>.
 *
 * `mode` is that of the box the icon stands on. An icon drawn in one dark ink (`user`, `anthropic`) has
 * a light variant for `dark`, because it has no plate of its own and would vanish there. The others are
 * the same file in both modes. The variant is part of the registry, not a CSS filter: the PNG export
 * rasterizes without CSS.
 */
export function getIconDataUri(key: string | undefined, mode: "light" | "dark" = "light"): string | undefined {
  if (!key) return undefined;
  return (mode === "dark" ? ICON_DARK_DATA_URIS[key] : undefined) ?? ICON_DATA_URIS[key];
}

/** List of registered icon keys. */
export function iconKeys(): string[] {
  return Object.keys(ICON_DATA_URIS);
}
