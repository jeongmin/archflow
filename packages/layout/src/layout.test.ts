import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { validate, resolve, hashValue } from "@archflow/core";
import type { ArchDoc, LayoutResult, NodeDef, NodeId, Padding, Rect, ResolvedModel } from "@archflow/core";
import { layout } from "./layout.js";
import { contentOffset, toParentRelative } from "./boxmodel.js";
import { resolveOptions, layoutFingerprint } from "./options.js";

// validate → resolve 파이프라인 (EdgeString DSL 포함 정규화)
function build(input: unknown): ResolvedModel {
  const { doc, diagnostics } = validate(input);
  const errs = diagnostics.filter((d) => d.severity === "error");
  if (errs.length) throw new Error("validate errors: " + JSON.stringify(errs));
  return resolve(doc as ArchDoc);
}

function sortedRects(res: LayoutResult): [NodeId, Rect][] {
  return [...res.rects.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );
}

describe("layout — 결정성", () => {
  it("동일 model 100회 → 동일 rects 해시", async () => {
    const model = build({
      version: 1,
      nodes: [
        { id: "user" },
        { id: "cdn" },
        { id: "lb" },
        { id: "web" },
        { id: "api" },
        { id: "db" },
      ],
      edges: ["user -> cdn", "cdn -> lb", "lb -> web", "web -> api", "api -> db"],
    });

    const first = hashValue(sortedRects(await layout(model)));
    for (let i = 0; i < 99; i++) {
      const h = hashValue(sortedRects(await layout(model)));
      expect(h).toBe(first);
    }
  }, 60_000);

  it("autoPositioned 순서도 안정적", async () => {
    const model = build({
      version: 1,
      nodes: [{ id: "a" }, { id: "b" }, { id: "c" }],
      edges: ["a -> b", "b -> c"],
    });
    const r1 = await layout(model);
    const r2 = await layout(model);
    expect(r2.autoPositioned).toEqual(r1.autoPositioned);
    expect([...r1.autoPositioned].sort()).toEqual(["a", "b", "c"]);
  });
});

describe("layout — 부분 핀 (R36)", () => {
  it("루트 레벨: position 지정 노드의 최종 rect.x/y == 입력 좌표(정확히)", async () => {
    const model = build({
      version: 1,
      nodes: [{ id: "pinned", position: { x: 500, y: 300 } }, { id: "a" }, { id: "b" }],
      edges: ["a -> b"],
    });
    const res = await layout(model);
    const pinned = res.rects.get("pinned")!;
    expect(pinned.x).toBe(500);
    expect(pinned.y).toBe(300);
    // 리프 auto 크기 = defaultSize 160×84
    expect(pinned).toEqual({ x: 500, y: 300, w: 160, h: 84 });
    // ELK 배치분만 autoPositioned — 핀 노드는 제외
    expect(res.autoPositioned).not.toContain("pinned");
    expect([...res.autoPositioned].sort()).toEqual(["a", "b"]);
  });

  it("중첩: 자식 핀 좌표는 부모 content-box(헤더+패딩 제외) 기준 → 절대좌표 누적 (R10)", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "box",
          position: { x: 100, y: 100 },
          children: [{ id: "child", position: { x: 10, y: 20 } }, { id: "auto1" }],
        },
      ],
    });
    const res = await layout(model, { padding: 16 });
    // box 절대 = 핀 (100,100)
    expect(res.rects.get("box")!.x).toBe(100);
    expect(res.rects.get("box")!.y).toBe(100);
    // contentOffset(box) = { x: padding.l(16), y: header(28)+padding.t(16)=44 }
    // child 절대 = 100 + 16 + 10 = 126,  100 + 44 + 20 = 164
    const child = res.rects.get("child")!;
    expect(child.x).toBe(126);
    expect(child.y).toBe(164);
    expect(res.autoPositioned).toContain("auto1");
    expect(res.autoPositioned).not.toContain("child");
  });

  it("핀 형제만 있는 컨테이너는 ELK 미실행 (autoPositioned 비움)", async () => {
    const model = build({
      version: 1,
      nodes: [
        { id: "p", position: { x: 0, y: 0 } },
        { id: "q", position: { x: 300, y: 0 } },
      ],
    });
    const res = await layout(model);
    expect(res.autoPositioned).toEqual([]);
    expect(res.rects.get("p")).toEqual({ x: 0, y: 0, w: 160, h: 84 });
    expect(res.rects.get("q")).toEqual({ x: 300, y: 0, w: 160, h: 84 });
  });
});

