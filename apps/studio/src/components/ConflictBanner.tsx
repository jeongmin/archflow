import { ELEVATION, STATE } from "@archflow/core";
/** R32: disk change conflict banner: choose one (disk/mine) + merge positions only. */
export function ConflictBanner({
  onDisk,
  onMine,
  onCoords,
}: {
  onDisk: () => void;
  onMine: () => void;
  onCoords: () => void;
}) {
  return (
    <div
      role="alert"
      style={{
        position: "absolute",
        top: 8,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 20,
        background: `${STATE.warn.bg}`,
        border: `1px solid ${STATE.warn.line}`,
        color: STATE.warn.text,
        borderRadius: 8,
        padding: "8px 12px",
        display: "flex",
        alignItems: "center",
        gap: 8,
        fontSize: 13,
        boxShadow: ELEVATION.mid,
      }}
    >
      <span>The file on disk has changed.</span>
      <button onClick={onDisk}>Load the version on disk</button>
      <button onClick={onMine}>Keep my changes</button>
      <button onClick={onCoords}>Merge positions only</button>
    </div>
  );
}
