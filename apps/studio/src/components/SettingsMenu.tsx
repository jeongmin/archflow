/**
 * 설정 기어 — 03-ux §1.2. 테마 · 그리드 스냅 · 자동 저장 · 카메라 동기화 · 단축키 보기.
 *
 * 값은 [[settings]]·[[theme]] 스토어가 갖고 여기는 그것을 그리기만 한다. 상태바의 스냅 토글·테마
 * 세그먼트가 같은 스토어를 보므로 두 자리가 갈리지 않는다.
 */
import { useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { ACCENT, ELEVATION, INK, LINE, RADIUS, SURFACE } from "@archflow/core";
import { getSettings, setSettings, SNAP_STEPS, subscribeSettings } from "../settings.js";
import { seg, segRadius } from "./inspectorShell.js";
import { ThemeSegments } from "./ThemeSegments.js";
import { useDismissable } from "./useDismissable.js";

const row: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
  padding: "8px 10px",
  fontSize: 12,
  color: INK.strong,
};

function Label({ text, hint }: { text: string; hint?: string }) {
  return (
    <span>
      {text}
      {hint !== undefined && <span style={{ display: "block", fontSize: 11, color: INK.muted }}>{hint}</span>}
    </span>
  );
}

function Toggle(props: { text: string; hint: string; checked: boolean; onChange(on: boolean): void }) {
  return (
    <label style={{ ...row, cursor: "pointer" }}>
      <Label text={props.text} hint={props.hint} />
      <input
        type="checkbox"
        role="switch"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        style={{ accentColor: ACCENT.base, margin: 0 }}
      />
    </label>
  );
}

export function SettingsMenu({ buttonStyle, onShowShortcuts }: { buttonStyle: CSSProperties; onShowShortcuts(): void }) {
  const s = useSyncExternalStore(subscribeSettings, getSettings);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const close = (): void => setAt(null);
  useDismissable(at !== null, box, close);

  const open = (): void => {
    const r = box.current!.getBoundingClientRect();
    setAt({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  };
  const steps: { key: string; label: ReactNode; active: boolean; pick(): void }[] = [
    { key: "off", label: "Off", active: !s.snap, pick: () => setSettings({ snap: false }) },
    ...SNAP_STEPS.map((step) => ({
      key: String(step),
      label: `${step}px`,
      active: s.snap && s.snapStep === step,
      pick: () => setSettings({ snap: true, snapStep: step }),
    })),
  ];

  return (
    <span
      ref={box}
      style={{
        // 툴바는 좁으면 가로로 스크롤된다. 맨 끝의 기어가 밀려나면 있는 줄도 모르므로 오른쪽에 붙여 둔다.
        // `sticky` 는 쌓임 맥락을 만든다 — z 를 여기에 줘야 아래로 열린 메뉴가 캔버스 배너 위에 뜬다.
        position: "sticky",
        // 툴바의 오른쪽 여백(12px)까지 덮는다 — 안 덮으면 그 틈으로 밑의 버튼이 비친다.
        right: -12,
        margin: "0 -12px 0 0",
        padding: "0 12px 0 0",
        zIndex: 30,
        flex: "0 0 auto",
        background: SURFACE.raised,
      }}
    >
      <button
        type="button"
        style={{ ...buttonStyle, background: at !== null ? ACCENT.soft : SURFACE.panel }}
        onClick={() => (at === null ? open() : close())}
        title="Settings"
        aria-label="Settings"
        aria-haspopup="dialog"
        aria-expanded={at !== null}
      >
        ⚙
      </button>
      {at !== null && (
        <div
          role="dialog"
          aria-label="Settings"
          style={{
            // `fixed` 여야 한다 — 툴바가 `overflow-x: auto` 라 `absolute` 로 두면 48px 안에서 잘린다.
            position: "fixed",
            ...at,
            width: 300,
            background: SURFACE.panel,
            border: `1px solid ${LINE.border}`,
            borderRadius: RADIUS.md,
            boxShadow: ELEVATION.high,
            padding: 4,
          }}
        >
          <div style={row}>
            <Label text="Theme" />
            <ThemeSegments />
          </div>
          <div style={row}>
            <Label text="Grid snap" />
            <span role="group" aria-label="Grid snap" style={{ display: "inline-flex" }}>
              {steps.map((item, i) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={item.active}
                  onClick={item.pick}
                  style={{ ...seg(item.active, true), ...segRadius(i, steps.length) }}
                >
                  {item.label}
                </button>
              ))}
            </span>
          </div>
          <Toggle
            text="Autosave"
            hint="Saves 2 seconds after you stop editing"
            checked={s.autoSave}
            onChange={(autoSave) => setSettings({ autoSave })}
          />
          <Toggle
            text="Camera follows source"
            hint="The canvas follows when you move the cursor in the source"
            checked={s.cameraSync}
            onChange={(cameraSync) => setSettings({ cameraSync })}
          />
          <button
            type="button"
            onClick={() => {
              close();
              onShowShortcuts();
            }}
            style={{
              ...row,
              width: "100%",
              border: "none",
              borderTop: `1px solid ${LINE.hairline}`,
              background: "none",
              fontFamily: "inherit",
              cursor: "pointer",
            }}
          >
            <Label text="Keyboard shortcuts" />
            <span style={{ color: INK.faint }}>?</span>
          </button>
        </div>
      )}
    </span>
  );
}
