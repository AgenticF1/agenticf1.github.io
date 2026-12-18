"""
Build the Season pace page's data file from the curated pace pipeline output.

Reads the qualifix season tables (used-set stints at their qualifying-history age, core.used_sets), built by
session_specific_analysis/2026-12-09_qualifix/season.py (see that folder's README for the run order):
    analysis_out/season_<year>_pace_curated_track_specific-qualifix/pace_by_driver_by_race.csv
    analysis_out/season_<year>_pace_curated_track_specific-qualifix/pace_by_team_by_race.csv
    analysis_out/season_<year>_pace_curated-qualifix/coef_summary_by_race.csv
    analysis_out/season_<year>_pace_curated-qualifix/chosen_variant.csv
    analysis_out/<race_id>/variant_selection/selection.json
    analysis_out/<race_id>/variant_selection/all_variants_comparison.csv
    analysis_out/<race_id>/variant_selection/variant_metrics.csv

Writes one self-contained JSON the static page fetches:
    agentic_f1_project_page/data/season-<year>-pace.json

No fitting here — this only reshapes CSVs into the shape season-pace.js wants.
Run from the repo root:  conda run -n basic python agentic_f1_project_page/build_season_pace.py
"""

from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))  # for pace_model

from pace_model.rain_compare import phase_pace_path  # noqa: E402
from pace_model.rain_final import apply_final_pace, out_dir as rain_final_dir  # noqa: E402
from pace_model.variant_outputs import qualifix_name  # noqa: E402
from pace_model.wet import RACE_DEFAULT_WET_POLICY  # noqa: E402
from pace_model.wet_phase import GROUP_LABELS  # noqa: E402

# shown on the season page (column marker + footnote) and the race page for a race whose
# displayed fit is not the ordinary one, keyed by pace_model.wet's per-race default policy
WET_POLICY_NOTES = {
    "dry_only": "Dry laps only. The pace fit does not use laps 1 to 9, because the race started wet.",
    "rain_combined": "Wet, dry, wet race. The pace shown combines three separate fits: the wet start (laps 1 to 14), the dry stage (laps 23 to 57) and the late shower (laps 66 to 72), weighted by their share of those laps (25% / 62.5% / 12.5%), the same for every driver. The laps around each tyre change are removed. The what-if page uses the dry stage only.",
    "clean_air_subset": "Russell and Hadjar are fitted on their clean-air laps only, because both spent the race in traffic. Every other driver uses all clean laps.",
}
# short tag after the date on the season page's race list, same keys
WET_POLICY_LABELS = {"dry_only": "dry laps only", "rain_combined": "three-stage rain fit", "clean_air_subset": "clean-air fit for two drivers"}
# A race whose displayed pace is one of pace_model.unhindered's fits, published next to the 16 variants as
# pace_variants/<variant>/ (python -m pace_model.unhindered <pkl> --closeness-from retained --as-variant).
# Pace, team pace, intervals and the parameter panel come from it; selection.json and the 16-variant comparison stay.
PACE_OVERRIDES = {
    "2026-11-29_Qatar_Race": {"variant": "unhindered_retained", "laps": "unhindered_pace_closeness_retained/laps.csv"},
}

# Las Vegas: the whole field was too close for the whole-lap fit, so the pace shown is the five-part fit
# (session_specific_analysis/2026-11-22_vegas_mini_sectors: a driver's lap is the sum of five parts of the track, each fitted
# with its own dirty-air / tow effect). Replaces pace, intervals and the team rows; the parameter panel stays the whole-lap fit.
FIVE_PART_FITS = {
    "2026-11-22_United_States_Race": {
        "csv": REPO_ROOT / "session_specific_analysis" / "2026-11-22_vegas_mini_sectors" / "clean_pace_final.csv",
        "label": "track-specific fit",
        "note": ('We made a track-specific adaptation for this race. See '
                 '<a href="blog/2026-11-26-yo-yo-racing-vegas.html">Yo-yo racing in Las Vegas</a>.'),
    },
}


