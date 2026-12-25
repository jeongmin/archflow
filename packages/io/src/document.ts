/**
 * YAML Document 왕복 + DocPatchOp 소스 적용 (WP2, schema §10).
 *
 * 원칙(§10 / P6): JS 객체로 역직렬화→재직렬화하지 않는다. 편집은 **소스 텍스트의
 * 타깃 경로만** 최소 침습(minimal-invasive)으로 수정해 주석·키순서·따옴표·flow/block
 * 스타일을 보존한다. 구현은 eemeli/yaml 의 Document(AST) 가 노드마다 제공하는 소스
 * offset(`.range`)을 이용한 **범위 기반 문자열 splice** 로 이뤄진다 — 손대지 않은
 * 영역은 바이트 단위로 그대로 남는다. 순수 roundtrip 은 CST(구문 트리)로 처리해
 * 바이트 동일성을 보장한다.
 */
import * as YAML from "yaml";
import { detectEol } from "./eol.js";
import { danglingAliases, extractAnchorGraph, nodeStartWithProps, type AnchorGraph } from "./anchors.js";
import { planAnchorWrite, type WriteTarget } from "./anchorwrite.js";
import {
  parseEdgeString,
  serializeEdgeString,
  edgeStringFieldSpan,
  reverseEdgeString,
  reverseEdgeDef,
  canonicalJson,
  deriveEdgeId,
  validate,
  KNOWN_KEYS,
  isValidInsertIndex,
  type DocPatchOp,
  type Diagnostic,
  type NodeDef,
  type EdgeDef,
  type ViewDef,
} from "@archflow/core";

type YamlDocument = YAML.Document;
type YNode = YAML.Node | YAML.Pair;

// ══════════════════════════════════════════════════════════════════
// 공개 API
// ══════════════════════════════════════════════════════════════════

/** 파싱 결과: `data` 는 core.validate 에 넘길 순수 값, `doc` 는 편집용 Document(AST). */
export function parseDocument(source: string): { data: unknown; doc: YamlDocument } {
  const doc = YAML.parseDocument(source, { keepSourceTokens: true });
  return { data: doc.toJS(), doc };
}

/** Document → 문자열 (Document 재직렬화. 바이트 보존은 roundtrip 을 쓸 것). */
export function serialize(doc: YamlDocument): string {
  return doc.toString();
}

/**
 * parse 후 그대로 stringify — **바이트 동일**(주석·키순서·따옴표·정렬 공백 보존).
 * CST 왕복이라 Document.toString 의 flow 재정렬 손실이 없다.
 */
export function roundtrip(source: string): string {
  const tokens = Array.from(new YAML.Parser().parse(source));
  let out = "";
  for (const t of tokens) out += YAML.CST.stringify(t as Parameters<typeof YAML.CST.stringify>[0]);
  return out;
}

/**
 * DocPatchOp 목록을 소스에 최소 침습 적용. op 사이에는 재파싱(offset 무효화 방지).
 *
 * 각 op 결과를 다시 읽어 **입력에 없던 YAML 오류가 생기면 던진다**. 범위 기반 splice 는
 * 표기(블록/flow·들여쓰기·앵커·주석)에 따라 유효하지 않은 편집을 낼 수 있고, 그런 손상은
 * 재파싱이 관대해서 진단 없이 통과하기 쉽다 — 조용히 깨진 소스를 반환하는 대신 실패한다.
 * 입력이 이미 갖고 있던 오류는 기준선으로 빼서, 깨진 문서를 편집하는 것 자체는 막지 않는다.
 */
export function applyOpsToSource(source: string, ops: DocPatchOp[]): string {
  return applyOpsToSourceReported(source, ops).source;
}

/** 편집이 소스에 무엇을 했는지 — UI 가 사후에 알릴 거리. */
export interface SourcePatchReport {
  /**
   * **전개로 리터럴이 박힌 별칭 자리 수.** 0 이 아니면 이 편집이 YAML 앵커 공유를 끊었다는 뜻이고,
   * 그것은 사용자가 화면에서 볼 수 없는 결과라 알려야 한다(ADR 0006 Phase 2).
   *
   * 별칭 pair 를 **삭제**한 것은 세지 않는다 — 그건 사용자가 시킨 일이라 놀랍지 않다. 그래서
   * 그래프의 별칭 수 감소를 스토어가 세는 대신 io 가 "전개했다" 만 보고한다.
   */
  expandedAliases: number;
}

export function applyOpsToSourceReported(
  source: string,
  ops: DocPatchOp[],
): { source: string; report: SourcePatchReport } {
  const baseline = yamlErrorCodes(source);
  const report: SourcePatchReport = { expandedAliases: 0 };
  let src = source;
  for (const op of ops) {
    const next = applyOneToSource(src, op, ops, report);
    const introduced = newErrorCodes(yamlErrorCodes(next), baseline);
    if (introduced.length > 0) {
      throw new SourcePatchError(`The patch would corrupt the source (${op.op}): ${introduced.join(", ")}`);
    }
    src = next;
  }
  return { source: src, report };
}

/** 값을 만들 수 없는 상태까지 포함한 소스의 YAML 오류 코드. */
function yamlErrorCodes(src: string): string[] {
  const doc = YAML.parseDocument(src, { keepSourceTokens: true });
  const codes = doc.errors.map((e) => e.code as string);
  try {
    doc.toJS();
  } catch {
    // 미해소 별칭 등 — errors 에는 안 잡히지만 문서를 읽을 수 없다.
    codes.push("UNREADABLE");
  }
  return codes;
}

/** after 에서 baseline 을 다중집합으로 뺀 나머지(같은 코드가 늘어난 것도 신규로 센다). */
function newErrorCodes(after: string[], baseline: string[]): string[] {
  const remaining = [...baseline];
  const introduced: string[] = [];
  for (const code of after) {
    const at = remaining.indexOf(code);
    if (at >= 0) remaining.splice(at, 1);
    else introduced.push(code);
  }
  return introduced;
}

/** 소스 텍스트의 반열린 구간 `[start, end)`. */
export interface SourceSpan {
  start: number;
  end: number;
}

/**
 * id → 그 정의가 차지하는 소스 범위. 선택 동기화(03-ux §2.2)가 쓰는 source map.
 *
 * 노드는 컨테이너·리프 모두(자손 재귀), 엣지는 `edges` 항목이다. 엣지 키는 `deriveEdgeId` 와 같은
 * 규칙으로 만들어(R26 `{from}->{to}~{n}`) scene/model 의 EdgeId 와 그대로 맞물린다.
 *
 * 범위는 `Node.range` 의 `[start, value-end, node-end]` 중 **`value-end`** 를 쓴다 — 세 번째 값은
 * 뒤따르는 주석·빈 줄까지 포함해서, 그걸 쓰면 하이라이트가 다음 항목까지 번진다.
 */
export interface SourceMap {
  nodes: Map<string, SourceSpan>;
  edges: Map<string, SourceSpan>;
  /**
   * 항목이 **별칭**(`nodes: [*tpl]`)이라 소스에서 직접 고칠 수 없는 노드 — 별칭 안의 자손 포함.
   *
   * 이 노드들도 `nodes` 에 있다(span 은 별칭 자리, 백로그 #57). 선택 동기화는 별칭 자리를 가리키면
   * 되지만, 값을 쓰는 쪽은 그 자리에 쓸 수 없다 — 쓰면 정의(`x-tpl:`)를 바꾸게 된다. 그래서 스토어의
   * `writableNodes` 는 `nodes` 에서 이 집합을 뺀다.
   */
  aliasedNodes: Set<string>;
}

export function buildSourceMap(source: string): SourceMap {
  const nodes = new Map<string, SourceSpan>();
  const edges = new Map<string, SourceSpan>();
  const aliasedNodes = new Set<string>();
  let doc: YamlDocument;
  try {
    doc = YAML.parseDocument(source, { keepSourceTokens: true });
  } catch {
    return { nodes, edges, aliasedNodes }; // 소스가 깨진 동안은 빈 맵 — 하이라이트만 사라진다
  }

  /**
   * `viaAlias` 는 이 시퀀스가 **별칭을 거쳐** 닿은 것일 때 그 별칭 자리다.
   *
   * 별칭 항목(`- *tpl`)은 정의를 resolve 해 id·children 을 읽되, span 은 **별칭 자리**를 준다
   * (백로그 #57). 정의 자리를 주면 `x-tpl:` 줄이 하이라이트되는데, 사용자가 캔버스에서 고른 것은
   * `nodes` 안의 그 자리다. 별칭 안의 자손도 같은 별칭 자리를 받는다 — 소스에 그들만의 자리가 없다.
   * 부모와 자손이 같은 span 을 가지면 `findSpanOwner` 가 먼저 스캔된 부모를 고른다(완전 동률 규칙).
   */
  const walk = (seq: unknown, viaAlias: SourceSpan | null): void => {
    if (!YAML.isSeq(seq)) return;
    for (const raw of seq.items) {
      let item: unknown = raw;
      let shared = viaAlias;
      if (YAML.isAlias(raw)) {
        const r = (raw as YAML.Node).range;
        if (!r) continue;
        item = raw.resolve(doc);
        shared ??= { start: r[0], end: r[1] };
      }
      if (!YAML.isMap(item)) continue;
      const id = getStr(item, "id");
      const r = (item as YAML.Node).range;
      const span = shared ?? (r ? { start: r[0], end: r[1] } : null);
      if (id && span) {
        nodes.set(id, span);
        if (shared) aliasedNodes.add(id);
      }
      const children = item.items.find((p) => keyName(p) === "children");
      if (children) walk(children.value, shared);
    }
  };
  walk(doc.get("nodes", true), null);

  for (const info of edgeInfos(doc)) {
    const r = (info.item as YAML.Node).range;
    if (r) edges.set(info.id, { start: r[0], end: r[1] });
  }
  return { nodes, edges, aliasedNodes };
}

/** `buildSourceMap` 의 역방향 조회 결과. */
export interface SpanOwner {
  kind: "node" | "edge";
  id: string;
}

/**
 * 소스 위치 → 그 위치를 감싸는 **가장 안쪽** 정의(03-ux §2.2 소스 → 캔버스 방향).
 *
 * 컨테이너 span 은 자손을 통째로 감싸므로 자식 안의 위치는 양쪽에 포함된다 — 더 좁은 쪽을 고르는
 * 것이 "가장 안쪽" 의 구현이다. 노드와 엣지 span 은 겹치지 않아(엣지는 `edges:` 아래에만 있다)
 * 둘 사이의 동폭 경합은 생기지 않는다.
 *
 * **줄 특이성이 먼저, 그 안에서 문자 히트.** span 은 YAML **값 범위**라서 `- ` 불릿·들여쓰기·꼬리
 * 주석이 밖에 있는데, 하이라이트는 **줄 단위**다(§2.2 가 "블록 전체 배경" 을 요구한다). 문자
 * 단위로만 보면 하이라이트된 줄 안에서 Home 을 누르는 순간 선택이 풀렸다 — 리뷰 실측으로 픽스처
 * 정의 32개 전부, 엣지는 Home·End 양쪽에서. 그래서 후보를 이렇게 고른다:
 *
 * 1. **자격**: span 의 **줄 범위**가 위치를 담는 정의(문자 범위보다 넓다 — 불릿·들여쓰기·줄 끝·
 *    꼬리 주석을 그 줄의 정의로 귀속시킨다).
 * 2. **줄 범위가 가장 좁은 것**으로 좁힌다. 이게 "가장 안쪽" 의 본체다 — 부모 컨테이너는 자손
 *    줄까지 덮으므로 항상 더 넓다. (문자 히트를 먼저 보면 안 된다: 자식의 불릿 위치는 부모의
 *    문자 범위 **안**이라 부모가 이겨 버린다 — 실측으로 `- id: svcs` 의 Home 이 `app-server` 를 줬다.)
 * 3. 그 안에서 **문자 히트**를 우선하고, 그다음 문자 범위가 좁은 것. 한 줄에 여러 형제가 있는
 *    flow 시퀀스(`children: [{id: aa}, {id: bb}]`)를 이 단계가 가른다.
 *
 * `end` 는 **배타**다 — 블록 노드의 end 는 줄바꿈 뒤를 가리키므로, 다음 형제의 첫 글자에 캐럿을
 * 두면 앞 항목이 잡히지 않는다(같은 성질이 하이라이트에서는 형제 번짐으로 나타났다).
 * 어느 정의의 줄에도 속하지 않는 위치(`meta:`, `version:`, 빈 줄)는 `null` — 호출자가 선택
 * 해제로 해석한다.
 */
export function findSpanOwner(map: SourceMap, pos: number, source: string): SpanOwner | null {
  let best: SpanOwner | null = null;
  let bestKey: [number, number, number] = [Infinity, Infinity, Infinity];

  const consider = (kind: "node" | "edge", id: string, span: SourceSpan): void => {
    const line = lineRangeOf(source, span);
    if (pos < line.start || pos >= line.end) return;
    const key: [number, number, number] = [
      line.end - line.start,
      pos >= span.start && pos < span.end ? 0 : 1,
      span.end - span.start,
    ];
    for (let i = 0; i < key.length; i++) {
      if (key[i]! < bestKey[i]!) break;
      if (key[i]! > bestKey[i]!) return;
      if (i === key.length - 1) return; // 완전 동률 — 먼저 스캔된 것(문서 순)을 유지
    }
    best = { kind, id };
    bestKey = key;
  };

  for (const [id, span] of map.nodes) consider("node", id, span);
  for (const [id, span] of map.edges) consider("edge", id, span);
  return best;
}

/** span 을 줄 경계까지 넓힌다 — 끝은 줄바꿈을 포함해 줄 끝(End) 캐럿도 담는다. */
function lineRangeOf(source: string, span: SourceSpan): SourceSpan {
  const start = source.lastIndexOf("\n", Math.max(0, span.start - 1)) + 1;
  // end 는 배타이고 블록 노드에서는 줄바꿈 **뒤**를 가리킨다 — 한 글자 물려야 마지막 줄이 잡힌다.
  const nl = source.indexOf("\n", Math.max(start, span.end - 1));
  return { start, end: nl === -1 ? source.length : nl + 1 };
}

/**
 * 소스 후보 검사 — 편집 파이프라인(03-ux §2.1)이 "이 텍스트를 모델로 받아도 되는가" 를 묻는 곳.
 *
 * 세 층을 순서대로 본다:
 * 1. 파스 자체가 던지는 경우(순환 별칭 등) → E000 한 건.
 * 2. YAML 문법 오류(`doc.errors`) → E000 + 파서가 준 `pos` 를 span 으로. **문법이 깨졌으면 스키마
 *    검증은 돌리지 않는다** — 반쯤 파싱된 데이터에 스키마를 대면 오류가 수십 개로 증폭돼
 *    (version 없음, nodes 없음, …) 진짜 원인이 묻힌다.
 * 3. 스키마·의미 검증(`core.validate`) + R4 태그 소실 검출 → 각 진단의 `path` 를 AST(`getIn(path).range`)로 소스
 *    범위로 해석한다 — `Diagnostic.path` 주석이 예정해 둔 바로 그 변환이다.
 *
 * `ok` 는 "커밋해도 되는가" 다: doc 이 만들어졌고 severity `error` 가 0건. 경고는 통과시킨다
 * (캔버스 파이프라인도 경고는 막지 않는다).
 */
export interface SourceIssue {
  diagnostic: Diagnostic;
  /** 소스 범위 — 해석 불가(파스 전멸·경로 미해석)면 null. */
  span: SourceSpan | null;
}

export interface SourceCheck {
  ok: boolean;
  issues: SourceIssue[];
}

/** 기준선에 이미 있던 오류를 경고로 강등할 때 붙이는 꼬리말. */
const PREEXISTING_NOTE = " (already present; does not block the change)";

export function checkSource(source: string, baselineSource?: string): SourceCheck {
  let ydoc: YamlDocument;
  let data: unknown;
  try {
    ydoc = YAML.parseDocument(source);
    data = ydoc.toJS();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      issues: [{ diagnostic: { code: "E000", severity: "error", message, path: [] }, span: null }],
    };
  }

  if (ydoc.errors.length > 0) {
    // 기준선(현재 커밋된 소스)이 **이미 갖고 있던** 문법 오류는 경고로 강등한다 — 손상 가드
    // (`applyOpsToSource`)와 같은 철학이다. 안 그러면 중복 키 같은 오류를 품은 채 멀쩡히 열리는
    // 파일이(로드 경로는 `ydoc.errors` 를 안 본다) 소스 패널에서는 주석 한 글자도 못 고치는
    // 문서가 된다(리뷰 실측). **새로** 생긴 오류만 커밋을 막는다.
    const baseline = baselineSource === undefined ? [] : yamlErrorCodes(baselineSource);
    const budget = new Map<string, number>();
    for (const code of baseline) budget.set(code, (budget.get(code) ?? 0) + 1);

    let hasNew = false;
    const issues: SourceIssue[] = ydoc.errors.map((e) => {
      const left = budget.get(e.code as string) ?? 0;
      const preexisting = left > 0;
      if (preexisting) budget.set(e.code as string, left - 1);
      else hasNew = true;
      return {
        diagnostic: {
          code: "E000",
          severity: preexisting ? ("warning" as const) : ("error" as const),
          // 파서 메시지는 여러 줄(코드 프레임 포함)이라 첫 줄만 — 위치는 span 이 말해준다.
          message: (e.message.split("\n")[0] ?? e.message) + (preexisting ? PREEXISTING_NOTE : ""),
          path: [],
        },
        span: spanForErrorPos(e.pos),
      };
    });
    if (hasNew) return { ok: false, issues };
    // 전부 기존 오류 — 스키마 검증으로 계속 가되 경고는 갖고 간다.
    const rest = checkData(ydoc, data, source, baselineSource);
    return { ok: rest.ok, issues: [...issues, ...rest.issues] };
  }

  return checkData(ydoc, data, source, baselineSource);
}

