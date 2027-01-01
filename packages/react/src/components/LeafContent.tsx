/**
 * LeafContent: the icon and the text lines of a leaf, drawn in SVG at the positions core computes
 * (`leafContent`), which are the ones the exporter uses. HTML text laid out by flexbox put the label on
 * the left next to its icon and cut a long one off, so the canvas and the exported picture differed.
 */
import { DEFAULT_THEME, ICON_SIZE, leafContent, nodeIcon, textOverflows, type LeafContent as Content } from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import type { ArchNodeData } from "../toReactFlow.js";

/** The content in the coordinates of the box itself. The exporter ignores `theme.fontSize` too. */
export function leafContentOf(data: ArchNodeData): Content {
  return leafContent({ ...data, rect: { x: 0, y: 0, w: data.rect.w, h: data.rect.h } }, DEFAULT_THEME.fontSize);
}

/** The lines that do not fit and are squeezed: the text of the tooltip, which shows them in full. */
export function squeezedText(content: Content): string | undefined {
  const long = content.lines.filter((l) => textOverflows(l.text, l.size, l.maxWidth)).map((l) => l.text);
  return long.length > 0 ? long.join("\n") : undefined;
}

export function LeafContent({ data, content }: { data: ArchNodeData; content: Content }) {
  const icon = nodeIcon(data);
  const uri = icon ? getIconDataUri(icon) : undefined;
  return (
    <svg
      className="af-leaf-content"
      aria-hidden
      // The containing block is the node wrapper of RF, which has the size of the box.
      style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", overflow: "visible", pointerEvents: "none" }}
    >
      {icon &&
        content.icon &&
        (uri ? (
          <image className="af-leaf-icon" href={uri} x={content.icon.x} y={content.icon.y} width={ICON_SIZE} height={ICON_SIZE} />
        ) : (
          // An icon the packs do not have: the two-letter placeholder of the exporter.
          <g className="af-leaf-icon">
            <rect
              x={content.icon.x}
              y={content.icon.y}
              width={ICON_SIZE}
              height={ICON_SIZE}
              rx={3}
              fill="#e2e8f0"
              stroke="#94a3b8"
              strokeWidth={0.5}
            />
            <text
              x={content.icon.x + ICON_SIZE / 2}
              y={content.icon.y + ICON_SIZE / 2 + 3}
              textAnchor="middle"
              fontSize={9}
              fill="#475569"
            >
              {icon.replace(/^.*\//, "").slice(0, 2).toUpperCase()}
            </text>
          </g>
        ))}
      {content.lines.map((l, i) => {
        const squeeze = textOverflows(l.text, l.size, l.maxWidth);
        return (
          <text
            key={i}
            x={l.x}
            y={l.y}
            textAnchor="middle"
            fill={l.color}
            fontSize={l.size}
            fontWeight={l.weight}
            textLength={squeeze ? l.maxWidth : undefined}
            lengthAdjust={squeeze ? "spacingAndGlyphs" : undefined}
          >
            {l.text}
          </text>
        );
      })}
    </svg>
  );
}
