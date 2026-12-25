/**
 * 엣지 생성 정책(§8.1) — 거부 규칙 · 파일에 남는 모양 · 고스트 경로.
 *
 * 여기서 틀리면 **만드는 순간 문서가 빨개진다**: 자기 루프는 E206, 조상↔자손은 E211, 없는 kind 는
 * E203 이다. 그래서 거부 사유마다 "그걸 통과시켰다면 어떤 진단이 떴을지" 를 같이 확인한다 —
 * 정책이 진단과 어긋나면(한쪽만 막으면) 그 짝이 깨진 것을 이 테스트가 잡는다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { validate, type DocPatchOp, type EdgeDef } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { cycleKind, ghostPath, kindOptions, normalizeKind, planEdgeCreation } from "./edgeCreation.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}
type Store = Awaited<ReturnType<typeof loadedStore>>;

const modelOf = (store: Store) => store.getState().model;
const rectOf = (store: Store, id: string) => store.getState().scene!.nodes.find((n) => n.id === id)!.rect;
const errorsOf = (store: Store) => store.getState().diagnostics.filter((d) => d.severity === "error");

/**
 * 이 연결을 **정말 통과시켰다면** 어떤 진단이 떴을지 — 정책과 검증의 짝을 확인한다.
 *
 * 손으로 줄을 붙이지 않고 실제 `edge.add` 라이터를 태운다: 픽스처는 `edges:` 뒤에 `views:` 가
 * 오므로 파일 끝에 붙이면 **views 시퀀스의 항목**이 된다(그 함정에 한 번 걸렸다).
 */
function diagnosticsIfApplied(from: string, to: string, kind?: string): string[] {
  const edge: EdgeDef = kind === undefined ? { from, to } : { from, to, kind };
  const { data } = parseDocument(applyOpsToSource(fixtureSource, [{ op: "edge.add", edge }]));
  return validate(data)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.code);
}

