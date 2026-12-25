/**
 * id 바꾸기 플래너(§1.5 · `planRename`).
 *
 * op 은 원래 있었고 UI 만 없었다 — 그래서 이 파일이 잠그는 것은 **누르기 전 판정**이다. `core` 는
 * 충돌을 던져서 막는데(`PatchError`), 던지면 사용자는 무엇을 고쳐야 하는지 못 듣는다.
 *
 * 마지막 절은 **참조가 실제로 따라오는가**를 io 까지 태워서 본다. 이 편집의 값어치가 거기 있다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createEditorStore } from "../store/editorStore.js";
import { MemoryFilePort } from "@archflow/io";
import { describeRename, planRename } from "./renameNode.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolve(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded() {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", fixture));
  await store.load(fixture);
  return store;
}

describe("planRename — 누르기 전에 판정한다", () => {
  it("정상 이름은 op 하나", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "web-proxy" });
    expect(plan).toEqual({ ok: true, ops: [{ op: "node.rename", id: "nginx", newId: "web-proxy" }], from: "nginx", to: "web-proxy" });
  });

  it("같은 이름이면 op 이 없다 — blur 만 해도 커밋이 오므로 흔하다", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "nginx" });
    expect(plan.ok && plan.ops).toEqual([]);
    expect(plan.ok && describeRename(plan)).toBe("The id is unchanged");
  });

  it("앞뒤 공백은 벗긴다 — 붙여넣기에서 흔하고 R3 를 어긴다", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "  web-proxy  " });
    expect(plan.ok && plan.ops).toEqual([{ op: "node.rename", id: "nginx", newId: "web-proxy" }]);
    // 공백만 벗기면 같은 이름이 되는 경우도 no-op 이다.
    const same = planRename({ model: store.getState().model, id: "nginx", newId: " nginx " });
    expect(same.ok && same.ops).toEqual([]);
  });

  it("**R3 위반은 거부한다** — 통과시키면 저장 후 E105 가 뜬다", async () => {
    const store = await loaded();
    for (const bad of ["Web", "1web", "web proxy", "web.proxy", "", "웹", "a".repeat(65)]) {
      const plan = planRename({ model: store.getState().model, id: "nginx", newId: bad });
      expect(plan.ok, bad).toBe(false);
      if (!plan.ok) expect(plan.reason).toBe("pattern");
    }
  });

  it("64자는 통과하고 65자는 막는다 — R3 의 경계", async () => {
    const store = await loaded();
    const ok = planRename({ model: store.getState().model, id: "nginx", newId: "a".repeat(64) });
    expect(ok.ok).toBe(true);
  });

  it("**충돌은 거부한다** — core 가 던지기 전에 이유를 말한다", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "rds" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.reason).toBe("collision");
      expect(plan.message).toContain("rds");
    }
  });

  it("없는 노드·문서 없음도 문장으로", async () => {
    const store = await loaded();
    const gone = planRename({ model: store.getState().model, id: "ghost", newId: "x" });
    expect(gone.ok).toBe(false);
    if (!gone.ok) expect(gone.reason).toBe("missing");
    const noDoc = planRename({ model: null, id: "nginx", newId: "x" });
    expect(noDoc.ok).toBe(false);
  });
});

describe("적용하면 참조가 함께 따라온다 — 이 편집의 값어치", () => {
  it("엣지 문자열·뷰 목록이 새 id 를 가리킨다", async () => {
    const store = await loaded();
    const before = store.getState().source;
    expect(before).toContain("nginx");

    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "web-proxy" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);

    const after = store.getState();
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(after.model!.nodes.has("web-proxy")).toBe(true);
    expect(after.model!.nodes.has("nginx")).toBe(false);

    // 엣지 문자열 3줄이 전부 새 이름을 가리킨다(io `renameNode` 의 참조 재작성).
    expect(after.source).toContain('"web-proxy -> svcs');
    expect(after.source).toContain('"web-proxy -> sso');
    expect(after.source).toContain('"web-proxy -> crm');
    expect(after.source).not.toContain('"nginx ->');
    expect(after.model!.edges.filter((e) => e.from === "web-proxy")).toHaveLength(3);

    /**
     * **라벨은 안 건드린다.** 픽스처는 `label: nginx` 로 id 와 같은 문자열을 쓰는데, rename 은
     * 참조를 고치는 편집이지 표시 이름을 고치는 편집이 아니다 — 사람이 읽는 이름은 사용자 것이다.
     * (이 단정을 처음엔 "옛 이름이 문서에서 사라진다" 로 적었다가 테스트에 반박당했다.)
     */
    expect(after.source).toContain("label: nginx");
    expect(after.model!.nodes.get("web-proxy")!.def.label).toBe("nginx");
  });

  it("되돌리면 옛 이름으로 돌아온다", async () => {
    const store = await loaded();
    const before = store.getState().source;
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "web-proxy" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    await store.undo();
    expect(store.getState().source).toBe(before);
  });
});
