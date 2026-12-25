/**
 * `autoInsertionIndex` — 자동배치 컨테이너 드롭의 삽입 인덱스(02-boxmodel §39 · §132).
 *
 * 이 경로가 틀리면 **문서 순서가 조용히 틀어진다**. 진단으로는 못 잡는다 — `dispatch` 는
 * validate 를 재실행하지 않아 W303 도 안 뜨고, 결과 YAML 은 언제나 유효하다. 그래서 검증은
 * "좌표를 주고 index 를 수치로 단정" 하는 것 뿐이다.
 *
 * 좌표는 픽스처의 **실측 rect** 에서 유도한다(중점 ± 1px). 절대 상수를 박으면 픽스처가 한 칸
 * 움직이는 순간 테스트가 이유 없이 죽는데, 여기서 지켜야 할 계약은 절대 위치가 아니라
 * "중점 기준 앞/뒤" 다. 단 백로그가 회귀 기준으로 명시한 두 케이스(첫 자식 왼쪽 → 0,
 * 마지막 자식 오른쪽 → 자식 수)는 실측 절대값으로도 함께 박아 둔다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { Rect, ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { autoInsertionIndex, containerAt, dropPreviewAt, dropTargetAt, insertionAt, isOutside } from "./insertionIndex.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function storeOf(source: string) {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
  await store.load(source);
  const { model, scene, diagnostics } = store.getState();
  const errs = diagnostics.filter((d) => d.severity === "error");
  if (errs.length) throw new Error("문서 오류: " + JSON.stringify(errs));
  return { store, model, scene };
}

const rectOf = (scene: Scene | null, id: string): Rect => scene!.nodes.find((n) => n.id === id)!.rect;
const midX = (r: Rect) => r.x + r.w / 2;
const midY = (r: Rect) => r.y + r.h / 2;

/** 부모 안 드롭 한 번 — 축이 아닌 쪽 좌표는 부모 중앙으로 고정한다. */
const idxAt = (model: ResolvedModel | null, scene: Scene | null, parentId: string, x: number, y: number) =>
  autoInsertionIndex({ model, scene, parentId, point: { x, y } });

describe("autoInsertionIndex — row (픽스처 svcs, gap 20)", () => {
  it("주축 중점 비교로 형제 사이 모든 경계를 가른다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // shop/blog/wiki/chat 는 w=160, gap 20 → 중점이 180 간격. 원점(첫 자식 x)은 상위
    // 배치가 정하므로 박지 않는다 — 엔진이 컨테이너를 옮길 때마다 이유 없이 죽던 자리다.
    const kids = ["shop", "blog", "wiki", "chat"].map((id) => rectOf(scene, id));
    const mids = kids.map(midX);
    const o = kids[0]!.x;
    expect(mids).toEqual([o + 80, o + 260, o + 440, o + 620]);
    const y = midY(kids[0]!);

    // 각 중점의 바로 왼쪽 → 그 형제 **앞**(= 그 형제의 인덱스)
    mids.forEach((m, i) => expect(idxAt(model, scene, "svcs", m - 1, y)).toBe(i));
    // 각 중점의 바로 오른쪽 → 그 형제 **뒤**
    mids.forEach((m, i) => expect(idxAt(model, scene, "svcs", m + 1, y)).toBe(i + 1));
  });

  it("백로그 회귀 기준 — 첫 자식 왼쪽은 0, 마지막 자식 오른쪽은 자식 수", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const svcs = rectOf(scene, "svcs");
    const first = rectOf(scene, "shop");
    const last = rectOf(scene, "chat");
    const y = midY(first);

    // 첫 자식의 왼쪽 변보다 더 왼쪽(부모 padding 안)
    expect(idxAt(model, scene, "svcs", first.x - 1, y)).toBe(0);
    expect(idxAt(model, scene, "svcs", svcs.x + 1, y)).toBe(0);
    // 마지막 자식의 오른쪽 변보다 더 오른쪽
    expect(idxAt(model, scene, "svcs", last.x + last.w + 1, y)).toBe(4);
    expect(idxAt(model, scene, "svcs", svcs.x + svcs.w - 1, y)).toBe(4);
  });

  it("중점과 정확히 같으면 그 형제 뒤로 간다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const first = rectOf(scene, "shop");
    expect(idxAt(model, scene, "svcs", midX(first), midY(first))).toBe(1);
  });

  it("교차축은 보지 않는다 — 헤더 밴드·패딩에 떨어져도 같은 index", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const svcs = rectOf(scene, "svcs");
    const x = midX(rectOf(scene, "blog")) + 1; // → index 2
    const child = rectOf(scene, "blog");
    expect(idxAt(model, scene, "svcs", x, midY(child))).toBe(2);
    expect(idxAt(model, scene, "svcs", x, svcs.y + 2)).toBe(2); // 헤더 밴드
    expect(idxAt(model, scene, "svcs", x, svcs.y + svcs.h - 2)).toBe(2); // 아래 패딩
  });
});

