/**
 * resolve — 검증 통과한 ArchDoc → ResolvedModel (파생·불변, IR 1단 R27).
 * defaults 주입 · variant extends 병합 · kind resolve · 트리 인덱싱 · EdgeId 파생(R26).
 */
import type {
  ArchDoc, ResolvedModel, ResolvedNode, ResolvedEdge, NodeDef,
  KindDef, StyleOverride, VariantDef,
} from "./types.js";
import { BUILTIN_KINDS, BUILTIN_VARIANTS, DEFAULT_THEME, DEFAULTS, DEFAULT_NODE_SIZE } from "./constants.js";
import { deriveEdgeId } from "./normalize.js";
import { hashValue } from "./hash.js";
import { estimateTextWidth, NODE_PAD, AUTO_WIDTH_MAX } from "./text.js";

// StyleOverride 완전 기본값 (schema §6.2)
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

  // ── variants (builtin + doc), extends 병합 ──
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

  // 아이콘 해석 설정(R7 §6.3)
  const iconAliases = doc.icons?.aliases ?? {};
  const iconAutoById = doc.icons?.autoById !== false;

  const effectiveStyle = (n: NodeDef): Required<StyleOverride> => {
    const variantName = n.variant ?? DEFAULTS.node.variant ?? "default";
    const v = resolveVariant(variantName);
    const s = { ...base, ...v, ...(n.style ?? {}) } as Required<StyleOverride>;
    // 아이콘 키 해석: def.icon > style/variant icon > autoById(id), 이후 alias 매핑 → 최종 팩 키.
    // autoById 는 리프에만 적용(컨테이너는 헤더/레이블로 표현 — id 기반 아이콘 폴백 금지).
    const isLeaf = !(n.children && n.children.length > 0);
    const rawIcon = n.icon ?? (s.icon || undefined) ?? (iconAutoById && isLeaf ? n.id : undefined);
    s.icon = rawIcon ? (iconAliases[rawIcon] ?? rawIcon) : "";
    // 라벨 자동 폭 — layout 은 텍스트를 재지 않아 상자 폭이 라벨 길이를 모른다. 라벨이 긴데 크기를 안
    // 적은 리프(와 항상 카드로 그려지는 문서 collapsed 컨테이너)만 여기서 넓혀 둔다. 넓히기만 하고
    // 줄이지 않으며(variant 가 정한 폭이 하한), 펼친 컨테이너는 defaultSize 가 최소 폭이라 건드리지 않는다.
    // `defaultSize` 는 variant 체인·base 가 노드끼리 공유하는 객체라 반드시 새 객체로 갈아 끼운다.
    // `position` 이 있는 노드는 넓히지 않는다 — 사람이 배치한 레벨이라 형제 좌표가 고정돼 있고(bake 는
    // position 만 기록한다), 폭이 늘면 이웃 상자를 덮는다.
    const isCard = isLeaf || n.collapsed === true;
    if (isCard && (n.size == null || n.size === "auto") && n.position == null) {
      const fontSize = theme?.fontSize ?? DEFAULT_THEME.fontSize;
      const need =
        Math.max(
          estimateTextWidth(n.label ?? n.id, fontSize),
          estimateTextWidth(n.sublabel ?? "", fontSize - 2),
        ) + NODE_PAD * 2;
      const floor = s.defaultSize.w;
      const w = Math.min(Math.max(Math.ceil(need / 8) * 8, floor), Math.max(floor, AUTO_WIDTH_MAX));
      s.defaultSize = { ...s.defaultSize, w };
    }
    return s;
  };

  // ── 노드 트리 인덱싱 (DFS, 문서 순서) ──
  const nodes = new Map<string, ResolvedNode>();
  const rootIds: string[] = [];
  const walk = (list: NodeDef[], parentId: string | null, depth: number) => {
    list.forEach((n, orderIndex) => {
      const isContainer = Array.isArray(n.children) && n.children.length > 0;
      const childIds = isContainer ? n.children!.map((c) => c.id) : [];
      nodes.set(n.id, {
        id: n.id,
        parentId,
        depth,
        orderIndex,
        childIds,
        isContainer,
        def: n,
        effectiveStyle: effectiveStyle(n),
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

  // ── edges: id 파생(R26) + kind 스타일 ──
  const counter = new Map<string, number>();
  const edges: ResolvedEdge[] = (doc.edges ?? []).map((e) => {
    const kind = e.kind ?? DEFAULTS.edge.kind ?? "default";
    const pairKey = `${e.from}->${e.to}`;
    const n = counter.get(pairKey) ?? 0;
    counter.set(pairKey, n + 1);
    const id = e.id ?? deriveEdgeId(e.from, e.to, n);
    const kindStyle = kinds.get(kind) ?? kinds.get("default")!;
    // 엣지 인라인 style 오버라이드 병합
    const style: Required<KindDef> = { ...kindStyle };
    if (e.style) {
      if (e.style.color != null) style.color = e.style.color;
      if (e.style.dash != null) style.dash = e.style.dash;
      if (e.style.width != null) style.width = e.style.width;
      if (e.style.arrowStart != null) style.arrowStart = e.style.arrowStart;
      if (e.style.arrowEnd != null) style.arrowEnd = e.style.arrowEnd;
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
    // 문서 값을 **그대로** 실어 둔다 — 위에서 `style.routing` 에 덮어썼기 때문에 그것만으로는
    // "문서가 적었는가" 를 되짚을 수 없다(#15).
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
