import { STATE } from "@archflow/core";
/** R33: v1 is Chromium only; notice banner for browsers without the File System Access API. */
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
      This browser cannot open local files: use Chrome or Edge for that. Here you can edit the example, or paste
your own YAML into Source, and Save downloads a copy.
    </div>
  );
}
