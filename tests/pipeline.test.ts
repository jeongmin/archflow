/**
 * 헤드리스 엔진 파이프라인 통합 테스트 — GOAL(09 §6)의 브라우저 무관 부분을 실증한다.
 * source → io.roundtrip → core.validate → resolve → layout → scene.compile(+routing) → export.
 * 손으로 만든 stub 이 아니라 실제 platform 픽스처로 5개 엔진 패키지가 조립됨을 검증.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validate, resolve } from "@archflow/core";
import type { ViewState, DocPatchOp } from "@archflow/core";
import { roundtrip, applyOpsToSource } from "@archflow/io";
import { layout } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";
import { toSvg, toStandaloneHtml, extractSceneJson } from "@archflow/export";

const SRC = readFileSync(new URL("../fixtures/platform.arch.yaml", import.meta.url), "utf8");

function emptyView(): ViewState {
  return { activeViewId: null, sessionCollapsed: new Map() };
}

describe("파이프라인 — platform AS-IS 픽스처", () => {
  it("io.roundtrip 는 바이트 동일(주석·키순서 보존)", () => {
    expect(roundtrip(SRC)).toBe(SRC);
  });

  it("validate 에러 0", () => {
    const { diagnostics } = validate(parse(SRC));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("전체 파이프라인 → SVG/HTML 산출", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    expect(model.nodes.size).toBeGreaterThan(15);

    const lay = await layout(model);
    expect(lay.rects.get("nginx")).toBeDefined();
    expect(lay.rects.get("sso")).toBeDefined();

    const scene = compile(model, lay, emptyView(), { router: route });
    expect(scene.nodes.length).toBeGreaterThan(0);
    expect(scene.edges.length).toBeGreaterThan(0);
    // 모든 가시 엣지는 라우팅된 path 를 가진다
    for (const e of scene.edges.filter((e) => !e.hidden)) {
      expect(e.svgPath.length).toBeGreaterThan(0);
      expect(e.points.length).toBeGreaterThanOrEqual(2);
    }

    const svg = toSvg(scene);
    expect(svg).toContain("<svg");
    // self-contained: 외부 리소스 로드 없음(xmlns 네임스페이스 URI 는 fetch 아님)
    expect(svg).not.toMatch(/(?:xlink:href|href|src)\s*=\s*["']https?:\/\//i);
    expect(svg).not.toMatch(/url\(\s*["']?https?:\/\//i);

    const html = toStandaloneHtml(scene, { sourceYaml: SRC } as never);
    expect(html.toLowerCase()).toContain("<script");
    expect(html).not.toMatch(/(?:href|src)\s*=\s*["']https?:\/\//i);
    // Scene JSON 재추출 가능(뷰어 자기완결)
    const raw = extractSceneJson(html);
    expect(raw).not.toBeNull();
    const re = JSON.parse(raw!) as typeof scene;
    expect(re.nodes.length).toBe(scene.nodes.length);
  });
});

describe("GOAL §6-3 헤드리스 — AI 협업 시뮬레이션", () => {
  it("좌표 없는 노드/엣지를 AI 가 추가해도 사람 배치(position)는 불변 + 신규는 자동배치", async () => {
    // 기준
    const { doc: doc0 } = validate(parse(SRC));
    const lay0 = await layout(resolve(doc0!));

    // 에이전트 역할: 좌표 없이 노드 2 + 엣지 3 추가 (소스 최소 침습)
    const ops: DocPatchOp[] = [
      { op: "node.add", parentId: null, node: { id: "agent-a", label: "Agent A" } },
      { op: "node.add", parentId: null, node: { id: "agent-b", label: "Agent B" } },
      { op: "edge.add", edge: { from: "agent-a", to: "agent-b", kind: "call" } },
      { op: "edge.add", edge: { from: "agent-a", to: "rds", kind: "data" } },
      { op: "edge.add", edge: { from: "agent-b", to: "crm", kind: "auth" } },
    ];
    const edited = applyOpsToSource(SRC, ops);

    // 3c: 사람이 찍은 좌표 토큰이 소스에 그대로 남아있다 (AI 가 못 건드림)
    expect(edited).toContain("position: [280, 20]"); // nginx
    expect(edited).toContain("position: [40, 470]"); // user
    // 6: 주석도 보존
    expect(edited).toContain("# ── 외부 ");

    // 3a/b: 재검증·재배치 — 에러 0, 신규 노드 배치됨
    const { doc: doc1, diagnostics } = validate(parse(edited));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const model1 = resolve(doc1!);
    expect(model1.nodes.has("agent-a")).toBe(true);
    expect(model1.nodes.has("agent-b")).toBe(true);

    const lay1 = await layout(model1);
    // 신규(좌표 없음)는 ELK 배치분에 포함
    expect(lay1.autoPositioned).toContain("agent-a");
    // 핀 노드는 autoPositioned 아님 (사람 배치 존중)
    expect(lay1.autoPositioned).not.toContain("nginx");
    expect(lay1.autoPositioned).not.toContain("user");

    // 핀 노드의 부모 상대 좌표 불변: nginx def.position 은 여전히 (280,20)
    expect(model1.nodes.get("nginx")!.def.position).toEqual({ x: 280, y: 20 });
  });
});

/**
 * **픽스처가 약속한 강조가 실제로 켜지는가** — #83 의 회귀 가드.
 *
 * `bedrock-view` 는 `focus: highlight` 를 갖는데, 읽는 쪽이 `highlight` 만 봐서 그 뷰를 켜면
 * **highlighted 가 0개**였다(dim 은 정상 9개). 스키마가 두 이름을 다 허용해 진단조차 없었다 —
 * 출하 문서가 조용히 거짓말을 하고 있었던 셈이다. 유닛 테스트가 아니라 **픽스처로** 잠근다:
 * 이 결함의 본질은 "합성 문서로는 안 보이고 실제 문서에서만 보였다" 는 것이다.
 */
