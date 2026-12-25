/**
 * 앵커 그래프 — "이 앵커에 별칭이 몇 개, 어디에 있는가" 를 아는 유일한 곳(ADR 0006, 백로그 #56).
 *
 * ## 왜 필요한가
 *
 * YAML 앵커(`&a`)/별칭(`*a`)은 엑셀의 `=A1` 참조다. 이 에디터는 장부를 둘 쓴다 — core(메모리)와
 * io(텍스트). 앵커된 값을 건드리는 편집에서 **두 장부가 다른 말을 한다**: core 의 `node.set` 은 한
 * 노드만 바꾸는데, io 가 앵커 **정의**를 치환하면 별칭 사이트 전부가 바뀐다.
 *
 * 그동안 앵커 처리는 부딪힌 자리마다 임시 규칙으로 자라 여섯 벌이 됐고, 서로 어긋났다 — 같은
 * 문서에서 flow 시퀀스 항목이 2개면 제거를 **거부**하는데 1개면 **조용히 지웠다**. 근본 원인은
 * 하나였다: **별칭이 몇 개인지 아무도 몰랐다.** 그것을 알면 여섯 규칙이 하나가 된다 —
 *
 *   > 별칭이 편집 스팬 **밖**에 남는 앵커 정의는 지우지도 대체하지도 않는다.
 *
 * ## 왜 io 가 소유하는가
 *
 * 앵커는 **바이트 오프셋을 가진 소스 표현** 개념이고 core 는 바이트를 모른다(01-schema §7.3:
 * "앵커는 파스 단계에서 전개되므로 스키마와 무관"). core 에 앵커 개념을 넣지 않는다.
 *
 * ## 왜 곁테이블인가 — 참조 공유에 기대면 안 된다
 *
 * `toJS()` 는 별칭을 **같은 JS 객체**로 준다(실측). 그래서 "참조가 같으면 별칭" 으로 판정하고 싶어
 * 지는데, `structuredClone`(applyOps)·필드 대입·JSON 왕복이 그 공유를 **조용히 끊는다**. 타입
 * 어디에도 "이 값은 공유될 수 있다" 가 적혀 있지 않은 보이지 않는 불변식이라, 이 리포가 반복해서
 * 데인 종류의 것이다. 명시적으로 뽑아서 명시적으로 나른다.
 */
import * as YAML from "yaml";

type YamlDocument = YAML.Document;

/** 앵커 정의 또는 별칭이 있는 자리. */
export interface AnchorSite {
  /** 진단 `path` 와 **같은 좌표계**(R34) — `["nodes", 0, "style"]`. 소스맵·소유자 해석이 이것을 쓴다. */
  path: readonly (string | number)[];
  /** 그 자리의 노드 range `[start, end)`. */
  range: readonly [number, number];
}

export interface AnchorEntry {
  name: string;
  definition: AnchorSite;
  /**
   * `&name` **토큰 자신의** 스팬. 노드 range **밖**이라 따로 들고 있어야 한다 — #39(삽입이 앵커를
   * 가로챈다)·#53(제거가 앵커를 남겨 `""` 키를 만든다)의 기전이 정확히 이것이다.
   *
   * `null` = **불투명**. 토큰을 특정하지 못했다(변칙 표기). 그 앵커가 걸린 편집은 보수적으로
   * 거부한다 — 모르는 채로 바이트를 옮기지 않는다.
   */
  token: readonly [number, number] | null;
  /** `*name` 사이트들, 문서 순서. */
  aliases: readonly AnchorSite[];
}

export interface AnchorGraph {
  /**
   * 앵커 정의들, **문서 순서**. 미해소 별칭(정의 없는 `*x`)은 파서·손상 가드 소관이라 여기 없다.
   *
   * 이름을 키로 한 맵이 **아니다**: 같은 이름을 두 번 정의해도 YAML 은 오류도 경고도 내지 않고
   * (실측), 별칭은 **자기 앞의 가장 가까운** 정의에 묶인다. 맵으로 두면 정의 하나가 조용히
   * 사라지고 "이 정의를 지우면 별칭이 뜨는가" 판정이 틀린다 — 첫 정의를 지울 때 그 사이의
   * 별칭이 끊기는데도 통과시킨다.
   */
  entries: readonly AnchorEntry[];
  /** 파생 원본의 길이 — 낡은 그래프를 쓰는 실수를 싸게 잡는다. */
  sourceLength: number;
}

const EMPTY: AnchorGraph = { entries: [], sourceLength: -1 };