describe("planEdgeCreation — 성공 경로", () => {
  it("기본 kind 는 **파일에 쓰지 않는다**(P5) — `{from, to}` 만", async () => {
    const plan = planEdgeCreation({ model: modelOf(await loadedStore()), from: "user", to: "rds", kind: "default" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.ops).toEqual([{ op: "edge.add", edge: { from: "user", to: "rds" } }]);
    expect(Object.keys(plan.ops[0]!.op === "edge.add" ? (plan.ops[0] as { edge: object }).edge : {})).toEqual(["from", "to"]);
  });

  it("기본이 아닌 kind 는 기록한다", async () => {
    const plan = planEdgeCreation({ model: modelOf(await loadedStore()), from: "user", to: "rds", kind: "data" });
    expect(plan.ok && plan.ops).toEqual([{ op: "edge.add", edge: { from: "user", to: "rds", kind: "data" } }]);
  });

  it("같은 쌍을 **다른 kind** 로 잇는 것은 정상이다 — 중복은 kind 까지 같을 때만", async () => {
    const model = modelOf(await loadedStore());
    // 픽스처에 `svcs -> rds : data` 가 있다
    expect(planEdgeCreation({ model, from: "svcs", to: "rds", kind: "data" }).ok).toBe(false);
    expect(planEdgeCreation({ model, from: "svcs", to: "rds", kind: "auth" }).ok).toBe(true);
  });
});

describe("planEdgeCreation — 거부", () => {
  it("자기 자신 (E206 짝)", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "svcs", to: "svcs", kind: "default" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("self");
    expect(!r.ok && r.message).toContain("svcs");
    // 통과시켰다면 E206 이 떴다
    expect(diagnosticsIfApplied("svcs", "svcs")).toContain("E206");
  });

  it("조상↔자손 — 양방향 모두 (E211 짝)", async () => {
    const model = modelOf(await loadedStore());
    // svcs ⊂ app-server ⊂ cloud
    for (const [from, to] of [["cloud", "svcs"], ["svcs", "cloud"], ["app-server", "svcs"]] as const) {
      const r = planEdgeCreation({ model, from, to, kind: "default" });
      expect(r.ok, `${from}->${to}`).toBe(false);
      expect(!r.ok && r.reason, `${from}->${to}`).toBe("hierarchy");
      expect(diagnosticsIfApplied(from, to), `${from}->${to}`).toContain("E211");
    }
  });

  it("형제·무관한 노드는 조상 판정에 걸리지 않는다 — 과잉 차단 회귀 방지", async () => {
    const model = modelOf(await loadedStore());
    expect(planEdgeCreation({ model, from: "svcs", to: "crm", kind: "default" }).ok).toBe(true);
    expect(planEdgeCreation({ model, from: "user", to: "bedrock", kind: "default" }).ok).toBe(true);
  });

  it("중복 — 같은 from/to/kind (진단은 없다, UI 전용 규칙)", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "nginx", to: "crm", kind: "proxy" });
    expect(!r.ok && r.reason).toBe("duplicate");
    // 스펙이 UI 에서 막으라고 한 이유 — 검증은 중복 엣지를 오류로 보지 않는다
    expect(diagnosticsIfApplied("nginx", "crm", "proxy")).toEqual([]);
  });

  it("문서에 없는 kind (E203 짝)", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "user", to: "rds", kind: "nope" });
    expect(!r.ok && r.reason).toBe("kind");
    expect(diagnosticsIfApplied("user", "rds", "nope")).toContain("E203");
  });

  it("없는 노드 (E201 짝) · 모델 없음", async () => {
    const model = modelOf(await loadedStore());
    expect(!planEdgeCreation({ model, from: "ghost", to: "rds", kind: "default" }).ok).toBe(true);
    const r = planEdgeCreation({ model, from: "user", to: "ghost", kind: "default" });
    expect(!r.ok && r.reason).toBe("missing");
    expect(diagnosticsIfApplied("user", "ghost")).toContain("E201");
    expect(planEdgeCreation({ model: null, from: "a", to: "b", kind: "default" }).ok).toBe(false);
  });

  it("자기 루프 판정이 조상 판정보다 **앞**이다 — 자기 자신은 자기 조상이 아니라서 뒤면 새어 나간다", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "cloud", to: "cloud", kind: "default" });
    expect(!r.ok && r.reason).toBe("self");
  });
});

