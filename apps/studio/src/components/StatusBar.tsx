/**
 * 하단 상태바 — 03-ux §1.6 (§1.1: h=26px 고정).
 *
 * 좌: 커서 좌표 · 선택 · 줌 │ 중앙: 검증 상태(클릭 → 진단 패널) │ 우: 파일 감시 · 저장 · 현재 뷰.
 *
 * **스펙의 `포커스 모드` 표시는 일부러 뺐다** — `viewState.focus` 는 초기화만 되고 아무도 읽지
 * 않는다(N-hop 포커스 미구현).
 *
 * 커서 좌표와 줌은 RF 내부값이라 전용 초소형 스토어로 받는다([[canvasReadout]]) — App state 로
 * 올리면 마우스를 움직일 때마다 캔버스가 함께 리렌더된다.
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { ELEVATION, INK, LINE, RADIUS, STATE, SURFACE, plural } from "@archflow/core";
import type { Eol } from "@archflow/io";
import type { EditorSnapshot } from "../store/editorStore.js";
import { getCanvasReadout, subscribeCanvasReadout } from "../canvasReadout.js";
import { getPanels, subscribePanels, togglePanel } from "../panels.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import type { CameraCommand } from "../camera.js";
import { useDismissable } from "./useDismissable.js";
import { ThemeSegments } from "./ThemeSegments.js";
import { getSettings, setSettings, subscribeSettings } from "../settings.js";

const bar: React.CSSProperties = {
  height: 26,
  flex: "0 0 26px",
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "0 10px",
  borderTop: `1px solid ${LINE.border}`,
  background: SURFACE.panel,
  fontSize: 11,
  color: INK.muted,
  // 좌표가 흔들려도 옆 항목이 밀리지 않게 — 숫자 폭이 일정한 폰트.
  fontVariantNumeric: "tabular-nums",
};

/** 글자처럼 보이는 상태바 버튼. */
const plainButton: React.CSSProperties = {
  border: "none",
  background: "none",
  padding: 0,
  cursor: "pointer",
  fontSize: 11,
  fontFamily: "inherit",
  color: "inherit",
  fontVariantNumeric: "tabular-nums",
};

/** 줄종결자 → 사람이 읽는 이름. 관례를 따른다(VS Code·에디터 일반). */
const EOL_LABEL: Record<Eol, string> = { "\n": "LF", "\r\n": "CRLF", "\r": "CR" };

export interface StatusBarProps {
  snapshot: EditorSnapshot;
  /**
   * 선택 전체 — **가드를 통과한 것**(App 의 `pruneSelection`).
   *
   * 예전에는 여기만 **가드 안 된 원본**을 받아서, 선택한 노드가 접히면 상태바는 "노드 1개 선택"
   * 인데 인스펙터는 "선택된 요소 없음" 이었다(실측). 이제 모든 소비자가 같은 값을 본다.
   */
  selection: readonly SelectionTarget[];
  /** 소스 패널의 미적용 후보 오류 수(§2.1) — null 이면 후보 없음/오류 없음. */
  sourceErrors: number | null;
  /** 외부 파일 감시가 실제로 돌고 있는가(픽스처는 메모리 포트라 감시가 없다). */
  watching: boolean;
  /**
   * 카메라 명령(§1.6 `줌 %` 메뉴 · #79) — App 의 `runCamera` 그대로다. 단축키와 **같은 경로**를
   * 쓰므로 두 진입점이 갈릴 수 없다.
   */
  onCamera: (cmd: CameraCommand) => void;
}

/**
 * 상태바에서 **위로** 여는 메뉴의 공통 껍데기. 상태바가 26px 고정이라 아래로는 자리가 없다.
 */
const menuBox: React.CSSProperties = {
  position: "absolute",
  bottom: "100%",
  left: 0,
  marginBottom: 4,
  background: SURFACE.panel,
  border: `1px solid ${LINE.border}`,
  borderRadius: RADIUS.sm + 1,
  boxShadow: ELEVATION.high,
  padding: 4,
  display: "flex",
  flexDirection: "column",
  minWidth: 148,
  zIndex: 20,
};

const menuItem: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  border: "none",
  background: "none",
  padding: "4px 8px",
  cursor: "pointer",
  fontSize: 11,
  fontFamily: "inherit",
  color: INK.strong,
  textAlign: "left",
  borderRadius: RADIUS.sm,
};

