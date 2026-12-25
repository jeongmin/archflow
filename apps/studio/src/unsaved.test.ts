/**
 * 저장 안 된 작업의 브라우저 표면(§7.2) — 탭 제목 문구.
 *
 * `beforeunload` 가드 자체는 이 리포에 DOM 테스트 환경이 없어(vitest `environment: "node"`) 유닛으로
 * 덮지 못한다 — 실브라우저로 확인하고 그 결과를 IMPLEMENTATION_STATUS 에 적는다. 문구는 순수하므로
 * 여기서 고정한다.
 */
import { describe, expect, it } from "vitest";
import { documentTitle } from "./unsaved.js";

describe("documentTitle", () => {
  it("깨끗하면 파일명 + 앱 이름", () => {
    expect(documentTitle("platform.arch.yaml", false)).toBe("platform.arch.yaml — archflow");
  });

  it("dirty 면 맨 앞에 점 — 탭이 좁아도 가장 늦게 잘리는 자리다", () => {
    expect(documentTitle("platform.arch.yaml", true)).toBe("● platform.arch.yaml — archflow");
  });

  it("파일명이 비면 부스러기를 만들지 않는다", () => {
    expect(documentTitle("", false)).toBe("archflow");
    expect(documentTitle("", true)).toBe("● archflow");
    expect(documentTitle("   ", true)).toBe("● archflow"); // 공백뿐인 이름도 빈 것으로 본다
  });

  it("파일명이 그대로 들어간다 — 확장자를 벗기지 않는다", () => {
    // 상단바가 같은 이름을 그대로 보여 주므로 두 자리가 갈리면 안 된다.
    expect(documentTitle("a.arch.yml", true)).toContain("a.arch.yml");
  });
});
