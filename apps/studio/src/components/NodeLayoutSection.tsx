/**
 * 노드 인스펙터 `레이아웃` 섹션 — 컨테이너 전용(03-ux §1.5).
 *
 * `node.set field:"layout"` 은 **최상위 키를 통째 교체**한다 — 컨트롤마다 자기 키만 보내면 형제
 * 키가 사라지므로(실측: `{mode:"row"}` 가 gap·padding 을 날린다) 전부 `mergeInto` 로 기존 객체와
 * 병합해서 넘긴다.
 *
 * 노출하지 않는 것과 그 이유:
 * - `justify`: 엔진이 읽는다(#22). 단 **`size` 가 고정일 때만 의미**가 있어(남는 공간이 있어야 나눌
 *   수 있다) auto 크기에서는 "무시됨" 을 함께 표기한다 — 안 먹는 값을 조용히 받지 않는다.
 * - `align`: grid 에서는 무시되므로 row/column 일 때만 보여준다.
 * - `padding` 의 방향별 객체: 숫자 하나만 노출한다. 부분 지정 객체를 UI 로 만들 이유가 없고,
 *   문서가 이미 객체로 적어 둔 경우는 건드리지 않고 표기만 한다(덮어쓰면 방향값이 사라진다).
 */
import type { LayoutDef, LayoutMode, NodeDef, NodeField } from "@archflow/core";
import { CommitInput, SegmentGroup, chipButton, muted, rowLabel, type SegmentOption } from "./inspectorShell.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { asWritten, falseAsAbsent, mergeInto, planCommit, type FieldCommitter } from "./inspectorEdits.js";

const MODES: readonly SegmentOption<LayoutMode>[] = [
  { value: "free", label: "Free", title: "Child positions, or ELK auto layout (default; removes the field)" },
  { value: "row", label: "Row", title: "Side by side" },
  { value: "column", label: "Column", title: "Stacked vertically" },
  { value: "grid", label: "Grid", title: "Row-first grid; cols is required" },
];

