/**
 * The `Appearance` section of the node inspector: variant and icon (03-ux §1.5).
 *
 * Both are exposed only as **closed sets of values**. The reason differs per field:
 * - variant: an undefined variant is E204 (**error**). Nothing happens at commit time (dispatch does
 *   not run validate), but reopening the file gives a null scene that never recovers: with free input,
 *   one typo would leave the file unopenable (see [[NodeInspector]]).
 * - icon: there is no diagnostic. An unregistered key silently renders with no icon (nothing reports
 *   the typo), so the panel itself shows the effective key and whether it is registered in a pack.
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
 * The three icon states. The priority in `resolve` is
 * `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? id : …)`,
 * so the actual source of "Auto" may be the variant icon, inference from the id, or nothing: a
 * tooltip that mentions only one case would be false for many fixture nodes (e.g. variant `service`
 * gives docker). The contract is in [[01-schema]] §6.3.
 */
const ICON_CHOICES: readonly SegmentOption<IconChoice>[] = [
  { value: "auto", label: "Auto", title: "Leave it to the variant icon or the id-based guess (removes the field)" },
  { value: "none", label: "None", title: "Suppress the icon (empty string)" },
  { value: "key", label: "Custom", title: "Choose from packs and aliases" },
];

export interface NodeAppearanceSectionProps {
  /** Needed to collect variant and alias candidates from the document (built-ins alone are incomplete). */
  doc: ArchDoc | null;
  def: NodeDef;
  sceneNode: SceneNode;
  /** Used by the size row to show the lower bound (R16) and the stretch trap. */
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
  // The scene icon is the **effective** key with alias and autoById applied (def.icon is the source
  // text written in the document). E.g. `icon: rds` → `aws/rds` (alias); the `apigw` node has no field
  // and gets `aws/apigw` by id inference + alias.
  const effectiveIcon = sceneNode.icon;
  const iconDataUri = getIconDataUri(effectiveIcon);
  // The document value and the effective key can differ for two reasons: alias substitution, or
  // automatic resolution from variant or id because the field is missing. The user must see which.
  const iconOrigin =
    effectiveIcon === undefined
      ? undefined
      : def.icon === undefined
        ? "Auto"
        : effectiveIcon !== def.icon
          ? "Alias"
          : undefined;

  // When switching to `Custom`, make the currently shown icon explicit: falling back to the first pack
  // key makes the icon jump to something unrelated (most nodes already have one via inference or
  // variant).
  const iconSeed = explicitIconSeed(def.icon, effectiveIcon);
  // Only the icon has no projection (`asWritten`): the one field where an empty string means `None`.
  const setIcon = (value: string | undefined) => setField("icon", planCommit(asWritten<string>, def.icon, value));

  return (
    <>
      <div style={rowLabel}>variant</div>
      <select
        style={textInput}
        // "default" is expressed by deleting the field (defaults keep the file minimal). If the document
        // spells out `variant: default`, choosing it again is a no-op, because the projection applies to
        // both sides.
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
            {/* A key not in any pack: the remedy differs with the cause. A key set directly is a typo, while an
                automatically resolved key means no pack icon matches the id or variant (a common default state
                in real documents). */}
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
          Containers do not get an icon guessed from their id (auto = the variant icon or none). A collapsed card draws the
icon; the header of an open container shows it only in exports (03-ux §5.2)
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
