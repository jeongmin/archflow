import { useSyncExternalStore, type CSSProperties } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import { getPanels, subscribePanels, togglePanel, type PanelName } from "../panels.js";
import { SettingsMenu } from "./SettingsMenu.js";

export interface ToolbarProps {
  snapshot: EditorSnapshot;
  selectedNodeId: string | null;
  onSelectView(id: string | null): void;
  /**
   * 뷰 삭제(#54) — **활성 칩에만** ✕ 를 띄운다.
   *
   * §5.1 은 칩 우클릭 메뉴(`편집`/`복제`/`삭제`)를 정의하지만 이 앱에는 컨텍스트 메뉴 프리미티브가
   * 없다. 소스 패널의 ✕ 와 같은 결로 **보이는 어포던스** 하나만 둔다 — 칩마다 ✕ 를 달면 툴바가
   * 시끄러워지고, 지우려면 먼저 그 뷰를 보는 것이 자연스럽다.
   */
  onDeleteView(id: string): void;
  onToggleOthers(): void;
  onToggleCollapseSelected(): void;
  onUndo(): void;
  onRedo(): void;
  onSave(): void;
  onExportSvg(): void;
  onExportHtml(): void;
  onOpenFile(): void;
  onShowShortcuts(): void;
  canOpenFile: boolean;
}

const btn: CSSProperties = {
  border: `1px solid ${LINE.border}`,
  background: SURFACE.panel,
  borderRadius: 6,
  padding: "4px 10px",
  fontSize: 13,
  cursor: "pointer",
  // 툴바는 `overflowX: auto` 로 **가로 스크롤**하도록 설계됐는데, 이 두 줄이 없으면 대신 버튼이
  // 압축되며 글자가 줄바꿈된다 — 그러면 버튼 높이가 헤더(48px)를 넘고 이웃과 겹쳐서 **클릭이
  // 엉뚱한 버튼에 들어간다**(스펙 최소폭 1280 미만에서 실측: 인증 칩이 y=-5·h=58 로 숨김 버튼에 가림).
  whiteSpace: "nowrap",
  flex: "0 0 auto",
};

const chip = (active: boolean): CSSProperties => ({
  ...btn,
  background: active ? ACCENT.base : SURFACE.panel,
  color: active ? SURFACE.panel : INK.strong,
  borderColor: active ? ACCENT.base : LINE.border,
});

export function Toolbar(props: ToolbarProps) {
  const panels = useSyncExternalStore(subscribePanels, getPanels);
  const { snapshot } = props;
  const views = snapshot.doc?.views ?? [];
  const othersMode = snapshot.viewState.othersOverride ?? "dim";

  return (
    <header
      style={{
        height: 48,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "0 12px",
        borderBottom: `1px solid ${LINE.hairline}`,
        background: SURFACE.raised,
        overflowX: "auto",
      }}
    >
      <strong style={{ whiteSpace: "nowrap" }}>archflow</strong>
      <span style={{ color: INK.muted, whiteSpace: "nowrap" }}>
        {snapshot.dirty ? "● " : ""}
        {snapshot.fileName}
      </span>

      <button style={btn} onClick={props.onOpenFile} disabled={!props.canOpenFile} title="Open file (Chromium)">
        Open file
      </button>
      <button style={btn} onClick={props.onSave} title="Mod+S">
        Save
      </button>

      <span style={{ width: 1, height: 24, background: LINE.hairline }} />

      <button style={btn} onClick={props.onUndo} disabled={!snapshot.canUndo} title="Mod+Z">
        Undo
      </button>
      <button style={btn} onClick={props.onRedo} disabled={!snapshot.canRedo} title="Mod+Shift+Z">
        Redo
      </button>

      <span style={{ width: 1, height: 24, background: LINE.hairline }} />

      {/* 자체 스크롤을 두지 않는다 — 헤더가 이미 가로 스크롤이라, 중첩되면 이 컨테이너가 자기
          자식을 클립해서 밖으로 밀린 칩이 **클릭 불가**가 된다(실측). 스크롤러는 하나여야 한다. */}
      <div style={{ display: "flex", gap: 6, flex: "0 0 auto" }}>
        <button style={chip(snapshot.viewState.activeViewId === null)} onClick={() => props.onSelectView(null)}>
          All
        </button>
        {views.map((v) => {
          const active = snapshot.viewState.activeViewId === v.id;
          return (
            <span key={v.id} style={{ display: "inline-flex", alignItems: "center" }}>
              <button style={chip(active)} onClick={() => props.onSelectView(v.id)}>
                {v.label ?? v.id}
              </button>
              {active && (
                <button
                  type="button"
                  title={`Delete view: ${v.label ?? v.id}`}
                  onClick={() => props.onDeleteView(v.id)}
                  style={{
                    border: "none",
                    background: "none",
                    cursor: "pointer",
                    color: STATE.danger.text,
                    fontSize: 12,
                    padding: "0 2px 0 4px",
                  }}
                >
                  ✕
                </button>
              )}
            </span>
          );
        })}
      </div>

      <span style={{ width: 1, height: 24, background: LINE.hairline }} />

      <button style={btn} onClick={props.onToggleOthers} title="Global dim/hide mode">
        {othersMode === "hide" ? "Hide" : "Dim"}
      </button>
      <button
        style={btn}
        onClick={props.onToggleCollapseSelected}
        disabled={!props.selectedNodeId}
        title="Mod+."
      >
        Collapse/expand
      </button>

      <span style={{ flex: 1 }} />

      <button style={btn} onClick={props.onExportSvg}>
        SVG
      </button>
      <button style={btn} onClick={props.onExportHtml}>
        HTML
      </button>

      {/* 패널 토글은 uiStore 를 **직접** 읽고 쓴다(04 §3.1) — App 을 거쳐 prop 6개로 내려보내면
          커맨드 팔레트(§6)가 같은 묶음을 또 요구한다. 컬럼은 접히면 0px 라(§1.1 — 아이콘 스트립
          없음) 복원 경로가 여기뿐이므로 세 버튼이 다 필요하다. */}
      <PanelButton open={panels.source} name="source" label="Source" title="Source panel (Mod+\\)" />
      <PanelButton open={panels.palette} name="palette" label="Palette" title="Collapse or expand the palette (Mod+B)" />
      <PanelButton open={panels.inspector} name="inspector" label="Inspector" title="Collapse or expand the inspector (Mod+Alt+B)" />
      <SettingsMenu buttonStyle={btn} onShowShortcuts={props.onShowShortcuts} />
    </header>
  );
}

/**
 * 구독은 Toolbar 가 **한 번** 한다 — 버튼마다 구독해도 격리 이득이 0이다(셋 다 `PanelState`
 * 전체를 읽으므로 어느 패널이 바뀌어도 셋 다 리렌더되고, Toolbar 는 `snapshot` prop 때문에
 * 어차피 매 스냅샷마다 리렌더된다).
 */
function PanelButton({ open, name, label, title }: { open: boolean; name: PanelName; label: string; title: string }) {
  return (
    <button
      style={{ ...btn, background: open ? ACCENT.soft : SURFACE.panel }}
      onClick={() => togglePanel(name)}
      title={title}
    >
      {label}
    </button>
  );
}
