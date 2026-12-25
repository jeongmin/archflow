/**
 * 노드 인스펙터 `모양` 의 크기 행 — `자동` / `지정`(w·h)(03-ux §1.5).
 *
 * `size: "auto"` 와 필드 부재는 `normalizeSize` 가 똑같이 `undefined` 로 만든다 — 즉 **`자동` 은 두
 * 표기가 같은 뜻**이라 빈 문자열이 의미를 갖는 아이콘의 3상태와 다르다. UI 는 2상태만 두고 표기
 * 차이는 투영(`sizeAsAbsent`)이 흡수한다.
 *
 * size 에는 **진단이 없다**(스키마의 w·h 에 minimum 이 없다) — 0·음수를 써도 경고 없이 렌더가
 * 깨진다. 그래서 하한을 인스펙터가 지킨다. 컨테이너의 하한은 R16 이 **자식 bbox** 로 규정한다
 * (넘침 자체는 허용이지만 UI 가 만들지는 않는다).
 */
import type { LayoutDef, LayoutMode, NodeDef, NodeField, SceneNode, Size } from "@archflow/core";
import { STATE, normalizeSize } from "@archflow/core";
import { CommitInput, SegmentGroup, muted, rowLabel, type SegmentOption } from "./inspectorShell.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { planCommit, sizeAsAbsent, type FieldCommitter } from "./inspectorEdits.js";
import { clampSize, minSizeOf } from "./nodeSizeBounds.js";

type SizeChoice = "auto" | "fixed";
type Axis = "w" | "h";

const SIZE_CHOICES: readonly SegmentOption<SizeChoice>[] = [
  { value: "auto", label: "Auto", title: "Decided by the layout (removes the field)" },
  { value: "fixed", label: "Custom", title: "Fixes w and h in the document" },
];

export interface NodeSizeRowProps {
  def: NodeDef;
  sceneNode: SceneNode;
  /**
   * 자식들이 차지하는 최소 크기 — 컨테이너의 하한(R16). 리프면 `undefined`.
   * 셸이 scene 에서 계산해 넘긴다(이 컴포넌트는 scene 전체를 볼 이유가 없다).
   */
  childBounds: Size | undefined;
  /** 부모의 레이아웃 모드 — row/column + align:stretch 면 교차축 크기가 형제와 묶인다. */
  parentLayout: LayoutMode | undefined;
  parentAlign: LayoutDef["align"];
  setField: FieldCommitter<NodeField>;
}