describe("스토어를 통과한다", () => {
  it("EdgeString 단축표기로 기록되고 새 오류가 없다", async () => {
    const store = await loadedStore();
    const before = errorsOf(store).length;
    const plan = planEdgeCreation({ model: modelOf(store), from: "user", to: "rds", kind: "default" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    expect(store.getState().source).toContain('- "user -> rds"');
    expect(errorsOf(store).length).toBe(before);
    expect(store.getState().model!.edges.some((e) => e.from === "user" && e.to === "rds")).toBe(true);
  });

  it("같은 쌍을 다른 kind 로 여러 번 이어도 서수가 붙어 공존한다", async () => {
    const store = await loadedStore();
    // 픽스처에 `svcs -> rds : data` 가 이미 있다 — 새 엣지는 같은 쌍의 두 번째·세 번째가 된다
    for (const kind of ["auth", "access"]) {
      const plan = planEdgeCreation({ model: modelOf(store), from: "svcs", to: "rds", kind });
      expect(plan.ok, kind).toBe(true);
      if (!plan.ok) return;
      await store.dispatch(plan.ops);
    }
    const pair = store.getState().model!.edges.filter((e) => e.from === "svcs" && e.to === "rds");
    expect(pair.map((e) => e.kind)).toEqual(["data", "auth", "access"]);
    // id 가 서로 달라야 선택·인스펙터가 엉키지 않는다
    expect(new Set(pair.map((e) => e.id)).size).toBe(3);
    expect(errorsOf(store)).toEqual([]);
  });

  it("undo 1회로 사라진다 — 연속 배선이 히스토리를 오염시키지 않는다", async () => {
    const store = await loadedStore();
    const source0 = store.getState().source;
    const plan = planEdgeCreation({ model: modelOf(store), from: "user", to: "rds", kind: "data" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    await store.undo();
    expect(store.getState().source).toBe(source0);
  });
});

describe("kind 목록·순환", () => {
  it("`default` 가 먼저, 그 뒤 문서 순서 — 색은 견본에 그대로 쓴다", async () => {
    const opts = kindOptions(modelOf(await loadedStore()));
    expect(opts.map((o) => o.name)).toEqual(["default", "proxy", "auth", "data", "call", "access"]);
    expect(opts[0]!.color).toBe("#6b7280"); // 내장
    expect(opts.find((o) => o.name === "auth")!.color).toBe("#c0392b");
    expect(opts.find((o) => o.name === "auth")!.label).toBe("세션 인증");
    // label 미지정 kind 는 이름을 label 로 쓴다
    expect(opts[0]!.label).toBe("default");
  });

  it("모델이 없으면 빈 목록 — 없는 kind 를 제안하지 않는다", () => {
    expect(kindOptions(null)).toEqual([]);
  });

  it("순환은 양방향으로 감싼다", () => {
    const names = ["default", "proxy", "auth"];
    expect(cycleKind(names, "default", 1)).toBe("proxy");
    expect(cycleKind(names, "auth", 1)).toBe("default");
    expect(cycleKind(names, "default", -1)).toBe("auth");
    expect(cycleKind(names, "proxy", -1)).toBe("default");
  });

  it("목록에 없는 현재 값은 양 끝에서 들어간다 · 빈 목록은 그대로", () => {
    expect(cycleKind(["a", "b"], "gone", 1)).toBe("a");
    expect(cycleKind(["a", "b"], "gone", -1)).toBe("b");
    expect(cycleKind([], "x", 1)).toBe("x");
  });

  it("normalizeKind — 사라진 kind 는 기본으로, 기본조차 없으면 첫 항목으로", () => {
    expect(normalizeKind(["default", "proxy"], "proxy")).toBe("proxy");
    expect(normalizeKind(["default", "proxy"], "gone")).toBe("default");
    expect(normalizeKind(["only"], "gone")).toBe("only");
    expect(normalizeKind([], "gone")).toBe("default");
  });
});

describe("ghostPath", () => {
  it("타깃 노드 위의 고스트는 **확정될 엣지와 문자 단위로 같다**", async () => {
    const store = await loadedStore();
    // 사이에 다른 상자가 없는 쌍을 고른다. 고스트는 장애물을 피하지 않으므로, 확정 엣지가 회피
    // 경로를 타는 쌍(예: 이제 `vpn` 이 바로 옆에 놓이는 `user → rds`)에서는 원래 같을 수 없다.
    const plan = planEdgeCreation({ model: modelOf(store), from: "vpn", to: "nginx", kind: "default" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    // 엣지 추가 후의 rect 로 비교한다 — 자동배치가 좌표를 옮겼더라도 같은 상태를 본다
    const ghost = ghostPath(rectOf(store, "vpn"), rectOf(store, "nginx"));
    const real = store.getState().scene!.edges.find((e) => e.from === "vpn" && e.to === "nginx")!.svgPath;
    expect(ghost).toBe(real);
  });

  it("커서(크기 0)에는 그 점까지 붙는다 — 부착점이 커서 자리다", async () => {
    const store = await loadedStore();
    const src = rectOf(store, "user");
    const cursor = { x: src.x + 400, y: src.y + 300 };
    const d = ghostPath(src, cursor);
    expect(d.length).toBeGreaterThan(0);
    // 경로의 마지막 좌표가 커서다 — `@xyflow/system` 은 `L{x} {y}`(공백 구분)로 끝낸다
    const last = /([-\d.]+)[ ,]([-\d.]+)\s*$/.exec(d.trim());
    expect(last).not.toBeNull();
    expect(Number(last![1])).toBeCloseTo(cursor.x, 0);
    expect(Number(last![2])).toBeCloseTo(cursor.y, 0);
  });
});

/** 타입 계약 — op 배열이 그대로 `dispatch` 에 들어간다. */
const _typecheck: (p: { ok: true; ops: DocPatchOp[] }) => DocPatchOp[] = (p) => p.ops;
void _typecheck;
