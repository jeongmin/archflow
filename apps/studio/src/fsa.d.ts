/**
 * File System Access API — Window 진입점 최소 타입 선언 (R33 Chromium 전용).
 * lib.dom.d.ts 에는 FileSystemFileHandle/FileSystemWritableFileStream 등 핸들 인터페이스는
 * 있지만 showOpenFilePicker/showSaveFilePicker 전역 진입점은 아직 표준화 대기 상태라 없다.
 * 존재 여부는 항상 `"showOpenFilePicker" in window` 로 기능 감지 후 사용한다.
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
