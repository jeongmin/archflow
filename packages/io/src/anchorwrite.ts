/**
 * 앵커된 값에 **쓰는** 편집의 정책 — ADR 0006 Phase 2 / 백로그 #9.
 *
 * Phase 1 이 만든 [[anchors]] 그래프는 앵커를 **지우는·가로채는** 편집을 통일했다. 남은 절반이
 * 여기다: 앵커된 값을 **고칠 때** core(메모리 한 곳만)와 io(텍스트 — 별칭 사이트까지)가 갈렸다.
 *
 * ## 판정은 셋뿐이다
 *
 * | 계획 | 언제 | io 가 하는 일 |
 * |---|---|---|
 * | `expand` | 정의 사이트를 쓰는데 배치가 별칭을 **전부 덮지는 않는다** | 별칭 자리마다 옛 값 바이트를 복사한 뒤 평범히 쓴다 → 공유가 끊기고 core 와 일치 |
 * | `skip` | 별칭 사이트를 쓰는데 배치가 정의와 **모든** 별칭을 같은 값으로 덮는다 | 아무것도 안 쓴다 — 정의 op 하나가 이미 그 자리를 바꾼다 → 공유가 유지되고 core 와 일치 |
 * | `plain` | 그 밖 전부 | 오늘 그대로 |
 *
 * `skip` 이 왜 필요한가: ADR 은 "[공유 전부] = N개 op 팬아웃" 으로 설계했는데 **그대로 적용하면
 * 앵커가 죽는다**. 별칭 사이트의 값 노드 range 가 곧 `*v` 자체라 치환이 그것을 리터럴로 덮고,
 * `&v` 는 별칭 0개 고아로 남는다. 문서 해시는 맞아서 아무 검사도 울지 않지만 다음 편집부터
 * 공유가 안 된다. 정의 하나만 쓰면 같은 문서가 되면서 `*v` 가 산다(실측).
 *
 * ## 전개는 재직렬화가 아니라 **바이트 복사**다
 *
 * 정의 값의 소스 바이트를 그대로 별칭 자리에 넣는다. 표기(`[10, 20]` vs `{x: 10, y: 20}`)가 공짜로
 * 보존되고 `styledValue` 를 타지 않으며 앵커 토큰을 건드릴 필요도 없다. 대신 **여러 줄 값은 복사할
 * 수 없다** — 인라인 자리에 넣으면 들여쓰기가 깨진다. 그런 정의의 편집은 거부한다.
 *
 * ## 앵커 토큰은 남긴다
 *
 * 전개하면 `&v` 는 별칭 0개 고아가 되지만 **완전히 유효하다**(진단 0건 실측). 지우려면 값이 같은
 * 줄이냐 다음 줄이냐로 갈리는 스팬 헬퍼가 필요하고(무조건 지우면 `BLOCK_AS_IMPLICIT_KEY`), 사람이
 * 손으로 고른 이름을 버리게 된다. P6 대로 안 건드린다.
 *
 * ## 왜 op 마다 다시 판정하는가
 *
 * 배치 시작 시 한 번 계획하면 낡는다 — 앞선 op 가 구조를 바꾸면 사이트가 밀린다(실측: `node.remove`
 * 하나로 별칭 path 가 `nodes.2` → `nodes.1`). 그래서 계획은 **그 op 직전의 소스**에서 세운다.
 * 그 덕에 순서 무관성도 자동으로 따라온다 — 어느 순서로 와도 각 op 은 그 시점의 사실만 본다.
 */
import { hashValue } from "@archflow/core";
import type { AnchorEntry, AnchorGraph } from "./anchors.js";

/** `document.ts` 의 `Edit` 과 구조적으로 같다(의존 방향을 만들지 않으려고 따로 적는다). */
export interface SourceEdit {
  start: number;
  end: number;
  text: string;
}

/** 배치의 한 쓰기 op 를 소스 좌표로 환원한 것. */
export interface WriteTarget {
  /** 치환될 값 노드의 range. 새 키를 만드는 op(=치환할 값이 없다)면 `null`. */
  range: readonly [number, number] | null;
  /** 쓰려는 값. `undefined` = 필드 삭제. */
  value: unknown;
}

export type AnchorWritePlan =
  | { kind: "plain" }
  | { kind: "skip" }
  | { kind: "expand"; edits: readonly SourceEdit[] };

const PLAIN: AnchorWritePlan = { kind: "plain" };
const SKIP: AnchorWritePlan = { kind: "skip" };

export class AnchorWriteError extends Error {}

const sameRange = (a: readonly [number, number], b: readonly [number, number] | null): boolean =>
  b !== null && a[0] === b[0] && a[1] === b[1];

/** "그 자리를 겨냥한 op 가 배치에 없다" 를 `undefined`(=삭제 의도) 와 구분하는 표식. */
const UNWRITTEN = Symbol("unwritten");