describe("autoInsertionIndex — column (픽스처 llm-path, gap 28)", () => {
  it("주축이 y 다 — x 를 흔들어도 index 가 흔들리지 않는다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["apigw", "lambda", "bedrock"].map((id) => rectOf(scene, id));
    const mids = kids.map(midY);
    // 단조 증가여야 계산이 성립한다
    expect(mids[0]!).toBeLessThan(mids[1]!);
    expect(mids[1]!).toBeLessThan(mids[2]!);

    const parent = rectOf(scene, "llm-path");
    mids.forEach((m, i) => {
      expect(idxAt(model, scene, "llm-path", midX(kids[i]!), m - 1)).toBe(i);
      expect(idxAt(model, scene, "llm-path", midX(kids[i]!), m + 1)).toBe(i + 1);
      // x 를 부모 좌·우 끝으로 밀어도 같은 답
      expect(idxAt(model, scene, "llm-path", parent.x + 1, m - 1)).toBe(i);
      expect(idxAt(model, scene, "llm-path", parent.x + parent.w - 1, m - 1)).toBe(i);
    });
  });
});

const GRID_DOC = `version: 1
meta: {title: grid}
nodes:
  - id: gp
    label: gp
    variant: container
    layout: {mode: grid, cols: 2, gap: 10}
    children:
      - {id: g1, label: g1}
      - {id: g2, label: g2}
      - {id: g3, label: g3}
      - {id: g4, label: g4}
      - {id: g5, label: g5}
`;

describe("autoInsertionIndex — grid (cols 2, 자식 5 → 마지막 행이 덜 찬다)", () => {
  it("행을 먼저 고르고 그 행 안에서 x 중점을 비교한다 (행우선)", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    // 전제: 같은 행은 y 가 완전히 같고, 행은 3개다
    expect(g[0]!.y).toBe(g[1]!.y);
    expect(g[2]!.y).toBe(g[3]!.y);
    expect(new Set(g.map((r) => r.y)).size).toBe(3);

    // 0행 — g1 앞 / g1·g2 사이 / g2 뒤
    expect(idxAt(model, scene, "gp", midX(g[0]!) - 1, midY(g[0]!))).toBe(0);
    expect(idxAt(model, scene, "gp", midX(g[0]!) + 1, midY(g[0]!))).toBe(1);
    expect(idxAt(model, scene, "gp", midX(g[1]!) + 1, midY(g[1]!))).toBe(2);
    // 1행 — g3 앞 / g3·g4 사이 / g4 뒤
    expect(idxAt(model, scene, "gp", midX(g[2]!) - 1, midY(g[2]!))).toBe(2);
    expect(idxAt(model, scene, "gp", midX(g[2]!) + 1, midY(g[2]!))).toBe(3);
    expect(idxAt(model, scene, "gp", midX(g[3]!) + 1, midY(g[3]!))).toBe(4);
    // 2행(덜 찬 행) — g5 앞은 4, 뒤는 5(= 자식 수, append)
    expect(idxAt(model, scene, "gp", midX(g[4]!) - 1, midY(g[4]!))).toBe(4);
    expect(idxAt(model, scene, "gp", midX(g[4]!) + 1, midY(g[4]!))).toBe(5);
  });

  it("행 위/아래로 벗어난 드롭은 첫 행·마지막 행으로 떨어진다", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    const gp = rectOf(scene, "gp");
    // 첫 행보다 위(헤더 밴드) → 0행 해석
    expect(idxAt(model, scene, "gp", midX(g[0]!) - 1, gp.y + 1)).toBe(0);
    expect(idxAt(model, scene, "gp", midX(g[1]!) + 1, gp.y + 1)).toBe(2);
    // 마지막 행보다 아래 → 마지막 행 해석
    expect(idxAt(model, scene, "gp", midX(g[4]!) + 1, gp.y + gp.h - 1)).toBe(5);
  });

  it("행 사이 간격은 중점으로 갈린다 — 위 절반은 윗행, 아래 절반은 아랫행", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    const bottom0 = g[0]!.y + g[0]!.h;
    const top1 = g[2]!.y;
    expect(bottom0).toBeLessThan(top1); // 전제: 행 사이에 gap 이 있다
    const sep = (bottom0 + top1) / 2;
    const x = midX(g[1]!) + 1; // 각 행의 오른쪽 끝

    expect(idxAt(model, scene, "gp", x, sep - 1)).toBe(2); // 0행 끝
    expect(idxAt(model, scene, "gp", x, sep + 1)).toBe(4); // 1행 끝
  });
});

