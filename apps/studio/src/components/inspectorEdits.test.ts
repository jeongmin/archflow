/**
 * 커밋 계획 회귀 가드.
 *
 * 이 테이블이 지키는 것은 하나다 — **기본값을 필드 삭제로 표현하는 컨트롤에서, 이미 그 값인
 * 문서를 다시 골랐을 때 커밋이 나가지 않는다.** studio 에는 컴포넌트 테스트 인프라가 없어
 * (vitest environment: "node") UI 경로를 직접 못 돌리므로, 깨졌던 판단을 순수 함수로 끌어내 고정한다.
 */
import { describe, expect, it } from "vitest";
import type { RoutingMode, Size } from "@archflow/core";
import {
  asWritten,
  autoAsAbsent,
  blankAsAbsent,
  defaultAsAbsent,
  inheritAsAbsent,
  mergeInto,
  planCommit,
  sizeAsAbsent,
} from "./inspectorEdits.js";

describe("planCommit", () => {
  it("투영 후 값이 같으면 커밋하지 않는다", () => {
    // 문서에 필드가 없고 UI 도 기본값 — 가장 흔한 경우
    expect(planCommit(autoAsAbsent, undefined, "auto")).toBeNull();
    expect(planCommit(blankAsAbsent, undefined, "")).toBeNull();
    expect(planCommit(defaultAsAbsent, undefined, "default")).toBeNull();
  });

  it("문서가 기본값을 **명시**해 둔 경우도 no-op 이다 (투영을 한쪽만 하면 여기서 깨진다)", () => {
    // 재현: fromSide: auto 인 엣지에서 `자동` 을 다시 누르면 히스토리 1건 + redo 스택 소실
    expect(planCommit(autoAsAbsent, "auto", "auto")).toBeNull();
    // 재현: label: "" 인 노드에서 입력을 비운 채 커밋하면 필드가 삭제된다(라벨이 id 로 바뀐다)
    expect(planCommit(blankAsAbsent, "", "")).toBeNull();
    expect(planCommit(defaultAsAbsent, "default", "default")).toBeNull();
  });

  it("실제 값이 같으면 no-op 이다", () => {
    expect(planCommit(autoAsAbsent, "top", "top")).toBeNull();
    expect(planCommit(blankAsAbsent, "crm", "crm")).toBeNull();
    expect(planCommit(asWritten<string>, "aws/rds", "aws/rds")).toBeNull();
    expect(planCommit(asWritten<string>, undefined, undefined)).toBeNull();
  });

  it("다르면 **투영된** 값을 커밋한다 — 기본값은 필드 삭제로", () => {
    expect(planCommit(autoAsAbsent, "auto", "top")).toEqual({ value: "top" });
    expect(planCommit(autoAsAbsent, "top", "auto")).toEqual({ value: undefined });
    expect(planCommit(blankAsAbsent, undefined, "CRM")).toEqual({ value: "CRM" });
    expect(planCommit(blankAsAbsent, "CRM", "")).toEqual({ value: undefined });
    expect(planCommit(defaultAsAbsent, undefined, "service")).toEqual({ value: "service" });
    expect(planCommit(defaultAsAbsent, "service", "default")).toEqual({ value: undefined });
  });

  it("객체·배열은 구조로 비교한다 — `===` 면 매 커밋이 나간다", () => {
    // 같은 값의 다른 인스턴스 (size·position 편집이 매번 새 객체를 만든다)
    expect(planCommit(asWritten<Size>, { w: 120, h: 80 }, { w: 120, h: 80 })).toBeNull();
    // 키 순서가 달라도 같은 값이다 — YAML 표기 순서에 커밋이 좌우되면 안 된다
    expect(planCommit(asWritten<Size>, { h: 80, w: 120 }, { w: 120, h: 80 })).toBeNull();
    expect(planCommit(asWritten<string[]>, ["a", "b"], ["a", "b"])).toBeNull();
    // 순서가 다른 배열은 다른 값이다(tags 순서는 문서에 보이는 정보다)
    expect(planCommit(asWritten<string[]>, ["a", "b"], ["b", "a"])).toEqual({ value: ["b", "a"] });
    expect(planCommit(asWritten<Size>, { w: 120, h: 80 }, { w: 120, h: 90 })).toEqual({ value: { w: 120, h: 90 } });
  });

  it("size 는 문서 표기 3종을 한 도메인으로 접는다", () => {
    // `"auto"` 와 필드 부재는 resolve 에서 완전히 같은 뜻 — `자동` 재선택이 문서를 건드리면 안 된다
    expect(planCommit(sizeAsAbsent, "auto", "auto")).toBeNull();
    expect(planCommit(sizeAsAbsent, undefined, "auto")).toBeNull();
    // `[w,h]` 표기도 같은 값으로 접힌다 — 스키마는 허용하는데 타입은 모르는 표기다
    expect(planCommit(sizeAsAbsent, [120, 80], { w: 120, h: 80 })).toBeNull();
    // `지정` → `자동` 은 필드 삭제
    expect(planCommit(sizeAsAbsent, { w: 120, h: 80 }, "auto")).toEqual({ value: undefined });
    // 한 축만 바꿔도 객체 전체를 쓴다(node.set 은 최상위 키를 통째 교체한다)
    expect(planCommit(sizeAsAbsent, { w: 120, h: 80 }, { w: 200, h: 80 })).toEqual({ value: { w: 200, h: 80 } });
  });

  /**
   * `지정` 세그먼트는 **멱등**해야 한다. 시드를 렌더 rect 로 잡으면 rect 가 문서 값을 반영하지 않는
   * 상태에서 재클릭이 사용자 값을 덮어쓴다 — 접힌 컨테이너(rect = 160×84 축소 카드), stretch 로 늘어난
   * 축, 소수 size(rect 160.4 vs round 160)가 그 상태다. 그래서 `explicit ?? rendered` 로 시드한다.
   */
  it("이미 `지정` 인 노드에서 `지정` 재클릭은 문서 값을 덮어쓰지 않는다", () => {
    const doc = { w: 260, h: 84 };
    const collapsedRect = { w: 160, h: 84 }; // 접힌 카드 — 문서 값과 무관
    const seed = (explicit: Size | undefined, rendered: Size) => explicit ?? rendered;

    expect(planCommit(sizeAsAbsent, doc, seed(doc, collapsedRect))).toBeNull();
    // 소수 문서 값도 반올림된 rect 로 덮어쓰지 않는다
    const fractional = { w: 160.4, h: 84 };
    expect(planCommit(sizeAsAbsent, fractional, seed(fractional, { w: 160, h: 84 }))).toBeNull();
    // 반면 `자동` 상태에서는 rect 로 시드하는 것이 맞다(지금 보이는 크기를 명시화)
    expect(planCommit(sizeAsAbsent, undefined, seed(undefined, collapsedRect))).toEqual({ value: collapsedRect });
  });

  it("아이콘의 빈 문자열은 삭제로 접히지 않는다 — `없음` 이 `자동` 으로 붕괴하면 3상태가 무너진다", () => {
    // `자동`(필드 없음) → `없음`(억제): 빈 문자열을 그대로 써야 variant 아이콘·id 추론을 이긴다
    expect(planCommit(asWritten<string>, undefined, "")).toEqual({ value: "" });
    // `없음` → `자동`: 이때만 삭제다
    expect(planCommit(asWritten<string>, "", undefined)).toEqual({ value: undefined });
    // 같은 입력을 blankAsAbsent 로 다루면 두 전환이 모두 사라진다 — 투영 선택이 의미를 바꾼다
    expect(planCommit(blankAsAbsent, undefined, "")).toBeNull();
  });

  /**
   * `node.set` 은 최상위 키를 통째 교체한다 — 실측으로 `layout` 에 `{mode:"row"}` 를 쓰면 기존
   * `gap`·`padding` 이 소실되는 것을 확인했다. 컨트롤 하나가 자기 키만 보내도 형제 키가 살아남아야 한다.
   */
  it("mergeInto 는 형제 키를 보존한다", () => {
    expect(mergeInto({ mode: "row", gap: 20, padding: 12 }, { mode: "column" })).toEqual({
      mode: "column",
      gap: 20,
      padding: 12,
    });
    expect(mergeInto(undefined, { mode: "row" })).toEqual({ mode: "row" });
  });

  it("mergeInto 의 undefined 는 키 삭제다 (스프레드로는 표현할 수 없다)", () => {
    // align 을 기본값으로 되돌리는 조작 — 키가 undefined 로 남으면 소스에 `align: null` 이 나간다
    const merged = mergeInto({ mode: "row", align: "center" as const }, { align: undefined });
    expect(merged).toEqual({ mode: "row" });
    expect(merged && "align" in merged).toBe(false);
  });

  it("mergeInto 결과가 비면 필드 자체를 삭제한다", () => {
    expect(mergeInto({ align: "center" as const }, { align: undefined })).toBeUndefined();
    expect(mergeInto(undefined, {})).toBeUndefined();
  });

  it("병합 결과가 기존과 같으면 커밋하지 않는다", () => {
    const layout = { mode: "row" as const, gap: 20 };
    expect(planCommit(asWritten<typeof layout>, layout, mergeInto(layout, { mode: "row" }))).toBeNull();
    expect(planCommit(asWritten<typeof layout>, layout, mergeInto(layout, { gap: 24 }))).toEqual({
      value: { mode: "row", gap: 24 },
    });
  });
});