export function NodeSizeRow({
  def,
  sceneNode,
  childBounds,
  parentLayout,
  parentAlign,
  setField,
}: NodeSizeRowProps) {
  const { draft, write, take } = useCommitDraft<Axis>();
  const explicit = normalizeSize(def.size);
  const choice: SizeChoice = explicit ? "fixed" : "auto";
  // 접힌 컨테이너의 rect 는 **레이아웃 산출값이 아니다** — scene 이 160×84 축소 카드로 바꿔치운다
  // (R15/§5.2). 그래서 접혔을 때는 rect 를 크기의 근거로 쓸 수 없다.
  const collapsed = sceneNode.collapsed;
  const rendered = { w: Math.round(sceneNode.rect.w), h: Math.round(sceneNode.rect.h) };

  // 하한은 리사이즈 핸들과 공유한다([[nodeSizeBounds]]) — 갈라지면 한쪽 경로가 규칙을 우회한다.
  const min: Size = minSizeOf(childBounds);
  const clamp = (s: Size): Size => clampSize(s, min);

  // row+stretch 는 자식의 h 를, column+stretch 는 w 를 **형제 최대값과 묶는다**(layout.ts). 지정값이
  // 더 크면 그 값이 최대값이 되어 반영되고, 작으면 형제에 밀려 늘어난다 — 어느 쪽이든 이 축은
  // 혼자 정할 수 없다. position 의 W303 과 같은 부류지만 이쪽은 진단조차 없다.
  const tied =
    parentAlign === "stretch" && (parentLayout === "row" || parentLayout === "column")
      ? parentLayout === "row"
        ? "h"
        : "w"
      : undefined;

  function commit(axis: Axis): void {
    const raw = take(axis);
    if (raw === undefined) return;
    const n = Number(raw);
    // 무효 입력은 버린다 — 다음 렌더에 문서 값으로 되돌아온다(Esc 와 같은 결말). 반올림하지 않는
    // 이유: 문서에 소수 size 가 있을 때 보이는 값을 그대로 다시 입력하면 커밋이 나가기 때문이다.
    if (!Number.isFinite(n)) return;
    // 편집한 축만 검사하면 방어선이 샌다 — 반대 축은 base 로 그대로 실려 나간다.
    const next = clamp({ ...(explicit ?? rendered), [axis]: n });
    setField("size", planCommit(sizeAsAbsent, def.size, next));
  }

  function pick(c: SizeChoice): void {
    if (c === "auto") {
      // 입력에 남은 draft 를 함께 버린다 — 안 버리면 `지정` 으로 되돌아올 때 옛 값이 되살아난다.
      write("w", undefined);
      write("h", undefined);
      setField("size", planCommit(sizeAsAbsent, def.size, "auto"));
      return;
    }
    // 이미 `지정` 이면 문서 값을 그대로 넘겨 **멱등**하게 만든다. rendered 로 시드하면 rect 가
    // def.size 를 반영하지 않는 상태(접힘·stretch·소수)에서 재클릭이 사용자 값을 덮어쓴다.
    setField("size", planCommit(sizeAsAbsent, def.size, explicit ?? clamp(rendered)));
  }

  // 접혀 있으면 편집을 **막는다**. 경고만 띄우면 한 번의 클릭으로 축소 카드 크기가 문서에
  // 못 박힌다(`자동`→`지정` 전환의 시드가 rect 이므로) — 펼치면 컨테이너가 자식보다 작아진 채
  // 굳고, 진단도 경고도 나지 않는다. 표시도 rect 가 아니라 **문서 값**으로 바꾼다: 접힌 rect 는
  // 레이아웃 산출값이 아니라 프리셋(R15)이라 "레이아웃이 결정" 이라고 말하면 거짓이 된다.
  return (
    <>
      <div style={rowLabel}>Size</div>
      <SegmentGroup options={SIZE_CHOICES} active={choice} disabled={collapsed} onPick={pick} />
      {collapsed ? (
        <>
          <div style={{ ...muted, marginTop: 4 }}>
            {explicit ? `${explicit.w} × ${explicit.h} (document value)` : "Auto; expand to see it"}
          </div>
          <div style={{ ...muted, marginTop: 2, color: STATE.warn.text }}>
            Collapsed, so it cannot be edited; a collapsed card has a preset size and resizing would not show
          </div>
        </>
      ) : /* `choice` 가 아니라 `explicit` 으로 분기한다 — 같은 조건이지만 이쪽만 w·h 접근을 좁혀준다. */
      explicit ? (
        <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
          {(["w", "h"] as const).map((axis) => (
            <label key={axis} style={{ ...muted, flex: 1, display: "flex", alignItems: "center", gap: 4 }}>
              {axis}
              <CommitInput
                value={draft[axis] ?? String(explicit[axis])}
                numeric={{ min: min[axis], step: 4 }}
                onInput={(v) => write(axis, v)}
                onCommit={() => commit(axis)}
                onDiscard={() => write(axis, undefined)}
              />
            </label>
          ))}
        </div>
      ) : (
        <div style={{ ...muted, marginTop: 4 }}>
          {rendered.w} × {rendered.h} (decided by the layout)
        </div>
      )}
      {tied && (
        <div style={{ ...muted, marginTop: 2, color: STATE.warn.text }}>
          The parent is {parentLayout} + align:stretch — {tied} follows the largest sibling
        </div>
      )}
      {childBounds && (
        <div style={{ ...muted, marginTop: 2 }}>
          Minimum {childBounds.w} × {childBounds.h} (space taken by the children, R16)
        </div>
      )}
    </>
  );
}
