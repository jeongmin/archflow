/** What `export --theme both` adds to an export: where the dark files go and the HTML that shows the pair. */
import { extname } from "node:path";
import { escAttr } from "@archflow/export";

/** `-dark` before the last extension: `out.png` → `out-dark.png`, `out` → `out-dark`. */
export function darkPath(path: string): string {
  const stem = path.slice(0, path.length - extname(path).length);
  return `${stem}-dark${path.slice(stem.length)}`;
}

/**
 * A `<picture>` element that follows the reader's theme, to paste into a README. `path` is the light
 * picture as the user wrote it. A space ends a URL in `srcset`, so it is written as `%20` there.
 */
export function pictureSnippet(path: string, title: unknown): string {
  const alt = (typeof title === "string" && title.replace(/\s+/g, " ").trim()) || "Diagram";
  const dark = darkPath(path).replace(/\s/g, (c) => encodeURIComponent(c));
  return [
    "<picture>",
    `  <source media="(prefers-color-scheme: dark)" srcset="${escAttr(dark)}">`,
    `  <img alt="${escAttr(alt)}" src="${escAttr(path)}">`,
    "</picture>",
  ].join("\n");
}