describe("isOutside — dragleave 가드와 컨테이너 후보 필터가 공유하는 술어 (#37)", () => {
  const r: Rect = { x: 10, y: 20, w: 100, h: 50 };

  it("안쪽 점은 false", () => {
    expect(isOutside(r, { x: 60, y: 45 })).toBe(false);
  });

  it("경계선 위는 **안쪽**이다 — 변에 걸친 드래그가 깜박이지 않아야 한다", () => {
    for (const p of [
      { x: 10, y: 20 }, // 좌상
      { x: 110, y: 70 }, // 우하
      { x: 10, y: 45 }, // 좌변
      { x: 60, y: 70 }, // 하변
    ]) {
      expect(isOutside(r, p), JSON.stringify(p)).toBe(false);
    }
  });

  it("네 방향 각각으로 1px 벗어나면 true", () => {
    expect(isOutside(r, { x: 9, y: 45 })).toBe(true);
    expect(isOutside(r, { x: 111, y: 45 })).toBe(true);
    expect(isOutside(r, { x: 60, y: 19 })).toBe(true);
    expect(isOutside(r, { x: 60, y: 71 })).toBe(true);
  });

  it("NaN 은 밖으로 보지 않는다 — 그 방어는 호출자(containerAt)가 먼저 한다", () => {
    // 비교가 전부 false 라 "안쪽" 이 된다. containerAt 이 유한성을 먼저 끊는 이유가 이것이다.
    expect(isOutside(r, { x: Number.NaN, y: Number.NaN })).toBe(false);
    expect(containerAtIsNullForNaN()).toBe(true);
  });
});

/** 위 테스트의 짝 — 유한성 방어가 실제로 `containerAt` 에 있다는 것을 함께 고정한다. */
function containerAtIsNullForNaN(): boolean {
  const scene = { nodes: [] } as unknown as Scene;
  return containerAt(scene, null, { x: Number.NaN, y: 0 }) === null;
}

