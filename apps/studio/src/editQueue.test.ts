/**
 * 계획형 편집의 직렬화([[editQueue]]).
 *
 * 잠그는 계약:
 * 1. **앞 작업이 끝나기 전에 다음 작업이 시작하지 않는다** — 그래야 다음 계획이 반영된 상태를 본다.
 * 2. **실패가 줄을 끊지 않는다** — 그리고 조용히 사라지지 않고 `onError` 로 드러난다.
 * 3. **연타가 사라지지 않는다** — 줄 없이 옛 상태로 계획하면 3번이 1번이 된다(실측 결함의 재현).
 * 4. **대기 작업은 하나로 합친다** — 누르고 있는 동안 작업이 쌓이지 않는다.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditQueue, createNudgeCoalescer, sameTargets, type NudgeJob } from "./editQueue.js";
import type { SelectionTarget } from "./selectionVisibility.js";
import { createEditorStore } from "./store/editorStore.js";
import { planNodeCreation, resolvePaletteItem } from "./components/nodeCreation.js";

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
/** 매크로태스크 한 번 — 실제 키 이벤트는 각각 별도 태스크로 온다. */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const nodes = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }) as const);

/**
 * 스토어를 흉내 낸다 — 계획은 **공개 상태**(`pos`)를 읽고, 적용은 비동기 레이아웃 뒤에야 그 상태를
 * 바꾼다. 실제 `dispatch` 가 `doc` 은 즉시, model·scene 은 `recompute` 뒤에 바꾸는 것과 같은 모양이다.
 */
function fakeStore() {
  const state = { pos: 0 };
  const nudgeOnce = async (job: Readonly<NudgeJob>): Promise<void> => {
    const planned = state.pos + job.step; // 계획 = 지금 보이는 상태 기준
    await tick(); // recompute
    state.pos = planned;
  };
  return { state, nudgeOnce };
}

