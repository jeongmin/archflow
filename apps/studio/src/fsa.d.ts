/**
 * Minimal type declarations for the File System Access API Window entry points (R33, Chromium only).
 * lib.dom.d.ts has handle interfaces such as FileSystemFileHandle and FileSystemWritableFileStream,
 * but the global showOpenFilePicker/showSaveFilePicker entry points are still awaiting
 * standardization, so they are missing.
 * Always feature-detect with `"showOpenFilePicker" in window` before use.
 */
export {};

interface FilePickerAcceptType {
  description?: string;
  accept: Record<string, string | string[]>;
}

interface OpenFilePickerOptions {
  types?: FilePickerAcceptType[];
  excludeAcceptAllOption?: boolean;
  multiple?: boolean;
}

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: FilePickerAcceptType[];
  excludeAcceptAllOption?: boolean;
}

declare global {
  interface Window {
    showOpenFilePicker?: (options?: OpenFilePickerOptions) => Promise<FileSystemFileHandle[]>;
    showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
  }
}
