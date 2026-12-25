/**
 * 스마트 가이드(§4.1) — 정렬선·스냅·등간격.
 *
 * 이 파일이 잠그는 계약은 넷이다:
 * 1. **스냅한다** — 선만 그리는 것이 아니다(그러면 사용자가 여전히 손으로 픽셀을 맞춘다).
 * 2. **그리는 선은 스냅 결과다** — 후보가 아니다. 그린 선과 놓인 자리가 어긋나면 거짓말이다.
 * 3. **결정론** — 같은 거리의 후보가 여럿일 때 프레임마다 답이 바뀌면 손떨림에 화면이 튄다.
 * 4. **정수 좌표** — 커밋 경로가 소수를 금지한다(§10.2).
 */
import { describe, expect, it } from "vitest";
import type { Rect } from "@archflow/core";
import { GUIDE_THRESHOLD, planResizeGuides, planSmartGuides, snapToGrid, type DragGrid } from "./smartGuides.js";

const r = (x: number, y: number, w = 100, h = 50): Rect => ({ x, y, w, h });
const plan = (moving: Rect, siblings: Rect[], opts: { threshold?: number; disabled?: boolean } = {}) =>
  planSmartGuides({ moving, siblings, ...opts });

describe("정렬 스냅", () => {
  it("왼쪽 변이 threshold 안이면 붙는다", () => {
    const p = plan(r(103, 300), [r(100, 100)]);
    expect(p.at).toEqual({ x: 100, y: 300 });
  });

  it("threshold 밖이면 안 붙는다 — 그리고 선도 없다", () => {
    const p = plan(r(120, 300), [r(100, 100)]);
    expect(p.at).toEqual({ x: 120, y: 300 });
    expect(p.guides).toEqual([]);
  });

  it("경계값: 정확히 threshold 면 붙고, 1 넘으면 안 붙는다", () => {
    expect(plan(r(100 + GUIDE_THRESHOLD, 300), [r(100, 100)]).at.x).toBe(100);
    expect(plan(r(100 + GUIDE_THRESHOLD + 1, 300), [r(100, 100)]).at.x).toBe(100 + GUIDE_THRESHOLD + 1);
  });

  it("중앙끼리도 맞춘다 — 좌/중/우 세 후보를 다 본다", () => {
    // 형제 center = 200(x 100..300), 내 center = 198 → +2 로 center 스냅.
    const p = plan(r(148, 300), [r(100, 100, 200, 50)]);
    expect(p.at.x).toBe(150);
  });

  /**
   * **변과 중앙이 서로 맞는 것도 가이드다** — Figma·draw.io 가 그렇게 한다. 아래는 내 왼쪽 변이
   * 형제의 중앙선에 붙는 경우다(델타 +1). 처음에 "아무것도 안 걸린다" 로 적었다가 반박당했다.
   */
  it("내 변이 형제 중앙에 붙는 조합도 잡는다", () => {
    const p = plan(r(200, 300), [r(151, 100)]); // 형제 center=201, 내 start=200
    expect(p.at.x).toBe(201);
    expect(p.guides.find((g) => g.axis === "x")!.kind).toBe("start");
  });

  it("오른쪽 변끼리(end)도 맞춘다", () => {
    // 형제 end = 200. 내 end 를 거기 맞추면 x = 100.
    const p = plan(r(103, 300), [r(150, 100, 50, 50)]); // 형제 x=150..200
    // start(150) 와는 47 차이, end(200) 와 내 end(203) 는 3 차이 → end 가 이긴다
    expect(p.at.x).toBe(100);
  });

  it("두 축이 독립으로 걸린다", () => {
    const p = plan(r(103, 204), [r(100, 200)]);
    expect(p.at).toEqual({ x: 100, y: 200 });
  });

  it("형제가 없으면 아무 일도 없다", () => {
    const p = plan(r(103, 300), []);
    expect(p).toEqual({ at: { x: 103, y: 300 }, guides: [], spacings: [] });
  });

  it("**`Mod` 홀드(disabled)는 계산 자체를 건너뛴다** — R25 재배정", () => {
    const p = plan(r(101, 101), [r(100, 100)], { disabled: true });
    expect(p).toEqual({ at: { x: 101, y: 101 }, guides: [], spacings: [] });
  });

  it("threshold 는 주입된다 — 호출자가 줌으로 나눈 값을 넘긴다", () => {
    expect(plan(r(115, 300), [r(100, 100)], { threshold: 20 }).at.x).toBe(100);
    expect(plan(r(115, 300), [r(100, 100)], { threshold: 2 }).at.x).toBe(115);
  });
});