/** 앵커가 하나도 없는 문서의 그래프(할당 없이 공유). */
export function emptyAnchorGraph(): AnchorGraph {
  return EMPTY;
}

/**
 * `[from, to)` 안의 주석을 공백으로 덮은 사본.
 *
 * **주석을 만난 뒤에 건너뛰는 것으로는 부족하다** — 주석의 **마지막 토큰**이 같은 이름의 `&x` 면
 * 역스캔이 주석 안의 그것을 먼저 집는다(`- &x # ref &x`). 그 오프셋으로 삽입·제거하면 결과가
 * **유효한 YAML** 이라 손상 가드가 침묵하고, 새 항목이 주석에 먹혀 조용히 사라진다(실측).
 * 그래서 스캔 **전에** 주석을 지운다.
 *
 * `#` 이 앵커 **이름**에 들어갈 수 있으므로(`&a#b` 는 유효하다 — 이름 종료 문자는 공백과
 * `,[]{}` 뿐이다) **앞이 공백인 `#`** 만 주석으로 본다. props 영역에는 인용부호가 올 수 없어
 * 따옴표 상태 추적은 필요 없다.
 */
function maskComments(src: string, from: number, to: number): string {
  const buf = src.split("");
  let i = from;
  while (i < to) {
    if (src[i] === "#" && (i === 0 || /\s/.test(src[i - 1] ?? ""))) {
      while (i < to && src[i] !== "\n") buf[i++] = " ";
    } else i++;
  }
  return buf.join("");
}

/**
 * `&name` 토큰의 스팬을 노드 range **앞**에서 역스캔으로 찾는다.
 *
 * `srcToken.props` 를 쓰려 했으나 노드 레벨에서 `undefined` 다(실측 16종). range 와 앵커 사이에 올
 * 수 있는 것은 공백·줄바꿈·태그·주석뿐이므로 그것들을 건너뛰며 뒤로 간다. 전방 토크나이저는 못
 * 쓴다 — verbatim 태그(`!<tag:e.com,1:t>`)에 `,`·`:` 가 들어가고, block 맵의 첫 키 앵커는 컨테이너
 * range **밖**이라 왼쪽 경계를 정할 수 없다.
 *
 * **찾은 이름이 `node.anchor` 와 다르면 `null`(불투명)** — 스캐너가 헷갈린 것이고, 틀린 오프셋으로
 * 바이트를 자르느니 보수적으로 거부하는 편이 낫다. 이 자기검증이 변칙 표기에 대한 안전망이다
 * (실측된 유일한 불투명 케이스: `m: &mm\n  &k key: v` — 맵 range 가 첫 키 앵커 뒤라 `&k` 를 먼저 만난다).
 */
/**
 * 노드 range 앞의 **props 토큰**(앵커 `&x`·태그 `!!str`)을 뒤에서부터 훑는다.
 *
 * 둘은 순서가 바뀔 수 있고(`&x !!str` / `!!str &x` 둘 다 유효) 사이에 주석·줄바꿈이 낄 수 있다.
 * 훑다가 props 가 아닌 것을 만나면 멈춘다.
 */
