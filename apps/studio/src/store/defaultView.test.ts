/**
 * `default: true` 뷰 = 문서 열 때 초기 뷰 — 01-schema §218 · 백로그 #75.
 *
 * 이 필드는 파싱·보존되고 E208 이 유일성까지 검사했는데 **읽는 곳이 없었다**. 그래서 픽스처가
 * `auth-view … default: true` 를 갖고 있어도 스튜디오는 늘 `전체` 로 열렸다.
 *
 * 여기서 고정하는 것은 값 하나가 아니라 **경계**다: `load`(문서 열기)는 적용하고,
 * `externalChange`/`resolveConflict`(같은 문서의 갱신)는 사용자가 고른 뷰를 지킨다.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function open(src: string): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
  await store.load(src);
  return store;
}

const activeOf = (store: EditorStore): string | null => store.getState().viewState.activeViewId;

/** 뷰 둘 — `wide` 가 `default: true`. 엣지 kind 로 갈라 뷰 효과를 관측할 수 있게 한다. */
function docWith(views: string): string {
  return [
    "version: 1",
    "kinds:",
    "  auth: {label: 인증}",
    "  data: {label: 데이터}",
    "nodes:",
    "  - {id: a, label: A, position: [0, 0]}",
    "  - {id: b, label: B, position: [200, 0]}",
    "  - {id: c, label: C, position: [400, 0]}",
    "edges:",
    '  - "a -> b : auth"',
    '  - "b -> c : data"',
    "views:",
    views,
    "",
  ].join("\n");
}

const TWO_VIEWS = docWith(
  ["  - {id: only-auth, label: 인증, match: {kinds: [auth]}, default: true}", "  - {id: only-data, label: 데이터, match: {kinds: [data]}}"].join(
    "\n",
  ),
);

describe("#75 default: true 뷰 — 문서 열 때 적용", () => {
  it("픽스처를 열면 auth-view 가 활성이다 — 전에는 늘 null(전체)이었다", async () => {
    const store = await open(FIXTURE);
    // 픽스처의 `{id: auth-view, label: 인증, match: {kinds: [auth]}, default: true}`
    expect(activeOf(store)).toBe("auth-view");
  });

  it("default 를 선언한 뷰가 활성이 된다 — 첫 뷰가 아니라 그 뷰다", async () => {
    const store = await open(
      docWith(
        [
          "  - {id: only-data, label: 데이터, match: {kinds: [data]}}",
          "  - {id: only-auth, label: 인증, match: {kinds: [auth]}, default: true}",
        ].join("\n"),
      ),
    );
    // 문서 순서상 첫 뷰는 only-data 다 — 순서가 아니라 `default` 를 읽는지 본다.
    expect(activeOf(store)).toBe("only-auth");
  });

  it("default 뷰가 없으면 전체(null)로 남는다", async () => {
    const store = await open(docWith("  - {id: only-auth, label: 인증, match: {kinds: [auth]}}"));
    expect(activeOf(store)).toBeNull();
  });

  it("default: false 를 명시해도 전체(null)다", async () => {
    const store = await open(docWith("  - {id: only-auth, label: 인증, match: {kinds: [auth]}, default: false}"));
    expect(activeOf(store)).toBeNull();
  });

  it("views 키가 아예 없어도 안전하다", async () => {
    const store = await open(
      ["version: 1", "nodes:", "  - {id: a, label: A, position: [0, 0]}", ""].join("\n"),
    );
    expect(activeOf(store)).toBeNull();
  });

  it("**뷰가 실제로 효과를 낸다** — 초기 상태에서 이미 비포커스 요소가 dim 이다", async () => {
    const store = await open(TWO_VIEWS);
    const scene = store.getState().scene;
    expect(scene).not.toBeNull();
    // only-auth = `a -> b : auth` 만 포커스. `b -> c : data` 는 others 기본값(dim)이라
    // 사라지지 않고 흐려진다 — 즉 활성 뷰가 컴파일에 닿았다는 관측 가능한 증거다.
    const dimmed = scene!.edges.filter((e) => e.dimmed === true).map((e) => e.id);
    const lit = scene!.edges.filter((e) => e.dimmed !== true).map((e) => e.id);
    expect(lit).toEqual(["a->b~0"]);
    expect(dimmed).toEqual(["b->c~0"]);
  });

  it("전체로 되돌리면 dim 이 사라진다 — 초기값이 강제가 아니다", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView(null);
    expect(activeOf(store)).toBeNull();
    expect(store.getState().scene!.edges.some((e) => e.dimmed === true)).toBe(false);
  });

  it("문서 열기는 dirty 를 만들지 않는다 — 뷰 상태는 세션이다(§9)", async () => {
    const store = await open(TWO_VIEWS);
    expect(activeOf(store)).toBe("only-auth");
    expect(store.getState().dirty).toBe(false);
  });
});

