/**
 * The layout defects of one view that the whole document does not have.
 *
 * A view draws other lines and boxes than the whole document: `collapse` and `expand` change the boxes and
 * merge edges, and a line in focus is not bundled with a faded one. Its diagnostics are therefore worded
 * differently even where the defect is the same one (`a -> b` is `a -> card` once `b` is inside the card
 * `card`, a list is shorter, a count differs), so comparing messages is not enough. What makes two
 * diagnostics the same defect depends on the code:
 *
 * - W401: the same text of the same node, which reads the same in both.
 * - W405, W406, W408, W411: the same place in the document. They are about what is written there, not about
 *   a position in the picture. A line merged from several edges shows `×N` instead of their labels, so
 *   W405 counts only if its edge has no label in the document.
 * - W402, W403, W404, W407, W409, W410, W412: the same **two things** in each other's way, where a line is the
 *   source edges it stands for. One such diagnostic lists several pairs, and W403 all of the picture. If
 *   any of them is new it is kept as `check --view` prints it, known pairs and the count included.
 *
 * A code that is not listed is compared by place and message: repeating a defect is better than losing it.
 */
import type { Diagnostic, ResolvedModel, Scene, SceneEdge, SceneNode } from "@archflow/core";
import { lintScene } from "@archflow/scene";
import type { LintContext } from "@archflow/scene";

const BY_PLACE = new Set(["W405", "W406", "W408", "W411"]);
const BY_PAIR = new Set(["W402", "W403", "W404", "W407", "W409", "W410", "W412"]);
/** In these the edge of the path and the other thing cannot change places: it is the label or the line of that edge. */
const DIRECTED = new Set(["W409", "W412"]);

/** `found`: the layout diagnostics of `whole`, the Scene of the whole document. */
export function defectsOnlyIn(
  view: Scene,
  whole: Scene,
  found: readonly Diagnostic[],
  ctx: LintContext & { model: ResolvedModel },
): Diagnostic[] {
  const place = (d: Diagnostic): string => JSON.stringify([d.code, d.path]);
  const text = (d: Diagnostic): string => JSON.stringify([d.code, d.path, d.message]);
  const places = new Set(found.map(place));
  const texts = new Set(found.map(text));
  const isLabelled = (d: Diagnostic): boolean => !!ctx.model.edges[Number(d.path[1])]?.label?.trim();
  const inView = new Pairs(view, ctx);
  const inWhole = new Pairs(whole, ctx);

  return lintScene(view, ctx).filter((d) => {
    if (texts.has(text(d))) return false;
    if (BY_PLACE.has(d.code)) return !places.has(place(d)) && !(d.code === "W405" && isLabelled(d));
    if (BY_PAIR.has(d.code)) return inView.of(d).some(([a, b]) => !inWhole.has(d.code, a, b));
    return true;
  });
}

interface Part {
  /** The node, or the source edges the line stands for. */
  ids: readonly string[];
  isEdge: boolean;
  path: string;
}

/**
 * Which two things a diagnostic is about. The message names them but shortens long lists, so they come
 * from running the same lint on the Scene with everything but the two left out.
 */
class Pairs {
  private readonly scene: Scene;
  private readonly ctx: LintContext;
  private readonly nodes: Part[];
  private readonly edges: Part[];

  constructor(scene: Scene, { nodePath, edgePath, fontSize, model }: LintContext & { model: ResolvedModel }) {
    // Without the model there is no search for a better sibling order (W408), which is slow. In dark mode
    // the model also gives the lint the styles as written, so they are put in here.
    const styles = new Map(model.edges.map((e) => [e.id, e.style]));
    this.ctx = { nodePath, edgePath, fontSize };
    this.scene = {
      ...scene,
      theme: { ...scene.theme, mode: "light" },
      edges: scene.edges.map((e) => ({ ...e, style: styles.get(e.id) ?? e.style })),
    };
    this.nodes = scene.nodes.filter((n) => !n.hidden).map((n) => this.nodePart(n));
    this.edges = scene.edges.filter((e) => !e.hidden).map((e) => this.edgePart(e));
  }

  /** The pairs `d`, a diagnostic of this Scene, lists. */
  of(d: Diagnostic): (readonly [Part, Part])[] {
    if (d.code === "W403") {
      return this.edges.flatMap((a, i) => this.edges.slice(i + 1).map((b) => [a, b] as const))
        .filter(([a, b]) => this.meet("W403", a, b));
    }
    const path = JSON.stringify(d.path);
    const subject = (d.code === "W407" ? this.nodes : this.edges).find((p) => p.path === path);
    if (!subject) return [];
    // W404 has one diagnostic for the boxes or titles under a label and one for the other labels. W409 has one
    // for the titles on a line and one for the lines on a label.
    const isAboutNodes = this.lint([subject, ...this.nodes]).some((o) => o.code === d.code && o.message === d.message);
    return (isAboutNodes ? this.nodes : this.edges)
      .filter((o) => o !== subject && this.lint([subject, o]).some((x) => x.code === d.code && JSON.stringify(x.path) === path))
      .map((o) => [subject, o] as const);
  }

  /** Whether the same two things, of this Scene or another one of the document, have the defect here. */
  has(code: string, a: Part, b: Part): boolean {
    const as = this.counterparts(a);
    const bs = this.counterparts(b);
    return as.some((x) => bs.some((y) => x !== y && this.meet(code, x, y)));
  }

  /** Of a directed code `a` is the edge with the path. The other codes read the same both ways. */
  private meet(code: string, a: Part, b: Part): boolean {
    return this.lint([a, b]).some((d) => d.code === code && (!DIRECTED.has(code) || JSON.stringify(d.path) === a.path));
  }

  private counterparts(p: Part): Part[] {
    return (p.isEdge ? this.edges : this.nodes).filter((o) => o.ids.some((id) => p.ids.includes(id)));
  }

  private lint(parts: readonly Part[]): Diagnostic[] {
    const ids = (isEdge: boolean) => new Set(parts.filter((p) => p.isEdge === isEdge).flatMap((p) => p.ids));
    const nodes = ids(false);
    const edges = ids(true);
    return lintScene({
      ...this.scene,
      // Hidden instead of removed: the lint reads the parents of a node from the list.
      nodes: this.scene.nodes.map((n) => (nodes.has(n.id) || n.hidden ? n : { ...n, hidden: true })),
      edges: this.scene.edges.filter((e) => edges.has(e.sources[0] ?? e.id)),
    }, this.ctx);
  }

  private nodePart(n: SceneNode): Part {
    return { ids: [n.id], isEdge: false, path: JSON.stringify(this.ctx.nodePath(n.id)) };
  }

  private edgePart(e: SceneEdge): Part {
    const ids = e.sources.length ? e.sources : [e.id];
    return { ids, isEdge: true, path: JSON.stringify(this.ctx.edgePath(ids[0]!)) };
  }
}
