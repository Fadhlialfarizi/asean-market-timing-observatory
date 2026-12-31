"""Forward 52-week dynamic Business Action Windows driven by shifted ASEAN holiday calendars.

Implements PRD Section 5.4 strictly:
- Projects seasonal + holiday index I(w) on the forward 52 ISO weeks using actual shifted holiday
  dates from config/holidays_asean.json (never static Gregorian averages).
- Circularly padded multi-peak detection via scipy.signal.find_peaks (max 2 peaks).
- Emits action_windows_mode: "single_peak" | "dual_peak" | "evergreen_no_distinct_peak".
- Generates 3 business windows per peak: launch_prep (-8..-4w), peak_surge ([2, 8]w),
  cooldown_validation ([3, 6]w), trimming prep overlap against prior peak end.
- Computes window_confidence_score in [0, 1] and label ("high" | "medium" | "low").
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Sequence

import numpy as np
from scipy.signal import find_peaks

from stats.decomposition import DecompositionResult, align_holiday_matrix
from stats.preprocess import build_fourier_features, date_to_iso_week_monday, forward_iso_weeks


def _compute_inter_year_consistency(detrended_log: np.ndarray) -> float:
    """Mean pairwise Pearson correlation across complete historical 52-week segments, clipped [0, 1]."""
    arr = np.asarray(detrended_log, dtype=np.float64)
    n = len(arr)
    n_years = n // 52
    if n_years < 2:
        return 0.5
    # Take the most recent complete 52-week blocks
    tail = arr[n - n_years * 52 :]
    blocks = [tail[i * 52 : (i + 1) * 52] for i in range(n_years)]

    corrs: list[float] = []
    for i in range(len(blocks)):
        for j in range(i + 1, len(blocks)):
            b1, b2 = blocks[i], blocks[j]
            if float(np.std(b1)) < 1e-10 or float(np.std(b2)) < 1e-10:
                continue
            r = float(np.corrcoef(b1, b2)[0, 1])
            if np.isfinite(r):
                corrs.append(r)
    if not corrs:
        return 0.5
    return float(np.clip(np.mean(corrs), 0.0, 1.0))


def _clamp_surge_bounds(
    peak_idx: int,
    start_idx: int,
    end_idx: int,
    profile: np.ndarray,
    min_len: int = 2,
    max_len: int = 8,
) -> tuple[int, int]:
    """Clamp peak_surge contiguous indices [start_idx, end_idx] (inclusive) to [min_len, max_len]."""
    n = len(profile)
    lo, hi = start_idx, end_idx

    while (hi - lo + 1) < min_len:
        left_val = profile[lo - 1] if lo > 0 else -np.inf
        right_val = profile[hi + 1] if hi + 1 < n else -np.inf
        if left_val >= right_val and lo > 0:
            lo -= 1
        elif hi + 1 < n:
            hi += 1
        elif lo > 0:
            lo -= 1
        else:
            break

    if (hi - lo + 1) > max_len:
        # Pick the best contiguous sub-window of length max_len that includes peak_idx
        best_sum = -np.inf
        best_pair = (lo, lo + max_len - 1)
        cand_lo_min = max(lo, peak_idx - max_len + 1)
        cand_lo_max = min(peak_idx, hi - max_len + 1)
        for c_lo in range(cand_lo_min, cand_lo_max + 1):
            c_hi = c_lo + max_len - 1
            s = float(np.sum(profile[c_lo : c_hi + 1]))
            if s > best_sum:
                best_sum = s
                best_pair = (c_lo, c_hi)
        lo, hi = best_pair

    return lo, hi


def _week_index_to_monday(horizon_week_starts: Sequence[date], idx: int) -> date:
    """Convert an integer offset (possibly < 0 or >= 52) relative to horizon_week_starts[0] to Monday date."""
    return horizon_week_starts[0] + timedelta(days=7 * idx)


def _format_window_span(horizon_week_starts: Sequence[date], start_idx: int, end_idx: int) -> dict[str, str]:
    mon_start = _week_index_to_monday(horizon_week_starts, start_idx)
    mon_end = _week_index_to_monday(horizon_week_starts, end_idx)
    sun_end = mon_end + timedelta(days=6)
    iso_start, _, _ = date_to_iso_week_monday(mon_start)
    iso_end, _, _ = date_to_iso_week_monday(mon_end)
    return {
        "iso_week_start": iso_start,
        "iso_week_end": iso_end,
        "date_start": mon_start.isoformat(),
        "date_end": sun_end.isoformat(),
    }


def compute_forward_seasonal_holiday_profile(
    decomp: DecompositionResult,
    last_week_start: date,
    country_code: str,
    holidays_config: dict[str, Any],
    n_weeks: int = 52,
) -> tuple[list[str], list[date], list[date], np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Project forward 52-week S_fwd, H_fwd, and combined I_fwd = S_fwd + H_fwd."""
    fwd_iso, fwd_mondays, fwd_thursdays = forward_iso_weeks(last_week_start, n_weeks=n_weeks)
    F_fwd = build_fourier_features(fwd_thursdays, k_harmonics=decomp.fourier_k)
    S_raw = F_fwd @ decomp.beta_s
    # Center using historical mean of S (already mean-centered) — center S_fwd cleanly
    S_fwd = S_raw - float(np.mean(S_raw)) if len(S_raw) else S_raw

    X_fwd = align_holiday_matrix(
        thursday_dates=fwd_thursdays,
        country_code=country_code,
        holidays_config=holidays_config,
        active_cols=decomp.active_holiday_cols,
    )
    H_fwd = (X_fwd @ decomp.beta_h) if X_fwd.shape[1] > 0 else np.zeros(n_weeks, dtype=np.float64)
    I_fwd = S_fwd + H_fwd
    return fwd_iso, fwd_mondays, fwd_thursdays, S_fwd, H_fwd, I_fwd, X_fwd