# Races left out of the season charts and averages (pace_model.season.DEFAULT_EXCLUDED_RACES) that still get their own
# race page. Their rows come from the race's selected variant (qualifix twin); Monaco then takes its Pattern A clean-air
# refit, as track_specific_analysis.season_with_track_specific did while Monaco was in the season table, and Las Vegas
# takes FIVE_PART_FITS above.
PAGE_ONLY_RACES = {
    "2026-06-07_Monaco_Race": {"clean_air": True, "link": "race.html?r=2026-06-07_Monaco_Race", "link_text": "Monaco race page"},
    "2026-11-22_United_States_Race": {"clean_air": False, "link": "blog/2026-11-26-yo-yo-racing-vegas.html",
                                      "link_text": "Yo-yo racing in Las Vegas"},
}
SEASON_EXCLUSION_NOTE = (
    "Monaco and Las Vegas are not in the season charts or averages. Each requires track-specific analysis. See {links}."
)


def _page_only_tables(rid: str, ao: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Driver and team rows for one PAGE_ONLY_RACES race, in the season tables' columns."""
    sel = json.loads((ao / rid / "variant_selection" / "selection.json").read_text())
    vdir = ao / rid / "pace_variants" / qualifix_name(sel["chosen_label"], QUALIFIX)
    d = pd.read_csv(vdir / "pace_by_driver.csv", dtype={"driver_number": str})
    if PAGE_ONLY_RACES[rid]["clean_air"]:
        suffix = ("_per_compound" if sel["degradation_choice"] == "per_compound" else "") + \
                 ("_linear" if sel["degradation_shape_choice"] == "linear" else "")
        ca = pd.read_csv(ao / rid / f"track_specific{QSUFFIX}" / f"trackspecific_pace_by_driver_clean_air{suffix}.csv",
                         dtype={"driver_number": str}).set_index("driver_number")
        d = d[d["driver_number"].isin(ca.index[ca["pure_pace"].notna()])].copy()   # too few clean-air laps: dropped
        for c in ("pure_pace", "ci_low", "ci_high"):
            d[c] = d["driver_number"].map(ca[c])
    d["delta_to_fastest"] = d["pure_pace"] - d["pure_pace"].min()
    grp = d.groupby("team")["pure_pace"]
    d["team_pace"] = grp.transform("mean")
    n = grp.transform("count")
    mate = (grp.transform("sum") - d["pure_pace"]) / (n - 1)
    d["delta_to_teammate"] = (d["pure_pace"] - mate).where(n > 1)
    d.insert(0, "race_id", rid)
    t = d.groupby("team").agg(team_pace=("pure_pace", "mean"), n_drivers=("driver_number", "nunique")).reset_index()
    t["delta_to_fastest"] = t["team_pace"] - t["team_pace"].min()
    t["low_support"] = t["n_drivers"] < 2
    t.insert(0, "race_id", rid)
    return d, t


def _variant_coef(vdir: Path) -> dict:
    """The parameter panel's numbers straight from one variant's tables."""
    cs = pd.read_csv(vdir / "coef_summary.csv").set_index("metric")["value"].to_dict()
    out = {k: _f(v) for k, v in cs.items() if _f(v) is not None}
    tg = vdir / "tyre_deg_by_group.csv"
    if tg.exists():
        for _, g in pd.read_csv(tg).iterrows():
            out[f"tyre_deg_slope_{g['group']}"] = _f(g["slope_at_median_age_sec_per_lap"])
    return out


def _apply_variant_override(drv: pd.DataFrame, tm: pd.DataFrame, ao: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    drv, tm = drv.copy(), tm.copy()
    for rid, o in PACE_OVERRIDES.items():
        vdir = ao / rid / "pace_variants" / qualifix_name(o["variant"], QUALIFIX)
        if not vdir.exists():
            continue
        v = pd.read_csv(vdir / "pace_by_driver.csv", dtype={"driver_number": str}).set_index("driver_number")
        vt = pd.read_csv(vdir / "pace_by_team.csv").set_index("team")
        drv = drv[~((drv["race_id"] == rid) & ~drv["driver_number"].isin(v.index))]
        tm = tm[~((tm["race_id"] == rid) & ~tm["team"].isin(vt.index))]
        m = drv["race_id"] == rid
        num = drv.loc[m, "driver_number"]
        for col in ("pure_pace", "ci_low", "ci_high", "delta_to_fastest", "delta_to_teammate", "team_pace", "compound_extrapolated"):
            if col in v.columns:
                drv.loc[m, col] = num.map(v[col])
        tmm = tm["race_id"] == rid
        for col in ("team_pace", "delta_to_fastest", "n_drivers", "low_support"):
            tm.loc[tmm, col] = tm.loc[tmm, "team"].map(vt[col])
    return drv, tm


def _apply_five_part(drv: pd.DataFrame, tm: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    drv, tm = drv.copy(), tm.copy()
    for rid, o in FIVE_PART_FITS.items():
        if not o["csv"].exists():
            continue
        f = pd.read_csv(o["csv"]).set_index("driver")
        keep = ~((drv["race_id"] == rid) & ~drv["driver_name"].isin(f.index))
        drv = drv[keep]
        m = drv["race_id"] == rid
        names = drv.loc[m, "driver_name"]
        pace = names.map(f["pace_5zone"])
        half = names.map(f["ci95_halfwidth_5zone"])
        drv.loc[m, "pure_pace"], drv.loc[m, "ci_low"], drv.loc[m, "ci_high"] = pace, pace - half, pace + half
        drv.loc[m, "delta_to_fastest"] = pace - pace.min()
        sub = drv[m]
        mate = sub.groupby("team")["pure_pace"].transform(lambda x: (x.sum() - x) / (len(x) - 1) if len(x) > 1 else np.nan)
        drv.loc[m, "delta_to_teammate"] = sub["pure_pace"] - mate
        drv.loc[m, "team_pace"] = sub.groupby("team")["pure_pace"].transform("mean")
        t = sub.groupby("team")["pure_pace"].mean()
        tmm = tm["race_id"] == rid
        tm.loc[tmm, "team_pace"] = tm.loc[tmm, "team"].map(t)
        tm.loc[tmm, "delta_to_fastest"] = tm.loc[tmm, "team_pace"] - tm.loc[tmm, "team_pace"].min()
    return drv, tm


def _override_coef(rid: str, ao: Path) -> dict:
    return _variant_coef(ao / rid / "pace_variants" / qualifix_name(PACE_OVERRIDES[rid]["variant"], QUALIFIX))


SITE = REPO_ROOT / "agentic_f1_project_page"
YEAR = 2026
# The site shows the qualifix fits: a used set's tyre age starts from its qualifying history, not from zero.
QUALIFIX = True
QSUFFIX = "-qualifix" if QUALIFIX else ""

VARIANT_AXES = [
    (f"{deg}_{traffic}_{scope}_{shape}", deg, traffic, scope, shape)
    for deg in ("shared", "per_compound")
    for traffic in ("pooled", "split")
    for scope in ("all", "top_n")
    for shape in ("quadratic", "linear")
]
# the reference point for "did the choice matter" / rank-shift sensitivity —
# the original baseline model before the degradation_shape axis or the
# per-compound-preferred rule existed.
BASELINE_LABEL = "shared_pooled_all_quadratic"


def _f(v):
    """JSON-safe float (NaN/inf -> None), rounded."""
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if not np.isfinite(v):
        return None
    return round(v, 5)


RACE_NAMES = {"2026-05-03_United_States_Race": "Miami", "2026-05-02_United_States_Sprint": "Miami", "2026-11-22_United_States_Race": "Las Vegas"}   # the Vegas race id still carries the country


def _country(race_id: str) -> str:
    if race_id in RACE_NAMES:
        return RACE_NAMES[race_id]
    return _country_from_id(race_id)


def _country_from_id(race_id: str) -> str:
    # "2026-07-19_Belgium_Race" -> "Belgium"; "United_States" -> "United States"
    mid = race_id.split("_", 1)[1].rsplit("_", 1)[0]
    return mid.replace("_", " ")


_SHORT = {
    "United States": "USA", "United Kingdom": "UK", "Netherlands": "Netherlands",
    "Saudi Arabia": "Saudi", "United Arab Emirates": "UAE", "Azerbaijan": "Baku",
}


def _short_label(race_id: str, session_type: str) -> str:
    """Compact axis label — abbreviates the long country names and marks a
    Sprint with a trailing 'S' so 19 columns fit without labels overlapping."""
    c = _country(race_id)
    c = _SHORT.get(c, c)
    return c + " S" if session_type == "Sprint" else c


def _race_pace_rows(g: pd.DataFrame) -> list[dict]:
    rows = []
    fastest = g["pure_pace"].min()
    for _, r in g.sort_values("delta_to_fastest").iterrows():
        rows.append({
            "num": str(r["driver_number"]),
            "name": r["driver_name"],
            "team": r["team"],
            "pure_pace": _f(r["pure_pace"]),
            "gap": _f(r["delta_to_fastest"]),
            "pct": _f(100.0 * r["delta_to_fastest"] / fastest),
            "ci_low": _f(r.get("ci_low")),
            "ci_high": _f(r.get("ci_high")),
            "dtt": _f(r.get("delta_to_teammate")),
            "extrap": bool(r.get("compound_extrapolated", False)),
        })
    return rows


def _team_pace_rows(g: pd.DataFrame) -> list[dict]:
    rows = []
    for _, r in g.sort_values("delta_to_fastest").iterrows():
        rows.append({
            "team": r["team"],
            "team_pace": _f(r["team_pace"]),
            "gap": _f(r["delta_to_fastest"]),
            "n_drivers": int(r["n_drivers"]),
            "low_support": bool(r["low_support"]),
        })
    return rows


# Any driver whose pace under one variant sits more than this far from their own
# median across the 8 variants is a two-stage (per_compound × top_n) breakdown —
# that driver ran a compound the front-runner subset never did, so the
# Frisch–Waugh–Lovell adjustment has nothing to work with. Drop that cell rather
# than let a 5–8 s artefact drive the sensitivity numbers.
OUTLIER_SEC = 2.0


def _variant_analysis(race_id: str, ao: Path):
    """Returns (variants_list, sensitivity). Sensitivity is recomputed here,
    outlier-robust, rather than trusting selection.json's (which is polluted by
    the per_compound × top_n breakdown described above)."""
    d = ao / race_id / "variant_selection"
    comp = pd.read_csv(d / "all_variants_comparison.csv")
    met = pd.read_csv(d / "variant_metrics.csv", index_col=0)
    labels = [v[0] for v in VARIANT_AXES]
    cols = [f"pure_pace_{lab}" for lab in labels]

    # per-driver median across variants → mask cells that are clearly broken
    med = comp[cols].median(axis=1)
    ok = comp[cols].sub(med, axis=0).abs() <= OUTLIER_SEC
    clean = comp[cols].where(ok)

    centred = clean.sub(clean.min(axis=0), axis=1)          # gap to fastest per variant
    row_spread = centred.max(axis=1) - centred.min(axis=1)
    base_rank = clean[f"pure_pace_{BASELINE_LABEL}"].rank()
    per_driver_shift = pd.concat(
        [(clean[c].rank() - base_rank).abs() for c in cols], axis=1
    ).max(axis=1)

    worst_i = row_spread.idxmax() if row_spread.notna().any() else None
    sensitivity = {
        "median_driver_delta_spread_sec": _f(row_spread.median()),
        "max_driver_delta_spread_sec": _f(row_spread.max()),
        "driver_with_max_spread": None if worst_i is None else comp.loc[worst_i, "driver_name"],
        "median_rank_shift": _f(per_driver_shift.median()),
        "max_rank_shift_any_variant": _f(per_driver_shift.max()),
    }

    out = []
    for (label, deg, traffic, scope, shape), col in zip(VARIANT_AXES, cols):
        # absolute fitted lap time per driver under this variant (outlier cells masked)
        laps = {str(n): _f(v) for n, v in zip(comp["driver_number"], clean[col]) if pd.notna(v)}
        m = met.loc[label] if label in met.index else {}
        out.append({
            "label": label, "degradation": deg, "traffic": traffic, "fit_scope": scope,
            "degradation_shape": shape,
            "n_extrap": int(m.get("n_compound_extrapolated", 0) or 0),
            "median_ci_sec": _f(m.get("median_ci_width_sec")),
            "r2": _f(m.get("r2")),
            "traffic_actual": m.get("traffic_mode_actual"),
            "laps": laps,
        })
    return out, sensitivity


def _wet_start(rid: str, ao: Path) -> dict | None:
    """Pace through a wet-start race's wet window, one tyre group at a time (never across groups),
    from pace_model.wet_phase's CSVs; None for a race that did not start wet."""
    d = ao / rid / "wet_policy"
    sp, lp = d / "wet_phase_summary.csv", d / "wet_phase_laps.csv"
    if not (sp.exists() and lp.exists()):
        return None
    s = pd.read_csv(sp, dtype={"driver_number": str})
    laps = pd.read_csv(lp, dtype={"driver_number": str})
    groups = []
    for key in ("INTERMEDIATE", "SLICK"):
        g = s[s["group"] == key].sort_values("vs_group_median")
        if g.empty:
            continue
        drivers = []
        for r in g.itertuples():
            mine = laps[laps["driver_number"] == r.driver_number].sort_values("lap")
            drivers.append({
                "name": r.driver_name, "team": r.team, "n": int(r.n_laps),
                "pace": _f(r.vs_group_median), "expected": _f(r.expected_vs_group), "beat": _f(r.beat_expected),
                "laps": {str(int(a)): _f(b) for a, b in zip(mine["lap"], mine["vs_group"])},
            })
        groups.append({"key": key, "label": GROUP_LABELS[key], "drivers": drivers})
    return {"first_lap": int(laps["lap"].min()), "last_lap": int(laps["lap"].max()), "groups": groups}


def _apply_final_pace(drv: pd.DataFrame, tm: pd.DataFrame, ao: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    """A rain-dry-rain race shows pace_model.rain_final's three-stage combined pace (the season tables already carry
    it; applying it again is a no-op)."""
    return apply_final_pace(drv, tm, qualifix=QUALIFIX)


def _rain_phases(rid: str, ao: Path, notes: dict, stage_notes: dict) -> dict | None:
    """The three-stage fit for a rain-dry-rain race (pace_model.rain_final's tables), or None."""
    d = ao / rid / "rain_phases"          # phase definitions and laps (the same with or without the qualifix)
    fd = rain_final_dir(rid, QUALIFIX)    # the combined pace
    if not (fd / "final_pace.csv").exists():
        return None
    info = json.loads((d / "phases.json").read_text())
    f = pd.read_csv(fd / "final_pace.csv", dtype={"driver_number": str}).sort_values("delta_to_fastest")
    names = [p["name"] for p in info["phases"]]
    laps = pd.read_csv(d / "phase_laps.csv", dtype={"driver_number": str})
    pkl = REPO_ROOT / "race_data" / rid[:4] / f"{rid}.pkl"
    fits = {p["name"]: pd.read_csv(phase_pace_path(pkl, p["policy"], QUALIFIX), dtype={"driver_number": str}).set_index("driver_number")
            for p in info["phases"]}

    def _stage(r, n):
        if pd.isna(r[f"delta_{n}"]):
            return None
        fit = fits[n].loc[r["driver_number"]]
        mine = laps[(laps["phase"] == n) & (laps["driver_number"] == r["driver_number"])]["lap_duration"]
        return {"gap": _f(r[f"delta_{n}"]), "lo": _f(r[f"ci_lo_{n}"]), "hi": _f(r[f"ci_hi_{n}"]),
                "pace": _f(fit["pure_pace"]), "pace_lo": _f(fit["ci_low"]), "pace_hi": _f(fit["ci_high"]),
                "laps": [round(float(v), 2) for v in mine]}
    for ph in info["phases"]:
        mine = laps[laps["phase"] == ph["name"]]
        coef = pd.read_csv(phase_pace_path(pkl, ph["policy"], QUALIFIX).parent / "coef_summary.csv").set_index("metric")["value"]
        ph["fit"] = {
            "n_drivers": int(mine["driver_number"].nunique()), "n_laps": int(len(mine)),
            "first_lap": int(mine["lap"].min()), "last_lap": int(mine["lap"].max()),
            "coef": {k: _f(v) for k, v in coef.items() if pd.notna(v)},
            "bullets": stage_notes.get(rid, {}).get(ph["name"], []),
        }
    drivers = []
    for r in f.to_dict("records"):
        drivers.append({
            "num": r["driver_number"], "name": r["driver_name"], "team": r["team"],
            "final": _f(r["delta_to_fastest"]), "final_ci": _f(r["ci_half"]),
            "phases": {n: _stage(r, n) for n in names},
        })
    return {**info, "drivers": drivers, "observations": notes.get(rid, [])}


def build(year: int = YEAR) -> dict:
    ao = REPO_ROOT / "analysis_out"
    cur = ao / f"season_{year}_pace_curated{QSUFFIX}"
    # Driver/team pace itself comes from the track-specific layer on top of
    # `cur` (currently: Monaco's Pattern A clean-air substitution; Hungary is
    # deliberately reverted back to `cur`'s own curated number — see
    # `track_specific_analysis.season_with_track_specific`'s `skip_races`).
    # Everything else this page needs (chosen_variant, coef_summary, the
    # variant_selection/ dirs) is per-race pipeline metadata that track-specific
    # substitution doesn't touch, so those still read from `cur`.
    ts = ao / f"season_{year}_pace_curated_track_specific{QSUFFIX}"

    # optional hand-curated "what stood out" bullets, keyed by race_id (see
    # todo/season_pace_race_insights_spec.md). Absent until that pass is done.
    insights_path = SITE / "data" / f"race_insights_{year}.json"
    insights = json.loads(insights_path.read_text()) if insights_path.exists() else {}

    drv = pd.read_csv(ts / "pace_by_driver_by_race.csv")
    tm = pd.read_csv(ts / "pace_by_team_by_race.csv")
    coef = pd.read_csv(cur / "coef_summary_by_race.csv").set_index("race_id")
    chosen = pd.read_csv(cur / "chosen_variant.csv").set_index("race_id")

    drv["driver_number"] = drv["driver_number"].astype(str)
    season_ids = set(chosen.index)
    page_only = [rid for rid in PAGE_ONLY_RACES if (ao / rid / "variant_selection" / "selection.json").exists()]
    for rid in page_only:
        d, t = _page_only_tables(rid, ao)
        drv, tm = pd.concat([drv, d], ignore_index=True), pd.concat([tm, t], ignore_index=True)
    drv, tm = _apply_final_pace(drv, tm, ao)
    drv, tm = _apply_variant_override(drv, tm, ao)
    drv, tm = _apply_five_part(drv, tm)
    phase_notes_path = SITE / "data" / f"rain_phase_notes_{year}.json"
    phase_notes = json.loads(phase_notes_path.read_text()) if phase_notes_path.exists() else {}
    stage_notes_path = SITE / "data" / f"rain_stage_fits_{year}.json"
    stage_notes = json.loads(stage_notes_path.read_text()) if stage_notes_path.exists() else {}
    race_ids = list(chosen.index) + page_only

    races = []
    for rnd, rid in enumerate(sorted(race_ids), start=1):
        sel = json.loads((ao / rid / "variant_selection" / "selection.json").read_text())
        _drop = {"date", "session_type", "chosen_label", "n_compound_extrapolated",
                 "median_ci_width_sec", "n_low_support_teams"}
        raw_cs = coef.loc[rid].to_dict() if rid in coef.index else {}
        cs = {k: _f(v) for k, v in raw_cs.items()
              if k not in _drop and isinstance(v, (int, float, np.floating)) and _f(v) is not None}
        override = PACE_OVERRIDES.get(rid) if (ao / rid / "pace_variants" / qualifix_name(PACE_OVERRIDES.get(rid, {}).get("variant", "-"), QUALIFIX)).exists() else None
        if override:
            cs = _override_coef(rid, ao)
        elif rid not in season_ids:
            cs = _variant_coef(ao / rid / "pace_variants" / qualifix_name(sel["chosen_label"], QUALIFIX))
        variants, sens = _variant_analysis(rid, ao)
        # authoritative "does the choice matter": we moved off the default set, or
        # the field genuinely reorders (typical driver shifts more than a place).
        rank_shift = sens.get("median_rank_shift") or 0
        spread = sens.get("median_driver_delta_spread_sec") or 0
        choice_matters = bool(
            sel["chosen_label"] != BASELINE_LABEL or rank_shift > 1 or spread >= 0.15
        )

        # drop the rationale's trailing sensitivity sentence — the page renders
        # those numbers itself, and its phrasing followed the old matters test.
        rationale = sel["rationale"]
        for cut in (" This choice is consequential:", " The 8 variants agree closely"):
            i = rationale.find(cut)
            if i != -1:
                rationale = rationale[:i].rstrip()
                break

        gd = drv[drv["race_id"] == rid]
        gt = tm[tm["race_id"] == rid]
        num_to_name = dict(zip(gd["driver_number"], gd["driver_name"]))
        races.append({
            "race_id": rid,
            "round": rnd,
            "in_season": rid in season_ids,
            "date": sel["date"],
            "country": _country(rid),
            "session_type": sel["session_type"],
            "name": _country(rid) + (" Sprint" if sel["session_type"] == "Sprint" else ""),
            "short": _short_label(rid, sel["session_type"]),
            "chosen_label": sel["chosen_label"],
            "degradation_choice": sel["degradation_choice"],
            "traffic_choice": sel["traffic_choice"],
            "fit_scope_choice": sel["fit_scope_choice"],
            "choice_matters": choice_matters,
            "reason_codes": sel["reason_codes"],
            "rationale": rationale,
            "sensitivity": sens,
            "coef": cs,
            "insights": insights.get(rid, []),
            "note": (FIVE_PART_FITS[rid]["note"] if rid in FIVE_PART_FITS
                     else WET_POLICY_NOTES.get(RACE_DEFAULT_WET_POLICY.get(rid))),
            "note_label": (FIVE_PART_FITS[rid]["label"] if rid in FIVE_PART_FITS
                           else WET_POLICY_LABELS.get(RACE_DEFAULT_WET_POLICY.get(rid))),
            "wet_start": _wet_start(rid, ao),
            "rain_phases": _rain_phases(rid, ao, phase_notes, stage_notes),
            "tyre_age_laps_remaining_corr": _f(sel.get("tyre_age_laps_remaining_corr")),
            "top_n": [num_to_name.get(str(n), str(n)) for n in (sel.get("top_n_ids") or [])],
            "pace": _race_pace_rows(gd),
            "team_pace": _team_pace_rows(gt),
            "variants": variants,
        })

    # per-driver / per-team season series: gap to fastest that race, in seconds
    # AND as a % of the fastest lap (removes the lap-length bias that makes a
    # 0.3 s gap at Spa look the same as at Monaco). The season number is the
    # mean across the races the driver/team appeared in.
    def _series(df, key, label_col, value_col):
        fastest_by_race = df.groupby("race_id")[value_col].min()
        rows = []
        for name, g in df.groupby(label_col):
            gaps = {}
            for _, r in g.iterrows():
                fastest = fastest_by_race[r["race_id"]]
                gap = r["delta_to_fastest"]
                gaps[r["race_id"]] = {"s": _f(gap), "pct": _f(100.0 * gap / fastest)}
            svals = [v["s"] for v in gaps.values() if v["s"] is not None]
            pvals = [v["pct"] for v in gaps.values() if v["pct"] is not None]
            meta = g.iloc[0]
            row = {
                key: name,
                "team": meta["team"] if key == "name" else name,
                "starts": len(gaps),
                "season_gap": _f(np.mean(svals)) if svals else None,
                "season_pct": _f(np.mean(pvals)) if pvals else None,
                "gaps": gaps,
            }
            if key == "name":
                row["num"] = str(meta["driver_number"])
            rows.append(row)
        rows.sort(key=lambda r: (r["season_pct"] is None, r["season_pct"] or 0))
        return rows

    in_season = drv["race_id"].isin(season_ids)
    drivers = _series(drv[in_season].rename(columns={"driver_name": "name"}), "name", "name", "pure_pace")
    teams = _series(tm[tm["race_id"].isin(season_ids)], "team", "team", "team_pace")
    other = [r for r in races if not r["in_season"]]
    links = " and ".join(f'<a href="{PAGE_ONLY_RACES[r["race_id"]]["link"]}">{PAGE_ONLY_RACES[r["race_id"]]["link_text"]}</a>'
                         for r in other)

    return {
        "generated": date.today().isoformat(),
        "season": year,
        "races": [r for r in races if r["in_season"]],
        "other_races": other,          # own race page only, not in the charts or season averages
        "exclusion_note": SEASON_EXCLUSION_NOTE.format(links=links) if other else None,
        "drivers": drivers,
        "teams": teams,
    }


def copy_whatif_payload() -> None:
    """The what-if explorer page (pace-whatif.js) runs the exact JS from
    pace_model/whatif_template.html, so it wants that pipeline's payload.json
    verbatim — just relocated into the site's data/ dir. Run
    `python -m pace_model.whatif_cli` to refresh the source."""
    src = REPO_ROOT / "analysis_out" / "pace_whatif" / "payload.json"
    if not src.exists():
        print(f"  (skipped what-if payload — {src.relative_to(REPO_ROOT)} not found; "
              f"run `python -m pace_model.whatif_cli`)")
        return
    dst = SITE / "data" / f"pace-whatif-{YEAR}.json"
    payload = json.loads(src.read_text())
    payload["races"] = [r for r in payload["races"] if not r["id"].endswith("_Sprint")
                        or r.get("n_laps", 0) >= 20]  # drop the thin China Sprint
    dst.write_text(json.dumps(payload, separators=(",", ":")))
    print(f"Wrote {dst.relative_to(REPO_ROOT)}  ({len(payload['races'])} races, "
          f"{dst.stat().st_size / 1024:.0f} KB)")


def main() -> None:
    data = build(YEAR)
    out = SITE / "data" / f"season-{YEAR}-pace.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, separators=(",", ":")))
    print(f"Wrote {out.relative_to(REPO_ROOT)}  "
          f"({len(data['races'])} races, {len(data['drivers'])} drivers, "
          f"{out.stat().st_size / 1024:.0f} KB)")
    copy_whatif_payload()


if __name__ == "__main__":
    main()
