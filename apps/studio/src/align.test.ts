/**
 * 정렬 단축키 표 — §6:723. `panels.ts` 의 표 조회와 같은 함정 셋을 막는다.
 */
import { describe, expect, it } from "vitest";
import { alignForShortcut } from "./align.js";

describe("alignForShortcut", () => {
  it("여섯 정렬 + 두 분산", () => {
    expect(alignForShortcut("a", false)).toBe("left");
    expect(alignForShortcut("h", false)).toBe("hcenter");
    expect(alignForShortcut("d", false)).toBe("right");
    expect(alignForShortcut("w", false)).toBe("top");
    expect(alignForShortcut("v", false)).toBe("vcenter");
    expect(alignForShortcut("s", false)).toBe("bottom");
    expect(alignForShortcut("h", true)).toBe("distributeH");
    expect(alignForShortcut("v", true)).toBe("distributeV");
  });

  it("**macOS 의 Alt 특수문자**를 물리 키로 되돌린다 — Alt+A 는 `å` 로 온다", () => {
    expect(alignForShortcut("å", false, "KeyA")).toBe("left");
    expect(alignForShortcut("˙", false, "KeyH")).toBe("hcenter");
    expect(alignForShortcut("˙", true, "KeyH")).toBe("distributeH");
    expect(alignForShortcut("∑", false, "KeyW")).toBe("top");
  });

  it("한글 입력에서 자모가 와도 동작한다", () => {
    expect(alignForShortcut("ㅁ", false, "KeyA")).toBe("left");
  });

  it("Shift 가 조합을 **가린다** — 분기로 썼다면 여기서 틀린다", () => {
    // shift+h 는 hcenter 가 아니라 distributeH 다.
    expect(alignForShortcut("h", true)).not.toBe("hcenter");
  });

  it("표에 없는 키는 null", () => {
    expect(alignForShortcut("q", false)).toBeNull();
    expect(alignForShortcut("a", true)).toBeNull(); // shift+a 는 없다
  });

  it("**상속 멤버를 해석하지 않는다** — `panels.ts` 가 막은 그 구멍", () => {
    expect(alignForShortcut("constructor", false)).toBeNull();
    expect(alignForShortcut("toString", false)).toBeNull();
  });
});