type Justify = NonNullable<LayoutDef["justify"]>;
const JUSTIFYS: readonly SegmentOption<Justify>[] = [
  { value: "start", label: "Start", title: "Align to the start of the main axis (default)" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
  { value: "space-between", label: "Between", title: "Splits the free space between children; the outer ones touch the edges" },
];

type Align = NonNullable<LayoutDef["align"]>;
const ALIGNS: readonly SegmentOption<Align>[] = [
  { value: "start", label: "Start", title: "Align to the start of the cross axis (default)" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
  { value: "stretch", label: "Stretch", title: "Matches the cross axis to the largest sibling" },
];

type NumField = "gap" | "padding" | "cols";

/** gap 의 표시값. 객체 표기(`{x,y}`)는 숫자 입력으로 표현할 수 없어 비워 두고 아래에 표기한다. */
function scalarOf(v: number | object | undefined): string {
  return typeof v === "number" ? String(v) : "";
}

type CollapseChoice = "open" | "closed";
const COLLAPSE_CHOICES: readonly SegmentOption<CollapseChoice>[] = [
  { value: "open", label: "Expanded", title: "Default; removes the field" },
  { value: "closed", label: "Collapsed", title: "Starts collapsed when this file is opened" },
];

const ORIGIN_LABEL: Record<"view" | "session", string> = { view: "view", session: "session" };

export interface NodeLayoutSectionProps {
  def: NodeDef;
  /**
   * mode 전환을 **플래너에 넘긴다**(#63 · §4.3). **필수다.**
   *
   * 왜 이 섹션이 직접 op 을 만들지 않는가: mode 전환은 `layout` 한 필드가 아니라 **네 가지를 함께**
   * 해야 한다(자식 순서 재정렬 · gap 추정 · 죽은 좌표 삭제 · 역변환 시 좌표 동결). 그 정책이
   * [[layoutMode]] 에 있고 툴바 드롭다운(§4.2)도 같은 것을 쓴다 — 두 벌이 되면 진입점마다 결과가
   * 달라진다(`alignScope` 를 `AlignGrid` 가 다시 판정하지 않는 것과 같은 이유).
   *
   * 옵셔널로 두고 옛 경로를 폴백으로 남겼다가 지웠다 — 그 경로는 **실측으로 틀린 동작**이라
   * (자식 좌표를 안 지우고, 역변환에서 `layout` 을 통째로 지워 자식을 옮긴다) 남겨 두면 이 prop 을
   * 잊은 호출자가 조용히 그 결함을 얻는다.
   */
  onPickMode: (next: LayoutMode) => void;
  /** 지금 화면에 접혀 있는가(문서·뷰·세션을 합친 실효값). */
  collapsed: boolean;
  /** 그 실효값이 어느 층에서 왔는가 — 문서 값과 다를 때 사용자에게 알려준다. */
  collapseOrigin: "doc" | "view" | "session";
  /** 세션 오버라이드 버리기 — 문서 편집의 부수효과가 아니라 명시적 액션이다. */
  onClearSessionCollapse(): void;
  setField: FieldCommitter<NodeField>;
}

export function NodeLayoutSection({
  def,
  collapsed,
  collapseOrigin,
  onClearSessionCollapse,
  onPickMode,
  setField,
}: NodeLayoutSectionProps) {
  const { draft, write, take } = useCommitDraft<NumField>();
  const layout = def.layout;
  const mode: LayoutMode = layout?.mode ?? "free";
  const manual = mode === "row" || mode === "column" || mode === "grid";

  /** 병합 후 커밋 — 값이 구조적으로 같으면 planCommit 이 걸러낸다. */
  const patch = (p: Partial<LayoutDef>) =>
    setField("layout", planCommit(asWritten<LayoutDef>, layout, mergeInto(layout, p)));

  function commitNum(field: NumField): void {
    const raw = take(field);
    if (raw === undefined) return;
    const n = Number(raw);
    // 무효 입력은 버린다 — 다음 렌더에 문서 값으로 되돌아온다(Esc 와 같은 결말).
    if (!Number.isFinite(n) || n < 0) return;
    // cols 는 정수 ≥ 1 (스키마). 소수·0 은 E104 를 만들어 다음 로드에서 캔버스를 죽인다.
    if (field === "cols" && !Number.isInteger(n)) return;
    if (field === "cols" && n < 1) return;
    patch({ [field]: n } as Partial<LayoutDef>);
  }

  const objectGap = layout?.gap !== undefined && typeof layout.gap !== "number";
  const objectPadding = layout?.padding !== undefined && typeof layout.padding !== "number";

  return (
    <>
      <div style={rowLabel}>Layout</div>
      <SegmentGroup options={MODES} active={mode} onPick={onPickMode} />

      {manual && (
        <>
          <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
            {(["gap", "padding"] as const).map((field) => (
              <label key={field} style={{ ...muted, flex: 1, display: "flex", alignItems: "center", gap: 4 }}>
                {field === "gap" ? "Gap" : "Padding"}
                <CommitInput
                  value={draft[field] ?? scalarOf(layout?.[field] as number | object | undefined)}
                  numeric={{ min: 0, step: 4 }}
                  placeholder={field === "gap" ? "24" : "16"}
                  onInput={(v) => write(field, v)}
                  onCommit={() => commitNum(field)}
                  onDiscard={() => write(field, undefined)}
                />
              </label>
            ))}
          </div>
          {(objectGap || objectPadding) && (
            <div style={{ ...muted, marginTop: 2 }}>
              The document sets {[objectGap && "Gap", objectPadding && "Padding"].filter(Boolean).join("·")} per direction
as an object; entering a number replaces those values
            </div>
          )}

          {mode === "grid" ? (
            <>
              <div style={rowLabel}>Columns (cols)</div>
              <CommitInput
                value={draft.cols ?? String(layout?.cols ?? "")}
                numeric={{ min: 1, step: 1 }}
                onInput={(v) => write("cols", v)}
                onCommit={() => commitNum("cols")}
                onDiscard={() => write("cols", undefined)}
              />
              <div style={{ ...muted, marginTop: 2 }}>A grid needs cols; without it the file can no longer be opened</div>
            </>
          ) : (
            <>
              {/* grid 는 align 을 무시한다(01-schema §3.3) — 안 먹는 컨트롤을 그리지 않는다. */}
              <div style={rowLabel}>Cross-axis alignment (align)</div>
              <SegmentGroup
                options={ALIGNS}
                active={layout?.align ?? "start"}
                onPick={(v) => patch({ align: v === "start" ? undefined : v })}
              />
              {/*
                주축 분배(#22). grid 는 대상이 아니다 — `align` 과 같은 경계다(엔진이 row/column 에만
                적용한다). auto 크기면 남는 공간이 정의상 0이라 값이 있어도 아무 일이 없으므로,
                좌표의 "자동배치 — 무시됨" 표기와 같은 방식으로 그 사실을 적는다.
              */}
              <div style={rowLabel}>Main-axis distribution (justify)</div>
              <SegmentGroup
                options={JUSTIFYS}
                active={layout?.justify ?? "start"}
                onPick={(v) => patch({ justify: v === "start" ? undefined : v })}
              />
              {def.size === undefined && (
                <div style={{ ...muted, marginTop: 2 }}>
                  Auto size leaves no free space, so this is ignored. It applies only with a fixed size (`Size` above)
                </div>
              )}
            </>
          )}
        </>
      )}

      {mode === "free" && (
        <div style={{ ...muted, marginTop: 4 }}>
          Children with a `position` stay there; ELK places the rest
        </div>
      )}

      {/* 접기 — **문서 기본값**을 편집한다(§1.5). 캔버스 툴바의 접기는 세션 상태이고 문서를
          건드리지 않는다(§10.1) — 같은 이름의 다른 기능이다. */}
      <div style={rowLabel}>Collapse (default)</div>
      <SegmentGroup
        options={COLLAPSE_CHOICES}
        active={def.collapsed === true ? "closed" : "open"}
        // `false` 는 필드 삭제로 접는다 — 사람이 손으로 쓴 `collapsed: false` 를 지우지 않기 위해.
        onPick={(c) => setField("collapsed", planCommit(falseAsAbsent, def.collapsed, c === "closed"))}
      />
      {collapseOrigin !== "doc" && (
        <div style={{ ...muted, marginTop: 4, display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ flex: 1 }}>
            Now {collapsed ? "Collapsed" : "Expanded"} ← {ORIGIN_LABEL[collapseOrigin]}
          </span>
          {/* 세션 값만 사용자가 버릴 수 있다 — 뷰 값은 뷰 편집의 소관이다. */}
          {collapseOrigin === "session" && (
            <button type="button" style={chipButton} onClick={onClearSessionCollapse} title="Discard the session override">
              Clear session value
            </button>
          )}
        </div>
      )}
      {collapseOrigin === "session" && (
        <div style={{ ...muted, marginTop: 2 }}>
          The session value hides the document value, so changing the default does not change the screen now (intended)
        </div>
      )}
    </>
  );
}
