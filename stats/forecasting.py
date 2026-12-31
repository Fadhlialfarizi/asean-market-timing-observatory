"""26-week forecasting with strict anti-leakage rolling-origin CV and horizon-bucketed Conformal intervals.

Implements PRD Section 5.6 strictly:
- Horizon H = 26 weeks on log1p scale; separate h1_13 & h1_26 evaluation on original [0, 100] scale.
- Mandatory baseline: seasonal_naive (with W53 fallback 0.5 * (S(52) + S(1))).
- 3 lightweight candidate models:
  1. dhr_ridge_holiday (damped local trend + Fourier K=4 + moving holidays + AR(p in {1,2}) residual)
  2. holiday_theta (subtract train H_t -> ThetaModel(period=52, deseasonalize=True) -> add future H_{T+h})
  3. arimax_fourier_holiday (non-seasonal ARIMA(p,d,q) via AICc on [F_t, X_t], seasonal_order=(0,0,0,0))
- Strict anti-leakage invariant: at every cutoff T_j, raw_values[:T_j] is sliced FIRST;
  imputation, STL, beta_S, beta_H, alpha, and ARIMA order use ONLY t < T_j.
- Honesty gate: beat_baseline=True iff MASE_26w < 1.0 AND RelMAE_26w < 0.98.
  Otherwise predictability_flag="low_predictability_fallback" and fallback to
  seasonal_naive_holiday_adjusted on log1p iff its 26w CV MASE < seasonal_naive 26w CV MASE,
  else raw seasonal_naive (beat_baseline stays False).
- Horizon-bucketed (h1_4, h5_13, h14_26) finite-sample Conformal intervals (80% & 95%)
  with empirical coverage tracking and calibration_warning.
"""

from __future__ import annotations

import math
import warnings
from datetime import date
from typing import Any, Sequence

import numpy as np
from sklearn.linear_model import Ridge
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.forecasting.theta import ThetaModel

from stats.decomposition import align_holiday_matrix, build_holiday_regressors, decompose_series, prune_sparse_holiday_columns
from stats.preprocess import build_fourier_features, forward_iso_weeks, impute_series_log1p, inverse_expm1

HORIZON_WEEKS = 26
CANDIDATE_MODELS = ("dhr_ridge_holiday", "holiday_theta", "arimax_fourier_holiday")
BUCKETS = {
    "h1_4": (0, 4),
    "h5_13": (4, 13),
    "h14_26": (13, 26),
}


def _seasonal_naive_log1p(
    y_log_train: np.ndarray,
    train_week_starts: Sequence[date],
    fwd_week_starts: Sequence[date],
    horizon: int = HORIZON_WEEKS,
) -> np.ndarray:
    """Seasonal naive on log1p scale with W53 fallback 0.5 * (S(52) + S(1))."""
    n = len(y_log_train)
    preds = np.empty(horizon, dtype=np.float64)

    # Precompute latest available value by ISO week number for W53 fallback
    last_by_wk: dict[int, float] = {}
    for d, v in zip(train_week_starts, y_log_train):
        last_by_wk[d.isocalendar()[1]] = float(v)

    for h in range(horizon):
        wk_num = fwd_week_starts[h].isocalendar()[1]
        lag_idx = n + h - 52
        if wk_num == 53 and (lag_idx < 0 or lag_idx >= n or train_week_starts[lag_idx].isocalendar()[1] != 53):
            w52 = last_by_wk.get(52, float(y_log_train[-1]))
            w1 = last_by_wk.get(1, float(y_log_train[-1]))
            preds[h] = 0.5 * (w52 + w1)
        elif 0 <= lag_idx < n:
            preds[h] = float(y_log_train[lag_idx])
        else:
            preds[h] = last_by_wk.get(wk_num, float(y_log_train[-1]))
    return preds


