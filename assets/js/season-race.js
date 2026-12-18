/* season-race.js — the per-race breakdown page (race.html?r=<race_id>).
   Reads data/season-2026-pace.json (pace + coefficients) and
   data/race-explainers-2026.json (the per-term partial-residual clouds). */

(function () {
  "use strict";
  var PACE_URL = "data/season-2026-pace.json";
  var EXPLAIN_URL = "data/race-explainers-2026.json";
  var RACE = null, EXPLAIN = null;

  function qparam(k) { return new URLSearchParams(location.search).get(k); }
  function fmt(v, dp) { return v == null ? "–" : (v >= 0 ? "+" : "") + v.toFixed(dp == null ? 2 : dp); }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

  var COMPOUND_COLS = { SOFT: "#D8402E", MEDIUM: "#C7971F", HARD: "#8B8B95",
                        INTERMEDIATE: "#3f9b46", WET: "#2f6fb0" };

  /* ---------- header + fitted parameters ---------- */
  function fillHeader() {
    document.getElementById("r-eyebrow").textContent = "Round " + RACE.round + " · " + RACE.date;
    document.getElementById("r-title").textContent = RACE.name + " — race pace";
    document.title = RACE.name + " race pace — AgenticF1";
    var note = document.getElementById("r-note");
    if (note) { note.innerHTML = RACE.note || ""; note.hidden = !RACE.note; }
    document.getElementById("r-whatif").href =
      "pace-whatif.html#race=" + encodeURIComponent(RACE.race_id);
  }

  function fillParams() {
    var c = RACE.coef || {};
    var items = [];
    function add(label, key, dp, unit) {
      if (c[key] == null) return;
      items.push("<div><dt>" + label + "</dt><dd>" + c[key].toFixed(dp) + (unit || "") + "</dd></div>");
    }
    add("Tyre wear, mid-stint", "tyre_deg_slope_at_median_age_sec_per_lap", 3, " s/lap");
    ["SOFT", "MEDIUM", "HARD"].forEach(function (g) {
      add("Tyre wear, " + g.toLowerCase(), "tyre_deg_slope_" + g, 3, " s/lap");
    });
    add("Fuel burn + track rubbering-in", "race_progress_coef_sec_per_lap_remaining", 3, " s/lap");
    add("Track temperature", "track_temperature_coef_sec_per_degC", 3, " s/°C");
    add("Time lost right behind a car", "closeness_coef_sec_at_gap_zero", 2, " s");
    add("Behind a car in a fight", "closeness_battle_coef_sec_at_gap_zero", 2, " s");
    add("Behind a car being lapped", "closeness_lapping_coef_sec_at_gap_zero", 2, " s");
    add("Overtake-mode gain (within 1 s)", "overtake_mode_leq_1_0s_effect_sec", 2, " s");
    add("Overtake-mode gain, in a fight", "overtake_mode_battle_leq_1_0s_effect_sec", 2, " s");

    var lead = document.getElementById("r-params-lead");
    lead.textContent =
      "Before comparing drivers, the model removes the things that have nothing to do " +
      "with how quick the car was — tyre wear, fuel load, track temperature and dirty " +
      "air. Here is how big each of those was at " + RACE.name + ".";
    document.getElementById("r-params").innerHTML = items.join("") ||
      "<div><dt>Tyre wear</dt><dd>not separable this race</dd></div>";
  }

  /* ---------- fitted pace chart ---------- */
  function drawPace() {
    var el = document.getElementById("c_pace");
    if (!el) return;
    var t = F1Charts.tokens();
    var teamOf = {}; RACE.pace.forEach(function (d) { teamOf[d.name] = d.team; });
    var colors = F1Charts.driverColors(RACE.pace.map(function (d) { return d.name; }), teamOf);
    var rows = RACE.pace.slice().reverse();
    var names = rows.map(function (d) { return d.name + (d.extrap ? " *" : ""); });
    var fastest = Math.min.apply(null, RACE.pace.map(function (d) { return d.pure_pace; }));
    var xmin = Math.floor((fastest - 0.4) * 10) / 10;

    document.getElementById("r-pace-sub").textContent =
      "Every driver's lap time once the effects below are taken out, so the only thing " +
      "left is the car and driver. Whiskers show how tightly that is pinned down." +
      (rows.some(function (d) { return d.extrap; }) ? "  * ran an unusual compound — read with care." : "");

    var err = rows.map(function (d, i) {
      return d.ci_low == null ? null : [i, d.ci_low, d.ci_high];
    }).filter(Boolean);

    el.style.height = (rows.length * 22 + 64) + "px";
    var c = F1Charts.make(el);
    c.setOption({
      grid: { left: 8, right: 30, top: 30, bottom: 34, containLabel: true },
      xAxis: { type: "value", name: "fitted lap time  (s)", nameLocation: "middle", nameGap: 30,
               min: xmin, scale: true },
      yAxis: { type: "category", data: names, axisLabel: { fontSize: 10 } },
      tooltip: {
        trigger: "item",
        formatter: function (p) {
          var d = rows[p.dataIndex];
          return d.name + "<br>lap <b>" + d.pure_pace.toFixed(3) + " s</b>" +
            "<br>gap " + fmt(d.gap) + " s" + (d.pct == null ? "" : " · " + d.pct.toFixed(2) + "%") +
            (d.ci_low == null ? "" : "<br>range " + d.ci_low.toFixed(3) + " … " + d.ci_high.toFixed(3)) +
            (d.dtt == null ? "" : "<br>vs teammate " + fmt(d.dtt) + " s");
        }
      },
      series: [
        {
          type: "bar", barMaxWidth: 12,
          itemStyle: { color: function (p) { return colors[rows[p.dataIndex].name] || t.muted; },
                       borderRadius: [0, 3, 3, 0] },
          data: rows.map(function (d) { return d.pure_pace; })
        },
        {
          type: "custom", renderItem: renderWhisker, data: err, z: 3,
          silent: true, itemStyle: { borderColor: t.ink },
          encode: { x: [1, 2], y: 0 },
          markLine: {
            silent: true, symbol: "none",
            lineStyle: { color: t.lineStrong, width: 1, type: "dashed" },
            label: { show: true, formatter: "fastest", color: t.faint, fontSize: 10,
                     position: "end", distance: [0, 5] },
            data: [{ xAxis: fastest }]
          }
        }
      ]
    }, true);
  }

  function renderWhisker(params, api) {
    var i = api.value(0), lo = api.coord([api.value(1), i]), hi = api.coord([api.value(2), i]);
    var h = 4;
    var style = { stroke: api.style().borderColor || "#888", lineWidth: 1 };
    return {
      type: "group", children: [
        { type: "line", shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] }, style: style },
        { type: "line", shape: { x1: lo[0], y1: lo[1] - h, x2: lo[0], y2: lo[1] + h }, style: style },
        { type: "line", shape: { x1: hi[0], y1: hi[1] - h, x2: hi[0], y2: hi[1] + h }, style: style }
      ]
    };
  }

  /* ---------- wet start: pace through the wet window, one tyre group at a time ---------- */
  function drawWet() {
    var W = RACE.wet_start, sec = document.getElementById("wet-section");
    if (!sec) return;
    if (!W || !W.groups || !W.groups.length) { sec.hidden = true; return; }
    sec.hidden = false;
    var t = F1Charts.tokens();
    var teamOf = {};
    W.groups.forEach(function (g) { g.drivers.forEach(function (d) { teamOf[d.name] = d.team; }); });
    var colors = F1Charts.driverColors(Object.keys(teamOf), teamOf);

    document.getElementById("wet-lead").innerHTML =
      "This section shows how each driver ran the wet laps. The race started on a wet track. " +
      "Some cars used intermediate tyres and some used slick tyres. " +
      "Each of these two tyre types is a separate group, because cars on the same tyre type run in the same conditions. " +
      "The two groups are not compared with each other.<br><br>" +
      "A bar shows how much faster (left) or slower (right) a driver was than the median of the group. " +
      "The median is the middle lap time of the group on the same lap. " +
      "The data are laps " + W.first_lap + " to " + W.last_lap + ". " +
      "The diamond shows where the dry pace of the driver says they should be. " +
      "A bar to the left of the diamond means the driver did better in the wet than the dry pace shows.";

    var host = document.getElementById("wet-groups");
    host.innerHTML = "";
    W.groups.forEach(function (g) {
      var card = document.createElement("div");
      card.className = "wet-group";
      card.innerHTML = '<h3 class="t-h3">' + g.label + ", " + g.drivers.length + " cars</h3>" +
        '<div class="season-chart" data-role="bars"></div>' +
        '<p class="season-figure__sub">Each line is one driver. A line below 0 means the driver was faster than the group median on that lap.</p>' +
        '<div class="season-chart" data-role="lines" style="height:260px"></div>';
      host.appendChild(card);
      wetBars(card.querySelector('[data-role="bars"]'), g, colors, t);
      wetLines(card.querySelector('[data-role="lines"]'), g, W, colors, t);
    });
  }

  function wetBars(el, g, colors, t) {
    var rows = g.drivers;
    el.style.height = (rows.length * 24 + 70) + "px";
    var c = F1Charts.make(el);
    c.setOption({
      grid: { left: 8, right: 30, top: 18, bottom: 40, containLabel: true },
      xAxis: { type: "value", name: "seconds per lap against the group median  (left is faster)", nameLocation: "middle", nameGap: 28,
               splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
      yAxis: { type: "category", inverse: true, data: rows.map(function (d) { return d.name; }), axisLabel: { fontSize: 11 } },
      tooltip: {
        trigger: "item",
        formatter: function (p) {
          var d = rows[p.dataIndex];
          var gap = Math.abs(d.pace).toFixed(2) + " s per lap " + (d.pace < 0 ? "faster" : "slower") + " than the group";
          if (d.expected == null) return d.name + "<br>" + gap + "<br>" + d.n + " clean laps";
          return d.name + "<br>" + gap + "<br>Dry pace says " + fmt(d.expected) + " s" +
            "<br><b>" + Math.abs(d.beat).toFixed(2) + " s per lap " + (d.beat < 0 ? "better" : "worse") + " than the dry pace says</b>" +
            "<br>" + d.n + " clean laps";
        }
      },
      series: [
        { type: "bar", barMaxWidth: 12,
          itemStyle: { color: function (p) { return colors[rows[p.dataIndex].name] || t.muted; }, borderRadius: 3 },
          data: rows.map(function (d) { return d.pace; }),
          markLine: { silent: true, symbol: "none", lineStyle: { color: t.lineStrong, width: 1 },
                      label: { show: false }, data: [{ xAxis: 0 }] } },
        { type: "scatter", symbol: "diamond", symbolSize: 11, z: 4,
          itemStyle: { color: t.surface, borderColor: t.ink, borderWidth: 1.5 },
          data: rows.map(function (d, i) { return d.expected == null ? null : [d.expected, i]; }).filter(Boolean) }
      ]
    }, true);
  }

  function wetLines(el, g, W, colors, t) {
    var laps = [];
    for (var l = W.first_lap; l <= W.last_lap; l++) laps.push(l);
    var legendRows = Math.ceil(g.drivers.length / 6);
    el.style.height = (210 + legendRows * 24) + "px";
    var c = F1Charts.make(el);
    c.setOption({
      grid: { left: 8, right: 16, top: 14 + legendRows * 24, bottom: 30, containLabel: true },
      legend: { top: 0, textStyle: { fontSize: 10, color: t.muted }, itemWidth: 14, itemHeight: 3 },
      xAxis: { type: "category", data: laps, name: "lap", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "value", name: "seconds against the group median", nameLocation: "middle", nameGap: 36,
               splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
      tooltip: { trigger: "axis", valueFormatter: function (v) { return v == null ? "none" : fmt(v, 1) + " s"; } },
      series: g.drivers.map(function (d, i) {
        return { name: d.name, type: "line", symbolSize: 5, connectNulls: false,
                 lineStyle: { width: 2, color: colors[d.name] }, itemStyle: { color: colors[d.name] },
                 data: laps.map(function (l) { var v = d.laps[String(l)]; return v == null ? null : v; }),
                 markLine: i === 0 ? { silent: true, symbol: "none", lineStyle: { color: t.lineStrong, type: "dashed" },
                                       label: { show: false }, data: [{ yAxis: 0 }] } : undefined };
      })
    }, true);
  }

  /* ---------- fitted pace distribution (spread across fitting runs) ---------- */
  function drawVariantSpread() {
    var el = document.getElementById("c_variants");
    if (!el) return;
    var t = F1Charts.tokens();
    var chosen = RACE.variants.filter(function (x) { return x.label === RACE.chosen_label; })[0];

    var rows = RACE.pace.map(function (d) {
      var vals = RACE.variants.map(function (v) { return v.laps[d.num]; })
        .filter(function (x) { return x != null; });
      if (!vals.length) return null;
      return { name: d.name, num: d.num,
               lo: Math.min.apply(null, vals), hi: Math.max.apply(null, vals),
               chosen: chosen ? chosen.laps[d.num] : null };
    }).filter(Boolean).sort(function (a, b) {
      var av = a.chosen == null ? 1e9 : a.chosen, bv = b.chosen == null ? 1e9 : b.chosen;
      return av - bv;
    });

    var fastest = Math.min.apply(null, rows.map(function (r) { return r.lo; }));
    var xmin = Math.floor((fastest - 0.4) * 10) / 10;
    var names = rows.map(function (r) { return r.name; });
    var ranges = rows.map(function (r, i) { return [r.lo, r.hi, i]; });
    var picks = rows.map(function (r, i) { return r.chosen == null ? null : [r.chosen, i]; }).filter(Boolean);

    el.style.height = (rows.length * 20 + 64) + "px";
    var c = F1Charts.make(el);
    c.setOption({
      grid: { left: 8, right: 26, top: 12, bottom: 40, containLabel: true },
      xAxis: { type: "value", name: "fitted lap time  (s)", nameLocation: "middle", nameGap: 30,
               min: xmin, scale: true },
      yAxis: { type: "category", data: names, inverse: true, axisLabel: { fontSize: 10 } },
      tooltip: {
        trigger: "item", formatter: function (p) {
          var r = rows[p.value[p.value.length - 1] != null ? p.value[p.value.length - 1] : p.dataIndex];
          return r.name + "<br>[" + r.lo.toFixed(2) + ", " + r.hi.toFixed(2) + "]" +
            (r.chosen == null ? "" : "<br><b>" + r.chosen.toFixed(2) + "</b>");
        }
      },
      series: [
        {
          type: "custom", data: ranges, z: 1, encode: { x: [0, 1], y: 2 }, silent: true,
          renderItem: function (params, api) {
            var i = api.value(2), a = api.coord([api.value(0), i]), b = api.coord([api.value(1), i]);
            return { type: "line", shape: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] },
                     style: { stroke: t.lineStrong, lineWidth: 3, lineCap: "round" } };
          }
        },
        { type: "scatter", data: picks, z: 3, symbolSize: 7, itemStyle: { color: t.accent } }
      ]
    }, true);
  }

  /* ---------- rain-dry-rain: the three stage fits ---------- */
  var STAGE_STYLE = { "wet 1": { symbol: "circle", label: "Wet start", color: "#3A6EA5" },
                      "dry": { symbol: "triangle", label: "Dry", color: "#C07A00" },
                      "wet 2": { symbol: "rect", label: "Late shower", color: "#4F9A82" } };

  function stageLaps(p) { return "laps " + p.first_lap + "–" + p.last_lap; }

  function drawRain() {
    var R = RACE.rain_phases, sec = document.getElementById("rain-section");
    if (!sec) return;
    if (!R) { sec.hidden = true; return; }
    sec.hidden = false;
    // the variant spread belongs to the single combined-laps fit; here the stage fits are the answer
    var spread = document.getElementById("spread-section"), eff = document.getElementById("effects-eyebrow");
    if (spread) spread.hidden = true;
    if (eff) eff.textContent = "Section 02";
    var t = F1Charts.tokens();

    document.getElementById("rain-lead").innerHTML =
      "This race went wet, dry, wet, and the conditions in each stage are too different to fit as one. " +
      "Each stage was fitted separately, using only laps from that stage, and with the laps around each tyre change removed " +
      "(laps " + R.transitions.map(function (x) { return x.first_lap + "–" + x.last_lap; }).join(" and ") + "). " +
      "The final pace on this page is the weighted average of the three stage results. " +
      "Each stage counts by its share of the race that was run in settled conditions, and the weights are the same for every driver, " +
      "however many laps they ran in a stage. A stage’s pace is measured as seconds against the field average in that stage, " +
      "so the wet and dry lap times, which are about 10 s apart, can be averaged.";

    var COEF_ROWS = [
      ["tyre_deg_slope_at_median_age_sec_per_lap", "Tyre wear", 3, " s/lap"],
      ["race_progress_coef_sec_per_lap_remaining", "Fuel burn + track change", 3, " s/lap"],
      ["track_temperature_coef_sec_per_degC", "Track temperature", 3, " s/°C"],
      ["closeness_coef_sec_at_gap_zero", "Behind a car", 2, " s"],
      ["closeness_battle_coef_sec_at_gap_zero", "Behind a car in a fight", 2, " s"],
      ["closeness_lapping_coef_sec_at_gap_zero", "Behind a car being lapped", 2, " s"],
      ["overtake_mode_battle_leq_1_0s_effect_sec", "Overtake mode, in a fight", 2, " s"],
      ["overtake_mode_lapping_leq_1_0s_effect_sec", "Overtake mode, lapping", 2, " s"]
    ];
    document.getElementById("rain-stages").innerHTML = R.phases.map(function (p) {
      var st = STAGE_STYLE[p.name], f = p.fit || {}, c = f.coef || {};
      var pct = (p.weight * 100).toFixed(p.weight * 100 % 1 ? 1 : 0);
      var rows = COEF_ROWS.filter(function (r) { return c[r[0]] != null; }).map(function (r) {
        return "<div><dt>" + r[1] + "</dt><dd>" + fmt(c[r[0]], r[2]) + r[3] + "</dd></div>";
      }).join("");
      return '<article class="rain-stage" style="--stage:' + st.color + '">' +
        '<header><span class="rain-stage__pct">' + pct + "%</span>" +
        '<span class="rain-stage__name">' + st.label + "</span></header>" +
        '<p class="rain-stage__meta">' + (p.kind === "wet" ? "Intermediates" : "Slicks") + ", " + stageLaps(p) + "<br>" +
        (f.n_drivers || "?") + " drivers, " + (f.n_laps || "?") + " clean laps used</p>" +
        '<dl class="coef-readout rain-stage__coef">' + rows + "</dl>" +
        '<ul class="rain-stage__notes">' + (f.bullets || []).map(function (b) { return "<li>" + esc(b) + "</li>"; }).join("") + "</ul>" +
        "</article>";
    }).join("");

    var rows = R.drivers.slice().reverse();
    var offs = { "wet 1": -0.22, "dry": 0, "wet 2": 0.22 };
    var series = [], whisk = [];
    R.phases.forEach(function (p) {
      var st = STAGE_STYLE[p.name];
      var pts = [];
      rows.forEach(function (d, i) {
        var g = d.phases[p.name];
        if (!g || g.gap == null) return;
        pts.push({ value: [g.gap, i + offs[p.name]], name: d.name });
        if (g.lo != null) whisk.push([i + offs[p.name], g.lo, g.hi, st.color]);
      });
      series.push({
        name: st.label, type: "scatter", symbol: st.symbol, symbolSize: 9, z: 3, data: pts,
        itemStyle: { color: st.color, borderColor: t.surface, borderWidth: 1 }
      });
    });
    series.push({
      type: "custom", silent: true, z: 2, data: whisk, encode: { x: [1, 2], y: 0 },
      renderItem: function (params, api) {
        var a = api.coord([api.value(1), api.value(0)]), b = api.coord([api.value(2), api.value(0)]);
        var st = { stroke: whisk[params.dataIndex][3], lineWidth: 1.5, opacity: 0.8 }, h = 4; // [ a , b ]: a bar with a cap at each end
        return { type: "group", children: [
          { type: "line", shape: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, style: st },
          { type: "line", shape: { x1: a[0], y1: a[1] - h, x2: a[0], y2: a[1] + h }, style: st },
          { type: "line", shape: { x1: b[0], y1: b[1] - h, x2: b[0], y2: b[1] + h }, style: st } ] };
      }
    });
    series.push({
      name: "Combined", type: "scatter", symbol: "path://M0,-1 L1,0 L0,1 L-1,0 Z", symbolSize: 13, z: 5,
      data: rows.map(function (d, i) { return { value: [d.final, i], name: d.name }; }),
      itemStyle: { color: t.ink }
    });

    var el = document.getElementById("c_rain");
    el.style.height = (rows.length * 34 + 90) + "px";
    var c = F1Charts.make(el);
    c.setOption({
      grid: { left: 8, right: 24, top: 36, bottom: 40, containLabel: true },
      legend: { top: 0, right: 0, itemWidth: 12, itemHeight: 10, textStyle: { fontSize: 11, color: t.muted },
                data: R.phases.map(function (p) { return STAGE_STYLE[p.name].label; }).concat(["Combined"]) },
      xAxis: { type: "value", min: -0.5, name: "seconds behind the fastest driver in each stage  ( [ a, b ] = 95% range)",
               nameLocation: "middle", nameGap: 28, axisLabel: { formatter: function (v) { return v < 0 ? "" : v; } }, splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
      yAxis: { type: "value", min: -0.5, max: rows.length - 0.5, interval: 1,
               axisLabel: { fontSize: 11, customValues: rows.map(function (_, i) { return i; }),
                            formatter: function (v) { return rows[Math.round(v)] ? rows[Math.round(v)].name : ""; } },
               splitLine: { show: false }, axisTick: { show: false } },
      tooltip: {
        trigger: "item",
        formatter: function (q) {
          if (!q.data || q.data.name == null) return "";
          var d = rows.filter(function (x) { return x.name === q.data.name; })[0];
          if (!d) return "";
          var lines = [d.name];
          R.phases.forEach(function (p) {
            var g = d.phases[p.name];
            lines.push(STAGE_STYLE[p.name].label + ": " + (g && g.gap != null ? "+" + g.gap.toFixed(2) + " s" +
              (g.lo != null ? "  [" + g.lo.toFixed(2) + ", " + g.hi.toFixed(2) + "]" : "") : "no clean laps"));
          });
          lines.push("<b>Combined: +" + d.final.toFixed(2) + " s (±" + d.final_ci.toFixed(2) + ")</b>");
          return lines.join("<br>");
        }
      },
      series: series
    }, true);

    drawRainViolins(R, R.drivers, t);
    document.getElementById("rain-notes").innerHTML = (R.observations || []).map(function (x) {
      return "<li>" + esc(x) + "</li>";
    }).join("");
  }

  /* one violin per driver per stage: the laps the stage's fit used, with the fitted pace and its range on top */
  function kde(v, grid) {
    var n = v.length, mean = v.reduce(function (a, b) { return a + b; }, 0) / n;
    var sd = Math.sqrt(v.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (n - 1));
    var h = 0.55 * sd * 1; // 0.55 x the lap-time spread
    return grid.map(function (x) {
      return v.reduce(function (a, b) { var z = (x - b) / h; return a + Math.exp(-0.5 * z * z); }, 0);
    });
  }

  function drawRainViolins(R, rows, t) {
    var host = document.getElementById("rain-violins");
    host.innerHTML = "";
    document.getElementById("rain-violin-sub").textContent =
      "One shape per driver, in the same order in all three panels: the spread of the clean laps the stage's fit used. " +
      "The diamond is the fitted pace and the bar its 95% range. Each panel has its own time axis (the dry laps are about 10 s faster), so compare drivers within a panel, not across panels.";
    var teamOf = {}; rows.forEach(function (d) { teamOf[d.name] = d.team; });
    var colors = F1Charts.driverColors(rows.map(function (d) { return d.name; }), teamOf);
    R.phases.forEach(function (p, pi) {
      var st = STAGE_STYLE[p.name];
      var box = document.createElement("div");
      box.className = "rain-violin" + (pi === 0 ? " rain-violin--first" : "");
      box.innerHTML = '<p class="rain-violin__title"><b>' + st.label + "</b> " + (p.kind === "wet" ? "intermediates" : "slicks") + ", " + stageLaps(p) + "</p>" +
        '<div class="season-chart" style="height:' + (rows.length * 26 + 56) + 'px"></div>';
      host.appendChild(box);
      var shapes = [], dots = [], marks = [], whisk = [], lo = Infinity, hi = -Infinity;
      rows.forEach(function (d, i) {
        var g = d.phases[p.name];
        if (!g || !g.laps || !g.laps.length) return;
        var v = g.laps, col = colors[d.name] || t.muted;
        lo = Math.min(lo, Math.min.apply(null, v), g.pace_lo == null ? Infinity : g.pace_lo);
        hi = Math.max(hi, Math.max.apply(null, v), g.pace_hi == null ? -Infinity : g.pace_hi);
        v.forEach(function (x, k) { dots.push([x, i + (((k * 37) % 11) / 11 - 0.5) * 0.5]); });
        if (v.length >= 3) {
          var a = Math.min.apply(null, v), b = Math.max.apply(null, v), grid = [];
          for (var k = 0; k < 60; k++) grid.push(a + (b - a) * k / 59);
          var dens = kde(v, grid), m = Math.max.apply(null, dens);
          shapes.push({ i: i, col: col, grid: grid, half: dens.map(function (z) { return z / m * 0.4; }) });
        }
        if (g.pace != null) marks.push([g.pace, i]);
        if (g.pace_lo != null) whisk.push([i, g.pace_lo, g.pace_hi]);
      });
      var pad = (hi - lo) * 0.04, step = Math.max(1, Math.ceil((hi - lo + 2 * pad) / 4));
      var x0 = Math.floor((lo - pad) / step) * step, x1 = Math.ceil((hi + pad) / step) * step;
      var c = F1Charts.make(box.querySelector(".season-chart"));
      c.setOption({
        grid: { left: pi === 0 ? 8 : 6, right: 10, top: 6, bottom: 34, containLabel: pi === 0 },
        xAxis: { type: "value", min: x0, max: x1, interval: step, name: "lap time  (s)", nameLocation: "middle", nameGap: 24,
                 axisLabel: { hideOverlap: true, fontSize: 10 },
                 splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
        yAxis: { type: "value", min: -0.5, max: rows.length - 0.5, inverse: true, interval: 1,
                 axisLabel: { show: pi === 0, fontSize: 11, customValues: rows.map(function (_, i) { return i; }),
                              formatter: function (v) { return rows[Math.round(v)] ? rows[Math.round(v)].name : ""; } },
                 splitLine: { show: false }, axisTick: { show: false } },
        tooltip: { show: false },
        series: [
          { type: "custom", silent: true, z: 1, data: shapes.map(function (_, k) { return k; }),
            renderItem: function (params, api) {
              var sh = shapes[params.dataIndex], pts = [];
              sh.grid.forEach(function (x, k) { pts.push(api.coord([x, sh.i - sh.half[k]])); });
              for (var k = sh.grid.length - 1; k >= 0; k--) pts.push(api.coord([sh.grid[k], sh.i + sh.half[k]]));
              return { type: "polygon", shape: { points: pts }, style: { fill: sh.col, opacity: 0.55, stroke: sh.col, lineWidth: 1 } };
            } },
          { type: "scatter", data: dots, symbolSize: 3, large: true, z: 2, silent: true, itemStyle: { color: t.ink, opacity: 0.25 } },
          { type: "custom", silent: true, z: 3, data: whisk, encode: { x: [1, 2], y: 0 },
            renderItem: function (params, api) {
              var a = api.coord([api.value(1), api.value(0)]), b = api.coord([api.value(2), api.value(0)]);
              return { type: "line", shape: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, style: { stroke: t.ink, lineWidth: 2.5 } };
            } },
          { type: "scatter", symbol: "diamond", symbolSize: 9, z: 4, data: marks, silent: true,
            itemStyle: { color: "#fff", borderColor: t.ink, borderWidth: 1.5 } }
        ]
      }, true);
    });
  }

  /* ---------- insights ---------- */
  function fillInsights() {
    var list = RACE.insights || [];
    var sec = document.getElementById("insights-section");
    if (!list.length) { sec.hidden = true; return; }
    sec.hidden = false;
    document.getElementById("r-insights").innerHTML = list.map(function (x) {
      return '<li><span class="insight-tag">' + esc(x.tag) + "</span>" + esc(x.text) + "</li>";
    }).join("");
  }

  /* ---------- "how each effect was fitted" panels ---------- */
  var PANELS = [
    ["tyre", "Tyre wear", "tyre age  (laps)"],
    ["fuel", "Fuel + track evolution", "laps remaining"],
    ["temp", "Track temperature", "track temp  (°C)"],
    ["traffic", "Time lost in dirty air", "closeness  (0 clear · 1 on the tail)"],
    ["overtake", "Overtake mode", ""],
    ["compound", "Starting tyre offset", ""]
  ];

  // y-axis unit label per panel, rendered as a CSS-rotated overlay outside
  // the chart canvas — see the comment at its usage site in drawExplainers.
  var AXIS_UNIT = {
    tyre: "residual (s)", fuel: "residual (s)", temp: "residual (s)",
    traffic: "residual (s)", overtake: "residual (s)", compound: "s vs reference"
  };

  // the fitted size of each effect, pulled from the chosen fit's coefficients —
  // shown next to the panel title so the picture carries its own answer.
  function signed(v, dp, unit) { return (v >= 0 ? "+" : "") + v.toFixed(dp) + (unit || ""); }
  function panelSub(key, panel, coef) {
    var c = coef || RACE.coef || {};
    if (key === "tyre") {
      if (panel && panel.mode === "per_compound") {
        var parts = ["SOFT", "MEDIUM", "HARD"].map(function (g) {
          var s = c["tyre_deg_slope_" + g];
          return s == null ? null : g[0] + " " + signed(s, 3);
        }).filter(Boolean);
        return parts.length ? parts.join("  ") + " s/lap" : "";
      }
      if (panel && panel.mode === "dropped") return "folded into fuel";
      var m = c.tyre_deg_slope_at_median_age_sec_per_lap;
      return m == null ? "" : signed(m, 3, " s/lap") + " at mid-stint";
    }
    if (key === "fuel") return c.race_progress_coef_sec_per_lap_remaining == null ? ""
      : signed(c.race_progress_coef_sec_per_lap_remaining, 3, " s per lap");
    if (key === "temp") return c.track_temperature_coef_sec_per_degC == null ? ""
      : signed(c.track_temperature_coef_sec_per_degC, 3, " s/°C");
    if (key === "traffic") {
      if (panel && panel.mode === "split") {
        var b = c.closeness_battle_coef_sec_at_gap_zero, l = c.closeness_lapping_coef_sec_at_gap_zero;
        var s = [];
        if (b != null) s.push("fight " + signed(b, 2));
        if (l != null) s.push("lapping " + signed(l, 2));
        return s.length ? s.join("  ") + " s on the tail" : "";
      }
      return c.closeness_coef_sec_at_gap_zero == null ? ""
        : signed(c.closeness_coef_sec_at_gap_zero, 2, " s") + " on the tail";
    }
    if (key === "overtake") {
      if (panel && panel.mode === "split") {
        var ob = c.overtake_mode_battle_leq_1_0s_effect_sec, ol = c.overtake_mode_lapping_leq_1_0s_effect_sec;
        var q = [];
        if (ob != null) q.push("fight " + signed(ob, 2));
        if (ol != null) q.push("lapping " + signed(ol, 2));
        return q.length ? q.join("  ") + " s" : "";
      }
      return c.overtake_mode_leq_1_0s_effect_sec == null ? ""
        : signed(c.overtake_mode_leq_1_0s_effect_sec, 2, " s") + " within 1 s";
    }
    if (key === "compound") return panel && panel.reference
      ? "pace on a fresh tyre vs the " + panel.reference.toLowerCase() + " tyre" : "";
    return "";
  }

  function drawExplainers() {
    var host = document.getElementById("r-explain");
    if (!host) return;
    var ex = EXPLAIN && EXPLAIN.races ? EXPLAIN.races[RACE.race_id] : null;
    if (!ex) { host.innerHTML = '<p class="t-note">No fitted-effect detail for this race.</p>'; return; }
    host.innerHTML = "";
    var R = RACE.rain_phases;
    if (R && ex.stages) {
      host.className = "";   // the stage grids below are the grids
      // rain-dry-rain: each stage has its own fit, so each gets its own set of panels
      ex.stages.forEach(function (st, i) {
        var ph = R.phases[i], head = document.createElement("h3");
        head.className = "t-h3 explain-stage";
        head.textContent = STAGE_STYLE[st.name].label + " (" + stageLaps(ph) + ")";
        host.appendChild(head);
        var grid = document.createElement("div");
        grid.className = "explain-grid";
        host.appendChild(grid);
        drawPanelSet(grid, st.panels, ph.fit.coef, "s" + i + "_");
      });
      return;
    }
    drawPanelSet(host, ex.panels, RACE.coef, "");
  }

  function drawPanelSet(host, panels, coef, idp) {
    PANELS.forEach(function (p) {
      var panel = panels[p[0]];
      if (idp && p[0] === "compound") return;   // one tyre class per stage: no offset to show
      // overtake mode never switches on in a stage run under the wet-weather lockout: nothing to compare
      if (idp && p[0] === "overtake" && !(panel && (panel.groups || []).some(function (g) { return g.on && g.resid.length; }))) return;
      var sub = panelSub(p[0], panel, coef);
      var subHtml = sub ? '<div class="explain-panel__sub">' + esc(sub) + "</div>" : "";
      var axisLabel = AXIS_UNIT[p[0]] || "";
      var axisLabelHtml = axisLabel
        ? '<div class="explain-axis-label">' + esc(axisLabel) + "</div>" : "";
      var card = document.createElement("div");
      card.className = "explain-panel";
      card.innerHTML = '<h3 class="explain-panel__t">' + p[1] + "</h3>" + subHtml +
        '<div class="explain-chart-wrap">' + axisLabelHtml +
        '<div class="explain-chart" id="ex_' + idp + p[0] + '"></div></div>';
      host.appendChild(card);
      var el = card.querySelector(".explain-chart");
      if (p[0] === "compound") drawCompound(el, panel);
      else if (p[0] === "overtake") drawOvertake(el, panel);
      else if (p[0] === "tyre") drawTyre(el, panel, p[2]);
      else if (p[0] === "traffic") drawTraffic(el, panel, p[2]);
      else drawScatterFit(el, panel, p[2]);
    });
  }

  function baseScatterOption(t, xname) {
    return {
      // left: 22 reserves room for the .explain-axis-label CSS overlay
      // (~16px rotated text) sitting just outside the canvas; containLabel
      // expands beyond that as needed for the tick-number labels
      // themselves, which is the one thing it's always handled correctly.
      grid: { left: 22, right: 18, top: 14, bottom: 30, containLabel: true },
      xAxis: { type: "value", scale: true, name: xname, nameLocation: "middle", nameGap: 25,
               nameTextStyle: { color: t.faint, fontSize: 11 }, axisLabel: { fontSize: 11 },
               splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
      yAxis: { type: "value", scale: true, axisLabel: { fontSize: 11 },
               splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
      tooltip: { show: false }
    };
  }

  function drawScatterFit(el, panel, xname) {
    var t = F1Charts.tokens();
    var c = F1Charts.make(el);
    if (!panel || !panel.points) { el.parentNode.style.display = "none"; return; }
    var o = baseScatterOption(t, xname);
    o.series = [
      { type: "scatter", data: panel.points, symbolSize: 4, large: true,
        itemStyle: { color: t.accent, opacity: 0.28 } },
      { type: "line", data: panel.line, showSymbol: false, z: 3,
        lineStyle: { color: t.ink, width: 2 } }
    ];
    c.setOption(o, true);
  }

  function drawTyre(el, panel, xname) {
    var t = F1Charts.tokens();
    var c = F1Charts.make(el);
    if (!panel || panel.mode === "dropped" || !panel.points) {
      c.setOption({ title: { text: "folded into the fuel effect\n(tyre age tracked lap number\ntoo closely to separate)", left: "center",
        top: "middle", textStyle: { color: t.faint, fontSize: 11, lineHeight: 15, align: "center" } } }, true);
      return;
    }
    var o = baseScatterOption(t, xname);
    var byC = {};
    panel.points.forEach(function (pt) { (byC[pt[2]] = byC[pt[2]] || []).push([pt[0], pt[1]]); });
    var series = Object.keys(byC).map(function (cmp) {
      return { type: "scatter", data: byC[cmp], symbolSize: 4, large: true,
               itemStyle: { color: COMPOUND_COLS[cmp] || t.muted, opacity: 0.3 } };
    });
    (panel.curves || []).forEach(function (cv) {
      series.push({ type: "line", data: cv.line, showSymbol: false, z: 3,
        lineStyle: { color: cv.compound ? (COMPOUND_COLS[cv.compound] || t.ink) : t.ink, width: 2 } });
    });
    o.series = series;
    c.setOption(o, true);
  }

  function drawTraffic(el, panel, xname) {
    var t = F1Charts.tokens();
    var c = F1Charts.make(el);
    if (!panel || !panel.series || !panel.series.length) { el.parentNode.style.display = "none"; return; }
    var SPLIT_COLS = { battle: "#3671C6", lapping: "#D8402E" };
    var o = baseScatterOption(t, xname);
    var series = [];
    panel.series.forEach(function (s) {
      var col = s.cls ? SPLIT_COLS[s.cls] : t.accent;
      series.push({ type: "scatter", data: s.points || [], symbolSize: 4, large: true,
        itemStyle: { color: col, opacity: 0.28 } });
      if (s.line) series.push({ type: "line", data: s.line, showSymbol: false, z: 3,
        lineStyle: { color: s.cls ? col : t.ink, width: 2 } });
    });
    o.series = series;
    c.setOption(o, true);
  }

  function jitter(i, seed) {
    var v = (Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453);
    return v - Math.floor(v);
  }
  function mean(a) { return a.reduce(function (x, y) { return x + y; }, 0) / (a.length || 1); }
  function stdev(a) {
    var m = mean(a);
    return Math.sqrt(a.reduce(function (s, y) { return s + (y - m) * (y - m); }, 0) / (a.length || 1));
  }
  function kde1d(vals, grid, bw) {
    return grid.map(function (g) {
      var s = 0;
      for (var j = 0; j < vals.length; j++) { var u = (g - vals[j]) / bw; s += Math.exp(-0.5 * u * u); }
      return s / (vals.length * bw * 2.5066283);
    });
  }

  function drawOvertake(el, panel) {
    var t = F1Charts.tokens();
    var c = F1Charts.make(el);
    if (!panel || !panel.groups || !panel.groups.length) { el.parentNode.style.display = "none"; return; }
    var groups = panel.groups;
    var cats = groups.map(function (g) { return g.label; });

    // tight axis padding: a 0.5s-rounded buffer (the original) could waste
    // up to a third of the vertical canvas on pure margin beyond the actual
    // residuals — rounding to 0.2 with a slimmer buffer keeps the violins
    // themselves filling 82-94% of the box instead of 66-91%.
    var all = [];
    groups.forEach(function (g) { all = all.concat(g.resid); });
    var ymin = Math.floor((Math.min.apply(null, all) - 0.06) * 5) / 5;
    var ymax = Math.ceil((Math.max.apply(null, all) + 0.06) * 5) / 5;
    var yGrid = []; for (var k = 0; k <= 40; k++) yGrid.push(ymin + (ymax - ymin) * k / 40);

    var violins = groups.map(function (g, gi) {
      if (g.resid.length < 12) return null;
      var bw = 1.06 * stdev(g.resid) * Math.pow(g.resid.length, -0.2) || 0.2;
      var d = kde1d(g.resid, yGrid, bw);
      var dmax = Math.max.apply(null, d) || 1;
      return { gi: gi, dens: d.map(function (x) { return x / dmax; }),
               col: gi % 2 ? t.accent : t.muted };
    });
    var jitPts = [];
    groups.forEach(function (g, gi) {
      g.resid.forEach(function (v, i) { jitPts.push([gi + (jitter(i, gi) - 0.5) * 0.62, v]); });
    });
    var means = groups.map(function (g, gi) { return [gi, mean(g.resid)]; });

    c.setOption({
      // left: 22, see baseScatterOption's grid comment.
      grid: { left: 22, right: 18, top: 16, bottom: 10, containLabel: true },
      xAxis: { type: "value", min: -0.5, max: groups.length - 0.5,
               axisTick: { show: false }, axisLine: { show: false },
               axisLabel: { fontSize: 11, color: t.muted, lineHeight: 13,
                 customValues: groups.map(function (_, i) { return i; }),
                 formatter: function (v) { return cats[Math.round(v)] || ""; } },
               splitLine: { show: false } },
      yAxis: { type: "value", min: ymin, max: ymax,
               axisLabel: { fontSize: 11, formatter: function (v) { return v.toFixed(1); } },
               splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
      tooltip: { show: false },
      series: [
        { type: "custom", data: violins.map(function (_, i) { return i; }), silent: true, z: 1,
          renderItem: function (params, api) {
            var v = violins[params.dataIndex];
            if (!v) return null;
            var w = 0.48, pts = [];
            v.dens.forEach(function (dd, i) { pts.push(api.coord([v.gi + dd * w, yGrid[i]])); });
            for (var i = v.dens.length - 1; i >= 0; i--) pts.push(api.coord([v.gi - v.dens[i] * w, yGrid[i]]));
            return { type: "polygon", shape: { points: pts },
                     style: { fill: v.col, opacity: 0.18, stroke: v.col, lineWidth: 1.25 } };
          } },
        { type: "scatter", data: jitPts, symbolSize: 4, large: true, z: 2,
          itemStyle: { color: t.ink, opacity: 0.22 } },
        { type: "scatter", data: means, symbol: "rect", symbolSize: [38, 4], z: 4,
          itemStyle: { color: t.ink } }
      ]
    }, true);
  }

  function drawCompound(el, panel) {
    var t = F1Charts.tokens();
    var c = F1Charts.make(el);
    if (!panel || !panel.bars || !panel.bars.length) { el.parentNode.style.display = "none"; return; }
    var bars = panel.bars;
    c.setOption({
      grid: { left: 22, right: 18, top: 16, bottom: 16, containLabel: true },
      xAxis: { type: "category", data: bars.map(function (b) { return b.compound; }),
               axisLabel: { fontSize: 12 }, axisTick: { show: false } },
      yAxis: { type: "value", axisLabel: { fontSize: 11 },
               splitLine: { lineStyle: { color: t.line, opacity: 0.5 } } },
      tooltip: { trigger: "item", valueFormatter: function (v) { return v.toFixed(3) + " s"; } },
      series: [{
        type: "bar", barMaxWidth: 84, barCategoryGap: "30%",
        data: bars.map(function (b) {
          return { value: b.offset,
                   itemStyle: { color: b.low_support ? t.faint : (COMPOUND_COLS[b.compound] || t.accent),
                                borderRadius: 3, opacity: b.is_ref ? 0.35 : 1 } };
        })
      }]
    }, true);
  }

  /* ---------- boot ---------- */
  function notFound(msg) {
    document.getElementById("r-title").textContent = "Race not found";
    var lead = document.getElementById("r-params-lead");
    if (lead) lead.textContent = msg || "";
  }

  function render() {
    fillHeader();
    fillParams();
    fillInsights();
    F1Charts.onReady(function () {
      if (!RACE) return;
      drawPace();
      drawRain();
      drawWet();
      drawVariantSpread();
      drawExplainers();
    });
    drawPace();
    drawRain();
    drawWet();
    drawVariantSpread();
    drawExplainers();
  }

  document.addEventListener("DOMContentLoaded", function () {
    var rid = qparam("r");
    if (!rid) { notFound("No race specified."); return; }
    Promise.all([
      fetch(PACE_URL).then(function (r) { return r.json(); }),
      fetch(EXPLAIN_URL).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
    ]).then(function (res) {
      RACE = res[0].races.concat(res[0].other_races || []).filter(function (x) { return x.race_id === rid; })[0];
      EXPLAIN = res[1];
      if (!RACE) { notFound("No data for “" + rid + "”."); return; }
      render();
    }).catch(function (e) { console.error(e); notFound("Could not load race data."); });
  });
})();
