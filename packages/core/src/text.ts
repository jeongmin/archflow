/**
 * 라벨 글자 폭 어림과 상자 안 여백 — 라벨 자동 폭(`resolve`), export 렌더(`svg.ts`), 레이아웃 진단
 * (`lintScene`)이 **같은 식**을 써야 한다. 셋 가운데 resolve 는 core 안에 있고 나머지는 core 를
 * 의존하므로 여기가 유일한 공통 자리다(`header.ts` 와 같은 이유).
 */
import type { Rect, SceneEdge, Vec2 } from "./types.js";

/** 리프 라벨의 좌우 안쪽 여백. 렌더 `availW = w - NODE_PAD * 2`. */
export const NODE_PAD = 10;
/**
 * 라벨 자동 폭의 상한(기본 폭 160 의 2배). 이보다 긴 라벨은 렌더러의 `textLength` 압축으로 넘기고
 * 레이아웃 진단(W401)이 알린다. variant 의 기본 폭이 이보다 크면 그 값이 상한이다.
 */
export const AUTO_WIDTH_MAX = 320;
/** 아이콘 placeholder 한 변. 리프에서는 `(x + 8, y + 8)` 에 그린다. */
export const ICON_SIZE = 18;

/**
 * 글자 폭 **어림**(em 배수). 실제 폰트 메트릭을 재지 **않는다** — 상수표라서 같은 입력이면 항상
 * 같은 값이고, 그래서 06-export 의 결정성 계약("같은 입력 → 같은 SVG 바이트")을 지킨다.
 *
 * 이 어림은 **"넘치는가" 판정에만** 쓰인다. 실제 맞춤은 렌더러가 `textLength` 로 한다(백로그 #48
 * 결정 (c)). 그래서 어림이 조금 틀려도 결과는 "간당간당한 라벨을 압축하거나 안 하거나" 뿐이고,
 * 글자가 잘리거나 문서가 깨지지 않는다.
 *
 * CJK·한글은 **전각**이라 라틴의 두 배 가까이 된다 — 리포의 픽스처가 한국어라 이 구분이 없으면
 * 정작 넘치는 라벨을 못 잡는다(`0.6` 균일 어림은 `AWS 운영망` 을 40% 좁게 본다).
 */
export function estimateTextWidth(s: string, fontSize: number): number {
  let em = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    // CJK 통합한자·한글·가나·전각 기호 — 전각으로 센다.
    const wide =
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      c >= 0x20000;
    em += wide ? 1 : 0.55;
  }
  return em * fontSize;
}

/** 엣지 라벨 앵커 — `labelAnchor` 가 없으면 폴리라인 가운데 점. */
export function edgeLabelAnchor(e: SceneEdge): Vec2 | undefined {
  const pts = e.points;
  return e.labelAnchor ?? (pts.length > 0 ? pts[Math.floor(pts.length / 2)] : undefined);
}

/**
 * 엣지 라벨 배경의 좌우·상하 여백(px). 배경이 선을 가리는 폭이라, 가로선 위 라벨은 이만큼 선과
 * 떨어져 보인다. 스튜디오(React Flow `labelBgPadding`)도 같은 값을 쓴다.
 */
export const EDGE_LABEL_PAD_X = 8;
export const EDGE_LABEL_PAD_Y = 3;

/**
 * 엣지 라벨 배경 사각형(폭 = 글자 폭 어림 + 좌우 여백, 높이 = fontSize + 상하 여백). export 렌더
 * (`svg.ts`)가 이 상자를 그리고 레이아웃 진단(W404)이 이 상자로 겹침을 잰다 — 같은 식을 써야 한다.
 * 글자는 `anchor.y + 0.3em` 을 기준선으로 가운데 정렬된다.
 */
export function edgeLabelRect(e: SceneEdge, fontSize: number): Rect | undefined {
  if (!e.label) return undefined;
  const anchor = edgeLabelAnchor(e);
  if (!anchor) return undefined;
  const w = estimateTextWidth(e.label, fontSize) + EDGE_LABEL_PAD_X * 2;
  const h = fontSize + EDGE_LABEL_PAD_Y * 2;
  return { x: anchor.x - w / 2, y: anchor.y - h / 2, w, h };
}

/** `3 nodes` · `1 node` — 영어 문구의 단수·복수. 불규칙하면 `many` 를 준다. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
