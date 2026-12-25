/**
 * Switches ELK to a Web Worker backend (R38). By default @archflow/layout runs elk.bundled
 * synchronously on the main thread (≈120ms of blocking). In the browser, run it off the main thread
 * with elk-api + elk-worker so the UI stays at 60fps while editing. The layout() API and results are
 * identical (only the injection differs).
 */
import ELKDefault from "elkjs/lib/elk-api.js";
import ElkWorker from "elkjs/lib/elk-worker.js?worker";
import { setElk } from "@archflow/layout";

// elkjs is CJS: absorbs default/namespace interop differences (same pattern as ajv/elk.bundled).
type ElkApiCtor = new (opts: { workerFactory: () => Worker }) => Parameters<typeof setElk>[0];
const ELK: ElkApiCtor =
  ((ELKDefault as unknown as { default?: ElkApiCtor }).default ?? (ELKDefault as unknown as ElkApiCtor));

export function installElkWorker(): void {
  try {
    const elk = new ELK({ workerFactory: () => new ElkWorker() as unknown as Worker });
    setElk(elk);
  } catch {
    // If the worker cannot be created, keep the default (bundled) ELK: same results, on the main thread.
  }
}
