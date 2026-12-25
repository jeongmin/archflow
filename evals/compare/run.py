#!/usr/bin/env python3
"""Archflow · Mermaid · D2 비교 벤치마크.

같은 시나리오(scenario/)를 세 도구로 렌더링하고 두 가지를 잰다.

  시험 1  첫 그림 품질   — Archflow 진단(W403 교차, W404 라벨 겹침 등)을 출력한다.
                          Mermaid·D2 는 진단이 없으므로 PNG 를 사람이 눈으로 본다.
  시험 2  편집 안정성    — 같은 편집 세 번(E1 웹 클라이언트 추가, E2 주문 큐 삽입,
                          E3 Telegram 삭제)을 적용하고, 바뀌지 않은 리프 상자의 중심이
                          단계마다 얼마나 움직였는지 SVG 에서 읽는다(20px 초과 = 움직임).

실행:
  python3 evals/compare/run.py [출력 폴더]          # 기본 출력: $TMPDIR/archflow-compare

도구:
  - Archflow  저장소의 `npm run cli` (항상 실행)
  - D2        PATH 의 `d2` (없으면 건너뜀). `--layout elk` 로 그린다.
  - Mermaid   환경 변수 MMDC=<mmdc 경로> (없으면 건너뜀). 시스템 Chrome 을 쓰려면
              MMDC_PUPPETEER=<puppeteer.json> 을 함께 준다.

2026-12-20 첫 측정 결과와 해석은 README.md 에 있다.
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


# ---- 편집 세 번 (도구마다 문법만 다르고 뜻은 같다) ----
def mm_edits(s):
    v = [s]
    s = must_replace(s, "    desktop[데스크톱 앱]\n", "    desktop[데스크톱 앱]\n    web[웹]\n") \
        + "  web <-->|주문 요청 · 화면 갱신| gateway\n"; v.append(s)
    s = must_replace(s, "    sync[포지션 동기화]\n", "    sync[포지션 동기화]\n    queue[주문 큐]\n")
    s = must_replace(s, "  order -->|시장가 주문| rest\n", "  order -->|주문 적재| queue\n  queue -->|시장가 주문| rest\n"); v.append(s)
    s = must_replace(s, "    tg[Telegram 알림]\n", "")
    s = must_replace(s, "  sync -.->|체결 메시지| tg\n", ""); v.append(s)
    return v


def d2_edits(s):
    v = [s]
    s = must_replace(s, "  desktop: 데스크톱 앱\n", "  desktop: 데스크톱 앱\n  web: 웹\n") \
        + "clients.web <-> server.gateway: 주문 요청 · 화면 갱신\n"; v.append(s)
    s = must_replace(s, "  sync: 포지션 동기화\n", "  sync: 포지션 동기화\n  queue: 주문 큐\n")
    s = must_replace(s, "server.order -> ext.rest: 시장가 주문\n",
                     "server.order -> server.queue: 주문 적재\nserver.queue -> ext.rest: 시장가 주문\n"); v.append(s)
    s = must_replace(s, "  tg: Telegram 알림\n", "")
    s = must_replace(s, "server.sync -> ext.tg: 체결 메시지 {class: evt}\n", ""); v.append(s)
    return v


def af_edits(s, indent, web_edges):
    """indent: 리프 항목 들여쓰기. web_edges: E1 에서 붙일 엣지 줄."""
    v = [s]
    s = must_replace(s, f"{indent}- {{id: desktop, label: 데스크톱 앱}}\n",
                     f"{indent}- {{id: desktop, label: 데스크톱 앱}}\n{indent}- {{id: web, label: 웹}}\n") + web_edges; v.append(s)
    s, n = re.subn(r"(" + re.escape(indent) + r"- \{id: sync, label: 포지션 동기화[^\n]*\n)", r"\1" + indent + "- {id: queue, label: 주문 큐}\n", s)
    assert n == 1
    s = must_replace(s, '  - "order -> rest : req | 시장가 주문"\n',
                     '  - "order -> queue : req | 주문 적재"\n  - "queue -> rest : req | 시장가 주문"\n'); v.append(s)
    s, n = re.subn(re.escape(indent) + r"- \{id: tg, label: Telegram 알림[^\n]*\n", "", s)
    assert n == 1
    s = must_replace(s, '  - "sync -> tg : evt | 체결 메시지"\n', ""); v.append(s)
    return v


FINAL_EDITS = lambda s: af_edits(s, "          ", '  - "web <-> gateway : req | 주문 요청 · 화면 갱신"\n')
FIRST_EDITS = lambda s: af_edits(s, "      ", '  - "web -> gateway : req | 주문 요청"\n  - "gateway -> web : evt | 화면 갱신"\n')


# ---- SVG 에서 리프 중심 좌표 읽기 ----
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
    return {m.group(1): tuple(map(float, m.groups()[1:])) for m in re.finditer(
        r'data-id="([a-z]+)"[^>]*><rect class="af-box" x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"', svg)}


def af_pos(svg):
    return {k: (x + w / 2, y + h / 2) for k, (x, y, w, h) in af_rects(svg).items()}


def svg_width(path):
    with open(path, encoding="utf-8") as f:
        return float(re.search(r'viewBox="[-\d.]+ [-\d.]+ ([\d.]+)', f.read()).group(1))


def render(tool, src, path):
    """path: 확장자 없는 출력 경로. SVG·PNG 를 쓰고 리프 중심 좌표를 돌려준다."""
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
    """자동 배치 결과를 리프 position 으로 기록하고, 사람이 하듯 포지션 동기화를 게이트웨이 아래로 내린다."""
    def pinned(s, rel):
        for c, (x, y) in rel.items():
            s, n = re.subn(r"(\{id: " + c + r", label: [^}]*?)\}",
                           lambda m: m.group(1) + f", position: {{x: {round(x)}, y: {round(y)}}}}}", s, count=1)
            assert n == 1
        return s
    r0 = af_rects(auto_svg)
    rel = {c: (r0[c][0] - r0[p][0], r0[c][1] - r0[p][1]) for c, p in PARENT.items()}
    # 부모 content-box 원점(헤더·패딩)을 모르므로 한 번 그려서 오프셋을 잰다.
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
        # W403 은 진단 하나가 "엣지 교차 N곳" 으로 개수를 싣는다. 나머지는 진단 하나가 한 건이다.
        m = re.search(r"^(\d+) edge crossing", d.get("message", "")) if c == "W403" else None
        out[c] = out.get(c, 0) + (int(m.group(1)) if m else 1)
    return dict(sorted(out.items()))


def main():
    os.makedirs(OUT, exist_ok=True)
    res = {"test1": {}, "test2": {}}

    # 시험 1 — Archflow 진단
    for name in ["trade-first.arch.yaml", "trade.arch.yaml"]:
        res["test1"][name] = af_check(os.path.join(SCN, name))

    # 시험 2 — 편집 안정성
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
