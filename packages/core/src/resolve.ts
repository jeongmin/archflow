/**
 * resolve: validated ArchDoc → ResolvedModel (derived, immutable, IR stage 1, R27).
 * Injects defaults · merges variant extends · resolves kinds · indexes the tree · derives EdgeId (R26).
 */
import type {
  ArchDoc, ResolvedModel, ResolvedNode, ResolvedEdge, NodeDef,
  KindDef, Size, StyleOverride, VariantDef,
} from "./types.js";
import { BUILTIN_KINDS, BUILTIN_VARIANTS, DEFAULT_THEME, DEFAULTS, DEFAULT_NODE_SIZE } from "./constants.js";
import { deriveEdgeId } from "./normalize.js";
import { hashValue } from "./hash.js";
import { estimateTextWidth, NODE_PAD, AUTO_WIDTH_MAX } from "./text.js";

// full StyleOverride defaults (schema §6.2)
function baseStyle(theme: ArchDoc["theme"]): Required<StyleOverride> {
  const t = { ...DEFAULT_THEME, ...(theme ?? {}) };
  return {
    fill: "#ffffff",
    stroke: "#94a3b8",
    strokeWidth: 1.5,
    strokeDash: "solid",
    radius: 10,
    textColor: "#0f172a",
    subColor: t.edgeColor,
    headerFill: "#eef2ff",
    opacity: 1,
    shadow: false,
    icon: "",
    defaultSize: { ...DEFAULT_NODE_SIZE },
  };
}

