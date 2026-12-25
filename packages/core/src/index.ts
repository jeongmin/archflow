/**
 * @archflow/core 공개 API — 계약 타입 + 검증·해석·패치 (순수 TS, DOM/React 무의존).
 */
export * from "./types.js";
export * from "./route-contract.js";
export * from "./constants.js";
// 앱 크롬 토큰 — 문서 테마(constants)와 다른 층이다(그 파일 머리 주석의 표 참조).
export * from "./tokens.js";
export * from "./normalize.js";
// 헤더 밴드 높이 — 좌표계·캔버스 렌더·export 렌더가 공유하는 단일 구현(#40).
export * from "./header.js";
// 라벨 글자 폭 어림·여백 — 자동 폭·export·lint 공유.
export * from "./text.js";
export * from "./hash.js";
export * from "./edgestring.js";
export { SCHEMA, KNOWN_KEYS } from "./schema.js";
export { validate, globMatch } from "./validate.js";
export { resolve } from "./resolve.js";
export { applyOps, isValidInsertIndex, reverseEdgeDef } from "./patch.js";