describe("layout — 수동 배치 (row/column, 배열 순서)", () => {
  it("row: 배치 순서 = 배열 순서, x 누적 (gap 반영)", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "bar",
          layout: { mode: "row", gap: 10 },
          children: [{ id: "r1" }, { id: "r2" }, { id: "r3" }],
        },
      ],
    });
    const res = await layout(model);
    const r1 = res.rects.get("r1")!;
    const r2 = res.rects.get("r2")!;
    const r3 = res.rects.get("r3")!;
    // 같은 행 — y 동일
    expect(r1.y).toBe(r2.y);
    expect(r2.y).toBe(r3.y);
    // 배열 순서대로 x 증가
    expect(r1.x).toBeLessThan(r2.x);
    expect(r2.x).toBeLessThan(r3.x);
    // 간격 = childW(160) + gap(10) = 170
    expect(r2.x - r1.x).toBe(170);
    expect(r3.x - r2.x).toBe(170);
    // 수동 배치 자식은 ELK autoPositioned 아님
    expect(res.autoPositioned).not.toContain("r1");
    expect(res.autoPositioned).not.toContain("r2");
    expect(res.autoPositioned).not.toContain("r3");
  });

  it("column: 배치 순서 = 배열 순서, y 누적", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "col",
          layout: { mode: "column", gap: 12 },
          children: [{ id: "c1" }, { id: "c2" }, { id: "c3" }],
        },
      ],
    });
    const res = await layout(model);
    const c1 = res.rects.get("c1")!;
    const c2 = res.rects.get("c2")!;
    const c3 = res.rects.get("c3")!;
    expect(c1.x).toBe(c2.x);
    expect(c2.x).toBe(c3.x);
    expect(c1.y).toBeLessThan(c2.y);
    expect(c2.y).toBeLessThan(c3.y);
    // 간격 = childH(84) + gap(12) = 96
    expect(c2.y - c1.y).toBe(96);
    expect(c3.y - c2.y).toBe(96);
  });

  /**
   * 공개 `contentOffset` 이 layout 내부 배치의 **정확한 역함수**인지 행렬로 고정한다(#35).
   *
   * 두 가지를 처음 덮는다:
   * - 이 파일의 `layout(` 호출은 전부 **무인자**였다 → `opts.padding ≠ 16` 경로가 어느 패키지에도
   *   커버가 없었고, 그 공백이 studio 미러의 하드코딩 16을 초록불로 덮었다.
   * - 좌표 정확성이 `:92-96`(padding 16 한 점)과 auto 크기 골든에만 얹혀 있었다. row/column/grid
   *   골든은 형제 **차이값**만 단정해서 offset 이 통째로 밀려도 통과한다.
   *
   * 수치 단위 검증은 `boxmodel.test.ts` 에 있다 — 여기서는 그 함수와 **엔진이 일치하는지**만 본다.
   */
  it("contentOffset 은 배치의 역함수다 — padding × 헤더 행렬 (#35)", async () => {
    const CASES: { label: string; padding: Padding; extra: Partial<NodeDef> }[] = [
      { label: "기본", padding: 16, extra: {} },
      { label: "padding 40", padding: 40, extra: {} },
      { label: "padding 0", padding: 0, extra: {} },
      { label: "방향별 opts", padding: { top: 40, left: 8 }, extra: {} },
      { label: "sublabel", padding: 40, extra: { sublabel: "보조" } },
      { label: "header.show false", padding: 40, extra: { header: { show: false } } },
      { label: "header.place outside", padding: 40, extra: { sublabel: "보조", header: { place: "outside" } } },
      { label: "노드 padding 이 opts 를 덮는다", padding: 40, extra: { layout: { padding: 8 } } },
    ];

    for (const c of CASES) {
      const def: NodeDef = {
        id: "box",
        position: { x: 100, y: 100 }, // 핀 — 핀하지 않으면 루트가 ELK 를 타서 원점이 흔들린다
        children: [{ id: "child", position: { x: 10, y: 20 } }],
        ...c.extra,
      };
      const model = build({ version: 1, nodes: [def] });
      const opts = resolveOptions({ padding: c.padding });
      const res = await layout(model, opts);

      const boxRect = res.rects.get("box")!;
      const childRect = res.rects.get("child")!;
      const off = contentOffset(def, opts);

      // 순방향: 엔진이 놓은 자리 = 부모 원점 + contentOffset + 자식 상대좌표
      expect({ x: childRect.x, y: childRect.y }, `${c.label} 순방향`).toEqual({
        x: boxRect.x + off.x + 10,
        y: boxRect.y + off.y + 20,
      });
      // 역방향: toParentRelative 가 원래 상대좌표를 되돌린다
      expect(
        toParentRelative({ def, origin: boxRect }, { x: childRect.x, y: childRect.y }, opts),
        `${c.label} 역방향`,
      ).toEqual({ x: 10, y: 20 });
    }
  });

  /**
   * `justify` — 주축 분배(01-schema §3.3, 백로그 #22). **`size` 가 고정일 때만 의미**가 있다:
   * auto 크기는 자식을 딱 감싸므로 남는 공간이 정의상 0이고, 게다가 크기가 배치 결과에서 파생되어
   * 순환이다. 그래서 auto 에서는 값이 있어도 **구조적으로** 무시된다.
   *
   * 수치는 전부 계산 가능하다: content 주축 = `size − padding×2`, 사용분 = `자식 합 + gap×(n−1)`.
   */
  describe("justify — 주축 분배 (#22)", () => {
    // 자식 3개 × 기본 폭 160, gap 10 → 사용분 500. content 폭 = 800 − 16×2 = 768 → 남는 공간 268.
    //
    // **padding 을 opts 로 못 박는다.** 이 절이 보는 것은 `justify` 의 분배 규칙이지 padding
    // 기본값이 아니다. 기본값을 쓰면 그 값이 바뀔 때마다(2026-09-17 에 16 → 24) 무관한 기대값이
    // 전부 흔들린다 — 기본값 자체는 `defaults.test.ts` 한 곳이 고정한다.
    // (`layout()` 은 문서의 `defaults.layout` 을 보지 않는다 — 두 번째 인자로만 받는다.)
    const rowDoc = (justify?: string): unknown => ({
      version: 1,
      nodes: [
        {
          id: "bar",
          size: { w: 800, h: 200 },
          layout: { mode: "row", gap: 10, ...(justify === undefined ? {} : { justify }) },
          children: [{ id: "a" }, { id: "b" }, { id: "c" }],
        },
      ],
    });
    const xs = async (justify?: string): Promise<number[]> => {
      const res = await layout(build(rowDoc(justify)), { padding: 16 });
      return ["a", "b", "c"].map((id) => res.rects.get(id)!.x);
    };
    const FREE = 768 - (160 * 3 + 10 * 2); // 268

    it("기본(start)은 content 원점부터 — 오늘 동작 그대로", async () => {
      expect(await xs()).toEqual([16, 186, 356]);
      expect(await xs("start")).toEqual([16, 186, 356]);
    });

    it("center 는 남는 공간의 절반만큼 밀어 준다", async () => {
      expect(await xs("center")).toEqual([16 + FREE / 2, 186 + FREE / 2, 356 + FREE / 2]);
    });

    it("end 는 남는 공간 전부만큼 — 마지막 자식 오른쪽 변이 content 끝에 붙는다", async () => {
      const got = await xs("end");
      expect(got).toEqual([16 + FREE, 186 + FREE, 356 + FREE]);
      expect(got[2]! + 160).toBe(800 - 16); // content 오른쪽 끝
    });

    it("space-between 은 **자식 사이**에만 나눈다 — 양 끝은 content 변에 붙는다", async () => {
      const got = await xs("space-between");
      expect(got[0]).toBe(16); // 첫 자식은 그대로
      expect(got[2]! + 160).toBe(800 - 16); // 마지막 자식은 끝에
      expect(got[1]! - got[0]!).toBe(got[2]! - got[1]!); // 간격이 같다
    });

    it("column 은 같은 규칙을 y 축에", async () => {
      const res = await layout(
        build({
          version: 1,
          nodes: [
            {
              id: "col",
              size: { w: 300, h: 600 },
              layout: { mode: "column", gap: 10, justify: "end" },
              children: [{ id: "a" }, { id: "b" }],
            },
          ],
        }),
        { padding: 16 },
      );
      const b = res.rects.get("b")!;
      expect(b.y + b.h).toBe(600 - 16); // content 아래 끝에 붙는다
    });

    it("**auto 크기 컨테이너에서는 무시된다** — 남는 공간이 정의상 0이다", async () => {
      const autoDoc = (justify: string): unknown => ({
        version: 1,
        nodes: [
          {
            id: "bar",
            layout: { mode: "row", gap: 10, justify },
            children: [{ id: "a" }, { id: "b" }],
          },
        ],
      });
      const base = await layout(build(autoDoc("start")));
      for (const j of ["center", "end", "space-between"]) {
        const got = await layout(build(autoDoc(j)));
        expect(["a", "b"].map((id) => got.rects.get(id)!.x), j).toEqual(
          ["a", "b"].map((id) => base.rects.get(id)!.x),
        );
      }
    });

    it("자식이 넘치면 분배하지 않는다 — 클램프하면 넘친 자식이 조용히 겹친다", async () => {
      const res = await layout(
        build({
          version: 1,
          nodes: [
            {
              id: "bar",
              size: { w: 200, h: 200 }, // content 168 < 사용분 330
              layout: { mode: "row", gap: 10, justify: "center" },
              children: [{ id: "a" }, { id: "b" }],
            },
          ],
        }),
        { padding: 16 },
      );
      expect(res.rects.get("a")!.x).toBe(16); // start 와 같다
    });

    it("자식 1개면 space-between 은 start 와 같다 — 나눌 사이가 없다", async () => {
      const one = (justify: string): unknown => ({
        version: 1,
        nodes: [{ id: "bar", size: { w: 800, h: 200 }, layout: { mode: "row", justify }, children: [{ id: "a" }] }],
      });
      const res = await layout(build(one("space-between")), { padding: 16 });
      expect(res.rects.get("a")!.x).toBe(16);
    });

    it("grid 는 대상이 아니다 — `align` 과 같은 경계다", async () => {
      const g = (justify: string): unknown => ({
        version: 1,
        nodes: [
          {
            id: "g",
            size: { w: 800, h: 600 },
            layout: { mode: "grid", cols: 2, gap: 10, justify },
            children: [{ id: "a" }, { id: "b" }, { id: "c" }],
          },
        ],
      });
      const base = await layout(build(g("start")));
      const end = await layout(build(g("end")));
      expect(["a", "b", "c"].map((id) => end.rects.get(id)!.x)).toEqual(
        ["a", "b", "c"].map((id) => base.rects.get(id)!.x),
      );
    });
  });

  // grid 골든이 하나도 없었다. studio 의 삽입 인덱스 역산(02-boxmodel §39·§132)이 여기의 두
  // 불변식에 얹혀 있어서 추가한다 — 그쪽은 관측 rect 로 행을 복원하므로 이게 깨지면 **studio 의
  // 인덱스만 조용히 틀어지고** 이 패키지 테스트는 아무것도 울리지 않는다.
  //   (1) 배열 순서 = 행우선(row-major) 셀 순서
  //   (2) 같은 행의 셀은 y 가 **완전히 같다**(셀 상단 정렬) — 키가 다른 셀이 섞여도
  it("grid: 행우선 배치 + 같은 행의 y 동일 (열별 최대 w × 행별 최대 h)", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "g",
          layout: { mode: "grid", cols: 2, gap: 10 },
          // 2번째 셀만 키가 크다 — 행 높이는 그 행의 최대값이어야 하고, 짧은 셀은 상단 정렬이다
          children: [{ id: "a" }, { id: "b", size: { w: 300, h: 200 } }, { id: "c" }, { id: "d" }, { id: "e" }],
        },
      ],
    });
    const res = await layout(model);
    const r = (id: string) => res.rects.get(id)!;

    // 행우선: a·b 는 0행, c·d 는 1행, e 는 2행(덜 찬 행)
    expect(r("a").y).toBe(r("b").y);
    expect(r("c").y).toBe(r("d").y);
    expect(r("a").y).toBeLessThan(r("c").y);
    expect(r("c").y).toBeLessThan(r("e").y);
    expect(new Set([r("a").y, r("b").y, r("c").y, r("d").y, r("e").y]).size).toBe(3);

    // 열: a·c·e 가 0열, b·d 가 1열. a→b 간격은 **0열** 폭(기본 160) + gap 10 이다
    // (b 의 300 은 1열 폭이라 여기 나타나지 않는다 — 컨테이너 auto 폭에만 반영된다)
    expect(r("a").x).toBe(r("c").x);
    expect(r("c").x).toBe(r("e").x);
    expect(r("b").x).toBe(r("d").x);
    expect(r("b").x - r("a").x).toBe(170);
    // 명시 size 가 실제로 먹었다는 전제 확인 — 이게 없으면 아래 행 높이 단정이 무의미해진다
    expect({ w: r("b").w, h: r("b").h }).toEqual({ w: 300, h: 200 });

    // 행 높이 = 행별 최대(0행은 b=200) + gap 10
    expect(r("c").y - r("a").y).toBe(210);
    expect(r("e").y - r("c").y).toBe(94); // 1행은 기본 높이 84 + gap 10

    // 상단 정렬 — 키 작은 a 의 밑변이 행 밴드 밑변보다 위다(그래서 행 밴드 밑변은 최대값이다)
    expect(r("a").h).toBeLessThan(r("b").h);
    expect(r("a").y + r("a").h).toBeLessThan(r("b").y + r("b").h);
  });

  it("row position 무시 (R11) — 배열 순서만 반영", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "bar",
          layout: { mode: "row" },
          children: [
            { id: "a", position: { x: 999, y: 999 } },
            { id: "b" },
          ],
        },
      ],
    });
    const res = await layout(model);
    const a = res.rects.get("a")!;
    const b = res.rects.get("b")!;
    // position 무시 → a 가 b 왼쪽 첫 칸
    expect(a.x).toBeLessThan(b.x);
    expect(a.y).toBe(b.y);
    expect(a.x).not.toBe(999);
  });
});

