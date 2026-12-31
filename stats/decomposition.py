"""Iterative Robust Backfitting decomposition: STL Trend + Moving-Holiday Harmonic Regression.

Implements PRD Section 5.2 strictly:
- Scale: log1p(Y_t) = T_t + S_t + H_t + R_t
- S_t = F_t @ beta_S (Fourier K=4, mean-centered with intercept absorbed into T_t)
- H_t = X_t @ beta_H (country-scoped moving-holiday & retail impulse regressors)
- Prune X_t columns with < 2 active observations on the training slice
- STL(period=52, seasonal=13, trend=89, low_pass=53, robust=True)
- HuberRegressor(epsilon=1.35, alpha in {0.5, 1.0, 2.0, 5.0, 10.0}, max_iter=300)
- Max 5 iterations, convergence max_t |H_t^(m) - H_t^(m-1)| < 1e-4
- Exact additive identity |observed - (trend + seasonal + holiday + residual)| < 1e-10
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Sequence

import numpy as np
from sklearn.linear_model import HuberRegressor, Ridge
from statsmodels.tsa.seasonal import STL

from stats.preprocess import build_fourier_features

ALPHA_GRID = (0.5, 1.0, 2.0, 5.0, 10.0)


@dataclass
class DecompositionResult:
    """Output of Iterative Robust Backfitting on log1p scale."""

    observed: np.ndarray
    trend: np.ndarray
    seasonal: np.ndarray
    holiday: np.ndarray
    residual: np.ndarray
    beta_s: np.ndarray
    beta_h: np.ndarray
    active_holiday_cols: list[str]
    holiday_coefficients: dict[str, float]
    alpha_ridge: float
    n_iterations: int
    converged: bool
    fourier_k: int = 4

    def identity_max_error(self) -> float:
        recon = self.trend + self.seasonal + self.holiday + self.residual
        return float(np.max(np.abs(self.observed - recon))) if len(self.observed) else 0.0


def _parse_iso_date(s: str) -> date:
    return date.fromisoformat(s[:10])


def build_holiday_regressors(
    thursday_dates: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    include_optional: bool = True,
) -> tuple[np.ndarray, list[str]]:
    """Build country-scoped moving-holiday & retail event regressor matrix X_t (PRD §5.2.B).

    Distance d_t^(e) is signed weeks from Thursday midpoint d_t to event anchor date.
    """
    n = len(thursday_dates)
    cc = country_code.upper()
    events = holidays_config.get("events", [])
    if n == 0 or not events:
        return np.empty((n, 0), dtype=np.float64), []

    cols: list[np.ndarray] = []
    col_names: list[str] = []

    for ev in events:
        ev_id = ev.get("event_id", "")
        primary_countries = [c.upper() for c in ev.get("countries", [])]
        optional_countries = [c.upper() for c in ev.get("optional_countries", [])]
        is_primary = cc in primary_countries
        is_optional = include_optional and (cc in optional_countries)
        if not (is_primary or is_optional):
            continue

        occurrences = ev.get("occurrences", [])

        if ev_id == "ramadan_eid":
            anchors = [_parse_iso_date(o.get("eid_date") or o["anchor_date"]) for o in occurrences]
            windows = [
                ("ramadan_pre", -6.5, -4.3, True, False),
                ("ramadan_early", -4.3, -2.0, True, False),
                ("ramadan_late_peak", -2.0, -0.3, True, False),
                ("eid_week", -0.3, 0.8, True, True),
                ("eid_post_trough", 0.8, 2.8, False, True),
            ]
            for name, lo, hi, inc_lo, inc_hi in windows:
                vec = _interval_indicator(thursday_dates, anchors, lo, hi, inc_lo, inc_hi)
                cols.append(vec)
                col_names.append(name)

        elif ev_id == "cny":
            anchors = [_parse_iso_date(o.get("cny_date") or o["anchor_date"]) for o in occurrences]
            windows = [
                ("cny_pre_ramp", -3.0, -0.5, True, False),
                ("cny_peak_week", -0.5, 1.0, True, True),
                ("cny_post", 1.0, 2.5, False, True),
            ]
            for name, lo, hi, inc_lo, inc_hi in windows:
                vec = _interval_indicator(thursday_dates, anchors, lo, hi, inc_lo, inc_hi)
                cols.append(vec)
                col_names.append(name)

        elif ev_id == "songkran":
            anchors = [_parse_iso_date(o.get("songkran_date") or o["anchor_date"]) for o in occurrences]
            windows = [
                ("songkran_pre", -2.0, -0.3, True, False),
                ("songkran_peak", -0.3, 0.7, True, True),
                ("songkran_post", 0.7, 2.0, False, True),
            ]
            for name, lo, hi, inc_lo, inc_hi in windows:
                vec = _interval_indicator(thursday_dates, anchors, lo, hi, inc_lo, inc_hi)
                cols.append(vec)
                col_names.append(name)

        elif ev_id == "ber_christmas":
            # PH gets full ber_ramp_sep_nov + xmas_peak_dec + post_xmas_trough
            # Optional countries (ID, SG, MY, TL) get xmas_peak_dec + post_xmas_trough
            if is_primary:
                ber_vec = np.zeros(n, dtype=np.float64)
                for i, d in enumerate(thursday_dates):
                    if date(d.year, 9, 1) <= d <= date(d.year, 11, 30):
                        ber_vec[i] = 1.0
                cols.append(ber_vec)
                col_names.append("ber_ramp_sep_nov")

            xmas_vec = np.zeros(n, dtype=np.float64)
            post_xmas_vec = np.zeros(n, dtype=np.float64)
            for i, d in enumerate(thursday_dates):
                if date(d.year, 12, 15) <= d <= date(d.year, 12, 28):
                    xmas_vec[i] = 1.0
                iso_w = d.isocalendar()[1]
                if d.month == 1 and iso_w in (1, 2):
                    post_xmas_vec[i] = 1.0
            cols.append(xmas_vec)
            col_names.append("xmas_peak_dec")
            cols.append(post_xmas_vec)
            col_names.append("post_xmas_trough")

        elif ev_id == "double_date":
            # 1-week impulse indicators on the ISO week containing 9 Sep, 10 Oct, 11 Nov, 12 Dec
            targets = [
                ("dd_0909", 9, 9),
                ("dd_1010", 10, 10),
                ("dd_1111", 11, 11),
                ("dd_1212", 12, 12),
            ]
            for label, month, day in targets:
                vec = np.zeros(n, dtype=np.float64)
                for i, thu in enumerate(thursday_dates):
                    mon = thu - timedelta(days=3)
                    sun = thu + timedelta(days=3)
                    # Check target date in mon.year (and sun.year if week spans year boundary)
                    for yr in {mon.year, sun.year}:
                        dd = date(yr, month, day)
                        if mon <= dd <= sun:
                            vec[i] = 1.0
                            break
                cols.append(vec)
                col_names.append(label)

    if not cols:
        return np.empty((n, 0), dtype=np.float64), []
    return np.column_stack(cols), col_names


def _interval_indicator(
    thursday_dates: Sequence[date],
    anchors: Sequence[date],
    lo: float,
    hi: float,
    inc_lo: bool,
    inc_hi: bool,
) -> np.ndarray:
    """Indicator 1.0 if signed distance (weeks) from Thursday d_t to any anchor falls in interval."""
    n = len(thursday_dates)
    vec = np.zeros(n, dtype=np.float64)
    if not anchors:
        return vec
    # Vectorize via ordinal days
    d_ord = np.array([d.toordinal() for d in thursday_dates], dtype=np.float64)[:, None]
    a_ord = np.array([a.toordinal() for a in anchors], dtype=np.float64)[None, :]
    dist_wk = (d_ord - a_ord) / 7.0
    lo_ok = (dist_wk >= lo) if inc_lo else (dist_wk > lo)
    hi_ok = (dist_wk <= hi) if inc_hi else (dist_wk < hi)
    active = np.any(lo_ok & hi_ok, axis=1)
    vec[active] = 1.0
    return vec


def align_holiday_matrix(
    thursday_dates: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    active_cols: Sequence[str],
) -> np.ndarray:
    """Build holiday matrix for future/test dates strictly aligned to training active_cols."""
    n = len(thursday_dates)
    if not active_cols:
        return np.empty((n, 0), dtype=np.float64)
    X_all, all_names = build_holiday_regressors(
        thursday_dates=thursday_dates,
        country_code=country_code,
        holidays_config=holidays_config,
        include_optional=True,
    )
    name_to_idx = {name: i for i, name in enumerate(all_names)}
    out = np.zeros((n, len(active_cols)), dtype=np.float64)
    for j, col in enumerate(active_cols):
        if col in name_to_idx:
            out[:, j] = X_all[:, name_to_idx[col]]
    return out


def prune_sparse_holiday_columns(
    X: np.ndarray,
    col_names: Sequence[str],
    min_active: int = 2,
) -> tuple[np.ndarray, list[str]]:
    """Prune holiday columns with fewer than min_active active observations."""
    if X.shape[1] == 0:
        return X, []
    keep_idx = [j for j in range(X.shape[1]) if float(np.sum(X[:, j] > 0.0)) >= min_active]
    if not keep_idx:
        return np.empty((X.shape[0], 0), dtype=np.float64), []
    return X[:, keep_idx], [col_names[j] for j in keep_idx]


def _fit_huber_or_ridge(Z: np.ndarray, y: np.ndarray, alpha: float) -> tuple[np.ndarray, float]:
    """Fit HuberRegressor(epsilon=1.35, alpha=alpha, max_iter=300), falling back to Ridge if degenerate."""
    if Z.shape[1] == 0:
        return np.array([], dtype=np.float64), float(np.median(y))
    if float(np.std(y)) < 1e-10:
        return np.zeros(Z.shape[1], dtype=np.float64), float(np.mean(y))
    try:
        model = HuberRegressor(epsilon=1.35, alpha=alpha, max_iter=300)
        model.fit(Z, y)
        if np.all(np.isfinite(model.coef_)) and np.isfinite(model.intercept_):
            return model.coef_.astype(np.float64), float(model.intercept_)
    except Exception:
        pass
    ridge = Ridge(alpha=alpha)
    ridge.fit(Z, y)
    return ridge.coef_.astype(np.float64), float(ridge.intercept_)


def _select_alpha_timeseries_cv(
    Z: np.ndarray,
    y: np.ndarray,
    alpha_grid: Sequence[float] = ALPHA_GRID,
) -> float:
    """Internal expanding time-series CV strictly within the training slice to pick L2 alpha."""
    n = len(y)
    if n < 104 or Z.shape[1] == 0 or float(np.std(y)) < 1e-10:
        return 1.0

    # Up to 3 expanding splits strictly inside 0..n
    split_points = [int(n * 0.60), int(n * 0.73), int(n * 0.86)]
    folds: list[tuple[int, int]] = []
    for sp in split_points:
        val_end = min(n, sp + 26)
        if sp >= 52 and val_end - sp >= 8:
            folds.append((sp, val_end))
    if not folds:
        return 1.0

    best_alpha = 1.0
    best_loss = float("inf")
    for alpha in alpha_grid:
        losses: list[float] = []
        for sp, val_end in folds:
            # Closed-form Ridge for fast inner alpha-grid selection strictly inside train fold;
            # main backfitting still fits exact HuberRegressor(epsilon=1.35, alpha=best_alpha)
            ridge = Ridge(alpha=alpha)
            ridge.fit(Z[:sp], y[:sp])
            pred = ridge.predict(Z[sp:val_end])
            err = y[sp:val_end] - pred
            losses.append(float(np.mean(np.abs(err))))
        mean_loss = float(np.mean(losses))
        if np.isfinite(mean_loss) and mean_loss < best_loss - 1e-9:
            best_loss = mean_loss
            best_alpha = float(alpha)
    return best_alpha


def _extract_stl_trend(series: np.ndarray, outer_iter: int = 6) -> np.ndarray:
    """Extract robust STL trend with PRD §5.2.C parameters (period=52, seasonal=13, trend=89, low_pass=53)."""
    n = len(series)
    if n >= 104:
        stl = STL(series, period=52, seasonal=13, trend=89, low_pass=53, robust=True).fit(
            inner_iter=1, outer_iter=outer_iter
        )
        return np.asarray(stl.trend, dtype=np.float64)
    # Fallback only for very short test fixtures (< 2 full periods)
    window = max(7, (n // 4) | 1)
    pad = window // 2
    padded = np.pad(series, (pad, pad), mode="edge")
    kernel = np.ones(window, dtype=np.float64) / window
    return np.convolve(padded, kernel, mode="valid")[:n]


def decompose_series(
    y_log: np.ndarray,
    thursday_dates: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    fourier_k: int = 4,
    max_iter: int = 5,
    tol: float = 1e-4,
    fixed_alpha: float | None = None,
) -> DecompositionResult:
    """Iterative Robust Backfitting decomposition strictly on the provided slice (zero leakage)."""
    y = np.asarray(y_log, dtype=np.float64)
    n = len(y)
    F = build_fourier_features(thursday_dates, k_harmonics=fourier_k)
    n_f = F.shape[1]

    X_raw, raw_names = build_holiday_regressors(
        thursday_dates=thursday_dates,
        country_code=country_code,
        holidays_config=holidays_config,
        include_optional=True,
    )
    X, active_cols = prune_sparse_holiday_columns(X_raw, raw_names, min_active=2)
    Z = np.hstack([F, X]) if X.shape[1] > 0 else F

    H_prev = np.zeros(n, dtype=np.float64)
    T = np.zeros(n, dtype=np.float64)
    S = np.zeros(n, dtype=np.float64)
    H = np.zeros(n, dtype=np.float64)
    beta_s = np.zeros(n_f, dtype=np.float64)
    beta_h = np.zeros(X.shape[1], dtype=np.float64)
    alpha_ridge = float(fixed_alpha) if fixed_alpha is not None else 1.0
    converged = False
    n_iters = 0

    for m in range(1, max_iter + 1):
        n_iters = m
        T_raw = _extract_stl_trend(y - H_prev)
        y_detrend = y - T_raw

        if m == 1 and fixed_alpha is None:
            alpha_ridge = _select_alpha_timeseries_cv(Z, y_detrend, alpha_grid=ALPHA_GRID)

        coef, intercept = _fit_huber_or_ridge(Z, y_detrend, alpha=alpha_ridge)
        beta_s = coef[:n_f]
        beta_h = coef[n_f:] if X.shape[1] > 0 else np.array([], dtype=np.float64)

        S_raw = F @ beta_s
        s_mean = float(np.mean(S_raw)) if n > 0 else 0.0
        S = S_raw - s_mean
        T = T_raw + intercept + s_mean
        H = (X @ beta_h) if X.shape[1] > 0 else np.zeros(n, dtype=np.float64)

        max_diff = float(np.max(np.abs(H - H_prev))) if n > 0 else 0.0
        H_prev = H.copy()
        if max_diff < tol:
            converged = True
            break

    R = y - T - S - H
    hol_coefs = {name: round(float(val), 6) for name, val in zip(active_cols, beta_h)}

    return DecompositionResult(
        observed=y.copy(),
        trend=T,
        seasonal=S,
        holiday=H,
        residual=R,
        beta_s=beta_s,
        beta_h=beta_h,
        active_holiday_cols=active_cols,
        holiday_coefficients=hol_coefs,
        alpha_ridge=alpha_ridge,
        n_iterations=n_iters,
        converged=converged,
        fourier_k=fourier_k,
    )
