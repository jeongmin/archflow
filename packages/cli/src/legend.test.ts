/**
 * The legend of line kinds, from the document to the SVG (docs/guide/yaml.md, "The legend"). Both
 * renderers draw the entries of `Scene.legend`, so what is tested here holds on the canvas too.
 */
import { describe, expect, it } from "vitest";
import { applyOpsToSource } from "@archflow/io";
import { render } from "./render.js";

const DOC = `version: 1
kinds:
  req: {label: Request, color: "#2563eb", width: 2}
  evt: {label: Event, dash: dashed, animated: true}
  idle: {label: Unused, color: "#dc2626"}
nodes:
  - {id: a}
  - {id: b}
  - {id: c}
edges:
  - "a -> b : evt"
  - "b -> c : req"
views:
  - {id: events, match: {kinds: [evt]}}
  - {id: only-events, match: {kinds: [evt]}, others: hide}
`;

async function drawn(source: string, opts: { view?: string; theme?: "light" | "dark" } = {}) {
  const r = await render(source, { html: false, ...opts });
  expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return { scene: r.scene!, svg: r.svg! };
}

const kinds = async (source: string, view?: string): Promise<string[]> =>
  (await drawn(source, view ? { view } : {})).scene.legend?.entries.map((e) => e.kind) ?? [];

const withKinds = (kindLines: string, edges: string, top = ""): string =>
  `version: 1\n${top}kinds:\n${kindLines}nodes:\n  - {id: a}\n  - {id: b}\n  - {id: c}\nedges:\n${edges}`;

describe("which kinds the legend lists", () => {
  it("lists the kinds of the lines drawn, in the order of `kinds`", async () => {
    expect(await kinds(DOC)).toEqual(["req", "evt"]);
  });

  it("draws none for lines that all look the same, unless `legend: true`", async () => {
    const one = withKinds("  req: {label: Request}\n  also: {label: Also}\n", '  - "a -> b : req"\n  - "b -> c : also"\n');
    expect(await kinds(one)).toEqual([]);
    expect(await kinds(`legend: true\n${one}`)).toEqual(["req", "also"]);
  });

  it("never draws it under `legend: false`", async () => {
    const { scene, svg } = await drawn(`${DOC}legend: false\n`);
    expect(scene.legend).toBeUndefined();
    expect(svg).not.toContain("af-legend");
  });

  it("counts plain lines as a look, and lists them only under a label of the document", async () => {
    const edges = '  - "a -> b"\n  - "b -> c : req"\n';
    const req = '  req: {label: Request, color: "#2563eb"}\n';
    expect(await kinds(withKinds(req, edges))).toEqual(["req"]);
    expect(await kinds(withKinds(`${req}  default: {label: Link}\n`, edges))).toEqual(["req", "default"]);
    expect(await kinds(withKinds(`  default: {label: Link}\n${req}`, edges))).toEqual(["default", "req"]);
    // Nothing to list.
    expect(await kinds(`legend: true\nversion: 1\nnodes: [{id: a}, {id: b}]\nedges: ["a -> b"]\n`)).toEqual([]);
  });

  it("keeps it in a view that dims, and lists what is left in a view that hides", async () => {
    expect(await kinds(DOC, "events")).toEqual(["req", "evt"]);
    // One kind left: no legend by default.
    expect(await kinds(DOC, "only-events")).toEqual([]);
    expect(await kinds(`${DOC}legend: true\n`, "only-events")).toEqual(["evt"]);
  });
});

describe("the legend in the picture", () => {
  it("sits under the picture, inside the bounds, and moves nothing", async () => {
    const { scene } = await drawn(DOC);
    const { scene: without } = await drawn(`${DOC}legend: false\n`);
    const legend = scene.legend!;
    expect(scene.nodes).toEqual(without.nodes);
    expect(scene.edges).toEqual(without.edges);
    expect(legend.rect.x).toBe(without.bounds.x);
    expect(legend.rect.y).toBeGreaterThan(without.bounds.y + without.bounds.h);
    expect(scene.bounds.y + scene.bounds.h).toBe(legend.rect.y + legend.rect.h);
  });

  it("draws one group with an entry for each kind, the dash kept and no flow", async () => {
    const { svg } = await drawn(DOC);
    const group = svg.slice(svg.indexOf('<g class="af-legend">'), svg.indexOf("</svg>"));
    expect(group.match(/class="af-legend-entry"/g)).toHaveLength(2);
    expect(group).toContain(">Request</text>");
    expect(group).toContain('stroke-dasharray="6 5"');
    expect(group).not.toContain("af-flow");
    expect((await drawn(DOC)).svg).toBe(svg);
  });

  it("converts the colors in dark mode", async () => {
    const { scene } = await drawn(DOC, { theme: "dark" });
    const line = scene.edges.find((e) => e.kind === "req")!.style.color;
    expect(line).not.toBe("#2563eb");
    expect(scene.legend!.entries[0]!.style.color).toBe(line);
  });

  it("wraps entries wider than the picture, and widens it for a label wider than that", async () => {
    const long = "A label that is far longer than this small picture is wide ".repeat(3).trim();
    const source = withKinds(
      `  req: {label: "${long}", color: "#2563eb"}\n  evt: {label: Event, dash: dashed}\n`,
      '  - "a -> b : evt"\n  - "a -> c : req"\n',
    );
    const { scene, svg } = await drawn(source);
    const [first, second] = scene.legend!.entries;
    expect(second!.x1).toBe(first!.x1);
    expect(second!.y).toBeGreaterThan(first!.y);
    expect(svg).toContain(`>${long}</text>`);
    expect(scene.bounds.w).toBeGreaterThanOrEqual(scene.legend!.rect.w);
  });
});

describe("the `legend` key", () => {
  it("must be a boolean", async () => {
    const r = await render(`${DOC}legend: below\n`, { html: false });
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({ code: "E104", path: ["legend"], message: "Wrong type; expected boolean" }),
    );
  });

  it("stays as written when a patch edits the document", () => {
    const out = applyOpsToSource(`legend: false # off\n${DOC}`, [{ op: "node.set", id: "a", field: "label", value: "A" }]);
    expect(out).toContain("legend: false # off\n");
  });
});
