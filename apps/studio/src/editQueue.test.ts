/**
 * Serialization of planned edits ([[editQueue]]).
 *
 * Contracts locked here:
 * 1. **The next job does not start before the previous one finishes**, so the next plan sees the
 *    applied state.
 * 2. **A failure does not break the queue**, and it surfaces through `onError` instead of vanishing
 *    silently.
 * 3. **Rapid presses are not lost**: planning from stale state without the queue turns 3 into 1
 *    (reproduces the measured defect).
 * 4. **Waiting jobs are merged into one**, so jobs do not pile up while a key is held.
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
/** One macrotask: real key events each arrive as a separate task. */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const nodes = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }) as const);

/**
 * Mimics the store: a plan reads the **public state** (`pos`), and applying changes that state only
 * after async layout. Same shape as the real `dispatch` changing `doc` immediately and model/scene
 * after `recompute`.
 */
function fakeStore() {
  const state = { pos: 0 };
  const nudgeOnce = async (job: Readonly<NudgeJob>): Promise<void> => {
    const planned = state.pos + job.step; // plan = based on the state visible now
    await tick(); // recompute
    state.pos = planned;
  };
  return { state, nudgeOnce };
}

describe("createEditQueue: the queue", () => {
  it("the next job does not start before the previous one finishes", async () => {
    const q = createEditQueue();
    const log: string[] = [];
    const gate = deferred();
    void q.enqueue(async () => {
      log.push("a:start");
      await gate.promise;
      log.push("a:end");
    });
    const b = q.enqueue(async () => {
      log.push("b:start");
    });
    await tick();
    expect(log).toEqual(["a:start"]); // b waits for a to finish
    gate.resolve();
    await b;
    expect(log).toEqual(["a:start", "a:end", "b:start"]);
  });

  it("a failure neither breaks the queue nor vanishes silently", async () => {
    const onError = vi.fn();
    const q = createEditQueue(onError);
    const boom = new Error("plan bug");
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

describe("rapid presses are not lost: reproduces a measured defect", () => {
  it("planning from stale state without the queue turns 3 presses into 1 (the defect)", async () => {
    const { state, nudgeOnce } = fakeStore();
    const job = (): NudgeJob => ({ dir: "right", step: 1, times: 1, targets: nodes("user") });
    await Promise.all([nudgeOnce(job()), nudgeOnce(job()), nudgeOnce(job())]);
    expect(state.pos).toBe(1); // all three wrote 0 + 1: same symptom as measured on 2026-09-30
  });

  it("through the coalescing input, 3 presses are 3px, even within one task", async () => {
    const { state, nudgeOnce } = fakeStore();
    const q = createEditQueue();
    const press = createNudgeCoalescer(q, nudgeOnce);
    press("right", 1, nodes("user"));
    press("right", 1, nodes("user"));
    press("right", 1, nodes("user"));
    await q.enqueue(async () => {}); // until the queue is empty
    expect(state.pos).toBe(3);
  });

  it("3 presses are 3px even when input arrives **one per task**, like key repeat", async () => {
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

describe("createNudgeCoalescer: coalescing", () => {
  it("waiting inputs with the same direction and targets merge into one job: distance sums, steps count inputs", async () => {
    const q = createEditQueue();
    const jobs: NudgeJob[] = [];
    const gate = deferred();
    const press = createNudgeCoalescer(q, async (job) => {
      jobs.push({ ...job });
      if (jobs.length === 1) await gate.promise; // input piles up while the first job runs
    });
    press("right", 1, nodes("user"));
    await tick(); // first job starts
    press("right", 1, nodes("user"));
    press("right", 10, nodes("user")); // Shift: add to the distance, count as 1 step
    gate.resolve();
    await q.enqueue(async () => {});
    expect(jobs.map((j) => [j.step, j.times])).toEqual([
      [1, 1],
      [11, 2],
    ]);
  });

  it("does not add to a job that has already started, or that input would be lost", async () => {
    const q = createEditQueue();
    const seen: number[] = [];
    const gate = deferred();
    const press = createNudgeCoalescer(q, async (job) => {
      await gate.promise;
      seen.push(job.step);
    });
    press("right", 1, nodes("user"));
    await tick(); // started
    press("right", 1, nodes("user")); // must be a new job
    gate.resolve();
    await q.enqueue(async () => {});
    expect(seen).toEqual([1, 1]);
  });

  it("different directions neither merge nor cancel out: two moves, in order", async () => {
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

  it("different targets stay separate, and the same targets merge **even in a new array**", async () => {
    const q = createEditQueue();
    const counts: [string, number][] = [];
    const press = createNudgeCoalescer(q, async (job) => {
      counts.push([job.targets.map((t) => t.id).join(","), job.times]);
    });
    press("right", 1, nodes("user"));
    press("right", 1, nodes("user")); // same content, different array: once the earlier move applies, selection is derived anew
    press("right", 1, nodes("vpn"));
    await q.enqueue(async () => {});
    expect(counts).toEqual([
      ["user", 2],
      ["vpn", 1],
    ]);
  });
});

describe("sameTargets", () => {
  it("compares by content: kind, id and order", () => {
    expect(sameTargets(nodes("a", "b"), nodes("a", "b"))).toBe(true);
    expect(sameTargets(nodes("a", "b"), nodes("b", "a"))).toBe(false);
    expect(sameTargets(nodes("a"), [{ kind: "edge", id: "a" }])).toBe(false);
    expect(sameTargets(nodes("a"), nodes("a", "b"))).toBe(false);
  });
});

/**
 * **Why this queue is needed**: pins down the premise with the real store and the real creation
 * policy.
 *
 * The premise: `dispatch` changes the document immediately, but the model and scene that a plan reads
 * change only after `recompute`. So planning back to back without await, both see the old model and
 * issue the same id (E202). If the store ever updates the model synchronously, the first test will
 * fail, and then the reason for this queue should be reconsidered.
 */
describe("real store: two palette creations", () => {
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

  it("planning back to back without the queue uses the same id twice and breaks the document with E202 (cause of the defect)", async () => {
    const store = await freshStore();
    const ids = await Promise.all([createOnce(store), createOnce(store)]);
    expect(ids[0]).toBe(ids[1]);
    expect(errorCodes(store)).toContain("E202");
  });

  it("with the queue, the second plans from the updated model and gets a different id", async () => {
    const store = await freshStore();
    const q = createEditQueue();
    const ids: string[] = [];
    void q.enqueue(async () => void ids.push(await createOnce(store)));
    await q.enqueue(async () => void ids.push(await createOnce(store)));
    expect(new Set(ids).size).toBe(2);
    expect(errorCodes(store)).toEqual([]);
  });
});