describe("그리는 선은 스냅 결과다", () => {
  it("붙은 뒤 그 선을 낸다 — 좌표가 스냅된 자리와 같다", () => {
    // 형제 x 150..190. 내 center(153)가 형제 start(150)에 -3 로 가장 가깝다 → x = 100.
    const p = plan(r(103, 300), [r(150, 100, 40, 50)]);
    expect(p.at.x).toBe(100);
    const xs = p.guides.filter((g) => g.axis === "x");
    expect(xs).toHaveLength(1);
    expect(xs[0]!.at).toBe(150);
    expect(xs[0]!.kind).toBe("center"); // 그린 선이 스냅에 쓴 그 선이다
  });

  /**
   * **폭이 같으면 세 선이 동시에 맞는다** — 왼쪽을 맞추면 중앙과 오른쪽도 맞기 때문이다. 선 3개는
   * 노이즈가 아니라 사실이고, Figma 도 그 경우 여러 줄을 보여 준다. 처음에 1개로 적었다가 반박당했다.
   */
  it("폭이 같은 형제에 왼쪽을 맞추면 세 선이 다 나온다", () => {
    const p = plan(r(103, 300), [r(100, 100)]);
    const xs = p.guides.filter((g) => g.axis === "x");
    expect(xs.map((g) => [g.kind, g.at]).sort()).toEqual([
      ["center", 150],
      ["end", 200],
      ["start", 100],
    ]);
  });

  it("선 구간이 맞물린 사각형 **둘 다**를 덮는다", () => {
    const p = plan(r(103, 300), [r(100, 100)]); // 형제 y 100..150, 나 y 300..350
    const g = p.guides.find((x) => x.axis === "x" && x.kind === "start")!;
    expect(g.from).toBe(100);
    expect(g.to).toBe(350);
  });

  it("형제 여럿이 같은 선을 공유하면 **선 하나**로 합친다", () => {
    const p = plan(r(103, 500), [r(100, 100), r(100, 200), r(100, 300)]);
    const xs = p.guides.filter((g) => g.axis === "x" && g.kind === "start");
    expect(xs).toHaveLength(1);
    expect(xs[0]!.from).toBe(100); // 가장 위 형제
    expect(xs[0]!.to).toBe(550); // 나의 아래끝
  });

  it("안 걸린 축에는 선이 없다", () => {
    const p = plan(r(103, 999), [r(100, 100)]);
    expect(p.guides.filter((g) => g.axis === "y")).toEqual([]);
  });
});

