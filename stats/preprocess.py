"""Deterministic preprocessing, ISO-8601 canonicalization, solar phase, and leak-free imputation.

Implements PRD Section 5.1.A strictly:
- "<1" -> 0.5, "0" -> 0.0, missing/invalid -> NaN
- Monotonic 7-day ISO-8601 weekly grid retaining leap week W53
- Continuous solar phase phi_t = (doy(d_t) - 1) / 365.2425 in [0, 1)
- Leak-free in-fold imputation on log1p scale (1-2w linear; 3-4w/3-6w Y_{t-52} w/ in-fold median fallback)
- Zero blind winsorization
- log1p forward transform and max(0, expm1(.)) inverse transform without capping at 100
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Iterable, Sequence

import numpy as np


@dataclass(frozen=True)
class CanonicalWeeklySeries:
    """Canonical monotonic 7-day ISO-8601 weekly grid."""

    iso_weeks: list[str]
    week_start_dates: list[date]
    thursday_dates: list[date]
    raw_values: np.ndarray  # float64 with NaN for missing weeks; "<1" -> 0.5, "0" -> 0.0

    @property
    def n_total(self) -> int:
        return len(self.iso_weeks)

    @property
    def data_through_date(self) -> str | None:
        if not self.week_start_dates:
            return None
        # End of the last ISO week (Sunday) or week_start_date; use week_start_date ISO string
        # Find last finite observation date if available
        valid_idx = np.where(np.isfinite(self.raw_values))[0]
        if len(valid_idx) == 0:
            return self.week_start_dates[-1].isoformat()
        return self.week_start_dates[int(valid_idx[-1])].isoformat()


def parse_trends_value(val: Any) -> float:
    """Parse a raw Google Trends observation without blind clipping.

    Rules (PRD §5.1.A):
    - "<1" (or "< 1") -> 0.5
    - "0" or 0 -> 0.0
    - None / "" / NaN / invalid / negative -> np.nan
    """
    if val is None:
        return float("nan")
    if isinstance(val, bool):
        return float("nan")
    if isinstance(val, (int, float, np.integer, np.floating)):
        fval = float(val)
        if not math.isfinite(fval) or fval < 0.0:
            return float("nan")
        return fval
    if isinstance(val, str):
        s = val.strip().lower().replace(" ", "")
        if s in ("", "na", "nan", "null", "none", "-"):
            return float("nan")
        if s == "<1":
            return 0.5
        try:
            fval = float(s)
        except ValueError:
            return float("nan")
        if not math.isfinite(fval) or fval < 0.0:
            return float("nan")
        return fval
    return float("nan")


def _parse_date_like(d: Any) -> date | None:
    """Parse ISO date string, ISO week string ('YYYY-Www'), datetime, or date."""
    if d is None:
        return None
    if isinstance(d, datetime):
        return d.date()
    if isinstance(d, date):
        return d
    if isinstance(d, (int, float)) and math.isfinite(float(d)):
        # Unix timestamp in seconds (e.g. from Google Trends API)
        return datetime.utcfromtimestamp(float(d)).date()
    if isinstance(d, str):
        s = d.strip()
        if not s:
            return None
        # Handle ISO week string YYYY-Www
        if "-W" in s or "-w" in s:
            parts = s.upper().split("-W")
            if len(parts) == 2:
                try:
                    return date.fromisocalendar(int(parts[0]), int(parts[1][:2]), 1)
                except ValueError:
                    return None
        # Handle ISO date or datetime string
        try:
            return date.fromisoformat(s[:10])
        except ValueError:
            return None
    return None


def date_to_iso_week_monday(d: date) -> tuple[str, date, date]:
    """Map any date to its ISO-8601 week label, Monday start, and Thursday midpoint."""
    iso_y, iso_w, _ = d.isocalendar()
    monday = date.fromisocalendar(iso_y, iso_w, 1)
    thursday = monday + timedelta(days=3)
    return f"{iso_y}-W{iso_w:02d}", monday, thursday


def canonicalize_weekly_series(
    observations: Iterable[dict[str, Any]] | Sequence[tuple[Any, Any]],
) -> CanonicalWeeklySeries:
    """Canonicalize raw weekly observations onto a strictly monotonic 7-day ISO-8601 grid.

    Retains leap week W53 (e.g. 2020-W53, 2026-W53) without dropping or distorting 7-day spacing.
    Duplicate timestamps mapping to the same ISO week are aggregated via mean of valid observations.
    """
    bucket: dict[date, list[float]] = {}
    for item in observations:
        if isinstance(item, dict):
            raw_d = (
                item.get("week_start_date")
                or item.get("date")
                or item.get("iso_week")
                or item.get("time")
                or item.get("timestamp")
            )
            raw_v = (
                item["value"]
                if "value" in item
                else item.get("index", item.get("observed", item.get("y")))
            )
        elif isinstance(item, (tuple, list)) and len(item) >= 2:
            raw_d, raw_v = item[0], item[1]
        else:
            continue

        parsed_d = _parse_date_like(raw_d)
        if parsed_d is None:
            continue
        _, monday, _ = date_to_iso_week_monday(parsed_d)
        val = parse_trends_value(raw_v)
        bucket.setdefault(monday, []).append(val)

    if not bucket:
        return CanonicalWeeklySeries(
            iso_weeks=[],
            week_start_dates=[],
            thursday_dates=[],
            raw_values=np.array([], dtype=np.float64),
        )

    min_monday = min(bucket.keys())
    max_monday = max(bucket.keys())

    iso_weeks: list[str] = []
    week_start_dates: list[date] = []
    thursday_dates: list[date] = []
    values: list[float] = []

    cur = min_monday
    step = timedelta(days=7)
    while cur <= max_monday:
        iso_label, monday, thursday = date_to_iso_week_monday(cur)
        iso_weeks.append(iso_label)
        week_start_dates.append(monday)
        thursday_dates.append(thursday)

        raw_list = bucket.get(cur)
        if not raw_list:
            values.append(float("nan"))
        else:
            finite_vals = [v for v in raw_list if math.isfinite(v)]
            values.append(float(np.mean(finite_vals)) if finite_vals else float("nan"))
        cur += step

    return CanonicalWeeklySeries(
        iso_weeks=iso_weeks,
        week_start_dates=week_start_dates,
        thursday_dates=thursday_dates,
        raw_values=np.asarray(values, dtype=np.float64),
    )


def forward_iso_weeks(last_week_start: date, n_weeks: int) -> tuple[list[str], list[date], list[date]]:
    """Generate n_weeks strictly monotonic ISO weeks starting immediately after last_week_start."""
    iso_weeks: list[str] = []
    week_starts: list[date] = []
    thursdays: list[date] = []
    for i in range(1, n_weeks + 1):
        monday = last_week_start + timedelta(days=7 * i)
        iso_label, mon, thu = date_to_iso_week_monday(monday)
        iso_weeks.append(iso_label)
        week_starts.append(mon)
        thursdays.append(thu)
    return iso_weeks, week_starts, thursdays


def solar_phase(thursday_dates: Sequence[date]) -> np.ndarray:
    """Continuous solar phase phi_t = (doy(d_t) - 1) / 365.2425 in [0, 1)."""
    if len(thursday_dates) == 0:
        return np.array([], dtype=np.float64)
    doys = np.array([d.timetuple().tm_yday for d in thursday_dates], dtype=np.float64)
    phi = ((doys - 1.0) / 365.2425) % 1.0
    return phi


def build_fourier_features(thursday_dates: Sequence[date], k_harmonics: int = 4) -> np.ndarray:
    """Construct Fourier harmonic matrix [cos(2*pi*k*phi), sin(2*pi*k*phi)]_{k=1..K}."""
    phi = solar_phase(thursday_dates)
    n = len(phi)
    if n == 0:
        return np.empty((0, 2 * k_harmonics), dtype=np.float64)
    cols: list[np.ndarray] = []
    for k in range(1, k_harmonics + 1):
        angle = 2.0 * np.pi * k * phi
        cols.append(np.cos(angle))
        cols.append(np.sin(angle))
    return np.column_stack(cols)


def forward_log1p(y: np.ndarray) -> np.ndarray:
    """Variance-stabilizing transform log(1 + y), preserving NaN."""
    arr = np.asarray(y, dtype=np.float64)
    out = np.full_like(arr, np.nan, dtype=np.float64)
    mask = np.isfinite(arr)
    out[mask] = np.log1p(np.maximum(arr[mask], 0.0))
    return out


def inverse_expm1(y_log: np.ndarray) -> np.ndarray:
    """Inverse transform max(0, exp(y_log) - 1) without upper cap at 100."""
    arr = np.asarray(y_log, dtype=np.float64)
    # Clip extreme exponent only to prevent float64 overflow
    safe = np.clip(arr, -50.0, 50.0)
    return np.maximum(0.0, np.expm1(safe))


def impute_series_log1p(
    raw_values: np.ndarray,
    week_start_dates: Sequence[date] | None = None,
    max_gap: int = 4,
) -> tuple[np.ndarray, np.ndarray, int]:
    """Leak-free imputation strictly within the provided training array on log1p scale.

    Rules (PRD §5.1.A):
    - Gap length 1-2 weeks (interior): linear interpolation on log1p scale.
    - Gap length 3..max_gap weeks (4 for full_analytics, 6 for seasonal_only) OR boundary gaps:
      use prior-year lag Y_{t-52} (or Y_{t-104} if t-52 missing); if unavailable early in series,
      fallback to calendar-week median computed strictly from valid observations inside this array,
      then overall in-fold median.
    - Zero blind winsorization.

    Returns:
        (y_log_imputed, imputed_mask, imputed_weeks_count)
    """
    arr = np.asarray(raw_values, dtype=np.float64)
    n = len(arr)
    if n == 0:
        return np.array([], dtype=np.float64), np.array([], dtype=bool), 0

    y_log = forward_log1p(arr)
    valid_mask = np.isfinite(y_log)
    imputed_mask = ~valid_mask
    imputed_count = int(np.sum(imputed_mask))

    if imputed_count == 0:
        return y_log.copy(), imputed_mask, 0

    if not np.any(valid_mask):
        return np.zeros(n, dtype=np.float64), imputed_mask, imputed_count

    out = y_log.copy()
    global_median = float(np.median(y_log[valid_mask]))

    # Precompute calendar-week median strictly within the provided fold
    week_medians: dict[int, float] = {}
    iso_week_nums: list[int] = []
    if week_start_dates is not None and len(week_start_dates) == n:
        for d in week_start_dates:
            iso_week_nums.append(d.isocalendar()[1])
        by_wk: dict[int, list[float]] = {}
        for idx, wk in enumerate(iso_week_nums):
            if valid_mask[idx]:
                by_wk.setdefault(wk, []).append(float(y_log[idx]))
        for wk, vals in by_wk.items():
            week_medians[wk] = float(np.median(vals))
    else:
        iso_week_nums = [(i % 52) + 1 for i in range(n)]
        by_wk = {}
        for idx, wk in enumerate(iso_week_nums):
            if valid_mask[idx]:
                by_wk.setdefault(wk, []).append(float(y_log[idx]))
        for wk, vals in by_wk.items():
            week_medians[wk] = float(np.median(vals))

    def _seasonal_fallback(idx: int) -> float:
        # 1. Try prior-year lag t - 52, then t - 104 (strictly causal: uses past within fold)
        for lag in (52, 104, 156):
            prev = idx - lag
            if prev >= 0 and np.isfinite(out[prev]):
                return float(out[prev])
        # 2. Fallback to same ISO week median strictly within fold
        wk = iso_week_nums[idx]
        if wk in week_medians:
            return week_medians[wk]
        if wk == 53:
            w52 = week_medians.get(52)
            w1 = week_medians.get(1)
            if w52 is not None and w1 is not None:
                return 0.5 * (w52 + w1)
        # 3. Fallback to global in-fold median
        return global_median

    # Find contiguous NaN runs
    idx = 0
    while idx < n:
        if not np.isfinite(out[idx]):
            start = idx
            while idx < n and not np.isfinite(out[idx]):
                idx += 1
            end = idx  # exclusive
            gap_len = end - start

            if gap_len <= 2 and start > 0 and end < n:
                # Interior 1-2 week gap: linear interpolation on log1p scale
                left_val = float(out[start - 1])
                right_val = float(out[end])
                for offset in range(gap_len):
                    frac = (offset + 1) / (gap_len + 1)
                    out[start + offset] = left_val + frac * (right_val - left_val)
            else:
                # 3..max_gap weeks (or boundary gap): Y_{t-52} with in-fold calendar median fallback
                for pos in range(start, end):
                    out[pos] = _seasonal_fallback(pos)
        else:
            idx += 1

    return out, imputed_mask, imputed_count
