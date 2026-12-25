/**
 * BOM preservation (backlog #45): the port's decoding and the pipeline after it.
 *
 * This item had been postponed because "the only way to verify it is a manual Chromium smoke test"
 * (FSAA cannot be driven by Playwright, OPFS is browser-only). But **the defect was not in the port
 * but in a single decoding line**: pulled out into `readBlobText`, it can be verified headlessly with
 * a real `Blob` (`Blob` is global since Node 18). The only manual check left is the wiring, that
 * "the port uses this function".
 */
import { describe, expect, it } from "vitest";
import { validate } from "@archflow/core";
import { readBlobText, byteLength, hashContent } from "./fileport.js";
import { MemoryFilePort } from "./memory-fileport.js";
import { parseDocument, roundtrip, applyOpsToSource } from "./document.js";
import { detectEol, readEolInfo } from "./eol.js";

const BOM = "﻿";
const DOC = `version: 1
meta: {title: bom}
nodes:
  - {id: a, label: A}
  - {id: b, label: B}
`;
const blobOf = (s: string): Blob => new Blob([new TextEncoder().encode(s)]);

describe("readBlobText: port decoding", () => {
  it("keeps the leading BOM, which `Blob.text()` strips", async () => {
    const src = BOM + DOC;
    const blob = blobOf(src);
    // Premise: the bytes have a BOM
    expect([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    // Reproduce the defect: the standard path strips the BOM
    expect((await blob.text()).startsWith(BOM)).toBe(false);
    // Our path keeps it
    expect(await readBlobText(blob)).toBe(src);
  });

  it("leaves a file without a BOM unchanged", async () => {
    expect(await readBlobText(blobOf(DOC))).toBe(DOC);
  });

  it("decodes multibyte characters and surrogates intact", async () => {
    const s = "한글 · 이모지 🚀 · combining é\n";
    expect(await readBlobText(blobOf(s))).toBe(s);
    expect(await readBlobText(blobOf(BOM + s))).toBe(BOM + s);
  });

  it("does not touch CRLF or CR either: EOL is not this function's concern", async () => {
    for (const eol of ["\r\n", "\r"]) {
      const s = BOM + DOC.replace(/\n/g, eol);
      expect(await readBlobText(blobOf(s)), JSON.stringify(eol)).toBe(s);
    }
  });

  it("empty file and BOM-only file", async () => {
    expect(await readBlobText(blobOf(""))).toBe("");
    expect(await readBlobText(blobOf(BOM))).toBe(BOM);
  });
});

describe("a BOM file passes through the pipeline", () => {
  const src = BOM + DOC;

  it("parses and validates cleanly: a BOM is legal at the head of a YAML stream", () => {
    const { data, doc: parsed } = parseDocument(src);
    expect(parsed.errors).toEqual([]);
    const { doc, diagnostics } = validate(data);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc).not.toBeNull();
  });

  it("is byte-identical through roundtrip and a patch with 0 ops", () => {
    expect(roundtrip(src)).toBe(src);
    expect(applyOpsToSource(src, [])).toBe(src);
  });

  it("does not affect EOL detection: a BOM is not a terminator", () => {
    expect(detectEol(src)).toBe("\n");
    expect(readEolInfo(src)).toEqual({ eol: "\n", mixed: false });
    const crlf = BOM + DOC.replace(/\n/g, "\r\n");
    expect(readEolInfo(crlf)).toEqual({ eol: "\r\n", mixed: false });
  });

  it("leaves the BOM untouched when patching", () => {
    const out = applyOpsToSource(src, [{ op: "node.add", parentId: null, node: { id: "c", label: "C" } }]);
    expect(out.startsWith(BOM)).toBe(true);
    expect(out).toContain("id: c");
  });

  it("computes size and hash with the BOM included, so version comparison reflects the actual bytes", () => {
    expect(byteLength(src)).toBe(byteLength(DOC) + 3); // BOM = 3 bytes
    expect(hashContent(src)).not.toBe(hashContent(DOC));
  });

  it("round-trips byte for byte through the port", async () => {
    const port = new MemoryFilePort("t.arch.yaml", src);
    expect((await port.read()).content).toBe(src);
    await port.write(src);
    expect((await port.read()).content).toBe(src);
  });
});