def _fit_ar_residual_forecast(resid: np.ndarray, horizon: int) -> np.ndarray:
    """Fit AR(p in {1, 2}) on training residual by BIC and forecast horizon steps."""
    r = np.asarray(resid, dtype=np.float64)
    n = len(r)
    if n < 20 or float(np.std(r)) < 1e-10:
        return np.zeros(horizon, dtype=np.float64)

    best_bic = float("inf")
    best_phi = np.array([0.0], dtype=np.float64)
    best_p = 1
    for p in (1, 2):
        target = r[p:]
        X = np.column_stack([r[p - lag : n - lag] for lag in range(1, p + 1)])
        phi, _, _, _ = np.linalg.lstsq(X, target, rcond=None)
        # Ensure stationarity (sum of abs roots / coefficients < 0.95)
        if float(np.sum(np.abs(phi))) >= 0.95:
            phi = phi * (0.90 / float(np.sum(np.abs(phi))))
        err = target - X @ phi
        sigma2 = max(float(np.mean(err ** 2)), 1e-12)
        bic = len(target) * np.log(sigma2) + p * np.log(len(target))
        if bic < best_bic:
            best_bic = bic
            best_phi = phi
            best_p = p

    buf = list(r[-best_p:])
    out = np.empty(horizon, dtype=np.float64)
    for h in range(horizon):
        val = 0.0
        for lag in range(1, best_p + 1):
            val += float(best_phi[lag - 1]) * float(buf[-lag])
        out[h] = val
        buf.append(val)
    return out


def _predict_dhr_ridge_holiday(
    y_log_train: np.ndarray,
    train_thursdays: Sequence[date],
    fwd_thursdays: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    decomp: Any | None = None,
) -> np.ndarray:
    """Candidate 1: damped local trend + Fourier K=4 + moving holidays + AR(p in {1,2}) residual."""
    horizon = len(fwd_thursdays)
    if decomp is None:
        decomp = decompose_series(
            y_log=y_log_train,
            thursday_dates=train_thursdays,
            country_code=country_code,
            holidays_config=holidays_config,
        )

    # Damped local linear trend from last 26 weeks of T_train
    T_tr = decomp.trend
    lookback = min(26, len(T_tr))
    if lookback >= 4:
        t_x = np.arange(lookback, dtype=np.float64)
        slope = float(np.polyfit(t_x, T_tr[-lookback:], 1)[0])
        # Clip slope conservatively on log1p scale (~max 50% annualized drift)
        slope = float(np.clip(slope, -0.012, 0.012))
    else:
        slope = 0.0

    phi_damp = 0.85
    damp_cum = np.cumsum([phi_damp ** h for h in range(1, horizon + 1)])
    T_fwd = float(T_tr[-1]) + slope * damp_cum

    F_fwd = build_fourier_features(fwd_thursdays, k_harmonics=decomp.fourier_k)
    S_fwd = F_fwd @ decomp.beta_s - float(np.mean(build_fourier_features(train_thursdays, k_harmonics=decomp.fourier_k) @ decomp.beta_s))

    X_fwd = align_holiday_matrix(fwd_thursdays, country_code, holidays_config, decomp.active_holiday_cols)
    H_fwd = (X_fwd @ decomp.beta_h) if X_fwd.shape[1] > 0 else np.zeros(horizon, dtype=np.float64)

    R_fwd = _fit_ar_residual_forecast(decomp.residual, horizon=horizon)
    return T_fwd + S_fwd + H_fwd + R_fwd


