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
  it("문서 정의가 없으면 내장 4종만", () => {
    expect(variantOptions({ version: 1, nodes: [] })).toEqual(["default", "container", "band", "external"]);
  });

  it("null·undefined 도 내장 4종", () => {
    expect(variantOptions(null)).toEqual(["default", "container", "band", "external"]);
    expect(variantOptions(undefined)).toEqual(["default", "container", "band", "external"]);
  });

  it("문서 정의 variant 를 포함하고 내장과 겹쳐도 중복이 없다", () => {
    const opts = variantOptions({
      version: 1,
      nodes: [],
      variants: { service: {}, container: { fill: "#fff" } },
    });
    expect(opts).toContain("service");
    expect(opts.filter((v) => v === "container")).toHaveLength(1);
    expect(new Set(opts).size).toBe(opts.length);
  });

  it("platform 픽스처의 모든 노드 variant 가 후보 집합 안에 있다 (E204 예방)", () => {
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

describe("아이콘 3상태", () => {
  // resolve 는 `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? n.id : undefined)`.
  // `??` 는 빈 문자열을 통과시키므로 빈 문자열만이 variant·autoById 를 모두 이긴다.
  it("필드 없음 = 자동, 빈 문자열 = 없음, 그 외 = 지정", () => {
    expect(iconChoiceOf(undefined)).toBe("auto");
    expect(iconChoiceOf("")).toBe("none");
    expect(iconChoiceOf("aws/rds")).toBe("key");
  });

  it("의도 → 커밋값: 자동은 필드 삭제(undefined), 없음은 빈 문자열", () => {
    expect(iconValueFor("auto", "aws/rds")).toBeUndefined();
    expect(iconValueFor("none", "aws/rds")).toBe("");
    expect(iconValueFor("key", "aws/rds")).toBe("aws/rds");
  });

  it("왕복: 커밋값을 다시 읽으면 같은 의도가 나온다", () => {
    for (const choice of ["auto", "none", "key"] as const) {
      expect(iconChoiceOf(iconValueFor(choice, "docker"))).toBe(choice);
    }
  });
});

describe("ICON_KEYS · NEUTRAL_ICON", () => {
  it("freeze 되어 소비자가 오염시킬 수 없다", () => {
    expect(Object.isFrozen(ICON_KEYS)).toBe(true);
    expect(() => (ICON_KEYS as string[]).push("x")).toThrow();
  });

  it("픽스처가 쓰는 아이콘 키가 팩에 등록돼 있다", () => {
    for (const key of ["aws/rds", "aws/lambda", "docker", "nginx"]) {
      expect(ICON_KEYS).toContain(key);
    }
  });

  // 알파벳 첫 키는 벤더 로고(anthropic)라 폴백으로 쓰면 오클릭이 무관한 로고를 심는다.
  it("중립 폴백은 도형이고 벤더 로고가 아니다", () => {
    expect(NEUTRAL_ICON).toBe("circle");
    expect(ICON_KEYS).toContain(NEUTRAL_ICON);
    expect(NEUTRAL_ICON).not.toBe(ICON_KEYS[0]);
  });
});

describe("explicitIconSeed", () => {
  it("문서 값이 있으면 그것을 쓴다", () => {
    expect(explicitIconSeed("rds", "aws/rds")).toBe("rds");
  });

  it("문서 값이 없으면 실효 키를 명시화한다 (전환이 시각적 no-op)", () => {
    expect(explicitIconSeed(undefined, "nginx")).toBe("nginx");
    expect(explicitIconSeed(undefined, "docker")).toBe("docker");
  });

  it("실효 키가 팩에 없으면 중립 도형으로 폴백한다", () => {
    expect(explicitIconSeed(undefined, "payment-api")).toBe(NEUTRAL_ICON);
    expect(explicitIconSeed(undefined, undefined)).toBe(NEUTRAL_ICON);
  });
});

describe("iconOptions", () => {
  it("팩 키 + 문서 별칭 합집합", () => {
    const opts = iconOptions(fixtureDoc, undefined);
    expect(opts).toContain("aws/rds"); // 팩
    expect(opts).toContain("rds"); // 픽스처 별칭
    expect(new Set(opts).size).toBe(opts.length);
  });

  it("문서에 쓰인 현재 값(미등록 포함)을 잃지 않는다", () => {
    expect(iconOptions(null, "made-up-key")).toContain("made-up-key");
  });
});

describe("variantSelectOptions", () => {
  it("집합 밖 현재값도 포함해 select 가 값을 잃지 않는다", () => {
    const opts = variantSelectOptions({ version: 1, nodes: [] }, "오타variant");
    expect(opts).toContain("오타variant");
    expect(opts[0]).toBe("default");
  });

  it("집합 안 값은 중복으로 넣지 않는다", () => {
    const opts = variantSelectOptions({ version: 1, nodes: [] }, "external");
    expect(opts.filter((v) => v === "external")).toHaveLength(1);
  });
});