/**
 * 이 range 에 배치가 **최종적으로** 쓰는 값 — 여러 번 쓰이면 **마지막 것이 이긴다**.
 *
 * op 는 배열 순서대로 하나씩 적용된다(core 도 마찬가지). 그래서 "이 자리에 이 값을 쓰는 op 가
 * 배치 어딘가에 있다" 는 질문은 틀린 질문이다 — 그 뒤에 같은 자리를 **다시** 쓰는 op 가 있으면
 * 실제로 화면에 남는 값은 그 나중 op 의 값이다. `some()` 으로 아무 op 나 찾으면 중간값과 최종값을
 * 구분 못 하고 팬아웃을 오판한다(실측: `set(a,X) → set(box,…) → set(a,Y) → set(b,X) → set(b,Z)`
 * 에서 옛 판정은 "a 에 X 를 쓰는 op 도 있고 b 에 X 를 쓰는 op 도 있다" 며 첫 a-write 를 팬아웃으로
 * 오인해 skip 했는데, a 의 **최종값은 Y** 라 core 는 a=Y·b=Z 로 갈리고 io 는 앵커를 통해 b 도
 * Y 로 끌려가는 조용한 분기가 났다 — property 테스트가 20000+ 회 만에 잡았다).
 */
function finalValueAt(batch: readonly WriteTarget[], at: readonly [number, number]): unknown {
  let result: unknown = UNWRITTEN;
  for (const t of batch) if (sameRange(at, t.range)) result = t.value;
  return result;
}

/**
 * 이 배치가 끝나면 **정의와 모든 별칭이 같은 값으로 수렴하는가** = 사용자가 "공유하는 N곳 전부"
 * 를 고른 것. 지금 이 op 가 쓰는 값이 아니라 **배치 전체의 최종 결과**를 본다(위 `finalValueAt`).
 *
 * 하나라도 안 쓰이거나 다른 값으로 끝나면 팬아웃이 아니다. 부분 팬아웃을 팬아웃으로 오인하면 빠진
 * 사이트가 앵커를 따라 함께 바뀌어 core 와 갈린다 — 오늘 진단 0건으로 조용히 일어나던 분기다.
 */
function isFullFanout(entry: AnchorEntry, batch: readonly WriteTarget[]): boolean {
  const defFinal = finalValueAt(batch, entry.definition.range);
  // **삭제는 팬아웃을 탈 수 없다.** 별칭 op 를 건너뛰면 정의를 지우는 순간 그 별칭이 미해소로 남아
  // 문서를 못 읽는다. 그래서 삭제의 정의 사이트는 언제나 `expand` 다 — 별칭 자리에 옛 값이 박힌 뒤
  // 정의 pair 가 앵커째 사라지고(#53 의 수정이 그 자리다), 배치에 함께 실린 별칭 삭제 op 가 그
  // 리터럴을 마저 지운다. 덕분에 두 순서가 같은 결과로 만난다:
  //   정의 먼저 → 전개 후 제거 → 별칭 op 가 남은 `label: L` 제거
  //   별칭 먼저 → 별칭 pair 제거 → 정의 op 시점엔 별칭 0개라 평범한 제거
  // 예전에는 앞의 순서가 배치 전체를 SourcePatchError 로 떨어뜨렸다(Phase 1 의 미해소 가드).
  if (defFinal === UNWRITTEN || defFinal === undefined) return false;
  const want = hashValue(defFinal);
  return entry.aliases.every((a) => {
    const aliasFinal = finalValueAt(batch, a.range);
    return aliasFinal !== UNWRITTEN && aliasFinal !== undefined && hashValue(aliasFinal) === want;
  });
}

/** 별칭 자리마다 정의 값의 **바이트를 그대로** 복사하는 편집들. */
function expansionEdits(src: string, entry: AnchorEntry): readonly SourceEdit[] {
  const [from, to] = entry.definition.range;
  const text = src.slice(from, to);
  if (text.includes("\n")) {
    const where = entry.aliases.map((a) => a.path.join("/")).join(", ");
    throw new AnchorWriteError(
      `The value of anchor &${entry.name} spans several lines and cannot be expanded where its aliases are (${where}); ` +
        `write the value on one line or remove the aliases first`,
    );
  }
  return entry.aliases.map((a) => ({ start: a.range[0], end: a.range[1], text }));
}

/**
 * 이 쓰기 op 를 어떻게 처리할지.
 *
 * `self` 는 `batch` 안에 있어야 한다(팬아웃 판정이 자기 자신도 센다).
 */
export function planAnchorWrite(
  src: string,
  graph: AnchorGraph,
  self: WriteTarget,
  batch: readonly WriteTarget[],
): AnchorWritePlan {
  if (self.range === null || graph.entries.length === 0) return PLAIN;

  const definedHere = graph.entries.find((e) => sameRange(e.definition.range, self.range));
  if (definedHere !== undefined) {
    if (definedHere.aliases.length === 0) return PLAIN; // 공유하는 곳이 없다
    if (isFullFanout(definedHere, batch)) return PLAIN;
    return { kind: "expand", edits: expansionEdits(src, definedHere) };
  }

  const aliasHere = graph.entries.find((e) => e.aliases.some((a) => sameRange(a.range, self.range)));
  if (aliasHere !== undefined && isFullFanout(aliasHere, batch)) return SKIP;
  return PLAIN;
}