def _predict_holiday_theta(
    y_log_train: np.ndarray,
    train_thursdays: Sequence[date],
    fwd_thursdays: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    decomp: Any | None = None,
) -> np.ndarray:
    """Candidate 2: subtract training H_t -> ThetaModel(period=52, deseasonalize=True) -> add H_{T+h}."""
    horizon = len(fwd_thursdays)
    if decomp is None:
        decomp = decompose_series(
            y_log=y_log_train,
            thursday_dates=train_thursdays,
            country_code=country_code,
            holidays_config=holidays_config,
        )

    y_no_hol = y_log_train - decomp.holiday
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            tm = ThetaModel(y_no_hol, period=52, deseasonalize=True, method="additive").fit()
            theta_fwd = np.asarray(tm.forecast(horizon), dtype=np.float64)
            if not np.all(np.isfinite(theta_fwd)):
                raise ValueError("Non-finite Theta forecast")
    except Exception:
        # Clean fallback if degenerate series causes ThetaModel error
        theta_fwd = np.full(horizon, float(np.mean(y_no_hol[-52:])), dtype=np.float64)

    X_fwd = align_holiday_matrix(fwd_thursdays, country_code, holidays_config, decomp.active_holiday_cols)
    H_fwd = (X_fwd @ decomp.beta_h) if X_fwd.shape[1] > 0 else np.zeros(horizon, dtype=np.float64)
    return theta_fwd + H_fwd


def _predict_arimax_fourier_holiday(
    y_log_train: np.ndarray,
    train_thursdays: Sequence[date],
    fwd_thursdays: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    fixed_order: tuple[int, int, int] | None = None,
) -> tuple[np.ndarray, tuple[int, int, int]]:
    """Candidate 3: Dynamic Regression with non-seasonal ARIMA(p,d,q) errors on [F_t, X_t].

    Fits L2-regularized regression on exogenous [F_t, X_t] strictly inside the training fold,
    then selects non-seasonal ARIMA(p,d,q) (p in {0,1,2}, d in {0,1}, q in {0,1},
    seasonal_order=(0,0,0,0)) via AICc on the regression error series. Keeps runtime < 80ms/fold
    so 176+ series execute well within the 3-minute CI budget while preventing collinearity blowup.
    """
    horizon = len(fwd_thursdays)
    n = len(y_log_train)

    F_tr = build_fourier_features(train_thursdays, k_harmonics=4)
    F_fwd = build_fourier_features(fwd_thursdays, k_harmonics=4)
    X_raw, raw_names = build_holiday_regressors(train_thursdays, country_code, holidays_config, include_optional=True)
    X_tr, active_cols = prune_sparse_holiday_columns(X_raw, raw_names, min_active=2)
    X_fwd = align_holiday_matrix(fwd_thursdays, country_code, holidays_config, active_cols)

    exog_tr = np.hstack([F_tr, X_tr]) if X_tr.shape[1] > 0 else F_tr
    exog_fwd = np.hstack([F_fwd, X_fwd]) if X_fwd.shape[1] > 0 else F_fwd

    reg = Ridge(alpha=1.0)
    reg.fit(exog_tr, y_log_train)
    exog_fit = reg.predict(exog_tr)
    exog_fc = reg.predict(exog_fwd)
    eta_tr = y_log_train - exog_fit

    orders = (
        [fixed_order]
        if fixed_order is not None
        else [(p, d, q) for p in (0, 1, 2) for d in (0, 1) for q in (0, 1)]
    )

    best_aicc = float("inf")
    best_eta_pred: np.ndarray | None = None
    best_order = (1, 0, 0)

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        for order in orders:
            try:
                model = ARIMA(
                    eta_tr,
                    order=order,
                    seasonal_order=(0, 0, 0, 0),
                    enforce_stationarity=True,
                    enforce_invertibility=True,
                )
                fit_method = "innovations_mle" if order[1] == 0 else "statespace"
                if fit_method == "innovations_mle":
                    res = model.fit(method="innovations_mle")
                else:
                    res = model.fit(method_kwargs={"maxiter": 25})
                k_params = len(res.params) + exog_tr.shape[1]
                denom = max(n - k_params - 1, 1)
                aicc = float(res.aic) + (2.0 * k_params * (k_params + 1)) / denom
                pred_eta = np.asarray(res.forecast(steps=horizon), dtype=np.float64)
                if np.isfinite(aicc) and np.all(np.isfinite(pred_eta)) and aicc < best_aicc:
                    best_aicc = aicc
                    best_eta_pred = pred_eta
                    best_order = order
            except Exception:
                continue

    if best_eta_pred is None:
        best_eta_pred = np.zeros(horizon, dtype=np.float64)

    return exog_fc + best_eta_pred, best_order


