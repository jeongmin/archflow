/**
 * FsaFilePort: FilePort implementation on the File System Access API (R33, Chromium only).
 * @archflow/io provides only the FilePort contract plus in-memory and OPFS implementations; the FSAA
 * implementation belongs to the app (studio)
 * (comment in packages/io: "FSAA is verified by manual smoke tests only"; E2E uses MemoryFilePort).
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

  /** Atomic write (R31): createWritable → write → close. */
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
