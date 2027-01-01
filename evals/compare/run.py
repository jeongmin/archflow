#!/usr/bin/env python3
"""Benchmark comparing Archflow, Mermaid and D2.

Renders the same scenario (scenario/) with all three tools and measures two things.

  Test 1  first-draft quality  Prints the Archflow diagnostics (W403 crossings, W404 label
                               overlaps and so on). Mermaid and D2 have no diagnostics, so
                               a person looks at their PNGs.
  Test 2  edit stability       Applies the same three edits (E1 add a web client, E2 insert an
                               order queue, E3 remove Telegram) and reads from the SVG how far
                               the centers of the unchanged leaf boxes moved at each step
                               (more than 20px = moved).

Run:
  python3 evals/compare/run.py [output folder]      # default: $TMPDIR/archflow-compare

Tools:
  - Archflow  `npm run cli` in this repository (always runs)
  - D2        `d2` on PATH (skipped if missing). Drawn with `--layout elk`.
  - Mermaid   environment variable MMDC=<path to mmdc> (skipped if missing). To use the system
              Chrome, also pass MMDC_PUPPETEER=<puppeteer.json>.

README.md holds the first results (2026-12-20) and how to read them.
"""
import base64, json, math, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
SCN = os.path.join(HERE, "scenario")
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "archflow-compare")
MMDC = os.environ.get("MMDC")
PUPPETEER = os.environ.get("MMDC_PUPPETEER")
D2 = shutil.which("d2")
LEAVES = {"android", "desktop", "gateway", "order", "risk", "sync", "pg", "redis", "auth", "rest", "ws", "tg"}
PARENT = {c: p for p, cs in {"server": ["gateway", "order", "risk", "sync"], "data": ["pg", "redis"],
                             "ext": ["auth", "rest", "ws", "tg"]}.items() for c in cs}


def sh(args, cwd=None):
    subprocess.run(args, cwd=cwd, check=True, capture_output=True)


def read(name):
    with open(os.path.join(SCN, name), encoding="utf-8") as f:
        return f.read()


def must_replace(s, old, new):
    assert s.count(old) == 1, f"the text to edit must occur exactly once: {old!r}"
    return s.replace(old, new)


# ---- Three edits (same meaning, only the syntax differs per tool) ----
def mm_edits(s):
    v = [s]
    s = must_replace(s, "    desktop[Desktop app]\n", "    desktop[Desktop app]\n    web[Web]\n") \
        + "  web <-->|Place order · refresh| gateway\n"; v.append(s)
    s = must_replace(s, "    sync[Position sync]\n", "    sync[Position sync]\n    queue[Order queue]\n")
    s = must_replace(s, "  order -->|Market order| rest\n", "  order -->|Enqueue order| queue\n  queue -->|Market order| rest\n"); v.append(s)
    s = must_replace(s, "    tg[Telegram alerts]\n", "")
    s = must_replace(s, "  sync -.->|Fill message| tg\n", ""); v.append(s)
    return v


def d2_edits(s):
    v = [s]
    s = must_replace(s, "  desktop: Desktop app\n", "  desktop: Desktop app\n  web: Web\n") \
        + "clients.web <-> server.gateway: Place order · refresh\n"; v.append(s)
    s = must_replace(s, "  sync: Position sync\n", "  sync: Position sync\n  queue: Order queue\n")
    s = must_replace(s, "server.order -> ext.rest: Market order\n",
                     "server.order -> server.queue: Enqueue order\nserver.queue -> ext.rest: Market order\n"); v.append(s)
    s = must_replace(s, "  tg: Telegram alerts\n", "")
    s = must_replace(s, "server.sync -> ext.tg: Fill message {class: evt}\n", ""); v.append(s)
    return v


def af_edits(s, indent, web_edges):
    """indent: indentation of the leaf items. web_edges: edge lines that E1 appends."""
    v = [s]
    s = must_replace(s, f"{indent}- {{id: desktop, label: Desktop app}}\n",
                     f"{indent}- {{id: desktop, label: Desktop app}}\n{indent}- {{id: web, label: Web}}\n") + web_edges; v.append(s)
    s, n = re.subn(r"(" + re.escape(indent) + r"- \{id: sync, label: Position sync[^\n]*\n)", r"\1" + indent + "- {id: queue, label: Order queue}\n", s)
    assert n == 1
    s = must_replace(s, '  - "order -> rest : req | Market order"\n',
                     '  - "order -> queue : req | Enqueue order"\n  - "queue -> rest : req | Market order"\n'); v.append(s)
    s, n = re.subn(re.escape(indent) + r"- \{id: tg, label: Telegram alerts[^\n]*\n", "", s)
    assert n == 1
    s = must_replace(s, '  - "sync -> tg : evt | Fill message"\n', ""); v.append(s)
    return v


