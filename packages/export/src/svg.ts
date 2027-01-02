/**
 * Scene → SVG string renderer. The renderer does not compute (06-export §1.2): it draws only the
 * final geometry and styles of the Scene. No DOM dependency, deterministic (no random numbers or
 * timestamps).
 *
 * Instead of <marker> defs, markers are drawn as shapes directly at the coordinates (06-export §4.1
 * compatMode: avoids marker rendering bugs in Office, Illustrator and the like, and keeps
 * determinism).
 */
import type {
  Scene, SceneNode, SceneEdge, Vec2, ArrowMarker, ResolvedTheme, DiagramPalette, Sheen, ThemeMode,
} from "@archflow/core";
// core owns the header band height: it **must equal** what layout reserved (#40).
import {
  EDGE_ARROW,
  EDGE_FLOW,
  EDGE_LABEL_TAG,
  HEADER_LINE_H,
  MARKER_SHAPES,
  SUBLABEL_EXTRA_H,
  bodyPath,
  drawnShape,
  headerHeight,
  edgeLabelAnchor,
  edgeLabelColors,
  edgeLabelRect,
  isInvisible,
  leafContent,
  nodeIcon,
  nodeMode,
  nodeShadow,
  nodeSheen,
  outlinePath,
  paletteFor,
  textOverflows,
  trimEdgePath,
} from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import {
  DEFAULT_PADDING,
  HEADER_H,
  ICON_SIZE,
  NODE_PAD,
  escAttr,
  escText,
  estimateTextWidth,
  num,
  mergeTheme,
  dashArray,
  type ThemeOverride,
} from "./util.js";
import { renderLegend } from "./legend.js";

export interface SvgOptions {
  /** Overrides of the scene's theme, drawn as they are. Unspecified fields come from the document */
  theme?: ThemeOverride;
  /** Outer padding of the viewBox. Default 24 */
  padding?: number;
  /**
   * Font embedding. If true, inlines a font stack <style> (0 external references). Embedding actual
   * woff2 subset binaries needs font assets and is Phase 2 (R40).
   */
  fontEmbed?: boolean;
  /**
   * Draws the flow overlay (moving dots) on edges that flow. Default false: only the SVG and HTML
   * file outputs opt in, so a raster or print path that forgets the option stays correct.
   */
  motion?: boolean;
}

/**
 * One rule set covers every flowing edge because they share one period. The overlay carries
 * `opacity="0"` and only the keyframes raise it, so anything that does not run the animation (print,
 * reduced motion, a viewer without CSS animation) shows the plain line.
 */
const FLOW_CSS = [
  `@keyframes ${EDGE_FLOW.name}{from{stroke-dashoffset:${EDGE_FLOW.gap};opacity:1}to{stroke-dashoffset:0;opacity:1}}`,
  `.${EDGE_FLOW.name}{animation:${EDGE_FLOW.name} ${EDGE_FLOW.duration} linear infinite}`,
  `@media print,(prefers-reduced-motion:reduce){.${EDGE_FLOW.name}{animation:none}}`,
].join("\n");

type ShadowLevel = keyof DiagramPalette["nodeShadow"];

const shadowId = (level: ShadowLevel): string => `af-shadow-${level}`;

/**
 * One filter per shadow level, shared by every box that uses it. Spelled out in SVG 1.1 primitives
 * because `feDropShadow` is newer and unknown to some editors. The region is in percent of the box, with
 * room for the blur (three deviations) even around a small one.
 */
function shadowFilter(level: ShadowLevel, palette: DiagramPalette): string {
  const s = palette.nodeShadow[level];
  return (
    `<filter id="${shadowId(level)}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur in="SourceAlpha" stdDeviation="${num(s.blur)}"/>` +
    `<feOffset dx="0" dy="${num(s.dy)}" result="blur"/>` +
    `<feFlood flood-color="rgb(${s.rgb})" flood-opacity="${num(s.opacity)}"/>` +
    `<feComposite in2="blur" operator="in" result="shadow"/>` +
    `<feMerge><feMergeNode in="shadow"/><feMergeNode in="SourceGraphic"/></feMerge>` +
    `</filter>`
  );
}