def _predict_seasonal_naive_holiday_adjusted(
    y_log_train: np.ndarray,
    train_week_starts: Sequence[date],
    train_thursdays: Sequence[date],
    fwd_week_starts: Sequence[date],
    fwd_thursdays: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    decomp: Any | None = None,
) -> np.ndarray:
    """PRD §5.6 exact fallback on log1p scale:
    Y_hat_{T+h|T} = (Y_{T+h-52} - H_hat_{T+h-52}) + H_hat_{T+h} using H_hat fitted on train fold.
    """
    horizon = len(fwd_thursdays)
    if decomp is None:
        decomp = decompose_series(
            y_log=y_log_train,
            thursday_dates=train_thursdays,
            country_code=country_code,
            holidays_config=holidays_config,
        )

    y_dehol = y_log_train - decomp.holiday
    base_dehol = _seasonal_naive_log1p(y_dehol, train_week_starts, fwd_week_starts, horizon=horizon)
    X_fwd = align_holiday_matrix(fwd_thursdays, country_code, holidays_config, decomp.active_holiday_cols)
    H_fwd = (X_fwd @ decomp.beta_h) if X_fwd.shape[1] > 0 else np.zeros(horizon, dtype=np.float64)
    return base_dehol + H_fwd


def fit_predict_origin(
    raw_train: np.ndarray,
    train_week_starts: Sequence[date],
    train_thursdays: Sequence[date],
    fwd_week_starts: Sequence[date],
    fwd_thursdays: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    model_name: str,
    arimax_fixed_order: tuple[int, int, int] | None = None,
    decomp_max_iter: int = 5,
) -> tuple[np.ndarray, dict[str, Any]]:
    """STRICTLY CAUSAL single-origin fit & forecast (zero future access by construction).

    Takes ONLY raw_train (0..T_j-1) and deterministic future calendar dates.
    Returns (y_hat_log1p, metadata).
    """
    y_log_tr, _, _ = impute_series_log1p(raw_train, week_start_dates=train_week_starts, max_gap=4)

    if model_name == "seasonal_naive":
        pred = _seasonal_naive_log1p(y_log_tr, train_week_starts, fwd_week_starts, horizon=len(fwd_thursdays))
        return pred, {}

    if model_name == "arimax_fourier_holiday":
        pred, best_order = _predict_arimax_fourier_holiday(
            y_log_tr, train_thursdays, fwd_thursdays, country_code, holidays_config, fixed_order=arimax_fixed_order
        )
        return pred, {"arimax_order": best_order}

    # Decompose strictly inside training fold
    decomp = decompose_series(
        y_log=y_log_tr,
        thursday_dates=train_thursdays,
        country_code=country_code,
        holidays_config=holidays_config,
        max_iter=decomp_max_iter,
    )
    meta = {
        "beta_s": decomp.beta_s.copy(),
        "beta_h": decomp.beta_h.copy(),
        "trend_end": float(decomp.trend[-1]),
        "alpha_ridge": decomp.alpha_ridge,
    }

    if model_name == "dhr_ridge_holiday":
        pred = _predict_dhr_ridge_holiday(y_log_tr, train_thursdays, fwd_thursdays, country_code, holidays_config, decomp=decomp)
        return pred, meta
    if model_name == "holiday_theta":
        pred = _predict_holiday_theta(y_log_tr, train_thursdays, fwd_thursdays, country_code, holidays_config, decomp=decomp)
        return pred, meta
    if model_name == "seasonal_naive_holiday_adjusted":
        pred = _predict_seasonal_naive_holiday_adjusted(
            y_log_tr, train_week_starts, train_thursdays, fwd_week_starts, fwd_thursdays, country_code, holidays_config, decomp=decomp
        )
        return pred, meta

    raise ValueError(f"Unknown model_name: {model_name}")


