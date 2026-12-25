import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";

// ELK 호출 횟수 계측 — 실제 구현으로 위임. (vitest 모듈 목 특성상 model 없는 프로브 호출이
// 섞일 수 있어, model 이 있는 실제 호출만 센다.)
vi.mock("@archflow/layout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@archflow/layout")>();
  return {
    ...actual,
    layout: vi.fn((model, opts) =>
      model
        ? actual.layout(model, opts)
        : Promise.resolve({ rects: new Map(), contentBounds: { x: 0, y: 0, w: 0, h: 0 }, autoPositioned: [] }),
    ),
  };
});

import { layout } from "@archflow/layout";
import { createEditorStore } from "./editorStore.js";
import { MemoryFilePort } from "@archflow/io";

const layoutMock = layout as unknown as ReturnType<typeof vi.fn>;
const realCalls = () => layoutMock.mock.calls.filter((c) => c[0] != null).length;
const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

describe("layout 캐시 (R37 — 뷰/세션 변경은 ELK 재실행 안 함)", () => {
  beforeEach(() => layoutMock.mockClear());

  it("load=1회, 뷰 전환·dim/hide·collapse=0회 추가, doc 편집=+1회", async () => {
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", SRC));
    await store.load(SRC);
    expect(realCalls()).toBe(1);

    await store.setActiveView("auth-view");
    await store.setOthersOverride("hide");
    await store.toggleSessionCollapse("llm-path");
    expect(realCalls()).toBe(1); // 전부 캐시 히트 — ELK 추가 실행 없음

    await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "NGINX!" });
    expect(realCalls()).toBe(2); // doc 변경 → 재레이아웃
  });
});
