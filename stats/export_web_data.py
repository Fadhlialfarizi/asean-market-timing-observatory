"""Atomic web-data exporter producing all partitioned docs/data/*.json artifacts.

Strictly conforms to schemas/*.schema.json and PRD Section 4.4:
- ZERO mock / fake data. Any missing or failed Trends series is emitted honestly as
  macro_only_sparse with exact gate_failed_reasons and null derived outputs.
- Exact additive decomposition identity < 1e-10 after serialization rounding.
- Atomic writes via temp file -> fsync -> JSON parse/finite validation -> os.replace().
- Compact JSON formatting on country files so every countries/<cc>.json stays well < 250 KB gzipped.
"""

from __future__ import annotations

import json
import math
import os
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Sequence

import numpy as np

from stats import STATS_ENGINE_VERSION

SCHEMA_VERSION = "1.0.0"
DISCLAIMER_VERSION = "1.0.0"
TRENDS_STALE_DAYS = 21.0
MACRO_STALE_DAYS = 60.0


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _assert_finite(obj: Any, where: str = "$") -> None:
    if isinstance(obj, float):
        if math.isnan(obj) or math.isinf(obj):
            raise ValueError(f"Non-finite float ({obj}) at {where}")
    elif isinstance(obj, dict):
        for k, v in obj.items():
            _assert_finite(v, f"{where}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            _assert_finite(v, f"{where}[{i}]")


def atomic_write_json(path: Path, payload: Any, *, compact: bool = False) -> None:
    """Write JSON atomically (temp -> flush -> fsync -> parse validate -> os.replace)."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    _assert_finite(payload)
    if compact:
        serialized = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    else:
        serialized = json.dumps(payload, ensure_ascii=False, allow_nan=False, indent=2)
    json.loads(serialized)

    tmp_path = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    try:
        with tmp_path.open("w", encoding="utf-8") as fh:
            fh.write(serialized)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, target)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def compute_age_days(ts_iso: str | None, now_utc: datetime) -> float | None:
    if not ts_iso:
        return None
    try:
        s = ts_iso.replace("Z", "+00:00")
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = (now_utc - dt).total_seconds() / 86400.0
        return round(max(0.0, delta), 2)
    except ValueError:
        return None


def serialize_decomposition_columnar(
    iso_weeks: Sequence[str],
    week_start_dates: Sequence[date],
    raw_values: np.ndarray,
    observed: np.ndarray,
    trend: np.ndarray,
    seasonal: np.ndarray,
    holiday: np.ndarray,
    holiday_coefficients: Mapping[str, float],
) -> dict[str, Any]:
    """Serialize decomposition in compact columnar form preserving exact additive identity (< 1e-10).

    Rounds observed, trend, seasonal, holiday to 6 decimals and derives residual directly from the
    rounded components (rounded to 10 decimals) so |obs - (tr + se + ho + re)| < 1e-10 guaranteed.
    """
    obs_list = [round(float(x), 6) for x in observed]
    tr_list = [round(float(x), 6) for x in trend]
    se_list = [round(float(x), 6) for x in seasonal]
    ho_list = [round(float(x), 6) for x in holiday]
    re_list = [
        round(o - (t + s + h), 10)
        for o, t, s, h in zip(obs_list, tr_list, se_list, ho_list)
    ]
    raw_list: list[float | None] = [
        round(float(v), 3) if np.isfinite(v) else None for v in raw_values
    ]
    return {
        "scale": "log1p",
        "iso_weeks": list(iso_weeks),
        "week_start_dates": [d.isoformat() for d in week_start_dates],
        "observed_index_0_100": raw_list,
        "observed": obs_list,
        "trend": tr_list,
        "seasonal": se_list,
        "holiday": ho_list,
        "residual": re_list,
        "holiday_coefficients": {str(k): round(float(v), 6) for k, v in holiday_coefficients.items()},
    }


def extract_macro_latest(
    wb_panel: Mapping[str, Any],
    iso2: str,
) -> dict[str, dict[str, Any]]:
    """Extract latest non-null value & year for each of the 4 World Bank indicators."""
    indicators = ("population", "gdp_per_capita_usd", "household_consumption_usd", "internet_users_pct")
    c_panel = wb_panel.get(iso2, {}) if isinstance(wb_panel, Mapping) else {}
    out: dict[str, dict[str, Any]] = {}
    for ind in indicators:
        rows = c_panel.get(ind, [])
        latest_val = None
        latest_yr = None
        for row in sorted(rows, key=lambda r: int(r.get("year", 0)), reverse=True):
            if row.get("value") is not None:
                latest_val = round(float(row["value"]), 4)
                latest_yr = int(row["year"])
                break
        out[ind] = {"value": latest_val, "year": latest_yr}
    return out


def build_trade_macro_payload(
    countries_cfg: Sequence[dict[str, Any]],
    sectors_cfg: Sequence[dict[str, Any]],
    raw_worldbank: dict[str, Any] | None,
    raw_comtrade: dict[str, Any] | None,
    generated_at_utc: str,
) -> dict[str, Any]:
    """Assemble docs/data/trade_macro.json strictly from real fetched World Bank & Comtrade raw data."""
    indicators = ("population", "gdp_per_capita_usd", "household_consumption_usd", "internet_users_pct")
    raw_panel = (raw_worldbank or {}).get("panel", {})
    wb_panel_out: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for c in countries_cfg:
        iso2 = c["iso2"]
        c_src = raw_panel.get(iso2, {})
        wb_panel_out[iso2] = {}
        for ind in indicators:
            rows = c_src.get(ind, [])
            wb_panel_out[iso2][ind] = [
                {
                    "year": int(r["year"]),
                    "value": round(float(r["value"]), 4) if r.get("value") is not None else None,
                }
                for r in sorted(rows, key=lambda x: int(x.get("year", 0)))
            ]

    raw_com_sectors = (raw_comtrade or {}).get("sectors", {})
    comtrade_out: dict[str, Any] = {}
    for sec in sectors_cfg:
        sec_id = sec["sector_id"]
        if sec_id in raw_com_sectors:
            src = raw_com_sectors[sec_id]
            comtrade_out[sec_id] = {
                "trade_mode": src.get("trade_mode", sec["trade_mode"]),
                "hs_codes": list(src.get("hs_codes", sec.get("hs_codes", []))),
                "trade_scope_note": src.get("trade_scope_note", sec.get("trade_scope_note", "")),
                "reason": src.get("reason"),
                "id_exports_to_asean": list(src.get("id_exports_to_asean", [])),
                "partner_world_imports": list(src.get("partner_world_imports", [])),
            }
        else:
            # Extensible fallback for newly added config sectors (e.g. sector #17) or not yet fetched
            t_mode = sec["trade_mode"]
            comtrade_out[sec_id] = {
                "trade_mode": t_mode,
                "hs_codes": list(sec.get("hs_codes", [])),
                "trade_scope_note": sec.get("trade_scope_note", ""),
                "reason": "pure_service_sector_no_merchandise_hs" if t_mode == "not_applicable" else "not_yet_fetched",
                "id_exports_to_asean": [],
                "partner_world_imports": [],
            }

    return {
        "generated_at_utc": generated_at_utc,
        "world_bank_panel": wb_panel_out,
        "comtrade_sectors": comtrade_out,
    }


def build_overview_payload(
    country_payloads: Mapping[str, dict[str, Any]],
    generated_at_utc: str,
    today_date: date,
) -> dict[str, Any]:
    """Assemble docs/data/overview.json from computed country payloads."""
    active_surges = 0
    upcoming_preps = 0
    tier1_total = 0
    tier1_full = 0
    tier2_unlocked = 0

    regime_dist: dict[str, dict[str, int]] = {"tier1": {}, "tier2": {}}
    upcoming_windows: list[dict[str, Any]] = []

    today_iso = today_date.isoformat()
    # Look ahead 90 days for upcoming prep windows & active surges
    horizon_90_iso = date.fromordinal(today_date.toordinal() + 90).isoformat()

    for iso2, cdata in country_payloads.items():
        tier = int(cdata["tier"])
        tier_key = f"tier{tier}"
        for sec_id, sdata in cdata["sectors"].items():
            status = sdata["quality_gate"]["series_eligibility_status"]
            regime = sdata["pattern_classification"]["market_regime"]
            regime_dist[tier_key][regime] = regime_dist[tier_key].get(regime, 0) + 1

            if tier == 1:
                tier1_total += 1
                if status == "full_analytics":
                    tier1_full += 1
            elif tier == 2 and status in ("full_analytics", "seasonal_only"):
                tier2_unlocked += 1

            aw = sdata.get("action_windows")
            if not aw:
                continue
            for w in aw.get("windows", []):
                w_type = w["window_type"]
                d_start = w["date_start"]
                d_end = w["date_end"]
                if w_type == "peak_surge" and d_start <= today_iso <= d_end:
                    active_surges += 1
                if w_type == "launch_prep" and today_iso <= d_start <= horizon_90_iso:
                    upcoming_preps += 1
                if w_type in ("launch_prep", "peak_surge") and d_end >= today_iso:
                    upcoming_windows.append(
                        {
                            "iso2": iso2,
                            "sector_id": sec_id,
                            "window_type": w_type,
                            "date_start": d_start,
                            "date_end": d_end,
                            "iso_week_start": w["iso_week_start"],
                            "iso_week_end": w["iso_week_end"],
                            "window_confidence_score": float(w["window_confidence_score"]),
                            "market_regime": regime,
                        }
                    )

    # Sort upcoming windows: earliest start date first, then highest confidence
    upcoming_windows.sort(key=lambda w: (w["date_start"], -w["window_confidence_score"]))
    tier1_cov_pct = round((100.0 * tier1_full / tier1_total), 2) if tier1_total > 0 else 0.0

    return {
        "generated_at_utc": generated_at_utc,
        "disclaimer_version": DISCLAIMER_VERSION,
        "headline_kpis": {
            "active_surges_count": int(active_surges),
            "upcoming_prep_windows_count": int(upcoming_preps),
            "tier1_coverage_pct": tier1_cov_pct,
            "tier2_unlocked_series": int(tier2_unlocked),
        },
        "regime_distribution": regime_dist,
        "top_upcoming_windows": upcoming_windows[:24],
    }


def build_manifest_payload(
    countries_cfg: Sequence[dict[str, Any]],
    sectors_cfg: Sequence[dict[str, Any]],
    country_payloads: Mapping[str, dict[str, Any]],
    sources_meta: Mapping[str, dict[str, Any]],
    generated_at_utc: str,
    pipeline_run_id: str,
    target_action_year: int,
    partial_refresh: bool,
) -> dict[str, Any]:
    """Assemble docs/data/manifest.json with exact coverage & calibration summary."""
    full_count = 0
    seasonal_count = 0
    sparse_count = 0
    beat_flags: list[bool] = []
    cov80_vals: list[float] = []
    cov95_vals: list[float] = []

    countries_manifest: dict[str, Any] = {}
    for c in countries_cfg:
        iso2 = c["iso2"]
        cdata = country_payloads[iso2]
        fresh_n = 0
        stale_n = 0
        fetch_times: list[str] = []

        for sdata in cdata["sectors"].values():
            st = sdata["quality_gate"]["series_eligibility_status"]
            if st == "full_analytics":
                full_count += 1
            elif st == "seasonal_only":
                seasonal_count += 1
            else:
                sparse_count += 1

            fr = sdata["freshness"]
            if fr.get("last_fetched_at"):
                fetch_times.append(str(fr["last_fetched_at"]))
                if fr.get("stale_flag"):
                    stale_n += 1
                else:
                    fresh_n += 1
            else:
                stale_n += 1

            fc = sdata.get("forecast")
            if fc is not None:
                beat_flags.append(bool(fc.get("beat_baseline", False)))
                ccal = fc.get("conformal_calibration", {})
                c80 = ccal.get("empirical_coverage_80_by_bucket", {})
                c95 = ccal.get("empirical_coverage_95_by_bucket", {})
                cov80_vals.extend(float(v) for v in c80.values() if v is not None)
                cov95_vals.extend(float(v) for v in c95.values() if v is not None)

        countries_manifest[iso2] = {
            "tier": int(c["tier"]),
            "file": f"data/countries/{iso2.lower()}.json",
            "fresh_series_count": int(fresh_n),
            "stale_series_count": int(stale_n),
            "oldest_fetch_utc": min(fetch_times) if fetch_times else None,
        }

    t1 = sum(1 for c in countries_cfg if int(c["tier"]) == 1)
    t2 = sum(1 for c in countries_cfg if int(c["tier"]) == 2)

    beat_rate = round(float(np.mean(beat_flags)), 4) if beat_flags else None
    g_cov80 = round(float(np.mean(cov80_vals)), 4) if cov80_vals else None
    g_cov95 = round(float(np.mean(cov95_vals)), 4) if cov95_vals else None

    return {
        "schema_version": SCHEMA_VERSION,
        "generated_at_utc": generated_at_utc,
        "pipeline_run_id": pipeline_run_id,
        "target_action_year": int(target_action_year),
        "partial_refresh": bool(partial_refresh),
        "counts": {
            "countries": len(countries_cfg),
            "tier1": int(t1),
            "tier2": int(t2),
            "sectors": len(sectors_cfg),
            "total_series": len(countries_cfg) * len(sectors_cfg),
        },
        "stats_summary": {
            "full_analytics_count": int(full_count),
            "seasonal_only_count": int(seasonal_count),
            "macro_only_sparse_count": int(sparse_count),
            "forecast_beat_baseline_rate": beat_rate,
            "global_conformal_coverage_80": g_cov80,
            "global_conformal_coverage_95": g_cov95,
            "stats_engine_version": STATS_ENGINE_VERSION,
        },
        "sources": dict(sources_meta),
        "countries": countries_manifest,
    }


def export_all_web_data(
    out_dir: Path,
    manifest: dict[str, Any],
    overview: dict[str, Any],
    country_payloads: Mapping[str, dict[str, Any]],
    trade_macro: dict[str, Any],
    cross_country: dict[str, Any],
    validation_retail: dict[str, Any],
) -> None:
    """Atomically write all docs/data/* artifacts."""
    out_dir = Path(out_dir)
    countries_dir = out_dir / "countries"
    countries_dir.mkdir(parents=True, exist_ok=True)

    # Write country-partitioned files first (compact JSON for <250 KB gzip budget)
    for iso2, payload in country_payloads.items():
        atomic_write_json(countries_dir / f"{iso2.lower()}.json", payload, compact=True)

    # Write aggregate & analytical files
    atomic_write_json(out_dir / "trade_macro.json", trade_macro, compact=False)
    atomic_write_json(out_dir / "cross_country.json", cross_country, compact=False)
    atomic_write_json(out_dir / "validation_retail.json", validation_retail, compact=False)
    atomic_write_json(out_dir / "overview.json", overview, compact=False)
    # Write manifest last as atomic publication pointer
    atomic_write_json(out_dir / "manifest.json", manifest, compact=False)