FINAL_EDITS = lambda s: af_edits(s, "          ", '  - "web <-> gateway : req | Place order · refresh"\n')
FIRST_EDITS = lambda s: af_edits(s, "      ", '  - "web -> gateway : req | Place order"\n  - "gateway -> web : evt | Refresh"\n')


# ---- Read leaf centers from the SVG ----
def mm_pos(svg):
    return {m.group(1): (float(m.group(2)), float(m.group(3))) for m in re.finditer(
        r'<g class="node[^"]*" id="my-svg-flowchart-([a-z]+)-\d+"[^>]*transform="translate\(([-\d.]+), ([-\d.]+)\)"', svg)}


def d2_pos(svg):
    out = {}
    for m in re.finditer(r'<g class="([A-Za-z0-9+/=]+)"><g class="shape"\s*>(.*?)</g>', svg):
        try:
            key = base64.b64decode(m.group(1)).decode()
        except Exception:
            continue
        if "." not in key or "->" in key:
            continue
        leaf, body = key.split(".")[-1], m.group(2)
        r = re.search(r'<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"', body)
        if r:
            x, y, w, h = map(float, r.groups()); out[leaf] = (x + w / 2, y + h / 2); continue
        p = re.search(r'd="M ?([-\d.]+) ([-\d.]+)', body)
        if p:
            out[leaf] = (float(p.group(1)), float(p.group(2)))
    return out


def af_rects(svg):
    rects = {m.group(1): tuple(map(float, m.groups()[1:])) for m in re.finditer(
        r'data-id="([a-z]+)"[^>]*><rect class="af-box" x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"', svg)}
    # A cylinder (`shape: cylinder`) is a path drawn inside the same rectangle:
    # "M x1 top A rx ry 0 0 1 x2 top V bottom ...", where top and bottom are one cap radius inside it.
    for m in re.finditer(r'data-id="([a-z]+)"[^>]*><path class="af-box" d="M([-\d.]+) ([-\d.]+)A[\d.]+ ([\d.]+) 0 0 1 '
                         r'([-\d.]+) [-\d.]+V([-\d.]+)', svg):
        x1, top, ry, x2, bottom = map(float, m.groups()[1:])
        rects[m.group(1)] = (x1, top - ry, x2 - x1, bottom - top + 2 * ry)
    return rects


def af_pos(svg):
    return {k: (x + w / 2, y + h / 2) for k, (x, y, w, h) in af_rects(svg).items()}


def svg_width(path):
    with open(path, encoding="utf-8") as f:
        return float(re.search(r'viewBox="[-\d.]+ [-\d.]+ ([\d.]+)', f.read()).group(1))


def render(tool, src, path):
    """path: output path without an extension. Writes the SVG and PNG and returns the leaf centers."""
    if tool == "mm":
        with open(path + ".mmd", "w", encoding="utf-8") as f: f.write(src)
        extra = ["-p", PUPPETEER] if PUPPETEER else []
        sh([MMDC, *extra, "-i", path + ".mmd", "-o", path + ".svg"])
        sh([MMDC, *extra, "-i", path + ".mmd", "-o", path + ".png", "-s", "2", "-b", "white"])
        return mm_pos(open(path + ".svg", encoding="utf-8").read())
    if tool == "d2":
        with open(path + ".d2", "w", encoding="utf-8") as f: f.write(src)
        sh([D2, "--layout", "elk", path + ".d2", path + ".svg"])
        sh([D2, "--layout", "elk", path + ".d2", path + ".png"])
        return d2_pos(open(path + ".svg", encoding="utf-8").read())
    with open(path + ".arch.yaml", "w", encoding="utf-8") as f: f.write(src)
    sh(["npm", "run", "-s", "cli", "--", "export", path + ".arch.yaml", "--svg", path + ".svg", "--png", path + ".png"], cwd=REPO)
    return af_pos(open(path + ".svg", encoding="utf-8").read())


