/**
 * 입력 중 로컬 draft — 인스펙터의 텍스트·숫자 입력이 공유하는 커밋 타이밍 장치.
 *
 * def 값을 input 의 value 로 직결하면 매 렌더 재계산되는 model 때문에 입력이 되돌려진다. 그래서
 * 입력 중에는 로컬 draft 를 쓰고 blur 또는 Enter 에 커밋한다(03-ux §1.5).
 *
 * draft 를 **ref 와 state 에 이중 보관**하는 이유가 이 파일의 존재 이유다: Enter·Esc 핸들러가
 * 부르는 `blur()` 는 focusout 을 **동기** 디스패치하므로, React 가 setState 를 flush 하기 전에
 * 같은 렌더의 `onBlur` → commit 이 재진입한다. 상태만 쓰면 그 재진입이 stale 클로저의 옛 draft 를
 * 보고 (a) Esc 가 버리려던 값을 커밋하고 (b) Enter 가 같은 op 을 두 번 보내 히스토리가 2건이 된다
 * (undo 1회가 씹힌다). `take` 가 dispatch 전에 ref 를 동기적으로 비워 재진입을 no-op 으로 만든다.
 */
import { useRef, useState } from "react";

export interface CommitDraft<K extends string> {
  /** 렌더용 — 손대지 않은 키는 없다(문서 값을 그대로 보여주면 된다). */
  draft: Partial<Record<K, string>>;
  /** 입력 반영. `undefined` 는 draft 폐기(= 문서 값으로 복귀, Esc). */
  write(key: K, value: string | undefined): void;
  /** draft 를 읽고 **동기적으로 비운다**. 손대지 않았으면 `undefined`. 커밋 직전에 부른다. */
  take(key: K): string | undefined;
}

export function useCommitDraft<K extends string>(): CommitDraft<K> {
  const pending = useRef<Partial<Record<K, string>>>({});
  const [draft, setDraft] = useState<Partial<Record<K, string>>>({});

  function write(key: K, value: string | undefined): void {
    const next = { ...pending.current };
    if (value === undefined) delete next[key];
    else next[key] = value;
    pending.current = next;
    setDraft(next);
  }

  function take(key: K): string | undefined {
    const value = pending.current[key];
    if (value === undefined) return undefined; // 손대지 않음 — 또는 이미 이 커밋이 처리됨
    write(key, undefined);
    return value;
  }

  return { draft, write, take };
}
