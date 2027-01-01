import { describe, expect, it } from "vitest";
import { withThemeModeInSource } from "./themeMode.js";

const edit = (source: string, mode: "light" | "dark"): string => {
  const r = withThemeModeInSource(source, mode);
  if (!r.ok) throw new Error(r.message);
  return r.source;
};

const BODY = `# The shop
version: 1

nodes:
  - id: api   # public
    label: "API"
`;

describe("theme.mode in the source", () => {
  it("appends a theme block, and removing the mode gives the file back byte for byte", () => {
    const dark = edit(BODY, "dark");
    expect(dark).toBe(`${BODY}theme:\n  mode: dark\n`);
    expect(edit(dark, "light")).toBe(BODY);
  });

  it("ends the last line first when the file does not", () => {
    expect(edit("version: 1\nnodes: []", "dark")).toBe("version: 1\nnodes: []\ntheme:\n  mode: dark\n");
  });

  it("adds the key to a block theme and keeps its comments", () => {
    const source = `theme: # look\n    # paper\n    background: "#fff"\n${BODY}`;
    const dark = edit(source, "dark");
    expect(dark).toBe(`theme: # look\n    mode: dark\n    # paper\n    background: "#fff"\n${BODY}`);
    expect(edit(dark, "light")).toBe(source);
  });

  it("changes a mode that is written, and keeps the comment of a removed line", () => {
    const source = `theme:\n  mode: light # for the slides\n  fontSize: 14\n${BODY}`;
    expect(edit(source, "dark")).toBe(source.replace("mode: light", "mode: dark"));
    expect(edit(source, "light")).toBe(`theme:\n  # for the slides\n  fontSize: 14\n${BODY}`);
  });

  it("edits a flow theme", () => {
    expect(edit(`theme: { fontSize: 14 }\n${BODY}`, "dark")).toBe(`theme: { mode: dark, fontSize: 14 }\n${BODY}`);
    expect(edit(`theme: {}\n${BODY}`, "dark")).toBe(`theme: { mode: dark }\n${BODY}`);
    expect(edit(`theme: { mode: dark, fontSize: 14 }\n${BODY}`, "light")).toBe(`theme: { fontSize: 14 }\n${BODY}`);
    expect(edit(`theme: { fontSize: 14, mode: dark }\n${BODY}`, "light")).toBe(`theme: { fontSize: 14 }\n${BODY}`);
    expect(edit(`theme: { mode: dark }\n${BODY}`, "light")).toBe(BODY);
  });

  it("fills a theme without a value", () => {
    expect(edit(`theme:\n${BODY}`, "dark")).toBe(`theme: { mode: dark }\n${BODY}`);
  });

  it("leaves a document that is already so", () => {
    expect(edit(BODY, "light")).toBe(BODY);
    const dark = `theme:\n  mode: dark\n${BODY}`;
    expect(edit(dark, "dark")).toBe(dark);
  });

  it("refuses what it cannot edit without touching something else", () => {
    const alias = `x-look: &look { mode: dark }\ntheme: *look\n${BODY}`;
    expect(withThemeModeInSource(alias, "light").ok).toBe(false);
    const merged = `x-look: &look { mode: dark }\ntheme:\n  <<: *look\n${BODY}`;
    expect(withThemeModeInSource(merged, "light").ok).toBe(false);
  });
});
