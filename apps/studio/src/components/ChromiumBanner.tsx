import { STATE } from "@archflow/core";
/** R33: v1 은 Chromium 전용 — File System Access API 부재 브라우저 안내 배너. */
export function ChromiumBanner() {
  return (
    <div
      role="alert"
      style={{
        background: `${STATE.warn.bg}`,
        color: `${STATE.warn.text}`,
        fontSize: 13,
        padding: "6px 12px",
        borderBottom: `1px solid ${STATE.warn.line}`,
        textAlign: "center",
      }}
    >
      This browser does not support the File System Access API. archflow studio v1 opens and saves local files
only in Chromium-based browsers (Chrome or Edge). For now you can only view the example document
held in memory.
    </div>
  );
}
