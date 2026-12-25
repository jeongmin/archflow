/**
 * MemoryFilePort — 인메모리 FilePort (E2E fake · 유닛 테스트 주입용).
 * 결정적 mtime(단조 증가 카운터)로 Date.now 무의존.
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

  /** 테스트 편의: 외부(에이전트) 변경 시뮬레이션 — mtime 을 전진시킨다. */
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