/**
 * 기준선 소스가 **이미 갖고 있던** error 를 코드별로 센다(#55).
 *
 * 문법 오류에만 있던 기준선 강등을 **의미 오류로 확장**하기 위한 예산이다. 없으면 E201 하나를
 * 품은 채 열리는 파일이 소스 패널에서 **주석 한 글자도 못 고치는 문서**가 된다 — 문법 쪽에서
 * 이미 한 번 고친 그 실패 양식 그대로다(위 주석 참조). 코드별 **개수**로 세는 것도 문법 쪽과
 * 같은 방식이다: path 로 대조하면 항목이 하나 밀리기만 해도 "새 오류" 로 오판한다.
 */
function semanticErrorBudget(baselineSource: string | undefined): Map<string, number> {
  const budget = new Map<string, number>();
  if (baselineSource === undefined) return budget;
  try {
    const { diagnostics } = validate(YAML.parseDocument(baselineSource).toJS());
    for (const d of diagnostics) {
      if (d.severity !== "error") continue;
      budget.set(d.code, (budget.get(d.code) ?? 0) + 1);
    }
  } catch {
    // 기준선이 파싱조차 안 되면 예산 0 — 후보를 더 엄격히 본다(안전한 쪽).
  }
  return budget;
}

/** 문법 통과 후의 검사 절반 — 스키마·의미 검증 + R4 태그 소실 검출. */
function checkData(ydoc: YamlDocument, data: unknown, source: string, baselineSource?: string): SourceCheck {
  let doc: unknown;
  let diagnostics: Diagnostic[];
  try {
    ({ doc, diagnostics } = validate(data));
  } catch (err) {
    // validate 는 타이핑 중간 상태에 방어적이지 않다 — 실측: `to` 없는 객체 엣지, 스칼라
    // match.nodes 등에서 TypeError. 여기서 안 잡으면 편집 파이프라인이 아무 표시 없이 죽는다
    // (unhandled rejection). 위치를 못 주는 대신 커밋만 막는다.
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      issues: [
        {
          diagnostic: {
            code: "E000",
            severity: "error",
            message: `Could not validate the document: ${message}`,
            path: [],
          },
          span: null,
        },
      ],
    };
  }
  // R4: 비인용 EdgeString 의 ` #tag` 는 YAML 주석으로 **조용히 소실**된다 — validate 는 파싱된
  // 데이터만 보므로 여기서만 잡을 수 있다. **원문**으로 검사한다(Document.toString 은 재직렬화라
  // 따옴표가 달라질 수 있다). 로드 경로(studio load)와 같은 검출기다.
  const r4 = detectUnquotedEdgeTag(source);
  const all = [...diagnostics, ...r4];

  // 기준선에 이미 있던 error 는 경고로 강등한다 — **새로** 생긴 것만 커밋을 막는다(#55).
  const budget = semanticErrorBudget(baselineSource);
  let hasNew = false;
  const issues = all.map((diagnostic) => {
    let shown = diagnostic;
    if (diagnostic.severity === "error") {
      const left = budget.get(diagnostic.code) ?? 0;
      if (left > 0) {
        budget.set(diagnostic.code, left - 1);
        // 강등해도 **보이기는 해야 한다** — 사라지면 사용자가 고칠 대상을 잃는다.
        shown = { ...diagnostic, severity: "warning", message: diagnostic.message + PREEXISTING_NOTE };
      } else {
        hasNew = true;
      }
    }
    return { diagnostic: shown, span: spanForPath(ydoc, diagnostic.path) };
  });
  return { ok: doc !== undefined && !hasNew, issues };
}

/** 파서 오류의 `pos`(`[start, end]` — 타입상 필수지만 방어적으로 검사) → span. 빈 구간은 1자로 벌린다. */
function spanForErrorPos(pos: unknown): SourceSpan | null {
  if (!Array.isArray(pos) || typeof pos[0] !== "number") return null;
  const start = pos[0];
  const end = typeof pos[1] === "number" ? pos[1] : start;
  return { start, end: Math.max(end, start + 1) };
}

/** 진단 `path` → 소스 범위. 경로가 CST 에 없으면(정규화로 생긴 경로 등) null. */
function spanForPath(ydoc: YamlDocument, path: readonly (string | number)[]): SourceSpan | null {
  if (path.length === 0) return null;
  // 정확한 경로 → 부모 → … 순으로 물러난다: validate 의 경로는 정규화된 구조 기준이라
  // 원문 AST 에 그 잎이 없을 수 있다(예: 문자열 단축 표기가 배열로 정규화된 경우).
  for (let n = path.length; n > 0; n--) {
    const node = ydoc.getIn(path.slice(0, n), true);
    if (YAML.isNode(node) && node.range) return { start: node.range[0], end: node.range[1] };
  }
  return null;
}

/**
 * R4: 비인용 EdgeString 에서 ` #tag` 가 YAML 주석으로 소실되는 경우 감지.
 * 예: `- a -> b : k #tag` (따옴표 없음) → 에러. `- "a -> b : k #tag"` → 안전.
 */
export function detectUnquotedEdgeTag(source: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const doc = YAML.parseDocument(source, { keepSourceTokens: true });
  const edges = doc.get("edges", true);
  if (!YAML.isSeq(edges)) return out;
  edges.items.forEach((item, i) => {
    const range = (item as YAML.Node).range;
    if (!range) return;
    const raw = source.slice(range[0], range[2]).replace(/\r?\n$/, "");
    const trimmed = raw.trimStart();
    // 인용된 EdgeString 은 안전 — #tag 가 값 안에 그대로 남는다.
    if (trimmed.startsWith('"') || trimmed.startsWith("'")) return;
    // 비인용 + ` #<tagchar>` → 그 `#…` 는 YAML 주석으로 소실된 tag.
    if (/\s#[A-Za-z0-9_-]/.test(raw)) {
      out.push({
        code: "E106",
        severity: "error",
        message: 'The " #tag" in an unquoted EdgeString is lost as a YAML comment; wrap the edge in quotes',
        path: ["edges", i],
        hint: 'Example: `- "a -> b : kind #tag"` (quote the whole item)',
      });
    }
  });
  return out;
}

// ══════════════════════════════════════════════════════════════════
// 소스 splice 인프라
// ══════════════════════════════════════════════════════════════════

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** 겹치지 않는 편집들을 뒤(offset 큰 순)에서 적용 — 앞쪽 offset 이 안 밀린다. */
function applyEdits(src: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

function lineStartOf(src: string, offset: number): number {
  let i = offset;
  while (i > 0 && src[i - 1] !== "\n") i--;
  return i;
}

/** 행 시작에서 이어지는 공백 개수(= 들여쓰기 칸). */
function leadingSpaces(src: string, lineStart: number): number {
  let i = lineStart;
  while (i < src.length && src[i] === " ") i++;
  return i - lineStart;
}

function columnOf(src: string, offset: number): number {
  return offset - lineStartOf(src, offset);
}

function pad(n: number): string {
  return " ".repeat(Math.max(0, n));
}

/** offset 직전의 줄 종결자(`\r\n`/`\n`). 없으면 빈 문자열. */
function trailingEol(src: string, end: number): string {
  if (src[end - 1] !== "\n") return "";
  return src[end - 2] === "\r" ? "\r\n" : "\n";
}

/**
 * 노드를 flow 한 줄로 치환하는 편집 (시퀀스 항목 등 키가 없는 자리).
 *
 * 블록 스타일 노드는 끝 줄종결자를 range 안에 포함하므로, 종결자 없는 flow 텍스트로 그대로
 * 갈아끼우면 다음 형제 항목이 값 줄에 붙어 문서가 깨진다. 원래 종결자를 되돌려 붙인다(CRLF 보존).
 * flow 컬렉션·plain·인용 스칼라는 range 에 종결자가 없어 영향이 없다.
 */
function replaceValueEdit(src: string, node: YNode, text: string): Edit {
  const r = requireRange(node);
  return { start: r[0], end: r[1], text: text + trailingEol(src, r[1]) };
}

/**
 * 매핑 pair 의 값을 치환하는 편집.
 *
 * 값이 키와 같은 줄에 폭을 갖고 있으면 제자리 치환한다(주변 바이트 보존).
 * 그렇지 않은 두 경우는 **콜론 직후부터** 값 끝까지를 한 번에 갈아끼워 값이 항상 키 줄에 놓이게 한다
 * (블록 값을 블록으로 다시 쓰는 아래 `blockBody` 분기에 걸리지 않았을 때 — 즉 flow 로 떨어질 때다):
 *  - 블록 컬렉션 값은 키 다음 줄에서 시작한다. YAML 은 블록 시퀀스가 키와 **같은 열**에 오는 것을
 *    허용하는데(`tags:` 아래 같은 열의 `- a`), 그 자리에 flow 텍스트를 두면 매핑 값으로 성립하지
 *    못한다. 값을 키 줄로 끌어올리면 들여쓰기 스타일과 무관하게 유효해진다.
 *  - 값이 없는 키(`layout:`)의 값 노드는 폭 0 이라 제자리 치환이 콜론에 그대로 붙는다(`layout:{...}`).
 *
 * **폭 0 값에서는 콜론 직후에 삽입만 한다**(백로그 #11). 값이 없는 키에 줄끝 주석이 있으면
 * (`label: # todo`) 파서가 주는 null 값의 range 시작이 `#` 위치라, `end` 를 그 range 끝까지 밀면
 * 콜론과 `#` 사이 공백을 먹어 **주석이 값에 흡수된다** — `node.set label "L"` 이 `label: L# todo`
 * 를 만들고 그 값은 `"L# todo"` 로 읽힌다(YAML 오류 0건 · 손상 가드 통과 · `core.applyOps` 와
 * 의미 분기). 삽입만 하면 주석은 **원문 자리·원문 공백 그대로** 남는다.
 *
 * **`blockBody` 를 주면 블록 값은 블록으로 다시 쓴다**(#51). 그 분기는 `[valR[0], valR[1])` 만
 * 갈아끼우므로 **키 줄을 아예 안 건드린다** — 콜론과 값 사이에 있던 것(줄끝 주석 `# 손으로 맞춘 값`
 * · 앵커 `&p` · 태그 `!!map`)이 그대로 남는다. 그것들이 지금까지 조용히 사라지던 것이 #51 의
 * 실체였다(실측: 셋 다 소멸, 재파싱 오류 0건이라 손상 가드가 침묵). flow 값은 같은 줄 제자리
 * 치환이라 원래 살아남았다 — 손실은 블록 값에서만 나는 비대칭이었다.
 *
 * 종료는 **`valR[1]`** 이다(`valR[2]` 아님). 값과 **같은 열**의 뒤따르는 주석은 `r1..r2` 에 있어
 * 오늘도 살아남고(실측 `[48,64,84]`), 값보다 **깊은** 주석은 `r0..r1` 안이라 오늘도 지워진다 —
 * 어느 쪽도 이 분기가 바꾸지 않는다.
 */
function replacePairValueEdit(
  src: string,
  pair: YAML.Pair,
  text: string,
  /** 블록으로 다시 쓸 본문 줄들. `null` 이면 기존 flow 경로로 떨어진다. */
  blockBody?: (col: number, step: number) => string[] | null,
): Edit {
  const keyR = requireRange(pair.key as YNode);
  const valR = pair.value ? requireRange(pair.value as YNode) : null;
  const sameLine = valR !== null && lineStartOf(src, keyR[0]) === lineStartOf(src, valR[0]);

  // ── 블록 보존(#51). `sameLine` 이 블록 스칼라(`label: |-`)와 별칭 자리를 함께 걸러 준다 —
  // 둘 다 range 가 키 줄에서 시작한다(실측). 폭 0 값(`position:`)은 #11 의 콜론 직후 삽입 규약에
  // 남겨야 하므로 제외한다.
  //
  // **이 셋은 서로 중복이다** — mutant 스윕에서 하나씩 지우면 전부 살아남는다(각각을 나머지가
  // 덮는다). 보호가 실제로 뚫리는 조합은 `!sameLine` + `!isAlias` + 판정 출처를 `old` 로 바꾸기를
  // **함께** 했을 때고, 그때는 별칭 자리에 블록 본문이 박혀 테스트가 잡는다. 실패가 조용한
  // 경로(잘못 들여쓴 블록은 재파싱 오류 0건이다)라 중복을 남겨 둔다.
  if (blockBody !== undefined && valR !== null && !sameLine && valR[1] > valR[0] && !YAML.isAlias(pair.value)) {
    const col = columnOf(src, valR[0]);
    const keyCol = columnOf(src, keyR[0]);
    // 들여쓰기 폭은 **이 문서가 쓰던 값**을 그대로 쓴다(2칸 가정 없음). 블록 시퀀스가 키와 같은
    // 열에 오는 표기에서는 폭이 0 이라 측정이 안 되므로 그때만 2 로 둔다.
    const lines = blockBody(col, col > keyCol ? col - keyCol : 2);
    if (lines !== null) {
      const eol = trailingEol(src, valR[1]);
      // 파일 끝에 개행이 없으면(`eol === ""`) 줄 사이 종결자를 문서 전체에서 찾는다 — 없던 개행을
      // 파일 끝에 새로 만들지 않으면서 CRLF 문서에 LF 를 섞지 않는다(R32).
      const sep = eol === "" ? detectEol(src) : eol;
      // 0번 줄은 bare — 소스가 `valR[0]` 앞에 이미 들여쓰기를 갖고 있다(`serializeSeqItem` 과 같다).
      const body = lines.map((l, i) => (i === 0 ? l.slice(col) : l)).join(sep);
      return { start: valR[0], end: valR[1], text: body + eol };
    }
  }

  if (sameLine && valR[1] > valR[0]) {
    return { start: valR[0], end: valR[1], text: text + trailingEol(src, valR[1]) };
  }
  const colon = colonAfterKey(src, keyR);
  const zeroWidth = valR === null || valR[1] <= valR[0];
  const end = zeroWidth ? colon + 1 : Math.max(colon + 1, valR[1]);
  return { start: colon + 1, end, text: ` ${text}${trailingEol(src, end)}` };
}

/** 키 범위 뒤의 `:` offset. */
function colonAfterKey(src: string, keyR: readonly [number, number, number]): number {
  const colon = src.indexOf(":", keyR[1]);
  if (colon < 0) throw new SourcePatchError("Could not find ':' after the key");
  return colon;
}

class SourcePatchError extends Error {}

// ── 값 직렬화 (flow inline) ────────────────────────────────────────

/** 임의 값 → YAML flow 인라인 문자열 (position 등). 안전을 위해 애매하면 JSON 인용. */
function yamlFlow(v: unknown): string {
  if (v === null || v === undefined) return "null";
  const t = typeof v;
  if (t === "number") return Number.isFinite(v as number) ? String(v) : "null";
  if (t === "boolean") return String(v);
  if (t === "string") return plainOrQuoted(v as string);
  if (Array.isArray(v)) return "[" + v.map(yamlFlow).join(", ") + "]";
  if (t === "object") {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => val !== undefined);
    return "{" + entries.map(([k, val]) => `${plainOrQuoted(k)}: ${yamlFlow(val)}`).join(", ") + "}";
  }
  return "null";
}

/**
 * `{x,y}`(vec2) 또는 `{w,h}`(size) → 스키마가 정한 순서의 2원소 배열. 그 밖은 `null`.
 *
 * **키가 정확히 둘일 때만** 인정한다 — `{x, y, z}` 를 배열로 접으면 `z` 가 사라진다. 유한 수만
 * 인정하는 것도 같은 이유다(`yamlFlow` 는 비유한 수를 `null` 로 쓰므로 배열로 접으면 `[null, null]`
 * 이 되어 스키마의 `prefixItems: number` 를 깬다 — 그 경우는 기존 경로에 맡긴다).
 */
function numberPairOf(v: unknown): [number, number] | null {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== 2) return null;
  for (const [a, b] of [
    ["x", "y"],
    ["w", "h"],
  ] as const) {
    const va = o[a];
    const vb = o[b];
    if (typeof va === "number" && typeof vb === "number" && Number.isFinite(va) && Number.isFinite(vb)) {
      return [va, vb];
    }
  }
  return null;
}

/** 2원소 숫자 시퀀스로 적혀 있는가 — `[280, 20]` 또는 블록 `- 280 / - 20`. */
function isNumberPairSeq(n: unknown): boolean {
  return (
    YAML.isSeq(n) &&
    n.items.length === 2 &&
    n.items.every((it) => YAML.isScalar(it) && typeof it.value === "number")
  );
}

/**
 * 새 값을 **기존에 적혀 있던 표기로** 쓴다. 지킬 수 없으면 `yamlFlow` 로 떨어진다.
 *
 * 없던 동안 무슨 일이 있었나(백로그 #50): `yamlFlow` 는 JS 값의 모양만 보므로, `position: [280, 20]`
 * 단축 표기(스키마 `vec2` 의 두 번째 형식)를 가진 노드를 캔버스에서 **한 번 끌기만 해도**
 * `position: {x: …, y: …}` 로 바뀌고 undo 가 그것을 되돌리지 못했다 — P1(최소 침습)·P6(바이트 보존)
 * 위반이고 픽스처에도 그런 노드가 셋 있었다. 의미 동치 property 테스트는 doc 동일성만 보므로
 * 침묵했다. 같은 결함이 `size: [w, h]` 와 **`waypoints` 배열 안의 각 좌표**에도 있었다.
 *
 * 지키는 것과 못 지키는 것을 분명히 해 둔다:
 * - **컬렉션 종류는 지킨다** — 시퀀스로 적힌 좌표 쌍은 시퀀스로, 맵은 맵으로 나간다.
 * - **block/flow 스타일은 여기서 안 지킨다** — 이 함수는 **한 줄**을 돌려주는 계약이다. 블록은
 *   `blockLines` 가 맡고(#51), 그 각 잎이 다시 이 함수를 부른다.
 *
 * 이 파일은 이미 같은 원칙을 다른 곳에서 쓴다 — `fillEmptySeqEdit` 의 *"시퀀스 자체가 flow 면 사람이
 * 고른 표기다"*, `edgeStringIfExpressible` 의 EdgeString 유지·강등.
 */
