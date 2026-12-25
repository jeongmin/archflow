import { ELEVATION, STATE } from "@archflow/core";
/** R32: 디스크 변경 충돌 배너 — 택일(디스크/내 것) + 좌표만 병합. */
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
      <span>디스크의 파일이 변경되었습니다.</span>
      <button onClick={onDisk}>디스크 버전 불러오기</button>
      <button onClick={onMine}>내 변경 유지</button>
      <button onClick={onCoords}>좌표만 병합</button>
    </div>
  );
}
