/**
 * CRLF 왕복 보존(#32) — 결함 회귀 + 불변식.
 *
 * `editorStore.test.ts` 와 분리한 이유: 그쪽은 기능별 describe 구조인데 이 스위트의 축은
 * **"결함이 사라졌는가"** 와 **"불변식이 서는가"** 다. 그리고 여기만 `@codemirror/state` 를
 * 끌어들인다 — 이 설계의 전제가 "CodeMirror 의 문서 생성과 `toLf` 가 같은 결과를 낸다" 이고,
 * 그 등식은 **CodeMirror 를 직접 불러서만** 검사할 수 있다.
 *
 * > [!warning] 테스트 픽스처를 CRLF 파일로 커밋하지 말 것
 * > 리포에 `.gitattributes` 가 없어서 체크아웃에서 줄바꿈이 바뀔 수 있다. LF 픽스처를 읽어
 * > **런타임에** 파생한다. 먼저 `replace(/\r\n/g, "\n")` 로 접은 뒤 변형해서, 어떤 체크아웃
 * > 상태에서도 파생 결과가 정확하도록 한다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { EditorState } from "@codemirror/state";
import { MemoryFilePort, buildSourceMap, detectEol, findSpanOwner, toLf } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";
import { minimalChange } from "../components/minimalChange.js";

const here = dirname(fileURLToPath(import.meta.url));
/** 체크아웃 상태와 무관하게 LF 로 접은 기준 픽스처. */
const LF = toLf(readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8"));
const CRLF = LF.replace(/\n/g, "\r\n");
const CR = LF.replace(/\n/g, "\r");
/** CRLF 지배 + 단독 LF 2개 — archflow 자신이 만들던 혼합 파일 모양(io 삽입 경로). */
const MIXED = CRLF.replace("\r\n", "\n").replace("\r\n", "\n");

async function open(raw: string): Promise<{ store: EditorStore; port: MemoryFilePort }> {
  const port = new MemoryFilePort("t.arch.yaml", raw);
  const store = createEditorStore(port);
  await store.load(raw);
  return { store, port };
}

/** SourcePanel 이 하는 것 — 스토어 소스로 CodeMirror 문서를 만든다. */
const docOf = (source: string): string => EditorState.create({ doc: source }).doc.toString();

describe("#32 불변식 — 이 설계 전체가 여기 얹혀 있다", () => {
  it("toLf 는 CodeMirror 의 문서 생성과 **글자 단위로 같은 결과**를 낸다", () => {
    // 이 등식이 깨지면 "에디터 doc == 스토어 소스" 가 거짓이 되어 결함 4건이 한꺼번에 부활한다.
    for (const raw of [LF, CRLF, CR, MIXED, "a\r\nb\rc\nd", "\r\n\r\n", "", "한 줄"]) {
      expect(docOf(toLf(raw)), JSON.stringify(raw.slice(0, 12))).toBe(toLf(raw));
      // CodeMirror 가 원본을 접는 결과와도 같아야 한다
      expect(docOf(raw)).toBe(toLf(raw));
    }
  });

  it("스토어 소스에는 `\\r` 이 없다 — 어떤 EOL 로 열어도", async () => {
    for (const raw of [LF, CRLF, MIXED]) {
      const { store } = await open(raw);
      expect(/\r/.test(store.getState().source)).toBe(false);
    }
  });
});

describe("#32 결함 회귀 — CRLF 파일에서 다섯 개가 동시에 사라진다", () => {
  it("결함 1: §2.2 역방향이 CRLF 에서 LF 와 **똑같이** 동작한다 (오프셋 도메인 일치)", async () => {
    // 오라클은 "중점이 자기를 가리킨다" 가 **아니다** — 컨테이너 span 은 자식 span 을 감싸므로
    // 중점이 자식 안에 떨어지고 `findSpanOwner` 가 자식을 주는 것이 옳다(LF 에서도 18개 중
    // 4개가 그렇다). 지켜야 할 불변식은 **EOL 이 결과를 바꾸지 않는다** 다.
    const resolveAll = async (raw: string): Promise<string[]> => {
      const { store } = await open(raw);
      const source = store.getState().source;
      const map = buildSourceMap(source);
      const doc = docOf(source); // 캐럿이 오는 도메인
      expect(doc).toBe(source); // 불변식 A — 두 오프셋 도메인이 같다
      return [...map.nodes].map(
        ([id, span]) => `${id} → ${findSpanOwner(map, Math.floor((span.start + span.end) / 2), doc)?.id ?? "null"}`,
      );
    };

    const lf = await resolveAll(LF);
    expect(lf.length).toBeGreaterThan(10); // 전제: 맵이 비어 있지 않다
    // 수정 전에는 CRLF 에서 뒤쪽 정의가 이웃으로 밀렸다(CR 누적이라 줄 번호에 비례 — 18개 중 6개).
    expect(await resolveAll(CRLF)).toEqual(lf);
    expect(await resolveAll(CR)).toEqual(lf);
    expect(await resolveAll(MIXED)).toEqual(lf);
  });

  it("결함 2: dirty 후보가 거짓이다 — 에디터 텍스트와 스토어 소스가 같다", async () => {
    const { store } = await open(CRLF);
    const source = store.getState().source;
    // SourcePanel `:351` 이 하는 비교
    expect(docOf(source) !== source).toBe(false);
    expect(store.getState().dirty).toBe(false);
  });

  it("결함 3·5: [source] 교체가 아예 일어나지 않는다 — 전문 교체도, 유령 빈 줄도 없다", async () => {
    const { store } = await open(CRLF);
    const source = store.getState().source;
    const doc = docOf(source);

    // SourcePanel `:392` 의 조기 반환이 발동한다 → minimalChange 를 부를 일이 없다
    expect(doc === source).toBe(true);
    // 그래도 불러 본다: 변경 없음이어야 한다(수정 전에는 98.3% 교체를 냈다)
    expect(minimalChange(doc, source)).toBeNull();

    // 그리고 doc 이 파일과 같은 줄 수여야 한다 — 수정 전에는 교체 insert 가 단독 CR 로 끝나
    // CodeMirror 가 그것을 줄바꿈으로 쪼개 **빈 줄 하나가 늘었다**(101 → 102줄).
    const st = EditorState.create({ doc: source });
    expect(st.doc.lines).toBe(LF.split("\n").length);
  });

  it("결함 4: appliedRef 비교가 성립한다 — 내 커밋이 돌아오면 알아본다", async () => {
    const { store } = await open(CRLF);
    // 패널이 커밋하는 것은 에디터 텍스트, 스토어가 되돌려 주는 것은 스토어 소스
    const committed = docOf(store.getState().source);
    await store.applySourceEdit(committed);
    expect(store.getState().source).toBe(committed); // 같으므로 "내 커밋" 스킵이 작동한다
  });

  it("오늘의 첫 소스 편집이 파일을 LF 로 재작성하지 않는다 (기각된 안 A 가 실행되던 것)", async () => {
    const { store, port } = await open(CRLF);
    const doc = docOf(store.getState().source);
    await store.applySourceEdit(doc);
    await store.save();
    expect((await port.read()).content).toBe(CRLF);
  });
});

describe("#32 바이트 왕복 — 진입점 매트릭스", () => {
  // 새 디스크 진입점을 추가하면 여기에 줄을 더할 것. `ingestSource` 의 방어적 `toLf` 는
  // 불변식은 지켜 주지만 EOL 을 떼지 않은 경로를 **조용히 LF 로** 만든다 — 그 유일한 안전망이다.
  const PURE: [string, string][] = [
    ["LF", LF],
    ["CRLF", CRLF],
    ["CR-only", CR],
    ["트레일링 개행 없음(CRLF)", CRLF.replace(/\r\n$/, "")],
    // BOM 도 이 매트릭스에 속한다(백로그 #45) — 스토어·io 는 이미 BOM 안전하고, 결함은 포트의
    // 디코딩(`Blob.text()` 가 BOM 을 뗀다)에 있었다. 여기서는 그 **뒤쪽 전부**가 온전함을 고정한다.
    ["BOM+LF", "﻿" + LF],
    ["BOM+CRLF", "﻿" + CRLF],
  ];

  for (const [name, raw] of PURE) {
    it(`load → save 바이트 동일 — ${name}`, async () => {
      const { store, port } = await open(raw);
      await store.save();
      expect((await port.read()).content).toBe(raw);
    });
  }

  it("externalChange → save 가 디스크 EOL 을 채택한다", async () => {
    const { store, port } = await open(LF); // LF 로 열고
    await store.externalChange(CRLF); // 에이전트가 CRLF 로 다시 씀
    expect(/\r/.test(store.getState().source)).toBe(false); // 내부는 여전히 LF
    await store.save();
    expect((await port.read()).content).toBe(CRLF); // 디스크는 CRLF
  });

  it("reload 의 undo 는 EOL 까지 되돌린다", async () => {
    const { store, port } = await open(CRLF);
    await store.externalChange(LF); // 디스크가 LF 로 바뀜 → reload
    await store.undo(); // 그 reload 를 되돌린다
    await store.save();
    expect((await port.read()).content).toBe(CRLF); // 원래 CRLF 바이트로
  });

  it("reload 의 redo 는 EOL 을 다시 앞으로 가져간다", async () => {
    const { store, port } = await open(CRLF);
    await store.externalChange(LF);
    await store.undo();
    await store.redo();
    await store.save();
    expect((await port.read()).content).toBe(LF);
  });

  it("충돌 해소(disk)는 디스크 EOL 을 채택한다", async () => {
    const { store, port } = await open(LF);
    // dirty 로 만든 뒤 외부 변경 → 충돌
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(CRLF);
    expect(store.getState().conflict).not.toBeNull();
    await store.resolveConflict("disk");
    await store.save();
    expect((await port.read()).content).toBe(CRLF);
  });

  it("충돌 해소(coords)도 디스크 EOL 을 채택한다 — YAML.stringify 는 LF 를 내므로 재감지하면 안 된다", async () => {
    const { store, port } = await open(LF);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(CRLF);
    await store.resolveConflict("coords");
    await store.save();
    const written = (await port.read()).content;
    // 병합 산물이라 바이트가 원본과 같을 수는 없지만, **EOL 은 CRLF 여야 한다**
    expect(/\r\n/.test(written)).toBe(true);
    expect(/(?<!\r)\n/.test(written)).toBe(false); // 단독 LF 가 없다
  });

  it("mine 으로 해소하면 내 EOL 을 유지한다", async () => {
    const { store, port } = await open(CRLF);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(LF);
    await store.resolveConflict("mine");
    await store.save();
    expect(/\r\n/.test((await port.read()).content)).toBe(true);
  });
});

describe("#32 혼합 줄바꿈 — 지배 EOL 로 치유 (의도된 P6 예외)", () => {
  it("혼합 파일은 지배 EOL 로 통일되어 저장된다", async () => {
    expect(detectEol(MIXED)).toBe("\r\n"); // 전제: CRLF 지배
    const { store, port } = await open(MIXED);
    await store.save();
    const written = (await port.read()).content;
    expect(written).not.toBe(MIXED); // 치유됐다
    expect(written).toBe(CRLF);
    expect(/(?<!\r)\n/.test(written)).toBe(false); // 단독 LF 0개
  });

  it("치유는 멱등이다 — 두 번 저장해도 더 변하지 않는다", async () => {
    const { store, port } = await open(MIXED);
    await store.save();
    const once = (await port.read()).content;
    await store.save();
    expect((await port.read()).content).toBe(once);
  });
});

/**
 * 상태바 줄바꿈 표시(03-ux §1.6) — 백로그 #44(혼합 고지)를 #46(EOL 표시)으로 합쳤다.
 *
 * 진단으로 내지 않은 이유: 혼합 EOL 은 **문서 내용이 아니라 파일 바이트** 문제이고, W3xx 대역은
 * 스키마 검증용이라(01-schema §8.3, W301~W308 전부 배정됨) 거기 넣으면 분류가 틀린다. 그리고
 * `checkSource` 는 에디터 텍스트만 보므로(#32 이후 항상 LF) 혼합을 **구조적으로 볼 수 없다** —
 * 거기 넣으면 살아 있는 생산자가 0인 죽은 코드가 된다.
 */
describe("#46 상태바 줄바꿈 표시 · 혼합 고지", () => {
  it("순수 파일은 그 EOL 을, 혼합이 아님을 보고한다", async () => {
    for (const [raw, eol] of [
      [LF, "\n"],
      [CRLF, "\r\n"],
      [CR, "\r"],
    ] as [string, string][]) {
      const { store } = await open(raw);
      const s = store.getState();
      expect(s.eol, JSON.stringify(eol)).toBe(eol);
      expect(s.eolMixed, JSON.stringify(eol)).toBe(false);
    }
  });

  it("혼합 파일은 지배 EOL + 혼합 표시", async () => {
    const { store } = await open(MIXED);
    expect(store.getState().eol).toBe("\r\n"); // 지배
    expect(store.getState().eolMixed).toBe(true);
  });

  it("저장하면 치유되므로 혼합 표시가 내려간다 — 이게 사전 고지의 짝이다", async () => {
    const { store, port } = await open(MIXED);
    expect(store.getState().eolMixed).toBe(true);
    await store.save();
    expect(store.getState().eolMixed).toBe(false);
    // 그리고 디스크가 실제로 순수해졌다
    expect((await port.read()).content).toBe(CRLF);
  });

  it("소스 편집은 표시를 흔들지 않는다 — `ingestSource` 가 진단을 덮어써도 이건 필드다", async () => {
    const { store } = await open(CRLF);
    await store.applySourceEdit(store.getState().source);
    expect(store.getState().eol).toBe("\r\n");
    expect(store.getState().eolMixed).toBe(false);

    const m = await open(MIXED);
    await m.store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    expect(m.store.getState().eolMixed).toBe(true); // 패치가 지우지 않는다
  });

  it("외부 변경으로 혼합 파일이 들어오면 표시가 켜진다", async () => {
    const { store } = await open(LF);
    expect(store.getState().eolMixed).toBe(false);
    await store.externalChange(MIXED);
    expect(store.getState().eolMixed).toBe(true);
    expect(store.getState().eol).toBe("\r\n");
  });

  it("충돌 중에는 디스크를 아직 채택하지 않았으므로 내 상태를 유지한다", async () => {
    const { store } = await open(LF);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(MIXED); // dirty → 충돌
    expect(store.getState().conflict).not.toBeNull();
    expect(store.getState().eolMixed).toBe(false); // 아직 내 파일 기준
    await store.resolveConflict("disk"); // 디스크 채택
    expect(store.getState().eol).toBe("\r\n");
  });

  /**
   * `eol` 과 `mixed` 는 **같은 대상**을 서술한다 — *"지금 버퍼가 유래한 디스크 바이트"*. 그래서
   * 갱신 지점이 하나라도 갈리면 표시가 조용히 거짓말한다.
   *
   * 처음 구현에서 `eol` 은 6곳에서 갱신되는데 `mixed` 는 2곳에만 배선해 **5개 전이가 틀렸다**.
   * 그런데 위의 "충돌 중 유지" 테스트가 해소 **후** `eol` 만 단정해서 그 틈을 초록불로 통과시켰다 —
   * 이 세션 내내 반복된 실패 양식이다(조건을 한 번도 통과시키지 않으면 커버가 0).
   *
   * 지금은 `EolInfo` 한 값으로 묶여 있어 **갈리는 것이 타입상 불가능**하다. 이 describe 는 그
   * 불변식이 아니라 **전이별 결과**를 못박아, 나중에 누가 다시 풀었을 때 잡히게 한다.
   */
  describe("전이마다 eol 과 mixed 가 함께 움직인다", () => {
    const pair = (s: { eol: string; eolMixed: boolean }) => [s.eol, s.eolMixed];

    async function dirtyThen(mine: string, disk: string) {
      const { store, port } = await open(mine);
      await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
      await store.externalChange(disk); // dirty → 충돌
      expect(store.getState().conflict).not.toBeNull();
      return { store, port };
    }

    it("해소(disk) ← 혼합 디스크: 혼합을 함께 채택한다", async () => {
      const { store } = await dirtyThen(CRLF, MIXED);
      await store.resolveConflict("disk");
      expect(pair(store.getState())).toEqual(["\r\n", true]); // 전에는 ("\r\n", false) — 무고지 치유
    });

    it("해소(disk) ← 순수 디스크(내가 혼합): 혼합이 내려간다", async () => {
      const { store } = await dirtyThen(MIXED, LF);
      await store.resolveConflict("disk");
      expect(pair(store.getState())).toEqual(["\n", false]); // 전에는 ("\n", true) — 순수 파일에 거짓 경고
    });

    it("해소(coords) ← 혼합 디스크: 디스크 성질을 통째로 채택한다", async () => {
      const { store } = await dirtyThen(CRLF, MIXED);
      await store.resolveConflict("coords");
      expect(pair(store.getState())).toEqual(["\r\n", true]);
    });

    it("해소(mine): 내 성질을 유지한다", async () => {
      const { store } = await dirtyThen(MIXED, LF);
      await store.resolveConflict("mine");
      expect(pair(store.getState())).toEqual(["\r\n", true]);
    });

    it("reload undo: 혼합을 되돌리면 혼합도 내려간다", async () => {
      const { store } = await open(CRLF);
      await store.externalChange(MIXED);
      expect(pair(store.getState())).toEqual(["\r\n", true]);
      await store.undo();
      expect(pair(store.getState())).toEqual(["\r\n", false]); // 전에는 true — 거짓 경고색
    });

    it("reload undo: 혼합으로 되돌아가면 혼합이 다시 켜진다", async () => {
      const { store } = await open(MIXED);
      await store.externalChange(CRLF);
      expect(pair(store.getState())).toEqual(["\r\n", false]);
      await store.undo();
      expect(pair(store.getState())).toEqual(["\r\n", true]); // 전에는 false — 침묵
    });

    it("reload redo: 앞으로 다시 가면 그 성질로", async () => {
      const { store } = await open(CRLF);
      await store.externalChange(MIXED);
      await store.undo();
      await store.redo();
      expect(pair(store.getState())).toEqual(["\r\n", true]);
    });

    /**
     * `save()` 는 `await write` **뒤**에 혼합을 내린다 — 쓰기가 실패하면 파일은 아직 혼합이다.
     *
     * > [!warning] 이 단정은 **다음 notify 까지 밀어야** 관측된다
     * > `getState()` 는 `notify()` 시점에 구운 **캐시 스냅샷**을 돌려준다. 실패한 `save()` 는
     * > `notify()` 에 닿지 못하므로 그 직후의 `getState()` 는 저장 **이전** 스냅샷이고, 필드가
     * > 언제 바뀌었는지와 무관하게 항상 `true` 로 보인다. 처음 쓴 테스트가 그래서 공허했다
     * > (순서를 뒤집는 mutant 를 넣어도 통과했다). 스냅샷을 다시 굽게 만든 뒤에 봐야 한다.
     */
    it("저장이 실패하면 혼합 표시가 남는다 (다음 리렌더까지)", async () => {
      const source = MIXED;
      const port = new MemoryFilePort("t.arch.yaml", source);
      const store = createEditorStore(port);
      await store.load(source);
      expect(store.getState().eolMixed).toBe(true);

      port.write = () => Promise.reject(new Error("디스크 실패"));
      await expect(store.save()).rejects.toThrow("디스크 실패");

      // 스냅샷을 다시 굽는다 — 이제 필드 값이 실제로 드러난다.
      await store.setOthersOverride(null);
      expect(store.getState().eolMixed).toBe(true); // 파일은 아직 혼합이다
    });
  });
});

describe("#32 CR-only 파일이 이제 정상 로드된다", () => {
  it("수정 전에는 E000 으로 실패했다 (doc === null)", async () => {
    const { store } = await open(CR);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.doc).not.toBeNull();
    expect(s.scene).not.toBeNull();
  });

  it("그리고 저장하면 CR 바이트로 복원된다", async () => {
    const { store, port } = await open(CR);
    await store.save();
    expect((await port.read()).content).toBe(CR);
  });
});
