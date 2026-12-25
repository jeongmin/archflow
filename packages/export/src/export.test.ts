import { describe, it, expect } from "vitest";
import { DEFAULT_THEME, LIGHT } from "@archflow/core";
import type {
  Scene,
  SceneNode,
  SceneEdge,
  StyleOverride,
  KindDef,
  HeaderDef,
} from "@archflow/core";
import { toSvg, toStandaloneHtml, toPng, extractSceneJson } from "./index.js";

// ── Scene fixture 빌더 (frozen 타입 준수) ─────────────────────────

function mkStyle(over: Partial<Required<StyleOverride>> = {}): Required<StyleOverride> {
  return {
    fill: "#ffffff",
    stroke: "#b9c6da",
    strokeWidth: 1.5,
    strokeDash: "solid",
    radius: 8,
    textColor: "#1e293b",
    subColor: "#64748b",
    headerFill: "#eef2ff",
    opacity: 1,
    shadow: false,
    icon: "",
    defaultSize: { w: 160, h: 84 },
    ...over,
  };
}

function mkKind(over: Partial<Required<KindDef>> = {}): Required<KindDef> {
  return {
    label: "default",
    color: "#6b7280",
    dash: "solid",
    width: 1.5,
    arrowStart: "none",
    arrowEnd: "arrow",
    routing: "orthogonal",
    animated: false,
    ...over,
  };
}

function mkHeader(over: Partial<Required<HeaderDef>> = {}): Required<HeaderDef> {
  return { show: true, place: "inside", align: "start", ...over };
}