const SHEEN_ID = "af-sheen";

/** One gradient for every box with a sheen: in `objectBoundingBox` units it fits each of them. */
function sheenGradient(s: Sheen): string {
  return (
    `<linearGradient id="${SHEEN_ID}" x1="0" y1="0" x2="0" y2="1">` +
    // Not through `num`: two decimals would round the approved opacity (0.085) up.
    `<stop offset="0" stop-color="${escAttr(s.color)}" stop-opacity="${s.opacity}"/>` +
    `<stop offset="${num(s.end)}" stop-color="${escAttr(s.color)}" stop-opacity="0"/>` +
    `</linearGradient>`
  );
}

/** A paint attribute value. `transparent` is CSS only: SVG 1.1 readers may fall back to black. */
const paint = (color: string): string => (isInvisible(color) ? "none" : escAttr(color));

/** Renders a Scene to a self-contained SVG string */
export function toSvg(scene: Scene, opts: SvgOptions = {}): string {
  const theme = mergeTheme(scene, opts.theme);
  // The colors the renderer adds itself. Those of the Scene are final and drawn as they are.
  const palette = paletteFor(theme.mode);
  const pad = opts.padding ?? DEFAULT_PADDING;
  const b = scene.bounds;

  const vbX = b.x - pad;
  const vbY = b.y - pad;
  const vbW = Math.max(1, b.w + pad * 2);
  const vbH = Math.max(1, b.h + pad * 2);

  // Nodes to render in parent→child order (scene.nodes is already topological). hidden excluded.
  const drawnNodes = scene.nodes.filter((n) => !n.hidden);
  const nodeSvg = drawnNodes.map((n) => renderNode(n, theme, palette)).join("");

  const used = new Set(drawnNodes.map(nodeShadow));
  const filters = (Object.keys(palette.nodeShadow) as ShadowLevel[])
    .filter((l) => used.has(l))
    .map((l) => shadowFilter(l, palette));
  const sheen = drawnNodes.map((n) => nodeSheen(n, theme)).find((s) => s !== null);
  const definitions = filters.join("") + (sheen ? sheenGradient(sheen) : "");
  const defs = definitions ? `<defs>${definitions}</defs>` : "";

  const motion = opts.motion ?? false;
  const drawnEdges = scene.edges.filter((e) => !e.hidden);
  const edgeSvg = drawnEdges.map((e) => renderEdge(e, theme, palette, motion)).join("");

  const fontStyle = opts.fontEmbed
    ? `<style>text{font-family:${escText(theme.font)};}</style>`
    : "";
  // Only when something drawn flows: otherwise the output must not differ from a static one.
  const flowStyle = motion && drawnEdges.some((e) => e.flows) ? `<style>${FLOW_CSS}</style>` : "";

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `viewBox="${num(vbX)} ${num(vbY)} ${num(vbW)} ${num(vbH)}" ` +
    `width="${Math.round(vbW)}" height="${Math.round(vbH)}" ` +
    `font-family="${escAttr(theme.font)}" font-size="${num(theme.fontSize)}">` +
    fontStyle +
    flowStyle +
    defs +
    `<rect class="af-bg" x="${num(vbX)}" y="${num(vbY)}" ` +
    `width="${num(vbW)}" height="${num(vbH)}" fill="${paint(theme.background)}"/>` +
    `<g class="af-viewport">` +
    `<g class="af-nodes">${nodeSvg}</g>` +
    `<g class="af-edges">${edgeSvg}</g>` +
    (scene.legend ? renderLegend(scene.legend, palette, marker) : "") +
    `</g></svg>`
  );
}

// ── Nodes ────────────────────────────────────────────────────────

/**
 * `path` data for a rectangle with only its top two corners rounded.
 *
 * `rx` on an SVG `rect` applies to **all four corners**. Drawing the header band with `rect` rounds
 * the bottom too, which looks like one more curve at the top of the body (user report: *"the title
 * part and the body part each have rounding at the top, which looks bad"*). On the canvas side CSS
 * could set just the top radius, but SVG has no such knob, so it is drawn as a path.
 */