describe("등간격", () => {
  it("양옆에 이웃이 있으면 두 간격을 같게 만든다", () => {
    // A: 0..100, B: 300..400. 가운데 자리는 150..250 (간격 50/50).
    const p = plan(r(146, 0), [r(0, 0), r(300, 0)]);
    expect(p.at.x).toBe(150);
    expect(p.spacings.map((s) => s.gap)).toEqual([50, 50]);
  });

  it("간격 라벨 값이 실제 간격이다", () => {
    const p = plan(r(146, 0), [r(0, 0), r(300, 0)]);
    for (const s of p.spacings) expect(s.to - s.from).toBe(s.gap);
  });

  it("threshold 밖이면 등간격도 안 건다", () => {
    const p = plan(r(120, 0), [r(0, 0), r(300, 0)]);
    expect(p.at.x).toBe(120);
    expect(p.spacings).toEqual([]);
  });

  it("**교차축이 안 겹치는 형제는 이웃이 아니다** — 사람이 간격으로 안 읽는다", () => {
    const p = plan(r(146, 0), [r(0, 900), r(300, 900)]);
    expect(p.at.x).toBe(146);
    expect(p.spacings).toEqual([]);
  });

  it("한쪽만 이웃이면 등간격이 아니다", () => {
    const p = plan(r(146, 0), [r(0, 0)]);
    expect(p.spacings).toEqual([]);
  });

  it("겹쳐 있으면(간격 ≤ 0) 내지 않는다", () => {
    const p = plan(r(50, 0), [r(0, 0), r(60, 0)]);
    expect(p.spacings).toEqual([]);
  });

  /**
   * **정렬이 등간격을 이긴다.** 둘이 다른 델타를 요구하면 합칠 수 없다 — 합치면 어느 쪽도 안 맞는
   * 자리에 놓인다. 정렬선이 눈에 더 잘 보이므로 그쪽을 우선한다.
   */
  it("같은 축에서 정렬이 걸리면 등간격은 양보한다", () => {
    // A: 0..100(y 0..50), B: 300..400. 가운데는 150. 그런데 A 의 end(100) 가 내 start 에 가깝다.
    const p = plan(r(103, 0), [r(0, 0), r(300, 0)]);
    expect(p.at.x).toBe(100); // 정렬 스냅
    expect(p.spacings).toEqual([]); // 등간격은 안 냈다
  });
});

describe("mutant 스윕이 드러낸 구멍", () => {
  /**
   * **동거리 타이는 앞선 후보가 이긴다**(`linesOf` 순서 start → center → end). 비교를 `<=` 로
   * 바꾸면 뒤가 이기는데, 그러면 사용자가 손을 떨어 거리가 왕복할 때 스냅 대상이 프레임마다
   * 바뀐다 — 화면이 튄다.
   */
  it("start 와 center 가 같은 거리면 start 가 이긴다", () => {
    // 형제 end = 100. 움직이는 것(w=12) x=97 → start 97(+3) · center 103(-3) — 정확히 동거리.
    const p = plan(r(97, 300, 12, 50), [r(0, 300, 100, 50)]);
    expect(p.at.x).toBe(100); // start 가 이겼다(center 면 94)
    expect(p.guides.find((g) => g.axis === "x")!.kind).toBe("start");
  });

  /**
   * **정렬과 등간격이 둘 다 걸릴 때 합산하면 안 된다.** 델타를 더하면 어느 쪽도 안 맞는 자리에
   * 놓인다. 앞선 테스트는 등간격이 threshold 밖이라 이 경로를 못 짚었다.
   */
  it("둘 다 threshold 안이어도 정렬 델타만 쓴다", () => {
    const p = plan(r(148, 0), [
      r(0, 0), // 등간격 왼쪽 이웃 (0..100)
      r(300, 0), // 등간격 오른쪽 이웃 (300..400)
      r(145, 900), // 교차축이 안 겹쳐 **등간격 밴드에는 없지만** 정렬 상대는 된다
    ]);
    expect(p.at.x).toBe(145); // 정렬(-3)만
    expect(p.spacings).toEqual([]); // 등간격(+2)은 안 얹었다
  });

  /**
   * 등간격 델타는 `(gapAfter - gapBefore) / 2` 라 **홀수 차이면 반쪽 픽셀**이 나온다. 반올림이
   * 없으면 소수 좌표가 커밋 경로로 흘러간다(§10.2 금지).
   */
  it("등간격이 반쪽 픽셀을 낼 때도 정수로 접는다", () => {
    // A 0..100, moving 120..220, B 247..347 → gapBefore 20 · gapAfter 27 · 델타 3.5
    const p = plan(r(120, 0), [r(0, 0), r(247, 0)]);
    expect(p.at.x).toBe(124);
    expect(Number.isInteger(p.at.x)).toBe(true);
  });
});