def compute_metrics_original_scale(
    y_true_list: Sequence[np.ndarray],
    y_pred_list: Sequence[np.ndarray],
    y_snaive_list: Sequence[np.ndarray],
    in_sample_scales: Sequence[float],
    max_h: int,
) -> dict[str, float]:
    """Compute MASE, RMSE, zero-safe sMAPE, RelMAE, Skill Score on original [0, 100] scale."""
    yt = np.concatenate([arr[:max_h] for arr in y_true_list])
    yp = np.concatenate([arr[:max_h] for arr in y_pred_list])
    ys = np.concatenate([arr[:max_h] for arr in y_snaive_list])

    mask = np.isfinite(yt) & np.isfinite(yp) & np.isfinite(ys)
    yt, yp, ys = yt[mask], yp[mask], ys[mask]
    if len(yt) == 0:
        return {"mase": 999.0, "rmse": 999.0, "smape": 200.0, "rel_mae": 999.0, "skill_score": -999.0}

    mae = float(np.mean(np.abs(yt - yp)))
    rmse = float(np.sqrt(np.mean((yt - yp) ** 2)))
    smape = float(200.0 * np.mean(np.abs(yt - yp) / (np.abs(yt) + np.abs(yp) + 1e-6)))

    mae_snaive = float(np.mean(np.abs(yt - ys)))
    rmse_snaive = float(np.sqrt(np.mean((yt - ys) ** 2)))

    mean_scale = float(np.mean(in_sample_scales)) if in_sample_scales else mae_snaive
    mase = mae / max(mean_scale, 1e-6)
    rel_mae = mae / max(mae_snaive, 1e-6)
    skill = 1.0 - (rmse / max(rmse_snaive, 1e-6))

    return {
        "mase": round(mase, 4),
        "rmse": round(rmse, 4),
        "smape": round(smape, 4),
        "rel_mae": round(rel_mae, 4),
        "skill_score": round(skill, 4),
    }


def _finite_sample_conformal_quantile(scores: np.ndarray, level: float) -> float:
    """Finite-sample conformal quantile: ceil((n + 1) * (1 - alpha)) / n."""
    arr = np.asarray(scores, dtype=np.float64)
    arr = arr[np.isfinite(arr)]
    n = len(arr)
    if n == 0:
        return 0.25 if level < 0.90 else 0.45
    p = min(1.0, math.ceil((n + 1) * level) / n)
    return float(np.quantile(arr, p, method="higher"))