function scanProps(src: string, node: YAML.Node): { anchor: [number, number] | null; earliest: number } | null {
  if (node.range == null) return null;
  const at = node.range[0];
  // 512자면 태그·주석·들여쓰기를 다 합쳐도 충분하다. 넘어가면 변칙이므로 불투명이 맞다.
  const floor = Math.max(0, at - 512);
  const v = maskComments(src, floor, at);
  let anchor: [number, number] | null = null;
  let earliest = at;
  let i = at;
  while (i > floor) {
    while (i > floor && /\s/.test(v[i - 1] ?? "")) i--;
    let j = i;
    // 토큰 시작까지. 앵커 이름의 **종료 문자는 공백과 `,[]{}` 뿐**이므로(실측 33자 스윕) 그
    // 집합에서 멈춘다. 공백만 보면 `[&x one]` 에서 `[` 를 삼켜 토큰을 놓친다.
    while (j > floor && !/[\s[\]{},]/.test(v[j - 1] ?? "")) j--;
    if (j === i) break;
    const head = v[j] ?? "";
    if (head !== "&" && head !== "!") break; // props 가 아닌 것 — 여기서 멈춘다
    /**
     * 토큰 경계 — **이중 방어**다. 위 토큰 스캔이 이미 `[\s[\]{},]` 에서 멈추므로 여기 오는
     * `before` 는 사실상 늘 그 집합이고, mutant 스윕이 이 검사를 지워도 **아무 테스트도 울지
     * 않았다**(= 지금은 도달 불가). 남기는 이유는 스캔의 멈춤 집합을 나중에 좁히면 이것이 유일한
     * 방어가 되기 때문이다. `,`·`[`·`{` 는 flow 표기가 실제로 쓰는 문맥이라 빠지면 안 되고
     * (`[&x one]`, 쉼표 뒤 공백 없는 `[one,&x two]`, `{&k a: 1}`), `?` 는 명시 키(`? &k key`).
     */
    const before = j === 0 ? "\n" : (v[j - 1] ?? "\n");
    if (!/[\s[{,\-:?]/.test(before)) break;
    if (head === "&") anchor = [j, i];
    earliest = j;
    i = j;
  }
  return { anchor, earliest };
}

export function anchorTokenSpan(src: string, node: YAML.Node): readonly [number, number] | null {
  const name = node.anchor;
  if (name === undefined) return null;
  const props = scanProps(src, node);
  if (props?.anchor == null) return null;
  // **자기검증** — 찾은 이름이 다르면 스캐너가 헷갈린 것이다. 불투명으로 후퇴한다.
  return src.slice(props.anchor[0], props.anchor[1]) === `&${name}` ? props.anchor : null;
}

/**
 * 이 노드가 **차지하는 자리의 시작** — props(앵커·태그)가 있으면 그 앞, 없으면 range 시작.
 *
 * 항목을 지울 때 props 를 남기면 **다음 항목에 재바인딩된다**. 앵커는 별칭 의미가 바뀌고, 태그는
 * 타입이 바뀐다(실측: `[!!map {id: x}, {id: y}]` 에서 x 를 지우면 `[!!map {id: y}]` — y 가 태그를
 * 물려받는다). 둘 다 결과가 유효한 YAML 이라 손상 가드도 진단도 침묵하는 조용한 변경이다.
 */
export function nodeStartWithProps(src: string, node: YAML.Node): number {
  const props = scanProps(src, node);
  return props?.earliest ?? node.range?.[0] ?? 0;
}

/**
 * `YAML.visit` 의 `(key, path)` 를 진단 `path` 좌표계로 옮긴다.
 *
 * 방문 경로는 `Document > YAMLMap > Pair > YAMLSeq …` 처럼 컨테이너와 Pair 가 섞여 있다. 우리가
 * 원하는 것은 `["nodes", 0, "style"]` 이므로 **Pair 는 키 이름 하나로, 시퀀스는 인덱스 하나로**
 * 접는다. 키가 스칼라가 아니면(복합 키) 그 가지는 경로를 만들 수 없어 `null` 이다.
 */
function pathOf(key: unknown, path: readonly unknown[]): (string | number)[] | null {
  const out: (string | number)[] = [];
  for (let i = 1; i < path.length; i++) {
    const parent = path[i - 1];
    const cur = path[i];
    if (YAML.isPair(cur)) continue; // Pair 자체는 좌표를 만들지 않는다 — 다음 단계에서 키로 해소
    if (YAML.isPair(parent)) {
      const k = (parent as YAML.Pair).key;
      if (!YAML.isScalar(k) || typeof k.value !== "string") return null;
      out.push(k.value);
    } else if (YAML.isSeq(parent)) {
      const idx = (parent as YAML.YAMLSeq).items.indexOf(cur as never);
      if (idx < 0) return null;
      out.push(idx);
    }
  }
  // 마지막 한 칸 — 방문 대상 자신이 Pair 의 값이면 그 키, 시퀀스 항목이면 그 인덱스.
  const last = path[path.length - 1];
  if (YAML.isPair(last)) {
    const k = (last as YAML.Pair).key;
    if (!YAML.isScalar(k) || typeof k.value !== "string") return null;
    out.push(k.value);
  } else if (typeof key === "number") {
    out.push(key);
  }
  return out;
}

const rangeOf = (n: YAML.Node): readonly [number, number] | null =>
  n.range == null ? null : [n.range[0], n.range[1]];

/**
 * 문서에서 앵커·별칭을 한 바퀴로 뽑는다.
 *
 * **호출자 계약**: io 의 각 op 는 **자기가 방금 파싱한 `ydoc`** 에서 새로 뽑아야 한다. op 배치
 * 안에서는 소스가 op 마다 바뀌므로 바깥에서 만든 그래프는 언제나 낡았다. 스토어는 반대로
 * 커밋된 소스에서 한 번 뽑아 스냅샷에 싣는다(읽기 전용).
 */
export function extractAnchorGraph(doc: YamlDocument, source: string): AnchorGraph {
  const defs: { name: string; site: AnchorSite; token: readonly [number, number] | null }[] = [];
  const aliases: { name: string; site: AnchorSite }[] = [];

  YAML.visit(doc, {
    Node(key, node, path) {
      if (node.anchor === undefined) return;
      const range = rangeOf(node);
      const p = pathOf(key, path);
      if (range === null || p === null) return;
      defs.push({ name: node.anchor, site: { path: p, range }, token: anchorTokenSpan(source, node) });
    },
    Alias(key, node, path) {
      const range = rangeOf(node);
      const p = pathOf(key, path);
      if (range === null || p === null) return;
      aliases.push({ name: node.source, site: { path: p, range } });
    },
  });
  if (defs.length === 0) return EMPTY;

  // 별칭은 **자기 앞의 가장 가까운 같은 이름 정의**에 묶는다(실측: `&x 1 / *x / &x 2 / *x`
  // → 앞의 별칭은 1, 뒤의 별칭은 2). 앵커 토큰 위치가 정의의 실제 시작이므로 그것으로 비교하되,
  // 불투명(토큰 미상)이면 값 range 로 대신한다.
  const startOf = (d: (typeof defs)[number]): number => d.token?.[0] ?? d.site.range[0];
  const bucket = new Map<number, AnchorSite[]>();
  for (const a of aliases) {
    let best = -1;
    let bestAt = -1;
    defs.forEach((d, i) => {
      if (d.name !== a.name) return;
      const at = startOf(d);
      if (at < a.site.range[0] && at > bestAt) {
        best = i;
        bestAt = at;
      }
    });
    if (best < 0) continue; // 앞선 정의가 없다 = 미해소 — 파서·손상 가드 소관
    const list = bucket.get(best) ?? [];
    list.push(a.site);
    bucket.set(best, list);
  }

  const entries: AnchorEntry[] = defs.map((d, i) => ({
    name: d.name,
    definition: d.site,
    token: d.token,
    aliases: bucket.get(i) ?? [],
  }));
  return { entries, sourceLength: source.length };
}

/**
 * 이 편집 스팬이 앵커 정의를 삼키는데 **별칭이 스팬 밖에 남는가** — 여섯 가드의 유일한 판정식.
 *
 * `[start, end)` 는 지워지거나 대체될 구간이다. 정의가 그 안에 있고 별칭이 밖에 있으면, 편집 후
 * 그 별칭은 해소할 정의를 잃거나(→ 파서 오류) 엉뚱한 정의에 재바인딩된다(→ **조용한 의미 변경**).
 * 뒤쪽이 위험하다 — 손상 가드는 유효한 YAML 을 통과시킨다.
 *
 * 정의와 별칭이 **함께** 스팬 안이면 통째로 사라지므로 안전하다(서브트리 삭제가 그 경우다).
 */
export function danglingAliases(
  graph: AnchorGraph,
  start: number,
  end: number,
): readonly { name: string; site: AnchorSite }[] {
  const out: { name: string; site: AnchorSite }[] = [];
  for (const e of graph.entries) {
    const defInside = e.definition.range[0] >= start && e.definition.range[1] <= end;
    // 토큰이 스팬 안이면 정의 자체가 앵커성을 잃는다 — 값이 남아도 별칭은 해소되지 않는다.
    const tokenInside = e.token !== null && e.token[0] >= start && e.token[1] <= end;
    if (!defInside && !tokenInside) continue;
    for (const site of e.aliases) {
      if (site.range[0] >= start && site.range[1] <= end) continue; // 함께 사라진다
      out.push({ name: e.name, site });
    }
  }
  return out;
}

/** 이 오프셋에서 시작하는 노드에 앵커 토큰이 붙어 있으면 그 시작 offset(= 토큰 앞) — 없으면 그대로. */
export function anchorAwareStart(graph: AnchorGraph, nodeStart: number): number {
  for (const e of graph.entries) {
    if (e.definition.range[0] === nodeStart && e.token !== null) return e.token[0];
  }
  return nodeStart;
}

/** 이 노드 range 에 붙은 앵커 항목(있으면). 불투명 판정·스팬 확장이 쓴다. */
export function anchorAt(graph: AnchorGraph, nodeStart: number): AnchorEntry | null {
  for (const e of graph.entries) {
    if (e.definition.range[0] === nodeStart) return e;
  }
  return null;
}