describe("픽스처의 focus: highlight 가 동작한다 (#83)", () => {
  it("bedrock-view 를 켜면 highlighted 가 0 이 아니다", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    const view: ViewState = { activeViewId: "bedrock-view", sessionCollapsed: new Map() };
    const scene = compile(model, await layout(model, view), view, { router: route });
    const hi = scene.nodes.filter((n) => n.highlighted).map((n) => n.id);
    const dim = scene.nodes.filter((n) => n.dimmed).length;
    expect(hi.length).toBeGreaterThan(0);
    expect(dim).toBeGreaterThan(0); // dim 은 원래 되던 축 — 함께 죽지 않았음을 확인
    // 강조 대상은 bedrock 태그가 붙은 경로다.
    expect(hi).toContain("bedrock");
  });

  it("픽스처는 deprecated 이름을 쓰지 않는다 — W305 가 0건", () => {
    const { diagnostics } = validate(parse(SRC));
    expect(diagnostics.filter((d) => d.code === "W305")).toEqual([]);
  });
});

/**
 * outside 헤더 레이블이 export 경계 안에 있는가 — 02-boxmodel §8(S8-C), 백로그 #41.
 *
 * 이것이 사용자 증상이다: 수정 전에는 기본 여백(24)이 가려 주고 **`padding: 0` 으로 내보내면
 * 레이블이 잘렸다**. 픽스처로는 재현되지 않는다 — `cloud` 의 밴드가 이미 다른 노드로 넓어진
 * 경계 안이라서(실측: 밴드 상단 574 vs bounds.y 470) 합성 문서가 필요하다.
 */
