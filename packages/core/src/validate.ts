/**
 * 검증 — 2단계(구조 Ajv → 의미 E2xx/W3xx). 정규화된 ArchDoc + 진단 반환.
 * path 는 JSON Pointer 조각 배열(R34). line/col 은 io 가 소스 매핑으로 채운다.
 */
import { Ajv2020 } from "ajv/dist/2020.js";
import type { ErrorObject } from "ajv";
import type {
  ArchDoc, Diagnostic, EdgeDef, NodeDef, ViewDef, VariantDef,
} from "./types.js";
import { SCHEMA, KNOWN_KEYS } from "./schema.js";
import { BUILTIN_VARIANTS, ID_RE } from "./constants.js";
import { parseEdgeString } from "./edgestring.js";
import { suggest, ignoresChildPosition, isLayoutPlaced } from "./normalize.js";

const ajv = new Ajv2020({ strict: false, allErrors: true });
const ajvValidate = ajv.compile(SCHEMA);

type Path = (string | number)[];
const D = (
  code: string, severity: Diagnostic["severity"], message: string, path: Path,
  extra?: Partial<Diagnostic>,
): Diagnostic => ({ code, severity, message, path, ...extra });

/**
 * 문서에서 온 값은 **타입 선언과 무관하게 아무 모양일 수 있다** — `validate(input: unknown)` 이
 * 계약이고, 아래 정규화의 `as` 캐스팅은 그 사실을 지우지 않는다(백로그 #30). 잎을 만지기 전에
 * 이 좁히기 함수를 통과시킨다.
 *
 * **타입이 어긋난 잎은 조용히 건너뛴다** — 스키마가 이미 그 경로에 E101/E104 를 냈기 때문이다
 * (`node.variant`·`edge.from`/`to`/`kind`·`matcher.*`·`view.collapse`·`icons.inline` 모두 스키마에
 * 타입이 있다). 여기서 E2xx 를 겹쳐 내면 같은 줄에 중복 마커가 쌓이고, 더 나쁘게는
 * `E206 from == to ("undefined")` 처럼 **원인을 잘못 지목하는 진단**이 된다(`from`/`to` 가 둘 다
 * 없으면 `undefined === undefined` 로 자기 루프가 된다 — 실측).
 *
 * 던지는 것이 최악인 이유: 던지면 `io.checkSource` 의 try/catch 가 **위치 없는** E000 하나로
 * 뭉개서 사용자는 어느 줄이 문제인지 알 수 없다.
 */
const strOf = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const arrOf = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const objOf = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export function validate(input: unknown): { doc?: ArchDoc; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];

  // ── 0. 최소 형태 ──────────────────────────────
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    diagnostics.push(D("E000", "error", "The document root must be an object", []));
    return { diagnostics };
  }
  const raw = input as Record<string, unknown>;

  // ── 1. 구조 검증 (Ajv) ────────────────────────
  if (!ajvValidate(raw)) {
    for (const e of (ajvValidate.errors ?? [])) diagnostics.push(mapAjvError(e));
  }

  // ── 2. 정규화(EdgeString 파싱, tags/tuple) → ArchDoc ──
  // `edgeAt[i]` = 정규화된 `doc.edges[i]` 가 **원문 `edges` 배열의 몇 번째였는지**. 파스 실패한
  // EdgeString·객체가 아닌 항목은 정규화에서 빠져 뒤 엣지들의 인덱스가 밀리므로, 진단 경로를
  // 정규화 인덱스로 만들면 소스맵이 엉뚱한 줄에 마커를 찍는다(#30-3).
  const edgeAt: number[] = [];
  const doc = normalizeDoc(raw, diagnostics, edgeAt);

  /**
   * 치명 구조 오류 = **`version`/`nodes` 그 자체**가 없거나 타입이 붕괴한 경우 → 의미검사 생략.
   *
   * 경로 **길이 1** 을 보는 이유(#30): 예전에는 첫 조각만 봐서 `nodes[0].z` 처럼 **잎 하나의 타입
   * 오류**까지 치명으로 취급했다. 그래서 노드 하나에 `z: "x"` 를 적어 두면 id 중복(E202)·미존재
   * 참조(E201)·조상↔자손(E211) 진단이 **통째로 사라졌다**(실측) — 사용자는 오타 하나를 고칠 때까지
   * 나머지 오류를 볼 수 없었다. 잎의 타입 오류는 그 잎에만 마커를 찍고 나머지는 계속 검사한다.
   *
   * 잎이 어떤 모양이어도 아래 의미검사가 던지지 않는 것은 `strOf`/`arrOf`/`objOf` 가 보장한다 —
   * 이 좁힘과 그 가드는 한 쌍이다. 되돌리려면 둘을 함께 되돌려야 한다.
   */
  const fatal = diagnostics.some(
    (d) => d.severity === "error" && (d.code === "E101" || d.code === "E104") &&
      d.path.length === 1 && (d.path[0] === "version" || d.path[0] === "nodes"),
  );
  if (!fatal && doc) semanticChecks(doc, raw, diagnostics, edgeAt);

  return { doc, diagnostics };
}