export function resolve(doc: ArchDoc): ResolvedModel {
  const theme = doc.theme;
  const base = baseStyle(theme);

  // ── variants (builtin + doc), merge extends ──
  const variantDefs: Record<string, VariantDef> = { ...BUILTIN_VARIANTS, ...(doc.variants ?? {}) };
  const styleCache = new Map<string, StyleOverride>();
  const resolveVariant = (name: string, seen = new Set<string>()): StyleOverride => {
    if (styleCache.has(name)) return styleCache.get(name)!;
    const def = variantDefs[name];
    if (!def || seen.has(name)) return {};
    seen.add(name);
    const parent = def.extends ? resolveVariant(def.extends, seen) : {};
    const { extends: _e, ...own } = def;
    const merged = { ...parent, ...own };
    styleCache.set(name, merged);
    return merged;
  };

  // icon resolution settings (R7 §6.3)
  const iconAliases = doc.icons?.aliases ?? {};
  const iconAutoById = doc.icons?.autoById !== false;

  const effectiveStyle = (n: NodeDef): { style: Required<StyleOverride>; autoSize?: Size } => {
    const variantName = n.variant ?? DEFAULTS.node.variant ?? "default";
    const v = resolveVariant(variantName);
    const s = { ...base, ...v, ...(n.style ?? {}) } as Required<StyleOverride>;
    // Icon key: def.icon > style/variant icon > autoById(id), then alias mapping → final pack key.
    // autoById applies to leaves only (containers use header/label; no id-based icon fallback).
    const isLeaf = !(n.children && n.children.length > 0);
    const rawIcon = n.icon ?? (s.icon || undefined) ?? (iconAutoById && isLeaf ? n.id : undefined);
    s.icon = rawIcon ? (iconAliases[rawIcon] ?? rawIcon) : "";
    // Automatic label width: layout does not measure text, so box widths ignore label length. Only
    // leaves with a long label and no size (and document-collapsed containers, always drawn as cards)
    // are widened here. Only widen, never narrow (the variant width is the floor); expanded containers
    // are left alone because defaultSize is their minimum width.
    // `defaultSize` is an object shared between nodes by the variant chain and base, so always swap in a
    // new object. Nodes with `position` are not widened: a person arranged that level, so sibling
    // positions are fixed, and a wider box would cover its neighbor. The editor therefore writes
    // `autoSize` into the document when it pins a widened leaf (studio `pinnedSize.ts`).
    const isCard = isLeaf || n.collapsed === true;
    let autoSize: Size | undefined;
    if (isCard) {
      const fontSize = theme?.fontSize ?? DEFAULT_THEME.fontSize;
      const need =
        Math.max(
          estimateTextWidth(n.label ?? n.id, fontSize),
          estimateTextWidth(n.sublabel ?? "", fontSize - 2),
        ) + NODE_PAD * 2;
      const floor = s.defaultSize.w;
      const w = Math.min(Math.max(Math.ceil(need / 8) * 8, floor), Math.max(floor, AUTO_WIDTH_MAX));
      if (w > floor) {
        const widened: Size = { ...s.defaultSize, w };
        if ((n.size == null || n.size === "auto") && n.position == null) s.defaultSize = widened;
        // A container's `size` is its expanded size, so a collapsed card's width cannot be kept there.
        if (isLeaf) autoSize = { ...widened };
      }
    }
    return { style: s, ...(autoSize ? { autoSize } : {}) };
  };

  // ── index the node tree (DFS, document order) ──
  const nodes = new Map<string, ResolvedNode>();
  const rootIds: string[] = [];
  const walk = (list: NodeDef[], parentId: string | null, depth: number) => {
    list.forEach((n, orderIndex) => {
      const isContainer = Array.isArray(n.children) && n.children.length > 0;
      const childIds = isContainer ? n.children!.map((c) => c.id) : [];
      const { style, autoSize } = effectiveStyle(n);
      nodes.set(n.id, {
        id: n.id,
        parentId,
        depth,
        orderIndex,
        childIds,
        isContainer,
        def: n,
        effectiveStyle: style,
        ...(autoSize ? { autoSize } : {}),
      });
      if (parentId === null) rootIds.push(n.id);
      if (isContainer) walk(n.children!, n.id, depth + 1);
    });
  };
  walk(doc.nodes, null, 0);

  // ── kinds (builtin default + doc) ──
  const kinds = new Map<string, Required<KindDef>>();
  const resolveKind = (name: string, def?: KindDef): Required<KindDef> => ({
    label: def?.label ?? name,
    color: def?.color ?? DEFAULT_THEME.edgeColor,
    dash: def?.dash ?? "solid",
    width: def?.width ?? 1.5,
    arrowStart: def?.arrowStart ?? "none",
    arrowEnd: def?.arrowEnd ?? "arrow",
    routing: def?.routing ?? DEFAULTS.edge.routing ?? "orthogonal",
    animated: def?.animated ?? false,
  });
  kinds.set("default", { ...BUILTIN_KINDS.default! });
  for (const [name, def] of Object.entries(doc.kinds ?? {})) kinds.set(name, resolveKind(name, def));

  // ── edges: derive ids (R26) + kind styles ──
  const counter = new Map<string, number>();
  const edges: ResolvedEdge[] = (doc.edges ?? []).map((e) => {
    const kind = e.kind ?? DEFAULTS.edge.kind ?? "default";
    const pairKey = `${e.from}->${e.to}`;
    const n = counter.get(pairKey) ?? 0;
    counter.set(pairKey, n + 1);
    const id = e.id ?? deriveEdgeId(e.from, e.to, n);
    const kindStyle = kinds.get(kind) ?? kinds.get("default")!;
    // merge inline edge style overrides
    const style: Required<KindDef> = { ...kindStyle };
    if (e.style) {
      if (e.style.color != null) style.color = e.style.color;
      if (e.style.dash != null) style.dash = e.style.dash;
      if (e.style.width != null) style.width = e.style.width;
      if (e.style.arrowStart != null) style.arrowStart = e.style.arrowStart;
      if (e.style.arrowEnd != null) style.arrowEnd = e.style.arrowEnd;
      if (e.style.animated != null) style.animated = e.style.animated;
    }
    if (e.routing) style.routing = e.routing;
    const re: ResolvedEdge = {
      id,
      from: e.from,
      to: e.to,
      kind,
      tags: e.tags ?? [],
      style,
      fromSide: e.fromSide ?? "auto",
      toSide: e.toSide ?? "auto",
      waypoints: e.waypoints ?? [],
    };
    if (e.label != null) re.label = e.label;
    // Carry the document value **as is**: it was overlaid onto `style.routing` above, so that alone
    // cannot tell whether the document wrote it (#15).
    if (e.routing != null) re.routing = e.routing;
    return re;
  });

  return {
    docHash: hashValue(doc),
    nodes,
    rootIds,
    edges,
    views: doc.views ?? [],
    kinds,
    edgeBundle: doc.defaults?.edge?.bundle ?? true,
  };
}
