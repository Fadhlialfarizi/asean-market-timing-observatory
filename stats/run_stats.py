"""End-to-end statistical engine runner: reads config/ + data/raw/ and atomically exports docs/data/.

Usage:
    python -m stats.run_stats [--root PATH] [--pipeline-run-id ID]

Guarantees:
- ZERO mock / fake data. Missing or rate-limited Trends files honestly become macro_only_sparse
  with exact gate_failed_reasons and null derived outputs.
- Zero-code extensibility: dynamically iterates over all countries in config/countries.json and all
  sectors in config/sectors.json (16 core + any #17+ added to config).
"""

from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import json
import os
import time
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np

from stats.action_windows import build_action_windows, compute_forward_seasonal_holiday_profile
from stats.cross_country import build_cross_country_analysis
from stats.decomposition import decompose_series
from stats.export_web_data import (
    MACRO_STALE_DAYS,
    TRENDS_STALE_DAYS,
    build_manifest_payload,
    build_overview_payload,
    build_trade_macro_payload,
    compute_age_days,
    export_all_web_data,
    extract_macro_latest,
    serialize_decomposition_columnar,
    utc_now_iso,
)
from stats.forecasting import run_forecast_pipeline
from stats.preprocess import canonicalize_weekly_series, impute_series_log1p
from stats.quality_gate import evaluate_quality_gate, make_unfetched_gate
from stats.regime import classify_market_regime, make_non_full_regime
from stats.retail_validation import build_retail_validation

ROOT = Path(__file__).resolve().parent.parent


def _read_json_if_exists(path: Path) -> Any | None:
    if not path.exists():
        return None
    try:
        with path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return None


def _normalize_fetch_reason(cursor_status: str | None) -> str:
    if not cursor_status:
        return "not_yet_fetched"
    s = cursor_status.lower()
    if "rate_limit" in s or "429" in s or "circuit" in s:
        return "rate_limited"
    if "empty" in s:
        return "empty_payload"
    if "fail" in s or "error" in s or "reject" in s:
        return "fetch_failed"
    return "not_yet_fetched"


def _run_forecast_worker(
    task: tuple[str, str, np.ndarray, list[date], list[date], dict[str, Any]],
) -> tuple[str, str, dict[str, Any]]:
    iso2, sec_id, raw_values, week_starts, thursdays, holidays_cfg = task
    out = run_forecast_pipeline(
        raw_values=raw_values,
        week_starts=week_starts,
        thursdays=thursdays,
        country_code=iso2,
        holidays_config=holidays_cfg,
    )
    return iso2, sec_id, out