export function topRoundedPath(x: number, y: number, w: number, h: number, r: number): string {
  // A radius over half the side flips the path: this really happens on narrow bands.
  const rr = Math.max(0, Math.min(r, w / 2, h));
  if (rr === 0) return `M${num(x)} ${num(y)}H${num(x + w)}V${num(y + h)}H${num(x)}Z`;
  return (
    `M${num(x)} ${num(y + rr)}` +
    `A${num(rr)} ${num(rr)} 0 0 1 ${num(x + rr)} ${num(y)}` +
    `H${num(x + w - rr)}` +
    `A${num(rr)} ${num(rr)} 0 0 1 ${num(x + w)} ${num(y + rr)}` +
    `V${num(y + h)}H${num(x)}Z`
  );
}

function renderNode(n: SceneNode, theme: ResolvedTheme, palette: DiagramPalette): string {
  const { rect: r, style: st } = n;
  const op = n.dimmed ? theme.dimOpacity : st.opacity;
  const shape = drawnShape(n);
  const parts: string[] = [];

  // highlight ring (behind the body), over its wider halo where the mode has one
  if (n.highlighted) {
    const off = 3;
    const path = outlinePath(shape, r, off);
    const ring = (cls: string, stroke: string): string =>
      (path !== null
        ? `<path class="${cls}" d="${path}" fill="none" `
        : `<rect class="${cls}" x="${num(r.x - off)}" y="${num(r.y - off)}" ` +
          `width="${num(r.w + off * 2)}" height="${num(r.h + off * 2)}" ` +
          `rx="${num(st.radius + off)}" fill="none" `) +
      `stroke="${escAttr(theme.selectionColor)}" ${stroke}/>`;
    const halo = palette.ringHalo;
    if (halo) {
      parts.push(ring("af-ring-halo", `stroke-width="${num(halo.width)}" stroke-opacity="${num(halo.opacity)}"`));
    }
    parts.push(ring("af-ring", `stroke-width="2"`));
  }

  // body
  const strokeW = st.strokeWidth + (n.highlighted ? 1 : 0);
  const dash = dashArray(st.strokeDash);
  const shadow = nodeShadow(n);
  const path = bodyPath(shape, r);
  const box = (cls: string): string =>
    path !== null
      ? `<path class="${cls}" d="${path}" `
      : `<rect class="${cls}" x="${num(r.x)}" y="${num(r.y)}" ` +
        `width="${num(r.w)}" height="${num(r.h)}" rx="${num(st.radius)}" `;
  parts.push(
    box("af-box") +
      `fill="${paint(st.fill)}" stroke="${paint(st.stroke)}" ` +
      `stroke-width="${num(strokeW)}"` +
      (dash ? ` stroke-dasharray="${dash}"` : "") +
      (shadow ? ` filter="url(#${shadowId(shadow)})"` : "") +
      `/>`,
  );
  // Light from above, in the shape of the box: over its fill, under its header, text and icon.
  if (nodeSheen(n, theme)) parts.push(`${box("af-sheen")}fill="url(#${SHEEN_ID})"/>`);

  const icon = nodeIcon(n);
  // A node whose colors could not be converted stays light in a dark drawing, and takes light icons.
  const mode = nodeMode(n, theme);
  const insideHeader =
    n.isContainer && !!n.header && n.header.show && n.header.place === "inside";
  const outsideHeader =
    n.isContainer && !!n.header && n.header.show && n.header.place === "outside";

  if (insideHeader) {
    // Header strip. Its height must be **the same value layout reserved**: using `HEADER_H` as is, a
    // container with a sublabel had layout leaving 44 empty while the strip drew only 28, giving a 16px
    // empty band, and the sublabel the user entered appeared nowhere (backlog #40).
    const bandH = headerHeight(n);
    /**
     * **Fits inside the border.** An SVG stroke straddles the path, so the inner edge of the box border
     * is inset by `strokeW / 2`. The canvas (CSS `border-box`) has the whole border width inside, so the
     * correction differs: two renderers draw the same picture, each under its own coordinate rules.
     */
    const hInset = strokeW / 2;
    const hr = Math.max(0, st.radius - hInset);
    if (!isInvisible(st.headerFill)) {
      parts.push(
        `<path class="af-header" d="${topRoundedPath(r.x + hInset, r.y + hInset, r.w - hInset * 2, bandH - hInset, hr)}" ` +
          `fill="${escAttr(st.headerFill)}"/>`,
      );
    }
    let tx = r.x + NODE_PAD;
    if (icon) {
      // Align the icon with the **first line**: centering on the band misaligns it when there is a sublabel.
      const iy = r.y + (HEADER_LINE_H - ICON_SIZE) / 2;
      parts.push(renderIcon(icon, r.x + 6, iy, mode));
      tx = r.x + 6 + ICON_SIZE + 6;
    }
    parts.push(
      headerText(n.label, n.header!.align, tx, r.x, r.w, r.y + HEADER_LINE_H / 2 + theme.fontSize * 0.35, st.textColor, theme.fontSize),
    );
    if (n.sublabel) {
      // Treated like a leaf sublabel: one size smaller, subColor.
      parts.push(
        headerText(
          n.sublabel,
          n.header!.align,
          tx,
          r.x,
          r.w,
          r.y + HEADER_LINE_H + SUBLABEL_EXTRA_H / 2 + theme.fontSize * 0.3,
          st.subColor,
          theme.fontSize - 2,
        ),
      );
    }
  } else if (outsideHeader) {
    parts.push(
      headerText(n.label, n.header!.align, r.x, r.x, r.w, r.y - 6, st.textColor, theme.fontSize),
    );
  } else {
    // Leaf (or a container without a header): the geometry the canvas draws too.
    const content = leafContent(n, theme.fontSize);
    if (icon && content.icon) parts.push(renderIcon(icon, content.icon.x, content.icon.y, mode));
    for (const l of content.lines) {
      parts.push(text(l.text, l.x, l.y, "middle", l.color, l.size, l.weight, l.maxWidth));
    }
  }

  // collapsed → +N child count badge
  if (n.collapsed) {
    parts.push(badge(`+${n.childCount ?? 0}`, r.x + r.w - 6, r.y + 6, "end", theme, palette));
  }

  const opAttr = op !== 1 ? ` opacity="${num(op)}"` : "";
  return `<g class="af-node" data-id="${escAttr(n.id)}"${opAttr}>${parts.join("")}</g>`;
}