describe("layout — 컨테이너 auto 크기", () => {
  it("컨테이너 크기 = 자식 bbox + padding + 헤더", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "box",
          position: { x: 0, y: 0 },
          layout: { mode: "row", gap: 0 },
          children: [{ id: "x" }, { id: "y" }],
        },
      ],
    });
    const res = await layout(model, { padding: 16 });
    const box = res.rects.get("box")!;
    // 자식 폭 = 160*2, padding l+r = 32 → w = 352
    expect(box.w).toBe(160 * 2 + 32);
    // 헤더 28 + padding t+b 32 + 자식 높이 84 → h = 144
    expect(box.h).toBe(28 + 84 + 32);
  });

  it("리프 명시 size 는 그대로, auto 는 defaultSize", async () => {
    const model = build({
      version: 1,
      nodes: [
        { id: "sized", position: { x: 0, y: 0 }, size: { w: 200, h: 120 } },
        { id: "auto", position: { x: 400, y: 0 } },
      ],
    });
    const res = await layout(model);
    expect(res.rects.get("sized")).toEqual({ x: 0, y: 0, w: 200, h: 120 });
    expect(res.rects.get("auto")).toEqual({ x: 400, y: 0, w: 160, h: 84 });
  });
});

describe("layout — 골든 (fixtures/minimal)", () => {
  it("validate→resolve→layout rects 스냅샷 + 불변식", async () => {
    const path = fileURLToPath(new URL("../../../fixtures/minimal.arch.yaml", import.meta.url));
    const model = build(parseYaml(readFileSync(path, "utf8")));
    const res = await layout(model);

    const ids = [...model.nodes.keys()];
    // 모든 노드가 rects 에 존재, 정수 좌표, NaN 없음
    for (const id of ids) {
      const r = res.rects.get(id);
      expect(r, `rect for ${id}`).toBeTruthy();
      expect(Number.isInteger(r!.x)).toBe(true);
      expect(Number.isInteger(r!.y)).toBe(true);
      expect(Number.isInteger(r!.w)).toBe(true);
      expect(Number.isInteger(r!.h)).toBe(true);
    }
    // 좌표 없는 노드 8개 전부 ELK 배치
    expect([...res.autoPositioned].sort()).toEqual([...ids].sort());
    // contentBounds 는 전체 rects 를 감쌈
    expect(res.contentBounds.w).toBeGreaterThan(0);
    expect(res.contentBounds.h).toBeGreaterThan(0);

    expect(sortedRects(res)).toMatchSnapshot();
  });
});

describe("layoutFingerprint", () => {
  it("동일 옵션 → 동일 지문, 옵션 변경 → 지문 변경", () => {
    const a = layoutFingerprint(resolveOptions());
    const b = layoutFingerprint(resolveOptions());
    expect(a).toBe(b);
    const c = layoutFingerprint(resolveOptions({ nodeSpacing: 999 }));
    expect(c).not.toBe(a);
    const d = layoutFingerprint(resolveOptions({ direction: "DOWN" }));
    expect(d).not.toBe(a);
  });
});
