import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SCHEMA } from "./schema.js";

/**
 * core 의 내장 SCHEMA(브라우저 안전 SoT)와 루트 schema/archflow.schema.json(에디터 $schema 파생물)
 * 이 드리프트하지 않도록 강제. 불일치 시 tooling/gen-schema.mjs 로 루트를 재생성한다.
 */
describe("schema 드리프트 가드", () => {
  it("core SCHEMA ≡ 루트 archflow.schema.json", () => {
    const root = JSON.parse(readFileSync(new URL("../../../schema/archflow.schema.json", import.meta.url), "utf8"));
    expect(root).toEqual(SCHEMA);
  });
});