describe("불변식", () => {
  it("좌표는 항상 정수다 — 커밋 경로가 소수를 금지한다(§10.2)", () => {
    const p = plan({ x: 146.4, y: 12.7, w: 100, h: 50 }, [r(0, 0), r(300, 0)]);
    expect(Number.isInteger(p.at.x)).toBe(true);
    expect(Number.isInteger(p.at.y)).toBe(true);
  });

  it("스냅은 threshold 를 넘겨 움직이지 않는다 — 노드가 순간이동하면 안 된다", () => {
    const moving = r(103, 304);
    const p = plan(moving, [r(100, 100), r(500, 300)]);
    expect(Math.abs(p.at.x - moving.x)).toBeLessThanOrEqual(GUIDE_THRESHOLD + 1);
    expect(Math.abs(p.at.y - moving.y)).toBeLessThanOrEqual(GUIDE_THRESHOLD + 1);
  });

  it("같은 입력은 같은 답 — 손떨림에 화면이 튀지 않는다", () => {
    const args = { moving: r(103, 204), siblings: [r(100, 200), r(100, 200)] };
    expect(planSmartGuides(args)).toEqual(planSmartGuides(args));
  });

  it("이미 맞은 자리를 다시 넣어도 그대로다(멱등)", () => {
    const once = plan(r(103, 300), [r(100, 100)]);
    const twice = plan({ ...once.at, w: 100, h: 50 }, [r(100, 100)]);
    expect(twice.at).toEqual(once.at);
  });
});

describe("리사이즈 같은 폭·높이 (§3.2, #86)", () => {
  const start = r(0, 0, 100, 50);
  const resize = (rect: Rect, siblings: Rect[], opts: { disabled?: boolean; min?: { w: number; h: number } } = {}) =>
    planResizeGuides({ rect, start, siblings, threshold: 6, ...opts });

  it("오른쪽 핸들 — 폭이 형제 폭에 붙고 왼쪽 변은 그대로다", () => {
    const p = resize(r(0, 0, 156, 50), [r(300, 0, 160, 80)]);
    expect(p.rect).toEqual(r(0, 0, 160, 50));
    expect(p.sizes).toEqual([{ dim: "w", value: 160, rects: [r(0, 0, 160, 50), r(300, 0, 160, 80)] }]);
  });

  it("왼쪽 핸들 — 오른쪽 변(100)을 고정한 채 x 를 옮긴다", () => {
    // 왼쪽 변을 -57 로 끌었다: x=-57, w=157. 160 에 붙으면 x=-60.
    const p = resize(r(-57, 0, 157, 50), [r(300, 0, 160, 80)]);
    expect(p.rect).toEqual(r(-60, 0, 160, 50));
    expect(p.rect.x + p.rect.w).toBe(100);
  });

  it("위 핸들 — 아래 변을 고정한 채 y 를 옮긴다", () => {
    const p = resize(r(0, -28, 100, 78), [r(300, 0, 40, 80)]);
    expect(p.rect).toEqual(r(0, -30, 100, 80));
    expect(p.sizes.map((s) => s.dim)).toEqual(["h"]);
  });

  it("건드리지 않은 축은 붙지 않는다 — 아래 핸들만 끄는데 폭이 움직이면 안 된다", () => {
    // 폭 100 은 형제 폭 104 와 threshold 안이지만, 폭은 시작값 그대로다.
    const p = resize(r(0, 0, 100, 120), [r(300, 0, 104, 300)]);
    expect(p.rect).toEqual(r(0, 0, 100, 120));
    expect(p.sizes).toEqual([]);
  });

  it("모서리 핸들 — 두 축이 함께 붙고, 두 표시 모두 최종 rect 를 가리킨다", () => {
    const p = resize(r(0, 0, 157, 83), [r(300, 0, 160, 300), r(0, 300, 40, 80)]);
    expect(p.rect).toEqual(r(0, 0, 160, 80));
    expect(p.sizes.map((s) => [s.dim, s.value, s.rects[0]])).toEqual([
      ["w", 160, r(0, 0, 160, 80)],
      ["h", 80, r(0, 0, 160, 80)],
    ]);
  });

  it("같은 폭의 형제는 전부 표시에 들어간다", () => {
    const p = resize(r(0, 0, 158, 50), [r(300, 0, 160, 10), r(600, 0, 160, 90), r(900, 0, 120, 50)]);
    expect(p.sizes[0]!.rects).toHaveLength(3);
  });

  it("threshold 밖이면 그대로", () => {
    const p = resize(r(0, 0, 150, 50), [r(300, 0, 160, 80)]);
    expect(p.rect).toEqual(r(0, 0, 150, 50));
    expect(p.sizes).toEqual([]);
  });

  it("같은 거리면 작은 값이 이긴다 — 프레임마다 답이 바뀌지 않는다", () => {
    const sibs = [r(300, 0, 164, 80), r(600, 0, 156, 80)];
    expect(resize(r(0, 0, 160, 50), sibs).rect.w).toBe(156);
    expect(resize(r(0, 0, 160, 50), [...sibs].reverse()).rect.w).toBe(156);
  });

  it("최소 크기보다 작은 형제 폭에는 붙지 않는다 — 커밋의 clampSize 와 어긋나면 거짓 안내다", () => {
    const p = resize(r(0, 0, 63, 50), [r(300, 0, 60, 80)], { min: { w: 62, h: 0 } });
    expect(p.rect.w).toBe(63);
  });

  it("disabled(Mod 홀드)면 아무것도 안 한다", () => {
    const p = resize(r(0, 0, 156, 50), [r(300, 0, 160, 80)], { disabled: true });
    expect(p.rect).toEqual(r(0, 0, 156, 50));
    expect(p.sizes).toEqual([]);
  });

  it("입력 rect 를 변경하지 않는다", () => {
    const input = r(0, 0, 156, 50);
    resize(input, [r(300, 0, 160, 80)]);
    expect(input).toEqual(r(0, 0, 156, 50));
  });
});

