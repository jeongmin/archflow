import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "./store/editorStore.js";
import {
  parseInput,
  parseRecent,
  pushRecent,
  rankCommands,
  RECENT_LIMIT,
  searchNodes,
  searchViews,
  type PaletteCommand,
} from "./commandPalette.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}

const cmd = (id: string, group: PaletteCommand["group"], title: string, extra: Partial<PaletteCommand> = {}): PaletteCommand => ({
  id,
  group,
  title,
  disabled: null,
  run: () => {},
  ...extra,
});

const COMMANDS: PaletteCommand[] = [
  cmd("file.save", "File", "저장", { keywords: ["save"] }),
  cmd("align.left", "Arrange", "왼쪽 정렬", { keywords: ["좌측 정렬"] }),
  cmd("align.right", "Arrange", "오른쪽 정렬"),
  cmd("align.hcenter", "Arrange", "가로 가운데 정렬", { disabled: "Select two or more" }),
  cmd("collapse.all", "View", "모두 접기"),
];

const titles = (sections: ReturnType<typeof rankCommands>): string[][] =>
  sections.map((s) => [s.title, ...s.items.map((i) => i.cmd.title)]);

describe("parseInput", () => {
  it("picks the mode from the prefix", () => {
    expect(parseInput("정렬")).toEqual({ mode: "command", query: "정렬" });
    expect(parseInput("@encoder")).toEqual({ mode: "node", query: "encoder" });
    expect(parseInput("@ encoder")).toEqual({ mode: "node", query: "encoder" });
    expect(parseInput(":인증")).toEqual({ mode: "view", query: "인증" });
  });

  it("treats `#` as no prefix: there is no filter bar, so it goes to command search", () => {
    expect(parseInput("#caption")).toEqual({ mode: "command", query: "#caption" });
  });

  it("treats a prefix in the middle as ordinary text", () => {
    expect(parseInput("a@b").mode).toBe("command");
  });
});

describe("rankCommands", () => {
  it("lists recent commands (if any) then everything in §6 group order for an empty query", () => {
    expect(titles(rankCommands(COMMANDS, "", []))).toEqual([
      ["File", "저장"],
      ["Arrange", "왼쪽 정렬", "오른쪽 정렬", "가로 가운데 정렬"],
      ["View", "모두 접기"],
    ]);
    expect(titles(rankCommands(COMMANDS, "", ["collapse.all", "gone.cmd", "file.save"]))[0]).toEqual([
      "Recent",
      "모두 접기",
      "저장",
    ]);
  });

  it("lists only matches for a query, groups by best score and rows within a group by score", () => {
    const r = rankCommands(COMMANDS, "정렬", []);
    expect(titles(r)).toEqual([["Arrange", "왼쪽 정렬", "오른쪽 정렬", "가로 가운데 정렬"]]);
    expect(r[0]!.items[0]!.indices).toEqual([3, 4]);
  });

  it("keeps unavailable commands but ranks them lower within the same score band", () => {
    const r = rankCommands(COMMANDS, "가운데", []);
    expect(titles(r)).toEqual([["Arrange", "가로 가운데 정렬"]]);
    expect(r[0]!.items[0]!.cmd.disabled).not.toBeNull();
  });

  it("also matches by keyword, with no bold positions", () => {
    const r = rankCommands(COMMANDS, "save", []);
    expect(titles(r)).toEqual([["File", "저장"]]);
    expect(r[0]!.items[0]!.indices).toEqual([]);
  });

  it("finds by initial consonants", () => {
    expect(titles(rankCommands(COMMANDS, "ㅁㄷㅈㄱ", []))).toEqual([["View", "모두 접기"]]);
  });

  it("lets recent use flip the order of similar scores", () => {
    const plain = rankCommands(COMMANDS, "쪽 정렬", []);
    expect(plain[0]!.items.map((i) => i.cmd.id)).toEqual(["align.left", "align.right"]);
    const withRecent = rankCommands(COMMANDS, "쪽 정렬", ["align.right"]);
    expect(withRecent[0]!.items.map((i) => i.cmd.id)).toEqual(["align.right", "align.left"]);
  });
});