/** `줌 %` 메뉴 항목 — §1.6 이 적은 두 가지. 단축키 표기는 §9.1 과 같은 글자를 쓴다. */
const ZOOM_MENU: readonly { cmd: CameraCommand; label: string; hint: string }[] = [
  { cmd: "reset", label: "100%", hint: "Shift+0" },
  { cmd: "fit", label: "Zoom to fit", hint: "Shift+1" },
  { cmd: "zoomSelection", label: "Zoom to selection", hint: "Shift+2" },
];

/**
 * `줌 %` 클릭 메뉴(§1.6 · #79).
 *
 * 상태바가 26px 고정이라 메뉴는 **위로** 연다(`bottom: 100%`).
 *
 * 닫기는 `useDismissable` 에 맡긴다 — `Esc` 리스너를 여기서 달면 #77 이 없앤 그 버그를 다시
 * 만든다(드롭다운마다 `window` 리스너 + 아무도 이벤트를 안 멈춤 → `Esc` 한 번이 메뉴와 연결
 * 도구를 함께 소비). 오버레이는 신고만 하고 소비는 App 의 중재자가 한 번만 한다.
 */
function ZoomMenu({ zoom, onCamera }: { zoom: number; onCamera: (cmd: CameraCommand) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useDismissable(open, box, () => setOpen(false));

  return (
    <span ref={box} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Camera: 100% · zoom to fit · zoom to selection"
        aria-haspopup="menu"
        aria-expanded={open}
        style={plainButton}
      >
        Zoom {Math.round(zoom * 100)}%
      </button>
      {open && (
        <span role="menu" style={menuBox}>
          {ZOOM_MENU.map((item) => (
            <button
              key={item.cmd}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onCamera(item.cmd);
              }}
              style={menuItem}
              onMouseEnter={(e) => (e.currentTarget.style.background = SURFACE.sunken)}
              onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
            >
              <span>{item.label}</span>
              <span style={{ color: INK.faint }}>{item.hint}</span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * `스냅 8px` — 클릭으로 켜고 끈다(§1.6). 간격은 설정 기어에서 고르고 여기서는 건드리지 않는다.
 */
function SnapToggle() {
  const s = useSyncExternalStore(subscribeSettings, getSettings);
  return (
    <button
      type="button"
      aria-pressed={s.snap}
      onClick={() => setSettings({ snap: !s.snap })}
      title={s.snap ? "Turn grid snap off" : `Turn grid snap on (${s.snapStep}px)`}
      style={{ ...plainButton, color: s.snap ? "inherit" : INK.faint }}
    >
      Snap {s.snap ? `${s.snapStep}px` : "Off"}
    </button>
  );
}

/**
 * 저장 상태. 자동 저장이 **켜져 있는데 멈춘 경우**(R32 · 충돌)를 따로 말한다 — 켜 둔 사람은 "저장 안 됨"
 * 을 곧 저장된다는 뜻으로 읽고 탭을 닫는다.
 */
function SaveState({ snapshot }: { snapshot: EditorSnapshot }) {
  const { autoSave } = useSyncExternalStore(subscribeSettings, getSettings);
  const halted = autoSave && snapshot.dirty && (snapshot.conflict !== null || snapshot.autoSaveSuspended);
  return (
    <span
      style={{ color: snapshot.dirty ? STATE.warn.text : INK.muted }}
      title={halted ? "Autosave is paused because of a conflict with the file on disk; choose an option in the banner to resume" : undefined}
    >
      {halted ? "Autosave paused" : snapshot.dirty ? "Unsaved" : "Saved"}
      {autoSave && !halted ? " · auto" : ""}
    </span>
  );
}

/** `노드 3개 · 선 1개 선택` — 종류가 하나면 그것만 적는다. */
function selectionLabel(selection: readonly SelectionTarget[]): string {
  const nodes = selection.filter((t) => t.kind === "node").length;
  const edges = selection.length - nodes;
  if (selection.length === 0) return "No selection";
  const parts: string[] = [];
  if (nodes > 0) parts.push(`${plural(nodes, "node")}`);
  if (edges > 0) parts.push(`${plural(edges, "edge")}`);
  return `${parts.join(" · ")} selected`;
}

export function StatusBar({ snapshot, selection, sourceErrors, watching, onCamera }: StatusBarProps) {
  const readout = useSyncExternalStore(subscribeCanvasReadout, getCanvasReadout);
  // 진단 패널도 폭을 먹는 컬럼이라 uiStore 소관이다(04 §3.1) — 여기서 직접 토글한다.
  const panels = useSyncExternalStore(subscribePanels, getPanels);
  const errors = snapshot.diagnostics.filter((d) => d.severity === "error").length;
  const warnings = snapshot.diagnostics.filter((d) => d.severity === "warning").length;
  // **지목된 노드 수**다(자손 포함 아님). 사용자가 되돌려야 하는 항목의 개수라 그쪽이 맞다.
  const hiddenCount = snapshot.viewState.hidden?.size ?? 0;
  const viewName =
    snapshot.viewState.activeViewId === null
      ? "All"
      : (snapshot.doc?.views?.find((v) => v.id === snapshot.viewState.activeViewId)?.label ??
        snapshot.viewState.activeViewId);

  return (
    <footer style={bar}>
      <span style={{ minWidth: 96 }}>
        {readout.cursor ? `${readout.cursor.x}, ${readout.cursor.y}` : "— , —"}
      </span>
      <span>{selectionLabel(selection)}</span>
      <ZoomMenu zoom={readout.zoom} onCamera={onCamera} />
      <SnapToggle />

      <span style={{ flex: 1 }} />

      <button
        type="button"
        onClick={() => togglePanel("diagnostics")}
        title={panels.diagnostics ? "Close the diagnostics panel" : "Open the diagnostics panel"}
        style={{
          border: "none",
          background: "none",
          padding: 0,
          cursor: "pointer",
          fontSize: 11,
          fontFamily: "inherit",
          color: errors > 0 ? STATE.danger.text : warnings > 0 ? STATE.warn.text : STATE.ok.text,
        }}
      >
        {errors === 0 && warnings === 0
          ? "✓ Schema valid"
          : [warnings > 0 && `${plural(warnings, "warning")}`, errors > 0 && `${plural(errors, "error")}`].filter(Boolean).join(" · ")}
      </button>
      {/* §2.1: 미적용 소스 후보의 오류 — 스토어 진단과 별개다(후보는 스토어에 없다). */}
      {sourceErrors !== null && <span style={{ color: STATE.danger.text }} title="Unapplied change in the source panel, separate from the committed document (shown on the left)">Unapplied source errors: {sourceErrors}</span>}
      {/* §5.6 수동 숨김 카운터. 세션 상태라 dirty 가 아니다 — 숨긴 것을 잊고 "노드가 사라졌다" 로
          읽는 것을 막는 유일한 표시다. 개별 복원은 아웃라인 눈 아이콘이 맡는다(스펙의 목록 팝업보다
          그쪽이 문맥이 있다). */}
      {hiddenCount > 0 && (
        <span title="Nodes you hid; bring them back with the eye icon in the outline (Shift+H = show all)">
          Hidden: {hiddenCount}
        </span>
      )}

      <span style={{ flex: 1 }} />

      {watching && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title="Watching the file for outside changes">
          <span
            className="af-watch-dot"
            style={{ width: 6, height: 6, borderRadius: 3, background: STATE.ok.text, display: "inline-block" }}
          />
          Watching file
        </span>
      )}
      {/*
        줄바꿈 표시(03-ux §1.6). **앱 내부는 항상 LF** 이므로(#32) 이 표시가 없으면 "내 파일은
        CRLF 인데 왜 여기선 LF 로 보이나" 에 앱이 답을 못 한다.

        섞인 파일은 경고색 + `(혼합)` 으로, **저장하면 통일된다는 것을 저장 전에** 알린다 — 그것이
        P6(바이트 보존)의 유일한 의도된 예외다. 진단으로 내지 않은 이유: 문서 내용 문제가 아니라
        파일 바이트 문제이고, W3xx 대역은 스키마 검증용이라(01-schema §8.3) 거기 넣으면 분류가
        틀린다. 백로그 #44(혼합 고지)를 #46(EOL 표시)으로 합친 결과다.
      */}
      <span
        style={{ color: snapshot.eolMixed ? STATE.warn.text : INK.muted }}
        title={
          snapshot.eolMixed
            ? `This file has mixed line endings; saving converts them all to ${EOL_LABEL[snapshot.eol]}`
            : `File line endings: ${EOL_LABEL[snapshot.eol]}`
        }
      >
        {EOL_LABEL[snapshot.eol]}
        {snapshot.eolMixed ? " (mixed)" : ""}
      </span>
      <SaveState snapshot={snapshot} />
      <ThemeSegments />
      <span title="Current view">View: {viewName}</span>
    </footer>
  );
}
