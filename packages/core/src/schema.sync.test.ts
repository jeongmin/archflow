import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SCHEMA } from "./schema.js";

/**
 * Keeps the SCHEMA built into core (browser-safe SoT) and the root schema/archflow.schema.json
 * (derived, for the editor's $schema) from drifting. On a mismatch, regenerate the root file with
 * tooling/gen-schema.mjs.
 */
describe("schema drift guard", () => {
  it("core SCHEMA ≡ root archflow.schema.json", () => {
    const root = JSON.parse(readFileSync(new URL("../../../schema/archflow.schema.json", import.meta.url), "utf8"));
    expect(root).toEqual(SCHEMA);
  });
});