function renderIcon(icon: string, x: number, y: number, mode: ThemeMode): string {
  const dataUri = getIconDataUri(icon, mode);
  if (dataUri) {
    // Embed the real pack icon (official AWS etc.) as an inline data URI: 0 external requests (R30).
    return (
      `<image class="af-icon" data-icon="${escAttr(icon)}" ` +
      `x="${num(x)}" y="${num(y)}" width="${num(ICON_SIZE)}" height="${num(ICON_SIZE)}" ` +
      `href="${escAttr(dataUri)}"/>`
    );
  }
  // unregistered icon: 2-letter fallback placeholder (W301 territory)
  const label = icon.replace(/^.*\//, "").slice(0, 2).toUpperCase();
  const colors = paletteFor(mode).iconPlaceholder;
  return (
    `<g class="af-icon" data-icon="${escAttr(icon)}">` +
    `<rect x="${num(x)}" y="${num(y)}" width="${num(ICON_SIZE)}" height="${num(ICON_SIZE)}" ` +
    `rx="3" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="0.5"/>` +
    `<text x="${num(x + ICON_SIZE / 2)}" y="${num(y + ICON_SIZE / 2 + 3)}" ` +
    `text-anchor="middle" font-size="9" fill="${colors.text}">${escText(label)}</text>` +
    `</g>`
  );
}

function headerText(
  label: string,
  align: "start" | "center" | "end",
  startX: number,
  boxX: number,
  boxW: number,
  baseline: number,
  color: string,
  fs: number,
): string {
  let x = startX;
  let anchor: "start" | "middle" | "end" = "start";
  // Usable width: for start, from after the icon; for center and end, the whole minus side padding.
  let avail = boxX + boxW - NODE_PAD - startX;
  if (align === "center") {
    x = boxX + boxW / 2;
    anchor = "middle";
    avail = boxW - NODE_PAD * 2;
  } else if (align === "end") {
    x = boxX + boxW - NODE_PAD;
    anchor = "end";
    avail = boxW - NODE_PAD * 2;
  }
  return text(label, x, baseline, anchor, color, fs, 600, avail);
}

/**
 * With `maxWidth`, leaves fitting to the renderer via `textLength` **only when the text overflows**
 * (backlog #48, decision (c)).
 *
 * Why not clip: static SVG has no tooltip, so **there is no way to read clipped text**. The canvas
 * squeezes leaf text the same way (`leafContent` in core), so that the editor shows what the export
 * will; only container headers are still clipped there.
 *
 * Why conditional: `textLength` forces an **exact** advance width, so adding it to a short label
 * **stretches** the text to fill the box. So overflow is judged by the estimate
 * (`estimateTextWidth`) and it is added only then. The estimate is a constant table, hence
 * deterministic, and when it is wrong the cost is only "a borderline label is or is not compressed".
 */
function text(
  s: string,
  x: number,
  y: number,
  anchor: "start" | "middle" | "end",
  color: string,
  fs: number,
  weight = 400,
  maxWidth?: number,
): string {
  const fit =
    maxWidth !== undefined && textOverflows(s, fs, maxWidth)
      ? ` textLength="${num(maxWidth)}" lengthAdjust="spacingAndGlyphs"`
      : "";
  return (
    `<text x="${num(x)}" y="${num(y)}" text-anchor="${anchor}" ` +
    `fill="${escAttr(color)}" font-size="${num(fs)}"` +
    (weight !== 400 ? ` font-weight="${weight}"` : "") +
    fit +
    `>${escText(s)}</text>`
  );
}

function badge(
  label: string,
  x: number,
  y: number,
  anchor: "start" | "end",
  theme: ResolvedTheme,
  palette: DiagramPalette,
): string {
  const w = 12 + label.length * 7;
  const bx = anchor === "end" ? x - w : x;
  return (
    `<g class="af-badge">` +
    `<rect x="${num(bx)}" y="${num(y)}" width="${num(w)}" height="16" rx="8" ` +
    `fill="${escAttr(theme.selectionColor)}"/>` +
    `<text x="${num(bx + w / 2)}" y="${num(y + 12)}" text-anchor="middle" ` +
    `fill="${palette.badgeText}" font-size="10" font-weight="600">${escText(label)}</text>` +
    `</g>`
  );
}

// ── Edges ────────────────────────────────────────────────────────

function renderEdge(e: SceneEdge, theme: ResolvedTheme, palette: DiagramPalette, motion: boolean): string {
  const st = e.style;
  const op = e.dimmed ? theme.dimOpacity : 1;
  const width = st.width + (e.highlighted ? 1.5 : 0);
  const dash = dashArray(st.dash);
  const parts: string[] = [];

  // The line stops inside its arrowheads. Markers and the flow dots keep the full path.
  const line = e.points.length >= 2 ? trimEdgePath(e.svgPath, st, width) : { d: e.svgPath, dashOffset: 0 };
  parts.push(
    `<path class="af-path" d="${escAttr(line.d)}" fill="none" ` +
      `stroke="${escAttr(st.color)}" stroke-width="${num(width)}" ` +
      `stroke-linecap="round" stroke-linejoin="round"` +
      (dash ? ` stroke-dasharray="${dash}"` : "") +
      (dash && line.dashOffset ? ` stroke-dashoffset="${num(line.dashOffset)}"` : "") +
      `/>`,
  );

  // Right after the line, so that arrowheads and labels stay on top of the dots. A zero-length dash
  // with a round cap is a dot whose diameter is the stroke width.
  if (motion && e.flows) {
    parts.push(
      `<path class="${EDGE_FLOW.name}" d="${escAttr(e.svgPath)}" fill="none" ` +
        `stroke="${escAttr(st.color)}" opacity="0" stroke-width="${num(width + EDGE_FLOW.grow)}" ` +
        `stroke-linecap="round" stroke-dasharray="0 ${EDGE_FLOW.gap}"/>`,
    );
  }

  const pts = e.points;
  const n = pts.length;
  if (n >= 2) {
    const last = pts[n - 1]!;
    const beforeLast = pts[n - 2]!;
    parts.push(marker(st.arrowEnd, last, angle(beforeLast, last), st.color));
    const first = pts[0]!;
    const second = pts[1]!;
    parts.push(marker(st.arrowStart, first, angle(second, first), st.color));
  }

  // label / merge badge
  const anchorPt = edgeLabelAnchor(e);
  if (anchorPt) {
    const box = edgeLabelRect(e, theme.fontSize);
    if (e.label && box) {
      const tag = edgeLabelColors(st.color, palette.edgeLabel);
      parts.push(
        `<rect class="af-edge-label-bg" x="${num(box.x)}" y="${num(box.y)}" width="${num(box.w)}" ` +
          `height="${num(box.h)}" rx="${num(box.h / 2)}" fill="${palette.edgeLabel.fill}" ` +
          `stroke="${tag.border}" stroke-width="1"/>`,
      );
      const baseline = anchorPt.y + theme.fontSize * 0.3;
      parts.push(
        text(e.label, anchorPt.x, baseline, "middle", tag.text, theme.fontSize, EDGE_LABEL_TAG.fontWeight),
      );
    }
    if (e.mergedCount > 1) {
      const by = e.label ? anchorPt.y + theme.fontSize + 4 : anchorPt.y - 8;
      parts.push(badge(`×${e.mergedCount}`, anchorPt.x, by, "start", theme, palette));
    }
  }

  const opAttr = op !== 1 ? ` opacity="${num(op)}"` : "";
  return `<g class="af-edge" data-id="${escAttr(e.id)}"${opAttr}>${parts.join("")}</g>`;
}

function angle(from: Vec2, to: Vec2): number {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

/** Draws the marker shape directly at the endpoint (direction angle a is the travel direction) */
function marker(kind: ArrowMarker, p: Vec2, a: number, color: string): string {
  if (kind === "none") return "";
  const { length, halfWidth } = MARKER_SHAPES[kind];
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const px = -dy; // perpendicular unit
  const py = dx;
  const pt = (mx: number, my: number) => `${num(mx)},${num(my)}`;

  if (kind === "arrow") {
    const { strokeWidth } = EDGE_ARROW;
    const bx = p.x - length * dx;
    const by = p.y - length * dy;
    const s1 = pt(bx + halfWidth * px, by + halfWidth * py);
    const s2 = pt(bx - halfWidth * px, by - halfWidth * py);
    return (
      `<path class="af-marker" d="M${s1} L${pt(p.x, p.y)} L${s2} Z" fill="${escAttr(color)}" ` +
      `stroke="${escAttr(color)}" stroke-width="${num(strokeWidth)}" stroke-linejoin="round"/>`
    );
  }
  if (kind === "triangle") {
    const bcx = p.x - length * dx;
    const bcy = p.y - length * dy;
    const s1 = pt(bcx + halfWidth * px, bcy + halfWidth * py);
    const s2 = pt(bcx - halfWidth * px, bcy - halfWidth * py);
    return `<polygon class="af-marker" points="${pt(p.x, p.y)} ${s1} ${s2}" fill="${escAttr(color)}"/>`;
  }
  if (kind === "diamond") {
    const midx = p.x - (length / 2) * dx;
    const midy = p.y - (length / 2) * dy;
    const backx = p.x - length * dx;
    const backy = p.y - length * dy;
    const s1 = pt(midx + halfWidth * px, midy + halfWidth * py);
    const s2 = pt(midx - halfWidth * px, midy - halfWidth * py);
    return `<polygon class="af-marker" points="${pt(p.x, p.y)} ${s1} ${pt(backx, backy)} ${s2}" fill="${escAttr(color)}"/>`;
  }
  // circle
  const cx = p.x - halfWidth * dx;
  const cy = p.y - halfWidth * dy;
  return `<circle class="af-marker" cx="${num(cx)}" cy="${num(cy)}" r="${num(halfWidth)}" fill="${escAttr(color)}"/>`;
}