describe("searchNodes", () => {
  it("keeps document order for an empty query", async () => {
    const s = (await loaded()).getState();
    expect(searchNodes(s.model, s.scene, "").slice(0, 3).map((h) => h.id)).toEqual(["user", "waf", "cloud"]);
  });

  it("ranks the label above the id, per the field weights of §5.4", async () => {
    const s = (await loaded()).getState();
    const hits = searchNodes(s.model, s.scene, "postgre");
    expect(hits[0]).toMatchObject({ id: "rds", field: "label", indices: [0, 1, 2, 3, 4, 5, 6] });
  });

  it("reports the field and value when a non-label field matches", async () => {
    const s = (await loaded()).getState();
    const bySub = searchNodes(s.model, s.scene, "FFmpeg")[0];
    expect(bySub).toMatchObject({ id: "encoder", field: "sublabel", matched: "Encoder (FFmpeg)", indices: [] });
    const byEndpoint = searchNodes(s.model, s.scene, "/auth/sess")[0];
    expect(byEndpoint).toMatchObject({ id: "signin", field: "endpoint" });
    const byTag = searchNodes(s.model, s.scene, "svc").find((h) => h.id === "svcs");
    expect(byTag?.field).not.toBe("tag"); // id `svcs` outweighs tag `svc`
  });

  it("joins the parent path with labels", async () => {
    const s = (await loaded()).getState();
    const clips = searchNodes(s.model, s.scene, "clips")[0]!;
    expect(clips.parentPath).toBe("AWS production › App server (EC2) › Services (signed-in session)");
    expect(searchNodes(s.model, s.scene, "User")[0]!.parentPath).toBe("");
  });

  it("finds nodes inside a collapsed container too, and marks them not visible", async () => {
    const store = await loaded();
    await store.toggleSessionCollapse("live-captions");
    const s = store.getState();
    expect(searchNodes(s.model, s.scene, "lambda")[0]).toMatchObject({ id: "lambda", hidden: true });
    expect(searchNodes(s.model, s.scene, "encoder")[0]).toMatchObject({ id: "encoder", hidden: false });
  });

  it("returns an empty list without a document", () => {
    expect(searchNodes(null, null, "x")).toEqual([]);
  });
});

describe("searchViews", () => {
  it("puts `All` first, keeps the chip order and marks the current view", async () => {
    const s = (await loaded()).getState();
    const hits = searchViews(s.model, s.viewState.activeViewId, "");
    expect(hits.map((h) => [h.id, h.label, h.active])).toEqual([
      [null, "All", false],
      ["auth-view", "Auth", true],
      ["caption-view", "Caption path", false],
      ["overview", "Overview", false],
    ]);
  });

  it("finds by label or id", async () => {
    const s = (await loaded()).getState();
    expect(searchViews(s.model, null, "caption").map((h) => h.id)).toEqual(["caption-view"]);
    expect(searchViews(s.model, null, "overview").map((h) => h.id)).toEqual(["overview"]);
    // Hangul initial consonants work on view labels too.
    const views = s.model!.views.map((v) => (v.id === "overview" ? { ...v, label: "조감도" } : v));
    const korean = { ...s.model!, views };
    expect(searchViews(korean, null, "ㅈㄱㄷ").map((h) => h.id)).toEqual(["overview"]);
  });
});

describe("Recent", () => {
  it("prepends, removes duplicates and limits the length", () => {
    expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    const long = Array.from({ length: RECENT_LIMIT }, (_, i) => `c${i}`);
    expect(pushRecent(long, "new")).toHaveLength(RECENT_LIMIT);
    expect(pushRecent(long, "new")[0]).toBe("new");
  });

  it("treats a broken stored value as an empty list", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("{")).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('["a", 3, "b"]')).toEqual(["a", "b"]);
  });
});