def run_stats_pipeline(
    *,
    root: Path = ROOT,
    pipeline_run_id: str | None = None,
    now_utc: datetime | None = None,
    workers: int | None = None,
) -> dict[str, Any]:
    """Execute the full statistical engine and export all docs/data/* artifacts."""
    t0 = time.perf_counter()
    root = Path(root)
    now_dt = now_utc or datetime.now(timezone.utc)
    generated_at = now_dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    run_id = pipeline_run_id or os.environ.get("GITHUB_RUN_ID") or f"local-{now_dt.strftime('%Y%m%dT%H%M%SZ')}"

    # 1. Load canonical configs dynamically (zero-code extensibility for AC-02)
    countries_cfg = json.loads((root / "config" / "countries.json").read_text(encoding="utf-8"))["countries"]
    sectors_cfg = json.loads((root / "config" / "sectors.json").read_text(encoding="utf-8"))["sectors"]
    holidays_cfg = json.loads((root / "config" / "holidays_asean.json").read_text(encoding="utf-8"))

    # 2. Load raw Layer 2 & 3 data & cursor state (if present)
    raw_dir = root / "data" / "raw"
    state_dir = root / "data" / "state"
    cursor_state = _read_json_if_exists(state_dir / "fetch_cursor.json") or {}
    cursor_series = cursor_state.get("series", {}) if isinstance(cursor_state, dict) else {}
    last_trends_run = _read_json_if_exists(state_dir / "last_trends_run.json") or {}

    raw_wb = _read_json_if_exists(raw_dir / "worldbank" / "wdi_asean.json")
    raw_comtrade = _read_json_if_exists(raw_dir / "comtrade" / "comtrade_asean.json")

    raw_retail_by_country: dict[str, dict[str, Any]] = {}
    retail_dir = raw_dir / "retail"
    for cc, fname in (("SG", "sg_singstat.json"), ("MY", "my_opendosm.json"), ("ID", "id_bi_ipr.json")):
        payload = _read_json_if_exists(retail_dir / fname)
        if isinstance(payload, dict):
            raw_retail_by_country[cc] = payload

    # 3. Process every (country, sector) pair
    country_payloads: dict[str, dict[str, Any]] = {}
    full_analytics_profiles: dict[tuple[str, str], np.ndarray] = {}
    full_analytics_residuals: dict[tuple[str, str], tuple[list[str], np.ndarray]] = {}
    trends_weekly_by_pair: dict[tuple[str, str], tuple[list[date], np.ndarray]] = {}
    excluded_from_cross: list[dict[str, Any]] = []
    forecast_jobs: list[tuple[str, str, np.ndarray, list[date], list[date], dict[str, Any]]] = []

    wb_panel = (raw_wb or {}).get("panel", {})
    latest_data_dates: list[date] = []
    trends_fetch_times: list[str] = []

    for c_cfg in countries_cfg:
        iso2 = c_cfg["iso2"].upper()
        tier = int(c_cfg["tier"])
        sectors_out: dict[str, Any] = {}

        for s_cfg in sectors_cfg:
            sec_id = s_cfg["sector_id"]
            cat_id = int(s_cfg["trends_cat_id"])
            cursor_key = f"{iso2}:{sec_id}"
            c_meta = cursor_series.get(cursor_key, {}) if isinstance(cursor_series, dict) else {}

            trends_path = raw_dir / "trends" / iso2.lower() / f"{sec_id}.json"
            raw_trends = _read_json_if_exists(trends_path)

            if not raw_trends or not isinstance(raw_trends.get("points"), list) or len(raw_trends["points"]) == 0:
                reason = _normalize_fetch_reason(c_meta.get("fetch_status"))
                gate = make_unfetched_gate(country_tier=tier, reason=reason)
                regime = make_non_full_regime("macro_only_sparse")
                freshness = {
                    "last_fetched_at": c_meta.get("last_fetched_at"),
                    "data_through_date": c_meta.get("data_through_date"),
                    "age_days": compute_age_days(c_meta.get("last_fetched_at"), now_dt),
                    "stale_flag": True,
                    "fetch_status": str(c_meta.get("fetch_status") or "not_yet_fetched"),
                    "consecutive_failures": int(c_meta.get("consecutive_failures") or 0),
                }
                sectors_out[sec_id] = {
                    "sector_id": sec_id,
                    "trends_cat_id": cat_id,
                    "freshness": freshness,
                    "quality_gate": gate.to_dict(),
                    "decomposition": None,
                    "pattern_classification": regime.to_dict(),
                    "action_windows": None,
                    "forecast": None,
                }
                excluded_from_cross.append(
                    {"country_code": iso2, "sector_id": sec_id, "reason": reason}
                )
                continue

            # Canonicalize real raw points onto monotonic 7-day ISO grid (preserving W53)
            canon = canonicalize_weekly_series(raw_trends["points"])
            fetched_at = raw_trends.get("fetched_at_utc") or c_meta.get("last_fetched_at")
            if fetched_at:
                trends_fetch_times.append(str(fetched_at))
            age_days = compute_age_days(fetched_at, now_dt)
            stale_flag = bool(age_days is None or age_days > TRENDS_STALE_DAYS)

            data_through = canon.data_through_date or raw_trends.get("data_through_date")
            if canon.week_start_dates:
                latest_data_dates.append(canon.week_start_dates[-1])

            freshness = {
                "last_fetched_at": fetched_at,
                "data_through_date": data_through,
                "age_days": age_days,
                "stale_flag": stale_flag,
                "fetch_status": str(c_meta.get("fetch_status") or "ok"),
                "consecutive_failures": int(c_meta.get("consecutive_failures") or 0),
            }

            # Store weekly series for Layer 1 vs Layer 2 retail validation
            if canon.n_total > 0:
                trends_weekly_by_pair[(iso2, sec_id)] = (canon.week_start_dates, canon.raw_values)

            # Evaluate uniform Tier 1 / Tier 2 quantitative quality gate
            gate = evaluate_quality_gate(canon.raw_values, country_tier=tier)
            elig = gate.series_eligibility_status

            if elig == "macro_only_sparse":
                regime = make_non_full_regime("macro_only_sparse")
                sectors_out[sec_id] = {
                    "sector_id": sec_id,
                    "trends_cat_id": cat_id,
                    "freshness": freshness,
                    "quality_gate": gate.to_dict(),
                    "decomposition": None,
                    "pattern_classification": regime.to_dict(),
                    "action_windows": None,
                    "forecast": None,
                }
                excluded_from_cross.append(
                    {
                        "country_code": iso2,
                        "sector_id": sec_id,
                        "reason": gate.gate_failed_reasons[0] if gate.gate_failed_reasons else "macro_only_sparse",
                    }
                )
                continue

            # Impute on log1p scale strictly within observed series (max_gap=4 full, 6 seasonal_only)
            max_gap = 4 if elig == "full_analytics" else 6
            y_log, _, imp_count = impute_series_log1p(
                canon.raw_values, week_start_dates=canon.week_start_dates, max_gap=max_gap
            )
            gate.imputed_weeks_count = imp_count

            # Decompose: Iterative Robust Backfitting (STL + HuberRegressor on Fourier K=4 + moving holidays)
            decomp = decompose_series(
                y_log=y_log,
                thursday_dates=canon.thursday_dates,
                country_code=iso2,
                holidays_config=holidays_cfg,
            )
            decomp_json = serialize_decomposition_columnar(
                iso_weeks=canon.iso_weeks,
                week_start_dates=canon.week_start_dates,
                raw_values=canon.raw_values,
                observed=decomp.observed,
                trend=decomp.trend,
                seasonal=decomp.seasonal,
                holiday=decomp.holiday,
                holiday_coefficients=decomp.holiday_coefficients,
            )

            if elig == "seasonal_only":
                var_r = float(np.var(decomp.residual, ddof=1)) if len(decomp.residual) > 1 else 0.0
                var_shr = float(np.var(decomp.seasonal + decomp.holiday + decomp.residual, ddof=1))
                var_sr = float(np.var(decomp.seasonal + decomp.residual, ddof=1))
                var_hr = float(np.var(decomp.holiday + decomp.residual, ddof=1))
                f_sh = max(0.0, 1.0 - var_r / var_shr) if var_shr > 1e-12 else 0.0
                f_s = max(0.0, 1.0 - var_r / var_sr) if var_sr > 1e-12 else 0.0
                f_h = max(0.0, 1.0 - var_r / var_hr) if var_hr > 1e-12 else 0.0
                sh_sum = decomp.seasonal + decomp.holiday
                pt_ratio = float(np.exp(np.clip(float(np.max(sh_sum) - np.min(sh_sum)), 0.0, 20.0)))

                regime = make_non_full_regime(
                    "seasonal_only", f_sh=f_sh, f_s=f_s, f_h=f_h, pt_ratio=pt_ratio
                )
                aw = build_action_windows(
                    decomp=decomp,
                    last_week_start=canon.week_start_dates[-1],
                    country_code=iso2,
                    holidays_config=holidays_cfg,
                    f_seasonal_holiday=f_sh,
                    eligibility_status="seasonal_only",
                )
                sectors_out[sec_id] = {
                    "sector_id": sec_id,
                    "trends_cat_id": cat_id,
                    "freshness": freshness,
                    "quality_gate": gate.to_dict(),
                    "decomposition": decomp_json,
                    "pattern_classification": regime.to_dict(),
                    "action_windows": aw,
                    "forecast": None,
                }
                excluded_from_cross.append(
                    {"country_code": iso2, "sector_id": sec_id, "reason": "seasonal_only"}
                )
                continue

            # full_analytics: full regime, dynamic action windows, cross-country inputs, and 26w forecast
            regime = classify_market_regime(
                y_log=decomp.observed,
                trend=decomp.trend,
                seasonal=decomp.seasonal,
                holiday=decomp.holiday,
                residual=decomp.residual,
            )
            f_sh = float(regime.metrics["f_seasonal_holiday"])

            aw = build_action_windows(
                decomp=decomp,
                last_week_start=canon.week_start_dates[-1],
                country_code=iso2,
                holidays_config=holidays_cfg,
                f_seasonal_holiday=f_sh,
                eligibility_status="full_analytics",
            )

            # Forward 52w S+H profile & residuals for cross-country clustering / lead-lag
            _, _, _, _, _, I_fwd, _ = compute_forward_seasonal_holiday_profile(
                decomp=decomp,
                last_week_start=canon.week_start_dates[-1],
                country_code=iso2,
                holidays_config=holidays_cfg,
                n_weeks=52,
            )
            full_analytics_profiles[(iso2, sec_id)] = I_fwd
            full_analytics_residuals[(iso2, sec_id)] = (canon.iso_weeks, decomp.residual)

            # Queue 26-week rolling-origin CV + honesty gate + Conformal intervals
            forecast_jobs.append(
                (iso2, sec_id, canon.raw_values, canon.week_start_dates, canon.thursday_dates, holidays_cfg)
            )

            sectors_out[sec_id] = {
                "sector_id": sec_id,
                "trends_cat_id": cat_id,
                "freshness": freshness,
                "quality_gate": gate.to_dict(),
                "decomposition": decomp_json,
                "pattern_classification": regime.to_dict(),
                "action_windows": aw,
                "forecast": None,
            }

        country_payloads[iso2] = {
            "iso2": iso2,
            "iso3": c_cfg["iso3"],
            "tier": tier,
            "un_m49": c_cfg["un_m49"],
            "macro_latest": extract_macro_latest(wb_panel, iso2),
            "sectors": sectors_out,
        }

    # 3b. Run queued forecast jobs (deterministic multi-core when beneficial)
    if forecast_jobs:
        eff_workers = workers if workers is not None else max(1, min(os.cpu_count() or 1, 8))
        total_jobs = len(forecast_jobs)
        if eff_workers <= 1 or total_jobs <= 2:
            for idx, job in enumerate(forecast_jobs, start=1):
                iso2_j, sec_j, fc_out = _run_forecast_worker(job)
                country_payloads[iso2_j]["sectors"][sec_j]["forecast"] = fc_out
                if idx % 10 == 0 or idx == total_jobs:
                    print(f"[stats] forecasts {idx}/{total_jobs} done")
        else:
            print(f"[stats] running {total_jobs} forecasts with {eff_workers} workers...")
            completed = 0
            with ProcessPoolExecutor(max_workers=eff_workers) as executor:
                futures = [executor.submit(_run_forecast_worker, job) for job in forecast_jobs]
                for fut in as_completed(futures):
                    iso2_j, sec_j, fc_out = fut.result()
                    country_payloads[iso2_j]["sectors"][sec_j]["forecast"] = fc_out
                    completed += 1
                    if completed % 10 == 0 or completed == total_jobs:
                        print(f"[stats] forecasts {completed}/{total_jobs} done")

    # 4. Cross-country clustering & pre-whitened BH-FDR lead-lag
    sector_ids = [s["sector_id"] for s in sectors_cfg]
    cross_country = build_cross_country_analysis(
        full_analytics_profiles=full_analytics_profiles,
        full_analytics_residuals=full_analytics_residuals,
        sector_ids=sector_ids,
        excluded_series=excluded_from_cross,
    )
    cross_country["generated_at_utc"] = generated_at

    # 5. Layer 1 vs Layer 2 official monthly retail validation
    validation_retail = build_retail_validation(
        countries_config=countries_cfg,
        trends_weekly_by_pair=trends_weekly_by_pair,
        raw_retail_by_country=raw_retail_by_country,
        generated_at_utc=generated_at,
    )

    # 6. Macro & Trade payload
    trade_macro = build_trade_macro_payload(
        countries_cfg=countries_cfg,
        sectors_cfg=sectors_cfg,
        raw_worldbank=raw_wb,
        raw_comtrade=raw_comtrade,
        generated_at_utc=generated_at,
    )

    # 7. Overview & Manifest
    ref_date = max(latest_data_dates) if latest_data_dates else now_dt.date()
    target_action_year = ref_date.year if ref_date.month <= 9 else ref_date.year + 1

    overview = build_overview_payload(
        country_payloads=country_payloads,
        generated_at_utc=generated_at,
        today_date=now_dt.date(),
    )

    # Build per-source freshness metadata
    trends_last = max(trends_fetch_times) if trends_fetch_times else last_trends_run.get("finished_at_utc")
    trends_age = compute_age_days(trends_last, now_dt)
    total_expected = len(countries_cfg) * len(sectors_cfg)
    fetched_files_n = len(trends_weekly_by_pair)
    partial_refresh = bool(
        last_trends_run.get("circuit_opened", False)
        or fetched_files_n < total_expected
    )
    trends_status = (
        "ok"
        if fetched_files_n == total_expected
        else ("partial" if fetched_files_n > 0 else "rate_limited" if last_trends_run.get("rate_limited", 0) > 0 else "pending")
    )

    wb_last = (raw_wb or {}).get("fetched_at_utc")
    wb_age = compute_age_days(wb_last, now_dt)
    com_last = (raw_comtrade or {}).get("fetched_at_utc")
    com_status_raw = str((raw_comtrade or {}).get("status") or "")
    com_ok_sectors = int((raw_comtrade or {}).get("ok_export_sectors") or 0)
    com_age = compute_age_days(com_last, now_dt) if com_ok_sectors > 0 else None
    if com_ok_sectors > 0:
        com_status = "ok"
    elif "rate_limit" in com_status_raw.lower():
        com_status = "rate_limited"
    elif com_status_raw:
        com_status = com_status_raw
    else:
        com_status = "pending"

    retail_times = [
        str(p["fetched_at_utc"])
        for p in raw_retail_by_country.values()
        if p.get("fetched_at_utc")
    ]
    retail_last = max(retail_times) if retail_times else None
    retail_age = compute_age_days(retail_last, now_dt)

    sources_meta = {
        "trends": {
            "last_success_utc": trends_last,
            "stale_flag": bool(trends_age is None or trends_age > TRENDS_STALE_DAYS),
            "status": trends_status,
            "fetched_series_count": fetched_files_n,
        },
        "world_bank": {
            "last_success_utc": wb_last,
            "stale_flag": bool(wb_age is None or wb_age > MACRO_STALE_DAYS),
            "status": "ok" if wb_last else "pending",
        },
        "retail": {
            "last_success_utc": retail_last,
            "stale_flag": bool(retail_age is None or retail_age > MACRO_STALE_DAYS),
            "status": "ok" if retail_last else "pending",
        },
        "comtrade": {
            "last_success_utc": com_last if com_ok_sectors > 0 else None,
            "stale_flag": bool(com_age is None or com_age > MACRO_STALE_DAYS),
            "status": com_status,
        },
        "holidays": {
            "last_success_utc": generated_at,
            "stale_flag": False,
            "status": "ok",
        },
    }

    manifest = build_manifest_payload(
        countries_cfg=countries_cfg,
        sectors_cfg=sectors_cfg,
        country_payloads=country_payloads,
        sources_meta=sources_meta,
        generated_at_utc=generated_at,
        pipeline_run_id=run_id,
        target_action_year=target_action_year,
        partial_refresh=partial_refresh,
    )

    # 8. Atomic write of all docs/data/* artifacts
    export_all_web_data(
        out_dir=root / "docs" / "data",
        manifest=manifest,
        overview=overview,
        country_payloads=country_payloads,
        trade_macro=trade_macro,
        cross_country=cross_country,
        validation_retail=validation_retail,
    )

    elapsed = round(time.perf_counter() - t0, 2)
    summary = {
        "elapsed_seconds": elapsed,
        "fetched_trends_series": fetched_files_n,
        "stats_summary": manifest["stats_summary"],
        "partial_refresh": partial_refresh,
        "retail_statuses": {
            cc: v["validation_status"] for cc, v in validation_retail["countries"].items()
        },
        "lead_lag_pairs": len(cross_country["lead_lag_vs_id"]["pairs"]),
        "cluster_status_aggregate": cross_country["clustering"]["country_aggregate"]["cluster_status"],
    }
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Run ASEAN Market Timing Observatory statistical engine.")
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository root directory.")
    parser.add_argument("--pipeline-run-id", type=str, default=None, help="Optional pipeline run ID.")
    parser.add_argument("--workers", type=int, default=None, help="Parallel worker count for forecasts (default: auto up to 8).")
    args = parser.parse_args()

    summary = run_stats_pipeline(root=args.root, pipeline_run_id=args.pipeline_run_id, workers=args.workers)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
