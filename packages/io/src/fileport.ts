/**
 * FilePort: abstraction of the document file storage backend (WP0 spike ③).
 *
 * Rationale: FSAA (File System Access API) cannot be automated with Playwright (R33, Chromium only),
 * so E2E and unit tests inject an in-memory fake and FSAA is verified only by a manual smoke test.
 * Polling and change detection (R39: mtime+size, hash every 10th time) belong to the watchFile()
 * utility above this; FilePort itself exposes only the read/write/stat primitives to keep tests simple.
 */

/** File version fingerprint for change detection (R39). */
export interface FileVersion {
  /** Byte length. */
  size: number;
  /** Modification time (ms). Omitted if the backend cannot provide it. */
  mtime?: number;
  /** Content hash. Computed only every 10th poll (to save cost). */
  hash?: string;
}

export interface FileReadResult {
  content: string;
  version: FileVersion;
}

export interface FilePort {
  /** Display file name (e.g. platform.arch.yaml). */
  readonly name: string;
  /** Reads the whole content + version. */
  read(): Promise<FileReadResult>;
  /** Atomic write (R31: createWritable→write→close). Returns the new version. */
  write(content: string): Promise<FileVersion>;
  /** Version only, without loading content (for polling). hash only when requested by option. */
  stat(opts?: { withHash?: boolean }): Promise<FileVersion>;
}

/** djb2: deterministic lightweight content hash (collisions are covered by size/mtime). */
export function hashContent(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/**
 * File bytes → text. **The ports do not use `Blob.text()`** (backlog #45).
 *
 * `Blob.text()` uses the UTF-8 decode algorithm, which **strips the leading BOM** (measured: given
 * bytes with a BOM, the first code point is `v`). So opening and saving a file starting with a BOM
 * silently lost 3 bytes: a violation of P6 (byte preservation), independent of the EOL issue.
 *
 * `ignoreBOM: true` does not mean "**ignore** the BOM" but "**do not treat the BOM specially**" (=
 * keep it as an ordinary character). The name is counterintuitive and easy to confuse.
 *
 * The pipeline is already BOM safe (measured): `parseDocument` and `validate` 0 errors · `roundtrip`
 * byte-identical · `detectEol`/`readEolInfo` fine · store load→save byte-identical · CodeMirror keeps
 * it as an ordinary character at doc position 0 (offset neutral). So fixing this one decoding spot
 * makes the round trip hold.
 */
export async function readBlobText(blob: Blob): Promise<string> {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(await blob.arrayBuffer());
}

/** UTF-8 byte length (for size; safe with surrogates and multibyte). */
export function byteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** Whether two versions count as "changed" (R39: size, mtime or hash differs). */
export function versionChanged(a: FileVersion, b: FileVersion): boolean {
  if (a.size !== b.size) return true;
  if (a.mtime != null && b.mtime != null && a.mtime !== b.mtime) return true;
  if (a.hash != null && b.hash != null && a.hash !== b.hash) return true;
  return false;
}

export interface WatchHandle {
  stop(): void;
}

/**
 * Polling watch (R39). Based on setInterval, common to browser and node.
 * Requests the hash too every 10th time, to catch content changes even on backends without mtime.
 */
export function watchFile(
  port: FilePort,
  onChange: (v: FileVersion) => void,
  opts: { intervalMs?: number } = {},
): WatchHandle {
  const interval = Math.min(2000, Math.max(300, opts.intervalMs ?? 700));
  let last: FileVersion | undefined;
  let tick = 0;
  let stopped = false;

  const timer = setInterval(async () => {
    if (stopped) return;
    tick++;
    try {
      const v = await port.stat({ withHash: tick % 10 === 0 });
      if (last && versionChanged(last, v)) onChange(v);
      last = v;
    } catch {
      /* transient errors while polling are ignored (retried on the next tick) */
    }
  }, interval);

  // seed the initial version
  port.stat().then((v) => {
    if (!stopped && !last) last = v;
  }).catch(() => {});

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