// ── Ajv 오류 → 카탈로그 코드 ──────────────────────
function mapAjvError(e: ErrorObject): Diagnostic {
  const path = pointerToArray(e.instancePath);
  switch (e.keyword) {
    case "required": {
      const miss = (e.params as { missingProperty: string }).missingProperty;
      return D("E101", "error", `Missing required field '${miss}'`, [...path, miss]);
    }
    case "enum": {
      const allowed = (e.params as { allowedValues: unknown[] }).allowedValues;
      return D("E103", "error", `Value not allowed; expected one of: ${allowed.join(", ")}`, path,
        { hint: `Allowed values: ${allowed.join(" | ")}` });
    }
    case "pattern":
      return D("E105", "error", "Invalid id; it must match ^[a-z][a-z0-9_-]{0,63}$ (lowercase kebab-case)", path,
        { hint: "Examples: sso, crm-server" });
    case "type":
      return D("E104", "error", `Wrong type; expected ${(e.params as { type: string }).type}`, path);
    case "minimum":
    case "maximum":
      return D("E104", "error", `Out of range: ${e.message}`, path);
    default:
      return D("E104", "error", e.message ?? "Invalid structure", path);
  }
}

function pointerToArray(ptr: string): Path {
  if (!ptr) return [];
  return ptr.split("/").slice(1).map((seg) => {
    const s = seg.replace(/~1/g, "/").replace(/~0/g, "~");
    return /^\d+$/.test(s) ? Number(s) : s;
  });
}

// ── 정규화 ────────────────────────────────────────
function normalizeDoc(
  raw: Record<string, unknown>, diags: Diagnostic[], edgeAt: number[],
): ArchDoc | undefined {
  if (typeof raw.version !== "number") return undefined;
  const doc: ArchDoc = {
    version: raw.version as 1,
    nodes: arrOf(raw.nodes).map((n) => normalizeNode(n)),
  };
  if (raw.meta) doc.meta = raw.meta as ArchDoc["meta"];
  if (raw.defaults) doc.defaults = raw.defaults as ArchDoc["defaults"];
  if (raw.kinds) doc.kinds = raw.kinds as ArchDoc["kinds"];
  if (raw.variants) doc.variants = raw.variants as ArchDoc["variants"];
  if (raw.icons) doc.icons = raw.icons as ArchDoc["icons"];
  if (raw.theme) doc.theme = raw.theme as ArchDoc["theme"];
  // 배열이 아닌 views 는 담지 않는다 — Ajv 가 이미 E104 를 냈고, 그대로 넘기면 아래 의미검증의
  // forEach 가 예외로 터져 진단 대신 크래시가 된다(edges 는 아래에서 같은 이유로 걸러진다).
  if (Array.isArray(raw.views)) doc.views = raw.views as ViewDef[];

  const edges: EdgeDef[] = [];
  arrOf(raw.edges).forEach((er, i) => {
    if (typeof er === "string") {
      const p = parseEdgeString(er);
      if ("error" in p) {
        diags.push(D("E106", "error", `EdgeString syntax error: ${p.error}`, ["edges", i],
          { hint: 'Format: "from -> to : kind #tag | label"' }));
      } else {
        edges.push(p.edge);
        edgeAt.push(i);
      }
    } else if (er && typeof er === "object" && !Array.isArray(er)) {
      edges.push(normalizeEdge(er as Record<string, unknown>));
      edgeAt.push(i);
    }
  });
  doc.edges = edges;
  return doc;
}

