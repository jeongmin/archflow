/** MCP 가 파싱된 YAML 데이터(plain JS)를 훑을 때 함께 쓰는 도우미. */
import { deriveEdgeId, parseEdgeString } from "@archflow/core";

export function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export interface EdgeRef {
  /** `edges` 배열 안의 위치. */
  index: number;
  id: string;
  from: string;
  to: string;
  /** id 를 문서에 직접 적었는가. */
  explicit: boolean;
  /** 같은 `from->to` 쌍 가운데 몇 번째인가(0부터). */
  ordinal: number;
}

/**
 * `edges` 배열 → 읽을 수 있는 항목마다 id. 파생 규칙은 io(`edgeInfos`)와 **같아야** 한다 — io 가
 * 이 id 로 지우거나 고칠 항목을 찾는다. 읽을 수 없는 항목은 서수를 세지 않는 것까지 같다.
 * (io 는 YAML Document 노드를, 여기는 파싱된 값을 훑어서 코드를 나눠 쓰지 못한다.)
 */
export function edgeRefs(edges: unknown): EdgeRef[] {
  const out: EdgeRef[] = [];
  if (!Array.isArray(edges)) return out;
  const counter = new Map<string, number>();
  edges.forEach((item, index) => {
    let from: string | undefined;
    let to: string | undefined;
    let explicit: string | undefined;
    if (typeof item === "string") {
      const p = parseEdgeString(item);
      if ("error" in p) return;
      ({ from, to } = p.edge);
    } else if (isObj(item)) {
      if (typeof item.from === "string") from = item.from;
      if (typeof item.to === "string") to = item.to;
      if (typeof item.id === "string") explicit = item.id;
    }
    if (from === undefined || to === undefined) return;
    const key = `${from}->${to}`;
    const ordinal = counter.get(key) ?? 0;
    counter.set(key, ordinal + 1);
    out.push({
      index, from, to, ordinal,
      id: explicit ?? deriveEdgeId(from, to, ordinal),
      explicit: explicit !== undefined,
    });
  });
  return out;
}
