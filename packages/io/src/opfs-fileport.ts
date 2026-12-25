/**
 * OpfsFilePort: FilePort based on the Origin Private File System.
 * The E2E harness uses it in place of a real file backend (FSAA cannot be automated, R33).
 * Browser only (navigator.storage.getDirectory). Not instantiated in node unit tests.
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

  /** Opens or creates a file handle in the OPFS root. */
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
    // R31: createWritable → write → close (atomic replacement in Chromium)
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
