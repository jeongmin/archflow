/**
 * "이 값은 다른 곳과 공유됩니다" 배지 — ADR 0006 Phase 1의 읽기 전용 절반.
 *
 * **필드 단위가 아니라 노드·엣지 단위**다. 필드 단위로 하려면 인스펙터 섹션 다섯 개의 시그니처를
 * 바꿔야 하는데(라벨 행 21곳), 정작 `kinds`/`variants` 아래 앵커는 대응 필드가 없어 그렇게 해도
 * 못 보여 준다. 헤더 배지 하나가 "이 항목의 값 중 공유되는 것이 있다" 를 말하고 툴팁이 어느
 * 필드인지 나열하면 정보량은 사실상 같다.
 *
 * 문구는 **결과**를 말한다("이 값을 고치면 N곳이 함께 바뀝니다") — Phase 1 은 그 편집을 막지
 * 않으므로(#9 Phase 2 사안) "공유 ×N" 처럼 상태만 말하면 사용자가 무엇을 조심해야 하는지 모른다.
 */
import type { CSSProperties, ReactNode } from "react";
import { STATE, plural } from "@archflow/core";
import type { AnchorGraph, AnchorSite } from "@archflow/io";

const badgeStyle: CSSProperties = {
  fontSize: 11,
  color: STATE.warn.text,
  background: STATE.warn.bg,
  border: `1px solid ${STATE.warn.line}`,
  borderRadius: 6,
  padding: "1px 6px",
  flex: "none",
};

/** 이 path 접두에 속한 사이트 — 자손(`children` 아래)은 그 노드의 것이라 뺀다. */
function ownSites(sites: readonly AnchorSite[], prefix: readonly (string | number)[]): AnchorSite[] {
  return sites.filter(
    (s) =>
      s.path.length > prefix.length &&
      prefix.every((seg, i) => s.path[i] === seg) &&
      !s.path.slice(prefix.length).includes("children"),
  );
}

/**
 * 이 항목(노드·엣지)이 소유한 앵커·별칭을 세어 배지를 만든다. 없으면 `undefined` —
 * `InspectorPanel` 의 `badge` 슬롯이 그대로 비워진다.
 */
export function anchorBadge(graph: AnchorGraph, prefix: readonly (string | number)[]): ReactNode | undefined {
  if (graph.entries.length === 0) return undefined;
  let shared = 0; // 이 항목이 **정의**를 갖고 있고 밖에서 참조되는 수
  let borrowed = 0; // 이 항목이 **별칭**으로 남의 값을 빌려 쓰는 수
  const fields = new Set<string>();
  for (const e of graph.entries) {
    for (const s of ownSites([e.definition], prefix)) {
      if (e.aliases.length === 0) continue;
      shared += e.aliases.length;
      fields.add(String(s.path[s.path.length - 1]));
    }
    for (const s of ownSites(e.aliases, prefix)) {
      borrowed += 1;
      fields.add(String(s.path[s.path.length - 1]));
    }
  }
  if (shared === 0 && borrowed === 0) return undefined;
  const where = fields.size > 0 ? ` (${[...fields].join(", ")})` : "";
  const text =
    shared > 0
      ? `editing changes ${plural(shared, "other place")}`
      : `value borrowed from ${plural(borrowed, "place")}`;
  const title =
    shared > 0
      ? `This item's value is shared through a YAML anchor${where}; editing it here also changes ${plural(shared, "alias", "aliases")}`
      : `This item's value refers to an anchor elsewhere${where}`;
  return (
    <span style={badgeStyle} title={title}>
      {text}
    </span>
  );
}