function styledValue(old: unknown, v: unknown): string {
  const pair = numberPairOf(v);
  if (pair !== null && isNumberPairSeq(old)) return `[${pair[0]}, ${pair[1]}]`;
  // 배열은 항목별로 재귀한다 — `waypoints: [[100, 200], …]` 처럼 표기가 **안쪽에** 있는 경우.
  if (Array.isArray(v) && YAML.isSeq(old)) {
    return "[" + v.map((item, i) => styledValue(old.items[i], item)).join(", ") + "]";
  }
  return yamlFlow(v);
}

/**
 * 블록으로 적힌 컬렉션인가 — 파서는 block 을 `undefined`, flow 를 `true` 로 준다(`false` 는 안 온다).
 */
function isBlockCollection(n: unknown): n is YAML.YAMLMap | YAML.YAMLSeq {
  return (YAML.isMap(n) || YAML.isSeq(n)) && n.flow !== true;
}

/**
 * 블록으로 적혀 있던 값을 **블록 그대로** 다시 쓴다 — 줄 배열. 못/안 쓰면 `null`(호출부가 flow 로).
 *
 * `styledValue` 가 컬렉션 **종류**를 지키는 것의 세로 판(#50 → #51). 표기 판정은 반드시 **쓰는
 * 자리의 노드**(`pair.value`)에서 뽑아야 한다 — `styledValue` 가 쓰는 `old` 는 별칭이면 해소된
 * *정의* 노드라 위치를 모른다(실측: 별칭 pair 는 값이 키 줄에 있어 여러 줄을 넣으면 즉시 깨진다).
 *
 * - `col`  = 이 컬렉션 내용이 놓일 열. 0번 줄도 들여쓴 채로 돌려주고 bare 처리는 호출부가 한다.
 * - `step` = 맵 한 단을 내려갈 때의 들여쓰기 폭. **문서에서 측정한 값**이라 4칸 문서는 4칸으로 남는다.
 *   시퀀스 항목은 `- ` 가 정확히 2칸이라 구조적으로 `col + 2` 다(문서 취향과 무관).
 * - 잎과 flow 가지는 `styledValue` 에 위임한다 → #50 의 표기 보존이 안쪽까지 그대로 산다.
 * - **빈 컬렉션은 `null`** — `tags:` 만 남기면 `[]` 가 아니라 `null` 로 파싱된다.
 * - 원문보다 항목이 늘면 `old.items[i]` 가 없어 `yamlFlow` 로 나간다(`waypoints` 판례와 같은 양보).
 *
 * **블록 값 안의 주석·앵커는 못 지킨다** — 값을 재직렬화하는 한 불가능하고, 살리려면 스칼라 자리마다
 * 최소 편집으로 가야 해서 `Edit` 이 연속 구간 하나라는 제약을 깨야 한다. 지금과 같다(그때도 사라진다).
 */
function blockLines(old: unknown, v: unknown, col: number, step: number): string[] | null {
  if (!isBlockCollection(old)) return null;
  const p = pad(col);
  if (YAML.isMap(old)) {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => val !== undefined);
    if (entries.length === 0) return null;
    const out: string[] = [];
    for (const [k, val] of entries) {
      const oldChild = old.get(k, true);
      const sub = blockLines(oldChild, val, col + step, step);
      if (sub === null) out.push(`${p}${plainOrQuoted(k)}: ${styledValue(oldChild, val)}`);
      else out.push(`${p}${plainOrQuoted(k)}:`, ...sub);
    }
    return out;
  }
  // 시퀀스로 적힌 좌표 쌍은 `{x, y}` 를 받아도 시퀀스로 나간다 — `styledValue` 와 **같은 규칙**이다.
  const asPair = numberPairOf(v);
  const items: readonly unknown[] | null = Array.isArray(v)
    ? v
    : asPair !== null && isNumberPairSeq(old)
      ? asPair
      : null;
  if (items === null || items.length === 0) return null;
  const out: string[] = [];
  for (const [i, item] of items.entries()) {
    const oldItem = old.items[i];
    const sub = blockLines(oldItem, item, col + 2, step);
    if (sub === null) out.push(`${p}- ${styledValue(oldItem, item)}`);
    else out.push(`${p}- ${sub[0]!.slice(col + 2)}`, ...sub.slice(1));
  }
  return out;
}

/**
 * plain(비인용) 으로 써도 안전한가 — **키·값 공용**.
 *
 * ## 정규식이 아니라 왕복으로 판정한다
 *
 * 예전에는 `/^[A-Za-z][A-Za-z0-9_-]*$/` 를 먼저 통과시켰다. 그 규칙은 YAML 이 허용하는 plain
 * 스칼라보다 **훨씬 좁아서** 한글·공백·괄호·슬래시가 전부 인용됐다 — 실측: 픽스처가 인용 없이 적은
 * `label`/`sublabel`/`endpoint` 32개 중 **25개**가 그 규칙이면 인용된다(`리버스 프록시` ·
 * `AWS 운영망` · `앱 서버 (EC2)` · `/auth/session` …). 출하된 라벨 편집(#66)이 한글 문서에서
 * 매번 그 줄에 따옴표를 더하고 있었다(백로그 #84).
 *
 * 그래서 **그 문자열을 그대로 썼다가 다시 읽어 같은 문자열이 나오는지**만 본다. 예약어 목록도,
 * 인디케이터 목록도 손으로 유지하지 않는다 — 그 함수의 옛 주석이 *"PLAIN_RE 를 나중에 완화해도
 * 판정이 따라온다"* 고 적어 뒀던 그 길이다.
 *
 * ## 왜 **flow** 자리로 묻는가
 *
 * plain 스칼라 규칙은 자리마다 다르다: block 값에서는 `a, b`·`a [b]`·`a {b}` 가 유효한데 flow
 * 컬렉션 안(`{k: a, b}`)에서는 `,`·`[]`·`{}` 가 구분자라 깨진다. 이 함수의 결과는 **두 자리 모두**에
 * 쓰이므로(같은 `yamlFlow` 출력이 `key: …` 뒤에도 가고 `{…}` 안에도 간다) **더 엄격한 flow 로
 * 묻는다** — 실측으로 확인: flow 를 통과하는 문자열은 block 도 전부 통과한다(역은 성립하지 않는다).
 *
 * 대가는 `a, b` 같은 문자열이 block 자리에서도 인용되는 것뿐인데, 그건 **예전과 같은 동작**이라
 * 나빠지는 경우가 없다. 컨텍스트를 인자로 흘리는 대신 이 한 규칙을 택했다.
 *
 * 키 자리도 같은 판정으로 안전하다(실측: `a b`·`a:b`·`한글키`·`a#b` 는 plain 으로, `a,b`·`a: b`·
 * `12`·`true`·`- a` 는 인용으로 나가고 둘 다 재파싱 키가 원본과 같다).
 *
 * 기준은 YAML 1.2 core — 문서 계약(schema §0)이 정한 버전이고 파서 기본값이다. `%YAML 1.1`
 * 지시자를 단 문서는 계약 밖이다(그 문서에선 `y`/`no` 가 bool 이 되지만, 1.1 은 우리가 쓰는
 * `{x, y}` 키까지 bool 로 만들어 인용으로는 보호할 수 없다 — 검출·거부가 옳은 대응이다).
 *
 * 특수 케이스에 가드를 따로 두지 않는다 — 왕복이 이미 잡는다. 빈 문자열은 `{k: }` 가 null 로
 * 읽혀 `!== ""` 이고, 여러 줄은 flow 가 개행을 공백으로 접어 원본과 달라지고, `}` 를 품은 값은
 * 파스가 깨진다. (빈 문자열 가드를 따로 뒀다가 mutant 스윕에서 살아남아 지웠다.)
 */
function isPlainSafe(s: string): boolean {
  try {
    return (YAML.parse(`{k: ${s}}`) as { k?: unknown })?.k === s;
  } catch {
    return false; // 파스 실패 = plain 으로 못 쓴다
  }
}
function plainOrQuoted(s: string): string {
  return isPlainSafe(s) ? s : JSON.stringify(s);
}

/** 노드/뷰 객체 → block YAML seq item (dashIndent 칸 들여쓰기). 끝에 개행 포함. */
function serializeSeqItem(value: unknown, dashIndent: number): string {
  const frag = YAML.stringify(value, { indent: 2 }).replace(/\n+$/, "");
  const lines = frag.split("\n");
  const p = pad(dashIndent);
  const rendered = lines.map((ln, i) => (i === 0 ? `${p}- ${ln}` : `${p}  ${ln}`));
  return rendered.join("\n") + "\n";
}

// ══════════════════════════════════════════════════════════════════
// AST 탐색
// ══════════════════════════════════════════════════════════════════

function rootMap(doc: YamlDocument): YAML.YAMLMap {
  const c = doc.contents;
  if (!YAML.isMap(c)) throw new SourcePatchError("The document root is not a mapping");
  return c;
}

function getStr(map: YAML.YAMLMap, key: string): string | undefined {
  const v = map.get(key);
  return typeof v === "string" ? v : undefined;
}

function keyName(pair: YAML.Pair): string | undefined {
  const k = pair.key;
  return YAML.isScalar(k) ? String(k.value) : undefined;
}

function requireRange(node: YNode): [number, number, number] {
  const r = (node as YAML.Node).range;
  if (!r) throw new SourcePatchError("The node has no source range");
  return r as [number, number, number];
}

interface NodeLoc {
  map: YAML.YAMLMap;
  parentSeq: YAML.YAMLSeq;
  index: number;
  /** parentSeq 를 값으로 갖는 pair — 자손이면 그 노드의 `children:`, 루트면 최상위 `nodes:`. */
  ownerPair: YAML.Pair | null;
}

/** id 로 노드 맵을 재귀 탐색 (컨테이너·리프 모두). 부모 seq·인덱스·소유 children pair 포함. */
function findNodeLoc(nodesSeq: YAML.YAMLSeq, id: string, ownerPair: YAML.Pair | null = null): NodeLoc | null {
  for (let i = 0; i < nodesSeq.items.length; i++) {
    const it = nodesSeq.items[i];
    if (!YAML.isMap(it)) continue;
    if (getStr(it, "id") === id) return { map: it, parentSeq: nodesSeq, index: i, ownerPair };
    const chPair = it.items.find((p) => keyName(p) === "children");
    if (chPair && YAML.isSeq(chPair.value)) {
      const hit = findNodeLoc(chPair.value, id, chPair);
      if (hit) return hit;
    }
  }
  return null;
}

/** 최상위 `nodes` 로부터 id 로 노드를 찾는다. ownerPair 는 루트면 최상위 `nodes:` pair. */
function locateNode(doc: YamlDocument, id: string): NodeLoc | null {
  return findNodeLoc(nodesSeqOf(doc), id, pairOf(rootMap(doc), "nodes") ?? null);
}

function nodesSeqOf(doc: YamlDocument): YAML.YAMLSeq {
  const seq = doc.get("nodes", true);
  if (!YAML.isSeq(seq)) throw new SourcePatchError("There is no nodes sequence");
  return seq;
}

/** 부모 seq 의 아이템 들여쓰기(dash 칸). 아이템이 있을 때만. */
function seqItemIndent(src: string, seq: YAML.YAMLSeq): number {
  const first = seq.items[0];
  if (!first) return 0;
  const r = requireRange(first as YNode);
  const ls = lineStartOf(src, r[0]);
  return leadingSpaces(src, ls);
}

/** 시퀀스 끝(마지막 아이템 뒤) 삽입 offset. */
function seqAppendOffset(src: string, seq: YAML.YAMLSeq): number {
  const last = seq.items[seq.items.length - 1];
  if (!last) return requireRange(seq)[2];
  return requireRange(last as YNode)[2];
}

/** dash 아이템 라인 시작 offset (제거 기준). */
function itemLineStart(src: string, item: YNode): number {
  return lineStartOf(src, requireRange(item)[0]);
}

/**
 * **index 삽입점** — 대상 항목의 **앞줄 주석 블록보다 앞**(백로그 #38).
 *
 * YAML 에서 항목 앞 자기 줄에 있는 `#` 주석은 그 항목의 `commentBefore` 다. 그런데 주석 줄은 항목
 * **range 밖**이라 `itemLineStart` 로 삽입하면 주석과 그 주인 사이를 파고들고, 결과적으로 **주석이
 * 새 항목의 것으로 바뀐다**. 결과 YAML 이 유효해서 손상 가드(ADR 0005)도 진단도 침묵한다 — 저장하면
 * 주석의 의미가 조용히 달라진다.
 *
 * 뒤에서 앞으로 연속된 **주석·빈 줄**을 훑고, 그 런에 주석이 하나라도 있으면 런의 시작을 준다.
 * 빈 줄을 함께 넘기는 이유는 `빈 줄 + 주석 + 항목` 이 하나의 시각적 묶음이기 때문이다 — 그 사이에
 * 끼우면 빈 줄이 새 항목의 위쪽 여백이 되어 그룹이 갈라진다.
 *
 * **주석이 없으면 예전 동작 그대로**다(빈 줄만 있는 런은 건드리지 않는다) — 빈 줄은 의미를 옮기지
 * 않으므로 고칠 결함이 없고, 건드리면 기존 바이트 단정들이 흔들린다.
 *
 * 이 함수는 삽입 쪽만 본다. **제거·이동-출발은 일부러 대칭으로 만들지 않았다**(백로그 #52) —
 * 파서는 구역 헤더(`# ── 외부 ──`)와 항목 설명을 구분할 수 없어서, 항목과 함께 지우면 눈에 보이지
 * 않는 데이터 손실이 된다. 남기면 diff 에 보이고 되돌릴 수 있다.
 */
function insertPointBefore(src: string, item: YNode): number {
  const at = itemLineStart(src, item);
  let run = at;
  let sawComment = false;
  while (run > 0) {
    const lineStart = lineStartOf(src, run - 1);
    const line = src.slice(lineStart, run - 1).trim(); // 개행 제외. CRLF 의 `\r` 은 trim 이 먹는다
    if (line.startsWith("#")) sawComment = true;
    else if (line !== "") break;
    run = lineStart;
  }
  return sawComment ? run : at;
}

function pairOf(map: YAML.YAMLMap, key: string): YAML.Pair | undefined {
  return map.items.find((p) => keyName(p) === key);
}

/** 값이 빈 시퀀스(`key: []`)이거나 null(`key:` / `key: ~`)인 pair 인가 — 항목을 이어붙일 자리가 없다. */
function isEmptySeqPair(pair: YAML.Pair): boolean {
  const v = pair.value;
  if (YAML.isSeq(v)) return v.items.length === 0;
  return YAML.isScalar(v) && v.value === null;
}

/**
 * 비어 있는 시퀀스 값에 첫 항목을 채우는 편집.
 *
 * 빈 시퀀스에는 들여쓰기를 유도할 형제 항목이 없고, 값 뒤에 이어붙이면 항목이 컬럼 0 에 놓인다.
 * 그렇다고 "키 없음" 으로 보고 키를 새로 쓰면 같은 키가 두 번 생긴다(DUPLICATE_KEY).
 * 값 자체를 갈아끼우는 것이 유일하게 맞는 편집이다.
 *
 * `map` 이 flow 면 블록 시퀀스를 쓸 수 없으므로(`BLOCK_IN_FLOW`) 스타일을 유지해 인라인으로 채운다.
 * 블록이면 키 열 + 2 들여쓰기의 블록 시퀀스로 치환하고, 키 줄의 나머지(앵커 `&a`·태그 `!!seq`·
 * 줄끝 주석)는 키 줄에 되돌려 붙인다 — 그대로 두면 삽입된 항목의 마지막 줄로 밀려나고, 그 줄이
 * 블록 스칼라 안이면 주석 텍스트가 문자열 값에 흡수된다.
 */
function fillEmptySeqEdit(
  src: string,
  map: YAML.YAMLMap,
  pair: YAML.Pair,
  items: unknown[],
  blockItem: (dashIndent: number) => string,
): Edit {
  // 소유 맵이 flow 면 블록을 쓸 수 없고, 시퀀스 자체가 flow(`key: []`)면 사람이 고른 표기다.
  if (map.flow === true || (YAML.isSeq(pair.value) && pair.value.flow === true)) {
    return replacePairValueEdit(src, pair, yamlFlow(items));
  }

  const keyR = requireRange(pair.key as YNode);
  const colon = colonAfterKey(src, keyR);
  const valR = requireRange(pair.value as YNode);
  const nl = src.indexOf("\n", valR[1]);
  const lineEnd = nl < 0 ? src.length : nl;
  // 키 줄에서 값을 뺀 나머지를 되살린다 — 앵커·태그는 값 앞, 주석은 뒤. 공백은 정규화한다
  // (값이 없는 키는 파서가 값 range 를 공백 뒤에 두므로 그대로 이으면 `children:# 주석` 이 된다).
  const props = src.slice(colon + 1, valR[0]).trim();
  const comment = src.slice(valR[1], lineEnd).trim();
  const eol = nl >= 0 && src[nl - 1] === "\r" ? "\r\n" : "\n";
  const body = blockItem(columnOf(src, keyR[0]) + 2).replace(/\r?\n$/, "");
  return {
    start: colon + 1,
    end: nl < 0 ? src.length : nl + 1,
    text: `${props ? ` ${props}` : ""}${comment ? `  ${comment}` : ""}${eol}${body}${nl < 0 ? "" : eol}`,
  };
}

// ══════════════════════════════════════════════════════════════════
// 엣지 id 파생 (core.applyOps 와 동일 규칙)
// ══════════════════════════════════════════════════════════════════

