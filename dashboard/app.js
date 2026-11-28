// Northlight dashboard: sort, filter, search and inspect the board.
// Reads window.NORTHLIGHT from rows.js (same directory, no network).
(function () {
  "use strict";
  var D = window.NORTHLIGHT;
  var ROWS = D.rows;
  var META = D.meta;

  var state = { sort: "ev", dir: -1, q: "", verdict: "All", watchOnly: false, cat: "All", sel: null };

  function $(id) { return document.getElementById(id); }
  function money(n) {
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    return "$" + Math.round(n);
  }
  function pct(x) { return (x * 100).toFixed(1) + "%"; }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function changeCell(g) {
    if (g === null || g === undefined) return '<span class="muted">—</span>';
    var cls = g >= 0 ? "up" : "down";
    return '<span class="' + cls + '">' + (g >= 0 ? "+" : "") + g.toFixed(1) + "%</span>";
  }

  var VERDICT_ORDER = { Farm: 0, Watch: 1, Skip: 2 };
  function sortVal(r, k) {
    if (k === "r") return r.r;
    if (k === "n") return r.n.toLowerCase();
    if (k === "c") return r.c.toLowerCase();
    if (k === "t") return r.t;
    if (k === "g") return r.g === null ? -1e9 : r.g;
    if (k === "iv") return r.iv;
    if (k === "o") return r.o;
    if (k === "ev") return r.ev;
    if (k === "v") return VERDICT_ORDER[r.v];
    if (k === "f") return r.f;
    return r.r;
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return ROWS.filter(function (r) {
      if (state.verdict !== "All" && r.v !== state.verdict) return false;
      if (state.watchOnly && !r.w) return false;
      if (state.cat !== "All" && r.c !== state.cat) return false;
      if (q && (r.n + " " + r.s + " " + r.c).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      var va = sortVal(a, state.sort), vb = sortVal(b, state.sort);
      var d = va < vb ? -1 : va > vb ? 1 : (a.s < b.s ? -1 : 1);
      return d * state.dir;
    });
  }

  function render() {
    var list = filtered();
    var tb = $("rows");
    var html = "";
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      html += '<tr data-slug="' + esc(r.s) + '"' + (state.sel === r.s ? ' class="sel"' : "") + ">" +
        '<td class="num">' + r.r + "</td>" +
        '<td class="namecell"><b>' + esc(r.n) + "</b><span>" + esc(r.s) + "</span>" +
        (r.w ? '<span class="wl">WATCHLIST</span>' : "") + "</td>" +
        "<td>" + esc(r.c) + "</td>" +
        '<td class="num">' + money(r.t) + "</td>" +
        "<td class=\"num\">" + changeCell(r.g) + "</td>" +
        '<td class="num">' + money(r.iv) + "</td>" +
        '<td class="num">' + pct(r.o) + "</td>" +
        '<td class="num"><b>' + money(r.ev) + "</b></td>" +
        '<td><span class="tag ' + r.v + '">' + r.v + "</span></td>" +
        '<td class="num">$' + r.f.toFixed(2) + "/h</td></tr>";
    }
    tb.innerHTML = html;
    $("countLine").textContent = list.length + " of " + ROWS.length + " protocols shown — ranked by expected value (implied value × launch odds).";
    var heads = document.querySelectorAll("#board th");
    for (var h = 0; h < heads.length; h++) {
      var k = heads[h].getAttribute("data-k");
      heads[h].textContent = heads[h].textContent.replace(/ [▲▼]$/, "") + (k === state.sort ? (state.dir === -1 ? " ▼" : " ▲") : "");
    }
  }

  function detailHTML(r) {
    var steps = "";
    for (var i = 0; i < r.p.length; i++) steps += "<li>" + esc(r.p[i]) + "</li>";
    return "<h2>" + esc(r.n) + ' <span class="tag ' + r.v + '">' + r.v + "</span></h2>" +
      '<p class="sub2">' + esc(r.s) + " · " + esc(r.c) + " · " + esc(r.ch.join(", ")) +
      (r.w ? ' · <span class="wl">ON THE WATCHLIST</span>' : "") + "</p>" +
      '<div class="kv">' +
      "<div><span>Expected value</span><b>" + money(r.ev) + "</b></div>" +
      "<div><span>Implied value at launch</span><b>" + money(r.iv) + "</b></div>" +
      "<div><span>Launch odds · 12 mo</span><b>" + pct(r.o) + "</b></div>" +
      "<div><span>TVL</span><b>" + money(r.t) + "</b></div>" +
      "<div><span>7-day TVL change</span><b>" + (r.g === null ? "—" : (r.g >= 0 ? "+" : "") + r.g.toFixed(1) + "%") + "</b></div>" +
      "<div><span>Records no token for</span><b>" + (r.a === null ? "unknown" : r.a + " days") + "</b></div>" +
      "<div><span>Farm rate</span><b>$" + r.f.toFixed(2) + "/h</b></div>" +
      "<div><span>Plan time · cost</span><b>" + r.h + " h · $" + r.k + "</b></div>" +
      "</div>" +
      "<h3>How to farm it</h3><ol>" + steps + "</ol>" +
      '<p class="note">Implied value comes from the fitted line ln(mcap) = ' +
      META.fitted.intercept.toFixed(3) + " + " + META.fitted.tvlSlope.toFixed(3) + "·ln(TVL) " +
      (META.fitted.growthUsed >= 0 ? "+" : "−") + " " + Math.abs(META.fitted.growthUsed).toFixed(3) +
      "·ln(1 + 7d change), fitted on the " + META.fitted.n + " protocols that record a market cap. " +
      "Odds come from a censored hazard of " + (META.hazard.pooled * 100).toFixed(2) +
      "% a year, adjusted per category. Every protocol on this board records no token.</p>";
  }

  function showDetail(slug) {
    var r = null;
    for (var i = 0; i < ROWS.length; i++) if (ROWS[i].s === slug) { r = ROWS[i]; break; }
    state.sel = slug;
    if (!r) { $("detail").hidden = true; render(); return; }
    $("detailBody").innerHTML = detailHTML(r);
    $("detail").hidden = false;
    render();
  }

  function applyHash() {
    var h = window.location.hash || "#/";
    var m = h.match(/^#\/p\/(.+)$/);
    if (m) { showDetail(decodeURIComponent(m[1])); return; }
    var f = h.match(/^#\/f\/(Farm|Watch|Skip)$/);
    if (f) {
      state.verdict = f[1];
      document.querySelectorAll(".verdicts button").forEach(function (b) {
        b.classList.toggle("on", b.getAttribute("data-v") === f[1]);
      });
      state.sel = null;
      $("detail").hidden = true;
      render();
      return;
    }
    state.sel = null;
    $("detail").hidden = true;
    render();
  }

  function init() {
    $("metaLine").innerHTML = "Snapshot " + esc(META.as_of) + " · " + META.protocols +
      " protocols · " + META.rows + " ranked rows";
    $("methodLine").textContent =
      "Log-log value model fitted on the " + META.fitted.n + " protocols that record a market cap, " +
      "with a half-weight growth term; launch odds from a censored hazard (" +
      (META.hazard.pooled * 100).toFixed(2) + "%/yr pooled, " + META.hazard.events + " launches over " +
      Math.round(META.hazard.exposureYears) + " exposure-years); ranked by expected value = implied value × odds. " +
      "A high expected value does not always mean Farm: a very large TVL splits the airdrop across many " +
      "farmers, so the rate per hour can be low — the verdict weighs the farmer's hourly return and the " +
      "launch odds, not the protocol's size alone. " +
      "Held-out log10 error: walk-forward " + META.validation.walkForward +
      ", leave-one-out " + META.validation.leaveOneOut + ", time split " + META.validation.timeSplit + ".";
    var v = META.verdicts;
    $("statLine").innerHTML =
      '<span class="chip"><b>' + v.Farm + '</b> Farm</span>' +
      '<span class="chip"><b>' + v.Watch + '</b> Watch</span>' +
      '<span class="chip"><b>' + v.Skip + '</b> Skip</span>' +
      '<span class="chip"><b>' + META.watchlist + '</b> watchlist covered</span>';

    var cats = {};
    ROWS.forEach(function (r) { cats[r.c] = true; });
    var opts = '<option value="All">All categories</option>';
    Object.keys(cats).sort().forEach(function (c) { opts += '<option value="' + esc(c) + '">' + esc(c) + "</option>"; });
    $("cat").innerHTML = opts;

    $("q").addEventListener("input", function (e) { state.q = e.target.value; render(); });
    $("cat").addEventListener("change", function (e) { state.cat = e.target.value; render(); });
    $("watchOnly").addEventListener("change", function (e) { state.watchOnly = e.target.checked; render(); });
    document.querySelectorAll(".verdicts button").forEach(function (b) {
      b.addEventListener("click", function () {
        state.verdict = b.getAttribute("data-v");
        document.querySelectorAll(".verdicts button").forEach(function (x) { x.classList.toggle("on", x === b); });
        render();
      });
    });
    document.querySelectorAll("#board th").forEach(function (th) {
      th.addEventListener("click", function () {
        var k = th.getAttribute("data-k");
        if (state.sort === k) state.dir = -state.dir;
        else { state.sort = k; state.dir = (k === "n" || k === "c") ? 1 : -1; }
        render();
      });
    });
    $("rows").addEventListener("click", function (e) {
      var tr = e.target.closest("tr");
      if (tr) window.location.hash = "#/p/" + encodeURIComponent(tr.getAttribute("data-slug"));
    });
    $("closeDetail").addEventListener("click", function () { window.location.hash = "#/"; });
    $("csvBtn").addEventListener("click", function () {
      var head = "rank,slug,name,category,tvl_usd,change_7d,implied_value_usd,launch_odds_12m,expected_value_usd,verdict,farm_rate_usd_per_h,farm_hours,farm_cost_usd\n";
      var lines = filtered().map(function (r) {
        return [r.r, r.s, '"' + r.n.replace(/"/g, '""') + '"', '"' + r.c + '"', r.t,
          r.g === null ? "" : r.g, r.iv, r.o, r.ev, r.v, r.f, r.h, r.k].join(",");
      });
      var blob = new Blob([head + lines.join("\n") + "\n"], { type: "text/csv" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "northlight-board.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    });
    window.addEventListener("hashchange", applyHash);
    applyHash();
  }

  init();
})();
