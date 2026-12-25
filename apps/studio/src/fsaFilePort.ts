/**
 * FsaFilePort — File System Access API 기반 FilePort 구현 (R33 Chromium 전용).
 * @archflow/io 는 FilePort 계약 + 인메모리/OPFS 구현만 제공하고 FSAA 구현은 앱(studio) 몫이다
 * (packages/io 의 주석: "FSAA 는 수동 스모크로만 검증" — E2E 는 MemoryFilePort 로 대체).
 */
import type { FilePort, FileVersion } from "@archflow/io";
import { byteLength, hashContent, readBlobText } from "@archflow/io";

export class FsaFilePort implements FilePort {
  readonly name: string;

  constructor(private readonly handle: FileSystemFileHandle) {
    this.name = handle.name;
  }

  async read(): Promise<{ content: string; version: FileVersion }> {
    const file = await this.handle.getFile();
    const content = await readBlobText(file);
    return { content, version: { size: file.size, mtime: file.lastModified, hash: hashContent(content) } };
  }

  /** 원자적 쓰기(R31): createWritable → write → close. */
  async write(content: string): Promise<FileVersion> {
    const writable = await this.handle.createWritable();
    await writable.write(content);
    await writable.close();
    return { size: byteLength(content), mtime: Date.now(), hash: hashContent(content) };
  }

  async stat(opts?: { withHash?: boolean }): Promise<FileVersion> {
    const file = await this.handle.getFile();
    const v: FileVersion = { size: file.size, mtime: file.lastModified };
    if (opts?.withHash) v.hash = hashContent(await readBlobText(file));
    return v;
  }
}
