import { describe, it, expect } from "vitest";
import { getIconSvg, getIconDataUri, iconKeys } from "./index.js";

describe("@archflow/icons registry", () => {
  it("the official AWS + simple-icons pack keys exist", () => {
    for (const k of ["aws/rds", "aws/lambda", "aws/apigw", "aws/bedrock", "docker", "nginx", "user"]) {
      expect(iconKeys()).toContain(k);
    }
  });
  it("AWS icons ship the original PNG only as a data URI (CC BY-ND, unmodified)", () => {
    const aws = iconKeys().filter((k) => k.startsWith("aws/"));
    expect(aws).toHaveLength(8);
    for (const k of aws) {
      expect(getIconDataUri(k)).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
      expect(getIconSvg(k)).toBeUndefined();
    }
  });
  it("a data URI is self-contained (base64, 0 external references)", () => {
    const uri = getIconDataUri("docker")!;
    expect(uri.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(uri).not.toMatch(/https?:\/\//);
  });
  it("only the icons drawn in dark ink have a variant for dark mode", () => {
    const changed = iconKeys().filter((k) => getIconDataUri(k, "dark") !== getIconDataUri(k));
    // Among the unchanged: the AWS icons (CC BY-ND) and the brand colors.
    expect(changed).toEqual(["anthropic", "user"]);
    const svg = (mode: "light" | "dark") => atob(getIconDataUri("user", mode)!.split(",")[1]!);
    expect(svg("light")).toBe(getIconSvg("user"));
    expect(svg("dark").replace(/#[0-9a-f]{6}/g, "#475569")).toBe(getIconSvg("user"));
    expect(svg("dark")).not.toContain("#475569");
  });
  it("an unregistered key is undefined", () => {
    expect(getIconDataUri("no-such-icon", "dark")).toBeUndefined();
    expect(getIconSvg("no-such-icon")).toBeUndefined();
    expect(getIconDataUri(undefined)).toBeUndefined();
  });
});