describe("dropPreviewAt — 삽입선 기하 (#37)", () => {
  it("row: 인덱스마다 선이 형제 사이 간격 중앙에 선다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["shop", "blog", "wiki", "chat"].map((id) => rectOf(scene, id));
    // w=160, gap 20 → 형제 x 가 180 간격. 원점 o(첫 자식 x)는 상위 배치가 정하므로 상대값으로 쓴다
    // (2026-09-17 기본값 조정, 2026-12-20 컨테이너 간 엣지 반영 때 두 번 절대값이 깨졌다).
    const o = kids[0]!.x;
    expect(kids.map((r) => r.x - o)).toEqual([0, 180, 360, 540]);
    const y = midY(kids[0]!);

    const lineAt = (x: number) => dropPreviewAt({ model, scene, point: { x: o + x, y } }).line;

    // index 0 — 첫 자식의 **왼쪽 변**
    expect(lineAt(12)).toMatchObject({ axis: "x", pos: o });
    // index 1 — shop 오른쪽 변(+160)과 blog 왼쪽 변(+180) 사이 = +170
    expect(lineAt(112)).toMatchObject({ axis: "x", pos: o + 170 });
    // index 2 — +340 과 +360 사이 = +350
    expect(lineAt(312)).toMatchObject({ axis: "x", pos: o + 350 });
    // index 3 — +520 과 +540 사이 = +530
    expect(lineAt(512)).toMatchObject({ axis: "x", pos: o + 530 });
    // index 4(맨 뒤) — 마지막 자식의 **오른쪽 변**(+700)
    expect(lineAt(702)).toMatchObject({ axis: "x", pos: o + 700 });
  });

  it("row: 선의 교차축 범위는 형제 bbox 다 (부모 content-box 가 아니다)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["shop", "blog", "wiki", "chat"].map((id) => rectOf(scene, id));
    const top = Math.min(...kids.map((r) => r.y));
    const bottom = Math.max(...kids.map((r) => r.y + r.h));
    const line = dropPreviewAt({ model, scene, point: { x: midX(kids[1]!), y: midY(kids[0]!) } }).line!;
    expect({ from: line.from, to: line.to }).toEqual({ from: top, to: bottom });
    // 부모보다 좁아야 한다 — 부모는 패딩·헤더를 포함한다
    const svcs = rectOf(scene, "svcs");
    expect(line.from).toBeGreaterThan(svcs.y);
    expect(line.to).toBeLessThan(svcs.y + svcs.h);
  });

  it("column: 주축이 y 라 가로 바가 된다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["apigw", "lambda", "bedrock"].map((id) => rectOf(scene, id));
    const x = midX(kids[0]!);
    const line = dropPreviewAt({ model, scene, point: { x, y: midY(kids[0]!) + 1 } }).line!;
    expect(line.axis).toBe("y");
    // index 1 — apigw 아래 변과 lambda 위 변 사이
    expect(line.pos).toBe((kids[0]!.y + kids[0]!.h + kids[1]!.y) / 2);
    // 교차축은 형제들의 x bbox
    expect(line.from).toBe(Math.min(...kids.map((r) => r.x)));
    expect(line.to).toBe(Math.max(...kids.map((r) => r.x + r.w)));
  });

  it("grid: 선이 **그 행만** 덮는다 — 다른 행에 꽂히는 것처럼 보이면 안 된다", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    // 1행(g3·g4) 안에서 g3 뒤에 꽂는다
    const line = dropPreviewAt({ model, scene, point: { x: midX(g[2]!) + 1, y: midY(g[2]!) } }).line!;
    expect(line.axis).toBe("x");
    expect(line.pos).toBe((g[2]!.x + g[2]!.w + g[3]!.x) / 2);
    // 교차축 범위가 1행에 한정된다 — 0행(g1)이나 2행(g5)을 덮지 않는다
    expect(line.from).toBe(g[2]!.y);
    expect(line.to).toBe(g[2]!.y + g[2]!.h);
    expect(line.from).toBeGreaterThan(g[0]!.y);
    expect(line.to).toBeLessThan(g[4]!.y);
  });

  it("좌표 드롭(free·최상위)에는 선이 없다 — 하이라이트만", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const ec2 = rectOf(scene, "app-server"); // free 부모
    const free = dropPreviewAt({ model, scene, point: { x: ec2.x + 5, y: ec2.y + 5 } });
    expect(free.parentId).toBe("app-server");
    expect(free.index).toBeNull();
    expect(free.line).toBeNull();

    const top = dropPreviewAt({ model, scene, point: { x: -9999, y: -9999 } });
    expect(top).toEqual({ parentId: null, index: null, line: null });
  });

  it("빈 auto 컨테이너는 인덱스 0 이지만 그릴 선이 없다", async () => {
    const { store } = await storeOf(fixtureSource);
    await store.dispatch({
      op: "node.add",
      parentId: null,
      node: { id: "empty-row", label: "empty-row", variant: "container", layout: { mode: "row" }, children: [] },
    });
    const { model, scene } = store.getState();
    const r = rectOf(scene, "empty-row");
    const p = dropPreviewAt({ model, scene, point: { x: midX(r), y: midY(r) } });
    expect(p).toMatchObject({ parentId: "empty-row", index: 0, line: null });
  });

  it("선 위치는 인덱스와 **같은 줄**에서 나온다 — 둘이 어긋날 수 없다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["shop", "blog", "wiki", "chat"].map((id) => rectOf(scene, id));
    const y = midY(kids[0]!);
    // 부모를 촘촘히 훑어 index 와 line.pos 가 단조 일치하는지 본다.
    // 범위는 형제 bbox 안쪽 끝에서 끝까지다 — 밖으로 나가면 부모가 달라져 `index` 가 null 이 된다.
    // 절대값으로 박았던 범위가 컨테이너 이동 때마다 부모 밖으로 벗어났으므로 bbox 에서 유도한다.
    const x0 = kids[0]!.x + 4;
    const x1 = kids[3]!.x + kids[3]!.w - 6;
    let prevIdx = -1;
    let prevPos = -Infinity;
    for (let x = x0; x <= x1; x += 5) {
      const { index, line } = dropPreviewAt({ model, scene, point: { x, y } });
      expect(index).not.toBeNull();
      expect(line).not.toBeNull();
      if (index! > prevIdx) {
        expect(line!.pos).toBeGreaterThan(prevPos); // 인덱스가 커지면 선도 오른쪽으로
        prevIdx = index!;
        prevPos = line!.pos;
      } else {
        expect(line!.pos).toBe(prevPos); // 같은 인덱스면 같은 선
      }
    }
    expect(prevIdx).toBe(4); // 끝까지 훑었다
  });
});

describe("containerAt + excludeSubtree — 사이클 원천 차단 (§1 · #47)", () => {
  it("자기 자신은 후보에서 빠진다 — 자기 안으로 들어갈 수 없다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const svcs = rectOf(scene, "svcs");
    const center = { x: midX(svcs), y: midY(svcs) };
    // 제외 없이는 자기가 가장 안쪽이다
    expect(containerAt(scene, model, center)).toBe("svcs");
    // 제외하면 조상으로 떨어진다
    const out = containerAt(scene, model, center, "svcs");
    expect(out).not.toBe("svcs");
    expect(out === null || model!.nodes.has(out)).toBe(true);
  });

  it("**자손**도 함께 빠진다 — 자기 자손 안으로 드롭하면 사이클이다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // app-server ⊃ svcs ⊃ shop. app-server 을 끌 때 svcs 는 후보가 되면 안 된다.
    const inner = rectOf(scene, "svcs");
    const center = { x: midX(inner), y: midY(inner) };
    expect(containerAt(scene, model, center)).toBe("svcs"); // 제외 없이는 자손이 잡힌다
    const out = containerAt(scene, model, center, "app-server");
    // svcs 도 app-server 도 아니어야 한다 — 둘 다 서브트리다
    expect(out).not.toBe("svcs");
    expect(out).not.toBe("app-server");
  });

  it("서브트리 밖 컨테이너는 여전히 후보다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const llm = rectOf(scene, "llm-path");
    // svcs 를 끌 때 llm-path(형제 계열)는 후보로 남아야 한다
    expect(containerAt(scene, model, { x: midX(llm), y: midY(llm) }, "svcs")).toBe("llm-path");
  });
});

