import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { connectedTargets, sameTagTargets, sameVariantTargets, type ExpandResult } from "./selectionExpand.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(source = fixtureSource) {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", source));
  await store.load(source);
  // The fixture opens in `auth-view` (dim, not hidden). Set to `All` to show the check is view
  // independent.
  await store.setActiveView(null);
  return store;
}
const node = (id: string): SelectionTarget => ({ kind: "node", id });
const edge = (id: string): SelectionTarget => ({ kind: "edge", id });
const ids = (r: ExpandResult): string[] => (r.ok ? r.targets.map((t) => t.id) : [`!${r.message}`]);

describe("sameVariantTargets", () => {
  it("picks visible nodes of the same variant in document order", async () => {
    const s = (await loaded()).getState();
    expect(ids(sameVariantTargets(s.model, s.scene, [node("apigw")]))).toEqual(["rds", "apigw", "lambda", "caption"]);
  });

  it("takes the union of those variants when several nodes are selected", async () => {
    const s = (await loaded()).getState();
    expect(ids(sameVariantTargets(s.model, s.scene, [node("user"), node("encoder-host")]))).toEqual([
      "user",
      "waf",
      "app-server",
      "encoder-host",
    ]);
  });

  it("rejects if only nodes without a written variant are selected", async () => {
    const s = (await loaded()).getState();
    expect(ids(sameVariantTargets(s.model, s.scene, [node("nginx")]))).toEqual(["!The selected nodes have no variant"]);
  });

  it("rejects with no selection", async () => {
    const s = (await loaded()).getState();
    expect(sameVariantTargets(s.model, s.scene, []).ok).toBe(false);
  });

  it("does not pick nodes inside a collapsed container: selection is only what is visible", async () => {
    const store = await loaded();
    await store.toggleSessionCollapse("live-captions");
    const s = store.getState();
    expect(ids(sameVariantTargets(s.model, s.scene, [node("rds")]))).toEqual(["rds"]);
  });
});

describe("sameTagTargets", () => {
  it("picks nodes that have any of the selected nodes' tags", async () => {
    const src = fixtureSource
      .replace("{id: encoder, label: encoder,", "{id: encoder, tags: [svc, encoder], label: encoder,")
      .replace("{id: rds, label: PostgreSQL,", "{id: rds, tags: [encoder], label: PostgreSQL,");
    const s = (await loaded(src)).getState();
    expect(ids(sameTagTargets(s.model, s.scene, [node("svcs")]))).toEqual(["svcs", "encoder"]);
    expect(ids(sameTagTargets(s.model, s.scene, [node("encoder")]))).toEqual(["svcs", "encoder", "rds"]);
  });

  it("rejects with no tags", async () => {
    const s = (await loaded()).getState();
    expect(ids(sameTagTargets(s.model, s.scene, [node("encoder")]))).toEqual(["!The selected nodes have no tags"]);
  });
});

describe("connectedTargets", () => {
  it("keeps the selection first and appends neighbors linked by on-screen edges in document order", async () => {
    const s = (await loaded()).getState();
    expect(ids(connectedTargets(s.scene, [node("encoder")]))).toEqual(["encoder", "nginx", "signin", "rds", "apigw"]);
  });

  it("includes both ends when an edge is selected", async () => {
    const s = (await loaded()).getState();
    const e = s.scene!.edges.find((x) => x.from === "user" && x.to === "waf")!;
    expect(ids(connectedTargets(s.scene, [edge(e.id)]))).toEqual(["user", "waf"]);
  });

  it("treats the container as the neighbor for an edge lifted to a collapsed container", async () => {
    const store = await loaded();
    await store.toggleSessionCollapse("live-captions");
    const s = store.getState();
    const r = ids(connectedTargets(s.scene, [node("encoder")]));
    expect(r).toContain("live-captions");
    expect(r).not.toContain("apigw");
  });

  it("rejects with no selection", async () => {
    const s = (await loaded()).getState();
    expect(ids(connectedTargets(s.scene, []))).toEqual(["!Select a node or edge first"]);
  });
});
