/**
 * 인스펙터 도킹 컬럼 — 캔버스 **오른쪽에 나란한** 고정 폭 영역(03-ux §1.1, w=304px, 접이식).
 *
 * 캔버스 위 플로팅 오버레이가 아니다. 오버레이는 그 아래 노드의 리사이즈 핸들·엣지를 가려서
 * 오른쪽 끝 노드가 선택되는 순간 자기 핸들을 못 쓰게 됐다(실측으로 확인) — §1.1 이 처음부터
 * 나란한 컬럼으로 그린 이유다.
 *
 * 선택이 없어도 **컬럼을 유지한다**. 선택 여부로 컬럼을 넣고 빼면 캔버스 폭이 매 선택마다 바뀌어
 * 다이어그램이 좌우로 흔들린다 — 선택은 보기를 옮기는 조작이 아니다.
 */
import type { ReactNode } from "react";
import { INK, LINE, SURFACE } from "@archflow/core";

/** §1.1 이 규정한 폭. */
export const INSPECTOR_WIDTH = 304;

export interface InspectorDockProps {
  /** 선택된 대상의 인스펙터. 선택이 없으면 `null` — 그때는 안내를 대신 보여준다. */
  children: ReactNode;
  /** 접힘 상태에서는 컬럼을 아예 렌더하지 않는다(§1.1: "0px, 아이콘 스트립 없음"). */
  open: boolean;
}

export function InspectorDock({ children, open }: InspectorDockProps) {
  if (!open) return null;
  return (
    <aside
      style={{
        flex: `0 0 ${INSPECTOR_WIDTH}px`,
        width: INSPECTOR_WIDTH,
        minHeight: 0,
        borderLeft: `1px solid ${LINE.border}`,
        background: SURFACE.panel,
        // 스크롤은 안쪽 패널이 담당한다 — 여기서 겹치면 헤더가 같이 밀린다.
        overflow: "hidden",
      }}
    >
      {children ?? <EmptySelection />}
    </aside>
  );
}

function EmptySelection() {
  return (
    <div style={{ padding: "12px", fontSize: 12, color: INK.muted, lineHeight: 1.6 }}>
      <div style={{ fontWeight: 600, color: INK.strong, marginBottom: 4 }}>Nothing selected</div>
      Click a node or edge to see its properties here.
      <div style={{ marginTop: 8 }}>
        With nothing selected, <strong>document editing</strong> (title, view list, tag dictionary, default variant) is not implemented yet; see
03-ux §1.5.
      </div>
    </div>
  );
}
