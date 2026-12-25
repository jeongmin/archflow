/**
 * 소스 패널 — YAML 정본을 보고 **편집하는** 우측 도킹 패널(03-ux §2.1).
 *
 * 편집 파이프라인: 텍스트 변경 → 400ms debounce → `store.applySourceEdit`(파싱+검증) →
 * 성공 시 모델 교체(카메라는 안 건드리므로 유지), 실패 시 **후보는 에디터에만 남고 스토어는
 * 마지막 유효 상태 그대로**다 — 캔버스가 이전 상태를 유지하는 §2.1 규칙이 스토어 불변으로
 * 구현되고, 저장(Mod+S)이 못 여는 파일을 디스크에 쓸 수 없게 된다.
 *
 * 실패한 후보의 진단은 lint 로 표시한다(거터 마커 + 밑줄, §2.1). 위치는 io.checkSource 가
 * 파서 pos·진단 path 를 소스 범위로 해석해 준다.
 *
 * CodeMirror 를 직접 붙이는 이유: 스펙이 지정했고(§2.1 "CodeMirror 6"), 인스턴스 수명을 우리가
 * 관리하는 게 문서 교체(파일 열기)·외부 변경 리로드와 맞물릴 때 더 단순하다.
 *
 * > [!warning] 이 파일은 **"스토어 소스에는 `\r` 이 없다"** 는 불변식에 의존한다 — 그 불변식은
 * > **여기가 아니라 `editorStore` 가** 세운다(#32: 디스크 진입점에서 `toLf`, `save` 에서 `restoreEol`).
 * >
 * > CodeMirror 는 문서를 만들 때 `\r\n` 과 단독 `\r` 을 둘 다 `\n` 으로 접는다. 그래서 스토어가
 * > CRLF 를 들고 있으면 **에디터 텍스트가 스토어 소스와 영구히 달라지고**, 이 파일이 판단 기준으로
 * > 쓰는 문자열 동일성 네 곳(후보 판정 · `syncCaret` 역해석 가드 · `[source]` 조기 반환 ·
 * > `appliedRef` 자기커밋 스킵)과 `buildSourceMap` span ↔ 캐럿 오프셋 정합이 전부 조용히 틀린다.
 * >
 * > 따라서 **여기에 오프셋 변환이나 EOL 정규화를 덧붙이지 말 것** — 이중 변환이 되고, EOL 정책
 * > 소유자가 둘로 갈린다. `EditorState.lineSeparator` 도 오답이다: `doc.length` 를 바꾸지 않아
 * > 오프셋 문제를 하나도 풀지 못하고, 혼합 문서에서는 단독 LF 가 라인 텍스트 **안**에 박힌다.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";
import { Annotation, Compartment, EditorState, StateEffect, StateField, RangeSetBuilder, Transaction, type Extension } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers, highlightActiveLine, type DecorationSet } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { foldGutter, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { yaml } from "@codemirror/lang-yaml";
import { buildSourceMap, findSpanOwner, type SourceCheck, type SourceMap, type SourceSpan } from "@archflow/io";
import type { SelectionTarget } from "../selectionVisibility.js";
import { highlightLines, scrollAnchor } from "./sourceHighlight.js";
import { chipButton } from "./inspectorShell.js";
import { minimalChange } from "./minimalChange.js";
import { SourceSplitter } from "./SourceSplitter.js";
import { getSourceFraction, subscribePanels } from "../panels.js";

/** §2.1: 텍스트 변경 → 파싱까지의 지연. */
const APPLY_DEBOUNCE_MS = 400;

/** §2.2: 캐럿 이동 → 캔버스 선택까지의 지연. */
const CARET_DEBOUNCE_MS = 150;

// ── 선택 블록 하이라이트 (§2.2 캔버스 → 소스) ──────────────────────
// 라인 단위 데코레이션을 쓴다 — 스펙이 "해당 YAML 블록 **전체**를 배경 하이라이트 + 라인 좌측
// 선택색 바" 를 요구하므로, 문자 범위(mark)로는 줄 왼쪽 여백까지 칠할 수 없다.
const setSelectedSpans = StateEffect.define<readonly SourceSpan[]>();
const selectedLine = Decoration.line({ class: "af-src-selected" });

