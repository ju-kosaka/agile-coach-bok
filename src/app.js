/* アジャイルコーチング知識体系 — 描画スクリプト（外部依存なし）
 * データは build.py が window.BOK として埋め込む。ここでは表示だけを担う。
 * 誰の言葉かの印（本人の言葉／本人の考えの要約／Claude の整理）は、必ずデータの by と grade から決める。 */
(function () {
  "use strict";
  var B = window.BOK;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var byId = function (arr) { var m = {}; arr.forEach(function (x) { m[x.id] = x; }); return m; };
  var Q = byId(B.quotes), A = byId(B.assets), R = byId(B.refs), L = byId(B.layers);
  var state = { q: "", layer: "", kind: "", state: "", audience: "", refkind: "" };
  var GRADE_TAG = { "口述": "本人の言葉・口述", "会話": "本人の言葉・会話", "記事": "本人の言葉・記事", "伝聞": "本人の一言（Claudeが記録）" };
  var BY_TAG = { "own": ["own", "本人の言葉"], "own-paraphrase": ["para", "本人の考え（Claude要約）"], "claude": ["claude", "Claude整理"] };

  /* ---------- 検索とハイライト ---------- */
  function words() { return state.q.toLowerCase().split(/\s+/).filter(Boolean); }
  // 元の文字列を検索語で切り、断片ごとにエスケープしてから <mark> で挟む（エンティティを壊さない）
  function hl(text) {
    var s = String(text == null ? "" : text), ws = words();
    if (!ws.length) return esc(s);
    var low = s.toLowerCase(), out = "", i = 0;
    while (i < s.length) {
      var best = -1, len = 0;
      ws.forEach(function (w) { var j = low.indexOf(w, i); if (j >= 0 && (best < 0 || j < best)) { best = j; len = w.length; } });
      if (best < 0) { out += esc(s.slice(i)); break; }
      out += esc(s.slice(i, best)) + "<mark>" + esc(s.slice(best, best + len)) + "</mark>";
      i = best + len;
    }
    return out;
  }
  // 検索対象は画面に出る文字だけ（キー名・id・パスには当てない）
  function qtext(id) { var q = Q[id]; return q ? [q.text, q.source_label, q.context || "", q.attribution || ""].join(" ") : ""; }
  function ptext(ps) { return (ps || []).map(function (p) { return p.by === "own" ? qtext(p.q) : p.text; }).join(" "); }
  function names(ids, M) { return (ids || []).map(function (i) { return M[i] ? M[i].title : ""; }).join(" "); }
  var TEXT = {
    asset: function (a) { return [a.title, a.kind, a.date, a.status, a.summary, (a.audience || []).join(" "), ptext(a.principles), names(a.refs, R)].join(" "); },
    layer: function (l) { return [l.name, l.def, ptext(l.principles), l.practices.join(" "), l.antipatterns.join(" "), (l.gaps || []).join(" "), names(l.refs, R)].join(" "); },
    offering: function (o) { return [o.title, o.for, o.cry, o.what.join(" "), o.format.join(" "), names(o.assets, A)].join(" "); },
    ref: function (r) { return [r.title, r.author, r.kind, r.note, r.license].join(" "); },
    value: function (v) { return [v.name, v.desc, (v.own_quotes || []).map(qtext).join(" ")].join(" "); },
    quote: function (q) { return qtext(q.id); },
    tl: function (t) { return [t.date, t.title, names(t.assets, A)].join(" "); }
  };
  function hit(type, obj) {
    var ws = words();
    if (!ws.length) return true;
    var h = TEXT[type](obj).toLowerCase();
    return ws.every(function (w) { return h.indexOf(w) >= 0; });
  }

  /* ---------- 共通部品 ---------- */
  function safeUrl(u) { return /^https:\/\//.test(String(u || "")) ? u : null; }
  function quoteBlock(qid) {
    var q = Q[qid];
    if (!q) return "";
    var tag = q.attribution ? '<span class="tag-heir">受け継いだ言葉</span>' : '<span class="tag-own">' + esc(GRADE_TAG[q.grade] || q.grade) + "</span>";
    var cls = q.grade === "伝聞" ? "quote hearsay" : "quote";
    return '<div class="' + cls + '">' + tag + "「" + hl(q.text) + "」" +
      (q.attribution ? '<span class="src">' + hl(q.attribution) + "</span>" : "") +
      (q.context ? '<span class="ctx">文脈：' + hl(q.context) + "</span>" : "") +
      '<span class="src">' + hl(q.source_label) + (q.date ? "（" + esc(q.date) + "）" : "") +
      (safeUrl(q.url) ? " " + extLink(q.url, "記事を開く") : "") + "</span></div>";
  }
  function byTag(by, short) {
    var t = BY_TAG[by] || BY_TAG.claude;
    return '<span class="tag-' + t[0] + '">' + esc(short && by === "claude" ? "整理" : t[1]) + "</span>";
  }
  function claudeBlock(text, by) {
    var t = BY_TAG[by || "claude"];
    return '<div class="' + (t[0] === "para" ? "para" : "claude") + '">' + byTag(by || "claude") + hl(text) + "</div>";
  }
  function principleLi(p) {
    if (p.by === "own" && p.q) return '<li class="q">' + quoteBlock(p.q) + "</li>";
    return "<li>" + byTag(p.by, true) + hl(p.text) + "</li>";
  }
  function layerChip(id) {
    var l = L[id];
    return l ? '<span class="chip" title="' + esc(l.name) + '">' + esc(id + " " + l.short) + "</span>" : "";
  }
  function statusChip(a) {
    var cls = { public: "pub", limited: "lim", wip: "wip", idea: "wip", private: "lim" }[a.state] || "";
    return '<span class="chip status ' + cls + '">' + esc(a.status) + "</span>";
  }
  function assetLink(id) {
    var a = A[id];
    return a ? '<button class="linkish" data-open="asset" data-id="' + esc(id) + '">' + hl(a.title) + "</button>" : "";
  }
  function refLink(id) {
    var r = R[id];
    return r ? '<button class="linkish" data-open="ref" data-id="' + esc(id) + '">' + hl(r.title) + "</button>" : "";
  }
  function extLink(href, label) {
    var u = safeUrl(href);
    return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + " ↗</a>" : "";
  }
  function links(arr) { return (arr || []).map(function (k) { return extLink(k.href, k.label); }).join("　"); }
  function empty(msg) { return '<div class="empty">' + esc(msg || "当てはまる項目がない") + "</div>"; }
  function count(n, total) { return '<p class="meta" aria-live="polite">' + n + " / " + total + " 件</p>"; }

  /* ---------- 概要 ---------- */
  function renderHome() {
    var p = B.profile;
    var h = '<div class="hero"><div class="meta">' + (p.name ? "<b>" + esc(p.name) + "</b>　" : "") + esc(p.role_line) + "</div>" +
      '<div class="stance">' + esc(p.stance) + " " +
      (p.stance_by === "own" ? "" : '<span class="tag-claude" title="この見出しは Claude が本人の言葉から仮に付けたもの">仮の見出し（Claude）</span>') + "</div>" +
      (p.stance_q ? quoteBlock(p.stance_q) : "") +
      claudeBlock(p.summary, "claude") + "</div>";
    var d0 = B.mvv.draft;
    if (d0) {
      h += '<div class="card home-mvv"><div class="draft-head"><span class="tag-draft">' + esc(d0.label) + "</span></div>" +
        "<dl><dt>ミッション</dt><dd><b>" + esc(d0.mission.copy) + "</b><span>" + esc(d0.mission.text) + "</span></dd>" +
        "<dt>ビジョン</dt><dd><b>" + esc(d0.vision.copy) + "</b><span>" + esc(d0.vision.text) + "</span></dd>" +
        "<dt>バリュー</dt><dd>" + d0.values.map(function (v) { return esc(v.name); }).join("<br>") + "</dd></dl>" +
        '<button class="linkish" data-goto="mvv">ミッション・ビジョン・バリューを見る →</button></div>';
    }
    h += '<div class="stats">' + B.stats.map(function (s) {
      return '<div class="stat"><b>' + esc(s.value) + "</b><span>" + esc(s.label) + "</span></div>";
    }).join("") + "</div>";
    h += '<h3>この知識体系の読み方</h3><div class="grid">' + B.howto.map(function (x) {
      return '<div class="card"><h4>' + esc(x.title) + "</h4><p>" + esc(x.body) + "</p>" +
        '<button class="linkish" data-goto="' + esc(x.view) + '">' + esc(x.cta) + " →</button></div>";
    }).join("") + "</div>";
    h += '<h3>肩書きと活動の場</h3><div class="card"><ul>' + p.roles.map(function (r) {
      return "<li>" + esc(r) + "</li>";
    }).join("") + "</ul></div>";
    $("#v-home").innerHTML = h;
  }

  /* ---------- MVV ---------- */
  var quotesOpen = false;
  function renderMVV() {
    var m = B.mvv;
    var h = "";
    var intro = '<p class="note">' + esc(m.note) + "</p>" +
      '<div class="legend"><span><span class="tag-own">本人の言葉</span>口述・会話から原文のまま</span>' +
      '<span><span class="tag-own">本人の言葉・記事</span>本人が公開した記事（note）の原文。記事へのリンクつき</span>' +
      '<span><span class="tag-heir">受け継いだ言葉</span>師匠などから教わり、本人が紹介した言葉</span>' +
      '<span><span class="tag-claude">Claude整理</span>本人の言葉から組み立てた叩き台</span>' +
      '<span><span class="tag-draft">暫定版</span>Claude が絞った版。本人は未確認</span>' +
      '<span><span class="tag-undecided">本人が選ぶ（未決）</span>最終の文はまだ決めていない</span></div>';
    function basis(ids) {
      return (ids || []).length ? '<details class="basis"><summary>根拠にした本人の言葉（' + ids.length + "）</summary>" +
        ids.map(quoteBlock).join("") + "</details>" : "";
    }
    var dr = m.draft;
    if (dr) {
      var mv = function (k, x) {
        return '<div class="mvv-stmt"><div class="k">' + esc(k) + '</div><div class="en">' + esc(x.en || "") + "</div>" +
          '<p class="copy">' + hl(x.copy) + '</p><p class="stmt">' + hl(x.text) + "</p>" + basis(x.basis) + "</div>";
      };
      h += '<section class="mvv-hero" aria-label="ミッション・ビジョン・バリュー（暫定版）">' +
        '<div class="draft-head"><span class="tag-draft">' + esc(dr.label) + "</span></div>" +
        mv("MISSION", dr.mission) + mv("VISION", dr.vision) +
        '<div class="k vk">VALUES</div><ol class="values">' + dr.values.map(function (v, i) {
          return '<li><span class="vn">' + ("0" + (i + 1)).slice(-2) + '</span><div><div class="head"><div class="en">' + esc(v.en || "") + "</div>" +
            '<p class="copy">' + hl(v.name) + '</p></div><div class="body"><p class="stmt">' + hl(v.desc) + "</p>" +
            ((v.from || []).length ? '<p class="from">まとめた素案：' + v.from.map(esc).join("／") + "</p>" : "") +
            basis(v.basis) + "</div></div></li>";
        }).join("") + "</ol></section>";
      h += intro;
      h += '<h2 class="material">検討材料</h2><p class="note">暫定版のもとにした候補・素案と、本人の言葉。本人が選び直すときの材料として残している。</p>';
    }
    if (!dr) h += intro;
    function block(label, item) {
      var s = '<div class="card"><div class="k">' + esc(label) + "</div>";
      var c = item.chosen;
      if (c && c.decided_by === "own" && c.decided_on) {
        s += '<h4><span class="tag-own">本人が確定（' + esc(c.decided_on) + "）</span>" + hl(c.text) + "</h4>";
      } else {
        s += '<h4><span class="tag-undecided">本人が選ぶ（未決）</span></h4>';
      }
      s += '<p class="meta">' + esc(item.question) + "</p>";
      s += '<h5 class="sub">材料にした本人の言葉</h5>';
      (item.own_quotes || []).forEach(function (qid) { s += quoteBlock(qid); });
      if ((item.candidates || []).length) {
        s += '<h5 class="sub"><span class="tag-claude">Claude整理</span>候補（仮）</h5><ol class="cand">' +
          item.candidates.map(function (c2) { return "<li>" + hl(c2) + "</li>"; }).join("") + "</ol>";
      }
      return s + "</div>";
    }
    h += '<div class="mvv">' + block("MISSION ／ 果たす使命", m.mission) + block("VISION ／ 目指す景色", m.vision) + "</div>";
    h += "<h3>" + (dr ? "VALUES の素案（" + m.values.length + "）" : "VALUES ／ 大事にしている価値観") + "</h3>";
    var vs = m.values.filter(function (v) { return hit("value", v); });
    h += vs.length ? '<div class="grid wide">' + vs.map(function (v) {
      var s = '<div class="card"><h4>' + hl(v.name) + " " + (v.name_by === "own" ? "" : '<span class="tag-claude" title="見出しの言葉は Claude が仮に付けたもの">仮の見出し</span>') + "</h4>";
      if ((v.own_quotes || []).length) v.own_quotes.forEach(function (qid) { s += quoteBlock(qid); });
      else s += '<p class="meta">本人の言葉はまだ無い（Claude の整理だけ）</p>';
      if (v.desc) s += claudeBlock(v.desc, "claude");
      if ((v.assets || []).length) s += '<p class="meta">形にした資産：' + v.assets.map(assetLink).join("、") + "</p>";
      return s + "</div>";
    }).join("") + "</div>" : empty();
    var qs = B.quotes.filter(function (q) { return hit("quote", q); });
    // 一覧は畳んでおく。開いた状態は描き直しても保つ。キーワードで絞り込んでいるときは開いて見せる
    h += '<details class="quotes-all"' + (quotesOpen || (state.q && qs.length) ? " open" : "") + '><summary><h3>本人の言葉の一覧（' + B.quotes.length + "）</h3>" +
      '<span class="hint">クリックで開く</span></summary><p class="note">出典ファイルの該当箇所と、機械で原文を照合したもの。</p>' + count(qs.length, B.quotes.length);
    h += (qs.length ? '<div class="grid wide">' + qs.map(function (q) { return '<div class="card">' + quoteBlock(q.id) + "</div>"; }).join("") + "</div>" : empty()) + "</details>";
    $("#v-mvv").innerHTML = h;
    var qa = $("#v-mvv details.quotes-all");
    qa.addEventListener("toggle", function () { if (!state.q) quotesOpen = qa.open; });
  }

  /* ---------- 知識体系 ---------- */
  function renderLayers() {
    var h = '<p class="note">' + esc(B.layers_note) + "</p>";
    var ls = B.layers.filter(function (l) {
      return hit("layer", l) || l.assets.some(function (id) { return A[id] && hit("asset", A[id]); });
    });
    function list(items) { return items.length ? items.map(function (x) { return "<li>" + hl(x) + "</li>"; }).join("") : "<li>—</li>"; }
    h += ls.length ? ls.map(function (l) {
      return '<div class="card layer" data-l="' + esc(l.id) + '">' +
        '<div class="num">' + esc(l.id === "F" ? "土台" : "第" + l.id + "層") + "</div>" +
        "<h4>" + hl(l.name) + "</h4><p>" + hl(l.def) + "</p>" +
        '<div class="cols">' +
        "<div><h5>指導の原則</h5><ul>" + l.principles.map(principleLi).join("") + "</ul></div>" +
        "<div><h5>扱う実践・道具</h5><ul>" + list(l.practices) + "</ul></div>" +
        "<div><h5>よく出会う落とし穴</h5><ul>" + list(l.antipatterns) + "</ul></div>" +
        "</div>" +
        '<div class="cols"><div><h5>この層の資産</h5><ul>' + (l.assets.length ? l.assets.map(function (id) { return "<li>" + assetLink(id) + "</li>"; }).join("") : "<li>—</li>") + "</ul></div>" +
        "<div><h5>参照する知識</h5><ul>" + (l.refs.length ? l.refs.map(function (id) { return "<li>" + refLink(id) + "</li>"; }).join("") : "<li>—</li>") + "</ul></div>" +
        (l.gaps && l.gaps.length ? '<div class="gaps"><h5>空白（Claude の見立て。埋めるかは本人が決める）</h5><ul>' + list(l.gaps) + "</ul></div>" : "") +
        "</div></div>";
    }).join("") : empty();
    $("#v-layers").innerHTML = h;
  }

  /* ---------- 指導メニュー ---------- */
  function renderOfferings() {
    var os = B.offerings.filter(function (o) { return hit("offering", o); });
    var h = '<p class="note">' + esc(B.offerings_note) + "</p>" + count(os.length, B.offerings.length);
    h += os.length ? '<div class="grid wide">' + os.map(function (o) {
      return '<div class="card"><div class="meta">' + esc(o.for) + ' <span class="tag-claude">' + esc(o.status) + "</span></div><h4>" + hl(o.title) + "</h4>" +
        '<p><b class="cry">こんな声が届いたら（想定・Claude作）：</b>' + hl(o.cry) + "</p>" +
        "<ul>" + o.what.map(function (x) { return "<li>" + hl(x) + "</li>"; }).join("") + "</ul>" +
        '<div class="chips">' + o.format.map(function (f) { return '<span class="chip status">' + esc(f) + "</span>"; }).join("") +
        o.layers.map(layerChip).join("") + "</div>" +
        (o.assets.length ? '<p class="meta">使う資産：' + o.assets.map(assetLink).join("、") + "</p>" : '<p class="meta">使う資産：まだ無い</p>') + "</div>";
    }).join("") + "</div>" : empty();
    $("#v-offerings").innerHTML = h;
  }

  /* ---------- 資産 ---------- */
  function uniq(arr) { return arr.filter(function (x, i) { return arr.indexOf(x) === i; }); }
  function filterBar(key, label, values, fmt) {
    return '<div class="filters" role="group" aria-label="' + esc(label) + 'で絞り込む"><span class="lbl">' + esc(label) + "</span>" +
      ['<button class="chip" data-f="' + key + '" data-v="" aria-pressed="' + (state[key] === "") + '">すべて</button>']
        .concat(values.map(function (v) {
          return '<button class="chip" data-f="' + key + '" data-v="' + esc(v) + '" aria-pressed="' + (state[key] === v) + '">' + esc(fmt ? fmt(v) : v) + "</button>";
        })).join("") + "</div>";
  }
  function renderAssets() {
    var kinds = uniq(B.assets.map(function (a) { return a.kind; }));
    var states = uniq(B.assets.map(function (a) { return a.state; }));
    var auds = uniq([].concat.apply([], B.assets.map(function (a) { return a.audience; })));
    var h = '<p class="note">' + esc(B.assets_note) + "</p>" +
      filterBar("layer", "層", B.layers.map(function (l) { return l.id; }), function (v) { return v + " " + L[v].short; }) +
      filterBar("kind", "種類", kinds) + filterBar("audience", "届け先", auds) +
      filterBar("state", "状態", states, function (v) { return B.meta.states[v] || v; });
    var as = B.assets.filter(function (a) {
      return hit("asset", a) && (!state.layer || a.layers.indexOf(state.layer) >= 0) && (!state.kind || a.kind === state.kind) &&
        (!state.state || a.state === state.state) && (!state.audience || a.audience.indexOf(state.audience) >= 0);
    });
    h += count(as.length, B.assets.length);
    h += as.length ? '<div class="grid">' + as.map(function (a) {
      return '<div class="card"><div class="meta">' + esc(a.date) + "・" + esc(a.kind) + "</div>" +
        "<h4>" + assetLink(a.id) + "</h4><p>" + hl(a.summary) + "</p>" +
        '<div class="chips">' + statusChip(a) + a.layers.map(layerChip).join("") + "</div>" +
        (a.links && a.links.length ? '<p class="meta">' + links(a.links) + "</p>" : "") + "</div>";
    }).join("") + "</div>" : empty();
    $("#v-assets").innerHTML = h;
  }

  /* ---------- 参照知識 ---------- */
  function renderRefs() {
    var kinds = uniq(B.refs.map(function (r) { return r.kind; }));
    var rs = B.refs.filter(function (r) { return hit("ref", r) && (!state.refkind || r.kind === state.refkind); });
    var h = '<p class="note">' + esc(B.refs_note) + "</p>" + filterBar("refkind", "種類", kinds) + count(rs.length, B.refs.length);
    h += rs.length ? '<div class="grid">' + rs.map(function (r) {
      var usedBy = B.layers.filter(function (l) { return l.refs.indexOf(r.id) >= 0; }).map(function (l) { return l.id; });
      var usedA = B.assets.filter(function (a) { return (a.refs || []).indexOf(r.id) >= 0; });
      return '<div class="card"><div class="meta">' + esc(r.kind) + (r.author ? "・" + hl(r.author) : "") + "</div>" +
        "<h4>" + refLink(r.id) + "</h4>" + (r.note ? "<p>" + hl(r.note) + "</p>" : "") +
        '<div class="chips">' + usedBy.map(layerChip).join("") + "</div>" +
        (usedA.length ? '<p class="meta">使っている資産：' + usedA.map(function (a) { return assetLink(a.id); }).join("、") + "</p>" : "") +
        (safeUrl(r.url) ? '<p class="meta">' + extLink(r.url, "出典を開く") + "</p>" : "") + "</div>";
    }).join("") + "</div>" : empty();
    $("#v-refs").innerHTML = h;
  }

  /* ---------- 2026年の歩み ---------- */
  function renderTimeline() {
    var ts = B.timeline.filter(function (t) { return hit("tl", t); });
    var h = '<p class="note">' + esc(B.timeline_note) + "</p>" + count(ts.length, B.timeline.length);
    h += ts.length ? '<table class="tl"><thead><tr><th>時期</th><th>出来事</th><th>関係する資産</th></tr></thead><tbody>' +
      ts.map(function (t) {
        return '<tr><td class="d">' + esc(t.date) + "</td><td>" + hl(t.title) + "</td><td>" +
          (t.assets || []).map(assetLink).join("、") + "</td></tr>";
      }).join("") + "</tbody></table>" : empty();
    $("#v-timeline").innerHTML = h;
  }

  /* ---------- 詳細ダイアログ ---------- */
  var opener = null;
  function openDetail(type, id, from) {
    var d = $("#detail"), body = "", title = "";
    if (type === "asset") {
      var a = A[id]; if (!a) return;
      title = a.title;
      body = '<div class="meta">' + esc(a.date) + "・" + esc(a.kind) + "・届け先：" + esc(a.audience.join("／")) + "</div>" +
        '<div class="chips">' + statusChip(a) + a.layers.map(layerChip).join("") + "</div>" +
        "<p>" + esc(a.summary) + "</p>" +
        (a.principles && a.principles.length ? "<h4>込めた立場・原則</h4><ul>" + a.principles.map(principleLi).join("") + "</ul>" : "") +
        (a.refs && a.refs.length ? "<h4>参照する知識</h4><ul>" + a.refs.map(function (r) { return "<li>" + refLink(r) + "</li>"; }).join("") + "</ul>" : "") +
        (a.links && a.links.length ? "<h4>開く</h4><p>" + links(a.links) + "</p>" : "") +
        (a.local ? '<h4>手元の置き場所</h4><p class="meta path">' + esc(a.local) + "</p>" : "");
    } else if (type === "ref") {
      var r = R[id]; if (!r) return;
      title = r.title;
      var usedA = B.assets.filter(function (x) { return (x.refs || []).indexOf(r.id) >= 0; });
      body = '<div class="meta">' + esc(r.kind) + (r.author ? "・" + esc(r.author) : "") + (r.license ? "・" + esc(r.license) : "") + "</div>" +
        (r.note ? claudeBlock(r.note, "claude") : "") +
        (usedA.length ? "<h4>使っている資産</h4><ul>" + usedA.map(function (x) { return "<li>" + assetLink(x.id) + "</li>"; }).join("") + "</ul>" : "") +
        (safeUrl(r.url) ? "<p>" + extLink(r.url, "出典を開く") + "</p>" : "");
    }
    $("#detail-title").textContent = title;
    $("#detail-body").innerHTML = body;
    if (!d.open) opener = from || document.activeElement;
    if (typeof d.showModal === "function") { if (!d.open) d.showModal(); } else { d.setAttribute("open", ""); }
    $("#detail .close").focus();
  }
  function closeDetail() { var d = $("#detail"); if (d.open) d.close(); }
  $("#detail").addEventListener("close", function () { if (opener && document.body.contains(opener)) opener.focus(); opener = null; });

  /* ---------- 画面の切り替え・イベント ---------- */
  var renderers = { home: renderHome, mvv: renderMVV, layers: renderLayers, offerings: renderOfferings,
    assets: renderAssets, refs: renderRefs };
  if (B.timeline && $("#v-timeline")) renderers.timeline = renderTimeline; // 年表は手元版だけ
  var current = "mvv";
  function show(view) {
    current = view;
    $$("nav.tabs button").forEach(function (b) {
      if (b.dataset.view === view) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    $$("section.view").forEach(function (s) { var on = s.id === "v-" + view; s.classList.toggle("active", on); s.hidden = !on; });
    $("#q").disabled = view === "home";
    $("#qhint").textContent = view === "home" ? "概要では絞り込まない。ほかの画面で使う" : "いま開いている画面の中を絞り込む";
    renderers[view]();
    try { history.replaceState(null, "", "?view=" + view); } catch (e) { /* ローカルで開いたときは無視 */ }
  }
  function rerender(focusSel) {
    renderers[current]();
    if (focusSel) { var el = $(focusSel); if (el) el.focus(); }
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-view],[data-goto],[data-open],[data-f],.close");
    if (!t) return;
    if (t.classList.contains("close")) { closeDetail(); return; }
    if (t.dataset.view) { show(t.dataset.view); return; }
    if (t.dataset.goto) {
      show(t.dataset.goto); window.scrollTo(0, 0);
      var nb = $('nav.tabs [data-view="' + t.dataset.goto + '"]'); if (nb) nb.focus();
      return;
    }
    if (t.dataset.open) { openDetail(t.dataset.open, t.dataset.id, t.closest("dialog") ? null : t); return; }
    if (t.dataset.f) {
      state[t.dataset.f] = t.dataset.v;
      rerender('[data-f="' + t.dataset.f + '"][data-v="' + CSS.escape(t.dataset.v) + '"]');
    }
  });
  $("#detail").addEventListener("click", function (e) { if (e.target === this) closeDetail(); });
  var timer;
  function onQuery(v) { clearTimeout(timer); timer = setTimeout(function () { state.q = v.trim(); rerender(); }, 120); }
  $("#q").addEventListener("input", function (e) { if (!e.isComposing) onQuery(this.value); });
  $("#q").addEventListener("compositionend", function () { onQuery(this.value); });
  // 印刷するときは全画面を描いてから出す
  window.addEventListener("beforeprint", function () {
    Object.keys(renderers).forEach(function (k) { renderers[k](); });
    $$("section.view").forEach(function (s) { s.hidden = false; });
    $$("details.basis,details.quotes-all").forEach(function (x) { x.open = true; });
  });
  window.addEventListener("afterprint", function () { show(current); });

  $("#edition").textContent = B.meta.edition;
  var start = new URLSearchParams(location.search).get("view") || "mvv";
  show(renderers[start] ? start : "mvv"); // 最初に開くのは MVV
})();
