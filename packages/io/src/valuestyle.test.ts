/**
 * 값 표기 보존(01-schema §10.1·§10.2 — 백로그 #50).
 *
 * 스키마가 `vec2`·`size` 에 표기를 둘 이상 허용하는데(`{x,y}` | `[x,y]`) 라이터는 JS 값의 모양만 보고
 * 썼다. 그래서 `position: [280, 20]` 로 적힌 노드를 **한 번 끌기만 해도** 표기가 맵으로 바뀌고,
 * 값만 바뀌어야 할 diff 에 구두점 변경이 섞였다(undo 로도 돌아오지 않는다). 이 파일이 그 계약을 잠근다.
 *
 * 지키는 것은 **컬렉션 종류**(시퀀스는 시퀀스로, 맵은 맵으로)와 **block/flow 스타일**이다. 후자가
 * #51 인데, 그것은 표기 취향이 아니라 **조용한 정보 손실**이었다 — 아래 `#51` 절의 머리 주석 참조.
 *
 * 아래 절반은 **가드** 테스트다. 표기를 지키려면 "이 객체가 좌표 쌍인가" 를 판정해야 하고, 그 판정이
 * 느슨하면 데이터가 사라진다(`{x,y,z}` 를 `[x,y]` 로 접으면 `z` 가 없어진다). mutant 스윕이 그 가드들이
 * 전부 무방비였음을 드러내서 추가했다 — 8개 중 1개만 검출됐다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import * as YAML from "yaml";
import type { DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

/** 노드 하나짜리 문서 — `lines` 가 그 노드의 본문이다. */
const doc = (lines: string[]): string =>
  ["version: 1", "nodes:", "  - id: a", "    label: A", ...lines.map((l) => `    ${l}`), "  - {id: b, label: B}", ""].join("\n");

const setA = (field: string, value: unknown): DocPatchOp => ({ op: "node.set", id: "a", field: field as never, value });

/** 그 필드가 적힌 줄들만. 표기 비교를 좁혀 본다. */
const fieldLines = (src: string, field: string): string[] => {
  const out: string[] = [];
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!new RegExp(`(^|[{,\\s])${field}:`).test(lines[i]!)) continue;
    out.push(lines[i]!);
    // 블록 값이면 이어지는 들여쓴 줄까지
    for (let j = i + 1; j < lines.length && /^\s{6,}(-|[a-z]+:)/.test(lines[j]!); j++) out.push(lines[j]!);
  }
  return out;
};