const selectionField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    // 문서가 바뀌면(스토어 소스 교체·사용자 타이핑) 옛 위치는 무의미하다 — 새 span 까지 비운다.
    if (tr.docChanged) deco = Decoration.none;
    for (const e of tr.effects) {
      if (!e.is(setSelectedSpans)) continue;
      const doc = tr.state.doc;
      // **줄 계산은 순수 함수가 한다**(`highlightLines`) — 정렬·중복제거를 여기서 하면 다중
      // 선택에서 CodeMirror 가 던지거나(역순 add) 데코가 두 겹 쌓인다(컨테이너⊇자손).
      const lines = highlightLines(e.value, { length: doc.length, lineAt: (o: number) => doc.lineAt(o).number });
      const b = new RangeSetBuilder<Decoration>();
      for (const n of lines) b.add(doc.line(n).from, doc.line(n).from, selectedLine);
      deco = b.finish();
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * 스토어→에디터 동기화 트랜잭션 표식. updateListener 가 이것으로 "우리가 넣은 교체" 와
 * "사용자 편집" 을 구분한다 — userEvent 허용목록 방식은 defaultKeymap 의 toggleComment(Mod-/)
 * 처럼 userEvent 를 안 다는 명령을 놓쳐 에디터·스토어가 조용히 어긋난다(리뷰 실측).
 */
const storeSync = Annotation.define<boolean>();

/** 잠금 토글용 — 재구성 가능한 **쓰기 잠금** 스위치(읽기·커서는 잠그지 않는다). */
const editability = new Compartment();

/**
 * 잠금(읽기전용) 확장. **세 겹**이고, 각 겹이 막는 것이 다르다 — 앞선 커밋에서 이 구조의 근거를
 * 틀리게 적었다가 리뷰가 dist 를 들이대 바로잡았다.
 *
 * 1. **`EditorState.readOnly`** — 입력 처리(타이핑·붙여넣기·잘라내기·IME·드롭)와 **readOnly 를
 *    검사하는 명령**을 막는다. `undo`/`redo` 도 여기 걸린다(`commands/dist` 의
 *    `cmd(side, selection)` → `if (!selection && state.readOnly) return false`). 한때 "undo 는
 *    facet 을 안 검사한다" 고 적었는데 **거짓**이었다 — 그때 관측한 문서 변경은 CM undo 가 아니라
 *    툴바(스토어) undo 가 소스를 되돌리고 그것이 동기화로 들어온 것이었다(오귀인).
 *    `editable` 은 **끄지 않는다**: contenteditable 을 떼면 포커스를 못 받아 §2.2 의 키보드 절반이
 *    죽고 네이티브 캐럿도 사라진다(그 캐럿은 CM 이 아니라 브라우저가 그리는 것이라
 *    `drawSelection()` 으로 대신 그릴 수도 없었다 — `.cm-cursor` 는 그 확장 없이는 DOM 에 없다).
 * 2. **`transactionFilter`** — 문서를 바꾸는 트랜잭션을 떨어뜨린다(우리 동기화 트랜잭션만 통과).
 *    readOnly 를 검사하지 않는 프로그램적 dispatch 까지 잠금 불변식("잠금 중 문서 변경은 스토어
 *    동기화뿐")으로 **강제**하는 겹이다. 단 **history 는 이 겹을 못 잡는다** — `pop` 이
 *    `filter: false` 로 트랜잭션을 만들고(`@codemirror/*` 전체에서 이 escape hatch 를 쓰는 유일한
 *    곳) `state/dist` 가 그런 스펙에 filterTransaction 을 아예 돌리지 않는다.
 * 3. **history 키맵 제거**(잠금 해제 때만 넣는다) — 2가 못 잡는 그 구멍을 입구에서 막는다.
 *    실제로 샜다: `Mod-u`(`undoSelection`)는 `cmd(0, true)` 라 `!selection` 조건이 거짓이어서
 *    **readOnly 게이트를 지나가고**, 그 트랜잭션은 `filter: false` 로 필터도 지나간다. 실측 —
 *    편집 후 선택 변경 없이 잠그고 `Mod+U`: 문서 3673 → 3670(편집 소실). 선택 변경이 한 번이라도
 *    끼면 `pop` 이 선택 전용 분기로 빠져 안 새므로, 실클릭으로 포커스를 준 첫 시도에서는 재현되지
 *    않았다.
 *
 * 취소가 **DOM 과 문서를 어긋나게 하지 않는다**: `@codemirror/view` 는 DOM 유래 변경을 트랜잭션으로
 * 만들기 **전에** readOnly 로 걸러내고(`DOMChange` — "Ignore changes when the editor is read-only"),
 * 그러고도 `state` 가 그대로면 `view.update([])` 로 뷰를 state 에서 다시 그린다("The view wasn't
 * updated but DOM/selection changes were seen. Reset the view.").
 *
 * `data-af-locked` 는 App 의 전역 단축키 가드가 읽는다 — 잠금 중에는 `Mod+Z` 를 CM 에 양보하지 않고
 * 스토어 undo 로 보내야 한다(CM 은 readOnly 라 처리하지 않으므로 양보하면 **죽은 키**가 된다).
 */
function editableExt(locked: boolean): Extension {
  if (!locked) return [keymap.of(historyKeymap)];
  return [
    EditorState.readOnly.of(true),
    EditorState.transactionFilter.of((tr) =>
      tr.docChanged && tr.annotation(storeSync) !== true ? [] : tr,
    ),
    EditorView.contentAttributes.of({ "data-af-locked": "true" }),
  ];
}

const BASE: Extension = [
  lineNumbers(),
  foldGutter(),
  lintGutter(),
  highlightActiveLine(),
  history(),
  // historyKeymap 은 여기 없다 — 잠금 컴파트먼트가 잠금 해제일 때만 넣는다(위 3번).
  keymap.of(defaultKeymap),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  yaml(),
  selectionField,
  EditorView.theme({
    "&": { height: "100%", fontSize: "12px" },
    ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", lineHeight: "1.5" },
    "&.cm-focused": { outline: "none" },
    // 선택색 8% 틴트 + 라인 좌측 선택색 바(§2.2).
    ".af-src-selected": {
      backgroundColor: ACCENT.wash,
      boxShadow: `inset 2px 0 0 0 ${ACCENT.base}`,
    },
  }),
];

/** 검사 결과 → CodeMirror lint 진단. 문서 길이 밖 범위는 잘라낸다(편집 중 어긋날 수 있다). */
function toCmDiagnostics(check: SourceCheck, docLength: number): CmDiagnostic[] {
  return check.issues.map(({ diagnostic, span }) => {
    const from = Math.max(0, Math.min(span?.start ?? 0, docLength));
    const to = Math.max(from, Math.min(span?.end ?? from + 1, docLength));
    return {
      from,
      to,
      severity: diagnostic.severity === "error" ? "error" : "warning",
      message: `${diagnostic.code}: ${diagnostic.message}${diagnostic.hint ? ` — ${diagnostic.hint}` : ""}`,
    };
  });
}

export interface SourcePanelProps {
  source: string;
  fileName: string;
  dirty: boolean;
  /** 선택된 대상 — 그 정의 블록을 하이라이트하고 첫 줄로 스크롤한다(§2.2). */
  /** **가드를 통과한** 선택 전체(§2.2: 다중선택은 모두 하이라이트, 스크롤은 첫 항목만). */
  selection: readonly SelectionTarget[];
  /** 편집 커밋 시도 — 스토어의 `applySourceEdit`. 실패해도 스토어는 불변이다. */
  onApply(source: string): Promise<SourceCheck>;
  /**
   * 후보 소스의 오류 수를 App 에 알린다(캔버스 노란 배너 + 상태바 카운트, §2.1).
   * `null` = 후보 없음(에디터 == 스토어) 또는 오류 없음.
   */
  onIssueCount(count: number | null): void;
  /**
   * 미커밋 후보(에디터 ≠ 스토어) 존재 여부 — 스토어 dirty 에 합산된다. 이게 없으면 후보가 깨진
   * YAML 인 동안 스토어가 clean 이라, 에이전트의 외부 파일 변경이 §2.3 충돌 배너 없이 자동
   * 리로드되며 **수리 중이던 타이핑 전체를 무경고 파기**한다(리뷰 실측 — R32 의 정확한 대칭 구멍).
   */
  onCandidate(active: boolean): void;
  /**
   * 역해석한 정의를 **캔버스가 보여줄 수 있는 것으로 좁힌다**(접힌 자손 → 그 컨테이너 등).
   * 패널이 직접 부르는 이유는 중복 억제 비교를 정확하게 하기 위해서다 — 좁히기 전 값과 좁힌 뒤
   * 선택을 맞대면 접힌 서브트리 안에서 비교가 영구히 실패해 150ms 마다 재선택이 나간다.
   */
  narrowTarget(target: { kind: "node" | "edge"; id: string } | null): { kind: "node" | "edge"; id: string } | null;
  /**
   * 캐럿을 감싸는 가장 안쪽 정의 → 캔버스 선택(§2.2 소스 → 캔버스). 이미 `narrowTarget` 을 통과한
   * 값이다. `null` 은 선택 해제(캐럿이 `meta:` 등 어느 정의의 줄에도 속하지 않는다).
   */
  onSelectFromSource(target: { kind: "node" | "edge"; id: string } | null): void;
  onClose(): void;
}

export function SourcePanel({
  source,
  fileName,
  dirty,
  selection,
  onApply,
  onIssueCount,
  onCandidate,
  narrowTarget,
  onSelectFromSource,
  onClose,
}: SourcePanelProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const fraction = useSyncExternalStore(subscribePanels, getSourceFraction);
  // §2.1 `읽기전용 잠금` — 기본 off(편집 가능). "에이전트 데모 시 실수 방지용" 세션 로컬 상태.
  const [locked, setLocked] = useState(false);
  const [errorCount, setErrorCount] = useState<number | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 콜백을 ref 로 우회한다 — updateListener 는 에디터 생성 시 한 번 붙는데, props 클로저를
  // 직접 잡으면 최초 렌더의 (stale) 함수가 영영 쓰인다.
  const applyRef = useRef(onApply);
  applyRef.current = onApply;
  const issueRef = useRef(onIssueCount);
  issueRef.current = onIssueCount;
  const candidateRef = useRef(onCandidate);
  candidateRef.current = onCandidate;
  /** 최신 스토어 소스 — updateListener(마운트 클로저)가 후보 여부를 판정할 때 쓴다. */
  const sourceRef = useRef(source);
  sourceRef.current = source;
  /** applyNow 가 방금 커밋한 텍스트 — 그 커밋이 돌아오는 스토어 변경에는 에디터를 덮지 않는다. */
  const appliedRef = useRef<string | null>(null);
  const lockedRef = useRef(false);
  const selectRef = useRef(onSelectFromSource);
  selectRef.current = onSelectFromSource;
  const narrowRef = useRef(narrowTarget);
  narrowRef.current = narrowTarget;
  /**
   * 방금 **내 캐럿이** 만든 선택인가 — 1회성이다. 스크롤 억제를 선택 상태(`origin`)에 눌러 두면
   * 캐럿으로 고른 대상이 영구히 "스크롤 금지" 가 되어, 패널을 닫고 다시 열면 하이라이트가 화면
   * 밖에 그려진 채 §2.2 의 "첫 줄로 스크롤" 이 영영 안 일어난다.
   */
  const selfSelectRef = useRef(false);
  /** 현재 선택 — 같은 대상으로 재선택해 App 을 리렌더하지 않기 위한 비교 기준. */
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const caretTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * 후보 때문에 미룬 캐럿 역해석이 있는가. 커밋 후 map 이 새로 오면 그때 처리한다 — 마운트나
   * 외부 리로드로 map 이 바뀌는 것만으로 역해석하면, 패널을 열었을 때 캐럿(0번 위치)이 어느
   * 정의에도 안 속해 **캔버스 선택이 조용히 풀린다**.
   */
  const pendingCaretRef = useRef(false);

  // source map 은 소스가 바뀔 때만 다시 만든다 — 선택이 바뀔 때마다 전체를 재파싱할 이유가 없다.
  const sourceMap = useMemo(() => buildSourceMap(source), [source]);
  /** 캐럿 역해석용 최신 source map — updateListener(마운트 클로저)에서 읽는다. */
  const mapRef = useRef(sourceMap);
  mapRef.current = sourceMap;
  /** 마지막으로 그린 선택 span — 편집 후 하이라이트 복원용(아래 applyNow 참조). */
  /** 스크롤 기준(소스 최솟값) — 아래 스크롤 effect 가 읽는다. */
  const spanRef = useRef<SourceSpan | null>(null);
  /** 하이라이트 복원용 전체 목록 — 타이핑이 데코를 지운 뒤 되돌린다. */
  const spansRef = useRef<readonly SourceSpan[]>([]);

  /** 지금 에디터 내용으로 커밋 시도. 성공하면 lint·배너를 걷고, 실패하면 채운다. */
  async function applyNow(): Promise<void> {
    const view = viewRef.current;
    if (!view || lockedRef.current) return; // 잠금 후 이미 큐에 든 타이머가 커밋하는 창을 막는다
    const text = view.state.doc.toString();
    // 이 커밋이 스토어 변경으로 돌아올 때 에디터를 덮지 않도록 미리 표시한다(await 뒤에 하면
    // React effect 가 먼저 돌 수 있다). 실패하면 스토어가 안 바뀌므로 남아 있어도 무해하다.
    appliedRef.current = text;
    let check: SourceCheck;
    try {
      check = await applyRef.current(text);
    } catch (err) {
      // checkSource 가 가드해도 파이프라인 어딘가가 던질 수 있다 — 여기서 안 잡으면 unhandled
      // rejection 으로 사라져 배너·마커·카운트가 이전 상태로 동결된다(리뷰가 잡은 침묵 사망 모드).
      const message = err instanceof Error ? err.message : String(err);
      check = {
        ok: false,
        issues: [{ diagnostic: { code: "E999", severity: "error", message, path: [] }, span: null }],
      };
    }
    // await 사이에 더 타이핑됐으면 이 결과는 낡았다 — 다음 debounce 가 새 텍스트로 다시 온다.
    // 늦게 온 성공 응답이 더 새로운 깨진 후보의 표시를 걷어내는 것을 막는다.
    if (view.state.doc.toString() !== text) return;
    const errors = check.issues.filter((i) => i.diagnostic.severity === "error").length;
    // 성공해도 경고는 표시한다 — 커밋은 됐지만 사용자가 알아야 할 정보다.
    view.dispatch(setDiagnostics(view.state, toCmDiagnostics(check, view.state.doc.length)));
    setErrorCount(check.ok ? null : errors);
    issueRef.current(check.ok ? null : errors);
    // 커밋됐으면 에디터 == 스토어(후보 소멸), 실패면 후보 존속.
    candidateRef.current(!check.ok);
    // 선택 하이라이트 복원 — 타이핑(docChanged)이 데코를 지우는데, 편집이 **정확히 스토어 텍스트로
    // 되돌아온** 경우(에디터 undo 등) 소스가 안 바뀌어 selection effect 가 재실행되지 않는다(실측:
    // 하이라이트가 영영 사라졌다). 커밋된 경우엔 effect 가 새 sourceMap 으로 곧장 덮어쓴다(멱등).
    if (check.ok && spansRef.current.length > 0) view.dispatch({ effects: setSelectedSpans.of(spansRef.current) });
  }

  /**
   * 캐럿 → 캔버스 선택(§2.2). 같은 대상이면 아무것도 하지 않는다 — 타이핑할 때마다 App 을
   * 리렌더하지 않기 위해서다(캐럿은 키 입력마다 움직인다).
   */
  function syncCaret(): void {
    const view = viewRef.current;
    if (!view) return;
    const text = view.state.doc.toString();
    // 미커밋 후보가 있으면 span 이 캐럿과 어긋난다(map 은 스토어 소스 기준) — 지금 역해석하면
    // 엉뚱한 노드를 고른다. 커밋 후 map 이 새로 오는 시점에 다시 시도하도록 표시만 남긴다.
    if (text !== sourceRef.current) {
      pendingCaretRef.current = true;
      return;
    }
    pendingCaretRef.current = false;
    // 좁히기까지 여기서 끝낸다 — 비교 기준(App 의 선택)이 좁혀진 값이므로 같은 도메인에서 맞대야
    // 한다. 좁히기 전 값과 비교하면 접힌 서브트리 안에서 영구히 불일치해 매번 재선택이 나간다.
    const next = narrowRef.current(findSpanOwner(mapRef.current, view.state.selection.main.head, text));
    // 역방향(캐럿 → 캔버스)은 본질적으로 **단일**이다 — 캐럿은 하나뿐이다. 그래서 지금 선택이
    // 정확히 그 하나일 때만 "같다" 로 보고 건너뛴다. 다중 선택 중에 캐럿을 옮기면 단일로 좁혀지는데,
    // 그것이 사용자가 소스에서 한 지점을 짚은 의미에 맞다.
    const list = selectionRef.current;
    const cur = list.length === 1 ? list[0]! : null;
    if ((next?.kind ?? null) === (cur?.kind ?? null) && (next?.id ?? null) === (cur?.id ?? null)) return;
    selfSelectRef.current = true;
    selectRef.current(next);
  }

  function scheduleCaretSync(): void {
    if (caretTimerRef.current !== null) clearTimeout(caretTimerRef.current);
    caretTimerRef.current = setTimeout(() => {
      caretTimerRef.current = null;
      syncCaret();
    }, CARET_DEBOUNCE_MS);
  }

  function scheduleApply(): void {
    if (debounceRef.current !== null) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void applyNow();
    }, APPLY_DEBOUNCE_MS);
  }

  // 에디터는 한 번만 만든다 — source 변경은 아래 effect 가 트랜잭션으로 넣는다.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      state: EditorState.create({
        doc: source,
        extensions: [
          BASE,
          editability.of(editableExt(false)),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged && !update.selectionSet) return;
            // 스토어→에디터 동기화(아래 effect)는 storeSync 주석이 달려 있다 — 그것만 빼고 전부
            // 사용자 편집으로 본다. userEvent 허용목록 방식은 toggleComment(Mod-/) 처럼 userEvent
            // 를 안 다는 명령을 놓쳐 에디터·스토어가 조용히 어긋난다(리뷰 실측).
            // 문서 교체는 캐럿도 움직이므로 이 필터가 §2.2 역방향의 루프 차단도 겸한다.
            if (update.transactions.some((tr) => tr.annotation(storeSync) === true)) return;
            if (update.docChanged) {
              // 후보 존재를 즉시 알린다(debounce 를 기다리지 않는다) — 외부 파일 변경이 이 400ms
              // 창에 도착해도 dirty 로 잡혀 충돌 배너를 타야 한다.
              candidateRef.current(update.state.doc.toString() !== sourceRef.current);
              scheduleApply();
            }
            scheduleCaretSync(); // 타이핑도 캐럿 이동이다(§2.2)
          }),
        ],
      }),
      parent: host,
    });
    viewRef.current = view;
    return () => {
      if (debounceRef.current !== null) clearTimeout(debounceRef.current);
      if (caretTimerRef.current !== null) clearTimeout(caretTimerRef.current);
      // 패널을 닫으면 후보도 사라진다 — 배너가 유령으로 남지 않게 걷고 dirty 합산도 푼다.
      issueRef.current(null);
      candidateRef.current(false);
      view.destroy();
      viewRef.current = null;
    };
    // 마운트 시 1회. 초기 doc 은 그때의 source 이고 이후는 아래 effect 가 따라간다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 잠금 토글 → 편집성 재구성. 잠그면 미적용 후보는 그대로 두되 커밋 예약만 취소한다.
  useEffect(() => {
    lockedRef.current = locked;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: editability.reconfigure(editableExt(locked)) });
    if (locked && debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, [locked]);

  // 스토어의 소스를 그대로 비춘다 — 캔버스 편집·undo·외부 리로드가 이 경로로 들어온다.
  // 편집 중(에디터 ≠ 스토어)에 스토어가 바뀌면 **스토어가 이긴다**(P1: 소스가 정본). 단,
  // 후보가 있으면 dirty 로 합산되므로(onCandidate) 외부 변경은 충돌 배너를 타고 들어온다 —
  // 여기 도달하는 교체는 사용자가 택일했거나 스스로 만든 변경뿐이다.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === source) return;
    // 방금 내가 커밋한 텍스트가 돌아온 것이면 덮지 않는다 — 커밋의 비동기 창(ELK ~120ms) 동안
    // 계속 타이핑한 키스트로크를 이 교체가 통째로 되돌린다(리뷰 실측). 그 타이핑의 debounce 는
    // 살아 있으므로 다음 커밋이 따라온다.
    if (source === appliedRef.current) {
      // **1회용 가드다.** 안 비우면 나중에 스토어 소스가 이 텍스트와 다시 같아질 때(undo 등)
      // 교체가 스킵돼 에디터가 낡은 내용을 무기한 표시한다(리뷰 지적).
      appliedRef.current = null;
      return;
    }
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    // **최소 연속 구간만 바꾼다.** 전문 교체(`from: 0, to: length`)로 하면 CM 이 캐럿을 매핑할 수
    // 없어 0번으로 되감기고, 그래서 절대 오프셋으로 복원해야 했고, 그 clamp 이 CRLF 문서에서
    // 문서 밖 anchor 를 만들어 앱을 죽였고, 그 위험 때문에 in-flight 캐럿 타이머까지 취소해서
    // §2.2 클릭을 삼켰다 — 사슬의 뿌리가 전문 교체였다. 최소 구간이면 CM 이 캐럿을 **스스로
    // 매핑**하므로 복원 코드도, 타이머 취소도 필요 없다.
    const change = minimalChange(view.state.doc.toString(), source);
    if (change === null) return; // 위 조기 반환과 중복이지만 타입을 좁힌다
    view.dispatch({
      changes: change,
      // storeSync: updateListener 가 이 교체를 사용자 편집으로 오인해 재커밋하는 루프 방지.
      // addToHistory:false: 이 교체가 CM undo 히스토리에 남으면 에디터 안 Cmd+Z 한 번이
      // 외부 리로드 **이전** 텍스트를 부활시키고 400ms 뒤 그것이 커밋된다(리뷰 실측).
      annotations: [storeSync.of(true), Transaction.addToHistory.of(false)],
    });
    view.dispatch(setDiagnostics(view.state, []));
    setErrorCount(null);
    issueRef.current(null);
    candidateRef.current(false);
    // 캐럿 타이머는 **건드리지 않는다.** 한때 여기서 취소했는데, 그게 §2.2 를 상시 경로에서
    // 삼켰다(리뷰 실측): 인스펙터 라벨을 고치다가 소스의 다른 노드 줄을 클릭하면 그 한 동작이
    // (1) 캐럿 타이머 예약과 (2) blur 커밋(17~22ms)을 동시에 일으켜, 커밋이 타이머를 죽여
    // **사용자가 클릭한 정의가 선택되지 않았다**. 최소 구간 교체로 캐럿이 매핑되므로 타이머가
    // 교체 후에 발화해도 옳다 — `syncCaret` 은 예약 시점 오프셋을 들고 있지 않고 발화 시점의
    // `selection.main.head` 를 새 sourceMap 으로 다시 읽는다. 캐럿이 안 움직인 자동 리로드에서는
    // `next === cur` 조기 반환이 걸려 §2.3 의 "선택 유지" 가 공짜로 성립한다.
  }, [source]);

  /**
   * 선택 → 블록 하이라이트 + 첫 줄로 스크롤(§2.2).
   *
   * `sourceMap` 도 의존성에 넣는다 — 소스가 바뀌면(편집·undo·외부 리로드) 범위가 달라지므로
   * 같은 선택이라도 다시 계산해야 한다. 문서 교체 시 데코레이션은 비워지고 여기서 다시 채워진다.
   */
  // 하이라이트와 스크롤을 **분리**한다. 하이라이트는 소스가 바뀔 때마다(sourceMap 재계산) 새
  // 범위로 다시 그려야 하지만, 스크롤까지 따라가면 **매 성공 커밋(400ms)마다 뷰포트가 선택
  // 블록으로 끌려간다** — 선택을 둔 채 다른 곳을 편집하면 타이핑이 멈출 때마다 화면이 캐럿에서
  // 벗어난다(리뷰 지적). 스크롤은 선택이 실제로 바뀐 순간에만.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const spans = selection
      .map((t) => (t.kind === "node" ? sourceMap.nodes : sourceMap.edges).get(t.id))
      .filter((sp): sp is SourceSpan => sp !== undefined);
    // 스크롤 기준은 **소스에서 가장 앞선** 것 — 선택 순서로 잡으면 나중에 Shift 로 더한 항목이
    // 화면 밖에 있을 때 엉뚱한 데로 튄다.
    spansRef.current = spans;
    spanRef.current = scrollAnchor(spans);
    view.dispatch({ effects: setSelectedSpans.of(spans) });
  }, [selection, sourceMap]);

  // 후보 때문에 미뤄 둔 캐럿 역해석을 map 이 갱신된 뒤(커밋 직후) 처리한다.
  useEffect(() => {
    if (pendingCaretRef.current) syncCaret();
  }, [sourceMap]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // 이 선택을 만든 것이 **내 캐럿**이면 스크롤하지 않는다(스펙의 origin:'sync' 루프 차단).
    // 안 그러면 블록 중간에 캐럿을 둘 때마다 첫 줄로 되감겨 아래쪽을 편집할 수 없다.
    // 플래그를 먼저 소비한다 — 아래 early return 에 걸려 남으면 다음 선택까지 새어 나간다.
    if (selfSelectRef.current) {
      selfSelectRef.current = false;
      return;
    }
    const view = viewRef.current;
    const span = spanRef.current; // 위 effect 가 선언 순서상 먼저 돌아 항상 최신이다
    if (!view || !span) return;
    // 스펙은 "첫 라인으로 스크롤(뷰포트 상단 1/3)" 을 요구한다. CodeMirror 는 비율 마진이 없어
    // y:"start" + 여백으로 근사한다. 스크롤은 CM 의 measure 단계(rAF)에서 실행되므로 **히든
    // 탭에서는 발화하지 않는다**(자동화 패널의 rAF 정지 — RF 엣지 마운트와 같은
    // ENVIRONMENT-BLOCKED 부류). 하이라이트는 디스패치에서 동기 반영되어 영향이 없다.
    view.dispatch({
      effects: EditorView.scrollIntoView(Math.min(span.start, view.state.doc.length), { y: "start", yMargin: 48 }),
    });
  }, [selection]);

  return (
    <div
      style={{
        // §1.1 폭(기본 40%, 드래그 28~60% — [[panels]] `SOURCE_FRACTION`). **줄어들 수 있다**(shrink 1):
        // 좁은 창에서는 캔버스의 최소 폭(App `CANVAS_MIN_WIDTH`)이 이기고 이 패널이 양보한다. 저장값은
        // 그대로라 창을 넓히면 원래 비율로 돌아온다 — 팔레트 자동 접힘과 같은 "의도는 두고 보이는 값만
        // 파생" 규칙이다.
        flex: `0 1 ${fraction * 100}%`,
        position: "relative",
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        borderLeft: `1px solid ${LINE.border}`,
        background: SURFACE.panel,
      }}
    >
      <SourceSplitter />
      <div
        style={{
          flex: "0 0 auto",
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "4px 8px",
          borderBottom: `1px solid ${LINE.hairline}`,
          background: SURFACE.raised,
          fontSize: 11,
          color: INK.muted,
        }}
      >
        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {dirty ? "● " : ""}
          {fileName}
        </span>
        {errorCount !== null && (
          <span style={{ color: STATE.danger.text }} title="The change was not committed; the canvas shows the last valid state">
            Errors {errorCount}
          </span>
        )}
        {/* §2.1 `캔버스에 적용` — 자동 적용 실패 시 수동 재시도. debounce 를 기다리지 않는다. */}
        <button type="button" style={chipButton} disabled={locked} onClick={() => void applyNow()}>
          Apply to canvas
        </button>
        {/* §2.1 `읽기전용 잠금`(기본 off) — 에이전트 데모 시 실수 방지용. */}
        <button
          type="button"
          style={{ ...chipButton, background: locked ? ACCENT.soft : SURFACE.panel }}
          onClick={() => setLocked((v) => !v)}
          title="Read-only lock: blocks typing while on (reading, moving the cursor, and selection sync still work)"
        >
          {locked ? "Unlock" : "Lock"}
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Close the source panel (Mod+\)"
          style={{ border: "none", background: "none", cursor: "pointer", fontSize: 13, color: INK.muted, padding: 0 }}
        >
          ✕
        </button>
      </div>
      <div ref={hostRef} style={{ flex: 1, minHeight: 0, overflow: "hidden" }} />
    </div>
  );
}