function normalizeNode(raw: unknown): NodeDef {
  // 객체가 아닌 항목은 **빈 노드로 자리를 지킨다**(걸러내지 않는다) — 인덱스가 밀리면 뒤따르는
  // 형제 노드들의 진단이 전부 엉뚱한 줄을 가리킨다. Ajv 가 이미 이 자리에 E104 를 냈다.
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {} as unknown as NodeDef;
  const n = raw as Record<string, unknown>;
  const node = { ...n } as unknown as NodeDef;
  if (typeof n.tags === "string") node.tags = [n.tags];
  if (Array.isArray(n.position)) node.position = { x: n.position[0] as number, y: n.position[1] as number };
  if (Array.isArray(n.size)) node.size = { w: n.size[0] as number, h: n.size[1] as number };
  if (Array.isArray(n.children)) node.children = n.children.map((c) => normalizeNode(c));
  return node;
}

function normalizeEdge(e: Record<string, unknown>): EdgeDef {
  const edge = { ...e } as unknown as EdgeDef;
  if (typeof e.tags === "string") edge.tags = [e.tags];
  if (Array.isArray(e.waypoints)) {
    edge.waypoints = (e.waypoints as unknown[]).map((w) =>
      Array.isArray(w) ? { x: w[0] as number, y: w[1] as number } : (w as { x: number; y: number }),
    );
  }
  return edge;
}

