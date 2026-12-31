"""Statistical and econometric engine for ASEAN Market Timing Observatory.

Implements PRD Section 5:
- Deterministic ISO-8601 preprocessing (preserving W53, <1 -> 0.5, leak-free imputation, log1p)
- Uniform Tier 1 / Tier 2 quantitative quality gates
- Iterative Robust Backfitting (STL + HuberRegressor with Fourier K=4 & moving holidays)
- Quantitative 4-regime classification (Hamed & Rao 1998 Modified MK, Theil-Sen, SPC, Robust EWMA)
- Forward 52-week dynamic Action Windows (multi-peak, shifted calendar)
- Cross-country clustering (Ward + Sakoe-Chiba DTW + block bootstrap ARI) & pre-whitened BH-FDR lead-lag
- 26-week forecasting with anti-leakage rolling-origin CV & horizon-bucketed Conformal intervals
- Layer 1 (Trends) vs Layer 2 (Official Retail) day-weighted monthly validation
"""

STATS_ENGINE_VERSION = "1.0.0"

__all__ = ["STATS_ENGINE_VERSION"]
