/**
 * 팔레트가 노드를 만들 때 필요한 순수 계산(03-ux §1.3 탭A).
 *
 * 스토어를 건드리지 않는다 — 어디에 만들지(`containerAt`)와 어떤 id 로 만들지(`uniqueNodeId`)만
 * 정하고, 실제 생성은 `dispatch({op: "node.add"})` 가 한다.
 */
import type { DocPatchOp, NodeDef, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { autoInsertionIndex, containerAt } from "./insertionIndex.js";

/**
 * 드롭 페이로드 MIME. **컴포넌트가 아니라 여기**에 둔다 — 캔버스도 이 계약을 알아야 하는데,
 * 상수 하나 때문에 Palette 컴포넌트 모듈이 캔버스의 import 그래프에 들어올 이유가 없다.
 */
export const PALETTE_DND_MIME = "application/x-archflow-palette";

/** 팔레트 항목 — 클릭·드롭 시 이 `make()` 로 NodeDef 를 만든다. */
export interface PaletteItem {
  key: string;
  label: string;
  /** 48×48 타일에 그릴 것. 아이콘 카탈로그 항목은 후속 단계. */
  glyph: string;
  hint: string;
  make(id: NodeId): NodeDef;
}

/**
 * `base` 에서 시작해 아직 안 쓰인 id. 이미 있으면 `-2`, `-3` … 을 붙인다.
 *
 * id 는 문서 전체에서 유일해야 하고(스키마 E1xx) 엣지·뷰가 이걸로 노드를 가리키므로,
 * 충돌하는 id 를 만들면 다음 로드에서 문서가 깨진다.
 */
export function uniqueNodeId(base: string, taken: { has(id: string): boolean }): NodeId {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * §1.3 `기본` 섹션. 아이콘 카탈로그(AWS·일반)와 variant 프리셋은 후속 단계다 —
 * 이 섹션만으로 "노드를 만들 수 있다" 는 성립한다.
 *
 * 컨테이너는 `variant: "container"` 다 — `BUILTIN_VARIANTS` 중 컨테이너용으로 정의된 것
 * (흰 반투명 fill + 테두리 + 헤더 fill). 처음엔 `band` 를 줬는데 그건 틴트 fill(opacity 0.5)이라
 * 컨테이너용이 아니다(픽스처가 밴드 스타일로 쓰는 것과 혼동했다).
 *
 * `children: []` 를 함께 넣는다 — 이게 "컨테이너를 선언했다" 는 표시이고 `containerAt` 이 그걸
 * 본다. 자식이 들어올 때까지는 렌더가 카드로 그린다(감쌀 것이 없으므로 옳다).
 */
export const BASIC_ITEMS: readonly PaletteItem[] = [
  {
    key: "leaf",
    label: "Empty node",
    glyph: "▭",
    hint: "Leaf node with only a label",
    make: (id) => ({ id, label: id }),
  },
  {
    key: "container-free",
    label: "Container",
    glyph: "▢",
    hint: "No auto layout; you position the children",
    make: (id) => ({ id, label: id, variant: "container", children: [] }),
  },
  {
    key: "container-row",
    label: "row",
    glyph: "▥",
    hint: "Lays children out in a row",
    make: (id) => ({ id, label: id, variant: "container", layout: { mode: "row" }, children: [] }),
  },
  {
    key: "container-column",
    label: "column",
    glyph: "▤",
    hint: "Lays children out in a column",
    make: (id) => ({ id, label: id, variant: "container", layout: { mode: "column" }, children: [] }),
  },
  {
    key: "container-grid",
    label: "grid",
    glyph: "▦",
    hint: "Lays children out in a grid",
    make: (id) => ({ id, label: id, variant: "container", layout: { mode: "grid", cols: 2 }, children: [] }),
  },
];

/** key → 항목. 카탈로그 섹션이 늘어도 호출자가 목록들을 알 필요가 없다. */
export function resolvePaletteItem(key: string): PaletteItem | null {
  return BASIC_ITEMS.find((i) => i.key === key) ?? null;
}

export interface CreationPlan {
  ops: DocPatchOp[];
  /** 만들어질 노드 id — 호출자가 생성 직후 선택하는 데 쓴다. */
  id: NodeId;
  /** 들어갈 부모(`null` = 최상위) — 호출자가 그 레벨을 bake 하는 데 쓴다(#81). */
  parentId: NodeId | null;
}

/**
 * "이 항목을 여기에 만든다" 를 **op 목록으로** 계산한다. 03-ux §1.3 의 생성 정책 전부가 여기 있다.
 *
 * 조립을 UI 층(App)에 두면 안 되는 이유가 이번에 드러났다 — 헬퍼만 뽑고 정책을 App 에 두니
 * **회귀 테스트가 정책을 통과하지 않고 손으로 재구성하면서, 정책이 막으려는 동작(row 컨테이너에
 * position 쓰기)을 고정**했다(`dispatch` 는 validate 를 다시 돌리지 않아 W303 도 안 뜬다).
 *
 * 그리고 같은 정책을 요구하는 미구현 기능이 넷이다 — 캔버스 드래그 reparent(02-boxmodel §36-40),
 * 아웃라인 행 DnD 재부모화(§1.3 탭B), 복제(`Mod+D`, §6), 그룹으로 묶기(`Mod+G`, §4.2).
 *
 * `toRelative` 를 인자로 받는다: 절대→부모 상대 변환은 부모 def(header·padding)와 렌더된 rect 를
 * 알아야 해서 스토어가 갖고 있다. 넘겨받으면 이 함수는 순수하게 남고 수치 단위로 테스트된다.
 */
export function planNodeCreation(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  item: PaletteItem;
  /** 드롭 지점(flow 좌표). 클릭 생성에서 뷰포트 중심을 못 구했으면 `null`. */
  at: Vec2 | null;
  toRelative(parentId: NodeId | null, absolute: Vec2): Vec2;
}): CreationPlan {
  const { model, scene, item, at, toRelative } = args;
  const parentId = containerAt(scene, model, at);
  const id = uniqueNodeId(item.key, model?.nodes ?? EMPTY_TAKEN);
  const node = item.make(id);
  // **좌표와 인덱스는 배타적이다**(02-boxmodel §6 해결책 4: "드롭 대상 컨테이너의 layout.mode 가
  // 해석을 결정 — free 면 위치 드롭, auto 면 인덱스 드롭"). 자동배치 컨테이너는 자식 좌표를
  // 무시하므로(validate 가 W303) 쓰면 효과 없는 필드로 문서만 지저분해지고, 대신 드롭 지점이
  // 형제들 사이 **어디**인지가 `children` 순서로 반영돼야 한다(§39 · §132).
  const index = autoInsertionIndex({ model, scene, parentId, point: at });
  const position = index === null && at !== null ? toRelative(parentId, at) : undefined;
  const op: Extract<DocPatchOp, { op: "node.add" }> = {
    op: "node.add",
    parentId,
    node: position === undefined ? node : { ...node, position },
  };
  // `index` 는 0 도 유효한 값이라 truthy 검사를 하면 맨 앞 삽입이 끝으로 새어 나간다.
  // 좌표 경로(`null`)에서는 필드 자체를 생략한다 — `reparentOp` 와 같은 "생략 = 끝에 추가" 관례.
  if (index !== null) op.index = index;
  return { ops: [op], id, parentId };
}

const EMPTY_TAKEN: { has(id: string): boolean } = { has: () => false };
