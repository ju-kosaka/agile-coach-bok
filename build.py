#!/usr/bin/env python3
"""アジャイルコーチング知識体系 — data/*.json から単一HTMLを生成する。

  python3 build.py              点検 → docs/index.html（公開版）と internal/index.html（手元版）を生成
  python3 build.py check        点検だけ。docs/index.html が最新のデータと一致しているかも見る
  python3 build.py prepublish   push 前の点検。git に載るすべてのファイルに漏れ検査をかける

data/*.json      … 公開してよい内容だけ（git に載る）
data/local/*.json … 手元専用（git 管理外）。社内の案件名・手元の置き場所・社内リンク・社内限定の資産・
                    引用の出典パス・漏れ検査の語。手元版はこれを重ねて作る
点検に1件でも落ちたら、どちらのファイルも書き出さない。
"""
import html
import json
import re
import subprocess
import sys
import unicodedata
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
LOCAL = DATA / "local"
SRC = ROOT / "src"
FILES = ["site", "profile", "quotes", "mvv", "layers", "offerings", "assets", "refs"]
# 年表は手元版だけに出す。data/local/timeline.json（git 管理外）に置く

# 公開側に出てはいけない一般的な文字列。社内固有の語は data/local/private_terms.json（git 管理外）に置く
GENERIC_DENY = ["/Users/", "file://", "atlassian.net", "confluence"]
STATES = {"public": "公開", "limited": "限定公開", "wip": "作成中", "done": "実施・運用", "idea": "構想", "private": "社内限定"}
BY = {"own", "own-paraphrase", "claude"}
GRADES = {"口述", "会話", "記事", "伝聞"}
MIN_QUOTE = 8

errors: list[str] = []
warnings: list[str] = []


def err(msg: str) -> None:
    errors.append(msg)


def jload(p: Path):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        err(f"{p.relative_to(ROOT)} が読めない: {e}")
        return None


def load() -> tuple[dict, dict]:
    d = {n: jload(DATA / f"{n}.json") for n in FILES}
    if not (LOCAL / "overlay.json").exists():
        err("data/local/overlay.json が無い（手元専用の情報。git 管理外なので、別の環境では手元から写す）")
        ov = {}
    else:
        ov = jload(LOCAL / "overlay.json") or {}
    for k, v in {"assets": {}, "extra_assets": [], "quote_sources": {}}.items():
        ov.setdefault(k, v)
    tl = LOCAL / "timeline.json"
    d["timeline"] = (jload(tl) or []) if tl.exists() else []
    return d, ov


def norm(s: str) -> str:
    """照合用の正規化。全角半角をそろえ、空白だけを消す（括弧や改行の境目は残す）。"""
    return re.sub(r"[ \t\u3000]", "", unicodedata.normalize("NFKC", s))


def quote_lines(q: dict, body: str) -> list[str]:
    """引用を探してよい行を、出典の種類（grade）ごとに絞る。1行の中でしか一致させない。"""
    lines = body.splitlines()
    g = q.get("grade")
    if g == "口述":
        m = re.search(r"(\d+)回目", q.get("source_label", ""))
        if not m:
            err(f"quote {q['id']}: 口述の source_label に「n回目」が無い")
            return []
        n, inside, out = m.group(1), False, []
        for ln in lines:
            if ln.startswith("#"):
                inside = re.search(rf"（{n}回目）", ln) is not None
                continue
            if inside and ln.startswith(">"):
                out.append(ln[1:])
        return out
    if g == "会話":
        return [ln[1:] for ln in lines if ln.startswith(">")]
    if g == "記事":
        return [ln for ln in lines if not ln.startswith(">") and "出典" not in ln and not ln.startswith("#")]
    return lines  # 伝聞：Claude の記録の中の一言。表示で「Claudeが記録」と明示する