def _calibrate_conformal_intervals(
    raw_values: np.ndarray,
    week_starts: Sequence[date],
    thursdays: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
    selected_model: str,
    arimax_order: tuple[int, int, int] | None = None,
) -> tuple[dict[str, float], dict[str, float], dict[str, Any]]:
    """Collect out-of-sample log1p absolute residuals across ~20 causal origins (step=4w)
    and compute horizon-bucketed (h1_4, h5_13, h14_26) conformal quantiles + empirical coverage."""
    n = len(raw_values)
    t_max = n - HORIZON_WEEKS
    t_min = max(104, t_max - 19 * 4)
    origins = list(range(t_min, t_max + 1, 4))
    if not origins:
        origins = [max(52, t_max)]

    # Store per-origin bucket residuals so we can measure leave-one-origin-out empirical coverage honestly
    origin_bucket_resids: dict[str, list[np.ndarray]] = {b: [] for b in BUCKETS}

    for t_j in origins:
        raw_tr = raw_values[:t_j]
        ws_tr = week_starts[:t_j]
        th_tr = thursdays[:t_j]
        ws_fwd = week_starts[t_j : t_j + HORIZON_WEEKS]
        th_fwd = thursdays[t_j : t_j + HORIZON_WEEKS]
        raw_true = raw_values[t_j : t_j + HORIZON_WEEKS]
        y_log_true = np.where(np.isfinite(raw_true), np.log1p(np.maximum(raw_true, 0.0)), np.nan)

        y_hat_log, _ = fit_predict_origin(
            raw_train=raw_tr,
            train_week_starts=ws_tr,
            train_thursdays=th_tr,
            fwd_week_starts=ws_fwd,
            fwd_thursdays=th_fwd,
            country_code=country_code,
            holidays_config=holidays_config,
            model_name=selected_model,
            arimax_fixed_order=arimax_order,
            decomp_max_iter=2,
        )
        abs_err = np.abs(y_log_true - y_hat_log)
        for b_name, (lo, hi) in BUCKETS.items():
            seg = abs_err[lo:hi]
            seg = seg[np.isfinite(seg)]
            if len(seg) > 0:
                origin_bucket_resids[b_name].append(seg)

    q80: dict[str, float] = {}
    q95: dict[str, float] = {}
    cov80: dict[str, float] = {}
    cov95: dict[str, float] = {}

    for b_name in BUCKETS:
        blocks = origin_bucket_resids[b_name]
        all_scores = np.concatenate(blocks) if blocks else np.array([], dtype=np.float64)
        q80[b_name] = _finite_sample_conformal_quantile(all_scores, 0.80)
        q95[b_name] = _finite_sample_conformal_quantile(all_scores, 0.95)

        # Leave-one-origin-out empirical coverage across calibration origins
        if len(blocks) >= 2:
            hits80, hits95, total = 0, 0, 0
            for idx_out, held in enumerate(blocks):
                cal = np.concatenate([blk for j, blk in enumerate(blocks) if j != idx_out])
                q80_loo = _finite_sample_conformal_quantile(cal, 0.80)
                q95_loo = _finite_sample_conformal_quantile(cal, 0.95)
                hits80 += int(np.sum(held <= q80_loo + 1e-12))
                hits95 += int(np.sum(held <= q95_loo + 1e-12))
                total += len(held)
            cov80[b_name] = round(hits80 / max(total, 1), 4)
            cov95[b_name] = round(hits95 / max(total, 1), 4)
        elif len(all_scores) > 0:
            cov80[b_name] = round(float(np.mean(all_scores <= q80[b_name] + 1e-12)), 4)
            cov95[b_name] = round(float(np.mean(all_scores <= q95[b_name] + 1e-12)), 4)
        else:
            cov80[b_name] = 0.0
            cov95[b_name] = 0.0

    cal_warn = bool(
        any(v < 0.68 or v > 0.92 for v in cov80.values())
        or any(v < 0.85 or v > 1.00 for v in cov95.values())
    )
    calibration_meta = {
        "empirical_coverage_80_by_bucket": cov80,
        "empirical_coverage_95_by_bucket": cov95,
        "calibration_warning": cal_warn,
    }
    return q80, q95, calibration_meta


def _bucket_for_step(step_zero_based: int) -> str:
    if step_zero_based < 4:
        return "h1_4"
    if step_zero_based < 13:
        return "h5_13"
    return "h14_26"


