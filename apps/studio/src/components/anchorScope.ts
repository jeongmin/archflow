/**
 * "이 필드는 어디와 공유되는가" — 인스펙터의 **편집 범위 토글**이 읽는 순수 모델(ADR 0006 Phase 2).
 *
 * [[anchorBadge]] 는 "이 항목에 공유되는 값이 **있다**" 만 말한다(노드 단위, 읽기 전용). 토글은 한
 * 걸음 더 필요하다: **어느 필드**가 공유되고, [공유 전부] 를 누르면 **어떤 op** 가 나가야 하는가.
 *
 * ## 필드 키는 접두 **다음** 세그먼트다
 *
 * 사이트 path 의 마지막 세그먼트를 쓰면 안 된다 — `["nodes",0,"size","w"]` 는 `w` 를,
 * `["nodes",0,"tags",0]` 은 `0` 을 내놓는다. 둘 다 `NodeField` 가 아니고 op 로 만들 수 없다.
 * 접두 바로 다음 칸이 곧 그 노드의 필드다.
 *
 * ## 팬아웃할 수 없는 별칭이 있다
 *
 * 별칭이 `kinds`·`meta`·`views`·루트 미지 키·엣지 항목을 가리키면 **그 자리를 겨냥하는 op 가
 * 없다**(`DocPatchOp` 는 노드·엣지·뷰만 다루고, 엣지는 파생 id(R26)라 서수가 밀리는 위험이 있어
 * Phase 2 범위 밖으로 둔다). 그런 앵커는 [공유 전부] 를 제공할 수 없다 — 일부만 팬아웃하면
 * 나머지가 앵커를 따라 함께 바뀌어 두 장부가 갈린다.
 *
 * **[이 자리만] 은 언제나 가능하다.** io 의 전개는 core 의 op 어휘와 무관한 바이트 복사라
 * 도달 가능성을 묻지 않는다.
 */
import type { ArchDoc, NodeDef, NodeField, NodeId } from "@archflow/core";
import type { AnchorGraph } from "@archflow/io";

/** 팬아웃 op 하나가 겨냥할 자리. */
export interface FanoutTarget {
  id: NodeId;
  field: NodeField;
}

export interface FieldSharing {
  /** 이 노드 밖·안을 통틀어 이 값을 참조하는 별칭 수. */
  aliasCount: number;
  /** 별칭 자리마다 하나씩. `canFanOut` 이 false 면 불완전하므로 쓰면 안 된다. */
  targets: readonly FanoutTarget[];
  /** 모든 별칭이 `node.set` 으로 도달 가능한가 — false 면 [공유 전부] 를 막는다. */
  canFanOut: boolean;
}

const NODE_FIELDS = new Set<string>([
  "label", "sublabel", "variant", "icon", "endpoint", "tags",
  "position", "size", "z", "header", "layout", "collapsed", "style", "badges",
]);

const isNodeField = (v: unknown): v is NodeField => typeof v === "string" && NODE_FIELDS.has(v);

/**
 * 문서 path(`["nodes",0,"children",1,"style"]`) → 그 노드의 id 와 필드.
 *
 * `nodes` 로 시작하지 않거나(=`kinds`·`meta`·`views`·미지 키) 필드가 `NodeField` 가 아니면 `null` —
 * 그 자리는 `node.set` 으로 못 닿는다.
 */
export function nodeFieldAtPath(
  doc: ArchDoc | null,
  path: readonly (string | number)[],
): FanoutTarget | null {
  if (doc === null || path[0] !== "nodes") return null;
  let list: readonly NodeDef[] | undefined = doc.nodes;
  let node: NodeDef | undefined;
  let i = 1;
  for (;;) {
    const idx = path[i];
    if (typeof idx !== "number" || list === undefined) return null;
    node = list[idx];
    if (node === undefined) return null;
    i += 1;
    if (path[i] !== "children") break;
    list = node.children;
    i += 1;
  }
  const field = path[i];
  // 필드 **바로 그 칸**이어야 한다. `size.w`(뒤에 칸이 더 있다)는 부분 값이라 op 로 못 만든다.
  if (!isNodeField(field) || i !== path.length - 1) return null;
  return { id: node.id, field };
}

/** path 가 prefix 로 시작하고, 그 뒤가 이 노드 자신의 필드인가(자손 `children` 아래는 남의 것). */
function ownFieldOf(
  path: readonly (string | number)[],
  prefix: readonly (string | number)[],
): NodeField | null {
  if (path.length <= prefix.length) return null;
  if (!prefix.every((seg, i) => path[i] === seg)) return null;
  const rest = path.slice(prefix.length);
  if (rest.includes("children")) return null;
  return isNodeField(rest[0]) ? rest[0] : null;
}

/**
 * 이 노드가 **정의를 갖고 있고 밖에서 참조되는** 필드들. 별칭만 빌려 쓰는 필드는 담지 않는다 —
 * 그 자리를 고치는 것은 오늘도 그 자리만 바꾸므로 고를 것이 없다.
 */
export function sharedFieldsOf(
  graph: AnchorGraph,
  doc: ArchDoc | null,
  prefix: readonly (string | number)[],
): Map<NodeField, FieldSharing> {
  const out = new Map<NodeField, FieldSharing>();
  for (const entry of graph.entries) {
    if (entry.aliases.length === 0) continue;
    const field = ownFieldOf(entry.definition.path, prefix);
    if (field === null) continue;
    const targets: FanoutTarget[] = [];
    let canFanOut = true;
    for (const site of entry.aliases) {
      const t = nodeFieldAtPath(doc, site.path);
      if (t === null) canFanOut = false;
      else targets.push(t);
    }
    out.set(field, { aliasCount: entry.aliases.length, targets, canFanOut });
  }
  return out;
}

/**
 * 이 노드에서 **지금 고를 것이 있는가** — 토글을 그릴지 말지. 공유 필드가 하나도 없으면 `null`.
 *
 * 여러 필드가 공유될 수 있고 그때 숫자가 다를 수 있다("label 은 2곳, style 은 3곳"). 토글은
 * 노드 단위로 하나만 두고 **최댓값**을 보여 준다 — 필드마다 토글을 두면 섹션 다섯 개의 시그니처를
 * 바꿔야 하는데(Phase 1 이 배지에서 같은 이유로 노드 단위를 골랐다), 실제 팬아웃은 **편집되는
 * 필드의** 사이트 목록으로 나가므로 숫자만 대표값이고 동작은 정확하다.
 */
export function scopeSummaryOf(shared: Map<NodeField, FieldSharing>): {
  maxAliases: number;
  canFanOut: boolean;
  fields: readonly NodeField[];
} | null {
  if (shared.size === 0) return null;
  let maxAliases = 0;
  let canFanOut = true;
  for (const s of shared.values()) {
    maxAliases = Math.max(maxAliases, s.aliasCount);
    if (!s.canFanOut) canFanOut = false;
  }
  return { maxAliases, canFanOut, fields: [...shared.keys()] };
}