def check(d: dict, ov: dict) -> None:
    ids: dict[str, set] = {}
    for kind in ["quotes", "layers", "offerings", "assets", "refs"]:
        seen: set = set()
        items = list(d[kind]) + (ov["extra_assets"] if kind == "assets" else [])
        for x in items:
            i = x.get("id")
            if not i:
                err(f"{kind}: id の無い項目がある: {str(x)[:60]}")
                continue
            if i in seen:
                err(f"{kind}: id が重複: {i}")
            seen.add(i)
        ids[kind] = seen
    public_assets = {a.get("id") for a in d["assets"]}

    def need(kind, ref_ids, where):
        for r in ref_ids or []:
            if r not in ids[kind]:
                err(f"{where}: 存在しない {kind} を参照: {r}")

    def by_ok(items, where):
        for p in items or []:
            if p.get("by") not in BY:
                err(f"{where}: by は own / own-paraphrase / claude のどれか: {p}")
            if p.get("by") == "own":
                need("quotes", [p.get("q")], where)
            elif not p.get("text"):
                err(f"{where}: by が own 以外なら text が要る")

    def https(url, where):
        if url and not str(url).startswith("https://"):
            err(f"{where}: URL は https:// で始めること: {url}")

    # 本人の言葉：出典の該当箇所（口述の回・引用行・記事本文の1行）に原文が本当にあるか
    used_quotes: set = set()
    for q in d["quotes"]:
        for f in ["id", "text", "grade", "source_label", "date"]:
            if not q.get(f):
                err(f"quote {q.get('id')}: {f} が空")
        https(q.get("url"), f"quote {q.get('id')}")
        if q.get("grade") == "記事" and not q.get("url"):
            err(f"quote {q.get('id')}: 記事の引用は公開記事の URL が要る（公開されていない原稿から引かない）")
        if q.get("grade") not in GRADES:
            err(f"quote {q.get('id')}: grade は {sorted(GRADES)} のどれか")
        if len(norm(q.get("text", ""))) < MIN_QUOTE:
            err(f"quote {q.get('id')}: 短すぎる（{MIN_QUOTE}文字未満）。どこにでも一致してしまう")
        path = ov["quote_sources"].get(q.get("id"))
        if not path or not Path(path).exists():
            err(f"quote {q.get('id')}: 出典ファイルが無い（data/local/overlay.json の quote_sources）: {path}")
            continue
        try:
            body = Path(path).read_text(encoding="utf-8")
        except UnicodeDecodeError:
            err(f"quote {q['id']}: 出典が UTF-8 で読めない: {path}")
            continue
        target = norm(q["text"])
        if not any(target in norm(ln) for ln in quote_lines(q, body)):
            err(f"quote {q['id']}: 出典の該当箇所（{q.get('grade')}）に原文が見つからない: 「{q['text'][:30]}」")

    def use(qids):
        used_quotes.update(qids or [])

    for a in list(d["assets"]) + ov["extra_assets"]:
        aid = a.get("id")
        for f in ["title", "kind", "date", "status", "state", "summary", "layers", "audience"]:
            if not a.get(f):
                err(f"asset {aid}: {f} が空")
        if a.get("state") not in STATES:
            err(f"asset {aid}: state は {list(STATES)} のどれか")
        need("layers", a.get("layers"), f"asset {aid}")
        need("refs", a.get("refs"), f"asset {aid}")
        by_ok(a.get("principles"), f"asset {aid}")
        use([p.get("q") for p in a.get("principles", []) if p.get("by") == "own"])
        for k in a.get("links", []):
            https(k.get("href"), f"asset {aid} link")
            if set(k) - {"label", "href"}:
                err(f"asset {aid}: link のキーは label と href だけ: {k}")
        o = ov["assets"].get(aid, {}) if aid in public_assets else a
        ev = o.get("evidence")
        if not ev:
            err(f"asset {aid}: 根拠の置き場所（evidence）が手元に無い")
        elif not Path(ev).exists():
            err(f"asset {aid}: 根拠の置き場所が無い: {ev}")
        for k in o.get("links", []) if aid in public_assets else []:
            https(k.get("href"), f"asset {aid} 手元リンク")
        # 現場（顧客・社内のチーム）の資産（field: true）は、公開版の文面を手元版と分けて持つことを必須にする
        if aid in public_assets and a.get("field") and "title" not in ov["assets"].get(aid, {}):
            err(f"asset {aid}: 現場の資産は、公開用と手元用の文面を分けること（overlay.assets に title/summary）")
    for l in d["layers"]:
        need("refs", l.get("refs"), f"layer {l.get('id')}")
        by_ok(l.get("principles"), f"layer {l.get('id')}")
        use([p.get("q") for p in l.get("principles", []) if p.get("by") == "own"])
    for o in d["offerings"]:
        need("assets", o.get("assets"), f"offering {o.get('id')}")
        need("layers", o.get("layers"), f"offering {o.get('id')}")
        if not o.get("status"):
            err(f"offering {o.get('id')}: status（本人の確認状況）が空")
    for r in d["refs"]:
        https(r.get("url"), f"ref {r.get('id')}")
    m = d["mvv"]
    for key in ["mission", "vision"]:
        need("quotes", m[key].get("own_quotes"), f"mvv.{key}")
        use(m[key].get("own_quotes"))
        c = m[key].get("chosen")
        if c is not None and not (isinstance(c, dict) and c.get("decided_by") == "own" and c.get("decided_on") and c.get("text")):
            err(f"mvv.{key}.chosen: 確定は本人だけ。{{text, decided_by:'own', decided_on, source}} の形で書く")
    dr = m.get("draft")
    if dr:
        # 暫定版は Claude の整理。本人の確定（chosen）とは別物として、必ず印と根拠を持たせる
        if dr.get("by") != "claude" or "本人未確認" not in dr.get("label", ""):
            err("mvv.draft: by は claude、label に「本人未確認」を入れる（本人が決めたら chosen に移す）")
        for key in ["mission", "vision"]:
            if not dr.get(key, {}).get("text") or not dr.get(key, {}).get("copy"):
                err(f"mvv.draft.{key}: copy（短い言い切り）と text（一文の説明）が要る")
            if not dr.get(key, {}).get("basis"):
                err(f"mvv.draft.{key}: 根拠にした本人の言葉（basis）が要る")
            need("quotes", dr.get(key, {}).get("basis"), f"mvv.draft.{key}")
            use(dr.get(key, {}).get("basis"))
        vs = dr.get("values", [])
        if not 3 <= len(vs) <= 5:
            err(f"mvv.draft.values: 3〜5個に絞る（いま {len(vs)} 個）")
        known = {v.get("name") for v in m["values"]}
        for v in vs:
            if not v.get("basis"):
                err(f"mvv.draft.values {v.get('name')}: basis が要る")
            if not v.get("desc"):
                err(f"mvv.draft.values {v.get('name')}: desc が要る")
            need("quotes", v.get("basis"), f"mvv.draft.values {v.get('name')}")
            use(v.get("basis"))
            for n in v.get("from", []):
                if n not in known:
                    err(f"mvv.draft.values {v.get('name')}: from の「{n}」が素案に無い")
        merged = {n for v in vs for n in v.get("from", [])} | set(dr.get("dropped", []))  # dropped：本人が外すと決めた素案
        if known - merged:
            warnings.append(f"mvv.draft: 暫定版に入っていない素案: {sorted(known - merged)}")
    for v in m["values"]:
        need("quotes", v.get("own_quotes"), f"mvv.values {v.get('name')}")
        use(v.get("own_quotes"))
        need("assets", v.get("assets"), f"mvv.values {v.get('name')}")
        if v.get("name_by") not in BY:
            err(f"mvv.values {v.get('name')}: name_by が要る")
    p = d["profile"]
    if p.get("stance_q"):
        need("quotes", [p["stance_q"]], "profile")
        use([p["stance_q"]])
    if p.get("stance_by") not in BY:
        err("profile: stance_by が要る")
    for t in d["timeline"]:
        need("assets", t.get("assets"), f"timeline {t.get('date')}")
    for q in d["quotes"]:
        if q.get("id") not in used_quotes:
            warnings.append(f"quote {q.get('id')} はどこからも参照されていない（本人の言葉の一覧にだけ出る）")


