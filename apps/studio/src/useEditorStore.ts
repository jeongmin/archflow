import { useSyncExternalStore } from "react";
import type { EditorSnapshot, EditorStore } from "./store/editorStore.js";

/** framework-agnostic EditorStore 를 React 상태로 구독한다. */
export function useEditorStore(store: EditorStore): EditorSnapshot {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