describe("dropTargetAt — §1 드롭 판정 규칙 (#47)", () => {
  const at = (scene: Scene | null, id: string) => {
    const r = rectOf(scene, id);
    return { x: midX(r), y: midY(r) };
  };

  it("자기 부모 안에 있으면 부모가 유지된다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(dropTargetAt({ model, scene, nodeId: "shop", center: at(scene, "shop") })).toBe("svcs");
  });

  it("옆 컨테이너 안으로 들어가면 그 컨테이너 — 문턱 없음", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // shop(svcs 자식)의 중심을 llm-path 안으로 옮긴다. svcs 와 llm-path 는 조상 관계가 아니다.
    expect(dropTargetAt({ model, scene, nodeId: "shop", center: at(scene, "llm-path") })).toBe("llm-path");
  });

  /**
   * 키가 `Alt` → `Mod` 로 옮겨 갔다(R25 재배정 · [[Canvas]] `noAssistFrom`). 이 인자는 이제 키가
   * 아니라 **정책**(`lockParent`)이라 다음에 키가 또 바뀌어도 여기는 안 흔들린다.
   */
  it("부모 고정은 reparent 를 억제한다 — §1 '부모 고정'", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const center = at(scene, "llm-path");
    expect(dropTargetAt({ model, scene, nodeId: "shop", center, lockParent: true })).toBe("svcs");
    // 끄면 평소대로 그 컨테이너로 간다 — 가드가 무조건 참을 돌려주는 것이 아님을 함께 잠근다.
    expect(dropTargetAt({ model, scene, nodeId: "shop", center, lockParent: false })).toBe("llm-path");
  });

  it("자기 서브트리로는 갈 수 없다 — 사이클 차단", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // svcs 를 끌면서 자기 자식 shop 위에 놓아도 svcs 가 될 수 없다
    const out = dropTargetAt({ model, scene, nodeId: "svcs", center: at(scene, "shop") });
    expect(out).not.toBe("svcs");
  });

  describe("탈출 문턱 24px — §3.4", () => {
    it("경계에서 살짝(23px) 벗어나면 부모를 유지한다", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      const svcs = rectOf(scene, "svcs");
      // svcs 왼쪽 경계에서 23px 밖 — 조상(app-server) 영역이지만 문턱 미달
      const center = { x: svcs.x - 23, y: midY(svcs) };
      expect(dropTargetAt({ model, scene, nodeId: "shop", center })).toBe("svcs");
    });

    it("24px 이상 벗어나면 탈출한다", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      const svcs = rectOf(scene, "svcs");
      const center = { x: svcs.x - 24, y: midY(svcs) };
      const out = dropTargetAt({ model, scene, nodeId: "shop", center });
      expect(out).not.toBe("svcs");
      // svcs 는 app-server 안에 있으므로 조상으로 떨어진다
      expect(out).toBe("app-server");
    });

    it("아래·위 방향도 같은 문턱", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      const svcs = rectOf(scene, "svcs");
      const x = midX(svcs);
      expect(dropTargetAt({ model, scene, nodeId: "shop", center: { x, y: svcs.y - 23 } })).toBe("svcs");
      expect(dropTargetAt({ model, scene, nodeId: "shop", center: { x, y: svcs.y - 24 } })).not.toBe("svcs");
    });

    it("아주 멀리 나가면 최상위(null)", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      expect(dropTargetAt({ model, scene, nodeId: "shop", center: { x: -9999, y: -9999 } })).toBeNull();
    });
  });
});

