import type { Diagnostic } from "@archflow/core";
import { INK, LINE, STATE, SURFACE } from "@archflow/core";

export function DiagnosticsPanel({ diagnostics }: { diagnostics: readonly Diagnostic[] }) {
  return (
    <aside
      style={{
        width: 320,
        borderLeft: `1px solid ${LINE.hairline}`,
        overflowY: "auto",
        background: SURFACE.panel,
        fontSize: 13,
      }}
    >
      <div style={{ padding: "8px 12px", fontWeight: 600, borderBottom: `1px solid ${LINE.hairline}` }}>
        Diagnostics ({diagnostics.length})
      </div>
      {diagnostics.length === 0 ? (
        <div style={{ padding: 12, color: INK.muted }}>No problems; the schema check passed</div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {diagnostics.map((d, i) => (
            <li
              key={`${d.code}-${i}`}
              style={{
                padding: "8px 12px",
                borderBottom: `1px solid ${SURFACE.sunken}`,
                color: d.severity === "error" ? STATE.danger.text : STATE.warn.text,
              }}
            >
              <div style={{ fontWeight: 600 }}>
                [{d.code}] {d.severity === "error" ? "Error" : "Warning"}
              </div>
              <div>{d.message}</div>
              {d.path.length > 0 && (
                <div style={{ color: INK.muted, fontSize: 11 }}>Path: /{d.path.join("/")}</div>
              )}
              {d.hint && <div style={{ color: INK.muted, fontSize: 11 }}>Hint: {d.hint}</div>}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
