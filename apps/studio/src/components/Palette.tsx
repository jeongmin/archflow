/**
 * 좌측 팔레트 — 노드를 만드는 진입점(03-ux §1.1 w=248, §1.3 2탭).
 *
 * 이게 없던 동안 노드를 추가하는 유일한 방법이 **소스를 직접 타이핑하는 것**이었다. 캔버스에는
 * 생성 진입점이 아예 없었다.
 *
 * 지금 있는 것: 탭A `기본` 섹션 · 하단 고정 **연결 도구**(§8.1) · 탭B **아웃라인**(트리 + 재부모화
 * DnD + 엣지 목록, `OutlineTab.tsx`). 남은 것은 아이콘 카탈로그(AWS·일반)·variant 프리셋·퍼지
 * 검색이고, 카탈로그는 항목 수만 늘리는 일이라 이 골격 위에 얹으면 된다.
 *
 * 생성 방법 두 가지(§1.3): **드래그 → 드롭 위치**, **클릭 → 뷰포트 중앙**. 드롭은 HTML5 DnD 로
 * 넘긴다 — 좌표를 flow 좌표로 바꾸는 것은 ReactFlowProvider 안에서만 가능해서 캔버스가 받는다.
 */
import { memo, useState } from "react";
import { ACCENT, INK, LINE, SURFACE } from "@archflow/core";
import { BASIC_ITEMS, PALETTE_DND_MIME, type PaletteItem } from "./nodeCreation.js";
import type { ConnectMode, KindOption } from "./edgeCreation.js";
import { KindPicker } from "./KindPicker.js";
import { OutlineTab, type OutlineTabProps } from "./OutlineTab.js";
import { muted, rowLabel } from "./inspectorShell.js";

/** §1.1 이 규정한 폭. */
export const PALETTE_WIDTH = 248;

export interface PaletteProps {
  /** 클릭 생성 — 뷰포트 중앙에 만든다. 드롭 경로와 같은 `key` 계약을 쓴다. */
  onCreate(key: string, at: null): void;
  /** 연결 도구 상태(§8.1) — `null` = 꺼짐. 캔버스와 같은 상태를 본다. */
  connect: ConnectMode | null;
  onToggleConnect(): void;
  onSelectKind(kind: string): void;
  /**
   * 문서가 정의한 kind 목록. **App 에서 메모해 넘겨야** 한다 — 매 렌더 새 배열이면 이 컴포넌트의
   * `memo` 가 무력해진다(노드 드래그 중 초당 60회 리렌더).
   */
  kinds: readonly KindOption[];
  /** 탭B 아웃라인(§1.3)이 필요한 것 전부 — 문서·씬·선택·캔버스 명령 통로. */
  outline: OutlineTabProps;
}

type Tab = "nodes" | "outline";

/**
 * `memo` 인 이유: 이 컴포넌트는 스토어에서 아무것도 읽지 않는데(항목은 모듈 상수) App 이
 * 리렌더될 때마다 — **노드를 드래그하는 동안 초당 60번** — 통째로 다시 렌더됐다. 지금은 타일이
 * 5개라 무해하지만 §1.3 아이콘 카탈로그(수백 항목)가 붙으면 바뀔 수 없는 서브트리에 프레임 예산을
 * 쓴다. `onCreate` 가 안정 참조여야 효과가 있다(App 이 `[store]` deps 로 고정한다).
 */
function PaletteImpl({ onCreate, connect, onToggleConnect, onSelectKind, kinds, outline }: PaletteProps) {
  const [tab, setTab] = useState<Tab>("nodes");
  return (
    <aside
      style={{
        flex: `0 0 ${PALETTE_WIDTH}px`,
        width: PALETTE_WIDTH,
        minHeight: 0,
        borderRight: `1px solid ${LINE.border}`,
        background: SURFACE.panel,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <div style={{ flex: "0 0 auto", display: "flex", borderBottom: `1px solid ${LINE.hairline}` }}>
        <TabButton active={tab === "nodes"} onClick={() => setTab("nodes")}>
          Nodes
        </TabButton>
        <TabButton active={tab === "outline"} onClick={() => setTab("outline")}>
          Outline
        </TabButton>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 10 }}>
        {tab === "nodes" ? <NodesTab onCreate={onCreate} /> : <OutlineTab {...outline} />}
      </div>
      {/* §1.3 "하단 고정: 연결 도구(E)" — 탭과 무관하게 항상 같은 자리에 있다. */}
      <ConnectTool connect={connect} onToggle={onToggleConnect} onSelectKind={onSelectKind} kinds={kinds} />
    </aside>
  );
}

/**
 * 연결 도구(§8.1) — 토글 버튼 + 활성 시 kind 스와치.
 *
 * kind 선택이 여기 있는 이유: 만들 엣지의 kind 를 **미리** 정해야 한다. 인스펙터의 kind 편집은
 * 아직 없으므로(§8.2 미구현) 만든 뒤에 바꿀 방법이 없다 — 기본 kind 로만 만들 수 있으면 회색 선을
 * 잔뜩 만든 뒤 소스를 손으로 고쳐야 한다.
 */