describe("position — 적혀 있던 컬렉션 종류를 지킨다", () => {
  it("시퀀스 단축 표기는 시퀀스로 나간다", () => {
    const out = applyOpsToSource(doc(["position: [280, 20]"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: [300, 40]"]);
  });

  it("맵 표기는 맵으로 나간다 — 반대 방향으로도 정규화하지 않는다", () => {
    const out = applyOpsToSource(doc(["position: {x: 280, y: 20}"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: {x: 300, y: 40}"]);
  });

  it("flow 맵 노드 안에서도 지킨다 — 픽스처가 쓰는 표기다", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: A, position: [40, 470], variant: external}\n";
    const out = applyOpsToSource(src, [setA("position", { x: 1, y: 2 })]);
    expect(out).toBe("version: 1\nnodes:\n  - {id: a, label: A, position: [1, 2], variant: external}\n");
  });

  it("줄끝 주석을 잃지 않는다", () => {
    const out = applyOpsToSource(doc(["position: [280, 20]   # 손으로 맞춘 값"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: [300, 40]   # 손으로 맞춘 값"]);
  });

  it("block 시퀀스는 block 시퀀스로 남는다 (#51)", () => {
    const out = applyOpsToSource(doc(["position:", "  - 280", "  - 20"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position:", "      - 300", "      - 40"]);
  });

  it("block 맵은 block 맵으로 남는다 (#51)", () => {
    const out = applyOpsToSource(doc(["position:", "  x: 280", "  y: 20"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position:", "      x: 300", "      y: 40"]);
  });

  it("**새로 추가**할 때는 지킬 원문이 없으므로 flow 맵이다 (§10.1)", () => {
    const out = applyOpsToSource(doc(["variant: external"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: {x: 300, y: 40}"]);
  });
});

describe("size — 같은 규칙 + `auto` 는 표기가 없다", () => {
  it("시퀀스는 시퀀스로", () => {
    const out = applyOpsToSource(doc(["size: [160, 84]"]), [setA("size", { w: 200, h: 100 })]);
    expect(fieldLines(out, "size")).toEqual(["    size: [200, 100]"]);
  });

  it("맵은 맵으로", () => {
    const out = applyOpsToSource(doc(["size: {w: 160, h: 84}"]), [setA("size", { w: 200, h: 100 })]);
    expect(fieldLines(out, "size")).toEqual(["    size: {w: 200, h: 100}"]);
  });

  it("`auto` 는 시퀀스로 표현할 수 없으므로 스칼라로 쓴다", () => {
    const out = applyOpsToSource(doc(["size: [160, 84]"]), [setA("size", "auto")]);
    expect(fieldLines(out, "size")).toEqual(["    size: auto"]);
  });

  it("`w/h` 쌍을 인정하지 않으면 size 단축 표기가 깨진다 — 그 회귀를 잡는다", () => {
    // x/y 만 인정하도록 되돌리면 위 첫 케이스가 `{w: 200, h: 100}` 이 된다.
    const out = applyOpsToSource(doc(["size: [160, 84]"]), [setA("size", { w: 200, h: 100 })]);
    expect(out).not.toContain("{w:");
  });
});

describe("waypoints — 표기가 **배열 안쪽**에 있다", () => {
  const edgeDoc = (wp: string): string =>
    [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A}",
      "  - {id: b, label: B}",
      "edges:",
      "  - from: a",
      "    to: b",
      `    waypoints: ${wp}`,
      "",
    ].join("\n");
  const setWp = (value: unknown): DocPatchOp => ({ op: "edge.set", id: "a->b~0", field: "waypoints" as never, value });

  it("항목이 단축 표기면 항목마다 지킨다", () => {
    const out = applyOpsToSource(edgeDoc("[[100, 200], [300, 400]]"), [
      setWp([
        { x: 110, y: 200 },
        { x: 300, y: 400 },
      ]),
    ]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [[110, 200], [300, 400]]"]);
  });

  it("항목이 맵이면 맵으로", () => {
    const out = applyOpsToSource(edgeDoc("[{x: 100, y: 200}]"), [setWp([{ x: 110, y: 200 }])]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [{x: 110, y: 200}]"]);
  });

  it("섞여 있으면 항목별로 각각 지킨다", () => {
    const out = applyOpsToSource(edgeDoc("[[100, 200], {x: 300, y: 400}]"), [
      setWp([
        { x: 110, y: 200 },
        { x: 300, y: 410 },
      ]),
    ]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [[110, 200], {x: 300, y: 410}]"]);
  });

  it("항목이 늘어나면 원문에 짝이 없는 항목은 기본 표기로 쓴다", () => {
    const out = applyOpsToSource(edgeDoc("[[100, 200]]"), [
      setWp([
        { x: 100, y: 200 },
        { x: 300, y: 400 },
      ]),
    ]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [[100, 200], {x: 300, y: 400}]"]);
  });
});

describe("가드 — 표기를 지키려는 판정이 데이터를 잃지 않는가", () => {
  it("키가 셋인 객체는 접지 않는다 — 접으면 세 번째 키가 사라진다", () => {
    const out = applyOpsToSource(doc(["meta: [1, 2]"]), [setA("meta", { x: 3, y: 4, z: 5 })]);
    // 배열로 접혔다면 z 가 없어진다
    expect(out).toContain("z: 5");
    // `parseDocument` 의 `data` 는 `unknown` 이다 — 재파싱해서 값이 살아 있는지 확인한다.
    const data = parseDocument(out).data as { nodes?: { meta?: unknown }[] };
    expect(data.nodes?.[0]?.meta).toEqual({ x: 3, y: 4, z: 5 });
  });

  it("좌표 쌍이 아닌 객체는 접지 않는다", () => {
    const out = applyOpsToSource(doc(["meta: [1, 2]"]), [setA("meta", { a: 1, b: 2 })]);
    expect(fieldLines(out, "meta")).toEqual(["    meta: {a: 1, b: 2}"]);
  });

  it("비유한 수는 접지 않는다 — `[NaN, 1]` 은 스키마의 number 가 아니다", () => {
    const out = applyOpsToSource(doc(["position: [280, 20]"]), [setA("position", { x: Number.NaN, y: 1 })]);
    expect(out).not.toContain("NaN");
    expect(fieldLines(out, "position")).toEqual(["    position: {x: null, y: 1}"]);
  });

  it("2원소가 아닌 시퀀스에는 배열 표기를 적용하지 않는다", () => {
    const out = applyOpsToSource(doc(["meta: [1, 2, 3]"]), [setA("meta", { x: 9, y: 8 })]);
    expect(fieldLines(out, "meta")).toEqual(["    meta: {x: 9, y: 8}"]);
  });

  it("숫자가 아닌 2원소 시퀀스에도 적용하지 않는다", () => {
    const out = applyOpsToSource(doc(["tags: [svc, ops]"]), [setA("tags", { x: 1, y: 2 })]);
    expect(fieldLines(out, "tags")).toEqual(["    tags: {x: 1, y: 2}"]);
  });
});

/**
 * #51 — 블록으로 적힌 값은 블록으로 남는다.
 *
 * **이 절이 유일한 안전망이다.** 잘못 쓴 블록은 재파싱이 못 잡는다(실측: 들여쓰기가 한 단 모자란
 * 본문은 `errors=0` 인데 `position: null` 이 되고 `x`/`y` 가 노드 레벨로 샌다) — 손상 가드도,
 * 스튜디오의 패치 후 재검증(코어 메모리 문서를 본다)도 침묵한다. 그래서 **바이트를 단정**한다.
 *
 * 절반은 "블록을 지킨다" 가 아니라 **"키 줄을 안 건드린다"** 를 본다. 그것이 #51 의 실체였다 —
 * 옛 경로는 콜론 직후부터 갈아끼워서 값 앞의 줄끝 주석·앵커·태그를 **조용히 지웠다**(재파싱 오류
 * 0건). 같은 줄에 적힌 flow 값은 제자리 치환이라 멀쩡했으므로, 손실은 블록 값에서만 나는
 * 비대칭이었다.
 */
describe("#51 블록 표기 보존", () => {
  const setB = (field: string, value: unknown): DocPatchOp => ({ op: "node.set", id: "a", field: field as never, value });
  const one = (body: string[]): string => ["version: 1", "nodes:", "  - id: a", ...body, ""].join("\n");

  it("들여쓰기 폭은 문서가 쓰던 값을 따른다 — 4칸은 4칸으로", () => {
    const src = one(["    position:", "        x: 280", "        y: 20", "    label: A"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "        x: 300", "        y: 40", "    label: A"]),
    );
  });

  it("키와 같은 열의 블록 시퀀스도 그 열에 남는다", () => {
    const src = one(["    position:", "    - 280", "    - 20", "    label: A"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "    - 300", "    - 40", "    label: A"]),
    );
  });

  it("키 줄끝 주석이 살아남는다 — 옛 경로는 이것을 조용히 지웠다", () => {
    const src = one(["    position: # 손으로 맞춘 값", "      x: 280", "      y: 20"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position: # 손으로 맞춘 값", "      x: 300", "      y: 40"]),
    );
  });

  it("앵커가 살아남는다 — 지우면 그것을 가리키던 별칭이 죽는다", () => {
    const src = one(["    position: &p", "      x: 280", "      y: 20"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position: &p", "      x: 300", "      y: 40"]),
    );
  });

  it("태그가 살아남는다", () => {
    const src = one(["    position: !!map", "      x: 280", "      y: 20"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position: !!map", "      x: 300", "      y: 40"]),
    );
  });

  it("값과 **같은 열**의 뒤따르는 주석이 살아남는다 — 종료는 `valR[1]` 이다", () => {
    // 이 주석은 값 range 의 `r1..r2` 에 있다(실측 `[48, 64, 84]`). 끝을 `r2` 로 잡으면 새로 죽는다.
    const src = one(["    position:", "      x: 280", "      y: 20", "      # 값 뒤 주석", "    label: A"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "      x: 300", "      y: 40", "      # 값 뒤 주석", "    label: A"]),
    );
  });

  it("중첩 맵의 들여쓰기 폭도 문서를 따른다 — 안쪽까지 4칸", () => {
    const src = one(["    meta:", "        inner:", "            k: 1", "    label: A"]);
    expect(applyOpsToSource(src, [setB("meta", { inner: { k: 2 } })])).toBe(
      one(["    meta:", "        inner:", "            k: 2", "    label: A"]),
    );
  });

  it("시퀀스 항목 본문은 문서 폭이 아니라 `- ` 의 2칸을 쓴다", () => {
    // 맵은 4칸을 내려가지만 시퀀스 항목은 dash 가 정확히 2칸을 먹으므로 구조적으로 +2 다.
    const src = one(["    meta:", "        - - 1", "          - 2", "    label: A"]);
    expect(applyOpsToSource(src, [setB("meta", [[9, 8]])])).toBe(
      one(["    meta:", "        - - 9", "          - 8", "    label: A"]),
    );
  });

  it("빈 맵은 블록으로 쓰지 않는다 — `meta:` 만 남기면 `null` 이 된다", () => {
    const src = one(["    meta:", "      k: 1", "    label: A"]);
    expect(applyOpsToSource(src, [setB("meta", {})])).toBe(one(["    meta: {}", "    label: A"]));
  });

  it("파일 끝에 개행이 없으면 만들지 않는다", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    position:\n      x: 280\n      y: 20";
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      "version: 1\nnodes:\n  - id: a\n    position:\n      x: 300\n      y: 40",
    );
  });

  it("CRLF 문서는 새 줄도 CRLF 로 쓴다 (R32)", () => {
    const src = "version: 1\r\nnodes:\r\n  - id: a\r\n    position:\r\n      x: 280\r\n      y: 20\r\n    label: A\r\n";
    const out = applyOpsToSource(src, [setB("position", { x: 300, y: 40 })]);
    expect(out).toBe("version: 1\r\nnodes:\r\n  - id: a\r\n    position:\r\n      x: 300\r\n      y: 40\r\n    label: A\r\n");
    expect(out.split("\n").filter((l) => l.length > 0 && !l.endsWith("\r"))).toEqual([]);
  });

  it("waypoints 는 바깥 블록과 **안쪽 표기를 각각** 지킨다", () => {
    const base = (wp: string[]) =>
      ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - from: a", "    to: b", "    waypoints:", ...wp, ""].join("\n");
    const set: DocPatchOp = { op: "edge.set", id: "a->b~0", field: "waypoints" as never, value: [[10, 20], [30, 40]] };
    expect(applyOpsToSource(base(["      - [100, 200]", "      - [300, 400]"]), [set])).toBe(
      base(["      - [10, 20]", "      - [30, 40]"]),
    );
    expect(applyOpsToSource(base(["      - - 100", "        - 200", "      - - 300", "        - 400"]), [set])).toBe(
      base(["      - - 10", "        - 20", "      - - 30", "        - 40"]),
    );
  });

  it("원문보다 항목이 늘면 새 항목은 flow 로 나간다 — 지킬 표기가 없다", () => {
    const base = (wp: string[]) =>
      ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - from: a", "    to: b", "    waypoints:", ...wp, ""].join("\n");
    const out = applyOpsToSource(base(["      - [100, 200]"]), [
      { op: "edge.set", id: "a->b~0", field: "waypoints" as never, value: [[10, 20], [30, 40], [50, 60]] },
    ]);
    expect(out).toBe(base(["      - [10, 20]", "      - [30, 40]", "      - [50, 60]"]));
  });

  it("종류가 바뀌면 블록을 못 지킨다 — flow 로 떨어진다", () => {
    const src = one(["    size:", "      w: 160", "      h: 84"]);
    expect(applyOpsToSource(src, [setB("size", "auto")])).toBe(one(["    size: auto"]));
  });

  it("블록 **스칼라**는 블록 분기에 들어가지 않는다 — range 가 키 줄에서 시작한다", () => {
    const src = one(["    label: |-", "      두 줄", "      라벨"]);
    // 한글·공백은 이제 인용 없이 나간다(#84) — 여기서 보는 것은 블록 스칼라가 한 줄로 접히는 것이다.
    expect(applyOpsToSource(src, [setB("label", "새 라벨")])).toBe(one(["    label: 새 라벨"]));
  });

  it("별칭 자리는 블록으로 쓰지 않는다 — 값이 키 줄에 있어 넣으면 깨진다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    position: &p",
      "      x: 1",
      "      y: 2",
      "  - id: b",
      "    position: *p",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [{ op: "node.set", id: "b", field: "position" as never, value: { x: 9, y: 9 } }]);
    expect(out).toContain("    position: {x: 9, y: 9}\n");
    expect(YAML.parseDocument(out).errors).toHaveLength(0);
  });

  it("빈 컬렉션은 블록으로 쓰지 않는다 — `tags:` 만 남기면 `[]` 가 아니라 `null` 이 된다", () => {
    const src = one(["    tags:", "      - svc", "      - ops"]);
    const out = applyOpsToSource(src, [setB("tags", [])]);
    expect(out).toBe(one(["    tags: []"]));
    expect((parseDocument(out).data as { nodes: { tags: unknown }[] }).nodes[0]!.tags).toEqual([]);
  });

  it("원문 **키 순서**는 지키지 않는다 — 값이 준 순서로 나간다(flow 도 원래 그랬다)", () => {
    const block = one(["    position:", "      y: 20", "      x: 280"]);
    expect(applyOpsToSource(block, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "      x: 300", "      y: 40"]),
    );
    // 대조군 — flow 에서도 같다. 블록은 그 사실을 여러 줄 diff 로 눈에 띄게 할 뿐 새 결함이 아니다.
    const flow = one(["    position: {y: 20, x: 280}"]);
    expect(applyOpsToSource(flow, [setB("position", { x: 300, y: 40 })])).toBe(one(["    position: {x: 300, y: 40}"]));
  });

  it("잘못 쓴 블록은 재파싱이 못 잡는다 — 그래서 이 절이 바이트를 단정한다", () => {
    // 들여쓰기가 한 단 모자란 본문. YAML 오류 0건인데 값이 완전히 달라진다.
    const broken = "version: 1\nnodes:\n  - id: a\n    position:\n    x: 9\n    y: 9\n    label: A\n";
    const d = YAML.parseDocument(broken);
    expect(d.errors).toHaveLength(0);
    expect(d.toJS()).toEqual({ version: 1, nodes: [{ id: "a", position: null, x: 9, y: 9, label: "A" }] });
  });
});

/**
 * #84 — **비ASCII·공백 문자열을 인용하지 않는다.**
 *
 * `isPlainSafe` 가 `/^[A-Za-z][A-Za-z0-9_-]*$/` 를 먼저 통과시켜서, YAML 이 허용하는 plain 스칼라보다
 * 훨씬 좁게 판정했다 — 실측: 픽스처가 인용 없이 적은 `label`/`sublabel`/`endpoint` **32개 중 25개**가
 * 그 규칙이면 인용된다. 출하된 라벨 편집(#66)이 한글 문서에서 매번 그 줄에 따옴표를 더하고 있었다.
 *
 * 이제 **그대로 썼다 다시 읽어 같은 문자열인지**만 본다. 자리는 **flow**(가장 엄격한 곳)로 묻는다 —
 * 같은 출력이 `key: …` 뒤에도 가고 `{…}` 안에도 가기 때문이고, 실측으로 flow 통과분은 block 도
 * 전부 통과한다.
 */
describe("#84 인용은 필요할 때만", () => {
  const label = (v: unknown) => applyOpsToSource(doc(["variant: external"]), [setA("label", v)]);

  it("한글·공백·괄호·슬래시는 인용하지 않는다 — 픽스처가 쓰는 표기들이다", () => {
    for (const v of ["리버스 프록시", "AWS 운영망", "앱 서버 (EC2)", "/auth/session", "サーバー", "핵심 ⚡"]) {
      expect(fieldLines(label(v), "label"), v).toEqual([`    label: ${v}`, "  - {id: b, label: B}"]);
    }
  });

  it("다시 읽으면 같은 문자열이다 — 인용을 뺀 것이 손실이 아니다", () => {
    for (const v of ["리버스 프록시", "앱 서버 (EC2)", "/auth/session", "a:b", "a#b"]) {
      const data = parseDocument(label(v)).data as { nodes: { label: unknown }[] };
      expect(data.nodes[0]!.label, v).toBe(v);
    }
  });

  it("**깨지는 것은 여전히 인용한다** — 파서에게 물어본 결과다", () => {
    const evil = ["a: b", "a #b", "- a", "? a", '"a', "a ", "true", "12", "", "a, b", "a [b]", "a {b}"];
    for (const v of [...evil, "a}, injected: 1", "&anchor", "*alias", "!!str x", "줄1\n줄2"]) {
      const out = label(v);
      expect(YAML.parseDocument(out).errors, v).toEqual([]);
      const data = parseDocument(out).data as { nodes: { label: unknown }[] };
      expect(data.nodes[0]!.label, v).toBe(v); // 값이 그대로 살아 있다
    }
  });

  it("flow 구분자를 품은 문자열은 **flow 안에서도** 안전하다 — 그래서 flow 로 판정한다", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: X}\n";
    for (const v of ["a, b", "a [b]", "a {b}"]) {
      const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label" as never, value: v }]);
      expect(YAML.parseDocument(out).errors, v).toEqual([]);
      const data = parseDocument(out).data as { nodes: { label: unknown }[] };
      expect(data.nodes[0]!.label, v).toBe(v);
    }
  });

  it("키도 같은 판정을 쓴다 — 한글 키는 plain, 구분자 있는 키는 인용", () => {
    const out = applyOpsToSource(doc(["variant: external"]), [
      setA("meta", { "한글키": 1, "a,b": 2, "a b": 3, "a:b": 4, "a#b": 5, "a: b": 6 }),
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("한글키: 1");
    expect(out).toContain('"a,b": 2');
    expect(out).toContain("a b: 3");
    expect(out).toContain("a:b: 4");
    expect(out).toContain("a#b: 5");
    expect(out).toContain('"a: b": 6');
    const data = parseDocument(out).data as { nodes: { meta: Record<string, number> }[] };
    expect(data.nodes[0]!.meta).toEqual({ "한글키": 1, "a,b": 2, "a b": 3, "a:b": 4, "a#b": 5, "a: b": 6 });
  });

  it("블록 표기 안의 값에도 적용된다 (#51 경로)", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    meta:", "      k: 옛값", ""].join("\n");
    const out = applyOpsToSource(src, [setA("meta", { k: "새 값" })]);
    expect(out).toBe(["version: 1", "nodes:", "  - id: a", "    meta:", "      k: 새 값", ""].join("\n"));
  });
});

describe("픽스처 전체에서 값 diff 가 값만 바꾼다", () => {
  it("단축 표기 노드를 옮기면 **그 줄의 숫자 둘만** 달라진다", () => {
    const out = applyOpsToSource(fixture, [{ op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } }]);
    const a = fixture.split("\n");
    const b = out.split("\n");
    expect(b.length).toBe(a.length);
    const changed = a.map((l, i) => (l === b[i] ? -1 : i)).filter((i) => i >= 0);
    expect(changed).toHaveLength(1);
    const [before, after] = [a[changed[0]!]!, b[changed[0]!]!];
    // 구두점은 그대로, 숫자만 바뀐다
    expect(after.replace(/\d+/g, "#")).toBe(before.replace(/\d+/g, "#"));
    expect(after).toContain("[300, 40]");
  });

  it("건드리지 않은 다른 단축 표기 노드는 완전히 불변", () => {
    const out = applyOpsToSource(fixture, [{ op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } }]);
    expect(out).toContain("position: [40, 470]"); // user
    expect(out).toContain("position: [210, 470]"); // vpn
  });
});

/**
 * **폭 0 값 + 줄끝 주석** — 값이 없는 키(`label:`)에 줄끝 주석이 붙어 있으면 파서가 주는 null 값의
 * range 시작이 `#` 위치라, 값 치환이 콜론과 `#` 사이 공백을 먹어 **주석이 값 안으로 흡수**됐다
 * (백로그 #11 조사에서 실측). YAML 오류 0건 · 손상 가드 통과 · `core.applyOps` 와 의미 분기 —
 * 조용한 값 오염이라 이 가드가 유일한 검출기다.
 */
describe("폭 0 값의 줄끝 주석 (#11)", () => {
  const set = (src: string, field: string, value: unknown) =>
    applyOpsToSource(src, [{ op: "node.set", id: "a", field: field as never, value } as DocPatchOp]);

  it("문자열 값이 주석을 흡수하지 않는다", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    label: # todo\n";
    const out = set(src, "label", "L");
    expect(out).toBe("version: 1\nnodes:\n  - id: a\n    label: L # todo\n");
    expect((YAML.parse(out) as { nodes: { label: string }[] }).nodes[0]!.label).toBe("L");
  });

  it("수·불린도 같다 — 흡수되면 타입까지 바뀐다(E104)", () => {
    const z = set("version: 1\nnodes:\n  - id: a\n    z: # 나중에\n", "z", 5);
    expect((YAML.parse(z) as { nodes: { z: number }[] }).nodes[0]!.z).toBe(5);
    const c = set("version: 1\nnodes:\n  - id: a\n    collapsed: # 주석\n", "collapsed", true);
    expect((YAML.parse(c) as { nodes: { collapsed: boolean }[] }).nodes[0]!.collapsed).toBe(true);
  });

  it("flow 컬렉션 값도 같다 — 예전에는 MISSING_CHAR 로 손상 가드가 막았다", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    position: # 주석\n";
    const out = set(src, "position", { x: 1, y: 2 });
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("# 주석");
  });

  it("주석 없는 값 없는 키는 예전과 바이트가 같다", () => {
    expect(set("version: 1\nnodes:\n  - id: a\n    label:\n", "label", "L"))
      .toBe("version: 1\nnodes:\n  - id: a\n    label: L\n");
    // `~`(명시적 null)은 폭이 있으므로 제자리 치환 경로 그대로다
    expect(set("version: 1\nnodes:\n  - id: a\n    label: ~\n", "label", "L"))
      .toBe("version: 1\nnodes:\n  - id: a\n    label: L\n");
  });

  it("엣지 필드도 같다 — 강등되지 않는 엣지에서", () => {
    // `waypoints` 가 있어 EdgeString 으로 강등되지 않는다. 강등되는 엣지는 항목을 통째로 다시
    // 쓰면서 주석을 지우는데, 그것은 §10.1 의 "무손실 왕복이 확인될 때만" 조건과 별건이다.
    const src =
      "version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - from: a\n    to: b\n    waypoints: [[1, 2]]\n    label: # 주석\n";
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "a->b~0", field: "label", value: "L" }]);
    expect(out).toContain("label: L # 주석");
  });
});

/**
 * 빈 **맵**에 키를 추가하는 경로 — ADR 0003 이 "빈 시퀀스는 고쳤지만 빈 맵은 검증하지 않았다" 로
 * 남긴 자리다(백로그 #11). 실측 결과 **결함이 없다**: 중첩 맵에 키를 삽입하는 op 자체가 없고
 * (`NodeField`/`EdgeField` 는 평면이라 `node.set style` 은 맵 값을 통째로 치환한다), 빈 flow 맵
 * 치환도 정상이다. 결함이 아니라 확인이 없었을 뿐이므로 확인을 테스트로 남긴다.
 */
describe("빈 맵에 값 넣기 (#11 — 결함 없음 확인)", () => {
  const cases: [string, string, string, unknown, string][] = [
    ["중첩 빈 flow 맵", "version: 1\nnodes: [{id: a, style: {}}]\n", "style", { fill: "#eee" },
      'version: 1\nnodes: [{id: a, style: {fill: "#eee"}}]\n'],
    ["block 노드의 빈 맵", "version: 1\nnodes:\n  - id: a\n    layout: {}\n", "layout", { mode: "grid" },
      "version: 1\nnodes:\n  - id: a\n    layout: {mode: grid}\n"],
    ["빈 맵 + 줄끝 주석", "version: 1\nnodes:\n  - id: a\n    style: {} # 나중에\n", "style", { fill: "#eee" },
      'version: 1\nnodes:\n  - id: a\n    style: {fill: "#eee"} # 나중에\n'],
    // 여러 줄 빈 flow 맵 — 닫는 `}` 는 부모보다 들여써야 유효하다(컬럼 0 이면 입력 자체가
    // BAD_INDENT 다. 그 경우 손상 가드는 **기존 오류**로 보아 패치를 탓하지 않는다 — 옳다).
    ["여러 줄 빈 맵", "version: 1\nnodes:\n  - id: a\n    style: {\n      }\n", "style", { fill: "#eee" },
      'version: 1\nnodes:\n  - id: a\n    style: {fill: "#eee"}\n'],
  ];
  for (const [name, src, field, value, want] of cases) {
    it(name, () => {
      const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: field as never, value } as DocPatchOp]);
      expect(YAML.parseDocument(out).errors).toEqual([]);
      expect(out).toBe(want);
    });
  }

  it("컬렉션 자리의 빈 맵은 큰 소리로 거부한다", () => {
    expect(() => applyOpsToSource("version: 1\nnodes:\n  - id: a\n    children: {}\n",
      [{ op: "node.add", parentId: "a", node: { id: "c" } }])).toThrow(/is not a sequence/);
    expect(() => applyOpsToSource("version: 1\nnodes: {}\n",
      [{ op: "node.add", parentId: null, node: { id: "c" } }])).toThrow();
  });
});