def build_action_windows(
    decomp: DecompositionResult,
    last_week_start: date,
    country_code: str,
    holidays_config: dict[str, Any],
    f_seasonal_holiday: float,
    eligibility_status: str = "full_analytics",
) -> dict[str, Any] | None:
    """Compute forward 52-week dynamic Action Windows (PRD Section 5.4).

    Returns None for macro_only_sparse or seasonal_only with F_{S+H} < 0.25.
    """
    if eligibility_status == "macro_only_sparse":
        return None
    if eligibility_status == "seasonal_only" and f_seasonal_holiday < 0.25:
        return None

    fwd_iso, fwd_mondays, _, S_fwd, H_fwd, I_fwd, X_fwd = compute_forward_seasonal_holiday_profile(
        decomp=decomp,
        last_week_start=last_week_start,
        country_code=country_code,
        holidays_config=holidays_config,
        n_weeks=52,
    )

    n = len(I_fwd)
    i_med = float(np.median(I_fwd))
    lift = np.expm1(np.clip(I_fwd - i_med, -20.0, 20.0))

    # Circularly padded multi-peak detection
    pad = 12
    i_pad = np.concatenate([I_fwd[-pad:], I_fwd, I_fwd[:pad]])
    span = float(np.max(I_fwd) - np.min(I_fwd))
    prom_thresh = max(0.08, 0.25 * span)
    raw_peaks, _ = find_peaks(i_pad, distance=8, prominence=prom_thresh)

    # Map back to [0, 51] and filter by Lift >= 0.08
    candidates: list[int] = []
    for p in raw_peaks:
        idx = int(p) - pad
        if 0 <= idx < n and float(lift[idx]) >= 0.08:
            candidates.append(idx)

    # Sort descending by Lift and enforce circular distance >= 8 weeks
    candidates.sort(key=lambda idx: float(lift[idx]), reverse=True)
    selected_peaks: list[int] = []
    for idx in candidates:
        if all(min((idx - s) % n, (s - idx) % n) >= 8 for s in selected_peaks):
            if not selected_peaks:
                selected_peaks.append(idx)
            elif len(selected_peaks) == 1:
                p1_lift = float(lift[selected_peaks[0]])
                if float(lift[idx]) >= max(0.10, 0.60 * p1_lift):
                    selected_peaks.append(idx)
                    break

    if not selected_peaks:
        return {
            "horizon_start_week": fwd_iso[0],
            "horizon_end_week": fwd_iso[-1],
            "action_windows_mode": "evergreen_no_distinct_peak",
            "windows": [],
        }

    mode = "single_peak" if len(selected_peaks) == 1 else "dual_peak"
    # Assign rank by Lift (1 = primary, 2 = secondary), then process chronologically for overlap trimming
    peak_rank_map = {p: rank + 1 for rank, p in enumerate(selected_peaks)}
    chronological_peaks = sorted(selected_peaks)

    inter_year_consistency = _compute_inter_year_consistency(decomp.observed - decomp.trend)

    windows_out: list[dict[str, Any]] = []
    prev_peak_end_idx: int | None = None

    for p_idx in chronological_peaks:
        rank = peak_rank_map[p_idx]
        amp = float(I_fwd[p_idx] - i_med)
        peak_lift = float(lift[p_idx])

        # 1. Peak Surge Window: contiguous around p_idx where I(w) >= I_med + 0.60 * A_p, clamped [2, 8]
        surge_thresh = i_med + 0.60 * amp
        lo = p_idx
        while lo > 0 and float(I_fwd[lo - 1]) >= surge_thresh:
            lo -= 1
        hi = p_idx
        while hi + 1 < n and float(I_fwd[hi + 1]) >= surge_thresh:
            hi += 1
        surge_lo, surge_hi = _clamp_surge_bounds(p_idx, lo, hi, I_fwd, min_len=2, max_len=8)

        # Identify top contributing drivers inside [surge_lo, surge_hi]
        driver_scores: list[tuple[str, float]] = []
        if X_fwd.shape[1] > 0:
            for j, col_name in enumerate(decomp.active_holiday_cols):
                contrib = float(np.mean(X_fwd[surge_lo : surge_hi + 1, j]) * decomp.beta_h[j])
                if contrib > 0.01:
                    driver_scores.append((col_name, contrib))
        driver_scores.sort(key=lambda kv: kv[1], reverse=True)
        drivers = [k for k, _ in driver_scores[:3]]
        if not drivers or float(np.mean(S_fwd[surge_lo : surge_hi + 1])) > 0.05:
            if not drivers:
                drivers.append("solar_seasonal_cycle")

        # Window confidence score & label
        conf_score = float(
            np.clip(
                0.50 * f_seasonal_holiday
                + 0.30 * min(1.0, peak_lift / 0.30)
                + 0.20 * inter_year_consistency,
                0.0,
                1.0,
            )
        )
        if eligibility_status == "seasonal_only":
            conf_label = "low"
        elif conf_score >= 0.65:
            conf_label = "high"
        elif conf_score >= 0.40:
            conf_label = "medium"
        else:
            conf_label = "low"

        # 2. Launch / Prep Window: [surge_lo - 8, surge_lo - 4], trimmed if overlapping prior peak
        prep_lo = surge_lo - 8
        prep_hi = surge_lo - 4
        if prev_peak_end_idx is not None and prep_lo <= prev_peak_end_idx:
            prep_lo = prev_peak_end_idx + 1
            if prep_lo > prep_hi:
                prep_hi = prep_lo

        # 3. Cool-Down / Validation Window: surge_hi + 1 until I(w) <= I_med + 0.15 * A_p, clamped [3, 6]
        cool_thresh = i_med + 0.15 * amp
        cool_lo = surge_hi + 1
        cool_len = 0
        while cool_len < 6:
            check_idx = (cool_lo + cool_len) % n
            cool_len += 1
            if cool_len >= 3 and float(I_fwd[check_idx]) <= cool_thresh:
                break
        cool_len = max(3, min(6, cool_len))
        cool_hi = cool_lo + cool_len - 1

        prev_peak_end_idx = surge_hi

        common_meta = {
            "peak_rank": int(rank),
            "expected_lift_pct": round(peak_lift * 100.0, 2),
            "driver_tags": drivers,
            "window_confidence_score": round(conf_score, 4),
            "window_confidence_label": conf_label,
        }

        windows_out.append(
            {
                "window_type": "launch_prep",
                **_format_window_span(fwd_mondays, prep_lo, prep_hi),
                **common_meta,
            }
        )
        windows_out.append(
            {
                "window_type": "peak_surge",
                **_format_window_span(fwd_mondays, surge_lo, surge_hi),
                **common_meta,
            }
        )
        windows_out.append(
            {
                "window_type": "cooldown_validation",
                **_format_window_span(fwd_mondays, cool_lo, cool_hi),
                **common_meta,
            }
        )

    return {
        "horizon_start_week": fwd_iso[0],
        "horizon_end_week": fwd_iso[-1],
        "action_windows_mode": mode,
        "windows": windows_out,
    }