interface EdgeItemInfo {
  item: YNode;
  index: number;
  id: string;
  from: string;
  to: string;
  base: EdgeDef; // 파싱된 엣지(문자열/객체 공통)
}

function readEdgeBase(item: YNode, doc: YamlDocument): EdgeDef | null {
  if (YAML.isScalar(item) && typeof item.value === "string") {
    const p = parseEdgeString(item.value);
    if ("error" in p) return null;
    return p.edge;
  }
  if (YAML.isMap(item)) {
    const obj = item.toJS(doc) as Record<string, unknown>;
    const from = typeof obj.from === "string" ? obj.from : undefined;
    const to = typeof obj.to === "string" ? obj.to : undefined;
    if (from === undefined || to === undefined) return null;
    return obj as unknown as EdgeDef;
  }
  return null;
}

function edgeInfos(doc: YamlDocument): EdgeItemInfo[] {
  const seq = doc.get("edges", true);
  const out: EdgeItemInfo[] = [];
  if (!YAML.isSeq(seq)) return out;
  const counter = new Map<string, number>();
  seq.items.forEach((raw, index) => {
    const item = raw as YNode;
    const base = readEdgeBase(item, doc);
    if (!base) return;
    const key = `${base.from}->${base.to}`;
    const n = counter.get(key) ?? 0;
    counter.set(key, n + 1);
    const id = base.id ?? deriveEdgeId(base.from, base.to, n);
    out.push({ item, index, id, from: base.from, to: base.to, base });
  });
  return out;
}

// ══════════════════════════════════════════════════════════════════
// op → 소스 편집
// ══════════════════════════════════════════════════════════════════

function applyOneToSource(
  src: string,
  op: DocPatchOp,
  batch: readonly DocPatchOp[],
  report: SourcePatchReport,
): string {
  // 앵커된 값에 쓰는 op 는 **배치 전체를 보고** 정책이 갈린다(ADR 0006 Phase 2, `anchorwrite.ts`).
  // 전개는 실제 편집 **앞에** 별도 패스로 적용한다 — 그래야 그 뒤의 평범한 경로가 별칭이 하나도
  // 없는 문서를 보게 되고, 특히 삭제에서 Phase 1 의 미해소 가드가 자연히 통과한다.
  // `&` 가 아예 없으면 앵커도 없다 — 캔버스 드래그마다 도는 경로라 여분의 파스를 아낀다.
  if ((op.op === "node.set" || op.op === "edge.set") && src.includes("&")) {
    const plan = planAnchorWrite(src, ...anchorWriteContext(src, op, batch));
    if (plan.kind === "skip") return src;
    if (plan.kind === "expand") {
      src = applyEdits(src, [...plan.edits]);
      report.expandedAliases += plan.edits.length;
    }
  }
  const { doc } = parseDocument(src);
  // 삽입 index 의 정의역은 **core 와 같은 술어**로 본다 — 두 해석기가 각자 규칙을 갖는 것이
  // doc↔source 분기의 원인이었다(백로그 #11, `isValidInsertIndex` 의 주석 참조). 여기서 막지 않으면
  // 소수 index 는 삽입점 계산에서 생 `TypeError` 로, 음수는 조용한 append 로 나간다.
  if ((op.op === "node.add" || op.op === "node.move" || op.op === "edge.add") && !isValidInsertIndex(op.index)) {
    throw new SourcePatchError(`${op.op} needs an index that is an integer of 0 or more: ${String(op.index)}`);
  }
  switch (op.op) {
    case "node.set":
      return applyEdits(src, [setNodeField(src, doc, op.id, op.field, op.value)]);
    case "node.add":
      return applyEdits(src, [addNode(src, doc, op.parentId, op.node, op.index)]);
    case "node.remove":
      return applyEdits(src, [removeNode(src, doc, op.id)]);
    case "node.move":
      return moveNode(src, op.id, op.parentId, op.index);
    case "node.rename":
      return applyEdits(src, renameNode(src, doc, op.id, op.newId));
    case "edge.add":
      return applyEdits(src, [addEdge(src, doc, op.edge, op.index)]);
    case "edge.remove":
      return applyEdits(src, [removeEdge(src, doc, op.id)]);
    case "edge.set":
      return applyEdits(src, [setEdgeField(src, doc, op.id, op.field, op.value)]);
    case "edge.reverse":
      return reverseEdge(src, doc, op.id);
    case "view.upsert":
      return upsertView(src, doc, op.view);
    case "view.remove":
      return applyEdits(src, [removeView(src, doc, op.id)]);
    case "node.wrap":
      return wrapNode(src, doc, op.ids, op.container);
    case "node.unwrap":
      return unwrapNode(src, doc, op.id);
  }
}

// ── 앵커된 값 쓰기 (ADR 0006 Phase 2) ──────────────────────────────

/**
 * `node.set`/`edge.set` 이 **치환할** 값 노드의 range. 새로 만드는 키·없는 대상은 `null` —
 * 지울 값이 없으니 앵커 사이트일 수도 없다.
 */
type SetOp = Extract<DocPatchOp, { op: "node.set" | "edge.set" }>;

function setValueRange(doc: YamlDocument, op: SetOp): readonly [number, number] | null {
  let map: YAML.YAMLMap | undefined;
  if (op.op === "node.set") {
    map = locateNode(doc, op.id)?.map;
  } else {
    const item = edgeInfos(doc).find((e) => e.id === op.id)?.item;
    /**
     * **스칼라 EdgeString 은 항목 자체가 값 노드다**(백로그 #60 에서 실측으로 잡았다).
     *
     * 예전에는 `isMap` 만 보고 스칼라에는 `null` 을 돌려줬다. 그러면 `planAnchorWrite` 가
     * `self.range === null` 로 즉시 `plain` 이 되어 **ADR 0006 Phase 2 의 앵커 쓰기 정책이 통째로
     * 우회된다** — `&shared "a -> b : call"` 의 kind 를 바꾸면 별칭 자리도 따라 바뀌어 core(정의만
     * 바뀜)와 io(별칭도 바뀜)가 **진단 0건·`expandedAliases: 0` 으로 조용히 갈렸다**(실측:
     * core `a->b:call`, io `a->b:auth` — 화면과 저장 바이트가 다르다). #56 Phase 2 가 선언한
     * "조용한 분기 0건" 계약이 EdgeString 표면에서만 열려 있었다.
     *
     * `setEdgeField` 가 스칼라 엣지를 `replaceValueEdit(src, item, …)` 로 **항목 전체를 치환**하므로
     * 치환 대상 range 도 항목의 range 다 — 그것을 그대로 돌려주면 앵커 그래프의 정의·별칭 사이트와
     * 좌표계가 맞아 정책(전개/건너뛰기)이 정상 작동한다.
     */
    if (YAML.isScalar(item)) {
      const r = (item as YAML.Node).range;
      return r == null ? null : [r[0], r[1]];
    }
    if (YAML.isMap(item)) map = item;
  }
  if (map === undefined) return null;
  const value = map.items.find((p) => keyName(p) === op.field)?.value;
  const r = value == null ? null : (value as YAML.Node).range;
  return r == null ? null : [r[0], r[1]];
}

/**
 * 이 op 의 앵커 쓰기 계획에 필요한 것들 — 그 시점 소스에서 새로 뽑는다(ADR 0006 소비자 계약).
 *
 * 배치의 **모든** 쓰기 op 를 같은 파스에 환원하는 것이 요점이다. "이 별칭도 배치가 덮는가" 는
 * 배치를 봐야만 답할 수 있고, 그것이 [이 자리만](전개)과 [공유 전부](건너뛰기)를 가른다.
 */
function anchorWriteContext(
  src: string,
  op: DocPatchOp,
  batch: readonly DocPatchOp[],
): [AnchorGraph, WriteTarget, WriteTarget[]] {
  const { doc } = parseDocument(src);
  const graph = extractAnchorGraph(doc, src);
  const targetOf = (o: DocPatchOp): WriteTarget | null =>
    o.op === "node.set" || o.op === "edge.set" ? { range: setValueRange(doc, o), value: o.value } : null;
  const self = targetOf(op) ?? { range: null, value: undefined };
  return [graph, self, batch.map(targetOf).filter((t): t is WriteTarget => t !== null)];
}

// ── node.set ───────────────────────────────────────────────────────

function setNodeField(
  src: string,
  doc: YamlDocument,
  id: string,
  field: string,
  value: unknown,
): Edit {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  return setMapField(src, doc, loc.map, field, value, KNOWN_KEYS.node);
}

/**
 * 정준 순서표에서 이 키의 위치. 표에 없으면 `Infinity`(맨 뒤).
 *
 * 순서의 SSOT 는 `KNOWN_KEYS`(core) 다 — 같은 순서가 이미 코드에 네 번 있어서(스키마 선언 순서 ·
 * KNOWN_KEYS · `NodeDef` 인터페이스 · 01-schema §3.1 표) 다섯 번째를 만들면 드리프트 지점만 늘어난다.
 * `KNOWN_KEYS` 는 원래 did-you-mean 용 허용 목록이었으므로, 순서 계약으로도 쓰기 시작한 것을
 * `keyorder.test.ts` 의 SSOT 가드가 스키마 선언 순서에 묶어 둔다.
 */
const rankOf = (order: readonly string[] | undefined, key: string): number => {
  if (order === undefined) return Infinity;
  const i = order.indexOf(key);
  return i < 0 ? Infinity : i;
};

/**
 * 맵에 key 를 추가/치환/삭제하는 최소 편집 1개.
 *
 * `order` 를 주면 **새 키**를 정준 순서표 자리에 넣는다(§10.2 첫 불릿 — 기존 키는 절대 재배열하지
 * 않는다). 안 주면 예전처럼 block 은 첫 pair 뒤, flow 는 맨 뒤다.
 */
function setMapField(
  src: string,
  doc: YamlDocument,
  map: YAML.YAMLMap,
  field: string,
  value: unknown,
  order?: readonly string[],
): Edit {
  const pair = map.items.find((p) => keyName(p) === field);

  // 삭제
  if (value === undefined) {
    if (!pair) return { start: 0, end: 0, text: "" }; // no-op
    return removePair(src, doc, map, pair);
  }

  // 치환 — 키가 이미 있으면 값이 비어 있어도(`layout:`) 이 경로다. 아래 추가 경로로 흘리면
  // 같은 키를 두 번 쓰게 된다. **기존 표기를 지킨다**(`styledValue`, #50) — 추가 경로에는 지킬
  // 표기가 없으므로 `yamlFlow` 그대로다.
  if (pair) {
    // 별칭 자리(`position: *p`)는 그 자체로는 표기를 모른다 — **정의 노드의** 표기를 봐야
    // `[10, 20]` 이 `{x, y}` 로 뒤집히지 않는다(#50 이 고친 결함의 앵커 경로 판).
    const old = YAML.isAlias(pair.value) ? pair.value.resolve(doc) : pair.value;
    // 블록 표기는 **쓰는 자리**(`pair.value`)에서 판정한다 — `old` 는 별칭이면 다른 곳의 정의 노드다(#51).
    return replacePairValueEdit(src, pair, styledValue(old, value), (col, step) =>
      blockLines(pair.value, value, col, step),
    );
  }

  const valueText = yamlFlow(value);

  // 추가
  const rank = rankOf(order, field);
  if (map.flow === true) {
    // 랭크가 더 뒤인 첫 pair **앞**에 끼운다. 그 pair 의 키 offset 에 넣으므로 앞쪽 정렬 공백은
    // 그대로 새 키에 붙고(`{id: a,   label: A,   variant: x, children: []}`) 손대지 않는다.
    const after = map.items.find((p) => rankOf(order, keyName(p) ?? "") > rank);
    if (after !== undefined) {
      const at = requireRange(after.key as YNode)[0];
      return { start: at, end: at, text: `${field}: ${valueText}, ` };
    }
    const close = flowCloseOffset(src, map, "}");
    const sep = map.items.length > 0 ? ", " : "";
    return { start: close, end: close, text: `${sep}${field}: ${valueText}` };
  }
  // block 맵: **앵커 pair 의 값 끝**에 새 라인을 붙인다.
  //
  // 빈 block 맵 분기는 두지 않는다 — **도달할 수 없다**(#11 조사). YAML 은 빈 block 맵을 표기할
  // 수단이 없고(`{}` 는 늘 `flow === true` 라 위 분기로 간다), 이 함수의 호출자 넷은 모두 `id` 로
  // 찾은 노드 맵이나 `from`/`to` 를 가진 엣지 맵을 넘기므로 `items[0]` 이 항상 있다. 예전에
  // 있던 "빈 block 맵 — 드묾" 분기는 그래서 죽은 코드였다.
  const first = map.items[0];
  if (!first) throw new SourcePatchError(`Cannot add a key to an empty map: ${field}`);
  // 앵커 = 랭크가 새 키보다 **앞이거나 같은** 마지막 pair. 없으면 첫 pair 로 clamp 한다(노드는
  // `id` 가 늘 맨 앞이라 실무에서 도달하지 않는다).
  //
  // 같은 랭크(`<=`)를 포함하는 이유: 순서표에 없는 키는 전부 랭크 `Infinity` 라, `<` 로 두면 미지 키를
  // 두 개 넣을 때 **두 번째가 첫 번째 앞에 꽂힌다**(마지막 유한 랭크 키 뒤로 가므로). mutant 스윕이
  // 그것을 드러냈다. 같은 랭크의 **알려진** 키끼리는 여기 도달하지 않는다 — 이름이 같으면 위의 치환
  // 경로로 갔다.
  //
  // **다음 키 앞에 삽입하지 않고 이전 키 뒤에 붙이는 것이 핵심이다.** 다음 키의 줄 앞에 넣으면 그
  // 키에 달린 앞 주석이 새 키 위로 올라가 **주석이 다른 키에 재귀속**된다 — 백로그 #38 이 시퀀스
  // 항목에서 겪고 있는 그 결함이다.
  let anchorPair = first;
  for (const p of map.items) {
    if (rankOf(order, keyName(p) ?? "") <= rank) anchorPair = p;
  }
  // 형제 키는 같은 컬럼이므로 앵커가 아니라 첫 pair 에서 뽑아도 같다(mutant 로 등가 확인) —
  // 첫 pair 는 앵커 계산과 무관하게 늘 존재하므로 그쪽을 쓴다.
  const keyIndent = columnOf(src, requireRange(first.key as YNode)[0]);
  const anchor = (anchorPair.value ?? anchorPair.key) as YNode;
  const insOff = requireRange(anchor)[2];
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  return { start: insOff, end: insOff, text: `${prefix}${pad(keyIndent)}${field}: ${valueText}\n` };
}

/** flow 컬렉션의 닫는 괄호 offset. */
function flowCloseOffset(src: string, node: YAML.YAMLMap | YAML.YAMLSeq, close: "}" | "]"): number {
  let i = requireRange(node)[1] - 1;
  while (i >= 0 && /\s/.test(src[i] ?? "")) i--;
  if (src[i] !== close) throw new SourcePatchError(`Could not find the closing \`${close}\` of the flow collection`);
  return i;
}

/** pair 삭제 편집. flow 는 구분 `,` 까지, block 은 라인 전체. */
/**
 * flow 컬렉션에서 항목·pair 를 지울 때 **구분자 하나**를 함께 먹는 스팬(`removeFlowSeqItem` 과
 * `removePair` 의 flow 분기가 공유한다 — 백로그 #11 의 "중복" 이 가리킨 그 로직이다).
 *
 * 앞의 `, ` 를 먹고, 첫 항목이면 뒤의 `,` 를 먹는다. **주석을 공백처럼 다루는 것이 핵심이다** —
 * 예전에는 앞뒤 스캔이 `/\s/` 라 `#` 에서 멈춰 두 가지로 문서를 깨뜨렸다:
 *
 * - 구분자가 주석 **뒤** 줄에 있으면(`[{id: a} # 설명\n  , {id: b}]`) 쉼표를 못 찾아 고아로
 *   남기고 `[ , {id: b}]` → `UNEXPECTED_TOKEN`.
 * - 구분자 **뒤** 같은 줄에 주석이 있으면(`[{id: a}, # 설명\n  {id: b}]`) 구분자 뒤 공백을 전부
 *   먹어 `[#` 이 되고, YAML 주석은 앞에 공백을 요구하므로 `MISSING_CHAR`.
 *
 * 손상 가드(ADR 0005)가 잡아 파일은 안 망가지지만 studio 에서는 op 가 취소되고 E999 만 떠서
 * **그 노드를 지울 수도 옮길 수도 없다**. 두 증상 다 `flowsep.test.ts` 가 고정한다.
 *
 * 구분자를 먹을 때 그 사이 주석은 함께 지운다 — 그 주석은 지워지는 항목과 구분자 사이에 있으니
 * 그 항목의 것이다. 남기려면 스팬을 둘로 쪼개야 하는데(`Edit` 는 연속 구간 하나다) 그렇게 하면
 * "주석을 어디로 옮기는가" 라는 #52 판단을 새로 만든다. 뒤쪽 주석은 건드리지 않는다(고아로
 * 남지만 유효하고, 남기는 것이 #52 의 현행 선택과 같다).
 */
function flowSeparatorSpan(src: string, start: number, end: number): { start: number; end: number } {
  // 앞의 ", " 흡수
  let b = start - 1;
  while (b >= 0 && /\s/.test(src[b] ?? "")) b--;
  if (src[b] === ",") return { start: b, end };

  // 첫 항목 — 뒤의 "," 흡수. 주석은 건너뛴다.
  let f = end;
  for (;;) {
    while (f < src.length && /\s/.test(src[f] ?? "")) f++;
    if (src[f] !== "#") break;
    const nl = src.indexOf("\n", f);
    if (nl < 0) { f = src.length; break; }
    f = nl + 1;
  }
  if (src[f] !== ",") return { start, end };
  let e = f + 1;
  // 구분자 뒤 공백까지 먹되 **주석 앞 한 칸은 남긴다**.
  while (e < src.length && /[ \t]/.test(src[e] ?? "") && src[e + 1] !== "#") e++;
  return { start, end: e };
}