describe("insertionAt + exclude — 순서 변경 모드 (#42)", () => {
  /** 자식 중심을 드롭 지점으로 삼는다 — Canvas 가 하는 것과 같다. */
  const centerOf = (r: Rect) => ({ x: midX(r), y: midY(r) });

  it("exclude 는 인덱스를 **제거 후** 좌표계로 만든다 — node.move 에 그대로 실린다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const chat = rectOf(scene, "chat");
    // chat 를 shop 앞으로: 제거 후 리스트 [shop, blog, wiki] 의 0번
    const r = insertionAt({
      model,
      scene,
      parentId: "svcs",
      point: { x: rectOf(scene, "shop").x - 5, y: midY(chat) },
      exclude: "chat",
    })!;
    expect(r.index).toBe(0);
    // exclude 없이 세면 같은 지점이 0 이지만 정의역이 다르다(자식 4개 기준)
    expect(autoInsertionIndex({ model, scene, parentId: "svcs", point: { x: rectOf(scene, "shop").x - 5, y: midY(chat) } })).toBe(0);
    // 뒤로 옮기는 경우가 두 좌표계를 가른다 — shop 를 chat 뒤로
    const back = insertionAt({
      model,
      scene,
      parentId: "svcs",
      point: { x: rectOf(scene, "chat").x + rectOf(scene, "chat").w + 5, y: midY(chat) },
      exclude: "shop",
    })!;
    expect(back.index).toBe(3); // 제거 후 리스트 길이 3 → 맨 뒤
    // exclude 를 안 하면 4 가 나온다 — 그대로 node.move 에 실으면 clamp 되어 우연히 맞지만,
    // 중간으로 옮기는 경우엔 한 칸 밀린다(그게 #34 주석이 경고한 off-by-one 이다)
    expect(autoInsertionIndex({ model, scene, parentId: "svcs", point: { x: rectOf(scene, "chat").x + rectOf(scene, "chat").w + 5, y: midY(chat) } })).toBe(4);
  });

  it("제자리 드래그는 index === 현재 위치 — 그래서 op 를 안 낼 수 있다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const ids = ["shop", "blog", "wiki", "chat"];
    ids.forEach((id, current) => {
      const r = insertionAt({ model, scene, parentId: "svcs", point: centerOf(rectOf(scene, id)), exclude: id })!;
      // 제거 후 리스트의 k 번에 넣으면 원래 k 번으로 복원된다 — 그 항등식이 제자리 판정의 근거다
      expect(r.index, id).toBe(current);
    });
  });

  it("계산한 index 로 node.move 하면 의도한 순서가 된다 — 왕복까지", async () => {
    const { store, model, scene } = await storeOf(fixtureSource);
    // shop 를 blog·wiki 사이로 (제거 후 [blog, wiki, chat] 의 1번)
    const gapPoint = { x: (rectOf(scene, "blog").x + rectOf(scene, "blog").w + rectOf(scene, "wiki").x) / 2, y: midY(rectOf(scene, "blog")) };
    const r = insertionAt({ model, scene, parentId: "svcs", point: gapPoint, exclude: "shop" })!;
    expect(r.index).toBe(1);

    const before = store.getState().source;
    await store.dispatch({ op: "node.move", id: "shop", parentId: "svcs", index: r.index });
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("svcs")!.childIds).toEqual(["blog", "shop", "wiki", "chat"]);
    // **좌표는 쓰이지 않았다** — auto 부모의 자식은 순서만 기록한다(#42 의 본론)
    expect(s.model!.nodes.get("shop")!.def.position).toBeUndefined();
    // undo 가 바이트를 복원한다(io 의 텍스트 이전 덕분 — 재직렬화였다면 서식이 깨졌다)
    await store.undo();
    expect(store.getState().source).toBe(before);
  });

  it("선도 함께 나온다 — 순서 변경 중 삽입선을 그릴 수 있다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const r = insertionAt({ model, scene, parentId: "svcs", point: centerOf(rectOf(scene, "wiki")), exclude: "shop" })!;
    expect(r.line).not.toBeNull();
    expect(r.line!.axis).toBe("x");
  });

  it("free 부모의 자식은 순서 변경 모드가 아니다 — null", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // app-server 은 free — 그 자식은 좌표로 움직인다
    expect(insertionAt({ model, scene, parentId: "app-server", point: { x: 0, y: 0 }, exclude: "crm-server" })).toBeNull();
  });

  it("형제가 자기뿐이면 옮길 곳이 없다 — index 0, 선 없음", async () => {
    const { model, scene } = await storeOf(`version: 1
meta: {title: solo}
nodes:
  - id: p
    label: p
    layout: {mode: row}
    children:
      - {id: only, label: only}
`);
    const r = insertionAt({ model, scene, parentId: "p", point: { x: 0, y: 0 }, exclude: "only" })!;
    expect(r).toMatchObject({ index: 0, line: null });
  });
});

/**
 * reparent 커밋 조립(#47) — Canvas 가 만드는 op 배열을 여기서 재현해 결과를 고정한다.
 *
 * RF 드래그 자체는 이 환경에서 구동할 수 없어서(ENVIRONMENT-BLOCKED) **조립과 결과**를 검증한다.
 * 02-boxmodel §40 이 "1개 원자 커맨드" 를 요구하므로 배열 한 번으로 보내고, undo 1회로 되돌아가는지
 * 까지 본다.
 */
