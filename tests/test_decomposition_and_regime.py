"""PRD §5.2 & §5.3: Decomposition identity, holiday pruning, Modified MK, and 4-regime priority."""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from stats.decomposition import build_holiday_regressors, decompose_series, prune_sparse_holiday_columns
from stats.regime import classify_market_regime, modified_mann_kendall_hamed_rao

ROOT = Path(__file__).resolve().parent.parent


def _load_holidays() -> dict:
    return json.loads((ROOT / "config" / "holidays_asean.json").read_text(encoding="utf-8"))


def _make_thursday_grid(start_monday: date, n_weeks: int) -> list[date]:
    return [start_monday + timedelta(days=7 * i + 3) for i in range(n_weeks)]


def test_decomposition_identity_and_holiday_recovery() -> None:
    """Identity |observed - (T + S + H + R)| < 1e-10 and positive Eid effect recovered."""
    holidays = _load_holidays()
    thursdays = _make_thursday_grid(date(2021, 1, 4), 260)
    X_all, names = build_holiday_regressors(thursdays, "ID", holidays)
    eid_idx = names.index("ramadan_late_peak")

    t = np.arange(260, dtype=np.float64)
    rng = np.random.default_rng(123)
    y_log = (
        3.5
        + 0.0015 * t
        + 0.20 * np.sin(2.0 * np.pi * t / 52.1775)
        + 0.55 * X_all[:, eid_idx]
        + rng.normal(0.0, 0.04, 260)
    )

    res = decompose_series(y_log, thursdays, "ID", holidays)
    assert res.identity_max_error() < 1e-10
    assert "ramadan_late_peak" in res.holiday_coefficients
    assert res.holiday_coefficients["ramadan_late_peak"] > 0.25


def test_holiday_column_pruning_drops_sparse_columns() -> None:
    X = np.zeros((50, 3), dtype=np.float64)
    X[5, 0] = 1.0  # only 1 active -> must prune
    X[10, 1] = 1.0
    X[20, 1] = 1.0  # 2 active -> keep
    # col 2 has 0 active -> prune
    Xp, kept = prune_sparse_holiday_columns(X, ["c0", "c1", "c2"], min_active=2)
    assert kept == ["c1"]
    assert Xp.shape == (50, 1)


def test_regime_priority_and_decline_guard() -> None:
    """Verify exact 4-regime classification, declining trend guard, and EWMA surge flag."""
    n = 260
    t = np.arange(n, dtype=np.float64)
    rng = np.random.default_rng(42)

    # 1. hype_volatile (high residual share + spikes)
    T = np.full(n, 3.0)
    S = np.zeros(n)
    H = np.zeros(n)
    R = rng.normal(0.0, 0.10, n)
    R[[20, 55, 90, 130, 175, 210, 240]] = 1.4
    y = T + S + H + R
    r_hype = classify_market_regime(y, T, S, H, R)
    assert r_hype.market_regime == "hype_volatile"

    # 2. structural_growth (strong upward trend, weak seasonality)
    T_up = 2.5 + 0.005 * t
    S_wk = 0.05 * np.sin(2 * np.pi * t / 52.0)
    R_sm = rng.normal(0.0, 0.04, n)
    r_grow = classify_market_regime(T_up + S_wk + R_sm, T_up, S_wk, np.zeros(n), R_sm)
    assert r_grow.market_regime == "structural_growth"
    assert r_grow.trend_direction == "up"

    # 2b. Declining trend must NEVER be labeled structural_growth -> gets structural_decline_warning
    T_dn = 4.0 - 0.005 * t
    r_dn = classify_market_regime(T_dn + S_wk + R_sm, T_dn, S_wk, np.zeros(n), R_sm)
    assert r_dn.market_regime != "structural_growth"
    assert r_dn.trend_direction == "down"
    assert "structural_decline_warning" in r_dn.secondary_traits

    # 3. strong_seasonal
    T_flat = np.full(n, 3.5)
    S_big = 0.35 * np.sin(2 * np.pi * t / 52.0)
    r_seas = classify_market_regime(T_flat + S_big + R_sm, T_flat, S_big, np.zeros(n), R_sm)
    assert r_seas.market_regime == "strong_seasonal"

    # 4. stable + recent EWMA surge
    R_ewma = rng.normal(0.0, 0.03, n)
    R_ewma[-4:] = 0.35
    r_stab = classify_market_regime(T_flat + 0.03 * np.sin(2 * np.pi * t / 52.0) + R_ewma, T_flat, 0.03 * np.sin(2 * np.pi * t / 52.0), np.zeros(n), R_ewma)
    assert r_stab.metrics["recent_ewma_surge_flag"] is True
    assert "recent_ewma_surge" in r_stab.secondary_traits


def test_modified_mk_handles_autocorrelated_noise() -> None:
    """Modified MK (Hamed & Rao 1998) inflates variance under strong positive AR(1) autocorrelation."""
    rng = np.random.default_rng(99)
    n = 200
    x = np.zeros(n)
    for i in range(1, n):
        x[i] = 0.85 * x[i - 1] + rng.normal(0, 1)
    z_mod, p_val = modified_mann_kendall_hamed_rao(x)
    assert np.isfinite(z_mod) and 0.0 <= p_val <= 1.0