/**
 * 엣지 `routing` 기본값 복귀(백로그 #15) — 세그먼트 센티널 `"inherit"` 이 **필드 삭제**로 나가는가.
 *
 * 이것이 없던 동안 라우팅은 한 번 고르면 문서에 필드가 남고 kind 기본값으로 되돌릴 방법이 UI 에
 * 없었다(03-ux §8.2 가 미해결로 기록해 뒀다). 부착변의 `auto` 와 다른 이유는 `auto` 는 스키마에 있는
 * 실제 값이고 라우팅에는 그런 값이 없다는 것 — 부재만이 "kind 에 맡김" 이다.
 */
describe("inheritAsAbsent — 엣지 routing 기본값 복귀 (#15)", () => {
  it("`inherit` 은 필드 삭제로 나간다", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "straight", "inherit")).toEqual({ value: undefined });
  });

  it("실제 모드는 그대로 나간다", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "inherit", "bezier")).toEqual({ value: "bezier" });
    expect(planCommit(inheritAsAbsent<RoutingMode>, "orthogonal", "straight")).toEqual({ value: "straight" });
  });

  it("이미 부재인데 `기본값` 을 다시 골라도 **커밋하지 않는다** — 히스토리를 더럽히지 않는다", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "inherit", "inherit")).toBeNull();
    expect(planCommit(inheritAsAbsent<RoutingMode>, undefined, "inherit")).toBeNull();
  });

  it("같은 모드를 다시 골라도 커밋하지 않는다", () => {
    expect(planCommit(inheritAsAbsent<RoutingMode>, "bezier", "bezier")).toBeNull();
  });
});