describe("outside 헤더가 export 경계 안에 있다 (§8 S8-C · #41)", () => {
  const VS: ViewState = { activeViewId: null, sessionCollapsed: new Map() };

  async function svgOf(padding: number): Promise<{ svg: string; vbY: number; inkTop: number }> {
    const { doc } = validate({
      version: 1,
      meta: { title: "outside" },
      nodes: [
        {
          id: "box",
          label: "바깥 헤더 레이블",
          variant: "container",
          header: { place: "outside" },
          position: { x: 0, y: 0 },
          children: [{ id: "kid", label: "kid", position: { x: 0, y: 0 } }],
        },
      ],
    });
    const model = resolve(doc!);
    const scene = compile(model, await layout(model), VS, { router: route });
    const svg = toSvg(scene, { padding });
    const vbY = Number(svg.match(/viewBox="[\d.-]+ ([\d.-]+)/)![1]);
    const baseline = Number(svg.match(/<text[^>]*y="([\d.-]+)"/)![1]);
    const fs = Number(svg.match(/font-size="([\d.]+)"/)![1]);
    // 잉크 상단 ≈ baseline − ascent. ascent 는 폰트마다 다르니 넉넉히 0.8em 으로 본다.
    return { svg, vbY, inkTop: baseline - fs * 0.8 };
  }

  it("padding 0 에서도 레이블이 잘리지 않는다 — 수정 전에는 잘렸다", async () => {
    const { vbY, inkTop } = await svgOf(0);
    expect(inkTop).toBeGreaterThanOrEqual(vbY);
  });

  it("기본 여백(24)에서도 당연히 안 잘린다 — 그전엔 여백 덕분인 우연이었다", async () => {
    const { vbY, inkTop } = await svgOf(24);
    expect(inkTop).toBeGreaterThanOrEqual(vbY);
  });

  it("경계가 밴드만큼만 넓어진다 — 과하게 잡지 않는다", async () => {
    const { doc } = validate({
      version: 1,
      meta: { title: "outside" },
      nodes: [
        {
          id: "box",
          label: "L",
          variant: "container",
          header: { place: "outside" },
          position: { x: 0, y: 0 },
          children: [{ id: "kid", label: "kid", position: { x: 0, y: 0 } }],
        },
      ],
    });
    const model = resolve(doc!);
    const scene = compile(model, await layout(model), VS, { router: route });
    const box = scene.nodes.find((n) => n.id === "box")!;
    expect(scene.bounds.y).toBe(box.rect.y - 28); // 헤더 1줄 밴드
  });
});

/**
 * **가로 넘침은 렌더러가 맞춘다** (§8 · 백로그 #48 결정 (c)).
 *
 * 세로(#41)는 경계를 넓혀 닫았지만 가로는 남아 있었다 — layout 이 텍스트를 재지 않아 상자 폭이
 * 라벨 길이를 모르기 때문이다(리프 auto 는 `defaultSize` 상수). clip 은 export 에서 틀린 답이다:
 * 정적 SVG 엔 툴팁이 없어 **잘린 글자를 읽을 방법이 없다**. `textLength` 로 압축하면 전문이 남는다.
 */
describe("가로 넘침 — textLength 위임 (§8 · #48)", () => {
  const VS: ViewState = { activeViewId: null, sessionCollapsed: new Map() };

  it("실제 픽스처에서 넘치는 헤더가 정확히 하나 잡힌다", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    const svg = toSvg(compile(model, await layout(model), VS, { router: route }));
    const fitted = [...svg.matchAll(/textLength="([\d.]+)"[^>]*>([^<]*)</g)].map((m) => m[2]);
    expect(fitted).toEqual(["Bedrock LLM 경로 (AWS 관리형)"]);
    // **잘리지 않는다** — 전문이 그대로 들어 있다
    expect(svg).toContain("Bedrock LLM 경로 (AWS 관리형)");
  });

  it("나머지 라벨은 손대지 않는다 — 짧은 글자를 늘이지 않는다", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    const svg = toSvg(compile(model, await layout(model), VS, { router: route }));
    const texts = [...svg.matchAll(/<text[^>]*>([^<]+)</g)].length;
    const fitted = [...svg.matchAll(/textLength=/g)].length;
    expect(texts).toBeGreaterThan(10);
    expect(fitted).toBe(1);
  });
});
