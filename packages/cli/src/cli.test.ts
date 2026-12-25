import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { render } from "./render.js";
import { runValidate, runCheck, exitCodeFor, formatDiagnosticsText } from "./index.js";

describe("runValidate", () => {
  it("픽스처는 clean (exit 0)", () => {
    for (const f of ["minimal", "platform"]) {
      const src = readFileSync(new URL(`../../../fixtures/${f}.arch.yaml`, import.meta.url), "utf8");
      const r = runValidate(src);
      const errs = r.diagnostics.filter((d) => d.severity === "error");
      expect({ f, errs }).toEqual({ f, errs: [] });
      expect(r.exitCode).toBe(0);
    }
  });

  it("에러 문서 → exit 1", () => {
    const r = runValidate("version: 1\nnodes:\n  - {id: a}\n  - {id: a}\n");
    expect(r.exitCode).toBe(1);
  });

  it("YAML 파스 실패 → E000 exit 1", () => {
    const r = runValidate("version: 1\nnodes: [ {id: a} ,, ]\n:");
    expect(r.diagnostics.some((d) => d.code === "E000")).toBe(true);
    expect(r.exitCode).toBe(1);
  });

  it("strict 경고 → exit 2", () => {
    // 미사용 kind 는 W302 경고
    const r = runValidate("version: 1\nkinds: {x: {color: '#111'}}\nnodes: [{id: a}]\n", { strict: true });
    expect(r.diagnostics.some((d) => d.severity === "warning")).toBe(true);
    expect(r.exitCode).toBe(2);
  });
});

describe("exitCodeFor / format", () => {
  it("우선순위: error>strict-warning>clean", () => {
    expect(exitCodeFor([{ code: "E1", severity: "error", message: "", path: [] }])).toBe(1);
    expect(exitCodeFor([{ code: "W1", severity: "warning", message: "", path: [] }], true)).toBe(2);
    expect(exitCodeFor([{ code: "W1", severity: "warning", message: "", path: [] }], false)).toBe(0);
  });
  it("텍스트 포맷은 코드+경로 포함", () => {
    const t = formatDiagnosticsText([{ code: "E201", severity: "error", message: "x", path: ["edges", 0, "to"], suggestions: ["nginx"] }]);
    expect(t).toContain("E201");
    expect(t).toContain("edges.0.to");
    expect(t).toContain("nginx");
  });
});

describe("라벨 자동 폭 (S4)", () => {
  it("size 없는 긴 영문 라벨의 <text> 에는 textLength 가 없다", async () => {
    const r = await render("version: 1\nnodes:\n  - {id: a, label: Amazon Bedrock Runtime}\n");
    const tag = r.svg!.match(/<text[^>]*>Amazon Bedrock Runtime<\/text>/);
    expect(tag).not.toBeNull();
    expect(tag![0]).not.toContain("textLength");
  });
});

describe("runCheck", () => {
  it("validate 에러가 있으면 배치·lint 를 돌리지 않는다", async () => {
    const r = await runCheck("version: 1\nnodes:\n  - {id: a}\n  - {id: a}\n");
    expect(r.exitCode).toBe(1);
    expect(r.scene).toBeUndefined();
    expect(r.diagnostics.every((d) => !d.code.startsWith("W4"))).toBe(true);
  });

  it("W4xx 를 문서 경로와 함께 낸다 — 라벨 없는 엣지는 edges.<원문 인덱스>", async () => {
    const src = 'version: 1\nnodes:\n  - {id: a}\n  - {id: b}\n  - {id: c}\nedges:\n  - "a -> b | 요청"\n  - "b -> c"\n';
    const r = await runCheck(src);
    expect(r.exitCode).toBe(0);
    expect(r.diagnostics.filter((d) => d.code === "W405").map((d) => d.path)).toEqual([["edges", 1]]);
    expect(r.stats).toMatchObject({ nodes: 3, leaves: 3, edges: 2 });
    expect(r.svg).toContain("<svg");
  });

  it("없는 뷰 id 는 전체 뷰로 떨어지지 않고 에러다", async () => {
    const src = 'version: 1\nnodes: [{id: a}]\nviews:\n  - {id: auth, match: {nodes: [a]}}\n';
    const bad = await runCheck(src, { view: "atuh" });
    expect(bad.exitCode).toBe(1);
    expect(bad.scene).toBeUndefined();
    expect(bad.diagnostics.find((d) => d.code === "E205")?.hint).toContain("auth");
    expect((await runCheck(src, { view: "auth" })).scene).toBeDefined();
    expect((await runCheck(src, { view: "all" })).scene).toBeDefined();
  });

  it("strict 이면 W4xx 경고도 실패", async () => {
    const r = await runCheck('version: 1\nnodes: [{id: a}, {id: b}]\nedges: ["a -> b"]\n', { strict: true });
    expect(r.exitCode).toBe(2);
  });
});
