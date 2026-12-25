/**
 * 좌표 가드 — MCP 쓰기 도구(`diagram_write`·`diagram_patch`)가 파일을 바꾸기 **전에** 도는 검사
 * (spec ai-feedback-loop §6 "좌표 가드" 표).
 *
 * 좌표(`position`·`size`)는 사람이 UI 로 배치한 결과라 에이전트가 만들거나 고치면 안 된다(AGENTS.md §1).
 * 에이전트에게 규칙을 적어 주는 것만으로는 지켜지지 않으므로 소비자 경계에서 기계적으로 막는다.
 *
 * 비교는 **원문 문자열 두 개를 각각 파싱한 데이터**로 한다. 노드를 id 로 맞추고(트리 위치가 바뀌어도
 * 같은 노드다), 표기 차이(`[10, 20]` ↔ `{x: 10, y: 20}`, `size: auto` ↔ 생략)는 같은 값으로 본다 —
 * 막으려는 것은 좌표의 **의미** 변경이지 표기가 아니다.
 */
import { Lexer, parse } from "yaml";
import { normalizeSize, normalizeVec2, plural } from "@archflow/core";

export type CoordField = "position" | "size";

export interface GuardViolation {
  nodeId: string;
  field: CoordField;
  /** changed = 값이 바뀜 · added = 없던 좌표가 생김 · removed = 남아 있는 노드에서 좌표가 지워짐 */
  kind: "changed" | "added" | "removed";
  before?: unknown;
  after?: unknown;
  message: string;
}

export interface GuardResult {
  violations: GuardViolation[];
  /** 거부하지 않지만 알려야 하는 것(사라진 주석, 부모가 바뀌었는데 남은 position). */
  warnings: string[];
}

interface NodeInfo {
  parentId: string | null;
  position: unknown;
  size: unknown;
}

/**
 * @param before 적용 전 원문(없는 파일을 만드는 경우 `null`)
 * @param after 적용 후 원문
 * @param opts.renames `node.rename` 으로 바뀐 id(옛 id → 새 id). patch 만 넘긴다 — 안 넘기면 이름이
 *   바뀐 노드가 "사라진 노드 + 좌표를 가진 새 노드" 로 보여 거부된다.
 */
export function guardCoordinates(
  before: string | null,
  after: string,
  opts: { renames?: ReadonlyMap<string, string> } = {},
): GuardResult {
  const violations: GuardViolation[] = [];
  const warnings: string[] = [];
  const oldNodes = before === null ? new Map<string, NodeInfo>() : collectNodes(before);
  const newNodes = collectNodes(after);
  const renames = opts.renames ?? new Map<string, string>();
  const forward = (id: string | null): string | null => (id === null ? null : (renames.get(id) ?? id));

  // 새 id → 옛 id (rename 역방향)
  const oldIdOf = new Map<string, string>();
  for (const id of oldNodes.keys()) oldIdOf.set(forward(id)!, id);

  for (const [id, cur] of newNodes) {
    const oldId = oldIdOf.get(id);
    const prev = oldId === undefined ? undefined : oldNodes.get(oldId);
    if (prev === undefined) {
      // 새 노드 — 좌표가 하나라도 있으면 만든 것이다.
      for (const field of ["position", "size"] as const) {
        const v = norm(field, cur[field]);
        if (v !== undefined) {
          violations.push({
            nodeId: id, field, kind: "added", after: v,
            message: `${field} cannot be set on the new node "${id}"; auto layout decides coordinates (AGENTS.md §1)`,
          });
        }
      }
      continue;
    }
    const parentChanged = forward(prev.parentId) !== cur.parentId;
    for (const field of ["position", "size"] as const) {
      const a = norm(field, prev[field]);
      const b = norm(field, cur[field]);
      if (canon(a) === canon(b)) {
        if (field === "position" && parentChanged && b !== undefined) {
          warnings.push(
            `The parent of "${id}" changed but its position is still there. It is relative to the old parent and means a different place in the new one, so it should be removed (AGENTS.md §3)`,
          );
        }
        continue;
      }
      // AGENTS.md §3 "계층 변경": 부모가 바뀌면 position 은 옛 부모 기준이라 지우는 것이 맞다.
      if (field === "position" && parentChanged && b === undefined) continue;
      const kind = a === undefined ? "added" : b === undefined ? "removed" : "changed";
      const verb = kind === "added" ? "added" : kind === "removed" ? "removed" : "changed";
      violations.push({
        nodeId: id, field, kind, before: a, after: b,
        message: `${field} of "${id}" cannot be ${verb}; a person placed it there (AGENTS.md §1)`,
      });
    }
  }

  if (before !== null) {
    const lost = lostComments(before, after);
    if (lost.length > 0) {
      warnings.push(
        `${plural(lost.length, "comment")} disappeared (this can be fine if you deleted the node): ${lost.map((c) => JSON.stringify(c)).join(", ")}`,
      );
    }
  }
  return { violations, warnings };
}

/** 원문의 모든 노드(자손 포함)를 id → {부모, 좌표} 로. 파싱이 안 되면 빈 맵(검증 단계가 E000 을 낸다). */
function collectNodes(source: string): Map<string, NodeInfo> {
  const out = new Map<string, NodeInfo>();
  let data: unknown;
  try {
    data = parse(source);
  } catch {
    return out;
  }
  const walk = (list: unknown, parentId: string | null): void => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const n = raw as Record<string, unknown>;
      const id = typeof n.id === "string" ? n.id : undefined;
      // 중복 id 는 첫 것만 — 어차피 E202 로 검증에서 거부된다.
      if (id !== undefined && !out.has(id)) out.set(id, { parentId, position: n.position, size: n.size });
      walk(n.children, id ?? parentId);
    }
  };
  walk((data as { nodes?: unknown } | null)?.nodes, null);
  return out;
}

/** 표기 차이를 지운 좌표 값. `undefined` = 좌표 없음(`size: auto` 포함). */
function norm(field: CoordField, v: unknown): unknown {
  if (v === undefined || v === null) return undefined;
  try {
    if (field === "position") return normalizeVec2(v as Parameters<typeof normalizeVec2>[0]);
    return normalizeSize(v as Parameters<typeof normalizeSize>[0]);
  } catch {
    return v;
  }
}

/** 키 순서와 무관한 깊은 비교용 문자열. */
function canon(v: unknown): string {
  if (v === undefined) return "undefined";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(",")}}`;
}

/**
 * 이전 원문에 있던 주석 가운데 새 원문에 없는 것(다중집합 차). 주석은 YAML 렉서 토큰으로 뽑는다 —
 * 정규식으로 `#` 를 찾으면 따옴표 안의 `#`(EdgeString 의 `#tag`)와 블록 스칼라 본문을 주석으로 오인한다.
 */
export function lostComments(before: string, after: string): string[] {
  const remaining = new Map<string, number>();
  for (const c of comments(after)) remaining.set(c, (remaining.get(c) ?? 0) + 1);
  const lost: string[] = [];
  for (const c of comments(before)) {
    const n = remaining.get(c) ?? 0;
    if (n > 0) remaining.set(c, n - 1);
    else lost.push(c);
  }
  return lost;
}

function comments(source: string): string[] {
  const out: string[] = [];
  for (const tok of new Lexer().lex(source)) {
    if (tok.startsWith("#")) out.push(tok.trim());
  }
  return out;
}
