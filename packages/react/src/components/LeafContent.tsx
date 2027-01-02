/**
 * LeafContent: the icon and the text lines of a leaf, drawn in SVG at the positions core computes
 * (`leafContent`), which are the ones the exporter uses. HTML text laid out by flexbox put the label on
 * the left next to its icon and cut a long one off, so the canvas and the exported picture differed.
 */
import { ICON_SIZE, leafContent, nodeIcon, nodeMode, paletteFor, textOverflows, type LeafContent as Content } from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import type { ArchNodeData } from "../toReactFlow.js";

/** The content in the coordinates of the box itself, at the label size of the document. */
export function leafContentOf(data: ArchNodeData): Content {
  return leafContent({ ...data, rect: { x: 0, y: 0, w: data.rect.w, h: data.rect.h } }, data.theme.fontSize);
}

/** The texts with a line that does not fit and is squeezed, for the tooltip, which shows them in full. */
export function squeezedText(data: ArchNodeData, content: Content): string | undefined {
  const long = content.lines.filter((l) => textOverflows(l.text, l.size, l.maxWidth)).map((l) => data[l.part]);
  return long.length > 0 ? [...new Set(long)].join("\n") : undefined;
}

export function LeafContent({ data, content }: { data: ArchNodeData; content: Content }) {
  const icon = nodeIcon(data);
  // A box dark mode could not convert stays light, and so does what stands on it.
  const mode = nodeMode(data, data.theme);
  const uri = icon ? getIconDataUri(icon, mode) : undefined;
  const placeholder = paletteFor(mode).iconPlaceholder;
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
              fill={placeholder.fill}
              stroke={placeholder.stroke}
              strokeWidth={0.5}
            />
            <text
              x={content.icon.x + ICON_SIZE / 2}
              y={content.icon.y + ICON_SIZE / 2 + 3}
              textAnchor="middle"
              fontSize={9}
              fill={placeholder.text}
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
