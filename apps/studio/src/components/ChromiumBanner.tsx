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
      이 브라우저는 File System Access API 를 지원하지 않습니다 — archflow studio v1 은 Chromium 계열
      브라우저(Chrome/Edge)에서만 로컬 파일 열기/저장을 지원합니다. 지금은 예시 문서(메모리)만 보기
      전용으로 사용할 수 있습니다.
    </div>
  );
}