function removePair(src: string, doc: YamlDocument, map: YAML.YAMLMap, pair: YAML.Pair): Edit {
  const keyR = requireRange(pair.key as YNode);
  const valR = pair.value ? requireRange(pair.value as YNode) : keyR;
  /**
   * 통일 규칙(ADR 0006) — pair 를 지우면 **키·값 어느 쪽 앵커든** 사라진다. 별칭이 밖에 남으면
   * 거부한다. 없으면 아래에서 앵커 토큰째 지운다(#53).
   *
   * 이 가드가 없으면 손상 가드가 `UNREADABLE` 로 사후에 잡는데, 그 메시지는 **왜** 인지를 말하지
   * 않는다 — "조용한 분기 금지" 만큼이나 "이유를 말하는 거부" 가 이 ADR 의 목표다.
   */
  const graph = extractAnchorGraph(doc, src);
  if (graph.entries.length > 0) {
    const from = YAML.isNode(pair.key) ? nodeStartWithProps(src, pair.key) : keyR[0];
    assertNoDanglingAliases(src, graph, from, valR[1], "Remove field");
  }
  if (map.flow === true) {
    /**
     * "key: value" 와 앞뒤 구분자 하나 제거. **키의 props 부터** 시작한다(#53).
     *
     * 키 앵커는 키 range 밖이라 `keyR[0]` 부터 지우면 남는다 — `{id: a, &k label: L}` 에서
     * label 을 지우면 `{id: a, &k }` 가 되어 **없던 `""` 키**가 생기고(E102), 뒤에 다른 pair 가
     * 있으면 `&k` 가 **그 pair 에 재바인딩**되어 `*k` 의 해소값이 조용히 바뀐다(진단 0건).
     * 값 앵커는 이미 스팬 안이라 손댈 것이 없다.
     */
    const from = YAML.isNode(pair.key) ? nodeStartWithProps(src, pair.key) : keyR[0];
    return { ...flowSeparatorSpan(src, from, valR[1]), text: "" };
  }
  // block: 라인 시작 ~ 값 끝(개행 포함)
  const ls = lineStartOf(src, keyR[0]);
  return { start: ls, end: valR[2], text: "" };
}

// ── node.add ───────────────────────────────────────────────────────

function addNode(
  src: string,
  doc: YamlDocument,
  parentId: string | null,
  node: NodeDef,
  index?: number,
): Edit {
  if (parentId === null) {
    const root = rootMap(doc);
    const rootPair = pairOf(root, "nodes");
    if (rootPair && isEmptySeqPair(rootPair)) {
      return fillEmptySeqEdit(src, root, rootPair, [node], (i) => serializeSeqItem(node, i));
    }
    return insertSeqItem(src, nodesSeqOf(doc), node, index);
  }
  const loc = locateNode(doc, parentId);
  if (!loc) throw new SourcePatchError(`No such parent node: ${parentId}`);
  const chPair = pairOf(loc.map, "children");
  // children 키가 아예 없다 — flow 맵엔 블록 키를 붙일 수 없어 setMapField 의 flow 경로로 보낸다.
  if (!chPair) {
    if (loc.map.flow === true) return setMapField(src, doc, loc.map, "children", [node]);
    return addChildrenKey(src, loc.map, node);
  }
  // children 키는 있는데 비어 있다 — 키를 새로 쓰면 중복 키가 된다.
  if (isEmptySeqPair(chPair)) {
    return fillEmptySeqEdit(src, loc.map, chPair, [node], (i) => serializeSeqItem(node, i));
  }
  if (!YAML.isSeq(chPair.value)) throw new SourcePatchError(`children is not a sequence: ${parentId}`);
  return insertSeqItem(src, chPair.value, node, index);
}

/** children 키가 아예 없는 **블록** 부모에 children + 첫 자식을 생성. */
function addChildrenKey(src: string, parent: YAML.YAMLMap, node: NodeDef): Edit {
  const first = parent.items[0];
  const keyIndent = first ? columnOf(src, requireRange(first.key as YNode)[0]) : columnOf(src, requireRange(parent)[0]);
  const r = requireRange(parent);
  const insOff = r[2];
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  const item = serializeSeqItem(node, keyIndent + 2);
  return { start: insOff, end: insOff, text: `${prefix}${pad(keyIndent)}children:\n${item}` };
}

/** seq 에 node/edge item 을 index 위치(없으면 끝)에 삽입. */
function insertSeqItem(src: string, seq: YAML.YAMLSeq, value: unknown, index?: number): Edit {
  // flow 시퀀스에는 블록 dash 항목을 붙일 수 없다 — 스타일을 유지해 인라인으로 넣는다.
  if (seq.flow === true) return insertFlowSeqItem(src, seq, yamlFlow(value), index);
  const dashIndent = seqItemIndent(src, seq);
  const text = serializeSeqItem(value, dashIndent);
  if (index !== undefined && index >= 0 && index < seq.items.length) {
    const sibling = seq.items[index] as YNode;
    const at = insertPointBefore(src, sibling);
    return { start: at, end: at, text };
  }
  const at = seqAppendOffset(src, seq);
  const prefix = at > 0 && src[at - 1] !== "\n" ? "\n" : "";
  return { start: at, end: at, text: prefix + text };
}

// ── node.remove ────────────────────────────────────────────────────

function removeNode(src: string, doc: YamlDocument, id: string): Edit {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  return nodeRemovalEdit(src, doc, loc);
}

/**
 * 노드 제거 편집. 컨테이너의 **유일한 자식**을 제거하면 빈 `children:` (→ null 파싱)
 * 대신 `children: []` 로 치환해 core.applyOps(빈 배열 유지)와 의미를 맞춘다.
 */
function nodeRemovalEdit(src: string, doc: YamlDocument, loc: NodeLoc, guard: RemovalGuard = "remove"): Edit {
  return removeSeqItemEdit(src, doc, loc.parentSeq, loc.map, loc.ownerPair, guard);
}

/**
 * 항목을 지우는 **이유** — 앵커 가드가 무엇을 막을지가 이유마다 다르다(백로그 #70).
 *
 * - `remove`: 정말로 지운다. 밖에 별칭이 남는 앵커는 지우지 않는다(ADR 0006 통일 규칙).
 * - `relocate`: 원문을 들어 옮기는 이동의 앞 절반이다. 앵커 토큰도 함께 옮겨지므로 "지우면 별칭이
 *   해소되지 않는다" 는 거짓이다. 이동의 진짜 위험(별칭이 정의보다 앞에 놓임)은 옮긴 **뒤에**
 *   `assertAliasesAfterAnchors` 가 본다.
 * - `move-reserialize`: 원문을 옮길 수 없어 다시 쓰는 이동이다. 재직렬화는 앵커를 잃으므로 가드를
 *   그대로 돌리되, 메시지가 "제거" 가 아니라 "이동" 이라고 말해야 한다.
 */
type RemovalGuard = "remove" | "relocate" | "move-reserialize";

/**
 * 시퀀스에서 항목 하나를 제거하는 편집.
 *
 * 유일 항목이면 값 전체를 `[]` 로 치환한다 — 라인만 지우면 `edges:` 처럼 키가 값 없이 남아
 * 스키마가 기대하는 array 가 아니게 되고(E104), `core.applyOps`(빈 배열 유지)와도 의미가 갈린다.
 * flow 시퀀스는 라인 단위로 지울 수 없으므로 항목과 구분자 하나만 걷어낸다.
 */
/**
 * **앵커 통일 규칙**(ADR 0006) — 여섯 자리가 공유하는 유일한 판정.
 *
 *   > 별칭이 편집 스팬 **밖**에 남는 앵커 정의는 지우지도 대체하지도 않는다.
 *
 * 전에는 자리마다 규칙이 달랐다: flow 시퀀스 항목은 앵커만 있으면 **무조건 거부**, block 시퀀스
 * 항목은 **조용히 삭제**, 맵 pair 는 **앵커를 남겨** 없던 `""` 키를 만들었다. 같은 문서에서
 * 항목이 2개면 거부인데 1개면 삭제되는 비일관도 있었다(1개 경로는 `emptySeqValueEdit` 가 가로챈다).
 *
 * 판정 대상은 **스팬 안의 모든 앵커**다 — 지우는 항목 자신뿐 아니라 그 **후손·키**의 앵커까지.
 * 서브트리를 통째로 지울 때 안쪽 `label: &a L` 이 밖에서 별칭되고 있으면 그것도 끊긴다(실측).
 *
 * `graph` 를 인자로 받지 않고 여기서 뽑는 이유: op 배치 안에서는 소스가 op 마다 바뀌므로
 * **바깥에서 만든 그래프는 언제나 낡았다**(ADR 의 호출자 계약).
 */
function assertNoDanglingAliases(src: string, graph: AnchorGraph, start: number, end: number, what: string): void {
  const hits = danglingAliases(graph, start, end);
  if (hits.length === 0) return;
  const first = hits[0]!;
  const where = first.site.path.length > 0 ? ` (${first.site.path.join("/")})` : "";
  throw new SourcePatchError(
    `${what}: removing anchor &${first.name} would leave alias *${first.name}${where} unresolved` +
      `; remove the alias first`,
  );
}

/** 이 스팬 안에 **불투명한**(토큰을 특정 못 한) 앵커가 있는가 — 있으면 바이트를 옮기지 않는다. */
function opaqueAnchorIn(graph: AnchorGraph, start: number, end: number): string | null {
  for (const e of graph.entries) {
    if (e.token !== null) continue;
    if (e.definition.range[0] >= start && e.definition.range[1] <= end) return e.name;
  }
  return null;
}

function removeSeqItemEdit(
  src: string,
  doc: YamlDocument,
  seq: YAML.YAMLSeq,
  item: YNode,
  ownerPair: YAML.Pair | null,
  guard: RemovalGuard = "remove",
): Edit {
  /**
   * 가드는 **세 분기 앞**에 둔다 — 1항목 분기(`emptySeqValueEdit`)가 먼저 가로채므로 각 분기
   * 안에 두면 그 경로는 여전히 앵커를 조용히 지운다(실측).
   *
   * 스팬은 "이 항목이 차지하는 자리" 다: block 은 줄 시작부터, flow 는 항목 range 부터. 앵커
   * 토큰이 그 앞에 있으면 포함한다 — 토큰이 남으면 다음 항목에 재바인딩된다.
   */
  const graph = guard === "relocate" ? null : extractAnchorGraph(doc, src);
  if (graph !== null && graph.entries.length > 0) {
    /**
     * 판정 범위는 **항목 자신의 range** 다 — 실제로 지워지는 바이트 구간(block 은 줄 시작부터)이
     * 아니라. 두 이유가 있다:
     *
     * 1. block 시퀀스의 range 는 **첫 항목의 `-` 에서 시작**한다. 줄 시작까지 넓히면 그 `-` 가
     *    들어와 **시퀀스 자신의 앵커**(`nodes: &nl` 의 `&nl`)가 "지워진다" 고 오판한다. 실제로는
     *    유일 항목 경로(`emptySeqValueEdit`)가 그 앵커를 **되살려 붙인다**.
     * 2. 위험한 것은 "이 항목(과 그 후손)에 달린 앵커" 뿐이다. 항목 range 안에 정의가 들어오는
     *    것이 정확히 그 조건이고, 서브트리 안쪽 `label: &a L` 도 같은 식으로 걸린다.
     */
    const r = requireRange(item);
    if (guard === "move-reserialize") {
      const hit = danglingAliases(graph, r[0], r[1])[0];
      if (hit !== undefined) {
        throw new SourcePatchError(
          `Move: the source text cannot be moved here as is, and rewriting the item would drop anchor &${hit.name}, ` +
            `leaving alias *${hit.name} unresolved; move it in the source instead`,
        );
      }
    } else {
      assertNoDanglingAliases(src, graph, r[0], r[1], "Remove item");
    }
    const opaque = opaqueAnchorIn(graph, r[0], r[1]);
    if (opaque !== null) {
      throw new SourcePatchError(`Remove item: could not interpret the notation of anchor &${opaque}; remove it in the source instead`);
    }
  }
  if (seq.items.length === 1 && ownerPair) return emptySeqValueEdit(src, ownerPair);
  if (seq.flow === true) return removeFlowSeqItem(src, seq, item);
  return removeSeqItem(src, item);
}

/**
 * 시퀀스 값을 `[]` 로 비우는 편집.
 *
 * 콜론과 값 사이에 있는 것들을 되살려 붙인다 — 앵커(`&a`)를 잃으면 다른 곳의 별칭(`*a`)이
 * 해소되지 않아 재파싱이 **예외로 실패**하고, 키 줄끝 주석은 픽스처에 실제로 쓰이는 표기다.
 * 앵커·태그는 값 앞에, 주석은 값 뒤에 놓아야 각각 제 역할을 유지한다.
 */
function emptySeqValueEdit(src: string, pair: YAML.Pair): Edit {
  const keyR = requireRange(pair.key as YNode);
  const valR = requireRange(pair.value as YNode);
  const eol = trailingEol(src, valR[1]);
  if (lineStartOf(src, keyR[0]) === lineStartOf(src, valR[0])) {
    return { start: valR[0], end: valR[1], text: `[]${eol}` };
  }
  const colon = colonAfterKey(src, keyR);
  const between = src.slice(colon + 1, valR[0]);
  const hash = between.indexOf("#");
  const props = (hash < 0 ? between : between.slice(0, hash)).trim(); // 앵커·태그
  const comment = hash < 0 ? "" : between.slice(hash).replace(/\s+$/, ""); // 키 줄끝 주석
  const text = `${props ? ` ${props}` : ""} []${comment ? `  ${comment}` : ""}${eol}`;
  return { start: colon + 1, end: valR[1], text };
}

/**
 * flow 시퀀스에서 항목 + 구분자 `,` 하나를 제거. 스팬 계산은 `removePair` 와 공유한다.
 *
 * **props(앵커·태그)까지 스팬에 넣는다** — range 밖이라 그냥 두면 남아서 **다음 항목에
 * 재바인딩된다**. 앵커는 별칭 의미가 바뀌고 태그는 타입이 바뀐다(실측: `[!!map {id: x}, {id: y}]`
 * 에서 x 를 지우면 `[!!map {id: y}]`). 둘 다 결과가 유효한 YAML 이라 손상 가드도 진단도 침묵한다.
 *
 * 예전에는 앵커·태그가 있으면 **무조건 거부**했다. 이제 별칭이 밖에 남는 경우만
 * `removeSeqItemEdit` 의 통일 가드가 거르고, 나머지는 props 째 지운다.
 */
function removeFlowSeqItem(src: string, seq: YAML.YAMLSeq, item: YNode): Edit {
  const r = requireRange(item);
  const from = YAML.isNode(item) ? nodeStartWithProps(src, item) : r[0];
  return { ...flowSeparatorSpan(src, from, r[1]), text: "" };
}

/**
 * seq 아이템(노드/엣지) 라인 전체 제거 — block 시퀀스 전용.
 *
 * 끝은 `range[2]` 가 아니라 **줄 단위 경계**(`itemChunk`)다. 블록 맵의 `range[2]` 는 뒤따르는 얕은 주석
 * — 다음 형제의 설명이나 최상위 구역 주석 — 까지 먹어서, 그것을 함께 지우고 다음 형제 줄의 들여쓰기까지
 * 잘라 냈다(실측: 마지막 자식에 꼬리 주석이 있는 컨테이너를 지우면 `# c 설명` 이 사라지고 `- {id: c}` 가
 * 0칸으로 밀렸다). 앞쪽은 그대로 항목 줄에서 시작한다 — 위쪽 주석을 남기는 #52 의 결정은 바꾸지 않는다.
 */
function removeSeqItem(src: string, item: YNode): Edit {
  const start = itemLineStart(src, item);
  return { start, end: itemChunk(src, item, leadingSpaces(src, start)).end, text: "" };
}

/**
 * flow 시퀀스에 인라인 항목 삽입 (index 지정 시 그 앞).
 *
 * append 는 닫는 `]` 앞이 아니라 **마지막 항목의 끝**에 붙인다. `]` 이 자기 줄에 있으면
 * (여러 줄 flow 표기) 새 항목이 그 열에 놓여 flow 연속행 들여쓰기 규칙을 위반하고, 항목이
 * 조용히 소실된다. 마지막 항목과 같은 줄에 두면 표기와 무관하게 항상 유효하다.
 * YAML 은 후행 쉼표(`[a,]`)를 허용하므로 이미 있으면 구분자를 또 넣지 않는다.
 */
function insertFlowSeqItem(src: string, seq: YAML.YAMLSeq, text: string, index?: number): Edit {
  if (index !== undefined && index >= 0 && index < seq.items.length) {
    /**
     * 삽입점은 대상 항목의 **props 앞**이다(#39).
     *
     * `range[0]` 에 넣으면 앵커·태그가 range 밖이라 **새 항목이 그것을 가로챈다** —
     * `[&x one, two]` 에 index 0 으로 넣으면 `[&x NEW, one, two]` 가 되어 `*x` 가 `NEW` 를
     * 가리킨다(실측). 결과가 유효한 YAML 이라 손상 가드도 진단도 침묵한다. 게다가 그 역연산은
     * 앵커 붙은 항목 제거라 예전 거부에 걸려 **`Mod+Z` 가 막다른 길**이었다.
     *
     * block 시퀀스 삽입은 `insertPointBefore`→`itemLineStart` 라 **이미 앵커 앞**이다. 손대지 않는다.
     */
    const target = seq.items[index] as YNode;
    const at = YAML.isNode(target) ? nodeStartWithProps(src, target) : requireRange(target)[0];
    return { start: at, end: at, text: `${text}, ` };
  }
  const close = flowCloseOffset(src, seq, "]");
  const last = seq.items[seq.items.length - 1];
  if (!last) return { start: close, end: close, text };
  const itemEnd = requireRange(last as YNode)[1];
  const comma = src.slice(itemEnd, close).indexOf(",");
  if (comma >= 0) {
    const at = itemEnd + comma + 1; // 후행 쉼표 뒤
    return { start: at, end: at, text: ` ${text}` };
  }
  return { start: itemEnd, end: itemEnd, text: `, ${text}` };
}

