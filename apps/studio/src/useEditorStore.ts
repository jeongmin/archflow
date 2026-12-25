import { useSyncExternalStore } from "react";
import type { EditorSnapshot, EditorStore } from "./store/editorStore.js";

/** Subscribes the framework-agnostic EditorStore as React state. */
export function useEditorStore(store: EditorStore): EditorSnapshot {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
