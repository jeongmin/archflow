import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type ArchDoc } from "@archflow/core";
import { parseDocument } from "@archflow/io";
import {
  ICON_KEYS,
  NEUTRAL_ICON,
  explicitIconSeed,
  iconChoiceOf,
  iconOptions,
  iconValueFor,
  variantOptions,
  variantSelectOptions,
} from "./inspectorOptions.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");
const fixtureDoc = validate(parseDocument(fixture).data).doc as ArchDoc;

describe("variantOptions", () => {
  it("only the 6 built-ins without document definitions", () => {
    expect(variantOptions({ version: 1, nodes: [] })).toEqual(["default", "container", "band", "external", "storage", "decision"]);
  });

  it("null and undefined also give the 6 built-ins", () => {
    expect(variantOptions(null)).toEqual(["default", "container", "band", "external", "storage", "decision"]);
    expect(variantOptions(undefined)).toEqual(["default", "container", "band", "external", "storage", "decision"]);
  });

  it("includes document-defined variants without duplicates even when they overlap built-ins", () => {
    const opts = variantOptions({
      version: 1,
      nodes: [],
      variants: { service: {}, container: { fill: "#fff" } },
    });
    expect(opts).toContain("service");
    expect(opts.filter((v) => v === "container")).toHaveLength(1);
    expect(new Set(opts).size).toBe(opts.length);
  });

  it("every node variant of the platform fixture is within the candidate set (prevents E204)", () => {
    const opts = new Set(variantOptions(fixtureDoc));
    const used: string[] = [];
    const walk = (ns: ArchDoc["nodes"]) => {
      for (const n of ns) {
        if (n.variant) used.push(n.variant);
        if (n.children) walk(n.children);
      }
    };
    walk(fixtureDoc.nodes);
    expect(used.length).toBeGreaterThan(0);
    for (const v of used) expect(opts.has(v)).toBe(true);
  });
});

describe("the three icon states", () => {
  // `resolve` does `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? n.id : undefined)`.
  // `??` lets the empty string through, so only the empty string beats both variant and autoById.
  it("no field = auto, empty string = none, anything else = custom", () => {
    expect(iconChoiceOf(undefined)).toBe("auto");
    expect(iconChoiceOf("")).toBe("none");
    expect(iconChoiceOf("aws/rds")).toBe("key");
  });

  it("intent → committed value: auto deletes the field (undefined), none is the empty string", () => {
    expect(iconValueFor("auto", "aws/rds")).toBeUndefined();
    expect(iconValueFor("none", "aws/rds")).toBe("");
    expect(iconValueFor("key", "aws/rds")).toBe("aws/rds");
  });

  it("round trip: reading the committed value back gives the same intent", () => {
    for (const choice of ["auto", "none", "key"] as const) {
      expect(iconChoiceOf(iconValueFor(choice, "docker"))).toBe(choice);
    }
  });
});

describe("ICON_KEYS · NEUTRAL_ICON", () => {
  it("is frozen so consumers cannot pollute it", () => {
    expect(Object.isFrozen(ICON_KEYS)).toBe(true);
    expect(() => (ICON_KEYS as string[]).push("x")).toThrow();
  });

  it("the icon keys the fixture uses are registered in the pack", () => {
    for (const key of ["aws/rds", "aws/lambda", "docker", "nginx"]) {
      expect(ICON_KEYS).toContain(key);
    }
  });

  // The first key alphabetically is a vendor logo (anthropic): as a fallback, a misclick plants it.
  it("the neutral fallback is a shape, not a vendor logo", () => {
    expect(NEUTRAL_ICON).toBe("circle");
    expect(ICON_KEYS).toContain(NEUTRAL_ICON);
    expect(NEUTRAL_ICON).not.toBe(ICON_KEYS[0]);
  });
});

describe("explicitIconSeed", () => {
  it("uses the document value when there is one", () => {
    expect(explicitIconSeed("rds", "aws/rds")).toBe("rds");
  });

  it("makes the effective key explicit without a document value (the switch is a visual no-op)", () => {
    expect(explicitIconSeed(undefined, "nginx")).toBe("nginx");
    expect(explicitIconSeed(undefined, "docker")).toBe("docker");
  });

  it("falls back to a neutral shape when the effective key is not in the pack", () => {
    expect(explicitIconSeed(undefined, "payment-api")).toBe(NEUTRAL_ICON);
    expect(explicitIconSeed(undefined, undefined)).toBe(NEUTRAL_ICON);
  });
});

describe("iconOptions", () => {
  it("union of pack keys and document aliases", () => {
    const opts = iconOptions(fixtureDoc, undefined);
    expect(opts).toContain("aws/rds"); // Pack
    expect(opts).toContain("rds"); // Fixture alias
    expect(new Set(opts).size).toBe(opts.length);
  });

  it("does not lose the current value in the document (including unregistered ones)", () => {
    expect(iconOptions(null, "made-up-key")).toContain("made-up-key");
  });
});

describe("variantSelectOptions", () => {
  it("includes a current value outside the set, so the select does not lose it", () => {
    const opts = variantSelectOptions({ version: 1, nodes: [] }, "typo-variant");
    expect(opts).toContain("typo-variant");
    expect(opts[0]).toBe("default");
  });

  it("does not add a duplicate for a value inside the set", () => {
    const opts = variantSelectOptions({ version: 1, nodes: [] }, "external");
    expect(opts.filter((v) => v === "external")).toHaveLength(1);
  });
});
