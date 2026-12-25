/**
 * scene 내부 순수 지오메트리 헬퍼 — DOM/측정 무의존.
 */
import type { Rect, Vec2, Side } from "@archflow/core";

export function center(r: Rect): Vec2 {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** rect 중심에서 본 `toward` 방향의 지배적 변 (straight 폴백 라우터용). */
export function sideToward(from: Rect, toward: Vec2): Side {
  const c = center(from);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

/** 사각형들과 점들의 축정렬 합집합 bounding box. 비면 원점 0 크기. */
export function unionRect(rects: readonly Rect[], points: readonly Vec2[]): Rect {
  if (rects.length === 0 && points.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  }
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

const EPS = 1e-9;

/**
 * 선분이 사각형의 **열린 내부**를 지나는가. Liang–Barsky 로 닫힌 사각형에 잘라 길이가 남고, 잘린
 * 조각의 중점이 내부에 있으면 참이다 — 볼록 영역이라 중점이 경계 위면 조각 전체가 한 변 위에
 * 놓인 것(테두리를 따라 흐르는 선)이다. 대각 선분에도 그대로 맞는다.
 */
export function segmentEntersRect(a: Vec2, b: Vec2, r: Rect): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return false;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  for (let i = 0; i < 4; i++) {
    const pi = p[i]!;
    const qi = q[i]!;
    if (Math.abs(pi) < EPS) {
      if (qi < 0) return false;
      continue;
    }
    const t = qi / pi;
    if (pi < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  if (t1 - t0 < EPS) return false;
  const tm = (t0 + t1) / 2;
  const mx = a.x + dx * tm;
  const my = a.y + dy * tm;
  return mx > r.x + EPS && mx < r.x + r.w - EPS && my > r.y + EPS && my < r.y + r.h - EPS;
}

// ── 폴리라인 교차 (lint W403 · 합치기 가드가 함께 쓴다) ──

export function countCrossings(pa: readonly Vec2[], pb: readonly Vec2[]): number {
  let n = 0;
  const sa = segments(pa);
  const sb = segments(pb);
  for (const [a1, a2] of sa) {
    for (const [b1, b2] of sb) {
      if (properCross(a1, a2, b1, b2)) n++;
    }
  }
  n += vertexCrossings(pa, sb);
  n += vertexCrossings(pb, sa);
  return n;
}

function properCross(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const d1 = orient(b1, b2, a1);
  const d2 = orient(b1, b2, a2);
  const d3 = orient(a1, a2, b1);
  const d4 = orient(a1, a2, b2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** `pts` 의 꺾임점이 `segs` 의 선분 내부에 놓여 그 선을 건너가는 횟수. */
function vertexCrossings(pts: readonly Vec2[], segs: readonly [Vec2, Vec2][]): number {
  let n = 0;
  for (let k = 1; k < pts.length - 1; k++) {
    const v = pts[k]!;
    const prev = pts[k - 1]!;
    const next = pts[k + 1]!;
    for (const [s1, s2] of segs) {
      if (!onSegmentInterior(v, s1, s2)) continue;
      if (orient(s1, s2, prev) * orient(s1, s2, next) < 0) n++;
    }
  }
  return n;
}

function onSegmentInterior(p: Vec2, s1: Vec2, s2: Vec2): boolean {
  if (orient(s1, s2, p) !== 0) return false;
  if (samePoint(p, s1) || samePoint(p, s2)) return false;
  return (
    p.x >= Math.min(s1.x, s2.x) - EPS &&
    p.x <= Math.max(s1.x, s2.x) + EPS &&
    p.y >= Math.min(s1.y, s2.y) - EPS &&
    p.y <= Math.max(s1.y, s2.y) + EPS
  );
}

/** 외적의 부호(-1·0·1). 오차 이하는 공선(0)으로 본다. */
function orient(a: Vec2, b: Vec2, c: Vec2): number {
  const v = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return v > EPS ? 1 : v < -EPS ? -1 : 0;
}

function samePoint(a: Vec2, b: Vec2): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

export function segments(pts: readonly Vec2[]): [Vec2, Vec2][] {
  const segs: [Vec2, Vec2][] = [];
  for (let k = 0; k + 1 < pts.length; k++) segs.push([pts[k]!, pts[k + 1]!]);
  return segs;
}

/**
 * 두 폴리라인이 **한 직선 위에서 겹쳐 흐르는** 구간이 있는가(겹친 길이가 `minLen` 초과). 교차와 달리
 * 겹친 선은 어느 선이 어디로 가는지 알아볼 수 없게 만든다.
 */
export function pathsOverlap(pa: readonly Vec2[], pb: readonly Vec2[], minLen = 1): boolean {
  for (const [a1, a2] of segments(pa)) {
    const len = Math.hypot(a2.x - a1.x, a2.y - a1.y);
    if (len < EPS) continue;
    const ux = (a2.x - a1.x) / len;
    const uy = (a2.y - a1.y) / len;
    for (const [b1, b2] of segments(pb)) {
      if (orient(a1, a2, b1) !== 0 || orient(a1, a2, b2) !== 0) continue;
      // a 방향으로 투영한 두 구간의 겹침 길이.
      const p = (b1.x - a1.x) * ux + (b1.y - a1.y) * uy;
      const q = (b2.x - a1.x) * ux + (b2.y - a1.y) * uy;
      if (Math.min(len, Math.max(p, q)) - Math.max(0, Math.min(p, q)) > minLen) return true;
    }
  }
  return false;
}

/** 사각형 테두리를 닫힌 폴리라인으로. */
export function rectOutline(r: Rect): Vec2[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
    { x: r.x, y: r.y },
  ];
}
