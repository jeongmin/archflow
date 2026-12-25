/**
 * ELK 를 Web Worker 백엔드로 전환(R38). 기본 @archflow/layout 은 elk.bundled 을 메인스레드에서
 * 동기 실행(≈120ms 블로킹) → 브라우저에선 elk-api + elk-worker 로 오프메인 실행해 편집 중에도
 * UI 가 60fps 를 유지하게 한다. layout() API·결과는 동일(주입만 교체).
 */
import ELKDefault from "elkjs/lib/elk-api.js";
import ElkWorker from "elkjs/lib/elk-worker.js?worker";
import { setElk } from "@archflow/layout";

// elkjs 는 CJS — default/namespace interop 편차를 흡수(ajv/elk.bundled 와 동일 패턴).
type ElkApiCtor = new (opts: { workerFactory: () => Worker }) => Parameters<typeof setElk>[0];
const ELK: ElkApiCtor =
  ((ELKDefault as unknown as { default?: ElkApiCtor }).default ?? (ELKDefault as unknown as ElkApiCtor));

export function installElkWorker(): void {
  try {
    const elk = new ELK({ workerFactory: () => new ElkWorker() as unknown as Worker });
    setElk(elk);
  } catch {
    // 워커 생성 실패 시 기본(bundled) ELK 유지 — 결과 동일, 메인스레드 실행으로 폴백.
  }
}
