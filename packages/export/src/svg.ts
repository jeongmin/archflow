/**
 * Scene → SVG string renderer. The renderer does not compute (06-export §1.2): it draws only the
 * final geometry and styles of the Scene. No DOM dependency, deterministic (no random numbers or
 * timestamps).
 *
 * Instead of <marker> defs, markers are drawn as shapes directly at the coordinates (06-export §4.1
 * compatMode: avoids marker rendering bugs in Office, Illustrator and the like, and keeps
 * determinism).
 */
import type { Scene, SceneNode, SceneEdge, Vec2, ArrowMarker, ThemeDef } from "@archflow/core";
// core owns the header band height: it **must equal** what layout reserved (#40).
import { EDGE_FLOW, HEADER_LINE_H, SUBLABEL_EXTRA_H, headerHeight, edgeLabelAnchor, edgeLabelRect } from "@archflow/core";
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
} from "./util.js";

export interface SvgOptions {
  /** Theme token overrides (partial). Unspecified fields come from DEFAULT_THEME */
  theme?: ThemeDef;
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

/** Renders a Scene to a self-contained SVG string */
export function toSvg(scene: Scene, opts: SvgOptions = {}): string {
  const theme = mergeTheme(opts.theme);
  const pad = opts.padding ?? DEFAULT_PADDING;
  const b = scene.bounds;

  const vbX = b.x - pad;
  const vbY = b.y - pad;
  const vbW = Math.max(1, b.w + pad * 2);
  const vbH = Math.max(1, b.h + pad * 2);

  // Nodes to render in parent→child order (scene.nodes is already topological). hidden excluded.
  const nodeSvg = scene.nodes
    .filter((n) => !n.hidden)
    .map((n) => renderNode(n, theme))
    .join("");

  const motion = opts.motion ?? false;
  const drawnEdges = scene.edges.filter((e) => !e.hidden);
  const edgeSvg = drawnEdges.map((e) => renderEdge(e, theme, motion)).join("");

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
    `<rect class="af-bg" x="${num(vbX)}" y="${num(vbY)}" ` +
    `width="${num(vbW)}" height="${num(vbH)}" fill="${escAttr(theme.background)}"/>` +
    `<g class="af-viewport">` +
    `<g class="af-nodes">${nodeSvg}</g>` +
    `<g class="af-edges">${edgeSvg}</g>` +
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

function renderNode(n: SceneNode, theme: Required<ThemeDef>): string {
  const { rect: r, style: st } = n;
  const op = n.dimmed ? theme.dimOpacity : st.opacity;
  const parts: string[] = [];

  // highlight ring (behind the body)
  if (n.highlighted) {
    const off = 3;
    parts.push(
      `<rect class="af-ring" x="${num(r.x - off)}" y="${num(r.y - off)}" ` +
        `width="${num(r.w + off * 2)}" height="${num(r.h + off * 2)}" ` +
        `rx="${num(st.radius + off)}" fill="none" ` +
        `stroke="${escAttr(theme.selectionColor)}" stroke-width="2"/>`,
    );
  }

  // body
  const strokeW = st.strokeWidth + (n.highlighted ? 1 : 0);
  const dash = dashArray(st.strokeDash);
  parts.push(
    `<rect class="af-box" x="${num(r.x)}" y="${num(r.y)}" ` +
      `width="${num(r.w)}" height="${num(r.h)}" rx="${num(st.radius)}" ` +
      `fill="${escAttr(st.fill)}" stroke="${escAttr(st.stroke)}" ` +
      `stroke-width="${num(strokeW)}"` +
      (dash ? ` stroke-dasharray="${dash}"` : "") +
      `/>`,
  );

  const icon = n.icon ?? (st.icon || undefined);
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
    parts.push(
      `<path class="af-header" d="${topRoundedPath(r.x + hInset, r.y + hInset, r.w - hInset * 2, bandH - hInset, hr)}" ` +
        `fill="${escAttr(st.headerFill)}"/>`,
    );
    let tx = r.x + NODE_PAD;
    if (icon) {
      // Align the icon with the **first line**: centering on the band misaligns it when there is a sublabel.
      const iy = r.y + (HEADER_LINE_H - ICON_SIZE) / 2;
      parts.push(renderIcon(icon, r.x + 6, iy));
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
    // Leaf (or a container without a header): centered label (+ sublabel)
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    // Leaves have the same problem: the box width is the constant `defaultSize` and knows nothing of the
    // label length (layout does not measure text). Fixing only headers leaves the overflow on leaves.
    const availW = r.w - NODE_PAD * 2;
    if (icon) parts.push(renderIcon(icon, r.x + 8, r.y + 8));
    if (n.sublabel) {
      parts.push(text(n.label, cx, cy - theme.fontSize * 0.15, "middle", st.textColor, theme.fontSize, 600, availW));
      parts.push(
        text(n.sublabel, cx, cy + theme.fontSize * 1.05, "middle", st.subColor, theme.fontSize - 2, 400, availW),
      );
    } else {
      parts.push(text(n.label, cx, cy + theme.fontSize * 0.35, "middle", st.textColor, theme.fontSize, 600, availW));
    }
    if (n.endpoint) {
      parts.push(text(n.endpoint, cx, r.y + r.h - 6, "middle", st.subColor, theme.fontSize - 3, 400, availW));
    }
  }

  // collapsed → +N child count badge
  if (n.collapsed) {
    parts.push(badge(`+${n.childCount ?? 0}`, r.x + r.w - 6, r.y + 6, "end", theme));
  }

  const opAttr = op !== 1 ? ` opacity="${num(op)}"` : "";
  return `<g class="af-node" data-id="${escAttr(n.id)}"${opAttr}>${parts.join("")}</g>`;
}

function renderIcon(icon: string, x: number, y: number): string {
  const dataUri = getIconDataUri(icon);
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
  return (
    `<g class="af-icon" data-icon="${escAttr(icon)}">` +
    `<rect x="${num(x)}" y="${num(y)}" width="${num(ICON_SIZE)}" height="${num(ICON_SIZE)}" ` +
    `rx="3" fill="#e2e8f0" stroke="#94a3b8" stroke-width="0.5"/>` +
    `<text x="${num(x + ICON_SIZE / 2)}" y="${num(y + ICON_SIZE / 2 + 3)}" ` +
    `text-anchor="middle" font-size="9" fill="#475569">${escText(label)}</text>` +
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
 * Why not clip: static SVG has no tooltip, so **there is no way to read clipped text**. On the
 * canvas, clip + tooltip is right (interactive), while export should show the full text even if
 * squeezed. That is why the two renderers treat the same overflow differently.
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
    maxWidth !== undefined && maxWidth > 0 && estimateTextWidth(s, fs) > maxWidth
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
  theme: Required<ThemeDef>,
): string {
  const w = 12 + label.length * 7;
  const bx = anchor === "end" ? x - w : x;
  return (
    `<g class="af-badge">` +
    `<rect x="${num(bx)}" y="${num(y)}" width="${num(w)}" height="16" rx="8" ` +
    `fill="${escAttr(theme.selectionColor)}"/>` +
    `<text x="${num(bx + w / 2)}" y="${num(y + 12)}" text-anchor="middle" ` +
    `fill="#ffffff" font-size="10" font-weight="600">${escText(label)}</text>` +
    `</g>`
  );
}

// ── Edges ────────────────────────────────────────────────────────

function renderEdge(e: SceneEdge, theme: Required<ThemeDef>, motion: boolean): string {
  const st = e.style;
  const op = e.dimmed ? theme.dimOpacity : 1;
  const width = st.width + (e.highlighted ? 1.5 : 0);
  const dash = dashArray(st.dash);
  const parts: string[] = [];

  parts.push(
    `<path class="af-path" d="${escAttr(e.svgPath)}" fill="none" ` +
      `stroke="${escAttr(st.color)}" stroke-width="${num(width)}"` +
      (dash ? ` stroke-dasharray="${dash}"` : "") +
      (e.highlighted ? ` stroke-linecap="round"` : "") +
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
      parts.push(
        `<rect class="af-edge-label-bg" x="${num(box.x)}" y="${num(box.y)}" width="${num(box.w)}" ` +
          `height="${num(box.h)}" rx="3" fill="${escAttr(theme.background)}"/>`,
      );
      parts.push(
        text(e.label, anchorPt.x, anchorPt.y + theme.fontSize * 0.3, "middle", theme.edgeColor, theme.fontSize),
      );
    }
    if (e.mergedCount > 1) {
      const by = e.label ? anchorPt.y + theme.fontSize + 4 : anchorPt.y - 8;
      parts.push(badge(`×${e.mergedCount}`, anchorPt.x, by, "start", theme));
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
  const size = 9;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const px = -dy; // perpendicular unit
  const py = dx;
  const pt = (mx: number, my: number) => `${num(mx)},${num(my)}`;

  if (kind === "arrow") {
    const phi = 0.5;
    const b1x = p.x - size * Math.cos(a - phi);
    const b1y = p.y - size * Math.sin(a - phi);
    const b2x = p.x - size * Math.cos(a + phi);
    const b2y = p.y - size * Math.sin(a + phi);
    return (
      `<path class="af-marker" d="M${pt(b1x, b1y)} L${pt(p.x, p.y)} L${pt(b2x, b2y)}" ` +
      `fill="none" stroke="${escAttr(color)}" stroke-width="1.5"/>`
    );
  }
  if (kind === "triangle") {
    const bcx = p.x - size * dx;
    const bcy = p.y - size * dy;
    const hw = size * 0.55;
    const s1 = pt(bcx + hw * px, bcy + hw * py);
    const s2 = pt(bcx - hw * px, bcy - hw * py);
    return `<polygon class="af-marker" points="${pt(p.x, p.y)} ${s1} ${s2}" fill="${escAttr(color)}"/>`;
  }
  if (kind === "diamond") {
    const len = size;
    const midx = p.x - len * dx;
    const midy = p.y - len * dy;
    const backx = p.x - 2 * len * dx;
    const backy = p.y - 2 * len * dy;
    const hw = size * 0.5;
    const s1 = pt(midx + hw * px, midy + hw * py);
    const s2 = pt(midx - hw * px, midy - hw * py);
    return `<polygon class="af-marker" points="${pt(p.x, p.y)} ${s1} ${pt(backx, backy)} ${s2}" fill="${escAttr(color)}"/>`;
  }
  // circle
  const cx = p.x - (size / 2) * dx;
  const cy = p.y - (size / 2) * dy;
  return `<circle class="af-marker" cx="${num(cx)}" cy="${num(cy)}" r="${num(size / 2)}" fill="${escAttr(color)}"/>`;
}
