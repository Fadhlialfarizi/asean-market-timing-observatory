"""Uniform Tier 1 / Tier 2 quantitative series eligibility quality gate.

Implements PRD Section 5.1.B identically across all 11 ASEAN countries (no Tier-based threshold
relaxation, no silent fabrication for sparse Tier 2 or niche Tier 1 series).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np


@dataclass
class QualityGateResult:
    """Quantitative quality diagnostics and eligibility decision for a (country, sector) series."""

    series_eligibility_status: str  # "full_analytics" | "seasonal_only" | "macro_only_sparse"
    country_tier: int
    n_valid_weeks: int
    missing_week_ratio: float
    max_consecutive_missing: int
    zero_week_ratio: float
    low_volume_week_ratio: float
    max_consecutive_zeros: int
    iqr: float
    non_constant_tail: bool
    tail_nonzero_weeks_52: int
    imputed_weeks_count: int
    gate_failed_reasons: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "series_eligibility_status": self.series_eligibility_status,
            "country_tier": int(self.country_tier),
            "n_valid_weeks": int(self.n_valid_weeks),
            "missing_week_ratio": round(float(self.missing_week_ratio), 6),
            "max_consecutive_missing": int(self.max_consecutive_missing),
            "zero_week_ratio": round(float(self.zero_week_ratio), 6),
            "low_volume_week_ratio": round(float(self.low_volume_week_ratio), 6),
            "max_consecutive_zeros": int(self.max_consecutive_zeros),
            "iqr": round(float(self.iqr), 6),
            "non_constant_tail": bool(self.non_constant_tail),
            "tail_nonzero_weeks_52": int(self.tail_nonzero_weeks_52),
            "imputed_weeks_count": int(self.imputed_weeks_count),
            "gate_failed_reasons": list(self.gate_failed_reasons),
        }


def _max_consecutive_true(mask: np.ndarray) -> int:
    if len(mask) == 0:
        return 0
    max_run = 0
    cur_run = 0
    for val in mask:
        if val:
            cur_run += 1
            if cur_run > max_run:
                max_run = cur_run
        else:
            cur_run = 0
    return int(max_run)


def make_unfetched_gate(country_tier: int, reason: str = "not_yet_fetched") -> QualityGateResult:
    """Honest quality gate object for a series that has not been fetched or failed fetch."""
    return QualityGateResult(
        series_eligibility_status="macro_only_sparse",
        country_tier=int(country_tier),
        n_valid_weeks=0,
        missing_week_ratio=1.0,
        max_consecutive_missing=0,
        zero_week_ratio=1.0,
        low_volume_week_ratio=1.0,
        max_consecutive_zeros=0,
        iqr=0.0,
        non_constant_tail=False,
        tail_nonzero_weeks_52=0,
        imputed_weeks_count=0,
        gate_failed_reasons=[reason],
    )


def evaluate_quality_gate(
    raw_values: np.ndarray,
    country_tier: int,
    extra_failure_reason: str | None = None,
) -> QualityGateResult:
    """Evaluate quantitative eligibility gate (PRD Section 5.1.B).

    Thresholds are IDENTICAL for Tier 1 and Tier 2 countries.
    """
    arr = np.asarray(raw_values, dtype=np.float64)
    n_total = len(arr)

    if n_total == 0:
        reason = extra_failure_reason or "empty_payload"
        return make_unfetched_gate(country_tier=country_tier, reason=reason)

    valid_mask = np.isfinite(arr)
    n_valid = int(np.sum(valid_mask))
    missing_ratio = 1.0 - (n_valid / n_total)
    max_consec_missing = _max_consecutive_true(~valid_mask)

    if n_valid == 0:
        reason = extra_failure_reason or "empty_payload"
        return QualityGateResult(
            series_eligibility_status="macro_only_sparse",
            country_tier=int(country_tier),
            n_valid_weeks=0,
            missing_week_ratio=1.0,
            max_consecutive_missing=max_consec_missing,
            zero_week_ratio=1.0,
            low_volume_week_ratio=1.0,
            max_consecutive_zeros=0,
            iqr=0.0,
            non_constant_tail=False,
            tail_nonzero_weeks_52=0,
            imputed_weeks_count=0,
            gate_failed_reasons=[reason],
        )

    valid_vals = arr[valid_mask]
    zero_ratio = float(np.mean(valid_vals == 0.0))
    low_vol_ratio = float(np.mean(valid_vals < 1.0))
    zero_mask_grid = valid_mask & (arr == 0.0)
    max_consec_zeros = _max_consecutive_true(zero_mask_grid)
    iqr = float(np.percentile(valid_vals, 75) - np.percentile(valid_vals, 25))

    tail26 = arr[-26:]
    tail26_valid = tail26[np.isfinite(tail26)]
    non_constant_tail = bool(
        len(tail26_valid) > 0
        and float(np.std(tail26_valid)) > 1.0
        and float(np.mean(tail26_valid == 0.0)) <= 0.25
    )

    tail52 = arr[-52:]
    tail_nonzero_52 = int(np.sum(np.isfinite(tail52) & (tail52 > 0.0)))

    # Check full_analytics criteria
    full_failures: list[str] = []
    if n_valid < 156:
        full_failures.append("insufficient_history")
    if missing_ratio > 0.05:
        full_failures.append("missing_week_ratio")
    if max_consec_missing > 4:
        full_failures.append("max_consecutive_missing")
    if zero_ratio > 0.15:
        full_failures.append("zero_week_ratio")
    if low_vol_ratio > 0.25:
        full_failures.append("low_volume_week_ratio")
    if max_consec_zeros > 6:
        full_failures.append("max_consecutive_zeros")
    if iqr < 8.0:
        full_failures.append("low_iqr")
    if not non_constant_tail:
        full_failures.append("constant_tail")
    if tail_nonzero_52 < 44:
        full_failures.append("insufficient_tail_nonzero")

    if not full_failures:
        return QualityGateResult(
            series_eligibility_status="full_analytics",
            country_tier=int(country_tier),
            n_valid_weeks=n_valid,
            missing_week_ratio=missing_ratio,
            max_consecutive_missing=max_consec_missing,
            zero_week_ratio=zero_ratio,
            low_volume_week_ratio=low_vol_ratio,
            max_consecutive_zeros=max_consec_zeros,
            iqr=iqr,
            non_constant_tail=non_constant_tail,
            tail_nonzero_weeks_52=tail_nonzero_52,
            imputed_weeks_count=n_total - n_valid,
            gate_failed_reasons=[],
        )

    # Check seasonal_only criteria
    seasonal_failures: list[str] = []
    if n_valid < 104:
        seasonal_failures.append("insufficient_history")
    if missing_ratio > 0.10:
        seasonal_failures.append("missing_week_ratio")
    if max_consec_missing > 6:
        seasonal_failures.append("max_consecutive_missing")
    if zero_ratio > 0.35:
        seasonal_failures.append("zero_week_ratio")
    if low_vol_ratio > 0.45:
        seasonal_failures.append("low_volume_week_ratio")
    if max_consec_zeros > 12:
        seasonal_failures.append("max_consecutive_zeros")
    if iqr < 5.0:
        seasonal_failures.append("low_iqr")
    if tail_nonzero_52 < 32:
        seasonal_failures.append("insufficient_tail_nonzero")

    if not seasonal_failures:
        return QualityGateResult(
            series_eligibility_status="seasonal_only",
            country_tier=int(country_tier),
            n_valid_weeks=n_valid,
            missing_week_ratio=missing_ratio,
            max_consecutive_missing=max_consec_missing,
            zero_week_ratio=zero_ratio,
            low_volume_week_ratio=low_vol_ratio,
            max_consecutive_zeros=max_consec_zeros,
            iqr=iqr,
            non_constant_tail=non_constant_tail,
            tail_nonzero_weeks_52=tail_nonzero_52,
            imputed_weeks_count=n_total - n_valid,
            gate_failed_reasons=full_failures,
        )

    reasons = list(dict.fromkeys(([extra_failure_reason] if extra_failure_reason else []) + seasonal_failures))
    return QualityGateResult(
        series_eligibility_status="macro_only_sparse",
        country_tier=int(country_tier),
        n_valid_weeks=n_valid,
        missing_week_ratio=missing_ratio,
        max_consecutive_missing=max_consec_missing,
        zero_week_ratio=zero_ratio,
        low_volume_week_ratio=low_vol_ratio,
        max_consecutive_zeros=max_consec_zeros,
        iqr=iqr,
        non_constant_tail=non_constant_tail,
        tail_nonzero_weeks_52=tail_nonzero_52,
        imputed_weeks_count=0,
        gate_failed_reasons=reasons,
    )
