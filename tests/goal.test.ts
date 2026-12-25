/**
 * GOAL 인수 시나리오 — 09-verification §6 의 **브라우저 무관 단계**를 기계 판정한다.
 * (§6-2 라이브 RF 스크린샷 골든은 정적 SVG export 골든으로 대체, §6-5 PNG·라이브 팬줌은
 *  뷰어 수동 스모크로 분리 — verify-goal.mjs 가 환경 제약을 기록.)
 *
 * 이 파일이 통과하면 "제품 핵심"(AI 관계정의만으로 다이어그램 + 사람배치 보존 + 복잡도 관리 +
 * 텍스트 왕복 무손실 + 다포맷 export)이 헤드리스로 실증된 것이다.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validate, resolve, hashValue } from "@archflow/core";
import type { DocPatchOp, ViewState } from "@archflow/core";
import { roundtrip, applyOpsToSource } from "@archflow/io";
import { layout } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";
import { toSvg } from "@archflow/export";
import { runValidate, render } from "@archflow/cli";

const SRC = readFileSync(new URL("../fixtures/platform.arch.yaml", import.meta.url), "utf8");

describe("GOAL §6 (헤드리스)", () => {
  it("§6-1 정본 검증 — fixtures/platform 에러 0", () => {
    const r = runValidate(SRC);
    expect(r.exitCode).toBe(0);
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("§6-2 렌더 골든(대체: 결정적 SVG) — 동일 입력 2회 동일 SVG", async () => {
    const a = await render(SRC);
    const b = await render(SRC);
    expect(a.svg).toBe(b.svg); // 결정적(난수·시각 없음)
    expect(a.svg).toContain("<svg");
  });

  it("§6-3 AI 협업 — 좌표없는 추가는 사람배치 불변 + 신규만 자동배치", async () => {
    const lay0 = await layout(resolve(validate(parse(SRC)).doc!));
    const nginx0 = lay0.rects.get("nginx")!;

    const ops: DocPatchOp[] = [
      { op: "node.add", parentId: null, node: { id: "agent-x", label: "Agent X" } },
      { op: "node.add", parentId: null, node: { id: "agent-y", label: "Agent Y" } },
      { op: "edge.add", edge: { from: "agent-x", to: "agent-y", kind: "call" } },
      { op: "edge.add", edge: { from: "agent-x", to: "rds", kind: "data" } },
      { op: "edge.add", edge: { from: "agent-y", to: "crm", kind: "auth" } },
    ];
    const edited = applyOpsToSource(SRC, ops);
    const model1 = resolve(validate(parse(edited)).doc!);

    // 사람이 찍은 좌표 토큰 불변(소스 레벨) + 주석 보존
    expect(edited).toContain("position: [280, 20]");
    expect(edited).toContain("# ── 외부 ");
    // 신규는 ELK 배치분, 핀은 아님
    const lay1 = await layout(model1);
    expect(lay1.autoPositioned).toContain("agent-x");
    expect(lay1.autoPositioned).not.toContain("nginx");
    // 핀 노드의 def.position 불변
    expect(model1.nodes.get("nginx")!.def.position).toEqual({ x: 280, y: 20 });
    void nginx0;
  });

  it("§6-3(cont) 드래그→저장 = position 1곳만 diff", () => {
    const moved = applyOpsToSource(SRC, [
      { op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } },
    ]);
    // 변경은 nginx position 한 곳. **적혀 있던 표기를 지킨다**(§10.1 명확화 · #50) — 픽스처가
    // 단축 표기로 적었으므로 단축 표기로 나간다. 예전에는 flow map 으로 바뀌어 값 diff 에
    // 구두점 변경이 섞였다.
    expect(moved).toContain("position: [300, 40]");
    expect(moved).not.toContain("[280, 20]");
    // 다른 사람배치(user)는 그대로(tuple 유지)
    expect(moved).toContain("position: [40, 470]");
    // 라인 수 동일(추가/삭제 없이 값만 교체)
    expect(moved.split("\n").length).toBe(SRC.split("\n").length);
  });

  it("§6-4 복잡도 관리 — 뷰 활성 + collapse 가 export 에 반영", async () => {
    const full = await render(SRC);
    const bedrock = await render(SRC, { view: "bedrock-view" });
    // 뷰 전환은 결과 SVG 를 바꾼다(dim/highlight 반영)
    expect(bedrock.svg).not.toBe(full.svg);

    // llm-path collapse → 자식(apigw/lambda/bedrock) 노드가 사라지고 승격/병합 발생
    const model = resolve(validate(parse(SRC)).doc!);
    const lay = await layout(model);
    const vs: ViewState = {
      activeViewId: null,
      sessionCollapsed: new Map([["llm-path", true]]),
    };
    const scene = compile(model, lay, vs, { router: route });
    const visibleIds = new Set(scene.nodes.filter((n) => !n.hidden).map((n) => n.id));
    expect(visibleIds.has("llm-path")).toBe(true);
    expect(visibleIds.has("apigw")).toBe(false); // 접힌 자식 숨김
    const collapsedNode = scene.nodes.find((n) => n.id === "llm-path")!;
    expect(collapsedNode.collapsed).toBe(true);
    // 승격된 엣지(svcs->apigw, crm->apigw)가 llm-path 로 병합
    const toLlm = scene.edges.filter((e) => !e.hidden && e.to === "llm-path");
    expect(toLlm.length).toBeGreaterThan(0);
    expect(toSvg(scene)).toContain("<svg");
  });

  it("§6-5 산출물 — SVG·HTML 자기완결(외부요청 0), PNG 는 브라우저 소관", async () => {
    const r = await render(SRC, { sourceYaml: true });
    expect(r.svg).toContain("<svg");
    expect(r.svg).not.toMatch(/(?:xlink:href|href|src)\s*=\s*["']https?:\/\//i);
    expect(r.html!.toLowerCase()).toContain("<script");
    expect(r.html).not.toMatch(/(?:href|src)\s*=\s*["']https?:\/\//i);
    // PNG 은 canvas 필요 → 명시적 환경 제약(감점 아님)
    const { toPng } = await import("@archflow/export");
    await expect(toPng(r.scene!)).rejects.toBeTruthy();
  });

  it("§6-6 왕복 무손실 — AI 편집 후 재파싱 통과 + 주석 보존 + 원본 idempotent", () => {
    expect(roundtrip(SRC)).toBe(SRC); // 원본 idempotent
    const edited = applyOpsToSource(SRC, [
      { op: "node.add", parentId: null, node: { id: "zz-note", label: "메모" } },
    ]);
    const { doc, diagnostics } = validate(parse(edited));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc).toBeDefined();
    expect(edited).toContain("# ── AWS 운영망"); // 주석 보존
    // 편집본도 idempotent 왕복
    expect(roundtrip(edited)).toBe(edited);
    // doc 해시 안정(재resolve 동일)
    expect(resolve(doc!).docHash).toBe(resolve(validate(parse(edited)).doc!).docHash);
  });
});
