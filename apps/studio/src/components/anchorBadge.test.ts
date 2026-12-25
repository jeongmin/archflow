/**
 * 공유 배지의 판정 — ADR 0006 Phase 1.
 *
 * 배지는 **읽기 전용**이지만 문구가 결과를 말해야 한다. Phase 1 은 앵커된 값 편집을 막지
 * 않으므로(#9 Phase 2), "공유 ×N" 같은 상태 표기로는 사용자가 무엇을 조심할지 모른다.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { extractAnchorGraph } from "@archflow/io";
import { anchorBadge } from "./anchorBadge.js";

const graphOf = (src: string) => extractAnchorGraph(YAML.parseDocument(src, { keepSourceTokens: true }), src);
/** 배지를 렌더 없이 검사 — props 만 본다. */
const textOf = (node: unknown): string | undefined =>
  (node as { props?: { children?: string } } | undefined)?.props?.children;
const titleOf = (node: unknown): string | undefined =>
  (node as { props?: { title?: string } } | undefined)?.props?.title;

describe("anchorBadge", () => {
  const src = "version: 1\nnodes:\n  - {id: a, label: &v L}\n  - {id: b, label: *v}\n";

  it("정의를 가진 노드는 **결과**를 말한다 — 상태가 아니라", () => {
    const b = anchorBadge(graphOf(src), ["nodes", 0]);
    expect(textOf(b)).toBe("editing changes 1 other place");
    expect(titleOf(b)).toContain("label");
  });

  it("별칭 쪽 노드는 빌려온 값이라고 말한다 — 역할을 섞지 않는다", () => {
    const b = anchorBadge(graphOf(src), ["nodes", 1]);
    expect(textOf(b)).toBe("value borrowed from 1 place");
  });

  it("앵커가 없거나 이 노드와 무관하면 배지가 없다", () => {
    expect(anchorBadge(graphOf("version: 1\nnodes: [{id: a}]\n"), ["nodes", 0])).toBeUndefined();
    // 별칭이 0개인 앵커는 공유가 아니다 — 알릴 것이 없다
    expect(anchorBadge(graphOf("version: 1\nnodes: [{id: a, label: &v L}]\n"), ["nodes", 0])).toBeUndefined();
  });

  it("자손의 앵커를 부모 것으로 세지 않는다", () => {
    const nested =
      "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &v L}\n  - {id: b, label: *v}\n";
    // box 자신은 앵커가 없다 — 자식 것이다
    expect(anchorBadge(graphOf(nested), ["nodes", 0])).toBeUndefined();
    expect(textOf(anchorBadge(graphOf(nested), ["nodes", 0, "children", 0]))).toBe("editing changes 1 other place");
  });
});