// ── node.move ──────────────────────────────────────────────────────

function moveNode(src: string, id: string, parentId: string | null, index?: number): string {
  const { doc } = parseDocument(src);
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);

  // 이동은 원본 텍스트를 **그대로 들어 옮긴다**(P1·P6). 재직렬화하면 서식이 파괴된다 — 실측:
  // flow 한 줄 `- {id: a, label: A}          # 첫째` 가 block 여러 줄이 되고 **주석이 사라지고**
  // 왕복해도 복원되지 않는다. 이동은 드래그로 자주 일어나므로 그 손상이 누적된다.
  const relocated = relocateNode(src, doc, loc, parentId, index);
  if (relocated !== null) {
    if (relocated !== src) assertAliasesAfterAnchors(relocated, id);
    return relocated;
  }

  // 텍스트 이전이 성립하지 않는 경우(flow 시퀀스 · 대상이 빈 시퀀스 · 들여쓰기 부족)만 재직렬화.
  const moved = loc.map.toJS(doc) as NodeDef;
  const removed = applyEdits(src, [nodeRemovalEdit(src, doc, loc, "move-reserialize")]);
  const { doc: doc2 } = parseDocument(removed);
  return applyEdits(removed, [addNode(removed, doc2, parentId, moved, index)]);
}

/**
 * 항목의 **원본 텍스트 그대로** 위치를 바꾼다 — 같은 부모(순서 변경, #42)와 다른 부모(reparent, #47)
 * 둘 다. 조건이 안 맞으면 `null`(호출자가 재직렬화 폴백).
 *
 * 부모가 바뀌면 dash 칸이 달라지므로 캡처한 텍스트를 **일괄 시프트**한다. block 시퀀스 항목은
 * 이어지는 줄이 dash 보다 더 들여쓰기되어 있으므로 균일 시프트가 구조를 보존한다(블록 스칼라
 * 내용도 상대 들여쓰기라 함께 옮겨지는 것이 옳다). 같은 부모면 시프트가 0 이라 순수 이전이다.
 *
 * `index` 는 `node.move` 계약대로 **제거 후** 리스트 기준이다(실측으로 core·io 일치 확인).
 */
function relocateNode(
  src: string,
  doc: YamlDocument,
  loc: NodeLoc,
  parentId: string | null,
  index?: number,
): string | null {
  if (loc.parentSeq.flow === true) return null; // 원본이 flow — 라인 단위 이전이 성립하지 않는다
  const targetSeq = targetChildSeq(doc, parentId);
  if (targetSeq === null || targetSeq.flow === true) return null;
  const sameSeq = targetSeq === loc.parentSeq;
  // 대상이 빈 시퀀스면 dash 칸도 삽입점도 없다 — `addNode` 의 빈 시퀀스 채우기 경로로 보낸다.
  if (targetSeq.items.length === 0) return null;

  const items = loc.parentSeq.items as YNode[];
  if (sameSeq && items.length <= 1) return src; // 형제가 자기뿐 — 옮길 곳이 없다

  const from = loc.index;
  const captured = src.slice(itemLineStart(src, items[from]!), requireRange(items[from]!)[2]);
  const shift = seqItemIndent(src, targetSeq) - seqItemIndent(src, loc.parentSeq);
  const text = shiftIndent(captured, shift);
  if (text === null) return null; // 내어쓸 공백이 부족 — 손상 위험, 폴백으로

  if (sameSeq) {
    const after = items.filter((_, i) => i !== from);
    const to = index === undefined ? after.length : Math.max(0, Math.min(index, after.length));
    if (to === from) return src; // 제자리 — 바이트를 건드리지 않는다
  }

  // 제거 → 재파싱 → 대상 시퀀스의 `index` 위치에 원문 삽입. 오프셋을 손으로 계산하지 않는다.
  // 앵커 토큰도 캡처한 원문에 들어 있어 함께 옮겨진다 — 그래서 제거 가드는 돌리지 않는다(#70).
  const removed = applyEdits(src, [nodeRemovalEdit(src, doc, loc, "relocate")]);
  // 중간 상태는 앵커 정의가 빠져 별칭이 해소되지 않을 수 있다(정의 노드를 옮기는 중이다). 값을 만들지
  // 않고(`toJS` 없이) 구조만 읽는다 — 원문을 다시 넣으면 해소되고, 안 되면 `assertAliasesAfterAnchors` 가 말한다.
  const doc2 = YAML.parseDocument(removed, { keepSourceTokens: true });
  const seq2 = targetChildSeq(doc2, parentId);
  if (seq2 === null || seq2.items.length === 0) return null; // 제거로 비었다(같은 부모 유일 항목)
  const items2 = seq2.items as YNode[];
  const to = index === undefined ? items2.length : Math.max(0, Math.min(index, items2.length));
  const at = to >= items2.length ? requireRange(items2[items2.length - 1]!)[2] : insertPointBefore(removed, items2[to]!);
  return applyEdits(removed, [{ start: at, end: at, text }]);
}

/**
 * 이동 뒤에 **모든 별칭이 자기 앵커 정의보다 뒤에** 있는가(YAML 은 정의가 먼저 나와야 한다).
 *
 * 이것이 원문 이동의 유일한 앵커 위험이다(백로그 #70). 예전에는 이동이 제거 가드를 그대로 타서,
 * 앵커 정의 노드를 다른 컨테이너로 옮기기만 해도 "지우면 별칭이 해소되지 않는다" 로 거부됐고,
 * 반대로 별칭을 정의 앞으로 옮기면 손상 가드가 이유 없이 `UNREADABLE` 만 냈다.
 *
 * 판정은 오프셋 순서다. 같은 이름의 앵커가 여럿이면 별칭보다 앞선 것이 하나라도 있으면 해소된다
 * (어느 것에 묶이는지가 바뀌는 재바인딩은 보지 않는다 — 같은 이름을 두 번 정의한 문서에서만 생긴다).
 */
function assertAliasesAfterAnchors(src: string, movedId: string, verb = "Move"): void {
  const doc = YAML.parseDocument(src, { keepSourceTokens: true });
  const anchors = new Map<string, number>(); // 이름 → 가장 앞선 정의 offset
  const aliases: { name: string; at: number }[] = [];
  const noteAnchor = (n: YAML.Node): void => {
    if (n.anchor && n.range) anchors.set(n.anchor, Math.min(anchors.get(n.anchor) ?? Infinity, n.range[0]));
  };
  YAML.visit(doc, {
    Alias: (_k, a) => {
      const r = (a as YAML.Node).range;
      if (r) aliases.push({ name: a.source, at: r[0] });
    },
    Node: (_k, n) => noteAnchor(n),
    Pair: (_k, p) => {
      if (YAML.isNode(p.key)) noteAnchor(p.key);
    },
  });
  for (const a of aliases) {
    const def = anchors.get(a.name);
    if (def === undefined || def > a.at) {
      throw new SourcePatchError(
        `${verb}: moving ${movedId} there would put alias *${a.name} before the definition of anchor &${a.name}` +
          `; YAML requires the anchor to be defined first`,
      );
    }
  }
}

/** 그 부모의 자식 시퀀스(루트면 `nodes:`). 없거나 시퀀스가 아니면 `null`. */
function targetChildSeq(doc: YamlDocument, parentId: string | null): YAML.YAMLSeq | null {
  if (parentId === null) {
    const v = pairOf(rootMap(doc), "nodes")?.value;
    return YAML.isSeq(v) ? v : null;
  }
  const loc = locateNode(doc, parentId);
  if (!loc) return null;
  const v = pairOf(loc.map, "children")?.value;
  return YAML.isSeq(v) ? v : null;
}

/**
 * 캡처한 항목 텍스트를 `shift` 칸만큼 들여쓰기 이동. 내어쓸 공백이 부족한 줄이 있으면 `null` —
 * 억지로 자르면 YAML 구조가 깨지므로 폴백이 낫다.
 */
function shiftIndent(text: string, shift: number): string | null {
  if (shift === 0) return text;
  // **빈 줄 판정은 `trim()` 으로 한다.** `split("\n")` 은 CRLF 소스에서 줄 끝 `\r` 을 남기므로
  // CRLF 의 빈 줄은 `""` 가 아니라 `"\r"` 이다. 그것을 내용 있는 줄로 보면 선행 공백이 1칸(=`\r`)
  // 뿐이라 내어쓰기 폭에 미달해 이 함수가 `null` 을 돌려주고, 호출자가 재직렬화 폴백으로 떨어져
  // **주석과 빈 줄을 잃는다**(실측: CRLF 파일에서 빈 줄이 있는 노드를 옮기면 주석이 사라지고
  // 혼합 EOL 이 생겼다. LF 에서는 같은 op 가 온전했다).
  //
  // 빈 줄은 들여쓰기가 의미 없으므로 **그대로 통과시킨다** — 그러면 줄 끝 `\r` 도 함께 살아
  // EOL 이 유지되고, 늘리는 방향에서 빈 줄에 후행 공백이 생기지도 않는다.
  const isBlank = (l: string): boolean => l.trim() === "";
  const lines = text.split("\n");
  if (shift > 0) {
    const pad = " ".repeat(shift);
    return lines.map((l) => (isBlank(l) ? l : pad + l)).join("\n");
  }
  const cut = -shift;
  const out: string[] = [];
  for (const l of lines) {
    if (isBlank(l)) {
      out.push(l);
      continue;
    }
    if (l.length - l.trimStart().length < cut) return null;
    out.push(l.slice(cut));
  }
  return out.join("\n");
}

// ── node.rename ────────────────────────────────────────────────────

function renameNode(src: string, doc: YamlDocument, id: string, newId: string): Edit[] {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  if (locateNode(doc, newId)) throw new SourcePatchError(`The id already exists: ${newId}`);
  const edits: Edit[] = [];

  // 1) 노드 id 값 치환
  const idPair = loc.map.items.find((p) => keyName(p) === "id");
  if (idPair && idPair.value) {
    edits.push(replaceValueEdit(src, idPair.value as YNode, plainOrQuoted(newId)));
  }

  // 2) 엣지 from/to rewrite
  for (const info of edgeInfos(doc)) {
    if (info.from !== id && info.to !== id) continue;
    const next: EdgeDef = { ...info.base };
    if (next.from === id) next.from = newId;
    if (next.to === id) next.to = newId;
    const item = info.item;
    if (YAML.isScalar(item)) {
      edits.push(replaceValueEdit(src, item, JSON.stringify(serializeEdgeString(next))));
    } else if (YAML.isMap(item)) {
      if (info.from === id) edits.push(setMapField(src, doc, item, "from", newId));
      if (info.to === id) edits.push(setMapField(src, doc, item, "to", newId));
    }
  }

  // 3) 뷰 collapse/expand/match.nodes rewrite
  const views = doc.get("views", true);
  if (YAML.isSeq(views)) {
    for (const v of views.items) {
      if (!YAML.isMap(v)) continue;
      for (const listKey of ["collapse", "expand"] as const) {
        const seq = v.get(listKey, true);
        if (YAML.isSeq(seq)) edits.push(...rewriteScalarSeq(src, seq, id, newId));
      }
      const match = v.get("match", true);
      if (YAML.isMap(match)) {
        const nodesSel = match.get("nodes", true);
        if (YAML.isSeq(nodesSel)) edits.push(...rewriteScalarSeq(src, nodesSel, id, newId));
      }
    }
  }
  return edits;
}

function rewriteScalarSeq(src: string, seq: YAML.YAMLSeq, from: string, to: string): Edit[] {
  const edits: Edit[] = [];
  for (const it of seq.items) {
    if (YAML.isScalar(it) && it.value === from) {
      edits.push(replaceValueEdit(src, it as YNode, plainOrQuoted(to)));
    }
  }
  return edits;
}

// ── edge.add / remove / set ────────────────────────────────────────

function addEdge(src: string, doc: YamlDocument, edge: EdgeDef, index?: number): Edit {
  const str = serializeEdgeString(edge);
  const quoted = JSON.stringify(str); // R4: 항상 인용해 #tag 소실 방지
  const edgeItem = (dashIndent: number): string => `${pad(dashIndent)}- ${quoted}\n`;
  const root = rootMap(doc);
  const edgesPair = pairOf(root, "edges");
  if (edgesPair && isEmptySeqPair(edgesPair)) {
    // edges 키는 있는데 비어 있다 — 키를 새로 쓰면 중복 키가 된다.
    return fillEmptySeqEdit(src, root, edgesPair, [str], edgeItem);
  }
  // 빈 시퀀스는 위에서 처리했으므로 여기 오는 seq 는 항목이 있다.
  const seq = edgesPair?.value;
  if (YAML.isSeq(seq)) {
    // flow 시퀀스에는 블록 dash 항목을 붙일 수 없다 — 스타일을 유지해 인라인으로 넣는다.
    if (seq.flow === true) return insertFlowSeqItem(src, seq, quoted, index);
    const text = edgeItem(seqItemIndent(src, seq));
    if (index !== undefined && index >= 0 && index < seq.items.length) {
      const sibling = seq.items[index] as YNode;
      const at = insertPointBefore(src, sibling);
      return { start: at, end: at, text };
    }
    const at = seqAppendOffset(src, seq);
    const prefix = at > 0 && src[at - 1] !== "\n" ? "\n" : "";
    return { start: at, end: at, text: prefix + text };
  }
  // edges 키 없음 → 문서 끝에 생성
  const rootEnd = requireRange(rootMap(doc))[2];
  const insOff = Math.min(rootEnd, src.length);
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  return { start: insOff, end: insOff, text: `${prefix}edges:\n  - ${quoted}\n` };
}

function removeEdge(src: string, doc: YamlDocument, id: string): Edit {
  const info = edgeInfos(doc).find((e) => e.id === id);
  if (!info) throw new SourcePatchError(`No such edge: ${id}`);
  const pair = pairOf(rootMap(doc), "edges");
  const seq = pair?.value;
  if (!YAML.isSeq(seq)) throw new SourcePatchError("There is no edges sequence");
  return removeSeqItemEdit(src, doc, seq, info.item, pair ?? null);
}

/** EdgeString 문법으로 표현 가능한 필드 집합(§10). 이 밖의 필드가 있으면 객체 표기 필수. */
const EDGE_STRING_FIELDS = new Set(["from", "to", "kind", "tags", "label"]);

/** 변경 결과가 EdgeString 으로 무손실 왕복되면 그 문자열을, 아니면 null. */
function edgeStringIfExpressible(next: Record<string, unknown>): string | null {
  if (!Object.keys(next).every((k) => EDGE_STRING_FIELDS.has(k))) return null;
  const s = serializeEdgeString(next as unknown as EdgeDef);
  const p = parseEdgeString(s);
  if ("error" in p) return null;
  const norm = (e: Record<string, unknown>) => ({
    from: e.from,
    to: e.to,
    kind: e.kind ?? "default",
    tags: e.tags ?? [],
    label: e.label ?? null,
  });
  return JSON.stringify(norm(p.edge as unknown as Record<string, unknown>)) === JSON.stringify(norm(next))
    ? s
    : null;
}

/**
 * 이 항목이 **문자열 표기로 옮길 수 없는 것**을 갖고 있는가 — 주석·앵커·태그.
 *
 * §10.1 은 객체 엣지의 강등을 *"승격의 대칭 — 문자열 표기로 강등 … **무손실 왕복이 확인될 때만**"*
 * 으로 조건화했는데, `edgeStringIfExpressible` 은 **필드 표현 가능성만** 확인하고 주석은 세지 않았다.
 * 그래서 항목을 통째로 문자열로 갈아치우며 그 안 주석이 조용히 사라졌다 — 진단 0건, 손상 가드도
 * 유효 YAML 이라 침묵. **출하된 버튼 둘이 오늘 그 경로를 밟는다**: 엣지 인스펙터의 waypoints
 * "모두 제거" 와 마지막 waypoint 더블클릭 제거(백로그 #11 조사에서 실측).
 *
 * 그러므로 강등하지 않고 객체 표기를 유지한다 — §10.1 의 조건을 글자 그대로 구현하는 것이고,
 * 주석을 어디로 옮길지 정하는 #52 판단을 새로 만들지 않는다(옮기지 않으니까). 대가는 규범 표기가
 * 아닌 객체 엣지가 남는 것인데, 그것은 같은 문장이 이미 허용한 결과다.
 */
function hasUnportableTrivia(node: YNode): boolean {
  let found = false;
  const check = (n: { comment?: string | null; commentBefore?: string | null; anchor?: string; tag?: string }): void => {
    if (n.comment || n.commentBefore || n.anchor || n.tag) found = true;
  };
  check(node as YAML.Node);
  YAML.visit(node as YAML.Node, {
    Node: (_k, n) => { check(n); },
    Pair: (_k, p) => {
      if (p.key !== null && typeof p.key === "object") check(p.key as YAML.Node);
      if (p.value !== null && typeof p.value === "object") check(p.value as YAML.Node);
    },
  });
  return found;
}

