"""PRD §5.1 & AC-05: Preprocessing rules, W53 retention, leak-free imputation, and uniform quality gates."""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np

from stats.preprocess import (
    canonicalize_weekly_series,
    impute_series_log1p,
    inverse_expm1,
    parse_trends_value,
    solar_phase,
)
from stats.quality_gate import evaluate_quality_gate


def test_parse_trends_values_distinguishes_trace_vs_zero() -> None:
    assert parse_trends_value("<1") == 0.5
    assert parse_trends_value(" < 1 ") == 0.5
    assert parse_trends_value("0") == 0.0
    assert parse_trends_value(0) == 0.0
    assert parse_trends_value("42") == 42.0
    assert np.isnan(parse_trends_value(None))
    assert np.isnan(parse_trends_value(""))
    assert np.isnan(parse_trends_value(-5))


def test_canonicalize_retains_w53_and_monotonic_7day_grid() -> None:
    """ISO leap week 2020-W53 must NEVER be dropped and grid spacing must be strictly 7 days."""
    obs = [
        {"date": "2020-12-21", "value": 40},  # 2020-W52
        {"date": "2020-12-28", "value": "<1"},  # 2020-W53
        {"date": "2021-01-04", "value": "0"},  # 2021-W01
        {"date": "2021-01-18", "value": 60},  # 2021-W03 (W02 intentionally missing)
    ]
    canon = canonicalize_weekly_series(obs)
    assert canon.iso_weeks == ["2020-W52", "2020-W53", "2021-W01", "2021-W02", "2021-W03"]
    for i in range(1, len(canon.week_start_dates)):
        assert (canon.week_start_dates[i] - canon.week_start_dates[i - 1]).days == 7
    assert canon.raw_values[0] == 40.0
    assert canon.raw_values[1] == 0.5
    assert canon.raw_values[2] == 0.0
    assert np.isnan(canon.raw_values[3])
    assert canon.raw_values[4] == 60.0

    # Continuous solar phase in [0, 1)
    phi = solar_phase(canon.thursday_dates)
    assert np.all((phi >= 0.0) & (phi < 1.0))


def test_imputation_rules_and_no_blind_winsorization() -> None:
    """1-2w linear on log1p; 3-4w prior-year Y_{t-52}; spikes NOT clipped; inverse uncapped >100."""
    n = 120
    start = date(2022, 1, 3)
    dates = [start + timedelta(days=7 * i) for i in range(n)]
    y = np.full(n, 30.0, dtype=np.float64)
    # Viral spike must survive untouched (zero blind winsorization)
    y[10] = 100.0
    # 2-week interior gap at 20..21 between 19 (val=20) and 22 (val=50)
    y[19] = 20.0
    y[20] = np.nan
    y[21] = np.nan
    y[22] = 50.0
    # 4-week gap at 80..83 -> must pull from t-52 = 28..31
    y[28:32] = np.array([40.0, 45.0, 50.0, 55.0])
    y[80:84] = np.nan

    y_log, mask, cnt = impute_series_log1p(y, week_start_dates=dates, max_gap=4)
    assert cnt == 6
    assert np.isclose(y_log[10], np.log1p(100.0))  # No clipping!

    # Linear interpolation on log1p scale for 2-week gap
    l_left = np.log1p(20.0)
    l_right = np.log1p(50.0)
    assert np.isclose(y_log[20], l_left + (1 / 3) * (l_right - l_left))
    assert np.isclose(y_log[21], l_left + (2 / 3) * (l_right - l_left))

    # Y_{t-52} for 4-week gap
    assert np.allclose(y_log[80:84], np.log1p(np.array([40.0, 45.0, 50.0, 55.0])))

    # Inverse transform preserves >100 without clipping and clamps negative to 0
    inv = inverse_expm1(np.array([-2.0, np.log1p(125.0)]))
    assert inv[0] == 0.0
    assert np.isclose(inv[1], 125.0)


def test_ac05_quality_gate_uniform_across_tier1_and_tier2() -> None:
    """Identical numeric thresholds across Tier 1 and Tier 2; sparse series locked honestly."""
    rng = np.random.default_rng(7)
    healthy = 40.0 + 20.0 * np.sin(2 * np.pi * np.arange(200) / 52.0) + rng.normal(0, 4, 200)
    healthy = np.clip(healthy, 5.0, 100.0)

    g_t1 = evaluate_quality_gate(healthy, country_tier=1)
    g_t2 = evaluate_quality_gate(healthy, country_tier=2)
    assert g_t1.series_eligibility_status == "full_analytics"
    assert g_t2.series_eligibility_status == "full_analytics"

    # Seasonal-only boundary: 120 valid weeks (<156, >=104), 20% zeros (>15%, <=35%)
    seasonal_arr = np.clip(35.0 + 18.0 * np.sin(2 * np.pi * np.arange(120) / 52.0), 10.0, 90.0)
    seasonal_arr[:24] = 0.0  # 20% zeros, > 12 consecutive? split them so max consec <= 8
    seasonal_arr[:24] = 25.0
    for idx in range(0, 60, 5):
        seasonal_arr[idx : idx + 2] = 0.0  # 24 zeros total (20%), max consec = 2
    g_seas = evaluate_quality_gate(seasonal_arr, country_tier=2)
    assert g_seas.series_eligibility_status == "seasonal_only"
    assert "insufficient_history" in g_seas.gate_failed_reasons

    # Sparse Tier 1 or Tier 2 series (60% zeros) -> macro_only_sparse identically
    sparse = np.zeros(200, dtype=np.float64)
    sparse[::3] = 10.0
    for tier in (1, 2):
        g_sp = evaluate_quality_gate(sparse, country_tier=tier)
        assert g_sp.series_eligibility_status == "macro_only_sparse"
        assert "zero_week_ratio" in g_sp.gate_failed_reasons
