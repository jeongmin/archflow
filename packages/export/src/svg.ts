/**
 * Scene → SVG 문자열 렌더러. 렌더러는 계산하지 않는다(06-export §1.2) — Scene 의
 * 확정 지오메트리/스타일만 그린다. DOM 무의존, 결정적(난수·타임스탬프 없음).
 *
 * 마커는 <marker> defs 대신 좌표에 직접 도형을 그린다(06-export §4.1 compatMode —
 * Office/Illustrator 등 marker 렌더 버그 회피 + 결정성).
 */
import type { Scene, SceneNode, SceneEdge, Vec2, ArrowMarker, ThemeDef } from "@archflow/core";
// 헤더 밴드 높이는 core 가 소유한다 — layout 이 예약한 값과 **같아야** 한다(#40).
import { HEADER_LINE_H, SUBLABEL_EXTRA_H, headerHeight, edgeLabelAnchor, edgeLabelRect } from "@archflow/core";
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
  /** 테마 토큰 오버라이드(부분). 미지정 필드는 DEFAULT_THEME */
  theme?: ThemeDef;
  /** viewBox 외곽 여백. 기본 24 */
  padding?: number;
  /**
   * 폰트 임베드. true 면 폰트 스택 <style> 을 인라인한다(외부 참조 0).
   * 실제 woff2 서브셋 바이너리 임베드는 폰트 애셋이 필요해 Phase 2 (R40).
   */
  fontEmbed?: boolean;
}

/** Scene 를 self-contained SVG 문자열로 렌더 */
export function toSvg(scene: Scene, opts: SvgOptions = {}): string {
  const theme = mergeTheme(opts.theme);
  const pad = opts.padding ?? DEFAULT_PADDING;
  const b = scene.bounds;

  const vbX = b.x - pad;
  const vbY = b.y - pad;
  const vbW = Math.max(1, b.w + pad * 2);
  const vbH = Math.max(1, b.h + pad * 2);

  // 렌더 대상 노드 부모→자식 순서(scene.nodes 는 이미 topological). hidden 제외.
  const nodeSvg = scene.nodes
    .filter((n) => !n.hidden)
    .map((n) => renderNode(n, theme))
    .join("");

  const edgeSvg = scene.edges
    .filter((e) => !e.hidden)
    .map((e) => renderEdge(e, theme))
    .join("");

  const fontStyle = opts.fontEmbed
    ? `<style>text{font-family:${escText(theme.font)};}</style>`
    : "";

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `viewBox="${num(vbX)} ${num(vbY)} ${num(vbW)} ${num(vbH)}" ` +
    `width="${Math.round(vbW)}" height="${Math.round(vbH)}" ` +
    `font-family="${escAttr(theme.font)}" font-size="${num(theme.fontSize)}">` +
    fontStyle +
    `<rect class="af-bg" x="${num(vbX)}" y="${num(vbY)}" ` +
    `width="${num(vbW)}" height="${num(vbH)}" fill="${escAttr(theme.background)}"/>` +
    `<g class="af-viewport">` +
    `<g class="af-nodes">${nodeSvg}</g>` +
    `<g class="af-edges">${edgeSvg}</g>` +
    `</g></svg>`
  );
}

// ── 노드 ─────────────────────────────────────────────────────────

/**
 * 위쪽 두 모서리만 둥근 사각형의 `path` 데이터.
 *
 * SVG `rect` 의 `rx` 는 **네 모서리 전부**에 걸린다. 헤더 밴드를 `rect` 로 그리면 아래쪽까지
 * 둥글어져서, 본문 영역 위쪽에 곡선이 하나 더 생긴 것처럼 보인다(사용자 보고: *"타이틀 부분이랑
 * 본문 부분의 위쪽에 라운드가 각각 있어서 안 예쁘다"*). 캔버스 쪽은 CSS 라 위쪽 반지름만 줄 수
 * 있었지만 SVG 에는 그 손잡이가 없어 경로로 그린다.
 */
