/**
 * `diagram_read` 의 outline 형식 — 문서 구조를 **토큰을 아껴** 보여 준다.
 *
 * YAML 전문은 스타일·kinds 정의·주석까지 실어 AI 가 구조를 파악하는 데 필요 이상으로 길다. outline 은
 * 노드당 한 줄(들여쓰기 = 계층), 엣지당 한 줄(원문 EdgeString), 그리고 참조할 수 있는 이름 목록만 준다.
 * 좌표 값은 싣지 않는다 — AI 가 좌표를 볼 이유가 없고(AGENTS.md §1), "수동 배치" 표시만 있으면
 * 그 노드를 건드릴 때 조심할 수 있다.
 */
import { parse } from "yaml";
import { serializeEdgeString } from "@archflow/core";
import type { EdgeDef } from "@archflow/core";
import { edgeRefs, isObj } from "./edges.js";

const INDENT = "  ";

export function buildOutline(source: string, fileLabel?: string): string {
  let data: unknown;
  try {
    data = parse(source);
  } catch (e) {
    return `Could not parse YAML: ${(e as Error).message}\nRead the source with format: "yaml".`;
  }
  const doc = isObj(data) ? data : {};
  const lines: string[] = [];

  const title = isObj(doc.meta) && typeof doc.meta.title === "string" ? doc.meta.title : undefined;
  const head = [fileLabel, title === undefined ? undefined : JSON.stringify(title)].filter((s) => s !== undefined);
  if (head.length > 0) lines.push(`# ${head.join(" — ")}`);

  const nodeLines: string[] = [];
  let count = 0;
  const walk = (list: unknown, depth: number): void => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (!isObj(raw)) continue;
      count++;
      nodeLines.push(INDENT.repeat(depth) + nodeLine(raw));
      walk(raw.children, depth + 1);
    }
  };
  walk(doc.nodes, 0);
  lines.push(`nodes (${count}):`, ...nodeLines);

  const edges = Array.isArray(doc.edges) ? doc.edges : [];
  lines.push(`edges (${edges.length}):`, ...edgeLines(edges));

  const kinds = isObj(doc.kinds) ? Object.keys(doc.kinds) : [];
  const variants = isObj(doc.variants) ? Object.keys(doc.variants) : [];
  const views = Array.isArray(doc.views)
    ? doc.views.filter(isObj).map((v) => `${String(v.id)}${v.default === true ? " (default)" : ""}`)
    : [];
  lines.push(`kinds: ${list(kinds)}`, `variants: ${list(variants)}`, `views: ${list(views)}`);
  return lines.join("\n") + "\n";
}

/** `id  "label"  [variant]  (수동 배치)` — 없는 칸은 생략한다. */
function nodeLine(n: Record<string, unknown>): string {
  const parts = [typeof n.id === "string" ? n.id : "(no id)"];
  if (typeof n.label === "string") parts.push(JSON.stringify(n.label));
  if (typeof n.variant === "string") parts.push(`[${n.variant}]`);
  const sized = n.size != null && n.size !== "auto";
  if (n.position != null || sized) parts.push("(placed by hand)");
  return parts.join("  ");
}

/**
 * 엣지 한 줄씩. 문자열 엣지는 원문 그대로, 객체 엣지는 EdgeString 으로 옮기고 EdgeString 이 못 담는
 * 키를 `{…}` 로 덧붙인다. id 는 `diagram_patch` 의 `edge.remove`/`edge.set` 에 필요하므로 자명하지
 * 않을 때(명시 id 이거나 같은 쌍의 두 번째 이후)만 `= id` 로 적는다.
 */
function edgeLines(edges: unknown[]): string[] {
  const refs = new Map(edgeRefs(edges).map((r) => [r.index, r]));
  return edges.map((item, index) => {
    let line: string;
    if (typeof item === "string") {
      line = JSON.stringify(item.trim());
    } else if (isObj(item) && typeof item.from === "string" && typeof item.to === "string") {
      const extra = Object.keys(item).filter((k) => !["id", "from", "to", "kind", "tags", "label"].includes(k));
      line = JSON.stringify(serializeEdgeString(item as unknown as EdgeDef)) + (extra.length > 0 ? `  {${extra.join(", ")}}` : "");
    } else {
      return `(unreadable edge) ${JSON.stringify(item)}`;
    }
    const ref = refs.get(index);
    if (ref !== undefined && (ref.explicit || ref.ordinal > 0)) line += `  = ${ref.id}`;
    return line;
  });
}

function list(xs: string[]): string {
  return xs.length === 0 ? "(none)" : xs.join(", ");
}

