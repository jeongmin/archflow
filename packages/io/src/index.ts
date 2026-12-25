/**
 * @archflow/io 공개 API.
 * WP0: FilePort 계약 + 인메모리/OPFS 구현 + 폴링 감시. YAML Document 왕복(§10)은 WP1.
 */
export * from "./fileport.js";
export * from "./memory-fileport.js";
export * from "./opfs-fileport.js";
export * from "./document.js";
// 앵커 그래프 — 앵커·별칭 판정의 단일 출처(ADR 0006). io 가 소유한다(바이트 오프셋 개념이라 core 밖).
export * from "./anchors.js";
// EOL 정책의 단일 소유자(#32). studio·cli 가 모두 `@archflow/io` 를 의존하므로 여기가 제자리다.
export * from "./eol.js";
