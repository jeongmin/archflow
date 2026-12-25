/**
 * EdgeString 단축표기 파서/직렬화 (schema §4.2, R4).
 *   "from -> to"                     kind=default
 *   "from -> to : kind"
 *   "from -> to : kind #t1 #t2"
 *   "from -> to : kind | 레이블"
 *   "from <-> to : kind"             양방향 → arrowStart=arrow (R4)
 *   "from -- to"                     무방향 → arrowEnd=none
 * EBNF: edge = id ws arrow ws id [ws ":" ws kind] {ws "#" tag} [ws "|" ws label]
 */
import type { EdgeDef, EdgeStyleOverride } from "./types.js";

export interface ParsedEdge {
  edge: EdgeDef;
  /** 원문(roundtrip 시 io 가 그대로 보존). */
  raw: string;
}

const ARROW_RE = /\s(<->|->|--)\s/;

export function parseEdgeString(raw: string): ParsedEdge | { error: string } {
  const s = raw.trim();
  const m = ARROW_RE.exec(s);
  if (!m) return { error: "no arrow (-> / <-> / --) found" };
  const arrow = m[1]!;
  const from = s.slice(0, m.index).trim();
  let rest = s.slice(m.index + m[0].length);

  // label ( | 뒤 전부 )
  let label: string | undefined;
  const barIdx = rest.indexOf("|");
  if (barIdx >= 0) {
    label = rest.slice(barIdx + 1).trim();
    rest = rest.slice(0, barIdx).trim();
  }

  // tags (#foo) — 우측에서 추출
  const tags: string[] = [];
  rest = rest.replace(/#([A-Za-z0-9_-]+)/g, (_, t) => {
    tags.push(t);
    return "";
  }).trim();

  // kind ( : 뒤 )
  let kind: string | undefined;
  let toPart = rest;
  const colonIdx = rest.indexOf(":");
  if (colonIdx >= 0) {
    kind = rest.slice(colonIdx + 1).trim() || undefined;
    toPart = rest.slice(0, colonIdx).trim();
  }
  const to = toPart.trim();

  if (!from) return { error: "the source node id is empty" };
  if (!to) return { error: "the target node id is empty" };

  const edge: EdgeDef = { from, to };
  if (kind) edge.kind = kind;
  if (tags.length) edge.tags = tags;
  if (label) edge.label = label;

  // arrow 정규화 (R4)
  const style: EdgeStyleOverride = {};
  if (arrow === "<->") style.arrowStart = "arrow";
  if (arrow === "--") style.arrowEnd = "none";
  if (Object.keys(style).length) edge.style = style;

  return { edge, raw };
}

/** EdgeDef → 표준 단축표기 문자열 (fmt / 엣지 생성 시). */
export function serializeEdgeString(e: EdgeDef): string {
  const bidir = e.style?.arrowStart === "arrow";
  const undirected = e.style?.arrowEnd === "none";
  const arrow = bidir ? "<->" : undirected ? "--" : "->";
  let s = `${e.from} ${arrow} ${e.to}`;
  if (e.kind && e.kind !== "default") s += ` : ${e.kind}`;
  for (const t of e.tags ?? []) s += ` #${t}`;
  if (e.label) s += ` | ${e.label}`;
  return s;
}

// ══════════════════════════════════════════════════════════════════
// 제자리 필드 교체 — 원문 공백·정렬을 보존한다 (백로그 #60)
// ══════════════════════════════════════════════════════════════════