describe("그리드 스냅 (§4.1)", () => {
  const drag = (moving: Rect, siblings: Rect[], grid: Partial<DragGrid> = {}, disabled = false) =>
    planSmartGuides({ moving, siblings, disabled, grid: { step: 8, origin: { x: 0, y: 0 }, ...grid } });

  it("형제가 없어도 격자에 붙는다", () => {
    expect(drag(r(101, 203), []).at).toEqual({ x: 104, y: 200 });
  });

  it("원점은 부모 content-box 다 — 파일에 적히는 상대 좌표가 배수가 된다", () => {
    const origin = { x: 16, y: 45 };
    const { at } = drag(r(101, 203), [], { origin });
    expect([(at.x - origin.x) % 8, (at.y - origin.y) % 8]).toEqual([0, 0]);
  });

  it("형제와의 정렬이 격자를 이기고, 걸리지 않은 축만 격자에 붙는다", () => {
    const p = drag(r(105, 303), [r(103, 100)]);
    expect(p.at).toEqual({ x: 103, y: 304 });
    expect(p.guides.every((g) => g.axis === "x")).toBe(true); // 격자에는 선을 긋지 않는다
  });

  it("반 칸도 안 움직인 축은 격자 밖 출발점을 지킨다 — 가로로만 끌었는데 세로가 튀지 않는다", () => {
    const start = { x: 37, y: 37 };
    expect(drag(r(90, 39), [], { start }).at).toEqual({ x: 88, y: 37 });
    expect(drag(r(90, 41), [], { start }).at.y).toBe(40);
  });

  it("Mod 홀드는 격자도 끈다", () => {
    expect(drag(r(101, 203), [], {}, true).at).toEqual({ x: 101, y: 203 });
  });

  it("간격 1(스냅 끔)은 정수 반올림과 같다", () => {
    for (const v of [10.2, 10.5, -3.6]) expect(snapToGrid(v, 1, 0, 50)).toBe(Math.round(v));
  });

  describe("리사이즈", () => {
    const size = (rect: Rect, siblings: Rect[] = [], over: { min?: { w: number; h: number }; disabled?: boolean } = {}) =>
      planResizeGuides({ rect, start: r(0, 0, 101, 50), siblings, step: 8, ...over });

    it("건드린 축의 크기만 배수로 맞추고 치수선은 그리지 않는다", () => {
      const p = size(r(0, 0, 131, 50));
      expect(p.rect).toEqual(r(0, 0, 128, 50));
      expect(p.sizes).toEqual([]);
    });

    it("왼쪽 핸들이면 오른쪽 변이 고정된다", () => {
      expect(size(r(-30, 0, 131, 50)).rect).toEqual(r(-27, 0, 128, 50));
    });

    it("같은 폭 형제가 격자를 이긴다", () => {
      const p = size(r(0, 0, 131, 50), [r(300, 0, 133, 80)]);
      expect(p.rect.w).toBe(133);
      expect(p.sizes).toHaveLength(1);
    });

    it("최소 크기 아래로 내려가지 않는다", () => {
      expect(size(r(0, 0, 67, 50), [], { min: { w: 66, h: 0 } }).rect.w).toBe(66);
    });

    it("Mod 홀드면 그대로다", () => {
      expect(size(r(0, 0, 131, 50), [], { disabled: true }).rect.w).toBe(131);
    });
  });
});

