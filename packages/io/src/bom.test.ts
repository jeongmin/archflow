/**
 * BOM 보존(백로그 #45) — 포트의 디코딩과 그 뒤 파이프라인.
 *
 * 이 항목은 "검증 수단이 수동 Chromium 스모크뿐" 이라 미뤄 뒀던 것이다(FSAA 는 Playwright 불가,
 * OPFS 는 브라우저 전용). 그런데 **결함은 포트가 아니라 디코딩 한 줄**에 있었다 — 그것을
 * `readBlobText` 로 빼내면 실제 `Blob` 으로 헤드리스 검증이 된다(Node 18+ 에 `Blob` 이 전역).
 * 남는 수동 확인은 "포트가 그 함수를 쓴다" 는 배선뿐이다.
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

describe("readBlobText — 포트 디코딩", () => {
  it("선두 BOM 을 지킨다 — `Blob.text()` 는 떼어 버린다", async () => {
    const src = BOM + DOC;
    const blob = blobOf(src);
    // 전제: 바이트에 BOM 이 있다
    expect([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    // 결함 재현 — 표준 경로는 BOM 을 뗀다
    expect((await blob.text()).startsWith(BOM)).toBe(false);
    // 우리 경로는 지킨다
    expect(await readBlobText(blob)).toBe(src);
  });

  it("BOM 이 없는 파일은 그대로", async () => {
    expect(await readBlobText(blobOf(DOC))).toBe(DOC);
  });

  it("멀티바이트·서로게이트를 온전히 디코딩한다", async () => {
    const s = "한글 · 이모지 🚀 · combining é\n";
    expect(await readBlobText(blobOf(s))).toBe(s);
    expect(await readBlobText(blobOf(BOM + s))).toBe(BOM + s);
  });

  it("CRLF·CR 도 손대지 않는다 — EOL 은 이 함수의 관심이 아니다", async () => {
    for (const eol of ["\r\n", "\r"]) {
      const s = BOM + DOC.replace(/\n/g, eol);
      expect(await readBlobText(blobOf(s)), JSON.stringify(eol)).toBe(s);
    }
  });

  it("빈 파일 · BOM 만 있는 파일", async () => {
    expect(await readBlobText(blobOf(""))).toBe("");
    expect(await readBlobText(blobOf(BOM))).toBe(BOM);
  });
});

describe("BOM 파일이 파이프라인을 통과한다", () => {
  const src = BOM + DOC;

  it("파스·검증이 깨끗하다 — BOM 은 YAML 스트림 선두에서 합법이다", () => {
    const { data, doc: parsed } = parseDocument(src);
    expect(parsed.errors).toEqual([]);
    const { doc, diagnostics } = validate(data);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc).not.toBeNull();
  });

  it("roundtrip 과 op 0개 패치가 바이트 동일하다", () => {
    expect(roundtrip(src)).toBe(src);
    expect(applyOpsToSource(src, [])).toBe(src);
  });

  it("EOL 판정에 영향이 없다 — BOM 은 종결자가 아니다", () => {
    expect(detectEol(src)).toBe("\n");
    expect(readEolInfo(src)).toEqual({ eol: "\n", mixed: false });
    const crlf = BOM + DOC.replace(/\n/g, "\r\n");
    expect(readEolInfo(crlf)).toEqual({ eol: "\r\n", mixed: false });
  });

  it("패치가 BOM 을 건드리지 않는다", () => {
    const out = applyOpsToSource(src, [{ op: "node.add", parentId: null, node: { id: "c", label: "C" } }]);
    expect(out.startsWith(BOM)).toBe(true);
    expect(out).toContain("id: c");
  });

  it("size·hash 가 BOM 을 포함해 계산된다 — 버전 비교가 실제 바이트를 반영한다", () => {
    expect(byteLength(src)).toBe(byteLength(DOC) + 3); // BOM = 3 바이트
    expect(hashContent(src)).not.toBe(hashContent(DOC));
  });

  it("포트 왕복이 바이트 동일하다", async () => {
    const port = new MemoryFilePort("t.arch.yaml", src);
    expect((await port.read()).content).toBe(src);
    await port.write(src);
    expect((await port.read()).content).toBe(src);
  });
});
