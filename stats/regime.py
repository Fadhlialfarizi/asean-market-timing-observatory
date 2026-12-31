"""Quantitative 4-regime market classification with Modified Mann-Kendall (Hamed & Rao 1998),
Theil-Sen slope, seasonality strength, MAD Modified Z-score SPC, and Robust EWMA.

Implements PRD Section 5.3 strictly:
- Exact mutually exclusive priority order:
  1. hype_volatile
  2. structural_growth
  3. strong_seasonal
  4. stable
- Independent secondary_traits[] overlays
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from scipy.stats import kurtosis, norm, rankdata, theilslopes


@dataclass
class RegimeClassification:
    """Quantitative market regime result ready for JSON export."""

    market_regime: str
    secondary_traits: list[str]
    trend_direction: str
    explanation_key: str
    metrics: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return {
            "market_regime": self.market_regime,
            "secondary_traits": list(self.secondary_traits),
            "trend_direction": self.trend_direction,
            "explanation_key": self.explanation_key,
            "metrics": dict(self.metrics),
        }


def _safe_strength(resid_var: float, comp_plus_resid_var: float) -> float:
    if comp_plus_resid_var <= 1e-12:
        return 0.0
    return float(max(0.0, 1.0 - (resid_var / comp_plus_resid_var)))


def modified_mann_kendall_hamed_rao(y: np.ndarray) -> tuple[float, float]:
    """Modified Mann-Kendall trend test (Hamed & Rao 1998) correcting for serial correlation.

    Uses rank autocorrelation rho_S(k) of the Theil-Sen detrended series up to
    L = min(26, floor(n / 4)), retaining statistically significant lags at 5% two-sided.

    Returns:
        (mk_z_modified, mk_p_value)
    """
    arr = np.asarray(y, dtype=np.float64)
    n = len(arr)
    if n < 10 or float(np.std(arr)) < 1e-12:
        return 0.0, 1.0

    # Compute Mann-Kendall S statistic vectorized in O(n^2) (n ~ 260 => < 0.5 ms)
    diff = arr[None, :] - arr[:, None]
    tri_idx = np.triu_indices(n, k=1)
    s_stat = float(np.sum(np.sign(diff[tri_idx])))

    # Base tie-corrected variance V(S)
    _, counts = np.unique(arr, return_counts=True)
    tie_term = float(np.sum(counts * (counts - 1) * (2 * counts + 5)))
    var_s = (n * (n - 1) * (2 * n + 5) - tie_term) / 18.0
    if var_s <= 0.0:
        return 0.0, 1.0

    # Detrend with Theil-Sen slope before computing rank autocorrelation (Hamed & Rao 1998)
    t_idx = np.arange(n, dtype=np.float64)
    slope, _, _, _ = theilslopes(arr, t_idx)
    detrended = arr - slope * t_idx
    ranks = rankdata(detrended)
    r_centered = ranks - np.mean(ranks)
    denom = float(np.dot(r_centered, r_centered))

    max_lag = min(26, n // 4)
    crit = 1.959963984540054 / np.sqrt(n)  # 5% two-sided normal critical threshold
    ess_sum = 0.0
    if denom > 1e-12 and max_lag >= 1:
        for k in range(1, max_lag + 1):
            # Hamed & Rao (1998) lag-k autocorrelation of ranks
            num = float(np.dot(r_centered[:-k], r_centered[k:]))
            rho_k = num / denom
            if abs(rho_k) > crit:
                ess_sum += (n - k) * (n - k - 1) * (n - k - 2) * rho_k

    n_ns_ratio = 1.0 + (2.0 / (n * (n - 1) * (n - 2))) * ess_sum
    # Conservative guard: do not allow variance inflation factor below 1.0 (or negative)
    n_ns_ratio = max(1.0, float(n_ns_ratio))
    var_star = var_s * n_ns_ratio
    if var_star <= 0.0:
        return 0.0, 1.0

    if s_stat > 0.0:
        z_mod = (s_stat - 1.0) / np.sqrt(var_star)
    elif s_stat < 0.0:
        z_mod = (s_stat + 1.0) / np.sqrt(var_star)
    else:
        z_mod = 0.0

    p_val = float(2.0 * norm.sf(abs(z_mod)))
    return float(z_mod), p_val


def classify_market_regime(
    y_log: np.ndarray,
    trend: np.ndarray,
    seasonal: np.ndarray,
    holiday: np.ndarray,
    residual: np.ndarray,
) -> RegimeClassification:
    """Classify a full_analytics series into one of 4 mutually exclusive market regimes."""
    y = np.asarray(y_log, dtype=np.float64)
    T = np.asarray(trend, dtype=np.float64)
    S = np.asarray(seasonal, dtype=np.float64)
    H = np.asarray(holiday, dtype=np.float64)
    R = np.asarray(residual, dtype=np.float64)
    n = len(y)

    y_sa = y - S - H  # Seasonally & holiday adjusted series (= T + R)

    var_r = float(np.var(R, ddof=1)) if n > 1 else 0.0
    var_y = float(np.var(y, ddof=1)) if n > 1 else 0.0
    var_tr = float(np.var(T + R, ddof=1)) if n > 1 else 0.0
    var_shr = float(np.var(S + H + R, ddof=1)) if n > 1 else 0.0
    var_sr = float(np.var(S + R, ddof=1)) if n > 1 else 0.0
    var_hr = float(np.var(H + R, ddof=1)) if n > 1 else 0.0

    f_trend = _safe_strength(var_r, var_tr)
    f_sh = _safe_strength(var_r, var_shr)
    f_s = _safe_strength(var_r, var_sr)
    f_h = _safe_strength(var_r, var_hr)

    # Theil-Sen annualized growth rate on y_sa
    t_idx = np.arange(n, dtype=np.float64)
    if n >= 2:
        m_wk, _, _, _ = theilslopes(y_sa, t_idx)
        annualized_growth = float(np.expm1(np.clip(52.1775 * float(m_wk), -20.0, 20.0)))
    else:
        annualized_growth = 0.0

    mk_z, mk_p = modified_mann_kendall_hamed_rao(y_sa)

    sh_sum = S + H
    pt_ratio = float(np.exp(np.clip(float(np.max(sh_sum) - np.min(sh_sum)), 0.0, 20.0))) if n > 0 else 1.0

    # Robust SPC on residual R_t
    med_r = float(np.median(R)) if n > 0 else 0.0
    mad_r = float(np.median(np.abs(R - med_r))) if n > 0 else 0.0
    mod_z = 0.6745 * (R - med_r) / max(mad_r, 1e-6)
    spike_mask = mod_z > 3.5
    spike_count = int(np.sum(spike_mask))
    spike_rate = float(spike_count / n) if n > 0 else 0.0
    max_mod_z = float(np.max(mod_z)) if n > 0 else 0.0

    if n >= 4 and float(np.std(R)) > 1e-12:
        ex_kurt = float(kurtosis(R, fisher=True, bias=False))
        if not np.isfinite(ex_kurt):
            ex_kurt = 0.0
    else:
        ex_kurt = 0.0

    resid_var_share = float(var_r / var_y) if var_y > 1e-12 else 0.0

    # Robust EWMA (lambda_e = 0.25, sigma_R = 1.4826 * MAD)
    lam = 0.25
    sigma_r = 1.4826 * max(mad_r, 1e-6)
    ewma = np.empty(n, dtype=np.float64)
    ucl = np.empty(n, dtype=np.float64)
    prev_e = med_r
    for t in range(n):
        prev_e = lam * float(R[t]) + (1.0 - lam) * prev_e
        ewma[t] = prev_e
        factor = np.sqrt((lam / (2.0 - lam)) * (1.0 - (1.0 - lam) ** (2 * (t + 1))))
        ucl[t] = med_r + 3.0 * sigma_r * factor

    recent_ewma_surge = bool(n >= 4 and np.any(ewma[-4:] > ucl[-4:]))

    # Priority decision order (PRD §5.3):
    # 1. hype_volatile
    is_hype = (
        (resid_var_share >= 0.35 and (spike_rate >= 0.02 or ex_kurt >= 4.0))
        or (spike_count >= 6 and max_mod_z >= 5.0 and f_sh < 0.50)
    )
    # 2. structural_growth
    is_growth_core = (f_trend >= 0.55) and (mk_p < 0.05) and (annualized_growth >= 0.06)
    is_structural_growth = is_growth_core and (f_sh < 0.45 or f_trend >= f_sh + 0.15)
    # 3. strong_seasonal
    is_strong_seasonal = (f_sh >= 0.45) and (pt_ratio >= 1.20)

    if is_hype:
        regime = "hype_volatile"
    elif is_structural_growth:
        regime = "structural_growth"
    elif is_strong_seasonal:
        regime = "strong_seasonal"
    else:
        regime = "stable"

    # Independent secondary traits
    secondary_traits: list[str] = []
    if regime != "structural_growth" and is_growth_core:
        secondary_traits.append("structural_growth_overlay")
    if regime != "strong_seasonal" and is_strong_seasonal:
        secondary_traits.append("strong_seasonal_overlay")
    if f_trend >= 0.55 and mk_p < 0.05 and annualized_growth <= -0.06:
        secondary_traits.append("structural_decline_warning")
    if recent_ewma_surge:
        secondary_traits.append("recent_ewma_surge")

    # Trend direction summary
    if mk_p < 0.05 and annualized_growth >= 0.02:
        trend_direction = "up"
    elif mk_p < 0.05 and annualized_growth <= -0.02:
        trend_direction = "down"
    else:
        trend_direction = "flat"

    metrics = {
        "f_trend": round(f_trend, 6),
        "f_seasonal_holiday": round(f_sh, 6),
        "f_seasonal": round(f_s, 6),
        "f_holiday": round(f_h, 6),
        "annualized_growth_rate": round(annualized_growth, 6),
        "mk_z_modified": round(mk_z, 6),
        "mk_p_value": round(mk_p, 6),
        "peak_to_trough_ratio": round(pt_ratio, 6),
        "spike_count": int(spike_count),
        "spike_rate": round(spike_rate, 6),
        "max_modified_z": round(max_mod_z, 6),
        "excess_kurtosis": round(ex_kurt, 6),
        "residual_variance_share": round(resid_var_share, 6),
        "recent_ewma_surge_flag": bool(recent_ewma_surge),
    }

    return RegimeClassification(
        market_regime=regime,
        secondary_traits=secondary_traits,
        trend_direction=trend_direction,
        explanation_key=f"regimes.explanations.{regime}",
        metrics=metrics,
    )


def make_non_full_regime(
    eligibility_status: str,
    f_sh: float | None = None,
    f_s: float | None = None,
    f_h: float | None = None,
    pt_ratio: float | None = None,
) -> RegimeClassification:
    """Honest pattern_classification payload for seasonal_only or macro_only_sparse series."""
    if eligibility_status == "seasonal_only":
        regime = "seasonal_only_unclassified"
    else:
        regime = "insufficient_data"

    metrics = {
        "f_trend": None,
        "f_seasonal_holiday": round(float(f_sh), 6) if f_sh is not None else None,
        "f_seasonal": round(float(f_s), 6) if f_s is not None else None,
        "f_holiday": round(float(f_h), 6) if f_h is not None else None,
        "annualized_growth_rate": None,
        "mk_z_modified": None,
        "mk_p_value": None,
        "peak_to_trough_ratio": round(float(pt_ratio), 6) if pt_ratio is not None else None,
        "spike_count": None,
        "spike_rate": None,
        "max_modified_z": None,
        "excess_kurtosis": None,
        "residual_variance_share": None,
        "recent_ewma_surge_flag": False,
    }
    return RegimeClassification(
        market_regime=regime,
        secondary_traits=[],
        trend_direction="unknown",
        explanation_key=f"regimes.explanations.{regime}",
        metrics=metrics,
    )