describe("붙은 자리를 쉽게 놓지 않는다 — 손떨림에 되튀지 않게", () => {
  const sib = { x: 100, y: 500, w: 60, h: 40 };
  const at = (x: number, held?: { x: number | null; y: number | null } | null) =>
    planSmartGuides({ moving: { x, y: 0, w: 60, h: 40 }, siblings: [sib], threshold: 6, held: held ?? null });

  it("붙는 거리(6) 바로 밖에서 떨려도 그대로 붙어 있고, 9 를 넘으면 놓아준다", () => {
    let held = at(94).held;
    expect(held?.x).toBe(100);
    for (const x of [93, 94, 92, 93, 91]) {
      const p = at(x, held);
      expect(p.at.x).toBe(100);
      expect(p.guides.length).toBeGreaterThan(0); // 붙어 있는 동안 선도 남는다
      held = p.held;
    }
    expect(at(90, held).at.x).toBe(90);
    // 안 붙어 있었으면 예전처럼 6 안에서만 붙는다.
    expect(at(93).at.x).toBe(93);
  });

  it("두 후보의 중간에서 떨려도 처음 붙은 쪽에 남고, 뚜렷이 가까워지면 갈아탄다", () => {
    const two = [sib, { ...sib, x: 108 }];
    const plan = (x: number, held: { x: number | null; y: number | null } | null) =>
      planSmartGuides({ moving: { x, y: 0, w: 60, h: 40 }, siblings: two, threshold: 6, held });
    const first = plan(103, null);
    expect(first.at.x).toBe(100);
    expect(plan(105, first.held ?? null).at.x).toBe(100);
    expect(plan(107, first.held ?? null).at.x).toBe(108);
  });

  it("`Mod` 로 끄면 붙어 있던 것도 바로 놓는다", () => {
    const p = planSmartGuides({ moving: { x: 98, y: 0, w: 60, h: 40 }, siblings: [sib], disabled: true, held: { x: 100, y: null } });
    expect(p.at.x).toBe(98);
    expect(p.held ?? null).toBeNull();
  });

  it("리사이즈의 같은 크기도 같다", () => {
    const start = { x: 0, y: 0, w: 120, h: 40 };
    const size = (w: number, held: { w: number | null; h: number | null } | null) =>
      planResizeGuides({ rect: { ...start, w }, start, siblings: [{ x: 0, y: 300, w: 160, h: 90 }], threshold: 6, held });
    const on = size(155, null);
    expect(on.rect.w).toBe(160);
    expect(size(152, on.held ?? null).rect.w).toBe(160);
    expect(size(150, on.held ?? null).rect.w).toBe(150);
  });
});