// ── 의미 검증 ─────────────────────────────────────
function semanticChecks(
  doc: ArchDoc, raw: Record<string, unknown>, diags: Diagnostic[], edgeAt: number[],
): void {
  // 노드 인덱싱 + 중복 (E202) + row/grid 자식 position (W303) + 리프 layout/header (W304)
  const idFirstPath = new Map<string, Path>();
  const allIds = new Set<string>();
  const ancestorsOf = new Map<string, Set<string>>();
  const isContainer = new Map<string, boolean>();
  /** 자리를 레이아웃이 정하는 노드 — W308(waypoints 무시) 판정에 쓴다(#65). */
  const layoutPlaced = new Set<string>();

  const walk = (nodes: readonly NodeDef[], path: Path, parentLayoutMode: string | undefined, ancestry: string[]) => {
    nodes.forEach((n, i) => {
      const np: Path = [...path, i];
      const id = strOf(n.id);
      if (id !== undefined) {
        if (allIds.has(id)) {
          const first = idFirstPath.get(id)!;
          diags.push(D("E202", "error", `Duplicate node id "${id}"`, [...np, "id"],
            { hint: `First defined at: ${first.join("/")}` }));
        } else {
          allIds.add(id);
          idFirstPath.set(id, np);
          ancestorsOf.set(id, new Set(ancestry));
        }
      }
      const hasChildren = Array.isArray(n.children) && n.children.length > 0;
      // id 가 문자열이 아니면(스키마 required·type 위반) 아무도 이 노드를 참조할 수 없다.
      // 이 가드는 **관측 가능한 동작을 바꾸지 않는다**(조회 키는 언제나 문자열이라 undefined 키는
      // 읽히지 않는다 — mutant 스윕으로 확인) — `Map<string, …>` 에 `id!` 를 밀어 넣지 않기 위한
      // 타입 정직성이다. 같은 이유로 아래 `ancestry` 도 문자열만 담는다.
      if (id !== undefined) isContainer.set(id, hasChildren);

      if (ignoresChildPosition(parentLayoutMode) && n.position) {
        diags.push(D("W303", "warning", `position is ignored on children of a ${parentLayoutMode} layout`, [...np, "position"]));
      }
      // `position` 이 없거나 부모가 auto 면 ELK 가 자리를 정한다 — 그 노드에 붙은 절대 waypoints 는
      // 재배치 때마다 어긋난다(§4.1 의 좌표계 근거가 그 트레이드오프를 명시한다).
      if (id !== undefined && isLayoutPlaced(n.position != null, parentLayoutMode)) layoutPlaced.add(id);
      if (!hasChildren && (n.layout || n.header)) {
        diags.push(D("W304", "warning", "layout/header has no effect on a leaf node", np));
      }
      /**
       * **선언만 되어 있고 아무도 읽지 않는 필드**(W309, 백로그 #18).
       *
       * `badges` 는 스키마·타입·`KNOWN_KEYS`·`node.set` 필드 유니온에 모두 있어서 **깨끗하게 검증을
       * 통과하는데 어디에서도 렌더되지 않는다** — `SceneNode` 에 필드가 없어 캔버스도 export 도
       * 그것을 볼 수 없다. 사람이든 에이전트든(05-ai-bridge) 적어 넣으면 조용히 사라진다.
       *
       * 렌더 경로를 만들지 않은 이유는 03-ux §1.5 가 이미 그 결정을 적어 뒀기 때문이다 — *"badges 는
       * 의도적으로 제외했다 … 렌더 경로가 생기면 그때 붙인다"*. 스펙 어디도 이것을 v1 범위로 넣지
       * 않았고(00-DESIGN §3 포함/제외 목록·R1~R40·09-verification 수용 기준에 한 줄도 없다),
       * 02-boxmodel 은 기하를 **예약하지 않으며**(헤더 높이는 `sublabel` 만 본다), 06-export 이 쓰는
       * `PlacedBadge` 는 리포 어디에도 정의가 없다. sublabel(#40)처럼 근거가 네 갈래로 있던 경우와
       * 다르다 — 여기서 유일한 근거는 필드 표 한 줄이고, 같은 문서가 그것을 스스로 철회했다.
       *
       * 그래서 만들지도 지우지도 않고 **조용함을 없앤다**. 스키마에서 지우는 것은 §9 버전 처리가
       * 필요한 파괴적 변경이고, 이 리포는 "적었지만 효과가 없다" 를 이미 W 로 알린다(W302·W303·W304).
       */
      if (Array.isArray(n.badges) && n.badges.length > 0) {
        diags.push(
          D("W309", "warning", "badges are not rendered yet; the value is kept but does not appear on the canvas or in exports", [
            ...np,
            "badges",
          ]),
        );
      }
      // 미지 키
      checkUnknownKeys(n as unknown as Record<string, unknown>, KNOWN_KEYS.node, np, diags, "node");

      if (hasChildren) {
        walk(n.children!, [...np, "children"], strOf(objOf(n.layout).mode) ?? "free",
          id === undefined ? ancestry : [...ancestry, id]);
      }
    });
  };
  // `doc.nodes` 는 바로 위 `normalizeDoc` 이 만든 배열이다(불변식이 이 파일 안에서 증명된다) —
  // 여기에 `arrOf` 를 씌우면 "배열이 아닐 수도 있다" 는 거짓 신호가 된다. 반대로 노드 **안쪽**
  // 필드는 사용자 입력을 그대로 펼친 것이라 좁히기를 통과시킨다.
  walk(doc.nodes, ["nodes"], undefined, []);

  // kinds/variants 정의 집합
  const kindSet = new Set<string>(["default", ...Object.keys(objOf(doc.kinds))]);
  // 내장 목록은 BUILTIN_VARIANTS 가 단일 출처다 — 여기에 리터럴로 복제하면 내장 variant 를
  // 추가할 때 검증만 모르고 resolve·인스펙터는 아는 상태가 되어 엉뚱한 E204 가 난다.
  const variantSet = new Set<string>([...Object.keys(BUILTIN_VARIANTS), ...Object.keys(objOf(doc.variants))]);
  const usedKinds = new Set<string>();
  const usedVariants = new Set<string>();

  // variant extends 순환 (E210)
  detectVariantCycles(objOf(doc.variants) as Record<string, VariantDef>, diags);

  // 노드 variant 참조 (E204)
  const walk2 = (nodes: readonly NodeDef[], path: Path) => {
    nodes.forEach((n, i) => {
      const np: Path = [...path, i];
      const variant = strOf(n.variant);
      if (variant !== undefined && variant !== "") {
        usedVariants.add(variant);
        if (!variantSet.has(variant)) {
          diags.push(D("E204", "error", `Undefined variant "${variant}"`, [...np, "variant"],
            { suggestions: suggest(variant, [...variantSet]), hint: `Defined variants: ${[...variantSet].join(", ")}` }));
        }
      }
      walk2(arrOf(n.children) as NodeDef[], [...np, "children"]);
    });
  };
  walk2(doc.nodes, ["nodes"]);

  // 엣지 검사 (E201/E203/E206 + 조상↔자손 E211[R12])
  arrOf(doc.edges).forEach((edge, i) => {
    const e = edge as EdgeDef;
    // 원문 인덱스로 경로를 만든다 — 정규화 인덱스는 앞에 파스 실패 항목이 있으면 밀린다(#30-3).
    const at = edgeAt[i] ?? i;
    const ep: Path = ["edges", at];
    const from = strOf(e.from);
    const to = strOf(e.to);
    for (const [end, val] of [["from", from], ["to", to]] as const) {
      // 문자열이 아니면(누락 포함) 스키마가 이미 E101/E104 를 냈다 — 겹쳐 내지 않는다.
      if (val !== undefined && !allIds.has(val)) {
        diags.push(D("E201", "error", `Unknown node id "${val}"`, [...ep, end],
          { suggestions: suggest(val, [...allIds]), hint: "edges.from/to must be a nodes[].id (containers included)" }));
      }
    }
    if (from !== undefined && from === to) diags.push(D("E206", "error", `Self-loop: from == to ("${from}")`, ep));
    const kind = strOf(e.kind ?? "default");
    if (kind !== undefined) {
      usedKinds.add(kind);
      if (!kindSet.has(kind)) {
        diags.push(D("E203", "error", `Undefined kind "${kind}"`, [...ep, "kind"],
          { suggestions: suggest(kind, [...kindSet]), hint: `Defined kinds: ${[...kindSet].join(", ")}` }));
      }
    }
    // 조상↔자손 (R12 = error)
    if (from !== undefined && to !== undefined && allIds.has(from) && allIds.has(to)) {
      if (ancestorsOf.get(to)?.has(from) || ancestorsOf.get(from)?.has(to)) {
        diags.push(D("E211", "error", `Edge between a container and its own descendant (${from} ↔ ${to}); routing is undefined when one contains the other [R12]`, ep));
      }
    }
    /**
     * **W308 — 자동배치 엔드포인트의 waypoints 는 무시된다**(§8.3 카탈로그 · #65).
     *
     * `waypoints` 는 절대좌표다(§4.1). 엔드포인트의 자리를 레이아웃이 정하면 재배치마다 그 좌표가
     * 어긋나므로 씬이 **실제로 무시한다**(`compileEdges`) — 이 경고는 그 무시를 말한다. 경고만 내고
     * 무시하지 않으면 문구가 거짓이 되고, 무시만 하고 경고를 안 내면 *"왜 내 경유점이 안 먹지"* 가
     * 된다(ADR 0002 가 적어 둔 그 증상).
     *
     * 승격(collapse·뷰 hide)으로 무효가 되는 경우는 **여기서 진단하지 않는다** — 그것은 문서가 아니라
     * 세션·뷰 상태의 결과라 열 때마다 뜨는 문서 경고로는 맞지 않다(씬은 그 경우도 무시한다).
     */
    if (Array.isArray(e.waypoints) && e.waypoints.length > 0) {
      const loose = [from, to].filter((v) => v !== undefined && layoutPlaced.has(v));
      if (loose.length > 0) {
        diags.push(D("W308", "warning",
          `waypoints ignored because auto layout places the endpoint (${loose.join(", ")}); they apply once that node has a position`,
          [...ep, "waypoints"]));
      }
    }
    // 원문이 객체였을 때만 미지 키를 본다 — EdgeString 은 파서가 만든 키만 갖는다.
    const rawEdge = arrOf(raw.edges)[at];
    if (rawEdge !== null && typeof rawEdge === "object") {
      checkUnknownKeys(e as unknown as Record<string, unknown>, KNOWN_KEYS.edge, ep, diags, "edge");
    }
  });

  // 뷰 검사 (E205/E208 + collapse 리프 W307)
  let defaultCount = 0;
  arrOf(doc.views).forEach((view, i) => {
    const vp: Path = ["views", i];
    // 객체가 아닌 뷰 항목은 건너뛴다 — 스키마가 E104 를 냈다. views 는 1:1 정규화라 인덱스는 안 밀린다.
    if (view === null || typeof view !== "object" || Array.isArray(view)) return;
    const v = view as ViewDef;
    if (v.id === "all") diags.push(D("E207", "error", 'View id "all" is reserved [R21]', [...vp, "id"]));
    /**
     * `highlight` → `focus` 디프리케이션(#83 · §8.4). 읽기는 `compile` 이 유지하므로 이 경고는
     * **동작이 아니라 표기**를 고치라는 안내다. `focus` 가 함께 있으면 그쪽이 정본이라고 알린다 —
     * 두 필드가 반대를 말할 때 무엇이 이겼는지 침묵하면 안 된다.
     */
    if (v.highlight !== undefined) {
      diags.push(D("W305", "warning",
        v.focus === undefined
          ? 'highlight is deprecated; use focus: "highlight"'
          : 'highlight is deprecated and focus is also set; focus takes precedence',
        [...vp, "highlight"]));
    }
    if (v.default) defaultCount++;
    // match refs
    const match = objOf(v.match);
    arrOf(match.nodes).forEach((selRaw, j) => {
      const sel = strOf(selRaw);
      if (sel === undefined) return;
      const isGlob = sel.includes("*");
      const matched = isGlob ? [...allIds].some((id) => globMatch(sel, id)) : allIds.has(sel);
      if (!matched) {
        // 글롭 0건은 **W310** 이다. 예전에는 W305 를 빌려 썼는데 카탈로그의 W305 는
        // "deprecated 필드 사용" 이고(§8.3) 그 뜻은 #83 이 실제로 쓰기 시작했다.
        diags.push(D(isGlob ? "W310" : "E205", isGlob ? "warning" : "error",
          isGlob ? `View match glob matches no nodes: "${sel}"` : `View match refers to an unknown node: "${sel}"`, [...vp, "match", "nodes", j],
          isGlob ? {} : { suggestions: suggest(sel, [...allIds]) }));
      }
    });
    arrOf(match.kinds).forEach((kRaw, j) => {
      const k = strOf(kRaw);
      if (k === undefined) return;
      if (!kindSet.has(k)) diags.push(D("E205", "error", `View match refers to an unknown kind: "${k}"`, [...vp, "match", "kinds", j],
        { suggestions: suggest(k, [...kindSet]) }));
    });
    arrOf(match.variants).forEach((vaRaw, j) => {
      const va = strOf(vaRaw);
      if (va === undefined) return;
      if (!variantSet.has(va)) diags.push(D("E205", "error", `View match refers to an unknown variant: "${va}"`, [...vp, "match", "variants", j]));
    });
    arrOf(v.collapse).forEach((idRaw, j) => {
      const id = strOf(idRaw);
      if (id === undefined) return;
      if (allIds.has(id) && isContainer.get(id) === false) {
        diags.push(D("W307", "warning", `view.collapse target "${id}" is a leaf, not a container`, [...vp, "collapse", j]));
      } else if (!allIds.has(id)) {
        diags.push(D("E205", "error", `view.collapse refers to an unknown node: "${id}"`, [...vp, "collapse", j]));
      }
    });
    checkUnknownKeys(v as unknown as Record<string, unknown>, KNOWN_KEYS.view, vp, diags, "view");
  });
  if (defaultCount > 1) diags.push(D("E208", "error", `${defaultCount} views have default: true (at most 1 allowed)`, ["views"]));

  // 미사용 kind/variant (W302)
  for (const k of Object.keys(objOf(doc.kinds))) {
    if (!usedKinds.has(k)) diags.push(D("W302", "warning", `Unused kind "${k}"`, ["kinds", k]));
  }
  for (const va of Object.keys(objOf(doc.variants))) {
    if (!usedVariants.has(va)) diags.push(D("W302", "warning", `Unused variant "${va}"`, ["variants", va]));
  }

  // 렌더되지 않는 선언 필드 (W309) — `badges` 와 같은 부류가 하나 더 있다: `icons.inline` 은 타입과
  // 스키마에만 있고 소비자가 0명이라, 문서에 인라인 SVG 를 넣어도 아이콘 해석이 참조하지 않는다.
  if (Object.keys(objOf(objOf(doc.icons).inline)).length > 0) {
    diags.push(
      D("W309", "warning", "icons.inline is not used yet; inline SVGs are not considered when resolving icons", [
        "icons",
        "inline",
      ]),
    );
  }

  // 최상위 미지 키
  checkUnknownKeys(raw, KNOWN_KEYS.root, [], diags, "root");
}

