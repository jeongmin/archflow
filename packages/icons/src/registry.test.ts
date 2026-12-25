import { describe, it, expect } from "vitest";
import { getIconSvg, getIconDataUri, iconKeys } from "./index.js";

describe("@archflow/icons 레지스트리", () => {
  it("공식 AWS + simple-icons 팩 키가 존재", () => {
    for (const k of ["aws/rds", "aws/lambda", "aws/apigw", "aws/bedrock", "docker", "nginx", "user"]) {
      expect(iconKeys()).toContain(k);
    }
  });
  it("AWS 아이콘은 PNG 원본을 data URI 로만 싣는다 (CC BY-ND — 고치지 않는다)", () => {
    const aws = iconKeys().filter((k) => k.startsWith("aws/"));
    expect(aws).toHaveLength(8);
    for (const k of aws) {
      expect(getIconDataUri(k)).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
      expect(getIconSvg(k)).toBeUndefined();
    }
  });
  it("data URI 는 self-contained(base64, 외부참조 0)", () => {
    const uri = getIconDataUri("docker")!;
    expect(uri.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(uri).not.toMatch(/https?:\/\//);
  });
  it("미등록 키는 undefined", () => {
    expect(getIconSvg("no-such-icon")).toBeUndefined();
    expect(getIconDataUri(undefined)).toBeUndefined();
  });
});
