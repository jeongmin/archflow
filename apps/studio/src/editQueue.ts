/**
 * 계획형 편집의 직렬화 — App 의 복제(`Mod+D` · `Alt+드래그`)와 키보드 미세 이동(§4.4)이 쓴다.
 *
 * ## 왜 필요한가
 *
 * 두 기능 모두 `store.getState()` 의 model·scene 으로 계획을 세운다. 그런데 `dispatch` 는 문서(`doc`)만
 * 즉시 바꾸고, model·scene 은 비동기 레이아웃(`recompute`)이 끝나야 갱신한다. 그 사이에 들어온 입력은
 * **앞 편집이 반영되기 전 상태**로 계획한다. 실측(2026-09-30, 배선 복구 검증 중):
 *
 * - 화살표를 연달아 3번 → 1px 만 움직였다. 셋 다 같은 옛 좌표 + 1 을 썼다.
 * - `Mod+D` 를 연달아 2번 → 둘 다 옛 모델로 같은 사본 id 를 발급해 문서가 E202(id 중복)로 깨졌다.
 *
 * 키를 누르고 있을 때의 자동 반복이 정확히 이 조건이다. 흔한 입력이 조용히 무시되거나 문서를 깨뜨렸다.
 *
 * ## 무엇을 하나
 *
 * 1. [[createEditQueue]] — 작업을 한 줄로 세운다. 다음 작업은 앞 작업의 dispatch 가 끝난 뒤, **그때의
 *    상태로** 계획한다.
 * 2. [[createNudgeCoalescer]] — 아직 시작하지 않은 미세 이동 입력을 하나로 합친다. 줄만 세우면 키를
 *    누르고 있는 동안 작업이 레이아웃보다 빨리 쌓여서, 손을 뗀 뒤에도 노드가 한참 더 움직인다.
 *    합치면 대기 작업이 늘 하나 이하라 손을 떼는 즉시 멈추고, 누른 만큼은 빠짐없이 움직인다.
 */
import type { NudgeDir } from "./nudge.js";
import type { SelectionTarget } from "./selectionVisibility.js";

export interface EditQueue {
  /**
   * 작업을 줄 끝에 세운다. 작업은 앞 작업이 **끝난 뒤에** 시작한다 — 작업 안에서 dispatch 를
   * `await` 해야 그 뜻이 성립한다(기다리지 않으면 다음 작업이 레이아웃 전에 시작한다).
   *
   * 반환 Promise 는 그 작업이 끝나면(실패해도) 풀린다.
   */
  enqueue(job: () => Promise<unknown>): Promise<void>;
}

export function createEditQueue(onError: (err: unknown) => void = (err) => console.error(err)): EditQueue {
  let tail: Promise<void> = Promise.resolve();
  return {
    enqueue(job) {
      /**
       * 실패는 여기서 끝낸다 — 거부가 줄을 타고 번지면 뒤의 모든 작업이 실행되지 않는다. 스토어의
       * 편집 실패는 던지지 않고 `false` 와 진단으로 알리므로, 여기 도달하는 것은 프로그래밍 오류뿐이다.
       * 그래서 삼키지 않고 `onError` 로 드러낸다.
       */
      const run = tail.then(job).then(
        () => undefined,
        (err: unknown) => onError(err),
      );
      tail = run;
      return run;
    },
  };
}

export interface NudgeJob {
  dir: NudgeDir;
  /** 합친 이동량(px) — free 부모가 쓴다. */
  step: number;
  /** 합친 입력 수 — auto 부모의 순서 걸음이 쓴다(입력 하나가 한 칸, `Shift` 와 무관하다). */
  times: number;
  /** 입력 시점의 선택. 합칠지 판정할 때 **내용으로** 비교한다([[sameTargets]]). */
  targets: readonly SelectionTarget[];
}

/**
 * 같은 대상인가 — 참조가 아니라 **내용으로** 비교한다. App 의 `selection` 은 scene 이 바뀔 때마다
 * 새 배열로 다시 파생되므로(`pruneSelection`), 키를 누르고 있는 도중에 앞 이동이 반영되면 대상이 같아도
 * 참조가 바뀐다. 참조로 비교하면 그 순간마다 합치기가 끊겨 대기 작업이 둘로 갈린다.
 */
export function sameTargets(a: readonly SelectionTarget[], b: readonly SelectionTarget[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.kind !== y.kind || x.id !== y.id) return false;
  }
  return true;
}

/**
 * 미세 이동 입력기를 만든다. 반환 함수가 키 입력 하나를 받는다.
 *
 * **아직 시작하지 않은** 대기 작업이 같은 방향·같은 대상이면 거기에 더한다. 작업이 시작되는 순간부터는
 * 더하지 않는다 — 이미 계획에 들어간 뒤에 더하면 그 입력은 사라진다. 방향이나 대상이 다르면 새 작업을
 * 줄 끝에 세운다(합쳐서 상쇄하지 않는다 — → 다음 ← 는 두 번의 이동이고 순서도 의미가 있다).
 */
export function createNudgeCoalescer(
  queue: EditQueue,
  run: (job: Readonly<NudgeJob>) => Promise<unknown>,
): (dir: NudgeDir, step: number, targets: readonly SelectionTarget[]) => void {
  let waiting: NudgeJob | null = null;
  return (dir, step, targets) => {
    if (waiting !== null && waiting.dir === dir && sameTargets(waiting.targets, targets)) {
      waiting.step += step;
      waiting.times += 1;
      return;
    }
    const job: NudgeJob = { dir, step, times: 1, targets };
    waiting = job;
    void queue.enqueue(() => {
      if (waiting === job) waiting = null;
      return run(job);
    });
  };
}