function setEdgeField(src: string, doc: YamlDocument, id: string, field: string, value: unknown): Edit {
  const info = edgeInfos(doc).find((e) => e.id === id);
  if (!info) throw new SourcePatchError(`No such edge: ${id}`);
  const item = info.item;
  const next: Record<string, unknown> = { ...info.base };
  delete next.id;
  if (value === undefined) delete next[field];
  else next[field] = value;

  if (YAML.isMap(item)) {
    /**
     * 객체 엣지 → 문자열 표기 **강등**. §10.1 의 조건을 글자대로 구현한다(백로그 #76, 결정 (a)):
     *
     * > *"객체 엣지에서 EdgeString **표현 불가 필드를 제거** … `waypoints`/`style` 등을 지워
     * > `from/to/kind/tags/label` 만 남으면 규범 표기인 문자열로 되돌린다(무손실 왕복이 확인될 때만)"*
     *
     * **강등은 제거가 촉발한다 — 값 편집은 표기를 건드리지 않는다.** 예전에는 무엇을 했는지 보지
     * 않고 **사후 필드 집합**만 봤다. 그래서 손으로 맵 표기를 고른 엣지에서 `kind` 를 한 번 바꾸면
     * 항목이 통째로 한 줄 문자열이 됐다(실측):
     *
     *     - {from: a, to: b, kind: auth, label: "세션"}   →   - "a -> b : data | 세션"
     *
     * 표 머리가 `(그 외 무변경)` 이고 §10.2 가 diff 안정성을 두 번 근거로 드는 문서에서 그것은
     * 과잉이다 — 게다가 **undo 는 값·부모를 되돌리지만 표기는 되돌리지 않는다**(#74 와 같은 부류의
     * 손실). 그 충돌에 판례가 없어 #76 으로 세웠고 (a) 로 결정했다.
     *
     * 조건 둘을 모두 만족해야 강등한다:
     * 1. 이번 op 이 건드린 필드가 **EdgeString 으로 표현 불가**다(`waypoints`·`style`·`fromSide` 등).
     *    표현 가능한 필드(`label` 등)를 지운 것은 스펙이 말한 촉발 조건이 아니다.
     * 2. 남은 필드가 전부 표현 가능하고(`edgeStringIfExpressible`) 항목에 주석·앵커·태그가 없다
     *    (`hasUnportableTrivia` — 무손실 왕복 조건, 백로그 #11 에서 실측한 그 손실).
     *
     * **`value === undefined`(제거인가)를 따로 보지 않는다.** 표현 불가 필드에 값을 *넣으면* 그 키가
     * `next` 에 남아 `edgeStringIfExpressible` 이 어차피 `null` 을 준다 — 즉 "제거" 조건은 아래
     * 표현 가능성 검사에 이미 포함돼 있다. 두 번 쓰면 한쪽만 고쳐질 자리가 생기고, mutant 검증에서
     * 그 절을 지워도 아무 테스트가 깨지지 않는 것으로 확인했다(#60 의 `verified` 와 같은 판단).
     */
    const fieldIsUnportable = !EDGE_STRING_FIELDS.has(field);
    const demoted =
      fieldIsUnportable && !hasUnportableTrivia(item) ? edgeStringIfExpressible(next) : null;
    if (demoted !== null) return replaceValueEdit(src, item, JSON.stringify(demoted));
    // 아니면 해당 키만 최소 편집 — 표기는 사람이 고른 그대로 남는다.
    return setMapField(src, doc, item, field, value, KNOWN_KEYS.edge);
  }
  // 문자열 엣지: 변경 후에도 문자열로 표현 가능하면 문자열 유지, 아니면 객체(flow map) 승격 (§10)
  const asString = edgeStringIfExpressible(next);
  // **먼저 제자리 교체를 시도한다**(백로그 #60) — 값 전체를 재직렬화하면 사람이 맞춘 정렬 공백이
  // 사라진다. 확신할 수 없는 형태는 `null` 이 되어 아래 재직렬화로 후퇴한다.
  if (asString !== null && YAML.isScalar(item)) {
    const inPlace = inPlaceEdgeFieldEdit(src, item, field, value);
    if (inPlace !== null) return inPlace;
  }
  const text = asString !== null ? JSON.stringify(asString) : yamlFlow(next);
  return replaceValueEdit(src, item, text);
}

/**
 * EdgeString 스칼라 안에서 **한 필드만** 바꾸는 최소 편집 — 원문 정렬·공백을 그대로 둔다.
 *
 * 3단으로 확신을 쌓고, 어느 단계든 확신이 안 서면 `null` 을 돌려 호출자가 재직렬화로 후퇴한다
 * (`anchors.ts` 의 *"불투명으로 후퇴해 거부"* 와 같은 규율 — 틀린 오프셋으로 바이트를 자르지 않는다).
 *
 * 1. **값 오프셋 확정** — 인용 스타일마다 값이 시작하는 자리가 다르다. 이스케이프·줄접힘이 있으면
 *    소스 슬라이스와 파싱된 값이 달라지므로 거부한다(그때 스팬 산술이 어긋난다).
 * 2. **스팬 확정** — `edgeStringFieldSpan`(core)이 파서의 벗기기 순서를 되짚어 준다. 그 함수가
 *    자기검증까지 하므로 여기서 값 수준의 의미는 이미 보장돼 있다.
 * 3. **사후 재파싱** — YAML 수준의 함정이 남는다. 비인용 스칼라에서 공백 뒤 `#` 는 **주석**이라
 *    라벨·태그가 조용히 잘린다(실측: `- a -> b:k | 라벨` 의 라벨을 `샵 #포함` 으로 바꾸면 YAML 오류
 *    0건인데 값이 `샵` 이 된다). 편집한 소스를 다시 파싱해 **그 항목이 여전히 같은 엣지이고 의도한
 *    값이 살아남았는지** 확인한 뒤에만 돌려준다.
 *
 * > [!note] mutant 스윕이 이 방어를 **층으로** 확인했다 — 개별 제거가 서로에게 가려진다
 * > `1)` 의 인용 오프셋 검사와 `3)` 의 YAML 오류 검사를 각각 지워 봐도 테스트가 깨지지 않았다.
 * > 다른 층이 같은 입력을 잡기 때문이다(오프셋이 어긋나면 사후 재파싱이 걸러 내고, 그 반대도 된다).
 * > 그래서 **남긴다** — 논리적으로 서로를 포함하지 않고, 열거하지 못한 입력(단일 인용 `''`·블록
 * > 스칼라·flow 시퀀스)에서 각자 다른 실패를 막는 값싼 선행조건이다. `anchors.ts` 가 *"찾은 이름이
 * > `node.anchor` 와 다르면 불투명으로 후퇴해 거부"* 로 같은 규율을 쓴다: **틀린 오프셋으로 바이트를
 * > 자르지 않는다.** 반대로 `edgeStringFieldSpan` 에 뒀던 태그 전용 가드는 자기검증에 **논리적으로
 * > 포함돼** 지웠다(그 파일의 주석 참조) — 구분 기준은 "지우면 조용히 깨지는가" 다.
 */