function node(over: Partial<SceneNode> & Pick<SceneNode, "id" | "rect">): SceneNode {
  return {
    parentId: null,
    isContainer: false,
    collapsed: false,
    style: mkStyle(),
    label: over.id,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

function edge(over: Partial<SceneEdge> & Pick<SceneEdge, "id" | "from" | "to" | "points">): SceneEdge {
  const pts = over.points;
  const path =
    over.svgPath ??
    "M" + pts.map((p) => `${p.x} ${p.y}`).join(" L");
  return {
    kind: "default",
    style: mkKind(),
    svgPath: path,
    sourceSide: "right",
    targetSide: "left",
    mergedCount: 1,
    sources: [over.id],
    waypoints: [],
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

/** 컨테이너(inside header, collapsed +2) · 리프(icon+sublabel) · 강조 · dim · hidden 자식 2 */
/**
 * 컨테이너 sublabel(백로그 #40) — layout 은 `28 + 16 = 44` 를 예약하는데 렌더가 28 만 그리고
 * sublabel 텍스트를 아예 빼먹고 있었다. 진단 0건이라 조용히 사라졌다.
 */
/**
 * 헤더 밴드의 **모서리**.
 *
 * 사용자 보고: *"타이틀 부분이랑 본문 부분의 위쪽에 라운드가 각각 있어서 안 예쁘다"*. 원인이 두
 * 렌더러에 각각 있었다:
 *
 * - 캔버스: 보더 프레임과 헤더가 형제인데 둘 다 바깥쪽 반지름을 써서 곡률이 어긋났다.
 * - export: `<rect rx>` 는 **네 모서리 전부**에 걸려 헤더 아래쪽까지 둥글었다 — 본문 위쪽에
 *   곡선이 하나 더 생긴 것처럼 보인다.
 *
 * 여기서는 후자를 잠근다. `rect` 로 돌아가면 이 절이 운다.
 */
describe("헤더 밴드는 위쪽 두 모서리만 둥글다", () => {
  const boxed = (): Scene => ({
    nodes: [
      node({
        id: "box",
        rect: { x: 0, y: 0, w: 300, h: 200 },
        isContainer: true,
        header: mkHeader({ align: "start" }),
        label: "박스",
      }),
    ],
    edges: [],
    bounds: { x: 0, y: 0, w: 300, h: 200 },
    revision: 1,
  });

  it("`rect` 가 아니라 `path` 로 그린다 — rx 는 네 모서리에 걸린다", () => {
    const svg = toSvg(boxed());
    expect(svg).toMatch(/<path class="af-header"/);
    expect(svg).not.toMatch(/<rect class="af-header"/);
  });

  it("아래쪽 두 모서리는 각지다 — 경로가 직선으로 닫힌다", () => {
    const d = toSvg(boxed()).match(/class="af-header" d="([^"]+)"/)![1]!;
    // 아래 끝으로 내려간 뒤 호(A) 없이 수평선(H)으로 닫혀야 한다.
    expect(d).toMatch(/V[\d.]+H[\d.]+Z$/);
    // 호는 위쪽 두 개뿐이다.
    expect(d.match(/A/g)).toHaveLength(2);
  });

  it("**테두리 안쪽**에 앉는다 — 밖으로 삐져나오지 않는다", () => {
    const d = toSvg(boxed()).match(/class="af-header" d="([^"]+)"/)![1]!;
    const nums = [...d.matchAll(/(?:M|H|V)([\d.]+)/g)].map((m) => Number(m[1]));
    // 박스는 x 0..300. stroke 1.5 의 절반만큼 안쪽이므로 어떤 좌표도 0.75 보다 왼쪽이 아니다.
    expect(Math.min(...nums)).toBeGreaterThanOrEqual(0.75);
  });
});

describe("컨테이너 sublabel — 밴드가 layout 예약분과 같고 텍스트가 나온다 (#40)", () => {
  const withSub = (sublabel?: string): Scene => ({
    nodes: [
      node({
        id: "box",
        rect: { x: 0, y: 0, w: 300, h: 200 },
        isContainer: true,
        header: mkHeader({ align: "start" }),
        label: "박스 라벨",
        ...(sublabel === undefined ? {} : { sublabel }),
      }),
    ],
    edges: [],
    bounds: { x: 0, y: 0, w: 300, h: 200 },
    revision: 1,
  });

  /**
   * 밴드의 **아래 끝**을 잰다.
   *
   * 예전에는 `<rect class="af-header" … height="28">` 의 `height` 속성을 정규식으로 봤다. 헤더를
   * 경로로 바꾸면서(위쪽 두 모서리만 둥글게) 그 속성이 사라졌고, 이 가드가 조용히 무력해질
   * 뻔했다 — 검증 수단이 아니라 **성질**을 다시 적는다. #40 이 지키려던 성질은 "밴드가 layout 이
   * 예약한 높이와 정확히 같다" 이고, 그것은 경로의 아래 끝 y 로 읽을 수 있다.
   *
   * 노드가 `y: 0` 에서 시작하므로 아래 끝 = 밴드 높이다. 경로의 마지막 `V` 가 그 값이다.
   */
  const bandBottom = (svg: string): number => {
    const d = svg.match(/class="af-header" d="([^"]+)"/)![1]!;
    return Number(d.match(/V([\d.]+)H/)![1]!);
  };

  it("sublabel 이 없으면 밴드는 28 (기존 동작 그대로)", () => {
    const svg = toSvg(withSub());
    expect(svg).toContain('class="af-header"');
    expect(bandBottom(svg)).toBe(28);
  });

  it("sublabel 이 있으면 밴드가 44 — layout 예약분과 같다", () => {
    expect(bandBottom(toSvg(withSub("보조 설명")))).toBe(44);
  });

  it("sublabel 텍스트가 실제로 출력된다 — 이게 결함의 본론이었다", () => {
    const svg = toSvg(withSub("보조 설명"));
    expect(svg).toContain("보조 설명");
    expect(svg).toContain("박스 라벨");
  });

  it("라벨의 baseline 은 sublabel 유무와 무관하다 — 첫 줄 위치가 흔들리면 안 된다", () => {
    const y = (svg: string): string => svg.match(/<text[^>]*y="([\d.]+)"/)![1]!;
    expect(y(toSvg(withSub()))).toBe(y(toSvg(withSub("보조 설명"))));
  });

  it("빈 문자열 sublabel 은 밴드를 늘리지 않는다", () => {
    expect(bandBottom(toSvg(withSub("")))).toBe(28);
  });
});

function buildScene(): Scene {
  const nodes: SceneNode[] = [
    node({
      id: "grp",
      rect: { x: 0, y: 0, w: 300, h: 200 },
      isContainer: true,
      collapsed: true,
      childCount: 2,
      header: mkHeader({ align: "start" }),
      icon: "aws/vpc",
      label: "VPC 그룹",
      style: mkStyle({ fill: "rgba(255,255,255,0.55)", headerFill: "#eef2ff" }),
    }),
    // 세션 접기처럼 Scene 에 남은 hidden 자식 — 렌더 제외(뱃지 수는 grp.childCount 가 정한다)
    node({ id: "child-a", rect: { x: 20, y: 40, w: 100, h: 60 }, parentId: "grp", hidden: true }),
    node({ id: "child-b", rect: { x: 140, y: 40, w: 100, h: 60 }, parentId: "grp", hidden: true }),
    node({
      id: "leaf",
      rect: { x: 360, y: 20, w: 160, h: 84 },
      icon: "simple/nginx",
      label: "웹서버",
      sublabel: "nginx",
      endpoint: ":443",
    }),
    node({
      id: "hot",
      rect: { x: 360, y: 140, w: 160, h: 84 },
      label: "강조 노드",
      highlighted: true,
    }),
    node({
      id: "dim",
      rect: { x: 560, y: 20, w: 160, h: 84 },
      label: "흐림 노드",
      dimmed: true,
    }),
  ];

  const edges: SceneEdge[] = [
    edge({
      id: "grp->leaf~0",
      from: "grp",
      to: "leaf",
      points: [{ x: 300, y: 60 }, { x: 360, y: 60 }],
      label: "HTTPS",
      style: mkKind({ color: "#2563eb", dash: "dashed", arrowEnd: "arrow" }),
    }),
    edge({
      id: "leaf->hot~0",
      from: "leaf",
      to: "hot",
      points: [{ x: 440, y: 104 }, { x: 440, y: 140 }],
      mergedCount: 3,
      style: mkKind({ arrowEnd: "diamond" }),
    }),
    edge({
      id: "leaf->dim~0",
      from: "leaf",
      to: "dim",
      points: [{ x: 520, y: 60 }, { x: 560, y: 60 }],
      dimmed: true,
      style: mkKind({ arrowEnd: "triangle" }),
    }),
    edge({
      id: "hidden->x~0",
      from: "hot",
      to: "dim",
      points: [{ x: 500, y: 180 }, { x: 560, y: 100 }],
      hidden: true,
    }),
  ];

  return { nodes, edges, bounds: { x: 0, y: 0, w: 720, h: 224 }, revision: 1 };
}

// 외부 참조 없음(self-contained) 단언: xmlns 네임스페이스는 제외
function assertSelfContained(s: string): void {
  const stripped = s.replace(/xmlns(:\w+)?="[^"]*"/g, "");
  expect(stripped).not.toMatch(/https?:\/\//);
  expect(s).not.toMatch(/<link\b/i);
  expect(s).not.toMatch(/\bsrc\s*=\s*["']https?:/i);
  expect(s).not.toMatch(/url\(\s*['"]?https?:/i);
}

// ── SVG ──────────────────────────────────────────────────────────

describe("toSvg", () => {
  it("루트 svg + viewBox = bounds + padding", () => {
    const svg = toSvg(buildScene(), { padding: 24 });
    expect(svg.startsWith("<svg")).toBe(true);
    // bounds {0,0,720,224} + padding 24 → viewBox "-24 -24 768 272"
    expect(svg).toContain('viewBox="-24 -24 768 272"');
    expect(svg).toContain('width="768" height="272"');
  });

  it("보이는 노드/엣지 개수만큼 요소가 존재한다", () => {
    const scene = buildScene();
    const svg = toSvg(scene);
    const visNodes = scene.nodes.filter((n) => !n.hidden).length;
    const visEdges = scene.edges.filter((e) => !e.hidden).length;
    expect((svg.match(/class="af-node"/g) ?? []).length).toBe(visNodes);
    expect((svg.match(/class="af-edge"/g) ?? []).length).toBe(visEdges);
  });

  it("hidden 노드/엣지는 렌더되지 않는다", () => {
    const svg = toSvg(buildScene());
    expect(svg).not.toContain('data-id="child-a"');
    expect(svg).not.toContain('data-id="child-b"');
    expect(svg).not.toContain('data-id="hidden->x~0"');
  });

  it("collapsed 컨테이너는 +N 자식수 뱃지를 붙인다", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain(">+2<");
  });

  it("mergedCount>1 이면 ×N 뱃지를 붙인다", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain(">×3<");
  });

  it("dimmed 요소는 opacity 로 흐려진다", () => {
    const svg = toSvg(buildScene());
    // dim 노드 그룹에 opacity 속성 (엣지 id 의 '>' 는 속성값에서 &gt; 로 이스케이프됨)
    expect(svg).toMatch(/<g class="af-node" data-id="dim" opacity="0\.15"/);
    expect(svg).toMatch(/<g class="af-edge" data-id="leaf-&gt;dim~0" opacity="0\.15"/);
  });

  /**
   * 강조 링의 색은 **크롬 토큰의 강조색과 같아야 한다** — 03-ux §3.2·§10 이 못 박은 값이다.
   * 예전에는 `#3b82f6` 이었고 캔버스는 `#2563eb` 였다(디자인 시스템 정리에서 통일).
   *
   * 리터럴이 아니라 토큰을 참조해서 비교한다 — 값을 손으로 두 번 적으면 그것이 드리프트의 씨앗이다.
   */
  it("highlighted 노드는 링(강조색)을 그린다 — 캔버스와 같은 값", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain('class="af-ring"');
    expect(svg).toContain(`stroke="${LIGHT.accent.base}"`);
    expect(svg).toContain(`stroke="${DEFAULT_THEME.selectionColor}"`); // 문서 테마도 같은 값이다
  });

  it("icon 이 있으면 아이콘 자리를 그린다", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain('data-icon="simple/nginx"');
    expect(svg).toContain('data-icon="aws/vpc"');
  });

  it("마커 종류(arrow/triangle/diamond)가 반영된다", () => {
    const svg = toSvg(buildScene());
    // arrow=open path, triangle/diamond=polygon
    expect(svg).toContain('class="af-marker"');
    expect((svg.match(/<polygon class="af-marker"/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("dash 스타일이 stroke-dasharray 로 정규화된다", () => {
    const svg = toSvg(buildScene());
    // dashed → "6 5"
    expect(svg).toContain('stroke-dasharray="6 5"');
  });

  it("self-contained (외부 URL/link/src 없음)", () => {
    assertSelfContained(toSvg(buildScene(), { fontEmbed: true }));
  });

  it("결정적 — 동일 입력은 동일 출력", () => {
    expect(toSvg(buildScene())).toBe(toSvg(buildScene()));
  });

  it("SVG 골든 스냅샷", () => {
    expect(toSvg(buildScene())).toMatchSnapshot();
  });
});

// ── standalone HTML ──────────────────────────────────────────────

describe("toStandaloneHtml", () => {
  it("단일 HTML 파일 + Scene JSON 임베드 + 팬줌 스크립트", () => {
    const html = toStandaloneHtml(buildScene(), { title: "테스트 다이어그램" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<script type="application/json" id="af-scene">');
    expect(html).toContain("<svg");
    // 팬/줌 JS
    expect(html).toContain("wheel");
    expect(html).toContain("pointerdown");
    expect(html).toContain(".af-viewport");
    expect(html).toContain("<title>테스트 다이어그램</title>");
  });

  it("임베드된 Scene JSON 은 원본과 라운드트립된다", () => {
    const scene = buildScene();
    const html = toStandaloneHtml(scene);
    const json = extractSceneJson(html);
    expect(json).not.toBeNull();
    const parsed = JSON.parse(json!) as Scene;
    expect(parsed.nodes.length).toBe(scene.nodes.length);
    expect(parsed.edges.length).toBe(scene.edges.length);
    expect(parsed.bounds).toEqual(scene.bounds);
  });

  it("sourceYaml 을 text/plain 으로 병기한다", () => {
    const html = toStandaloneHtml(buildScene(), { sourceYaml: "version: 1\nnodes: []\n" });
    expect(html).toContain('<script type="text/plain" id="af-source-yaml">');
    expect(html).toContain("version: 1");
  });

  it("</script> breakout 을 방어한다", () => {
    const scene = buildScene();
    // 라벨에 악의적 문자열 주입
    const poisoned: Scene = {
      ...scene,
      nodes: scene.nodes.map((n) =>
        n.id === "leaf" ? { ...n, label: '</script><script>alert(1)</script>' } : n,
      ),
    };
    const html = toStandaloneHtml(poisoned);
    const scriptOpen = (html.match(/<script/gi) ?? []).length;
    // 팬줌 1 + application/json 1 = 2 (주입된 <script> 가 실체화되면 3+)
    expect(scriptOpen).toBe(2);
  });

  it("self-contained (외부 요청 0)", () => {
    assertSelfContained(
      toStandaloneHtml(buildScene(), { sourceYaml: "version: 1", fontEmbed: true }),
    );
  });
});

// ── PNG ──────────────────────────────────────────────────────────

describe("toPng", () => {
  it("Node(canvas 미가용)에서는 명확히 throw 한다", async () => {
    await expect(toPng(buildScene())).rejects.toThrow("PNG export is supported only in the browser/studio");
  });
});