/**
 * EdgeString 안에서 **한 필드의 스팬만** 돌려준다 — 값 전체를 재직렬화하지 않기 위해서다.
 *
 * ## 왜 필요한가
 *
 * `edge.set kind` 는 io 가 `serializeEdgeString` 으로 값을 **통째로 다시 써서** 원문의 정렬 공백을
 * 파괴했다(실측: 픽스처 14개 엣지의 콜론 컬럼 26 → 16~24 로 흩어지고, 되돌려도 72바이트가 영구히
 * 사라지며 완전 undo 뒤에도 `dirty` 가 남는다). 사람이 손으로 맞춘 컬럼은 P6·§10.1 이 지키라고 한
 * 바로 그것이고, #60 의 일괄 변경이 그 손실을 14배로 증폭한다.
 *
 * ## 어떻게 결정론이 보장되는가
 *
 * `parseEdgeString` 의 벗기기 순서(화살표 → label(첫 `|`) → tags(`#`) → kind(첫 `:`))를 **그대로
 * 되짚는다**. 그래서 이 함수와 파서가 갈라지면 곧바로 조용한 버그가 되므로 **같은 파일에 둔다**.
 *
 * 그리고 **자기검증**한다 — 계산한 편집을 적용해 다시 `parseEdgeString` 으로 읽어, 의도한 필드만
 * 바뀌고 나머지가 그대로인지 확인한 뒤에만 돌려준다. 확신할 수 없으면 `null` 이고, 그러면 호출자가
 * 기존 재직렬화로 후퇴한다(`anchors.ts` 의 *"불투명으로 후퇴해 거부"* 와 같은 모양).
 *
 * ## `null` 이 되는 경우
 *
 * - **태그가 필드 텍스트를 갈라 놓았다** — `"a -> b : k1 #t k2"` · `"a -> b : #t k"`. 파서는 태그를
 *   먼저 벗기므로 kind 가 `k1 k2` 인데, 그것은 원문에서 **연속 스팬이 아니다**.
 * - **그 필드가 없어 새로 넣어야 한다** — 삽입 자리·구분자(` : `, ` | `)를 만들어야 하므로 정렬을
 *   보존할 대상 자체가 없다. 재직렬화가 정직하다.
 * - **필드를 지운다**(`next === undefined`) — 구분자까지 사라지므로 정렬이 원리적으로 유지될 수 없다.
 * - 자기검증 실패(위 절).
 *
 * 실측 폴백률: 두 픽스처 110/110 · 정상 문법 퍼즈 80,000/80,000 에서 **0%**. 적대적 퍼즈(태그를
 * 임의 위치에 꽂은 인공 분포)에서만 32% 다 — "있어야 하지만 거의 안 밟히는 안전망" 이다.
 *
 * @param raw EdgeString 값 문자열(YAML 인용 부호 **밖**은 호출자 소관).
 * @returns `raw` 기준 오프셋. 인용·이스케이프는 io 가 얹는다.
 */
