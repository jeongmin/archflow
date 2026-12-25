/**
 * SceneNode 확정 — rects(layout) + effectiveStyle(model) + label/sublabel/endpoint/icon/header,
 * collapsed 축소(R15), 뷰 플래그(dimmed/hidden/highlighted). 부모 선행 topological 순서.
 */
import type {
  ResolvedModel,
  LayoutResult,
  SceneNode,
  NodeId,
  Rect,
  HeaderDef,
} from "@archflow/core";

export interface NodeFlags {
  collapsed: ReadonlySet<NodeId>;
  hidden: ReadonlySet<NodeId>;
  dimmed: ReadonlySet<NodeId>;
  highlighted: ReadonlySet<NodeId>;
}

const HEADER_DEFAULT: Required<HeaderDef> = { show: true, place: "inside", align: "start" };

export interface CompiledNodes {
  nodes: SceneNode[];
  /** 최종 씬 rect(collapsed 축소 반영) — 엣지 라우팅에서 재사용. */
  rectOf: Map<NodeId, Rect>;
}

export function compileNodes(
  model: ResolvedModel,
  layout: LayoutResult,
  flags: NodeFlags,
): CompiledNodes {
  const nodes: SceneNode[] = [];
  const rectOf = new Map<NodeId, Rect>();

  // model.nodes 는 DFS(부모 선행) 순서 = topological [I10]
  for (const rn of model.nodes.values()) {
    const layoutRect = layout.rects.get(rn.id);
    if (!layoutRect) continue; // 좌표 없는 노드(문서 접힘 자손 등)는 렌더 불가 → 생략

    const collapsed = flags.collapsed.has(rn.id);
    const rect: Rect = collapsed
      ? {
          x: layoutRect.x,
          y: layoutRect.y,
          w: rn.effectiveStyle.defaultSize.w,
          h: rn.effectiveStyle.defaultSize.h,
        }
      : { x: layoutRect.x, y: layoutRect.y, w: layoutRect.w, h: layoutRect.h };
    rectOf.set(rn.id, rect);

    const node: SceneNode = {
      id: rn.id,
      parentId: rn.parentId,
      rect,
      isContainer: rn.isContainer,
      collapsed,
      style: rn.effectiveStyle,
      label: rn.def.label ?? rn.id,
      dimmed: flags.dimmed.has(rn.id),
      hidden: flags.hidden.has(rn.id),
      highlighted: flags.highlighted.has(rn.id),
    };

    if (rn.childIds.length > 0) node.childCount = rn.childIds.length;
    if (rn.def.sublabel != null) node.sublabel = rn.def.sublabel;
    if (rn.def.endpoint != null) node.endpoint = rn.def.endpoint;
    // effectiveStyle.icon 은 core.resolve 가 alias/autoById 를 적용해 확정한 팩 키다.
    const icon = rn.effectiveStyle.icon || undefined;
    if (icon) node.icon = icon;

    // 헤더는 펼쳐진 컨테이너에만(collapsed 는 리프 카드로 축소되어 헤더 없음).
    if (rn.isContainer && !collapsed) {
      const h = rn.def.header;
      node.header = {
        show: h?.show ?? HEADER_DEFAULT.show,
        place: h?.place ?? HEADER_DEFAULT.place,
        align: h?.align ?? HEADER_DEFAULT.align,
      };
    }

    nodes.push(node);
  }

  return { nodes, rectOf };
}