def run_forecast_pipeline(
    raw_values: np.ndarray,
    week_starts: Sequence[date],
    thursdays: Sequence[date],
    country_code: str,
    holidays_config: dict[str, Any],
) -> dict[str, Any]:
    """Run full rolling-origin CV, honesty gate, conformal calibration, and 26-week forecast."""
    raw = np.asarray(raw_values, dtype=np.float64)
    n = len(raw)

    # Rolling-origin CV origins (PRD §5.6): T_min = max(104, N - 104) to T_max = N - 26, step = 13
    t_max = n - HORIZON_WEEKS
    t_min = max(104, n - 104)
    origins = list(range(t_min, t_max + 1, 13))
    if not origins:
        origins = [max(52, t_max)]

    model_names_cv = (
        "seasonal_naive",
        "seasonal_naive_holiday_adjusted",
        "dhr_ridge_holiday",
        "holiday_theta",
        "arimax_fourier_holiday",
    )
    preds_by_model: dict[str, list[np.ndarray]] = {m: [] for m in model_names_cv}
    y_true_folds: list[np.ndarray] = []
    in_sample_scales: list[float] = []
    arimax_orders_seen: list[tuple[int, int, int]] = []

    for t_j in origins:
        raw_tr = raw[:t_j]
        ws_tr = week_starts[:t_j]
        th_tr = thursdays[:t_j]
        ws_fwd = week_starts[t_j : t_j + HORIZON_WEEKS]
        th_fwd = thursdays[t_j : t_j + HORIZON_WEEKS]
        raw_true = raw[t_j : t_j + HORIZON_WEEKS]
        y_true_folds.append(raw_true)

        # In-sample seasonal naive scale on raw_tr (original scale, strictly inside fold!)
        if len(raw_tr) > 52:
            diffs = np.abs(raw_tr[52:] - raw_tr[:-52])
            diffs = diffs[np.isfinite(diffs)]
            scale = float(np.mean(diffs)) if len(diffs) > 0 else 1.0
        else:
            scale = 1.0
        in_sample_scales.append(max(scale, 1e-6))

        # Impute & decompose ONCE per fold for decomposition-based models (still strictly on raw_tr!)
        y_log_tr, _, _ = impute_series_log1p(raw_tr, week_start_dates=ws_tr, max_gap=4)
        decomp_tr = decompose_series(
            y_log=y_log_tr,
            thursday_dates=th_tr,
            country_code=country_code,
            holidays_config=holidays_config,
        )

        # Baseline
        sn_log = _seasonal_naive_log1p(y_log_tr, ws_tr, ws_fwd, horizon=HORIZON_WEEKS)
        preds_by_model["seasonal_naive"].append(inverse_expm1(sn_log))

        # Fallback candidate: seasonal_naive_holiday_adjusted
        snh_log = _predict_seasonal_naive_holiday_adjusted(
            y_log_tr, ws_tr, th_tr, ws_fwd, th_fwd, country_code, holidays_config, decomp=decomp_tr
        )
        preds_by_model["seasonal_naive_holiday_adjusted"].append(inverse_expm1(snh_log))

        # Candidate 1: dhr_ridge_holiday
        dhr_log = _predict_dhr_ridge_holiday(
            y_log_tr, th_tr, th_fwd, country_code, holidays_config, decomp=decomp_tr
        )
        preds_by_model["dhr_ridge_holiday"].append(inverse_expm1(dhr_log))

        # Candidate 2: holiday_theta
        theta_log = _predict_holiday_theta(
            y_log_tr, th_tr, th_fwd, country_code, holidays_config, decomp=decomp_tr
        )
        preds_by_model["holiday_theta"].append(inverse_expm1(theta_log))

        # Candidate 3: arimax_fourier_holiday
        arimax_log, arimax_ord = _predict_arimax_fourier_holiday(
            y_log_tr, th_tr, th_fwd, country_code, holidays_config
        )
        arimax_orders_seen.append(arimax_ord)
        preds_by_model["arimax_fourier_holiday"].append(inverse_expm1(arimax_log))

    # Evaluate all models on original [0, 100] scale
    metrics_by_model: dict[str, dict[str, dict[str, float]]] = {}
    snaive_folds = preds_by_model["seasonal_naive"]
    for m_name in model_names_cv:
        metrics_by_model[m_name] = {
            "h1_13": compute_metrics_original_scale(
                y_true_folds, preds_by_model[m_name], snaive_folds, in_sample_scales, max_h=13
            ),
            "h1_26": compute_metrics_original_scale(
                y_true_folds, preds_by_model[m_name], snaive_folds, in_sample_scales, max_h=26
            ),
        }

    # Choose best among the 3 lightweight candidate models by 26w MASE
    best_cand = min(CANDIDATE_MODELS, key=lambda m: metrics_by_model[m]["h1_26"]["mase"])
    best_mase_26 = metrics_by_model[best_cand]["h1_26"]["mase"]
    best_rel_mae_26 = metrics_by_model[best_cand]["h1_26"]["rel_mae"]

    # Honesty Gate (PRD §5.6)
    beat_baseline = bool(best_mase_26 < 1.0 and best_rel_mae_26 < 0.98)
    if beat_baseline:
        selected_model = best_cand
        predictability_flag = "predictable_beats_baseline"
    else:
        predictability_flag = "low_predictability_fallback"
        snh_mase = metrics_by_model["seasonal_naive_holiday_adjusted"]["h1_26"]["mase"]
        sn_mase = metrics_by_model["seasonal_naive"]["h1_26"]["mase"]
        if snh_mase < sn_mase:
            selected_model = "seasonal_naive_holiday_adjusted"
        else:
            selected_model = "seasonal_naive"

    # Most common ARIMAX order if ARIMAX won (to keep conformal calibration fast & deterministic)
    arimax_order_for_cal: tuple[int, int, int] | None = None
    if selected_model == "arimax_fourier_holiday" and arimax_orders_seen:
        arimax_order_for_cal = max(set(arimax_orders_seen), key=arimax_orders_seen.count)

    # Calibrate Conformal Prediction intervals (80% & 95%) per horizon bucket
    q80, q95, cal_meta = _calibrate_conformal_intervals(
        raw_values=raw,
        week_starts=week_starts,
        thursdays=thursdays,
        country_code=country_code,
        holidays_config=holidays_config,
        selected_model=selected_model,
        arimax_order=arimax_order_for_cal,
    )

    # Final 26-week out-of-sample forecast from full history 0..N-1
    fwd_iso, fwd_mondays, fwd_thursdays = forward_iso_weeks(week_starts[-1], n_weeks=HORIZON_WEEKS)
    final_log, _ = fit_predict_origin(
        raw_train=raw,
        train_week_starts=week_starts,
        train_thursdays=thursdays,
        fwd_week_starts=fwd_mondays,
        fwd_thursdays=fwd_thursdays,
        country_code=country_code,
        holidays_config=holidays_config,
        model_name=selected_model,
        arimax_fixed_order=arimax_order_for_cal,
    )

    series_out: list[dict[str, Any]] = []
    for h in range(HORIZON_WEEKS):
        b_name = _bucket_for_step(h)
        y_hat = float(final_log[h])
        pt = float(inverse_expm1(np.array([y_hat]))[0])
        lo80 = float(inverse_expm1(np.array([y_hat - q80[b_name]]))[0])
        hi80 = float(inverse_expm1(np.array([y_hat + q80[b_name]]))[0])
        lo95 = float(inverse_expm1(np.array([y_hat - q95[b_name]]))[0])
        hi95 = float(inverse_expm1(np.array([y_hat + q95[b_name]]))[0])

        series_out.append(
            {
                "iso_week": fwd_iso[h],
                "week_start_date": fwd_mondays[h].isoformat(),
                "point": round(pt, 3),
                "lo_80": round(lo80, 3),
                "hi_80": round(hi80, 3),
                "lo_95": round(lo95, 3),
                "hi_95": round(hi95, 3),
                "exceeds_historical_peak_flag": bool(pt > 100.0),
            }
        )

    return {
        "horizon_weeks": HORIZON_WEEKS,
        "selected_model": selected_model,
        "beat_baseline": beat_baseline,
        "predictability_flag": predictability_flag,
        "cv_metrics": metrics_by_model[selected_model],
        "conformal_calibration": cal_meta,
        "series": series_out,
    }
