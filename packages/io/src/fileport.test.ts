import { describe, it, expect } from "vitest";
import { MemoryFilePort } from "./memory-fileport.js";
import { versionChanged, hashContent, byteLength, watchFile } from "./fileport.js";

describe("MemoryFilePort", () => {
  it("read returns seeded content + version", async () => {
    const port = new MemoryFilePort("t.arch.yaml", "version: 1\n");
    const r = await port.read();
    expect(r.content).toBe("version: 1\n");
    expect(r.version.size).toBe(byteLength("version: 1\n"));
    expect(r.version.hash).toBe(hashContent("version: 1\n"));
  });

  it("write updates content and bumps mtime", async () => {
    const port = new MemoryFilePort("t.arch.yaml", "a");
    const v1 = await port.stat();
    await port.write("ab");
    const v2 = await port.stat();
    expect(v2.size).toBe(2);
    expect(versionChanged(v1, v2)).toBe(true);
  });

  it("stat withHash toggles hash presence", async () => {
    const port = new MemoryFilePort("t.arch.yaml", "x");
    expect((await port.stat()).hash).toBeUndefined();
    expect((await port.stat({ withHash: true })).hash).toBe(hashContent("x"));
  });
});

describe("versionChanged", () => {
  it("detects size / hash differences", () => {
    expect(versionChanged({ size: 1 }, { size: 2 })).toBe(true);
    expect(versionChanged({ size: 1, hash: "a" }, { size: 1, hash: "b" })).toBe(true);
    expect(versionChanged({ size: 1, mtime: 1 }, { size: 1, mtime: 1 })).toBe(false);
  });
});

describe("watchFile", () => {
  it("fires onChange after external write", async () => {
    const port = new MemoryFilePort("t.arch.yaml", "start");
    const seen: number[] = [];
    const h = watchFile(port, (v) => seen.push(v.size), { intervalMs: 300 });
    await new Promise((r) => setTimeout(r, 350)); // initial seed tick
    port.externalWrite("changed-content");
    await new Promise((r) => setTimeout(r, 400)); // change detection tick
    h.stop();
    expect(seen).toContain(byteLength("changed-content"));
  });
});
