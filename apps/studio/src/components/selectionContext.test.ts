/**
 * 선택 컨텍스트 — §3.1 클릭 규칙 · §3.3 진입/탈출 · `Tab`/`Mod+A`/러버밴드 (#61 Phase 1).
 *
 * **픽스처로 고정한다.** 클릭 규칙은 "무엇이 선택되는가" 를 바꾸는 규칙이라, 합성 문서로만 테스트하면
 * 실제 문서에서의 결과(= 사용자가 겪는 것)를 아무도 안 지킨다. 픽스처 트리:
 *
 *   루트 ─ user · vpn · cloud
 *          cloud ─ app-server · crm-server · rds · llm-path
 *                     app-server ─ nginx · svcs · sso
 *                               svcs ─ shop · blog · wiki · chat   (row 밴드)
 *
 * 그래서 §3.1 이 예로 든 상황이 실제로 존재한다: 루트에서 `blog` 을 클릭하면 `blog` 이 아니라
 * **`cloud`** 가 선택된다(직계 자식까지 끌어올림).
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import type { ArchDoc, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { planDeletion } from "./deletion.js";
import {
  contextChain,
  cycleSibling,
  describeContext,
  directChildren,
  enterContext,
  exitContext,
  filterToContext,
  hoistToContext,
  isInContext,
  planContextEntry,
  pruneContext,
  resolveClick,
  rovingTabIndex,
  selectAllInContext,
  type ContextId,
} from "./selectionContext.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

let store: EditorStore;
let scene: Scene;
let doc: ArchDoc;

beforeAll(async () => {
  store = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
  await store.load(FIXTURE);
  // 픽스처는 `auth-view … default: true` 로 열린다(#75). 그 뷰는 others=dim 이라 숨김은 없지만,
  // 컨텍스트는 화면 개념이므로 **전체 뷰**를 기준으로 고정한다 — 뷰별 차이는 따로 테스트한다.
  await store.setActiveView(null);
  scene = store.getState().scene!;
  doc = store.getState().doc!;
});

const node = (id: string): SelectionTarget => ({ kind: "node", id });
const ids = (ts: readonly SelectionTarget[]): string[] => ts.map((t) => t.id);

describe("directChildren — 컨텍스트의 직계 자식", () => {
  it("루트 컨텍스트는 최상위 노드 셋", () => {
    expect(directChildren(scene, null).map((n) => n.id)).toEqual(["user", "vpn", "cloud"]);
  });

  it("컨테이너는 자기 자식만 — 자손은 아니다", () => {
    expect(directChildren(scene, "app-server").map((n) => n.id)).toEqual(["nginx", "svcs", "sso"]);
  });

  it("row 밴드의 자식은 문서 순서를 지킨다 — Tab 이 이 순서에 의존한다(§3.1)", () => {
    expect(directChildren(scene, "svcs").map((n) => n.id)).toEqual(["shop", "blog", "wiki", "chat"]);
  });

  it("리프는 자식이 없다", () => {
    expect(directChildren(scene, "nginx")).toEqual([]);
  });

  it("scene 이 없으면 빈 배열 — 부팅 중 호출을 방어한다", () => {
    expect(directChildren(null, null)).toEqual([]);
  });
});

describe("§3.1 클릭 규칙 — 컨텍스트의 직계 자식까지 끌어올린다", () => {
  it("루트에서 blog 을 클릭하면 cloud 가 선택된다 — 스펙의 그 예다", () => {
    const r = resolveClick({ scene, contextId: null, hit: node("blog") });
    expect(r.target).toEqual(node("cloud"));
    expect(r.contextId).toBeNull();
    expect(r.contextChanged).toBe(false);
  });

  it("루트에서 최상위 노드를 클릭하면 그대로 — 끌어올릴 곳이 없다", () => {
    expect(resolveClick({ scene, contextId: null, hit: node("vpn") }).target).toEqual(node("vpn"));
  });

  it("app-server 안에서 blog 을 클릭하면 svcs 가 선택된다 — 한 칸만 올라간다", () => {
    const r = resolveClick({ scene, contextId: "app-server", hit: node("blog") });
    expect(r.target).toEqual(node("svcs"));
    expect(r.contextChanged).toBe(false);
  });

  it("svcs 안에서 blog 을 클릭하면 blog 이 선택된다 — 직계 자식이다", () => {
    expect(resolveClick({ scene, contextId: "svcs", hit: node("blog") }).target).toEqual(node("blog"));
  });

  it("Alt+클릭(deep)은 컨텍스트를 무시하고 히트한 것을 그대로 준다 — R42", () => {
    const r = resolveClick({ scene, contextId: null, hit: node("blog"), deep: true });
    expect(r.target).toEqual(node("blog"));
    expect(r.contextId).toBeNull(); // 컨텍스트는 안 옮긴다
    expect(r.contextChanged).toBe(false);
  });

  it("엣지 클릭은 컨텍스트도 대상도 손대지 않는다", () => {
    const hit: SelectionTarget = { kind: "edge", id: "user->vpn~0" };
    const r = resolveClick({ scene, contextId: "svcs", hit });
    expect(r.target).toEqual(hit);
    expect(r.contextId).toBe("svcs");
  });
});

describe("§3.3 컨텍스트 밖 클릭 — 그 요소의 부모로 자동 전환", () => {
  it("svcs 안에서 형제 nginx 를 클릭하면 컨텍스트가 app-server 로 옮겨지고 nginx 가 선택된다", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("nginx") });
    expect(r.contextId).toBe("app-server");
    expect(r.target).toEqual(node("nginx"));
    expect(r.contextChanged).toBe(true);
  });

  it("옮긴 컨텍스트에서 다시 보면 대상은 직계 자식이다 — 규칙이 자기와 어긋나지 않는다", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("nginx") });
    const again = resolveClick({ scene, contextId: r.contextId, hit: r.target });
    expect(again.target).toEqual(r.target);
    expect(again.contextChanged).toBe(false);
  });

  it("컨텍스트 자신을 클릭하면 한 칸 밖으로 나온다 — 자기 자신은 자기 자손이 아니다", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("svcs") });
    expect(r.contextId).toBe("app-server");
    expect(r.target).toEqual(node("svcs"));
    expect(r.contextChanged).toBe(true);
  });

  it("멀리 있는 것을 클릭하면 그 부모로 간다 — 한 칸씩 나오지 않는다", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("bedrock") });
    expect(r.contextId).toBe("llm-path");
    expect(r.target).toEqual(node("bedrock"));
  });

  it("최상위 노드를 클릭하면 루트로 돌아온다", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("user") });
    expect(r.contextId).toBeNull();
    expect(r.target).toEqual(node("user"));
  });
});

describe("hoistToContext / isInContext", () => {
  it("루트 컨텍스트는 보이는 전부를 자손으로 담는다", () => {
    expect(isInContext(scene, null, "blog")).toBe(true);
    expect(isInContext(scene, null, "cloud")).toBe(true);
  });

  it("자기 자신은 자손이 아니다", () => {
    expect(isInContext(scene, "svcs", "svcs")).toBe(false);
  });

  it("조상은 자손이 아니다", () => {
    expect(isInContext(scene, "svcs", "app-server")).toBe(false);
  });

  it("컨텍스트 밖은 끌어올릴 수 없다 — null", () => {
    expect(hoistToContext(scene, "svcs", "nginx")).toBeNull();
    expect(hoistToContext(scene, "svcs", "svcs")).toBeNull();
  });

  it("여러 단계도 한 번에 올린다", () => {
    expect(hoistToContext(scene, null, "bedrock")).toBe("cloud");
    expect(hoistToContext(scene, "cloud", "bedrock")).toBe("llm-path");
  });
});

describe("§3.3 진입 — 거부 사유가 화면 상태를 말한다", () => {
  it("컨테이너에는 들어간다", () => {
    expect(enterContext(scene, "svcs", null)).toEqual({ ok: true, contextId: "svcs" });
  });

  it("리프는 거부하고 사유를 leaf 로 남긴다 — #66 라벨 편집이 그 갈래를 쓴다", () => {
    const r = enterContext(scene, "nginx", null);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("leaf");
      expect(r.message).toContain("edit its label");
    }
  });

  it("이미 그 안이면 거부한다", () => {
    const r = enterContext(scene, "svcs", "svcs");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
  });

  it("없는 id 는 거부한다", () => {
    const r = enterContext(scene, "nope", null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("notfound");
  });

  it("접힌 컨테이너는 거부하고 Mod+. 를 안내한다 — R24 가 collapse 를 그쪽에 배정했다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("svcs");
    const collapsedScene = s2.getState().scene!;
    const r = enterContext(collapsedScene, "svcs", null);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("collapsed");
      expect(r.message).toContain("Mod+.");
    }
  });
});

describe("§3.1 더블클릭 = 한 단계 진입 + 커서 아래 자식 선택", () => {
  it("루트에서 깊은 컨테이너를 더블클릭해도 **한 칸만** 내려간다", () => {
    // RF 는 커서 아래 가장 깊은 노드를 준다(컨테이너 몸통이 클릭을 흡수) — 실측으로 루트에서 `svcs`
    // 를 더블클릭하면 브레드크럼이 단번에 4단이 됐다. 진입은 컨텍스트의 직계 자식까지만이다.
    const p = planContextEntry({ scene, contextId: null, hitId: "svcs" });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.contextId).toBe("cloud");
    expect(p.select).toEqual(node("app-server")); // 그 스코프에서 커서 아래 자식
  });

  it("반복하면 한 칸씩 내려간다 — Esc 가 한 칸씩 나오는 것과 대칭", () => {
    const steps: Array<string | null> = [];
    let ctx: ContextId = null;
    for (let i = 0; i < 3; i++) {
      const p = planContextEntry({ scene, contextId: ctx, hitId: "blog" });
      if (!p.ok) break;
      ctx = p.contextId;
      steps.push(ctx);
    }
    expect(steps).toEqual(["cloud", "app-server", "svcs"]);
  });

  it("직계 자식 컨테이너를 더블클릭하면 그것으로 들어가고 안의 자식은 안 고른다", () => {
    const p = planContextEntry({ scene, contextId: "app-server", hitId: "svcs" });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.contextId).toBe("svcs");
    expect(p.select).toBeNull(); // 히트 자신이 진입 대상이라 그 안에 "커서 아래 자식" 이 없다
  });

  it("리프를 더블클릭하면 거부한다 — 라벨 편집(#66)의 자리다", () => {
    const p = planContextEntry({ scene, contextId: "svcs", hitId: "blog" });
    expect(p.ok).toBe(false);
    if (p.ok) return;
    expect(p.reason).toBe("leaf");
  });

  it("컨텍스트 밖을 더블클릭하면 스코프를 옮긴 뒤 그 기준으로 한 칸 들어간다", () => {
    // svcs 안에서 bedrock(llm-path 의 자식)을 더블클릭 → 클릭 규칙이 llm-path 로 옮기고,
    // 그 스코프에서 bedrock 은 리프라 진입은 거부된다(선택은 클릭이 이미 처리한다).
    const p = planContextEntry({ scene, contextId: "svcs", hitId: "bedrock" });
    expect(p.ok).toBe(false);
    if (p.ok) return;
    expect(p.reason).toBe("leaf");
  });

  it("컨텍스트 밖 컨테이너를 더블클릭하면 그 컨테이너로 들어간다", () => {
    const p = planContextEntry({ scene, contextId: "svcs", hitId: "apigw" });
    // apigw 는 llm-path 의 리프다 → 클릭 규칙이 llm-path 로 옮기고 apigw 는 리프라 거부.
    expect(p.ok).toBe(false);
    // 반면 llm-path 자체를 더블클릭하면 들어간다.
    const q = planContextEntry({ scene, contextId: "svcs", hitId: "llm-path" });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.contextId).toBe("llm-path");
  });
});

describe("exitContext / contextChain", () => {
  it("한 단계씩 밖으로, 끝은 루트", () => {
    expect(exitContext(scene, "svcs")).toBe("app-server");
    expect(exitContext(scene, "app-server")).toBe("cloud");
    expect(exitContext(scene, "cloud")).toBeNull();
    expect(exitContext(scene, null)).toBeNull();
  });

  it("체인은 바깥에서 안으로, 자신이 마지막 — 루트 세그먼트는 포함하지 않는다(§1.4)", () => {
    expect(contextChain(scene, "svcs")).toEqual(["cloud", "app-server", "svcs"]);
    expect(contextChain(scene, "cloud")).toEqual(["cloud"]);
    expect(contextChain(scene, null)).toEqual([]);
  });
});

describe("pruneContext — 죽은 컨텍스트를 가장 가까운 유효 조상으로", () => {
  it("살아 있는 컨테이너는 그대로", () => {
    expect(pruneContext(doc, scene, "svcs")).toBe("svcs");
  });

  it("지워진 노드는 조상으로 내려간다 — scene 에 없으니 문서에서 체인을 읽는다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const before = s2.getState().doc!;
    // **맨 `node.remove` 로는 지울 수 없다** — `svcs` 를 가리키는 엣지가 고아가 되어 원자 dispatch 가
    // 통째로 되돌린다(실측: dispatch=false, scene 에 svcs 가 그대로). 앱의 실제 경로인 삭제 플래너를
    // 쓴다 — 이 함정 자체가 `pruneContext` 가 삭제 전 문서를 받아야 하는 이유의 일부다.
    const plan = planDeletion({ model: s2.getState().model, scene: s2.getState().scene, nodeIds: ["svcs"], edgeIds: [] });
    expect("ops" in plan).toBe(true);
    if (!("ops" in plan)) return;
    expect(await s2.dispatch(plan.ops)).toBe(true);
    expect(s2.getState().scene!.nodes.some((n) => n.id === "svcs")).toBe(false);

    // 문서에서 사라졌으므로 **삭제 전 문서**로 체인을 읽어야 조상을 알 수 있다 — App 이 그렇게 부른다.
    expect(pruneContext(before, s2.getState().scene!, "svcs")).toBe("app-server");
    // 삭제 후 문서로 읽으면 체인이 없어 루트로 내려간다 — 안전한 폴백이고, 그래서 순서가 중요하다.
    expect(pruneContext(s2.getState().doc, s2.getState().scene!, "svcs")).toBeNull();
  });

  it("접히면 그 조상으로 내려간다 — 접힌 것 안에는 고를 것이 없다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("svcs");
    expect(pruneContext(s2.getState().doc, s2.getState().scene!, "svcs")).toBe("app-server");
  });

  it("리프에 **머무르지** 않고 가장 가까운 살아 있는 컨테이너로 내려간다", () => {
    // `enterContext` 가 리프를 거부하므로 정상 경로로는 생기지 않는 상태다. 그래도 들고 있게 되면
    // (외부 리로드로 컨테이너가 리프가 되는 경우) 루트까지 튕기는 것보다 부모 컨테이너가 가깝다.
    expect(pruneContext(doc, scene, "nginx")).toBe("app-server");
  });

  it("최상위 리프면 루트로 — 올라갈 컨테이너가 없다", () => {
    expect(pruneContext(doc, scene, "user")).toBeNull();
  });

  it("가장 가까운 조상도 무효면 **그것을 건너뛴다** — 한 칸만 보고 멈추지 않는다", async () => {
    // `svcs` 안에 있는데 그 부모 `app-server` 가 접히면: svcs 도 숨고 app-server 는 컨테이너이지만
    // **접혀 있어** 들어갈 수 없다. 그러면 그 위 `cloud` 까지 올라가야 한다.
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("app-server");
    const sc = s2.getState().scene!;
    expect(sc.nodes.find((n) => n.id === "app-server")?.collapsed).toBe(true);
    expect(pruneContext(s2.getState().doc, sc, "svcs")).toBe("cloud");
  });

  it("루트는 언제나 유효하다", () => {
    expect(pruneContext(doc, scene, null)).toBeNull();
  });
});

describe("§3.1 Tab / Shift+Tab — 컨텍스트 안 형제 순환", () => {
  const sel = (id?: string): SelectionTarget[] => (id === undefined ? [] : [node(id)]);

  it("선택이 없으면 첫 형제부터", () => {
    expect(cycleSibling(scene, "svcs", sel(), 1)).toBe("shop");
  });

  it("Shift+Tab 은 마지막 형제부터", () => {
    expect(cycleSibling(scene, "svcs", sel(), -1)).toBe("chat");
  });

  it("문서 순서로 다음", () => {
    expect(cycleSibling(scene, "svcs", sel("shop"), 1)).toBe("blog");
    expect(cycleSibling(scene, "svcs", sel("blog"), 1)).toBe("wiki");
  });

  it("끝에서 돌아온다", () => {
    expect(cycleSibling(scene, "svcs", sel("chat"), 1)).toBe("shop");
    expect(cycleSibling(scene, "svcs", sel("shop"), -1)).toBe("chat");
  });

  it("선택이 컨텍스트 밖이면 기준점을 새로 잡는다 — 첫 Tab 이 무동작으로 보이지 않게", () => {
    expect(cycleSibling(scene, "svcs", sel("nginx"), 1)).toBe("shop");
  });

  it("형제가 없으면 null", () => {
    expect(cycleSibling(scene, "nginx", sel(), 1)).toBeNull();
  });
});

describe("§3.1 Mod+A · 러버밴드 — 컨텍스트를 문다", () => {
  it("Mod+A 는 직계 자식 전체", () => {
    expect(ids(selectAllInContext(scene, "svcs"))).toEqual(["shop", "blog", "wiki", "chat"]);
    expect(ids(selectAllInContext(scene, null))).toEqual(["user", "vpn", "cloud"]);
  });

  it("러버밴드는 **필터**다 — 승격하면 N→1 로 붕괴한다", () => {
    const rf = [node("shop"), node("blog"), node("nginx"), node("cloud")];
    expect(ids(filterToContext(scene, "svcs", rf))).toEqual(["shop", "blog"]);
  });

  it("엣지는 필터를 통과한다 — §3.1 이 혼합 선택을 허용하고 엣지에는 컨텍스트가 없다", () => {
    const rf: SelectionTarget[] = [node("nginx"), { kind: "edge", id: "user->vpn~0" }];
    expect(filterToContext(scene, "svcs", rf)).toEqual([{ kind: "edge", id: "user->vpn~0" }]);
  });
});

describe("#78 rovingTabIndex — 캔버스의 탭 스톱은 하나", () => {
  const sel = (...ids: string[]): SelectionTarget[] => ids.map(node);

  it("선택이 없으면 첫 형제 — 캔버스에 들어오면 거기서 시작한다", () => {
    expect(rovingTabIndex(scene, "svcs", [])).toBe("shop");
    expect(rovingTabIndex(scene, null, [])).toBe("user");
  });

  it("선택된 직계 자식이 그 하나가 된다", () => {
    expect(rovingTabIndex(scene, "svcs", sel("wiki"))).toBe("wiki");
  });

  it("**`cycleSibling` 의 기준점과 같아야 한다** — 갈리면 Tab 이 포커스와 선택을 다른 곳으로 보낸다", () => {
    for (const s of [[], sel("blog"), sel("nginx"), sel("chat", "wiki")]) {
      const roving = rovingTabIndex(scene, "svcs", s);
      const next = cycleSibling(scene, "svcs", s, 1);
      const ids = directChildren(scene, "svcs").map((n) => n.id);
      // roving 에서 한 칸 나아간 것이 cycleSibling 의 결과여야 한다(선택이 스코프 안일 때).
      const inScope = s.some((t) => ids.includes(t.id));
      if (inScope) expect(next).toBe(ids[(ids.indexOf(roving!) + 1) % ids.length]);
      else expect(roving).toBe(ids[0]); // 밖이면 둘 다 첫 형제에서 출발한다
    }
  });

  it("선택이 컨텍스트 밖이면 첫 형제로 — 스코프 밖은 탭 대상이 아니다", () => {
    expect(rovingTabIndex(scene, "svcs", sel("nginx"))).toBe("shop");
  });

  it("자식이 없는 스코프는 탭 스톱도 없다", () => {
    expect(rovingTabIndex(scene, "nginx", [])).toBeNull();
  });

  it("scene 이 없어도 던지지 않는다", () => {
    expect(rovingTabIndex(null, null, [])).toBeNull();
  });
});

describe("describeContext — 배너가 사실을 말한다", () => {
  it("루트", () => {
    expect(describeContext(scene, null)).toContain("Root context");
  });

  it("컨테이너는 라벨과 직계 자식 수를 말한다", () => {
    const s = describeContext(scene, "svcs");
    expect(s).toContain("4 direct children");
    expect(s).toContain("Esc");
  });
});

describe("뷰가 숨긴 것은 컨텍스트에도 없다 — 정본이 scene 인 이유", () => {
  it("others=hide 뷰에서 숨은 자식은 직계 자식에서 빠진다", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView("auth-view");
    await s2.setOthersOverride("hide");
    const hidden = s2.getState().scene!;
    const shown = directChildren(hidden, "svcs").map((n) => n.id);
    const all = directChildren(scene, "svcs").map((n) => n.id);
    expect(shown.length).toBeLessThan(all.length);
    for (const id of shown) expect(all).toContain(id);
  });
});

describe("경계 — scene 이 null 이어도 던지지 않는다", () => {
  const cases: Array<[string, () => unknown]> = [
    ["resolveClick", () => resolveClick({ scene: null, contextId: "svcs", hit: node("x") })],
    ["enterContext", () => enterContext(null, "svcs", null)],
    ["exitContext", () => exitContext(null, "svcs")],
    ["contextChain", () => contextChain(null, "svcs")],
    ["cycleSibling", () => cycleSibling(null, null, [], 1)],
    ["selectAllInContext", () => selectAllInContext(null, null)],
    ["filterToContext", () => filterToContext(null, null, [node("x")])],
    ["pruneContext", () => pruneContext(null, null, "svcs")],
    ["describeContext", () => describeContext(null, "svcs")],
    ["isInContext", () => isInContext(null, null, "x")],
    ["hoistToContext", () => hoistToContext(null, null, "x")],
  ];
  for (const [name, fn] of cases) {
    it(`${name} 은 던지지 않는다`, () => {
      expect(fn).not.toThrow();
    });
  }

  it("null scene 의 컨텍스트 해석은 입력을 그대로 돌려준다", () => {
    const r = resolveClick({ scene: null, contextId: "svcs" as ContextId, hit: node("x") });
    expect(r.contextId).toBe("svcs");
    expect(r.target).toEqual(node("x"));
  });
});
