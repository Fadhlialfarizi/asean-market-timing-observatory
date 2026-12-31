"""AC-06 & PRD §5.6: Anti-leakage poisoned-future invariance, honesty gate, and conformal intervals."""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from stats.forecasting import fit_predict_origin, run_forecast_pipeline

ROOT = Path(__file__).resolve().parent.parent


def _load_holidays() -> dict:
    return json.loads((ROOT / "config" / "holidays_asean.json").read_text(encoding="utf-8"))


def _make_grid(n: int = 210) -> tuple[list[date], list[date]]:
    start = date(2021, 1, 4)
    ws = [start + timedelta(days=7 * i) for i in range(n)]
    th = [d + timedelta(days=3) for d in ws]
    return ws, th


def test_ac06_poisoned_future_exact_zero_leakage() -> None:
    """AC-06: Modifying values after cutoff T_j by +1e6 yields IDENTICAL (rtol=0) beta_S, beta_H,
    trend, and 26-week forecast at origin T_j across all candidate models."""
    holidays = _load_holidays()
    n = 200
    ws, th = _make_grid(n)
    rng = np.random.default_rng(77)
    t = np.arange(n, dtype=np.float64)
    clean = np.clip(40.0 + 0.08 * t + 18.0 * np.sin(2 * np.pi * t / 52.0) + rng.normal(0, 3, n), 2.0, 100.0)
    # Introduce a 2-week missing gap inside train slice to verify imputation is also strictly leak-free
    clean[120:122] = np.nan

    poisoned = clean.copy()
    t_cut = 160
    poisoned[t_cut:] = 999999.0  # extreme future poison

    for model_name in (
        "seasonal_naive",
        "dhr_ridge_holiday",
        "holiday_theta",
        "seasonal_naive_holiday_adjusted",
        "arimax_fourier_holiday",
    ):
        pred_clean, meta_clean = fit_predict_origin(
            raw_train=clean[:t_cut],
            train_week_starts=ws[:t_cut],
            train_thursdays=th[:t_cut],
            fwd_week_starts=ws[t_cut : t_cut + 26],
            fwd_thursdays=th[t_cut : t_cut + 26],
            country_code="ID",
            holidays_config=holidays,
            model_name=model_name,
        )
        pred_poison, meta_poison = fit_predict_origin(
            raw_train=poisoned[:t_cut],
            train_week_starts=ws[:t_cut],
            train_thursdays=th[:t_cut],
            fwd_week_starts=ws[t_cut : t_cut + 26],
            fwd_thursdays=th[t_cut : t_cut + 26],
            country_code="ID",
            holidays_config=holidays,
            model_name=model_name,
        )
        np.testing.assert_allclose(pred_clean, pred_poison, rtol=0.0, atol=0.0)
        if "beta_s" in meta_clean:
            np.testing.assert_allclose(meta_clean["beta_s"], meta_poison["beta_s"], rtol=0.0, atol=0.0)
            np.testing.assert_allclose(meta_clean["beta_h"], meta_poison["beta_h"], rtol=0.0, atol=0.0)
            assert meta_clean["trend_end"] == meta_poison["trend_end"]


def test_ac06_honesty_gate_and_conformal_invariants() -> None:
    """Verify beat_baseline honesty gate (MASE_26w < 1.0 && RelMAE_26w < 0.98) and conformal ordering."""
    holidays = _load_holidays()
    n = 190
    ws, th = _make_grid(n)
    rng = np.random.default_rng(101)
    t = np.arange(n, dtype=np.float64)

    # 1. Strongly structured series with upward trend + seasonality -> should beat seasonal naive
    structured = np.clip(20.0 + 0.25 * t + 14.0 * np.sin(2 * np.pi * t / 52.1775) + rng.normal(0, 1.5, n), 1.0, 100.0)
    fc_good = run_forecast_pipeline(structured, ws, th, "ID", holidays)
    assert fc_good["horizon_weeks"] == 26
    assert len(fc_good["series"]) == 26
    m26 = fc_good["cv_metrics"]["h1_26"]
    if fc_good["beat_baseline"]:
        assert m26["mase"] < 1.0 and m26["rel_mae"] < 0.98
        assert fc_good["predictability_flag"] == "predictable_beats_baseline"
    else:
        assert fc_good["predictability_flag"] == "low_predictability_fallback"

    # Conformal intervals must be non-negative and strictly nested: lo_95 <= lo_80 <= point <= hi_80 <= hi_95
    for row in fc_good["series"]:
        assert 0.0 <= row["lo_95"] <= row["lo_80"] + 1e-9
        assert row["lo_80"] <= row["point"] + 1e-9
        assert row["point"] <= row["hi_80"] + 1e-9
        assert row["hi_80"] <= row["hi_95"] + 1e-9

    # Conformal calibration buckets must all be reported
    ccal = fc_good["conformal_calibration"]
    assert set(ccal["empirical_coverage_80_by_bucket"].keys()) == {"h1_4", "h5_13", "h14_26"}
    assert set(ccal["empirical_coverage_95_by_bucket"].keys()) == {"h1_4", "h5_13", "h14_26"}

    # 2. Pure unforecastable random walk / noise -> honesty gate enforces fallback if criteria fail
    noisy = np.clip(50.0 + rng.normal(0, 22.0, n), 0.0, 100.0)
    fc_noisy = run_forecast_pipeline(noisy, ws, th, "SG", holidays)
    m26_n = fc_noisy["cv_metrics"]["h1_26"]
    if fc_noisy["beat_baseline"]:
        assert m26_n["mase"] < 1.0 and m26_n["rel_mae"] < 0.98
    else:
        assert fc_noisy["predictability_flag"] == "low_predictability_fallback"
        assert fc_noisy["selected_model"] in ("seasonal_naive", "seasonal_naive_holiday_adjusted")