function ConnectTool({
  connect,
  onToggle,
  onSelectKind,
  kinds,
}: {
  connect: ConnectMode | null;
  onToggle(): void;
  onSelectKind(kind: string): void;
  kinds: readonly KindOption[];
}) {
  const active = connect !== null;
  return (
    <div style={{ flex: "0 0 auto", borderTop: `1px solid ${LINE.hairline}`, padding: 10, background: SURFACE.panel }}>
      {active && kinds.length > 0 && (
        <>
          <div style={{ ...rowLabel, marginTop: 0 }}>kind (Tab to cycle)</div>
          <div style={{ marginBottom: 8 }}>
            {/* 색 견본 칩은 엣지 인스펙터(§8.2)와 **같은 부품**이다 — 두 벌이면 결이 갈린다. */}
            <KindPicker kinds={kinds} active={connect.kind} onPick={onSelectKind} />
          </div>
        </>
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={active}
        data-testid="connect-tool"
        title="Connect tool: click a source node, then a target node (E)"
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          padding: "7px 0",
          borderRadius: 8,
          border: `1px solid ${active ? ACCENT.base : LINE.border}`,
          background: active ? ACCENT.base : SURFACE.panel,
          color: active ? SURFACE.panel : INK.strong,
          cursor: "pointer",
          fontFamily: "inherit",
          fontSize: 12,
          fontWeight: active ? 600 : 400,
        }}
      >
        <span aria-hidden style={{ fontSize: 13 }}>⤳</span>
        Connect tool
        <kbd
          style={{
            padding: "0 4px",
            borderRadius: 3,
            border: `1px solid ${active ? LINE.onAccent : LINE.border}`,
            fontSize: 10,
            fontFamily: "inherit",
          }}
        >
          E
        </kbd>
      </button>
    </div>
  );
}

export const Palette = memo(PaletteImpl);

function TabButton({ active, onClick, children }: { active: boolean; onClick(): void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        padding: "7px 0",
        border: "none",
        borderBottom: active ? `2px solid ${ACCENT.base}` : "2px solid transparent",
        background: "none",
        cursor: "pointer",
        fontSize: 12,
        fontFamily: "inherit",
        fontWeight: active ? 600 : 400,
        color: active ? INK.strong : INK.muted,
      }}
    >
      {children}
    </button>
  );
}

function NodesTabImpl({ onCreate }: Pick<PaletteProps, "onCreate">) {
  return (
    <>
      <div style={rowLabel}>Basic</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {BASIC_ITEMS.map((item) => (
          <Tile key={item.key} item={item} onCreate={onCreate} />
        ))}
      </div>
      <p style={{ ...muted, margin: "12px 2px 0", lineHeight: 1.6 }}>
         <strong>Drag</strong> onto the canvas to place it there, or <strong>click</strong> to create it in the center.
Dropping it on a container makes it a child.
      </p>
      <p style={{ ...muted, margin: "10px 2px 0", lineHeight: 1.6 }}>
        The icon catalog (AWS and general), variant presets, and search are not implemented yet; see 03-ux §1.3.
      </p>
    </>
  );
}

/**
 * `memo` 가 여기로 내려왔다. 팔레트가 탭B 를 위해 **문서 데이터를 받게 되면서** `Palette` 의 memo 는
 * 매 recompute 에 무효가 된다(트리가 갱신되어야 하므로 그것이 옳다). 보호해야 할 대상은 바뀔 수 없는
 * 노드 카탈로그이므로 안쪽에서 지킨다 — §1.3 아이콘 카탈로그(수백 항목)가 붙을 자리다.
 */
const NodesTab = memo(NodesTabImpl);

function Tile({ item, onCreate }: { item: PaletteItem } & Pick<PaletteProps, "onCreate">) {
  return (
    <button
      type="button"
      draggable
      title={item.hint}
      onClick={() => onCreate(item.key, null)}
      onDragStart={(e) => {
        e.dataTransfer.setData(PALETTE_DND_MIME, item.key);
        // text/plain 도 같이 — 일부 브라우저가 커스텀 MIME 만으로는 드래그를 시작하지 않는다.
        e.dataTransfer.setData("text/plain", item.key);
        e.dataTransfer.effectAllowed = "copy";
      }}
      // hover/focus 는 CSS 로 — 인라인 스타일로는 `:focus-visible` 을 표현할 수 없어 키보드
      // 사용자에게 아무 피드백이 없었다(styles.css 가 이미 그 탈출구로 쓰이고 있다).
      className="af-palette-tile"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        padding: "8px 4px",
        borderRadius: 8,
        cursor: "grab",
        fontFamily: "inherit",
      }}
    >
      {/* §1.3 은 48×48 아이콘을 규정한다 — 카탈로그가 붙기 전까지는 같은 크기의 글리프 타일. */}
      <span style={{ fontSize: 26, lineHeight: "48px", height: 48, color: INK.body }}>{item.glyph}</span>
      <span style={{ fontSize: 11, color: INK.strong }}>{item.label}</span>
    </button>
  );
}
