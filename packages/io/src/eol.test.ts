/**
 * EOL 감지·왕복(#32). CodeMirror 등가 검사는 여기 두지 않는다 — `@archflow/io` 의 의존은
 * `@archflow/core`·`yaml` 뿐이고 io 에 codemirror 를 끌어들일 이유가 없다. 그 검사는
 * `apps/studio/src/store/sourceEol.test.ts` 에 있다.
 */
import { describe, expect, it } from "vitest";
import { detectEol, restoreEol, toLf } from "./eol.js";

describe("detectEol", () => {
  it("순수 파일은 그 EOL 을 준다", () => {
    expect(detectEol("a\nb\nc")).toBe("\n");
    expect(detectEol("a\r\nb\r\nc")).toBe("\r\n");
    expect(detectEol("a\rb\rc")).toBe("\r");
  });

  it("종결자가 없으면 LF (기본값)", () => {
    expect(detectEol("")).toBe("\n");
    expect(detectEol("한 줄뿐")).toBe("\n");
  });

  it("비-LF 는 **과반**을 요구한다 — 동률이면 LF", () => {
    // CRLF 1 vs LF 1 → 과반 아님 → LF
    expect(detectEol("a\r\nb\nc")).toBe("\n");
    // CRLF 2 vs LF 1 → 과반 → CRLF
    expect(detectEol("a\r\nb\r\nc\nd")).toBe("\r\n");
    // CRLF 2 vs LF 1 + CR 1 → 2 > 2 아님 → LF
    expect(detectEol("a\r\nb\r\nc\nd\re")).toBe("\n");
  });

  it("cr 이 0이면 VS Code 규칙(crlf > lf ? CRLF : LF)과 같다", () => {
    expect(detectEol("a\r\nb\nc\nd")).toBe("\n"); // 1 vs 2
    expect(detectEol("a\r\nb\r\nc\nd")).toBe("\r\n"); // 2 vs 1
  });

  it("트레일링 종결자도 센다", () => {
    expect(detectEol("a\r\n")).toBe("\r\n");
  });
});

describe("toLf", () => {
  it("모든 종결자를 LF 로 접는다", () => {
    expect(toLf("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });

  it("멱등이다", () => {
    const once = toLf("a\r\nb\r\nc");
    expect(toLf(once)).toBe(once);
  });

  it("CR 이 없으면 같은 참조를 돌려준다 (흔한 경로 무비용)", () => {
    const s = "a\nb\nc";
    expect(toLf(s)).toBe(s);
  });
});

describe("restoreEol — P6 바이트 보존", () => {
  // 이 표가 P6 의 전부다: 순수 파일은 열고 저장하면 바이트가 같아야 한다.
  const PURE = [
    ["LF", "version: 1\nnodes:\n  - id: a\n"],
    ["CRLF", "version: 1\r\nnodes:\r\n  - id: a\r\n"],
    ["CR-only", "version: 1\rnodes:\r  - id: a\r"],
    ["트레일링 개행 없음(CRLF)", "version: 1\r\nnodes:\r\n  - id: a"],
    ["단일 행", "version: 1"],
    ["빈 문자열", ""],
  ] as const;

  for (const [name, raw] of PURE) {
    it(`왕복이 바이트 동일하다 — ${name}`, () => {
      expect(restoreEol(toLf(raw), detectEol(raw))).toBe(raw);
    });
  }

  it("BOM 은 오프셋·왕복에 영향이 없다 (그냥 앞의 한 글자다)", () => {
    const raw = "﻿version: 1\r\nnodes:\r\n";
    expect(restoreEol(toLf(raw), detectEol(raw))).toBe(raw);
  });

  it("eol 이 LF 면 원본 그대로", () => {
    const s = "a\nb";
    expect(restoreEol(s, "\n")).toBe(s);
  });

  // 유일한 의도된 P6 예외 — 혼합 파일은 지배 EOL 로 **치유**된다.
  it("혼합 파일은 지배 EOL 로 치유된다 (의도된 예외)", () => {
    const mixed = "a\r\nb\r\nc\nd\r\n"; // CRLF 3 vs LF 1 → 지배 CRLF
    expect(detectEol(mixed)).toBe("\r\n");
    const healed = restoreEol(toLf(mixed), "\r\n");
    expect(healed).not.toBe(mixed);
    expect(healed).toBe("a\r\nb\r\nc\r\nd\r\n");
    // 치유는 멱등이다 — 두 번 저장해도 더 변하지 않는다
    expect(restoreEol(toLf(healed), detectEol(healed))).toBe(healed);
  });
});
