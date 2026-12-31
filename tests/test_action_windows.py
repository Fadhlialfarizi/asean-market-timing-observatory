"""AC-07 & PRD §5.4: Dynamic shifted-holiday Action Windows, multi-peak, and evergreen mode."""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from stats.action_windows import build_action_windows
from stats.decomposition import DecompositionResult

ROOT = Path(__file__).resolve().parent.parent


def _load_holidays() -> dict:
    return json.loads((ROOT / "config" / "holidays_asean.json").read_text(encoding="utf-8"))


def _make_eid_decomp(beta_ramadan_late: float = 0.55, beta_dd_1111: float = 0.0) -> DecompositionResult:
    n = 208
    active = ["ramadan_late_peak", "eid_week"]
    betas = [beta_ramadan_late, beta_ramadan_late * 0.7]
    if beta_dd_1111 > 0:
        active.append("dd_1111")
        betas.append(beta_dd_1111)
    obs = 3.5 + 0.05 * np.sin(2 * np.pi * np.arange(n) / 52.0)
    return DecompositionResult(
        observed=obs,
        trend=np.full(n, 3.5),
        seasonal=0.05 * np.sin(2 * np.pi * np.arange(n) / 52.0),
        holiday=np.zeros(n),
        residual=np.zeros(n),
        beta_s=np.zeros(8, dtype=np.float64),
        beta_h=np.asarray(betas, dtype=np.float64),
        active_holiday_cols=active,
        holiday_coefficients=dict(zip(active, betas)),
        alpha_ridge=1.0,
        n_iterations=1,
        converged=True,
    )


def _iso_week_num(iso_week_str: str) -> int:
    return int(iso_week_str.split("-W")[1])


def test_ac07_eid_calendar_shift_2025_vs_2028() -> None:
    """AC-07: Eid shift from 2025-03-30 (2025-W13) to 2028-02-26 (2028-W08) shifts
    launch_prep and peak_surge ~5 weeks earlier rather than remaining fixed on Gregorian weeks."""
    holidays = _load_holidays()
    # Confirm holiday calendar config has exact Umm al-Qura anchor dates
    ram_ev = next(e for e in holidays["events"] if e["event_id"] == "ramadan_eid")
    occ_by_yr = {o["year"]: o for o in ram_ev["occurrences"]}
    assert occ_by_yr[2025]["eid_date"] == "2025-03-30"
    assert occ_by_yr[2025]["anchor_iso_week"] == "2025-W13"
    assert occ_by_yr[2028]["eid_date"] == "2028-02-26"
    assert occ_by_yr[2028]["anchor_iso_week"] == "2028-W08"

    decomp = _make_eid_decomp(beta_ramadan_late=0.60)

    # Project 52 weeks across 2025 (starting 2024-12-30 -> W01 of 2025)
    aw_2025 = build_action_windows(
        decomp=decomp,
        last_week_start=date(2024, 12, 23),
        country_code="ID",
        holidays_config=holidays,
        f_seasonal_holiday=0.65,
        eligibility_status="full_analytics",
    )
    # Project 52 weeks across 2028 (starting 2027-12-27 -> W52 of 2027 / W01 of 2028)
    aw_2028 = build_action_windows(
        decomp=decomp,
        last_week_start=date(2027, 12, 27),
        country_code="ID",
        holidays_config=holidays,
        f_seasonal_holiday=0.65,
        eligibility_status="full_analytics",
    )
    assert aw_2025 is not None and aw_2028 is not None
    assert aw_2025["action_windows_mode"] == "single_peak"
    assert aw_2028["action_windows_mode"] == "single_peak"

    surge_2025 = next(w for w in aw_2025["windows"] if w["window_type"] == "peak_surge")
    surge_2028 = next(w for w in aw_2028["windows"] if w["window_type"] == "peak_surge")
    prep_2025 = next(w for w in aw_2025["windows"] if w["window_type"] == "launch_prep")
    prep_2028 = next(w for w in aw_2028["windows"] if w["window_type"] == "launch_prep")

    # Compare day-of-year shift between 2025 and 2028 (must shift earlier by ~30-42 days, i.e., ~4-6 weeks)
    d_surge_2025 = date.fromisoformat(surge_2025["date_start"]).timetuple().tm_yday
    d_surge_2028 = date.fromisoformat(surge_2028["date_start"]).timetuple().tm_yday
    shift_days_surge = d_surge_2025 - d_surge_2028
    assert 28 <= shift_days_surge <= 42, f"Expected ~5w earlier surge shift, got {shift_days_surge} days"

    # Also check prep window shifted ~5 weeks earlier
    d_prep_2025 = date.fromisoformat(prep_2025["date_start"])
    d_prep_2028 = date.fromisoformat(prep_2028["date_start"])
    # Compare relative to Jan 1 of target year (handles Dec rollover cleanly!)
    rel_prep_2025 = (d_prep_2025 - date(2025, 1, 1)).days
    rel_prep_2028 = (d_prep_2028 - date(2028, 1, 1)).days
    shift_days_prep = rel_prep_2025 - rel_prep_2028
    assert 28 <= shift_days_prep <= 42, f"Expected ~5w earlier prep shift, got {shift_days_prep} days"


def test_dual_peak_and_evergreen_modes() -> None:
    holidays = _load_holidays()

    # Dual peak: Eid + 11.11
    decomp_dual = _make_eid_decomp(beta_ramadan_late=0.55, beta_dd_1111=0.50)
    aw_dual = build_action_windows(
        decomp=decomp_dual,
        last_week_start=date(2025, 12, 22),
        country_code="ID",
        holidays_config=holidays,
        f_seasonal_holiday=0.70,
        eligibility_status="full_analytics",
    )
    assert aw_dual is not None
    assert aw_dual["action_windows_mode"] == "dual_peak"
    surge_ranks = sorted(w["peak_rank"] for w in aw_dual["windows"] if w["window_type"] == "peak_surge")
    assert surge_ranks == [1, 2]

    # Flat profile -> evergreen_no_distinct_peak with empty windows
    decomp_flat = _make_eid_decomp(beta_ramadan_late=0.0, beta_dd_1111=0.0)
    aw_flat = build_action_windows(
        decomp=decomp_flat,
        last_week_start=date(2025, 12, 22),
        country_code="ID",
        holidays_config=holidays,
        f_seasonal_holiday=0.10,
        eligibility_status="full_analytics",
    )
    assert aw_flat is not None
    assert aw_flat["action_windows_mode"] == "evergreen_no_distinct_peak"
    assert aw_flat["windows"] == []

    # seasonal_only with F_SH < 0.25 -> None; with F_SH >= 0.25 -> forced low confidence
    assert (
        build_action_windows(decomp_dual, date(2025, 12, 22), "ID", holidays, 0.20, "seasonal_only")
        is None
    )
    aw_seas = build_action_windows(decomp_dual, date(2025, 12, 22), "ID", holidays, 0.70, "seasonal_only")
    assert aw_seas is not None
    assert all(w["window_confidence_label"] == "low" for w in aw_seas["windows"])
