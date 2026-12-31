"""AC-09 & PRD §5.7: Day-weighted weekly-to-monthly aggregation and honest retail validation."""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from stats.retail_validation import (
    aggregate_weekly_to_monthly_day_weighted,
    build_retail_validation,
    correlate_monthly_series,
)

ROOT = Path(__file__).resolve().parent.parent


def test_day_weighted_monthly_aggregation_min_21_days() -> None:
    """Partial edge months with <21 days must be excluded; full months accurately day-weighted."""
    # Start mid-Jan (Jan 16 -> only 16 days in Jan -> excluded), cover full Feb (28d) & Mar (31d)
    start = date(2023, 1, 16)
    ws = [start + timedelta(days=7 * i) for i in range(12)]
    vals = np.array([10.0 if d.month == 1 else (20.0 if d.month == 2 else 30.0) for d in ws])

    monthly = aggregate_weekly_to_monthly_day_weighted(ws, vals, min_days_per_month=21)
    assert "2023-01" not in monthly  # only 16 days observed (<21)
    assert "2023-02" in monthly
    assert "2023-03" in monthly


def test_ac09_retail_validation_11_countries_honest_statuses() -> None:
    """AC-09: All 11 countries present; covered countries validated/insufficient_overlap;
    TH/VN/PH/Tier 2 report exact honest unavailable_* statuses."""
    countries_cfg = json.loads((ROOT / "config" / "countries.json").read_text(encoding="utf-8"))["countries"]

    # Build 40 months of synthetic aligned weekly trends + monthly retail for SG & MY (strictly unit test)
    start = date(2022, 1, 3)
    ws = [start + timedelta(days=7 * i) for i in range(180)]
    t = np.arange(180, dtype=np.float64)
    sg_weekly = 50.0 + 18.0 * np.sin(2 * np.pi * t / 52.0) + 0.05 * t
    sg_monthly_ref = aggregate_weekly_to_monthly_day_weighted(ws, sg_weekly, min_days_per_month=21)

    raw_retail = {
        "SG": {
            "iso2": "SG",
            "status": "ok",
            "source_name": "SingStat TableBuilder M602201",
            "source_url": "https://tablebuilder.singstat.gov.sg/api/table/tabledata/M602201",
            "tables": {
                "M602201": {
                    "series": [
                        {
                            "series_id": "M602201:Wearing Apparel & Footwear",
                            "label": "Wearing Apparel & Footwear",
                            "points": [{"month": m, "value": v * 1.8} for m, v in sorted(sg_monthly_ref.items())],
                        }
                    ]
                }
            },
        },
        "MY": {
            "iso2": "MY",
            "status": "ok",
            "source_name": "OpenDOSM iowrt",
            "source_url": "https://storage.dosm.gov.my/iowrt/iowrt.csv",
            "dataset": {
                "series": [
                    {
                        "series_id": "iowrt:retail",
                        "label": "retail",
                        "points": [{"month": m, "value": v * 2.1} for m, v in sorted(sg_monthly_ref.items())],
                    }
                ]
            },
        },
        "ID": {
            "iso2": "ID",
            "status": "unavailable_bot_blocked",
            "source_name": "Bank Indonesia IPR",
            "source_url": "https://www.bi.go.id",
            "series": [],
        },
    }

    val = build_retail_validation(
        countries_config=countries_cfg,
        trends_weekly_by_pair={
            ("SG", "fashion_apparel"): (ws, sg_weekly),
            ("MY", "fashion_apparel"): (ws, sg_weekly),
        },
        raw_retail_by_country=raw_retail,
    )
    c_map = val["countries"]
    assert len(c_map) == 11
    assert c_map["SG"]["validation_status"] == "validated"
    assert c_map["MY"]["validation_status"] == "validated"
    assert c_map["ID"]["validation_status"] == "unavailable_bot_blocked"
    assert c_map["TH"]["validation_status"] == "unavailable_requires_token"
    assert c_map["VN"]["validation_status"] == "unavailable_no_open_api"
    assert c_map["PH"]["validation_status"] == "unavailable_price_only"
    for t2 in ("BN", "KH", "LA", "MM", "TL"):
        assert c_map[t2]["validation_status"] == "unavailable"

    # Verify both transforms (yoy_pct & detrended_level) and both lags (0 & 1) are computed
    sg_results = c_map["SG"]["results"]
    combos = {(r["transform"], r["lag_months"]) for r in sg_results}
    assert combos == {("yoy_pct", 0), ("yoy_pct", 1), ("detrended_level", 0), ("detrended_level", 1)}
    lag0_yoy = next(r for r in sg_results if r["transform"] == "yoy_pct" and r["lag_months"] == 0)
    assert lag0_yoy["pearson_r"] > 0.99
    assert lag0_yoy["scope_alignment"] == "sector_matched"
    assert lag0_yoy["caveat_key"] == "scope_mismatch_trends_vs_retail"
    assert lag0_yoy["low_sample_warning"] is False

    # Check low_sample_warning for 18 months (<24)
    short_months = dict(list(sorted(sg_monthly_ref.items()))[:18])
    short_res = correlate_monthly_series(short_months, short_months, "fashion_apparel", "test_sid")
    detrend_lag0 = next(r for r in short_res if r["transform"] == "detrended_level" and r["lag_months"] == 0)
    assert detrend_lag0["low_sample_warning"] is True