def pick(obj: dict, keys: list[str]) -> dict:
    return {k: obj[k] for k in keys if k in obj}


ASSET_KEYS = ["id", "title", "kind", "date", "status", "state", "layers", "audience", "summary", "principles", "refs", "links"]


def shape(d: dict, ov: dict, public: bool) -> dict:
    """表示用のデータを組む。公開版は data/*.json だけから、出すキーを列挙して作る（許可リスト）。"""
    assets = []
    for a in d["assets"]:
        a = pick(a, ASSET_KEYS)
        if not public:
            o = ov["assets"].get(a["id"], {})
            for k in ["title", "summary", "principles", "date"]:
                if k in o:
                    a[k] = o[k]
            a["links"] = a.get("links", []) + o.get("links", [])
            a["local"] = o.get("evidence")
        assets.append(a)
    if not public:
        for a in ov["extra_assets"]:
            b = pick(a, ASSET_KEYS)
            b["local"] = a.get("evidence")
            assets.append(b)
    for a in assets:
        if public and a["state"] == "limited":
            a["links"] = []
    keep = {a["id"] for a in assets}
    layers = []
    for l in d["layers"]:
        l = pick(l, ["id", "short", "name", "def", "principles", "practices", "antipatterns", "gaps", "refs"])
        l["assets"] = [a["id"] for a in assets if l["id"] in a["layers"]]
        layers.append(l)
    offerings = []
    for o in d["offerings"]:
        o = pick(o, ["id", "title", "for", "cry", "what", "format", "layers", "assets", "status"])
        o["assets"] = [x for x in o.get("assets", []) if x in keep]
        offerings.append(o)
    mvv = json.loads(json.dumps(d["mvv"]))
    for v in mvv["values"]:
        v["assets"] = [x for x in v.get("assets", []) if x in keep]
    timeline = []
    for t in ([] if public else d["timeline"]):
        t = pick(t, ["date", "title", "assets"])
        t["assets"] = [x for x in t.get("assets", []) if x in keep]
        timeline.append(t)
    quotes = [pick(q, ["id", "text", "grade", "source_label", "date", "context", "attribution", "url"]) for q in d["quotes"]]
    refs = [pick(r, ["id", "title", "author", "kind", "license", "url", "note"]) for r in d["refs"]]
    grade_n = {g: sum(1 for q in quotes if q["grade"] == g) for g in ["口述", "会話", "記事", "伝聞"]}
    stats = [
        {"value": str(len(layers)), "label": "知識の層（5層＋土台）"},
        {"value": str(len(assets)), "label": "2026年に形にした資産"},
        {"value": str(len(offerings)), "label": "指導メニュー（案）"},
        {"value": str(len(refs)), "label": "参照する知識"},
        {"value": str(len(quotes)), "label": "本人の言葉：口述{口述}・会話{会話}・記事{記事}・伝聞{伝聞}".format(**grade_n)},
    ]
    s = d["site"]
    return {
        "meta": {"edition": f"{s['edition']}（{'公開版' if public else '手元版：社内の案件名と置き場所を含む。共有しない'}）", "states": STATES},
        "profile": pick(d["profile"], ["name", "role_line", "stance", "stance_by", "stance_q", "summary", "roles"]),
        "quotes": quotes, "mvv": mvv, "layers": layers, "offerings": offerings,
        "assets": assets, "refs": refs, "stats": stats,
        "howto": s["howto"], "layers_note": s["layers_note"], "offerings_note": s["offerings_note"],
        "assets_note": s["assets_note"], "refs_note": s["refs_note"],
        **({} if public else {"timeline": timeline, "timeline_note": s["timeline_note"]}),
    }


