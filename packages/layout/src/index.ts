/**
 * @archflow/layout (WP3) — ResolvedModel → LayoutResult.
 * ELK 스코프 자동배치 + 부분 핀 + row/column/grid 수동 배치.
 */
export type { LayoutOptions, Direction } from "./options.js";
export { resolveOptions, layoutFingerprint, elkGraphOptions, toLayoutOptions } from "./options.js";
export { layout } from "./layout.js";
// 좌표계 계약(02-boxmodel §8 · §40). `paddingOf`·`headerHeight`·`Sides`·헤더 상수는 **의도적으로
// 내보내지 않는다** — 소비자가 필요한 것은 content-box 원점과 그 역변환뿐이고, 헤더 높이 단독을
// 공개하면 렌더 밴드 높이(export·react 의 28)와 혼용될 길이 열린다. 자세한 경고는 boxmodel.ts 헤더.
export { contentOffset, toParentRelative } from "./boxmodel.js";
export type { ParentBox } from "./boxmodel.js";
export { setElk } from "./elk.js";