export function topRoundedPath(x: number, y: number, w: number, h: number, r: number): string {
  // 반지름이 변의 절반을 넘으면 경로가 뒤집힌다 — 좁은 밴드에서 실제로 걸린다.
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

  // 강조 링 (본체 뒤)
  if (n.highlighted) {
    const off = 3;
    parts.push(
      `<rect class="af-ring" x="${num(r.x - off)}" y="${num(r.y - off)}" ` +
        `width="${num(r.w + off * 2)}" height="${num(r.h + off * 2)}" ` +
        `rx="${num(st.radius + off)}" fill="none" ` +
        `stroke="${escAttr(theme.selectionColor)}" stroke-width="2"/>`,
    );
  }

  // 본체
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
    // 헤더 스트립. 높이는 **layout 이 예약한 것과 같은 값**이어야 한다 — `HEADER_H` 를 그대로
    // 쓰면 sublabel 있는 컨테이너에서 layout 은 44 를 비워 두는데 스트립은 28 만 그려 16px 빈 띠가
    // 생기고, 사용자가 입력한 sublabel 은 어디에도 나오지 않았다(백로그 #40).
    const bandH = headerHeight(n);
    /**
     * **테두리 안쪽에 맞춘다.** SVG 의 stroke 는 경로 중앙에 걸리므로 박스 테두리의 안쪽
     * 가장자리는 `strokeW / 2` 만큼 들어와 있다. 캔버스(CSS `border-box`)는 테두리 두께 전체가
     * 안쪽이라 보정값이 다르다 — 같은 그림을 두 렌더러가 각자의 좌표 규칙으로 그린다.
     */
    const hInset = strokeW / 2;
    const hr = Math.max(0, st.radius - hInset);
    parts.push(
      `<path class="af-header" d="${topRoundedPath(r.x + hInset, r.y + hInset, r.w - hInset * 2, bandH - hInset, hr)}" ` +
        `fill="${escAttr(st.headerFill)}"/>`,
    );
    let tx = r.x + NODE_PAD;
    if (icon) {
      // 아이콘은 **첫 줄**에 맞춘다 — 밴드 전체 중앙에 두면 sublabel 이 있을 때 라벨과 어긋난다.
      const iy = r.y + (HEADER_LINE_H - ICON_SIZE) / 2;
      parts.push(renderIcon(icon, r.x + 6, iy));
      tx = r.x + 6 + ICON_SIZE + 6;
    }
    parts.push(
      headerText(n.label, n.header!.align, tx, r.x, r.w, r.y + HEADER_LINE_H / 2 + theme.fontSize * 0.35, st.textColor, theme.fontSize),
    );
    if (n.sublabel) {
      // 리프의 sublabel 과 같은 취급 — 한 단계 작은 글자, subColor.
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
    // 리프(또는 헤더 없는 컨테이너) — 중앙 정렬 라벨(+서브라벨)
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    // 리프도 같은 문제를 갖는다 — 상자 폭은 `defaultSize` 상수라 라벨 길이를 전혀 모른다
    // (layout 은 텍스트를 재지 않는다). 헤더만 고치면 같은 넘침이 리프에 그대로 남는다.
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

  // collapsed → +N 자식수 뱃지
  if (n.collapsed) {
    parts.push(badge(`+${n.childCount ?? 0}`, r.x + r.w - 6, r.y + 6, "end", theme));
  }

  const opAttr = op !== 1 ? ` opacity="${num(op)}"` : "";
  return `<g class="af-node" data-id="${escAttr(n.id)}"${opAttr}>${parts.join("")}</g>`;
}

function renderIcon(icon: string, x: number, y: number): string {
  const dataUri = getIconDataUri(icon);
  if (dataUri) {
    // 실제 팩 아이콘(공식 AWS 등)을 인라인 data URI 로 임베드 — 외부요청 0(R30).
    return (
      `<image class="af-icon" data-icon="${escAttr(icon)}" ` +
      `x="${num(x)}" y="${num(y)}" width="${num(ICON_SIZE)}" height="${num(ICON_SIZE)}" ` +
      `href="${escAttr(dataUri)}"/>`
    );
  }
  // 미등록 아이콘: 2글자 폴백 플레이스홀더(W301 성격)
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
  // 쓸 수 있는 폭 — start 는 아이콘 뒤부터, center·end 는 좌우 패딩을 뺀 전체.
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
 * `maxWidth` 를 주면 **넘칠 때만** `textLength` 로 렌더러에게 맞춤을 맡긴다(백로그 #48 결정 (c)).
 *
 * 왜 clip 이 아닌가: 정적 SVG 에는 툴팁이 없어 **잘린 글자를 읽을 방법이 없다**. 캔버스는 clip +
 * 툴팁이 맞고(인터랙티브), export 는 눌러서라도 전문이 보이는 쪽이 맞다 — 같은 넘침에 두 렌더러가
 * 다른 처방을 받는 이유다.
 *
 * 왜 조건부인가: `textLength` 는 **정확한** 진행 폭을 강제하므로 짧은 라벨에 붙이면 글자가 상자
 * 가득 **늘어난다**. 그래서 어림(`estimateTextWidth`)으로 넘침을 판정해 넘칠 때만 붙인다. 어림은
 * 상수표라 결정적이고, 틀려도 대가는 "간당간당한 라벨을 압축하거나 안 하거나" 뿐이다.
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

// ── 엣지 ─────────────────────────────────────────────────────────

function renderEdge(e: SceneEdge, theme: Required<ThemeDef>): string {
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

  // 레이블 / 병합 뱃지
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

/** 마커 도형을 끝점 좌표에 직접 그린다(방향각 a 는 진행 방향) */
function marker(kind: ArrowMarker, p: Vec2, a: number, color: string): string {
  if (kind === "none") return "";
  const size = 9;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const px = -dy; // 수직 단위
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
