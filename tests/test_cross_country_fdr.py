"""AC-08 & PRD §5.5: Cross-country clustering, Sakoe-Chiba DTW, and BH-FDR white-noise sanity."""

from __future__ import annotations

import numpy as np

from stats.cross_country import (
    cluster_rhythm_profiles,
    compute_lead_lag_vs_id,
    sakoe_chiba_dtw,
)


def test_clustering_insufficient_countries_and_stable_clusters() -> None:
    """<4 countries -> insufficient_countries; >=4 with clear 2-group structure -> ok + stable."""
    t = np.arange(52, dtype=np.float64)
    p1 = np.sin(2 * np.pi * t / 52.0)
    p2 = np.cos(2 * np.pi * t / 52.0)

    # Fewer than 4 countries -> honest insufficient_countries
    res_small = cluster_rhythm_profiles({"ID": p1, "MY": p1, "SG": p2})
    assert res_small["cluster_status"] == "insufficient_countries"
    assert res_small["clusters"] == []

    # 6 countries in 2 clear rhythm groups
    rng = np.random.default_rng(7)
    profiles = {
        "ID": p1 + rng.normal(0, 0.05, 52),
        "MY": p1 + rng.normal(0, 0.05, 52),
        "BN": p1 + rng.normal(0, 0.05, 52),
        "TH": p2 + rng.normal(0, 0.05, 52),
        "LA": p2 + rng.normal(0, 0.05, 52),
        "KH": p2 + rng.normal(0, 0.05, 52),
    }
    res_ok = cluster_rhythm_profiles(profiles, n_bootstrap=60, seed=42)
    assert res_ok["cluster_status"] == "ok"
    assert res_ok["k"] == 2
    assert res_ok["silhouette_score"] > 0.5
    assert res_ok["bootstrap_ari_mean"] >= 0.65
    assert res_ok["stability_label"] == "stable"
    assert sakoe_chiba_dtw(p1, p1, band_width=4) == 0.0
    assert sakoe_chiba_dtw(p1, p2, band_width=4) > 0.0


def test_ac08_white_noise_200_series_fdr_control_and_guardrail() -> None:
    """AC-08: 200 independent white-noise pairs tested globally with BH-FDR q=0.05 must not
    exceed expected false discovery bounds, and must emit non-causal guardrail."""
    rng = np.random.default_rng(2026)
    n_weeks = 180
    weeks = [f"2022-W{(i % 52) + 1:02d}_{i}" for i in range(n_weeks)]

    residuals: dict[tuple[str, str], tuple[list[str], np.ndarray]] = {}
    # Create 200 independent (partner, sector) pairs against independent ID series
    for s_idx in range(40):
        sec = f"sec_{s_idx:02d}"
        residuals[("ID", sec)] = (weeks, rng.normal(0.0, 1.0, n_weeks))
        for p_idx in range(5):
            cc = f"P{p_idx}"
            residuals[(cc, sec)] = (weeks, rng.normal(0.0, 1.0, n_weeks))

    # 200 pairs * 17 lags = 3,400 hypotheses (use n_boot=200 for fast CI runtime while preserving calibration)
    out = compute_lead_lag_vs_id(residuals, max_lag=8, fdr_alpha=0.05, min_abs_ccf=0.15, n_boot=200, seed=42)
    assert out["interpretation_guardrail"] == "statistical_lead_lag_not_causality"
    assert out["total_hypotheses_tested"] == 200 * 17

    n_sig = sum(1 for p in out["pairs"] if p["is_significant_fdr"])
    # Under global null with BH-FDR q=0.05 + |ccf|>=0.15, false positive rate should stay <= 5% (at most a few out of 200)
    assert n_sig / 200.0 <= 0.05, f"False positive rate too high under null: {n_sig}/200"


def test_lead_lag_detects_true_shifted_innovation() -> None:
    """When partner genuinely leads ID by +3 weeks in residuals, pre-whitened CCF recovers lag +3."""
    rng = np.random.default_rng(12)
    n_weeks = 220
    weeks = [f"W{i:03d}" for i in range(n_weeks)]
    partner = rng.normal(0.0, 1.0, n_weeks)
    id_res = rng.normal(0.0, 0.4, n_weeks)
    id_res[3:] += 0.85 * partner[:-3]

    out = compute_lead_lag_vs_id(
        {("ID", "tech_electronics"): (weeks, id_res), ("SG", "tech_electronics"): (weeks, partner)},
        n_boot=400,
        seed=42,
    )
    assert len(out["pairs"]) == 1
    p = out["pairs"][0]
    assert p["best_lag_weeks"] == 3
    assert p["ccf"] > 0.5
    assert p["is_significant_fdr"] is True