describe("#75 경계 — 리로드는 사용자가 고른 뷰를 지킨다", () => {
  it("externalChange 는 활성 뷰를 default 로 되돌리지 않는다", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView("only-data"); // 사용자가 default 아닌 뷰를 골랐다

    // 디스크가 바뀌었다(라벨 한 글자) — 같은 문서의 갱신이다.
    await store.externalChange(TWO_VIEWS.replace("label: A", "label: A2"));

    expect(activeOf(store)).toBe("only-data");
    expect(store.getState().source).toContain("label: A2");
  });

  it("전체(null)를 고른 뒤 리로드해도 전체로 남는다 — 되돌리기가 아니라 유지다", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView(null);
    await store.externalChange(TWO_VIEWS.replace("label: A", "label: A2"));
    expect(activeOf(store)).toBeNull();
  });

  it("reload 를 undo 해도 활성 뷰는 그대로다 — 히스토리에 뷰 상태가 없다", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView("only-data");
    await store.externalChange(TWO_VIEWS.replace("label: A", "label: A2"));
    await store.undo();
    expect(store.getState().source).toContain("label: A,"); // flow 맵이라 뒤가 `,` 다
    expect(store.getState().source).not.toContain("label: A2");
    expect(activeOf(store)).toBe("only-data");
  });

  it("다시 load 하면(= 문서 열기) 그때는 default 로 돌아간다", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView("only-data");
    await store.load(TWO_VIEWS);
    expect(activeOf(store)).toBe("only-auth");
  });
});

describe("#75 pruneActiveView — 죽은 활성 뷰 id 는 전체로 되돌린다", () => {
  it("소스에서 활성 뷰 항목을 지우면 전체(null)가 된다", async () => {
    const store = await open(TWO_VIEWS);
    expect(activeOf(store)).toBe("only-auth");

    const without = TWO_VIEWS.split("\n")
      .filter((l) => !l.includes("id: only-auth"))
      .join("\n");
    await store.applySourceEdit(without);

    expect(activeOf(store)).toBeNull();
  });

  it("활성 뷰의 id 를 바꾸면(rename) 새 id 를 따라가지 않고 전체가 된다", async () => {
    const store = await open(TWO_VIEWS);
    // rename 과 delete 를 구별할 수 없어서 `전체` 로 간다 — `pruneActiveView` 주석의 판단.
    await store.applySourceEdit(TWO_VIEWS.replace("id: only-auth", "id: renamed-auth"));
    expect(activeOf(store)).toBeNull();
  });

  it("view.remove op 로 지워도 같다 — App 의 명시적 리셋에 의존하지 않는다", async () => {
    const store = await open(TWO_VIEWS);
    const ok = await store.dispatch({ op: "view.remove", id: "only-auth" });
    expect(ok).toBe(true);
    expect(activeOf(store)).toBeNull();
  });

  it("살아 있는 뷰는 건드리지 않는다 — 무관한 편집에 뷰가 튕기지 않는다", async () => {
    const store = await open(TWO_VIEWS);
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "A!" });
    expect(activeOf(store)).toBe("only-auth");
  });

  it('예약 id `all` 은 문서에 없어도 살려 둔다 — R21(암묵 전체 뷰) 대칭', async () => {
    // `resolveActiveViewDef` 도 `all` 을 같은 자리에서 걸러 낸다(둘 다 null 취급). prune 이 그걸
    // 모르면 저장된 표현이 `all` → `null` 로 조용히 바뀌어 두 함수가 같은 상태를 다르게 적는다.
    // 문서는 `all` 을 선언할 수 없으므로(R21 · verify:contract) 모델 조회로는 절대 못 찾는다.
    const store = await open(TWO_VIEWS);
    await store.setActiveView("all");
    expect(activeOf(store)).toBe("all");

    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "A!" }); // recompute → prune
    expect(activeOf(store)).toBe("all");
    expect(store.getState().scene!.edges.some((e) => e.dimmed === true)).toBe(false); // 전체로 동작
  });
});
