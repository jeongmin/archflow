/**
 * 자동 저장의 **언제** — 03-ux §7.2 *"idle 2초 + dirty 시 저장"*. **무엇을 어떻게** 쓰는지는 스토어의
 * `autoSave()` 가 갖는다(디스크 대조·충돌·오류 판정).
 *
 * idle 은 **문서 소스가 2초 동안 그대로**라는 뜻이다. 포인터 움직임이나 선택으로 미루지 않는다 —
 * 그러면 캔버스를 둘러보는 동안 저장이 끝없이 밀린다.
 */
import type { AutoSaveResult } from "./store/editorStore.js";

export const AUTO_SAVE_IDLE_MS = 2000;

/** 저장 대상 — 스토어에서 쓰는 만큼만. */
export interface AutoSaveTarget {
  autoSave(): Promise<AutoSaveResult>;
}

export interface AutoSaver {
  /** 상태가 바뀔 때마다 부른다. 소스가 그대로면 돌고 있는 시계를 건드리지 않는다. */
  update(s: { enabled: boolean; ready: boolean; source: string; target: AutoSaveTarget }): void;
  stop(): void;
}

export function createAutoSaver(onFail: (error: unknown) => void): AutoSaver {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let armed: { source: string; target: AutoSaveTarget } | null = null;
  /**
   * 쓰지 못한 소스. 같은 내용으로 다시 시도하지 않는다 — 실패 원인(문서 오류·권한)은 2초 뒤에도
   * 그대로라서, 막지 않으면 같은 알림이 2초마다 되풀이된다.
   */
  let failed: { source: string; target: AutoSaveTarget } | null = null;

  const same = (a: typeof armed, b: { source: string; target: AutoSaveTarget }): boolean =>
    a !== null && a.source === b.source && a.target === b.target;

  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    armed = null;
  };

  return {
    stop,
    update({ enabled, ready, source, target }) {
      const job = { source, target };
      if (!enabled) failed = null; // 껐다 켜는 것이 "다시 해 봐" 다
      if (!enabled || !ready || same(failed, job)) return stop();
      if (same(armed, job)) return;
      stop();
      armed = job;
      timer = setTimeout(() => {
        timer = null;
        armed = null;
        const giveUp = (): void => {
          failed = job;
          if (same(armed, job)) stop(); // 저장이 끝나기 전의 상태 변경이 같은 소스로 다시 건 시계
        };
        target.autoSave().then(
          (r) => {
            if (r === "refused") giveUp();
            else failed = null;
          },
          (e: unknown) => {
            giveUp();
            onFail(e);
          },
        );
      }, AUTO_SAVE_IDLE_MS);
    },
  };
}
