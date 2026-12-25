/**
 * OpfsFilePort — Origin Private File System 기반 FilePort.
 * E2E 하네스가 실제 파일 백엔드 대용으로 쓴다(FSAA 는 자동화 불가, R33).
 * 브라우저 전용(navigator.storage.getDirectory). node 유닛에서는 인스턴스화하지 않는다.
 */
import type { FilePort, FileReadResult, FileVersion } from "./fileport.js";
import { byteLength, hashContent, readBlobText } from "./fileport.js";

export async function isOpfsAvailable(): Promise<boolean> {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.storage &&
    typeof navigator.storage.getDirectory === "function"
  );
}

export class OpfsFilePort implements FilePort {
  readonly name: string;
  private handle: FileSystemFileHandle;

  private constructor(name: string, handle: FileSystemFileHandle) {
    this.name = name;
    this.handle = handle;
  }

  /** OPFS 루트에서 파일 핸들을 열거나 생성한다. */
  static async open(name: string): Promise<OpfsFilePort> {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(name, { create: true });
    return new OpfsFilePort(name, handle);
  }

  async read(): Promise<FileReadResult> {
    const file = await this.handle.getFile();
    const content = await readBlobText(file);
    return {
      content,
      version: { size: file.size, mtime: file.lastModified, hash: hashContent(content) },
    };
  }

  async write(content: string): Promise<FileVersion> {
    // R31: createWritable → write → close (Chromium 원자 교체)
    const w = await this.handle.createWritable();
    await w.write(content);
    await w.close();
    const file = await this.handle.getFile();
    return { size: file.size, mtime: file.lastModified, hash: hashContent(content) };
  }

  async stat(opts?: { withHash?: boolean }): Promise<FileVersion> {
    const file = await this.handle.getFile();
    const v: FileVersion = { size: file.size, mtime: file.lastModified };
    if (opts?.withHash) v.hash = hashContent(await readBlobText(file));
    else v.size = file.size || byteLength("");
    return v;
  }
}
