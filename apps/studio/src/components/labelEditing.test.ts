/**
 * 라벨 인라인 편집 정책 — #66.
 *
 * 핵심은 **진입 경로마다 자격이 다르다**는 것이다(§3.1 더블클릭 = 리프만 · §9.1 `F2` = 전부).
 * 한 술어로 뭉개면 컨테이너 더블클릭이 R24(컨텍스트 진입)를 덮어쓴다.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import type { ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeLabelCommit, labelEditScope, planLabelCommit, type LabelEditEntry } from "./labelEditing.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

let store: EditorStore;
let model: ResolvedModel;
let scene: Scene;

beforeAll(async () => {
  store = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
  await store.load(FIXTURE);
  await store.setActiveView(null);
  model = store.getState().model!;
  scene = store.getState().scene!;
});

const scopeOf = (nodeId: string, entry: LabelEditEntry) => labelEditScope({ model, scene, nodeId, entry });

describe("labelEditScope — 경로마다 자격이 다르다", () => {
  it("리프는 네 경로 전부에서 편집된다", () => {
    for (const entry of ["dblclick", "enter", "f2", "group"] as const) {
      const r = scopeOf("nginx", entry);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.initial).toBe("nginx");
    }
  });

  it("**컨테이너는 더블클릭·Enter 로 편집되지 않는다** — R24·§3.3 이 그 제스처를 갖는다", () => {
    for (const entry of ["dblclick", "enter"] as const) {
      const r = scopeOf("svcs", entry);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toBe("container");
        expect(r.message).toContain("F2");
      }
    }
  });

  it("컨테이너는 F2 로는 편집된다 — §9.1 이 조건 없이 배정했다", () => {
    const r = scopeOf("svcs", "f2");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.initial).toBe("서비스 (SSO 세션 인증 연동)");
  });

  it("Mod+G 가 만든 컨테이너도 즉시 편집된다 — §4.2:587", () => {
    expect(scopeOf("svcs", "group").ok).toBe(true);
  });

  it("라벨이 없는 노드는 빈 문자열로 시작한다 — placeholder 가 id 를 보여 준다", () => {
    // `blog` 은 픽스처에 label 이 없다(`{id: blog, variant: service}`).
    const r = scopeOf("blog", "dblclick");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.initial).toBe("");
  });

  it("없는 노드·문서 없음은 거부한다", () => {
    const a = scopeOf("nope", "f2");
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.reason).toBe("notfound");
    const b = labelEditScope({ model: null, scene, nodeId: "nginx", entry: "f2" });
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toBe("nomodel");
  });

  it("화면에 없는 노드는 거부한다 — 편집칸을 놓을 rect 가 없다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("svcs"); // 자식들이 화면에서 사라진다
    const r = labelEditScope({
      model: s2.getState().model,
      scene: s2.getState().scene,
      nodeId: "blog",
      entry: "f2",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("hidden");
  });
});

describe("planLabelCommit — 인스펙터와 같은 값 규칙", () => {
  it("값이 같으면 op 이 없다 — 빈 undo 엔트리를 만들지 않는다", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "nginx" })).toEqual([]);
  });

  it("공백만 다른 것도 같다 — trim 후 비교한다", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "  nginx  " })).toEqual([]);
  });

  it("바뀌면 node.set 하나", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "NGINX!" })).toEqual([
      { op: "node.set", id: "nginx", field: "label", value: "NGINX!" },
    ]);
  });

  it("**빈 문자열은 필드 삭제다** — 라벨을 지우면 id 가 표시된다(01-schema §85)", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "" })).toEqual([
      { op: "node.set", id: "nginx", field: "label", value: undefined },
    ]);
  });

  it("라벨이 없던 노드에 빈 값을 커밋하면 op 이 없다 — 이미 없는 것을 지울 수 없다", () => {
    expect(planLabelCommit({ model, nodeId: "blog", next: "   " })).toEqual([]);
  });

  it("라벨이 없던 노드에 값을 주면 필드가 생긴다", () => {
    expect(planLabelCommit({ model, nodeId: "blog", next: "매거진" })).toEqual([
      { op: "node.set", id: "blog", field: "label", value: "매거진" },
    ]);
  });

  it("문서 없음에도 던지지 않는다", () => {
    expect(() => planLabelCommit({ model: null, nodeId: "nginx", next: "x" })).not.toThrow();
  });
});

describe("planLabelCommit — 스토어에 태워 실제로 문서가 바뀐다", () => {
  it("커밋 후 문서와 화면이 같은 라벨을 말한다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const ops = planLabelCommit({ model: s2.getState().model, nodeId: "nginx", next: "리버스 프록시" });
    expect(await s2.dispatch(ops)).toBe(true);
    expect(s2.getState().model!.nodes.get("nginx")!.def.label).toBe("리버스 프록시");
    expect(s2.getState().scene!.nodes.find((n) => n.id === "nginx")!.label).toBe("리버스 프록시");
    expect(s2.getState().source).toContain("리버스 프록시");
  });

  it("라벨을 지우면 소스에서 키가 사라지고 화면은 id 를 보여 준다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const before = s2.getState().source;
    expect(before).toContain("label: nginx");
    const ops = planLabelCommit({ model: s2.getState().model, nodeId: "nginx", next: "" });
    expect(await s2.dispatch(ops)).toBe(true);
    expect(s2.getState().source).not.toContain("label: nginx");
    // scene 의 label 은 기본값 주입 결과라 id 가 온다.
    expect(s2.getState().scene!.nodes.find((n) => n.id === "nginx")!.label).toBe("nginx");
  });

  it("undo 로 소스가 바이트까지 되돌아온다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const before = s2.getState().source;
    await s2.dispatch(planLabelCommit({ model: s2.getState().model, nodeId: "nginx", next: "X" }));
    await s2.undo();
    expect(s2.getState().source).toBe(before);
  });
});

describe("describeLabelCommit", () => {
  it("삭제와 변경을 구분해 말한다", () => {
    expect(describeLabelCommit("nginx", "")).toContain("Cleared the label");
    expect(describeLabelCommit("nginx", "  ")).toContain("the id is shown");
    expect(describeLabelCommit("nginx", "새 이름")).toContain('"새 이름"');
  });
});