function inPlaceEdgeFieldEdit(
  src: string,
  item: YAML.Scalar,
  field: string,
  value: unknown,
): Edit | null {
  if (field !== "kind" && field !== "tags" && field !== "label") return null;
  if (typeof item.value !== "string") return null;
  const raw = item.value;
  const r = (item as YAML.Node).range;
  if (r == null) return null;

  // ── 1) 값 오프셋
  let valueStart: number;
  const style = item.type;
  if (style === "QUOTE_DOUBLE" || style === "QUOTE_SINGLE") {
    // 인용 부호 안쪽이 값과 **글자 그대로** 같을 때만 — 이스케이프가 있으면 오프셋이 밀린다.
    if (src.slice(r[0] + 1, r[1] - 1) !== raw) return null;
    valueStart = r[0] + 1;
  } else if (style === "PLAIN") {
    if (src.slice(r[0], r[0] + raw.length) !== raw) return null;
    valueStart = r[0];
  } else {
    return null; // BLOCK_LITERAL/BLOCK_FOLDED — 줄바꿈이 섞여 스팬을 신뢰할 수 없다
  }

  // ── 2) 스팬
  const span = edgeStringFieldSpan(raw, field, value as string | readonly string[] | undefined);
  if (span === null) return null;
  // 새 텍스트를 호스트 인용 스타일로 이스케이프한다. 예전 경로는 `JSON.stringify(전체)` 라 이 문제를
  // 공짜로 피하고 있었으므로 빼먹으면 회귀다.
  let text = span.text;
  if (style === "QUOTE_DOUBLE") text = JSON.stringify(text).slice(1, -1);
  else if (style === "QUOTE_SINGLE") {
    if (text.includes("\n")) return null;
    text = text.replace(/'/g, "''");
  }
  const edit: Edit = { start: valueStart + span.start, end: valueStart + span.end, text };

  // ── 3) 사후 재파싱 — 이 항목이 여전히 같은 엣지인가
  const patched = src.slice(0, edit.start) + edit.text + src.slice(edit.end);
  let check: { data: unknown; doc: YamlDocument };
  try {
    check = parseDocument(patched);
  } catch {
    return null;
  }
  if (check.doc.errors.length > 0) return null;
  const before = parseEdgeString(raw);
  if ("error" in before) return null;
  const found = edgeInfos(check.doc).find((e) => e.from === before.edge.from && e.to === before.edge.to);
  if (found === undefined || !YAML.isScalar(found.item)) return null;
  const reparsed = parseEdgeString(String(found.item.value));
  if ("error" in reparsed) return null;
  /**
   * **의도한 값이 살아남았는가** — 여기까지 왔어도 YAML 이 값을 먹을 수 있다.
   *
   * 비인용 스칼라에서 `#` 는 **주석**이다: `- a -> b:k | L` 의 라벨을 `has#hash` 로 바꾸면 소스는
   * 문법 오류 없이 통과하는데 값이 `a -> b:k | has` 로 잘려 라벨이 `has` 가 된다(실측). 위 셋만
   * 보면(오류 0 · 스칼라 유지 · 파싱 성공) 그 손실을 못 잡는다.
   */
  const got = field === "kind" ? reparsed.edge.kind : field === "tags" ? reparsed.edge.tags : reparsed.edge.label;
  const want = field === "tags" ? (Array.isArray(value) ? [...(value as string[])] : value) : value;
  if (JSON.stringify(got ?? null) !== JSON.stringify(want ?? null)) return null;
  return edit;
}

// ── edge.reverse ───────────────────────────────────────────────────

/** 항목 안에 앵커나 별칭이 있는가 — 있으면 자리를 맞바꾸는 편집이 공유 값을 건드리거나 순서를 깬다. */
function hasAnchorOrAlias(node: YNode): boolean {
  let found = Boolean((node as YAML.Node).anchor) || YAML.isAlias(node);
  YAML.visit(node as YAML.Node, {
    Alias: () => {
      found = true;
      return YAML.visit.BREAK;
    },
    Node: (_k, n) => {
      if (n.anchor) {
        found = true;
        return YAML.visit.BREAK;
      }
      return undefined;
    },
  });
  return found;
}

/**
 * 방향 반전의 소스 편집(03-ux §8.2, 백로그 #85) — 표기를 바꾸지 않고 **자리만** 맞바꾼다.
 *
 * - 문자열 엣지: `reverseEdgeString`(core)이 두 id 자리를 원래 폭 그대로 바꾼다. 확신이 안 서면
 *   재직렬화로 후퇴한다(`setEdgeField` 와 같은 순서).
 * - 객체 엣지: `from`·`to` 값의 **원문 조각**을 맞바꾼다. 인용 스타일까지 그대로 옮겨 간다.
 *   `fromSide`/`toSide` 는 둘 다 있으면 값을, 하나만 있으면 키 이름을 바꾼다(core `reverseEdgeDef`
 *   가 존재 여부까지 맞바꾸는 것과 같은 결과). `waypoints` 는 다시 파싱한 뒤 `setEdgeField` 로
 *   뒤집은 목록을 쓴다.
 *
 * 앵커·별칭이 걸린 항목은 거부한다. 앵커 정의를 바꾸면 별칭 자리도 따라 바뀌는데 core 는 이 항목만
 * 바꾸므로 doc↔source 가 갈린다(ADR 0006 이 막는 "조용한 분기"). 별칭 항목(`- *e`)은 애초에
 * `edgeInfos` 가 보지 않아 "엣지 없음" 으로 끝난다.
 */
function reverseEdge(src: string, doc: YamlDocument, id: string): string {
  const info = edgeInfos(doc).find((e) => e.id === id);
  if (!info) throw new SourcePatchError(`No such edge: ${id}`);
  const item = info.item;
  if (hasAnchorOrAlias(item)) {
    throw new SourcePatchError(`An edge with an anchor or alias cannot be reversed: ${id}`);
  }
  const want = structuredClone(info.base) as EdgeDef;
  delete want.id;
  reverseEdgeDef(want);

  let out: string;
  if (YAML.isScalar(item)) {
    const inPlace = inPlaceReverseEdit(src, item);
    if (inPlace !== null) out = applyEdits(src, [inPlace]);
    else {
      const asString = edgeStringIfExpressible(want as unknown as Record<string, unknown>);
      out = applyEdits(src, [replaceValueEdit(src, item, asString !== null ? JSON.stringify(asString) : yamlFlow(want))]);
    }
  } else if (YAML.isMap(item)) {
    out = applyEdits(src, swapMapEndpoints(src, item));
    if (want.waypoints !== undefined && want.waypoints.length > 1) {
      const { doc: d2 } = parseDocument(out);
      const moved = edgeInfos(d2).find((e) => e.index === info.index);
      if (!moved) throw new SourcePatchError(`Could not find the edge after reversing it: ${id}`);
      out = applyEdits(out, [setEdgeField(out, d2, moved.id, "waypoints", want.waypoints)]);
    }
  } else {
    throw new SourcePatchError(`This edge notation cannot be reversed: ${id}`);
  }

  // 사후 확인 — 같은 자리의 엣지가 의도한 정의가 됐는가. 어긋나면 바이트를 내보내지 않는다.
  const { doc: after } = parseDocument(out);
  const got = edgeInfos(after).find((e) => e.index === info.index)?.base;
  const norm = (e: EdgeDef | undefined) => {
    if (e === undefined) return null;
    const c = { ...e } as Record<string, unknown>;
    delete c.id;
    return canonicalJson(c);
  };
  if (norm(got) !== norm(want)) throw new SourcePatchError(`Reversing the edge did not match the source: ${id}`);
  return out;
}

/** EdgeString 스칼라의 두 id 자리를 제자리에서 맞바꾼다. 확신이 안 서면 `null`(`inPlaceEdgeFieldEdit` 와 같은 규율). */
function inPlaceReverseEdit(src: string, item: YAML.Scalar): Edit | null {
  if (typeof item.value !== "string") return null;
  const raw = item.value;
  const r = (item as YAML.Node).range;
  if (r == null) return null;
  const style = item.type;
  let valueStart: number;
  if (style === "QUOTE_DOUBLE" || style === "QUOTE_SINGLE") {
    if (src.slice(r[0] + 1, r[1] - 1) !== raw) return null;
    valueStart = r[0] + 1;
  } else if (style === "PLAIN") {
    if (src.slice(r[0], r[0] + raw.length) !== raw) return null;
    valueStart = r[0];
  } else {
    return null;
  }
  const next = reverseEdgeString(raw);
  if (next === null) return null;
  let text = next;
  if (style === "QUOTE_DOUBLE") text = JSON.stringify(text).slice(1, -1);
  else if (style === "QUOTE_SINGLE") text = text.replace(/'/g, "''");
  return { start: valueStart, end: valueStart + raw.length, text };
}

/** 객체 엣지의 `from`/`to`(·`fromSide`/`toSide`) 자리를 맞바꾸는 편집들. */
function swapMapEndpoints(src: string, map: YAML.YAMLMap): Edit[] {
  const pair = (k: string) => map.items.find((p) => keyName(p) === k);
  const slice = (n: unknown): { start: number; end: number; text: string } => {
    const r = requireRange(n as YNode);
    return { start: r[0], end: r[1], text: src.slice(r[0], r[1]) };
  };
  const swapValues = (a: string, b: string): Edit[] => {
    const va = slice(pair(a)!.value);
    const vb = slice(pair(b)!.value);
    return [
      { start: va.start, end: va.end, text: vb.text },
      { start: vb.start, end: vb.end, text: va.text },
    ];
  };
  const edits = swapValues("from", "to");
  const fs = pair("fromSide");
  const ts = pair("toSide");
  if (fs && ts) edits.push(...swapValues("fromSide", "toSide"));
  else if (fs || ts) {
    const [p, from, to] = fs ? [fs, "fromSide", "toSide"] : [ts!, "toSide", "fromSide"];
    const k = slice(p.key);
    edits.push({ start: k.start, end: k.end, text: k.text.replace(from, to) });
  }
  return edits;
}

// ── view.upsert / remove ───────────────────────────────────────────

/**
 * 값 하나가 같은가 — 키 순서에 무관한 깊은 비교. **안 바뀐 필드를 건드리지 않기 위한 판정**이다.
 *
 * `JSON.stringify` 비교로는 부족하다: `{kinds: [a], mode: any}` 와 `{mode: any, kinds: [a]}` 는
 * 같은 뷰인데 문자열이 다르다. 그 차이로 편집을 내면 안 바뀐 필드의 바이트가 재작성된다.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * 기존 뷰 항목을 **필드 단위로** 고친다 — 항목을 통째로 다시 쓰지 않는다(백로그 #80).
 *
 * ## 왜 통째 재작성이 문제였나
 *
 * `serializeSeqItem` 은 원문 표기를 아예 보지 않는다. 그래서 값을 **한 글자도 안 바꾼**
 * `view.upsert` 만으로도 출하 픽스처가 다시 써졌다(실측): 한 줄 flow 뷰
 * `- {id: auth-view, label: 인증, match: {kinds: [auth]}, default: true}` 가 **6줄 블록으로
 * 폭발**하고(101줄 → 106줄), 이미 블록인 뷰도 안쪽 `match: {tags: [bedrock]}` 이 3줄로 터졌다.
 * 항목 안 줄끝 주석도 함께 사라졌다.
 *
 * ## 왜 지금까지 안 고쳤나 — 그리고 무엇이 바뀌었나
 *
 * `comments.test.ts` 가 이 동작을 **현행 고정**으로 잠가 두고 근거 셋을 적어 뒀다. 그중 둘이 닫혔다:
 * - 필드 단위는 앵커를 **보존**하게 되어 #9(앵커 값 치환의 doc↔source 의미 분기)에 들어간다 →
 *   **#9 는 #56 Phase 2 가 닫았다.** 이제 `planAnchorWrite`(ADR 0006 Phase 2)가 그 정책을 갖는다.
 * - 주석 "소실" 을 "낡음" 으로 바꾸는 판단은 #52 미결 → **#52 는 (a) 현행 유지로 확정**됐다.
 *
 * 셋째 지적("core 는 `structuredClone` 통째 교체라 필드 단위는 op 의미의 재정의다")은 살아 있고,
 * **결과 문서가 같으면 계약 위반이 아니다** 로 답한다: 아래 루프는 원문에만 있는 키를 지우고
 * 새 값에만 있는 키를 넣으므로 doc 결과가 통째 교체와 동일하다(테스트가 `hashValue` 로 고정).
 *
 * ## 왜 편집마다 다시 파싱하나
 *
 * `setMapField` 는 **추가**할 때 앵커 pair 의 값 끝에 줄을 붙인다. 필드 둘을 한꺼번에 추가하면
 * 같은 offset 을 두 편집이 노려 순서가 불안정해진다. op 사이에 재파싱하는 `applyOpsToSourceReported`
 * 와 같은 이유로 여기서도 필드마다 다시 읽는다 — 뷰 필드는 최대 11개라 비용이 무의미하다.
 */
function upsertViewFields(src: string, viewId: string, next: Record<string, unknown>): string {
  let out = src;
  for (const field of viewFieldsToTouch(src, viewId, next)) {
    const { data, doc } = parseDocument(out);
    const map = findViewMap(doc, viewId);
    // 도달할 수 없다 — 호출부가 찾아서 넘기고 `id` 는 `sameValue` 가 걸러 안 바뀐다. 그래도
    // `break` 로 조용히 멈추면 **반쯤 편집된 소스**가 나가므로 던진다(손상 가드가 op 를 취소한다).
    if (map === undefined) throw new SourcePatchError(`No such view: ${viewId}`);
    const cur = (findViewData(data, viewId) ?? {})[field];
    const want = next[field];
    if (sameValue(cur, want)) continue; // **안 바뀐 필드는 바이트를 건드리지 않는다**
    out = applyEdits(out, [setMapField(out, doc, map, field, want, KNOWN_KEYS.view)]);
  }
  return out;
}

/** 손댈 필드 = (원문에 있는 키) ∪ (새 값의 키). 전자만 있으면 삭제, 후자만 있으면 추가다. */
function viewFieldsToTouch(src: string, viewId: string, next: Record<string, unknown>): string[] {
  const map = findViewMap(parseDocument(src).doc, viewId);
  const existing = map === undefined ? [] : map.items.map((p) => keyName(p) ?? "").filter((k) => k !== "");
  const wanted = Object.keys(next).filter((k) => next[k] !== undefined);
  return [...new Set([...existing, ...wanted])];
}

function findViewMap(doc: YamlDocument, viewId: string): YAML.YAMLMap | undefined {
  const seq = pairOf(rootMap(doc), "views")?.value;
  if (!YAML.isSeq(seq)) return undefined;
  return seq.items.find((v) => YAML.isMap(v) && getStr(v, "id") === viewId) as YAML.YAMLMap | undefined;
}

function findViewData(data: unknown, viewId: string): Record<string, unknown> | undefined {
  const views = (data as { views?: unknown })?.views;
  if (!Array.isArray(views)) return undefined;
  return views.find((v) => (v as { id?: unknown })?.id === viewId) as Record<string, unknown> | undefined;
}

function upsertView(src: string, doc: YamlDocument, view: ViewDef): string {
  const root = rootMap(doc);
  const viewsPair = pairOf(root, "views");
  if (viewsPair && isEmptySeqPair(viewsPair)) {
    // views 키는 있는데 비어 있다 — 키를 새로 쓰면 중복 키가 된다.
    return applyEdits(src, [fillEmptySeqEdit(src, root, viewsPair, [view], (i) => serializeSeqItem(view, i))]);
  }
  // 빈 시퀀스는 위에서 처리했으므로 여기 오는 seq 는 항목이 있다.
  const views = viewsPair?.value;
  if (YAML.isSeq(views)) {
    const idx = views.items.findIndex((v) => YAML.isMap(v) && getStr(v, "id") === view.id);
    if (idx >= 0) {
      // **기존 항목은 필드 단위로 고친다**(#80) — flow 든 block 이든 원문 표기가 그대로 남는다.
      return upsertViewFields(src, view.id, view as unknown as Record<string, unknown>);
    }
    return applyEdits(src, [insertSeqItem(src, views, view)]);
  }
  // views 키 없음 → 문서 끝 생성. 지킬 원문이 없으므로 재직렬화가 맞다.
  const rootEnd = requireRange(rootMap(doc))[2];
  const insOff = Math.min(rootEnd, src.length);
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  return applyEdits(src, [{ start: insOff, end: insOff, text: `${prefix}views:\n${serializeSeqItem(view, 2)}` }]);
}

function removeView(src: string, doc: YamlDocument, id: string): Edit {
  const pair = pairOf(rootMap(doc), "views");
  const views = pair?.value;
  if (!YAML.isSeq(views)) throw new SourcePatchError("There is no views sequence");
  const target = views.items.find((v) => YAML.isMap(v) && getStr(v, "id") === id);
  if (!target) throw new SourcePatchError(`No such view: ${id}`);
  return removeSeqItemEdit(src, doc, views, target as YNode, pair ?? null);
}

// ── node.wrap / unwrap (백로그 #67) ───────────────────────────────
//
// 둘 다 **원문을 들어 옮긴다** — `relocateNode` 와 같은 이유다(재직렬화는 주석·flow 표기·컬럼 정렬을
// 지운다). 원문 이전이 성립하지 않는 표기(flow 시퀀스·flow 컨테이너·내어쓸 공백 부족)에서는 기존 op 의
// 합성으로 떨어진다. 합성은 각 op 의 기존 가드와 폴백을 그대로 물려받으므로, 빠른 경로가 판단하기
// 어려운 경우를 거기 맡기면 된다.
//
// **주석은 항목을 따라간다.** 예전 합성(`node.add` + `node.move` × n)은 이동이 주석을 출발지에 남기는
// 규칙(#52 (a)) 때문에, 묶인 항목 위의 주석이 그룹 블록 아래로 밀려 다음 형제를 설명하는 것처럼
// 남았다. 여기서는 항목마다 "자기 몫" 을 잘라 함께 옮긴다(`itemChunk`). 이동과 규칙이 다른 이유는,
// 묶기는 주석과 주인이 **나란히 같은 곳으로** 가기 때문이다 — 구역 헤더든 항목 설명이든 여전히 그
// 항목 바로 위에 있고, 없어지는 바이트가 없다.

/**
 * 항목의 **자기 몫** — 위쪽 주석 런 + 본문 + 본문보다 깊게 들여쓴 꼬리 주석.
 *
 * `range[2]` 를 쓰지 않는 이유(실측): 블록 맵 항목의 `range[2]` 는 **다음 항목의 설명 주석과 그 줄의
 * 들여쓰기까지** 먹는다(`- id: b ... # c 설명\n  ` 에서 끝난다). 그래서 경계를 들여쓰기로 직접 가른다.
 *
 * - 위쪽: dash 칸 이하로 들여쓴 주석 줄은 이 항목의 것이다(#38 의 `insertPointBefore` 와 같은 판정에
 *   들여쓰기 조건을 더했다). 런 맨 앞의 빈 줄은 넣지 않는다 — 넣으면 `children:` 바로 아래가 빈 줄로
 *   시작한다. 런 **가운데**의 빈 줄은 주석 사이에 있으므로 함께 간다.
 * - 아래쪽: dash 칸보다 **깊게** 들여쓴 줄은 전부 이 항목의 것이다. 주석도 마찬가지라, 깊은 주석은
 *   안쪽 꼬리로 따라오고 얕은 주석은 다음 항목의 설명으로 남는다.
 *
 * 끝은 언제나 줄 시작이다(마지막 줄에 개행이 없는 파일 끝만 예외).
 */
function itemChunk(src: string, item: YNode, dashCol: number): { start: number; end: number } {
  const r = requireRange(item);
  const lineStart = itemLineStart(src, item);
  let start = lineStart;
  let run = lineStart;
  while (run > 0) {
    const ls = lineStartOf(src, run - 1);
    const line = src.slice(ls, run - 1);
    const t = line.trim();
    if (t.startsWith("#")) {
      if (leadingSpaces(src, ls) > dashCol) break; // 앞 항목 안쪽의 꼬리 주석
      start = ls;
    } else if (t !== "") break;
    run = ls;
  }
  // 아래쪽은 **줄 단위로만** 가른다 — dash 칸보다 깊게 들여쓴 줄은 전부 이 항목의 것이다(본문 연속행,
  // 블록 스칼라 내용, 안쪽 꼬리 주석). `range[1]` 도 믿지 않는다: 자식 seq 의 마지막 항목 뒤에 꼬리
  // 주석이 있으면 컨테이너의 `range[1]` 이 다음 형제 줄 한가운데서 끝난다(실측). 빈 줄은 뒤에 깊은
  // 줄이 또 올 때만 함께 간다(블록 스칼라 안의 빈 줄).
  let end = lineEndAfter(src, Math.max(r[0], lineStart));
  let probe = end;
  while (probe < src.length) {
    const next = lineEndAfter(src, probe);
    if (src.slice(probe, next).trim() === "") {
      probe = next;
      continue;
    }
    if (leadingSpaces(src, probe) <= dashCol) break;
    end = next;
    probe = next;
  }
  return { start, end };
}

/** `at` 이 든 줄의 끝(개행 다음). 개행이 없으면 파일 끝. */
function lineEndAfter(src: string, at: number): number {
  const nl = src.indexOf("\n", at);
  return nl < 0 ? src.length : nl + 1;
}

/** 원문 조각들을 이어 붙인다 — 파일 끝에서 잘려 개행이 없는 조각에 개행을 채운다. */
function joinChunks(chunks: readonly string[]): string {
  return chunks.map((c) => (c.endsWith("\n") ? c : `${c}\n`)).join("");
}

/** 그 노드의 부모 id(루트면 `null`). 없으면 `undefined`. */
function parentIdOf(seq: YAML.YAMLSeq, id: string, parent: string | null = null): string | null | undefined {
  for (const it of seq.items) {
    if (!YAML.isMap(it)) continue;
    if (getStr(it, "id") === id) return parent;
    const ch = pairOf(it, "children")?.value;
    if (YAML.isSeq(ch)) {
      const hit = parentIdOf(ch, id, getStr(it, "id") ?? null);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

/**
 * `node.wrap` — core 와 같은 가드(빈 목록·중복·없는 노드·형제 아님·컨테이너 id 충돌)를 먼저 본다.
 * 컨테이너는 **첫 항목(문서 순서) 자리**에 들어가고, 자식 순서는 `ids` 순서다(core 계약).
 */
function wrapNode(src: string, doc: YamlDocument, ids: readonly string[], container: NodeDef): string {
  if (ids.length === 0) throw new SourcePatchError("Nothing to wrap");
  if (new Set(ids).size !== ids.length) throw new SourcePatchError("The ids to wrap contain duplicates");
  if (locateNode(doc, container.id)) throw new SourcePatchError(`The container id already exists: ${container.id}`);
  const locs = ids.map((id) => {
    const loc = locateNode(doc, id);
    if (!loc) throw new SourcePatchError(`No such node: ${id}`);
    return loc;
  });
  const seq = locs[0]!.parentSeq;
  if (locs.some((l) => l.parentSeq !== seq)) throw new SourcePatchError("The nodes to wrap must be siblings");
  const { children: _drop, ...head } = container;

  const inPlace = wrapInPlace(src, seq, locs, head);
  if (inPlace !== null) {
    assertAliasesAfterAnchors(inPlace, ids.join(", "), "Group");
    return inPlace;
  }
  // 합성 폴백 — 플레이스홀더 자식을 둔다(빈 컨테이너로 옮기면 이동이 재직렬화로 떨어진다, `grouping.ts`).
  const parentId = parentIdOf(nodesSeqOf(doc), ids[0]!) ?? null;
  let tmp = `${container.id}-tmp`;
  while (locateNode(doc, tmp)) tmp = `${tmp}_`;
  const insertAt = Math.min(...locs.map((l) => l.index));
  return applyOpsToSource(src, [
    { op: "node.add", parentId, index: insertAt, node: { ...head, children: [{ id: tmp }] } as NodeDef },
    ...ids.map((id): DocPatchOp => ({ op: "node.move", id, parentId: container.id })),
    { op: "node.remove", id: tmp },
  ]);
}

/**
 * 원문 이전 경로. 성립하지 않으면 `null`.
 *
 * 문서 순서로 이웃한 두 항목을 함께 묶으면, 뒤 항목의 몫은 **앞 항목의 끝에서** 시작한다 — 사이의 빈
 * 줄·주석이 전부 따라간다. 그래서 연속 선택의 몫은 원문의 한 구간이 되고, 풀면(`unwrapInPlace`) 같은
 * 바이트가 같은 자리로 돌아온다.
 */
function wrapInPlace(src: string, seq: YAML.YAMLSeq, locs: readonly NodeLoc[], head: Omit<NodeDef, "children">): string | null {
  if (seq.flow === true) return null;
  const items = seq.items as YNode[];
  const dash = seqItemIndent(src, seq);
  const wrapped = new Set(locs.map((l) => l.index));
  const chunkAt = new Map<number, { start: number; end: number }>();
  for (const i of [...wrapped].sort((a, b) => a - b)) {
    const own = itemChunk(src, items[i]!, dash);
    const prev = chunkAt.get(i - 1);
    chunkAt.set(i, prev ? { start: prev.end, end: own.end } : own);
  }
  // 컨테이너의 키는 dash + 2 칸, 자식 dash 는 키 칸 + 2(`addChildrenKey` 와 같은 관례) — 그래서 +4.
  const shift = 4;
  const children: string[] = [];
  for (const l of locs) {
    const c = chunkAt.get(l.index)!;
    const text = shiftIndent(joinChunks([src.slice(c.start, c.end)]), shift);
    if (text === null) return null;
    children.push(text);
  }
  const block = `${serializeSeqItem(head, dash)}${pad(dash + 2)}children:\n${children.join("")}`;
  const first = Math.min(...wrapped);
  const edits: Edit[] = [...chunkAt].map(([i, c]) => ({ start: c.start, end: c.end, text: i === first ? block : "" }));
  return applyEdits(src, edits);
}

/**
 * `node.unwrap` — 컨테이너를 자식들로 치환한다(순서 유지). 컨테이너 자신의 위쪽 주석은 그 자리에
 * 남고, 컨테이너의 다른 키는 컨테이너와 함께 사라진다(core 도 그 정의를 버리고 역연산에만 싣는다).
 */
function unwrapNode(src: string, doc: YamlDocument, id: string): string {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  const inPlace = unwrapInPlace(src, doc, loc);
  if (inPlace !== null) return inPlace;
  // 합성 폴백 — 자식을 하나씩 컨테이너 자리 앞으로 올리고, 빈 컨테이너를 지운다.
  const parentId = parentIdOf(nodesSeqOf(doc), id) ?? null;
  const ch = pairOf(loc.map, "children")?.value;
  const childIds = YAML.isSeq(ch) ? ch.items.filter(YAML.isMap).map((m) => getStr(m, "id")!) : [];
  return applyOpsToSource(src, [
    ...childIds.map((cid, i): DocPatchOp => ({ op: "node.move", id: cid, parentId, index: loc.index + i })),
    { op: "node.remove", id },
  ]);
}

function unwrapInPlace(src: string, doc: YamlDocument, loc: NodeLoc): string | null {
  if (loc.parentSeq.flow === true || loc.map.flow === true) return null;
  const chPair = pairOf(loc.map, "children");
  const ch = chPair?.value;
  if (!YAML.isSeq(ch) || ch.flow === true || ch.items.length === 0) return null;
  const dash = seqItemIndent(src, loc.parentSeq);
  const childDash = seqItemIndent(src, ch);
  const items = ch.items as YNode[];
  const outer = itemChunk(src, loc.map, dash);
  // `children` 가 마지막 키면 컨테이너 몫의 끝까지(자식 뒤에 붙은 컨테이너 수준 주석 포함) 올린다.
  // 아니면 뒤따르는 키는 컨테이너 데이터라 함께 버린다.
  const isLast = loc.map.items[loc.map.items.length - 1] === chPair;
  const liftStart = itemChunk(src, items[0]!, childDash).start;
  const liftEnd = isLast ? outer.end : itemChunk(src, items[items.length - 1]!, childDash).end;
  // 사라지는 부분(컨테이너 머리·다른 키)에 앵커가 있으면 합성으로 보낸다 — `node.remove` 의 가드가
  // 별칭이 남는지 판정하고 사유를 말한다.
  const graph = extractAnchorGraph(doc, src);
  const ownStart = itemLineStart(src, loc.map);
  if (graph.entries.some((e) => e.definition.range[0] >= ownStart && e.definition.range[0] < outer.end && (e.definition.range[0] < liftStart || e.definition.range[0] >= liftEnd))) {
    return null;
  }
  const lifted = shiftIndent(joinChunks([src.slice(liftStart, liftEnd)]), dash - childDash);
  if (lifted === null) return null;
  return applyEdits(src, [{ start: ownStart, end: outer.end, text: lifted }]);
}
