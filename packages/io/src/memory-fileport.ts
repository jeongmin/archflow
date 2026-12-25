/**
 * MemoryFilePort: in-memory FilePort (E2E fake, for injection into unit tests).
 * Independent of Date.now, with a deterministic mtime (monotonically increasing counter).
 */
import type { FilePort, FileReadResult, FileVersion } from "./fileport.js";
import { byteLength, hashContent } from "./fileport.js";

export class MemoryFilePort implements FilePort {
  readonly name: string;
  private content: string;
  private clock = 0;
  private mtime: number;

  constructor(name = "untitled.arch.yaml", initial = "") {
    this.name = name;
    this.content = initial;
    this.mtime = ++this.clock;
  }

  async read(): Promise<FileReadResult> {
    return { content: this.content, version: this.version(true) };
  }

  async write(content: string): Promise<FileVersion> {
    this.content = content;
    this.mtime = ++this.clock;
    return this.version(true);
  }

  async stat(opts?: { withHash?: boolean }): Promise<FileVersion> {
    return this.version(opts?.withHash ?? false);
  }

  /** Test convenience: simulates an outside (agent) change by advancing mtime. */
  externalWrite(content: string): void {
    this.content = content;
    this.mtime = ++this.clock;
  }

  private version(withHash: boolean): FileVersion {
    const v: FileVersion = { size: byteLength(this.content), mtime: this.mtime };
    if (withHash) v.hash = hashContent(this.content);
    return v;
  }
}
