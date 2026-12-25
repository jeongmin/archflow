/**
 * 단축키 치트시트 — 03-ux §9.1 (`?` · 설정 기어의 `단축키 보기`).
 *
 * **지금 되는 것만** 적는다. 스펙 표에는 미구현(`Mod+K`·`F`·`Alt+1…9` …)도 있는데, 그것까지 보여
 * 주면 눌러도 반응 없는 키를 앱이 스스로 광고하게 된다. 새 단축키를 붙이면 여기에도 한 줄을 더한다.
 */
import { useRef } from "react";
import { ELEVATION, INK, LINE, RADIUS, SURFACE } from "@archflow/core";
import { useDismissable } from "./useDismissable.js";

const GROUPS: readonly { title: string; keys: readonly (readonly [keys: string, what: string])[] }[] = [
  {
    title: "파일 · 히스토리",
    keys: [
      ["Mod+S", "저장"],
      ["Mod+Z", "실행 취소"],
      ["Mod+Shift+Z", "다시 실행"],
    ],
  },
  {
    title: "선택",
    keys: [
      ["Shift+클릭", "선택에 더하기·빼기"],
      ["Shift+드래그", "영역으로 선택"],
      ["Alt+클릭", "안쪽 노드 바로 선택"],
      ["Mod+A", "현재 범위 전체 선택"],
      ["Tab / Shift+Tab", "다음·이전 형제"],
      ["Enter", "컨테이너 안으로 들어가기"],
      ["Shift+Enter", "부모 선택"],
      ["Esc", "취소 · 선택 해제 · 밖으로 나가기"],
    ],
  },
  {
    title: "편집",
    keys: [
      ["F2 / Enter", "라벨 편집"],
      ["Mod+D / Alt+드래그", "복제"],
      ["Delete", "삭제"],
      ["화살표 / Shift+화살표", "1px / 10px 이동"],
      ["Mod+드래그", "자동 맞춤 끄고 옮기기"],
      ["E", "연결 도구"],
      ["Tab / 휠", "연결 종류 바꾸기(연결 중)"],
    ],
  },
  {
    title: "정렬 · 그룹",
    keys: [
      ["Alt+A / H / D", "왼쪽·가운데·오른쪽 정렬"],
      ["Alt+W / V / S", "위·가운데·아래 정렬"],
      ["Alt+Shift+H / V", "가로·세로 균등 분산"],
      ["Mod+G / Mod+Shift+G", "그룹 묶기·해제"],
    ],
  },
  {
    title: "보기",
    keys: [
      ["휠 / Mod+휠", "확대·축소 / 천천히"],
      ["Space+드래그", "화면 이동"],
      ["Shift+1", "전체 보기"],
      ["Shift+2", "선택한 것만 크게"],
      ["Shift+0", "100%"],
      ["Mod+.", "접기·펼치기"],
      ["H / Shift+H", "숨기기 / 모두 다시 보이기"],
    ],
  },
  {
    title: "패널",
    keys: [
      ["Mod+\\", "소스 패널"],
      ["Mod+B", "팔레트"],
      ["Mod+Alt+B", "인스펙터"],
      ["?", "이 표"],
    ],
  },
];

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** 표는 `Mod` 로 적고 화면에는 그 컴퓨터의 키 이름을 보여 준다. */
const shown = (keys: string): string => (IS_MAC ? keys.replaceAll("Mod", "⌘").replaceAll("Alt", "⌥") : keys.replaceAll("Mod", "Ctrl"));

export function ShortcutSheet({ onClose }: { onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  useDismissable(true, box, onClose);
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 40,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="단축키"
        tabIndex={-1}
        // 표를 읽다가 누른 키가 뒤의 캔버스를 편집하면 안 된다(`Delete` 가 선택을 지운다). `Esc` 는 App 의
        // 캡처 단계 중재자가 먼저 받으므로 여기서 멈춰도 닫힌다. `Tab` 은 갈 곳이 닫기 버튼뿐이다.
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Tab") e.preventDefault();
        }}
        style={{
          background: SURFACE.panel,
          color: INK.strong,
          border: `1px solid ${LINE.border}`,
          borderRadius: RADIUS.lg,
          boxShadow: ELEVATION.high,
          padding: "16px 20px 20px",
          width: "min(860px, calc(100vw - 48px))",
          maxHeight: "calc(100vh - 48px)",
          boxSizing: "border-box",
          overflowY: "auto",
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>단축키</strong>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="닫기"
            style={{ border: "none", background: "none", color: INK.muted, cursor: "pointer", fontSize: 14 }}
          >
            ✕
          </button>
        </div>
        <div style={{ columns: "240px", columnGap: 28 }}>
          {GROUPS.map((g) => (
            <section key={g.title} style={{ breakInside: "avoid", marginBottom: 16 }}>
              <div style={{ color: INK.muted, fontSize: 11, marginBottom: 4 }}>{g.title}</div>
              {g.keys.map(([keys, what]) => (
                <div
                  key={keys}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "3px 0",
                    borderBottom: `1px solid ${LINE.hairline}`,
                  }}
                >
                  <span>{what}</span>
                  <kbd style={{ fontFamily: "inherit", color: INK.muted, whiteSpace: "nowrap" }}>{shown(keys)}</kbd>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