function detectVariantCycles(variants: Record<string, VariantDef>, diags: Diagnostic[]): void {
  for (const start of Object.keys(variants)) {
    const seen = new Set<string>();
    let cur: string | undefined = start;
    const chain: string[] = [];
    while (cur && variants[cur]) {
      if (seen.has(cur)) {
        diags.push(D("E210", "error", `Circular variant extends: ${[...chain, cur].join(" → ")}`, ["variants", start]));
        break;
      }
      seen.add(cur);
      chain.push(cur);
      cur = strOf(objOf(variants[cur]).extends);
    }
  }
}

function checkUnknownKeys(
  obj: Record<string, unknown>, known: readonly string[], path: Path,
  diags: Diagnostic[], _kind: string,
): void {
  for (const key of Object.keys(obj)) {
    if (key === "meta" || key.startsWith("x-") || key.startsWith("_")) continue;
    if ((known as readonly string[]).includes(key)) continue;
    const near = suggest(key, known as string[], 2);
    if (near.length > 0) {
      diags.push(D("E102", "error", `Unknown key "${key}"; did you mean "${near[0]}"?`, [...path, key],
        { suggestions: near }));
    } else {
      diags.push(D("W102", "warning", `Unknown key "${key}"`, [...path, key],
        { hint: `Valid keys: ${known.join(", ")}` }));
    }
  }
}

/** 단순 글롭(`*` 만) 매칭. */
export function globMatch(pattern: string, value: string): boolean {
  const re = new RegExp("^" + pattern.split("*").map(escapeRe).join(".*") + "$");
  return re.test(value);
}
function escapeRe(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}
