/**
 * 노드 인스펙터 `모양` 섹션 — variant·아이콘(03-ux §1.5).
 *
 * 둘 다 **닫힌 값 집합**으로만 노출한다. 근거는 필드마다 다르다:
 * - variant: 미정의 variant 는 E204(**error**)다. 커밋 순간에는 아무 일도 안 일어나지만(dispatch 는
 *   validate 를 돌리지 않는다) 그 파일을 다시 열면 scene 이 null 이 되고 회복되지 않는다 —
 *   자유 입력을 주면 오타 한 번이 파일을 못 여는 상태로 만든다([[NodeInspector]] 참조).
 * - icon: 진단이 없다. 미등록 키는 조용히 아이콘 없음으로 렌더되므로(오타를 알려주는 것이 없다)
 *   패널이 실효 키와 팩 등록 여부를 직접 표기한다.
 */
import type { ArchDoc, LayoutDef, LayoutMode, NodeDef, NodeField, SceneNode, Size } from "@archflow/core";
import { LINE, STATE } from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import { SegmentGroup, muted, rowLabel, textInput, type SegmentOption } from "./inspectorShell.js";
import { asWritten, defaultAsAbsent, planCommit, type FieldCommitter } from "./inspectorEdits.js";
import { NodeSizeRow } from "./NodeSizeRow.js";
import {
  explicitIconSeed,
  iconChoiceOf,
  iconOptions,
  iconValueFor,
  variantSelectOptions,
  type IconChoice,
} from "./inspectorOptions.js";

/**
 * 아이콘 3상태. `resolve` 의 우선순위가 `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? id : …)`
 * 이므로 "자동" 의 실제 출처는 variant 아이콘일 수도, id 추론일 수도, 아무것도 없을 수도 있다 —
 * 툴팁이 한 경우만 말하면 픽스처 다수 노드에서 거짓이 된다(예: variant `service` 가 docker 를 준다).
 * 계약은 [[01-schema]] §6.3.
 */
const ICON_CHOICES: readonly SegmentOption<IconChoice>[] = [
  { value: "auto", label: "Auto", title: "Leave it to the variant icon or the id-based guess (removes the field)" },
  { value: "none", label: "None", title: "Suppress the icon (empty string)" },
  { value: "key", label: "Custom", title: "Choose from packs and aliases" },
];

export interface NodeAppearanceSectionProps {
  /** variant·별칭 후보를 문서에서 모으기 위해 필요하다(내장 값만으로는 후보가 불완전). */
  doc: ArchDoc | null;
  def: NodeDef;
  sceneNode: SceneNode;
  /** 크기 행이 하한(R16)·stretch 함정을 표기하는 데 쓴다. */
  childBounds: Size | undefined;
  parentLayout: LayoutMode | undefined;
  parentAlign: LayoutDef["align"];
  setField: FieldCommitter<NodeField>;
}

export function NodeAppearanceSection({
  doc,
  def,
  sceneNode,
  childBounds,
  parentLayout,
  parentAlign,
  setField,
}: NodeAppearanceSectionProps) {
  const iconChoice = iconChoiceOf(def.icon);
  // scene 의 icon 은 alias·autoById 까지 적용된 **실효** 키다(def.icon 은 문서에 쓰인 원본).
  // 예: `icon: rds` → `aws/rds`(별칭), `apigw` 노드는 필드 없이 id 추론 + 별칭으로 `aws/apigw`.
  const effectiveIcon = sceneNode.icon;
  const iconDataUri = getIconDataUri(effectiveIcon);
  // 문서 값과 실효 키가 다른 이유는 두 가지다 — 별칭 치환이거나, 필드가 없어 variant·id 에서
  // 자동 결정된 것. 사용자에게는 그 구분이 보여야 한다.
  const iconOrigin =
    effectiveIcon === undefined
      ? undefined
      : def.icon === undefined
        ? "Auto"
        : effectiveIcon !== def.icon
          ? "Alias"
          : undefined;

  // "지정" 으로 전환할 때는 지금 보이는 아이콘을 명시화한다 — 첫 팩 키로 폴백하면 아이콘이
  // 엉뚱한 것으로 튄다(자동추론·variant 로 이미 아이콘이 있는 노드가 대부분).
  const iconSeed = explicitIconSeed(def.icon, effectiveIcon);
  // 아이콘만 투영이 없다(`asWritten`) — 빈 문자열이 `없음` 이라는 의미를 갖는 유일한 필드다.
  const setIcon = (value: string | undefined) => setField("icon", planCommit(asWritten<string>, def.icon, value));

  return (
    <>
      <div style={rowLabel}>variant</div>
      <select
        style={textInput}
        // "default" 는 필드 삭제로 표현한다(기본값 = 파일 최소화). 문서가 `variant: default` 라고
        // 명시해 둔 경우 그것을 다시 고르는 것은 no-op 이다 — 투영을 양쪽에 적용하므로.
        value={def.variant ?? "default"}
        onChange={(e) => setField("variant", planCommit(defaultAsAbsent, def.variant, e.target.value))}
      >
        {variantSelectOptions(doc, def.variant).map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>

      <div style={rowLabel}>Icon</div>
      <SegmentGroup options={ICON_CHOICES} active={iconChoice} onPick={(c) => setIcon(iconValueFor(c, iconSeed))} />
      {iconChoice === "key" && (
        <select style={{ ...textInput, marginTop: 4 }} value={def.icon ?? ""} onChange={(e) => setIcon(e.target.value)}>
          {iconOptions(doc, def.icon).map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      )}

      <div style={{ ...muted, display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
        {effectiveIcon ? (
          <>
            {iconDataUri ? (
              <img src={iconDataUri} alt="" width={16} height={16} />
            ) : (
              <span style={{ width: 16, height: 16, background: LINE.hairline, display: "inline-block" }} />
            )}
            <span>{effectiveIcon}</span>
            {iconOrigin && (
              <span title={def.icon ? `The document says ${def.icon}` : "The document has no icon field"}>← {iconOrigin}</span>
            )}
            {/* 팩에 없는 키 — 원인이 다르면 조치도 다르다. 직접 지정한 키면 오타이고, 자동 결정된
                키면 id·variant 에 맞는 팩 아이콘이 없는 것이다(실전 문서에서 흔한 기본 상태). */}
            {!iconDataUri && (
              <span style={{ color: STATE.danger.text }}>{iconChoice === "key" ? "Unknown key" : "No matching pack icon"}</span>
            )}
          </>
        ) : (
          <span>No icon shown</span>
        )}
      </div>

      {sceneNode.isContainer && (
        <div style={{ ...muted, marginTop: 2 }}>
          Containers do not get an icon guessed from their id (auto = the variant icon or none). For now the icon appears
only in exports; collapsed cards do not draw it yet (03-ux §5.2)
        </div>
      )}

      <NodeSizeRow
        def={def}
        sceneNode={sceneNode}
        childBounds={childBounds}
        parentLayout={parentLayout}
        parentAlign={parentAlign}
        setField={setField}
      />
    </>
  );
}