describe("reparent 커밋 (§1 · §40 · #47)", () => {
  const DOC = `version: 1
meta: {title: reparent}
nodes:
  - id: free-a
    label: free-a
    variant: container
    position: {x: 0, y: 0}
    size: {w: 400, h: 300}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
      - {id: stay, label: stay, position: {x: 200, y: 20}}
  - id: free-b
    label: free-b
    variant: container
    position: {x: 500, y: 0}
    size: {w: 400, h: 300}
    children:
      - {id: other, label: other, position: {x: 10, y: 20}}
  - id: row-c
    label: row-c
    variant: container
    position: {x: 0, y: 400}
    layout: {mode: row, gap: 10}
    children:
      - {id: r1, label: r1}
      - {id: r2, label: r2}
`;

  it("free → free: move + 좌표 변환이 한 번에, 놓은 자리에 정확히 놓인다", async () => {
    const { store, scene } = await storeOf(DOC);
    const b = rectOf(scene, "free-b");
    const at = { x: b.x + 120, y: b.y + 140 }; // free-b 안의 목표 절대좌표
    const before = store.getState().source;

    await store.dispatch([
      { op: "node.move", id: "kid", parentId: "free-b" },
      { op: "node.set", id: "kid", field: "position", value: store.toRelativePositionIn("free-b", at) },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("kid")!.parentId).toBe("free-b");
    // §40 의 왕복 — 재컴파일된 절대좌표가 놓은 자리와 같다
    const made = s.scene!.nodes.find((n) => n.id === "kid")!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at);

    // 원자성 — undo 1회로 부모와 좌표가 함께 돌아온다
    await store.undo();
    expect(store.getState().model!.nodes.get("kid")!.parentId).toBe("free-a");
    expect(store.getState().source).toBe(before);
  });

  it("free → auto: 인덱스로 들어가고 **좌표가 삭제된다**", async () => {
    const { store, model, scene } = await storeOf(DOC);
    const r1 = rectOf(scene, "r1");
    const center = { x: midX(r1) + 1, y: midY(r1) }; // r1 뒤 → index 1
    const r = insertionAt({ model, scene, parentId: "row-c", point: center })!;
    expect(r.index).toBe(1);

    await store.dispatch([
      { op: "node.move", id: "kid", parentId: "row-c", index: r.index },
      { op: "node.set", id: "kid", field: "position", value: undefined },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("row-c")!.childIds).toEqual(["r1", "kid", "r2"]);
    // 죽은 좌표가 남지 않았다 — 남기면 W303 이고 다음 컴파일에 튕긴다
    expect(s.model!.nodes.get("kid")!.def.position).toBeUndefined();
    // `other` 도 같은 좌표 텍스트를 갖고 있으므로 **그 노드의 줄**을 봐야 한다
    expect(s.source.split("\n").find((l) => l.includes("id: kid"))).not.toContain("position");
  });

  it("→ 최상위: parentId null + 절대좌표", async () => {
    const { store, scene } = await storeOf(DOC);
    const at = { x: 1200, y: 900 };
    await store.dispatch([
      { op: "node.move", id: "kid", parentId: null },
      { op: "node.set", id: "kid", field: "position", value: store.toRelativePositionIn(null, at) },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("kid")!.parentId).toBeNull();
    const made = s.scene!.nodes.find((n) => n.id === "kid")!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at); // 최상위는 절대좌표 그대로
  });

  // 정직한 한계 — 내가 만든 결함이 아니라 기존 규칙 둘의 상호작용이다.
  it("유일 자식을 빼내고 되돌리면 **바이트까지 동일하다** (#74)", async () => {
    const doc = `version: 1
meta: {title: solo}
nodes:
  - id: a
    label: a
    variant: container
    position: {x: 0, y: 0}
    size: {w: 300, h: 200}
    children:
      - {id: only, label: only, position: {x: 10, y: 20}}
  - id: b
    label: b
    variant: container
    position: {x: 400, y: 0}
    size: {w: 300, h: 200}
    children:
      - {id: keep, label: keep, position: {x: 10, y: 20}}
`;
    const { store } = await storeOf(doc);
    await store.dispatch([{ op: "node.move", id: "only", parentId: "b" }]);
    await store.undo();
    const s = store.getState();
    // 의미는 복원된다
    expect(s.model!.nodes.get("only")!.parentId).toBe("a");
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    /**
     * **바이트도 복원된다**(#74). 예전에는 유일 항목 제거가 `children: []` 를 만들고(단일 항목 규칙)
     * 되돌릴 때 빈 시퀀스 채우기가 flow 로 써서(ADR 0003) `children: [{id: only …}]` 가 됐다 — 이
     * 테스트가 그 손실을 고정하고 있었다. patch undo 가 편집 직전 텍스트를 되돌리므로 블록 표기가
     * 그대로다. io 의 그 경로(빈 시퀀스 채우기)는 **앞으로 진행하는 편집**에서 여전히 쓰인다.
     */
    expect(s.source).toBe(doc);
    expect(s.source).toContain("      - {id: only");
  });

  it("auto → free: 순서에서 빠져나오고 좌표를 얻는다", async () => {
    const { store, scene } = await storeOf(DOC);
    const a = rectOf(scene, "free-a");
    const at = { x: a.x + 200, y: a.y + 200 };
    await store.dispatch([
      { op: "node.move", id: "r1", parentId: "free-a" },
      { op: "node.set", id: "r1", field: "position", value: store.toRelativePositionIn("free-a", at) },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("row-c")!.childIds).toEqual(["r2"]);
    const made = s.scene!.nodes.find((n) => n.id === "r1")!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at);
  });
});

describe("autoInsertionIndex — 계약", () => {
  it("최상위·free·mode 미지정은 null (= 좌표 드롭)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const point = { x: 0, y: 0 };
    expect(autoInsertionIndex({ model, scene, parentId: null, point })).toBeNull();
    // app-server 은 layout.mode 가 없다 → free 취급
    expect(model!.nodes.get("app-server")!.def.layout?.mode).toBeUndefined();
    expect(autoInsertionIndex({ model, scene, parentId: "app-server", point })).toBeNull();
    // 모델에 없는 부모
    expect(autoInsertionIndex({ model, scene, parentId: "nope", point })).toBeNull();
    // 모델 자체가 없으면 좌표 경로
    expect(autoInsertionIndex({ model: null, scene, parentId: "svcs", point })).toBeNull();
  });

  it("빈 auto 컨테이너는 0", async () => {
    const { store } = await storeOf(fixtureSource);
    await store.dispatch({
      op: "node.add",
      parentId: null,
      node: { id: "empty-row", label: "empty-row", variant: "container", layout: { mode: "row" }, children: [] },
    });
    const { model, scene } = store.getState();
    const r = rectOf(scene, "empty-row");
    expect(autoInsertionIndex({ model, scene, parentId: "empty-row", point: { x: midX(r), y: midY(r) } })).toBe(0);
  });

  it("좌표가 없거나 유한하지 않으면 끝에 붙인다", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const n = model!.nodes.get("svcs")!.childIds.length;
    expect(autoInsertionIndex({ model, scene, parentId: "svcs", point: null })).toBe(n);
    expect(idxAt(model, scene, "svcs", Number.NaN, 0)).toBe(n);
    expect(idxAt(model, scene, "svcs", 0, Number.POSITIVE_INFINITY)).toBe(n);
  });

  it("scene 이 없으면 끝에 붙인다 — 비교할 기하가 없다", async () => {
    const { model } = await storeOf(fixtureSource);
    const n = model!.nodes.get("svcs")!.childIds.length;
    expect(autoInsertionIndex({ model, scene: null, parentId: "svcs", point: { x: 0, y: 0 } })).toBe(n);
  });

  it("반환값은 언제나 0…자식수 범위의 정수다 — core↔io 가 일치하는 정의역", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const n = model!.nodes.get("svcs")!.childIds.length;
    const svcs = rectOf(scene, "svcs");
    // 부모 주변을 촘촘히 훑는다(부모 밖까지 포함)
    for (let x = svcs.x - 200; x <= svcs.x + svcs.w + 200; x += 7) {
      for (const y of [svcs.y - 50, svcs.y + 2, midY(svcs), svcs.y + svcs.h + 50]) {
        const i = idxAt(model, scene, "svcs", x, y)!;
        expect(Number.isInteger(i)).toBe(true);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThanOrEqual(n);
      }
    }
  });

  it("뷰로 숨은 형제도 센다 — layout 은 뷰를 모르므로 슬롯을 그대로 점유한다", async () => {
    const { store, model, scene } = await storeOf(fixtureSource);
    const before = ["shop", "blog", "wiki", "chat"].map((id) => midX(rectOf(scene, id)));
    const y = midY(rectOf(scene, "shop"));
    const baseline = before.map((m) => idxAt(model, scene, "svcs", m + 1, y));
    expect(baseline).toEqual([1, 2, 3, 4]);

    // auth 뷰 + others=hide → svcs 자식들이 뷰에서 빠진다
    await store.setActiveView("auth-view");
    await store.setOthersOverride("hide");
    const s = store.getState();
    const hidden = s.scene!.nodes.filter((n) => n.parentId === "svcs" && n.hidden);
    expect(hidden.length).toBeGreaterThan(0); // 전제: 실제로 숨었다

    // 숨었어도 문서 인덱스는 그대로여야 한다
    const after = ["shop", "blog", "wiki", "chat"].map((id) => midX(rectOf(s.scene, id)));
    expect(after).toEqual(before);
    expect(after.map((m) => idxAt(s.model, s.scene, "svcs", m + 1, y))).toEqual(baseline);
  });
});
