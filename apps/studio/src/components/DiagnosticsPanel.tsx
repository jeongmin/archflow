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
        진단 ({diagnostics.length})
      </div>
      {diagnostics.length === 0 ? (
        <div style={{ padding: 12, color: INK.muted }}>문제 없음 — 스키마 통과</div>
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
                [{d.code}] {d.severity === "error" ? "오류" : "경고"}
              </div>
              <div>{d.message}</div>
              {d.path.length > 0 && (
                <div style={{ color: INK.muted, fontSize: 11 }}>경로: /{d.path.join("/")}</div>
              )}
              {d.hint && <div style={{ color: INK.muted, fontSize: 11 }}>힌트: {d.hint}</div>}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