export function edgeStringFieldSpan(
  raw: string,
  field: "kind" | "tags" | "label",
  next: string | readonly string[] | undefined,
): { start: number; end: number; text: string } | null {
  if (next === undefined) return null; // 제거는 구분자까지 지운다 — 정렬 보존 불가
  const m = ARROW_RE.exec(raw);
  if (m === null) return null;
  const afterArrow = m.index + m[0].length;

  const barIdx = raw.indexOf("|", afterArrow);
  const hasLabel = barIdx >= 0;

  if (field === "label") {
    if (!hasLabel) return null; // 삽입
    const text = String(next);
    if (text.includes("|") || text.includes("\n")) return null; // 구분자를 깨뜨린다
    const span = trimmedSpan(raw, barIdx + 1, raw.length);
    return verified(raw, span.start, span.end, text, field, next);
  }

  // kind·tags 는 label 앞 구간에서 찾는다.
  const zoneEnd = hasLabel ? barIdx : raw.length;
  const colonIdx = indexOfIn(raw, ":", afterArrow, zoneEnd);

  if (field === "kind") {
    if (colonIdx < 0) return null; // 삽입
    const text = String(next);
    // 새 값이 구분자·태그 문자를 담으면 문법이 달라진다 — 재직렬화에 맡긴다.
    if (/[:#|\s]/.test(text)) return null;
    const firstTag = firstTagIndex(raw, colonIdx + 1, zoneEnd);
    const kindEnd = firstTag < 0 ? zoneEnd : firstTag;
    const span = trimmedSpan(raw, colonIdx + 1, kindEnd);
    if (span.start === span.end) return null; // `:` 뒤가 비어 있다(kind 부재와 같다) → 삽입
    // 태그가 kind 를 갈라 놓은 경우(`"a -> b : k1 #t k2"`)는 **`verified` 가 잡는다** — 그 자리를
    // 치환하면 kind 가 `"x  k2"` 가 되어 의도한 값과 다르다(실측). 전용 가드(`tailIsOnlyTags` 를
    // kind 에도 걸기)를 뒀다가 지웠다: mutant 로 지워 봐도 테스트가 안 깨져서(= 자기검증이 이미
    // 덮고 있어서) **구분되지 않는 죽은 방어**였다. 이 리포는 가드를 남길 때 "지우면 조용히 깨진다"
    // 를 근거로 삼는데 그것이 성립하지 않았다.
    return verified(raw, span.start, span.end, text, field, next);
  }

  // tags — 태그 전체를 한 덩어리로 교체한다. 원문 태그가 연속(사이에 태그 아닌 글자가 없음)일 때만.
  const tagStart = firstTagIndex(raw, afterArrow, zoneEnd);
  if (tagStart < 0) return null; // 삽입
  if (!tailIsOnlyTags(raw, tagStart, zoneEnd)) return null;
  const list = Array.isArray(next) ? next : [String(next)];
  if (list.length === 0) return null; // 전부 제거 = 구분자 소멸
  if (list.some((t) => !/^[A-Za-z0-9_-]+$/.test(t))) return null; // 파서가 못 읽는 태그
  const span = trimmedSpan(raw, tagStart, zoneEnd);
  return verified(raw, span.start, span.end, list.map((t) => `#${t}`).join(" "), field, next);
}

/** `[from, to)` 안에서 문자를 찾는다. 못 찾으면 `-1`. */
function indexOfIn(s: string, needle: string, from: number, to: number): number {
  const i = s.indexOf(needle, from);
  return i < 0 || i >= to ? -1 : i;
}

/** `[from, to)` 안 첫 태그(`#`)의 위치. 파서의 태그 정규식과 같은 모양만 센다. */
function firstTagIndex(s: string, from: number, to: number): number {
  for (let i = from; i < to; i++) {
    if (s[i] === "#" && /[A-Za-z0-9_-]/.test(s[i + 1] ?? "")) return i;
  }
  return -1;
}

/** `[from, to)` 가 태그와 공백만으로 이루어졌는가. */
function tailIsOnlyTags(s: string, from: number, to: number): boolean {
  return s.slice(from, to).replace(/#[A-Za-z0-9_-]+/g, "").trim() === "";
}

/** `[from, to)` 에서 양끝 공백을 뺀 스팬. 비어 있으면 `start === end`. */
function trimmedSpan(s: string, from: number, to: number): { start: number; end: number } {
  let a = from;
  let b = to;
  while (a < b && /\s/.test(s[a]!)) a++;
  while (b > a && /\s/.test(s[b - 1]!)) b--;
  return { start: a, end: b };
}

/**
 * **자기검증** — 계산한 편집을 적용해 다시 파싱하고, 의도한 필드만 바뀌었는지 확인한다.
 *
 * 이 함수가 이 파일의 안전 보장이다. 스팬 산술이 틀리거나 파서의 비대칭(예: kind 가 첫 콜론 뒤
 * **전부**라 `"a -> b : k : more"` 의 kind 가 `"k : more"` 다)에 걸리면 여기서 걸러진다.
 */
function verified(
  raw: string,
  start: number,
  end: number,
  text: string,
  field: "kind" | "tags" | "label",
  next: string | readonly string[],
): { start: number; end: number; text: string } | null {
  const before = parseEdgeString(raw);
  if ("error" in before) return null;
  const after = parseEdgeString(raw.slice(0, start) + text + raw.slice(end));
  if ("error" in after) return null;
  const a = before.edge;
  const b = after.edge;
  // 나머지 필드가 전부 같아야 한다.
  if (a.from !== b.from || a.to !== b.to) return null;
  if (JSON.stringify(a.style ?? null) !== JSON.stringify(b.style ?? null)) return null;
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  if (field !== "kind" && !same(a.kind, b.kind)) return null;
  if (field !== "tags" && !same(a.tags, b.tags)) return null;
  if (field !== "label" && !same(a.label, b.label)) return null;
  // 의도한 필드가 원하는 값이 됐어야 한다.
  const want = field === "tags" ? (Array.isArray(next) ? [...next] : [String(next)]) : String(next);
  const got = field === "kind" ? b.kind : field === "tags" ? b.tags : b.label;
  if (!same(got, want)) return null;
  return { start, end, text };
}

/**
 * EdgeString 의 출발·도착 id 를 **제자리에서** 맞바꾼다 — 방향 반전(03-ux §8.2, 백로그 #85).
 *
 * 재직렬화(`serializeEdgeString`)로 반전하면 손으로 맞춘 컬럼 정렬이 사라진다(`edgeStringFieldSpan`
 * 이 kind 에서 막은 것과 같은 손실이다). 그래서 두 id 자리만 바꾸고 공백으로 컬럼을 맞춘다:
 *
 * - **구분자 컬럼**(`:`·`#`·`|`)은 새 id 가 들어가는 한 언제나 지킨다. 두 id 를 맞바꾸면 길이 합이
 *   같으므로, 정렬하지 않은 문서(`a -> circle : k`)도 그대로 `circle -> a : k` 가 된다.
 * - **화살표 컬럼**은 출발 id 뒤에 정렬 공백이 있을 때만 지킨다. 공백이 없던 문서에 새로 공백을
 *   끼워 넣지 않기 위해서다.
 *
 * 예: `"user   -> circle   : access"` → `"circle -> user     : access"` (두 컬럼 유지)
 *
 * 화살표는 그대로다. `<->`·`--` 도 from/to 는 바뀐다(대칭이라 화면은 같지만 파생 id 는 바뀐다).
 * 자기검증을 통과하지 못하면 `null` — 호출자가 재직렬화로 후퇴한다.
 */
export function reverseEdgeString(raw: string): string | null {
  const before = parseEdgeString(raw);
  if ("error" in before) return null;
  const m = ARROW_RE.exec(raw);
  if (m === null) return null;
  const lead = raw.length - raw.trimStart().length;
  const arrowStart = m.index; // 화살표 앞 공백 한 칸의 자리
  const toStart = m.index + m[0].length;
  const barIdx = raw.indexOf("|", toStart);
  const zoneEnd = barIdx >= 0 ? barIdx : raw.length;
  const cands = [indexOfIn(raw, ":", toStart, zoneEnd), firstTagIndex(raw, toStart, zoneEnd), barIdx].filter(
    (i) => i >= 0,
  );
  const delim = cands.length > 0 ? Math.min(...cands) : -1;
  const { from, to } = before.edge;

  const fromRegion = raw.slice(lead, arrowStart);
  /**
   * 화살표 컬럼 정렬의 증거는 **출발 id 뒤의 여분 공백뿐**이다. 도착 id 뒤 공백은 구분자 컬럼의
   * 증거라 쓸 수 없다 — 픽스처(`"user -> circle       : access"`)가 `:` 만 맞추고 화살표는 맞추지
   * 않는데, 그것까지 화살표 정렬로 읽으면 없던 공백이 생긴다(실측).
   *
   * 대가: 화살표까지 맞춘 문서에서 컬럼을 꽉 채우는 id 가 출발 자리로 오면, 한 줄만 보고는 정렬
   * 여부를 알 수 없어 되돌릴 때 화살표 컬럼을 잃는다. 스튜디오 undo 는 역연산이 아니라 편집 전
   * 소스로 되돌리므로(#74) 사용자 표면의 바이트 손실은 아니다.
   */
  const aligned = fromRegion.length > fromRegion.trimEnd().length;
  const fromText = aligned ? to.padEnd(fromRegion.length) : to;
  const arrow = raw.slice(arrowStart, toStart);
  const head = raw.slice(0, lead) + fromText + arrow;
  let out: string;
  if (delim < 0) {
    // 뒤에 아무것도 없다 — 채울 컬럼이 없으니 원문의 꼬리 공백만 남긴다.
    out = head + from + raw.slice(toStart + to.length);
  } else {
    out = head + from.padEnd(Math.max(delim - head.length, from.length + 1)) + raw.slice(delim);
  }
  const after = parseEdgeString(out);
  if ("error" in after) return null;
  const a = before.edge;
  const b = after.edge;
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  if (b.from !== a.to || b.to !== a.from) return null;
  if (!same(a.kind, b.kind) || !same(a.tags, b.tags) || !same(a.label, b.label) || !same(a.style, b.style)) {
    return null;
  }
  return out;
}