def measure(tool, versions, tag):
    pos = [render(tool, s, os.path.join(OUT, f"{tag}-{i}")) for i, s in enumerate(versions)]
    width = svg_width(os.path.join(OUT, f"{tag}-0.svg"))
    rows = []
    for i in range(1, len(pos)):
        a, b = pos[i - 1], pos[i]
        d = [math.dist(a[k], b[k]) for k in LEAVES if k in a and k in b]
        rows.append(dict(step=f"E{i}", n=len(d), moved=sum(x > 20 for x in d),
                         mean_pct=round(sum(d) / len(d) / width * 100, 1), max_pct=round(max(d) / width * 100, 1)))
    return rows


def pin_like_a_human(src, auto_svg, probe_path):
    """Record the auto layout as leaf positions, then move Position sync below the gateway as a person would."""
    def pinned(s, rel):
        for c, (x, y) in rel.items():
            s, n = re.subn(r"(\{id: " + c + r", label: [^}]*?)\}",
                           lambda m: m.group(1) + f", position: {{x: {round(x)}, y: {round(y)}}}}}", s, count=1)
            assert n == 1
        return s
    r0 = af_rects(auto_svg)
    rel = {c: (r0[c][0] - r0[p][0], r0[c][1] - r0[p][1]) for c, p in PARENT.items()}
    # The origin of the parent content box (header, padding) is unknown, so draw once and measure the offset.
    with open(probe_path + ".arch.yaml", "w", encoding="utf-8") as f: f.write(pinned(src, rel))
    sh(["npm", "run", "-s", "cli", "--", "export", probe_path + ".arch.yaml", "--svg", probe_path + ".svg"], cwd=REPO)
    pr = af_rects(open(probe_path + ".svg", encoding="utf-8").read())
    rel = {c: (x - (pr[c][0] - r0[c][0]), y - (pr[c][1] - r0[c][1])) for c, (x, y) in rel.items()}
    gx, gy = rel["gateway"]
    if abs(rel["sync"][1] - gy) < 40:
        rel["sync"] = (gx, gy + 120)
    return pinned(src, rel)


def af_check(path):
    p = subprocess.run(["npm", "run", "-s", "cli", "--", "check", path, "--json"], cwd=REPO, capture_output=True, text=True)
    data = json.loads(p.stdout)
    diags = data if isinstance(data, list) else data.get("diagnostics", [])
    out = {}
    for d in diags:
        c = d["code"]
        if not (c.startswith("W4") or c.startswith("E")):
            continue
        # A single W403 carries the count ("N edge crossings"). For every other code, one diagnostic is one finding.
        m = re.search(r"^(\d+) edge crossing", d.get("message", "")) if c == "W403" else None
        out[c] = out.get(c, 0) + (int(m.group(1)) if m else 1)
    return dict(sorted(out.items()))


def main():
    os.makedirs(OUT, exist_ok=True)
    res = {"test1": {}, "test2": {}}

    # Test 1: Archflow diagnostics
    for name in ["trade-first.arch.yaml", "trade.arch.yaml"]:
        res["test1"][name] = af_check(os.path.join(SCN, name))

    # Test 2: edit stability
    if MMDC:
        res["test2"]["mermaid"] = measure("mm", mm_edits(read("trade.mmd")), "mm")
    else:
        print("(MMDC not set; skipping Mermaid)")
    if D2:
        res["test2"]["d2-elk"] = measure("d2", d2_edits(read("trade.d2")), "d2")
    else:
        print("(d2 not found; skipping D2)")
    res["test2"]["archflow-first"] = measure("af", FIRST_EDITS(read("trade-first.arch.yaml")), "af-first")
    final = read("trade.arch.yaml")
    res["test2"]["archflow-band"] = measure("af", FINAL_EDITS(final), "af-band")
    human = pin_like_a_human(final, open(os.path.join(OUT, "af-band-0.svg"), encoding="utf-8").read(), os.path.join(OUT, "probe"))
    res["test2"]["archflow-pinned"] = measure("af", FINAL_EDITS(human), "af-pinned")

    with open(os.path.join(OUT, "result.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    print("Test 1 (Archflow diagnostics)")
    for k, v in res["test1"].items():
        print(f"  {k:24} {v}")
    print("Test 2 (boxes moved/compared; mean and max shift as % of diagram width)")
    for k, rows in res["test2"].items():
        print(f"  {k:16} " + " | ".join(f"{r['step']} {r['moved']}/{r['n']} mean {r['mean_pct']}% max {r['max_pct']}%" for r in rows))
    print(f"\nOutput: {OUT}")


if __name__ == "__main__":
    main()
