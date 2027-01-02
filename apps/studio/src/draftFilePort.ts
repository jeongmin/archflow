import type { FilePort, FileReadResult, FileVersion } from "@archflow/io";
import { MemoryFilePort } from "@archflow/io";

/**
 * The document the editor starts with: it is in no file yet. The first save asks for one, and from then on
 * this is that file, so undo history and selection survive the save.
 *
 * Without this, saving the example only wrote to memory: the editor said "Saved", dropped the warning on
 * closing the tab, and the work was lost.
 */
export class DraftFilePort implements FilePort {
  private file: FilePort | null = null;
  private readonly memory: MemoryFilePort;

  /**
   * `create` asks the person for a file, and rejects if they cancel (the document then stays unsaved).
   * It returns null where the browser has no such files: `content` has been handed over as a download, and
   * the next save hands it over again.
   */
  constructor(
    name: string,
    initial: string,
    private readonly create: (name: string, content: string) => Promise<FilePort | null>,
  ) {
    this.memory = new MemoryFilePort(name, initial);
  }

  get name(): string {
    return this.port.name;
  }

  /** Whether saves go to a file: only then is there something to watch, and can autosave write. */
  get hasFile(): boolean {
    return this.file !== null;
  }

  read(): Promise<FileReadResult> {
    return this.port.read();
  }

  async write(content: string): Promise<FileVersion> {
    if (this.file === null) {
      const file = await this.create(this.name, content);
      if (file === null) return this.memory.write(content);
      const version = await file.write(content);
      this.file = file; // Only now: if the write fails, the next save asks again.
      return version;
    }
    return this.file.write(content);
  }

  stat(opts?: { withHash?: boolean }): Promise<FileVersion> {
    return this.port.stat(opts);
  }

  private get port(): FilePort {
    return this.file ?? this.memory;
  }
}