def favicon() -> str:
    """src/favicon.svg をデータURIにして埋め込む（単一HTMLのまま、外のファイルを読まない）。"""
    p = SRC / "favicon.svg"
    if not p.exists():
        return ""
    svg = " ".join(p.read_text(encoding="utf-8").split())
    return html.escape("data:image/svg+xml," + urllib.parse.quote(svg, safe=" /:=,.-"))


def byline(site: dict) -> str:
    """誰のページかを見出しの下に出す。会社単位の資料と読まれないための行。"""
    b = site.get("byline") or {}
    if not b.get("name"):
        err("site.byline.name が無い（誰のページかを明示する）")
        return ""
    links = []
    for k in b.get("links", []):
        if not str(k.get("href", "")).startswith("https://"):
            err(f"site.byline のリンクは https:// で始めること: {k.get('href')}")
            continue
        links.append(f'<a href="{html.escape(k["href"])}" target="_blank" rel="noopener noreferrer">{html.escape(k["label"])}</a>')
    return (f'<p class="byline">作成・文責：<b>{html.escape(b["name"])}</b>（個人）'
            + (f'<span class="links">{" ・ ".join(links)}</span>' if links else "") + "</p>")


def render(data: dict, site: dict, public: bool) -> str:
    t = (SRC / "template.html").read_text(encoding="utf-8")
    payload = (json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
               .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"))
    rep = {
        "TITLE": html.escape(site["title"]), "DESCRIPTION": html.escape(site["description"]),
        "EYEBROW": html.escape(site["eyebrow"]), "LEDE": html.escape(site["lede"]), "FOOTER": html.escape(site["footer"]),
        "BYLINE": byline(site),
        "FAVICON": favicon(),
        "ROBOTS": "index,follow" if public else "noindex,nofollow",
        "STYLE": (SRC / "style.css").read_text(encoding="utf-8"),
        "SCRIPT": (SRC / "app.js").read_text(encoding="utf-8"),
        "DATA": payload,
    }
    # <!--internal-->…<!--/internal--> は手元版だけに残す（年表の画面など）
    t = re.sub(r"<!--internal-->(.*?)<!--/internal-->", "" if public else r"\1", t, flags=re.S)
    return re.sub(r"\{\{([A-Z]+)\}\}", lambda m: rep[m.group(1)], t)


def deny_terms() -> list[str]:
    p = LOCAL / "private_terms.json"
    if not p.exists():
        err("data/local/private_terms.json が無い（漏れ検査ができない）")
        return GENERIC_DENY
    return GENERIC_DENY + (jload(p) or [])


def leak_check(text: str, where: str) -> None:
    hay = unicodedata.normalize("NFKC", text).lower()
    for term in deny_terms():
        t = unicodedata.normalize("NFKC", term).lower()
        i = hay.find(t)
        if i >= 0:
            err(f"{where} に出してはいけない語「{term}」: …{hay[max(0, i - 30):i + 30]}…")


def readme_numbers(pub: dict) -> None:
    """README の数値は <!--n:key-->値<!--/n--> で書き、データと突き合わせる。必須のマーカーが消えていたら落とす。"""
    p = ROOT / "README.md"
    want = {"layers": len(pub["layers"]), "assets": len(pub["assets"]), "offerings": len(pub["offerings"]),
            "refs": len(pub["refs"]), "quotes": len(pub["quotes"])}
    found = dict(re.findall(r"<!--n:(\w+)-->(\d+)<!--/n-->", p.read_text(encoding="utf-8"))) if p.exists() else {}
    for key, val in found.items():
        if key not in want:
            err(f"README に未知の数値マーカー: {key}")
        elif int(val) != want[key]:
            err(f"README の {key} が {val} だが、公開版のデータは {want[key]}")
    for key in want:
        if key not in found:
            err(f"README に数値マーカー {key} が無い")


def git_files() -> list[Path]:
    out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"],
                         cwd=ROOT, capture_output=True, text=True)
    if out.returncode != 0:
        err("git ls-files が失敗した（git リポジトリの中で実行する）")
        return []
    return [ROOT / f for f in out.stdout.splitlines() if f]


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "build"
    d, ov = load()
    if errors:
        print("\n".join(errors))
        return 1
    try:
        check(d, ov)
    except (KeyError, TypeError) as e:
        err(f"データの形が想定と違う: {e!r}")
    if errors:
        print(f"点検で {len(errors)} 件の問題。書き出していない:")
        print("\n".join(" - " + e for e in errors))
        return 1
    pub, internal = shape(d, ov, True), shape(d, ov, False)
    html_pub, html_int = render(pub, d["site"], True), render(internal, d["site"], False)
    leak_check(html_pub, "公開版 docs/index.html")
    readme_numbers(pub)
    if mode == "prepublish":
        for f in git_files():
            if f.is_file() and f.suffix in {".json", ".md", ".html", ".py", ".js", ".css", ".txt", ".sh", ""}:
                if f.resolve() == Path(__file__).resolve():
                    continue  # この点検自身は一般語の一覧を持つので除く
                leak_check(f.read_text(encoding="utf-8", errors="replace"), str(f.relative_to(ROOT)))
        docs = ROOT / "docs" / "index.html"
        if not docs.exists() or docs.read_text(encoding="utf-8") != html_pub:
            err("docs/index.html が最新のデータと一致しない（python3 build.py で作り直す）")
    if mode == "check":
        docs = ROOT / "docs" / "index.html"
        if not docs.exists() or docs.read_text(encoding="utf-8") != html_pub:
            warnings.append("docs/index.html が最新のデータと一致しない（python3 build.py で作り直す）")
    for w in warnings:
        print("注意:", w)
    if errors:
        print(f"点検で {len(errors)} 件の問題。書き出していない:")
        print("\n".join(" - " + e for e in errors))
        return 1
    if mode in ("check", "prepublish"):
        print("点検OK（書き出しなし）" + ("・git に載るファイルに漏れなし" if mode == "prepublish" else ""))
        return 0
    (ROOT / "docs").mkdir(exist_ok=True)
    (ROOT / "internal").mkdir(exist_ok=True)
    (ROOT / "docs" / "index.html").write_text(html_pub, encoding="utf-8")
    (ROOT / "docs" / ".nojekyll").write_text("", encoding="utf-8")
    (ROOT / "internal" / "index.html").write_text(html_int, encoding="utf-8")
    print(f"点検OK  公開版 docs/index.html（資産 {len(pub['assets'])}件）"
          f"／手元版 internal/index.html（資産 {len(internal['assets'])}件）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