describe("createEditQueue — 줄", () => {
  it("앞 작업이 끝나기 전에 다음 작업이 시작하지 않는다", async () => {
    const q = createEditQueue();
    const log: string[] = [];
    const gate = deferred();
    void q.enqueue(async () => {
      log.push("a:시작");
      await gate.promise;
      log.push("a:끝");
    });
    const b = q.enqueue(async () => {
      log.push("b:시작");
    });
    await tick();
    expect(log).toEqual(["a:시작"]); // b 는 a 가 끝나길 기다린다
    gate.resolve();
    await b;
    expect(log).toEqual(["a:시작", "a:끝", "b:시작"]);
  });

  it("실패가 줄을 끊지 않고, 조용히 사라지지도 않는다", async () => {
    const onError = vi.fn();
    const q = createEditQueue(onError);
    const boom = new Error("계획 버그");
    void q.enqueue(async () => {
      throw boom;
    });
    let ran = false;
    await q.enqueue(async () => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(onError).toHaveBeenCalledWith(boom);
  });
});

describe("연타가 사라지지 않는다 — 실측 결함의 재현", () => {
  it("줄 없이 옛 상태로 계획하면 3번이 1번이 된다 (결함)", async () => {
    const { state, nudgeOnce } = fakeStore();
    const job = (): NudgeJob => ({ dir: "right", step: 1, times: 1, targets: nodes("user") });
    await Promise.all([nudgeOnce(job()), nudgeOnce(job()), nudgeOnce(job())]);
    expect(state.pos).toBe(1); // 셋 다 0 + 1 을 썼다 — 2026-09-30 실측과 같은 증상
  });

  it("합치기 입력기를 거치면 3번이 3px 이다 — 한 태스크 안의 연타", async () => {
    const { state, nudgeOnce } = fakeStore();
    const q = createEditQueue();
    const press = createNudgeCoalescer(q, nudgeOnce);
    press("right", 1, nodes("user"));
    press("right", 1, nodes("user"));
    press("right", 1, nodes("user"));
    await q.enqueue(async () => {}); // 줄이 빌 때까지
    expect(state.pos).toBe(3);
  });

  it("키 반복처럼 입력이 **태스크마다** 와도 3번이 3px 이다", async () => {
    const { state, nudgeOnce } = fakeStore();
    const q = createEditQueue();
    const press = createNudgeCoalescer(q, nudgeOnce);
    for (let i = 0; i < 3; i++) {
      press("right", 1, nodes("user"));
      await tick();
    }
    await q.enqueue(async () => {});
    expect(state.pos).toBe(3);
  });
});

describe("createNudgeCoalescer — 합치기", () => {
  it("대기 중인 같은 방향·같은 대상 입력은 한 작업으로 합친다 — 이동량은 합, 걸음은 입력 수", async () => {
    const q = createEditQueue();
    const jobs: NudgeJob[] = [];
    const gate = deferred();
    const press = createNudgeCoalescer(q, async (job) => {
      jobs.push({ ...job });
      if (jobs.length === 1) await gate.promise; // 첫 작업이 도는 동안 입력이 쌓인다
    });
    press("right", 1, nodes("user"));
    await tick(); // 첫 작업 시작
    press("right", 1, nodes("user"));
    press("right", 10, nodes("user")); // Shift — 이동량은 더하고, 걸음은 1로 센다
    gate.resolve();
    await q.enqueue(async () => {});
    expect(jobs.map((j) => [j.step, j.times])).toEqual([
      [1, 1],
      [11, 2],
    ]);
  });

  it("이미 시작한 작업에는 더하지 않는다 — 더하면 그 입력이 사라진다", async () => {
    const q = createEditQueue();
    const seen: number[] = [];
    const gate = deferred();
    const press = createNudgeCoalescer(q, async (job) => {
      await gate.promise;
      seen.push(job.step);
    });
    press("right", 1, nodes("user"));
    await tick(); // 시작됐다
    press("right", 1, nodes("user")); // 새 작업이어야 한다
    gate.resolve();
    await q.enqueue(async () => {});
    expect(seen).toEqual([1, 1]);
  });

  it("방향이 다르면 합치지도 상쇄하지도 않는다 — 순서대로 두 번 움직인다", async () => {
    const q = createEditQueue();
    const dirs: string[] = [];
    const press = createNudgeCoalescer(q, async (job) => {
      dirs.push(job.dir);
    });
    press("right", 1, nodes("user"));
    press("left", 1, nodes("user"));
    await q.enqueue(async () => {});
    expect(dirs).toEqual(["right", "left"]);
  });

  it("대상이 다르면 따로 — 대상이 같으면 **새 배열이어도** 합친다", async () => {
    const q = createEditQueue();
    const counts: [string, number][] = [];
    const press = createNudgeCoalescer(q, async (job) => {
      counts.push([job.targets.map((t) => t.id).join(","), job.times]);
    });
    press("right", 1, nodes("user"));
    press("right", 1, nodes("user")); // 같은 내용, 다른 배열 — 앞 이동이 반영되면 selection 이 새로 파생된다
    press("right", 1, nodes("vpn"));
    await q.enqueue(async () => {});
    expect(counts).toEqual([
      ["user", 2],
      ["vpn", 1],
    ]);
  });
});

describe("sameTargets", () => {
  it("내용으로 비교한다 — 종류·id·순서", () => {
    expect(sameTargets(nodes("a", "b"), nodes("a", "b"))).toBe(true);
    expect(sameTargets(nodes("a", "b"), nodes("b", "a"))).toBe(false);
    expect(sameTargets(nodes("a"), [{ kind: "edge", id: "a" }])).toBe(false);
    expect(sameTargets(nodes("a"), nodes("a", "b"))).toBe(false);
  });
});

/**
 * **이 줄이 왜 필요한가** — 실제 스토어와 실제 생성 정책으로 전제를 고정한다.
 *
 * 전제: `dispatch` 는 문서를 즉시 바꾸지만 계획이 읽는 model·scene 은 `recompute` 뒤에야 바뀐다.
 * 그래서 await 없이 연달아 계획하면 둘 다 옛 모델을 보고 같은 id 를 발급한다(E202). 스토어가 언젠가
 * model 을 동기로 갱신하게 되면 첫 테스트가 운다 — 그때는 이 줄의 존재 이유를 다시 따져 봐야 한다.
 */
describe("실제 스토어 — 팔레트 생성 두 번", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");
  const item = resolvePaletteItem("leaf")!;

  async function freshStore() {
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    return store;
  }
  const createOnce = async (store: Awaited<ReturnType<typeof freshStore>>): Promise<string> => {
    const { model, scene } = store.getState();
    const plan = planNodeCreation({ model, scene, item, at: { x: 0, y: 0 }, toRelative: (_p, a) => a });
    await store.dispatch(plan.ops);
    return plan.id;
  };
  const errorCodes = (store: Awaited<ReturnType<typeof freshStore>>): string[] =>
    store.getState().diagnostics.filter((d) => d.severity === "error").map((d) => d.code);

  it("줄 없이 연달아 계획하면 같은 id 가 두 번 쓰여 문서가 E202 로 깨진다 (결함의 원인)", async () => {
    const store = await freshStore();
    const ids = await Promise.all([createOnce(store), createOnce(store)]);
    expect(ids[0]).toBe(ids[1]);
    expect(errorCodes(store)).toContain("E202");
  });

  it("줄로 세우면 두 번째가 반영된 모델로 계획해 서로 다른 id 를 받는다", async () => {
    const store = await freshStore();
    const q = createEditQueue();
    const ids: string[] = [];
    void q.enqueue(async () => void ids.push(await createOnce(store)));
    await q.enqueue(async () => void ids.push(await createOnce(store)));
    expect(new Set(ids).size).toBe(2);
    expect(errorCodes(store)).toEqual([]);
  });
});
