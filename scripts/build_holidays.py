"""Generate deterministic ASEAN moving & fixed retail holiday calendar (2020-2030).

Uses:
- hijridate (Umm al-Qura calendar) for Ramadan start (Hijri 9/1) & Eid al-Fitr (Hijri 10/1)
- lunardate for Lunar New Year / CNY / Tet (Lunar 1/1)
- Fixed Gregorian dates for Songkran (Apr 13-15), Ber Months/Christmas, Double-Date sales

Output: config/holidays_asean.json
"""

from __future__ import annotations

import json
import os
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from hijridate import Hijri
from lunardate import LunarDate

START_YEAR = 2020
END_YEAR = 2030
ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "config" / "holidays_asean.json"


def _eid_and_ramadan_for_year(greg_year: int) -> list[dict[str, Any]]:
    """Find Hijri Ramadan 1 & Shawwal 1 (Eid al-Fitr) falling in Gregorian year."""
    entries: list[dict[str, Any]] = []
    # Scan Hijri years that overlap START_YEAR-1..END_YEAR+1 safely
    for hy in range(1440, 1456):
        ramadan_g = Hijri(hy, 9, 1).to_gregorian()
        eid_g = Hijri(hy, 10, 1).to_gregorian()
        if eid_g.year == greg_year:
            ram_d = date(ramadan_g.year, ramadan_g.month, ramadan_g.day)
            eid_d = date(eid_g.year, eid_g.month, eid_g.day)
            iso_y, iso_w, _ = eid_d.isocalendar()
            entries.append(
                {
                    "year": greg_year,
                    "hijri_year": hy,
                    "ramadan_start": ram_d.isoformat(),
                    "eid_date": eid_d.isoformat(),
                    "anchor_date": eid_d.isoformat(),
                    "anchor_iso_week": f"{iso_y}-W{iso_w:02d}",
                }
            )
    entries.sort(key=lambda x: x["eid_date"])
    return entries


def _cny_for_year(greg_year: int) -> dict[str, Any]:
    d = LunarDate(greg_year, 1, 1).to_solar_date()
    iso_y, iso_w, _ = d.isocalendar()
    return {
        "year": greg_year,
        "cny_date": d.isoformat(),
        "anchor_date": d.isoformat(),
        "anchor_iso_week": f"{iso_y}-W{iso_w:02d}",
    }


def _songkran_for_year(greg_year: int) -> dict[str, Any]:
    d_start = date(greg_year, 4, 13)
    d_end = date(greg_year, 4, 15)
    iso_y, iso_w, _ = d_start.isocalendar()
    return {
        "year": greg_year,
        "songkran_date": d_start.isoformat(),
        "end_date": d_end.isoformat(),
        "anchor_date": d_start.isoformat(),
        "anchor_iso_week": f"{iso_y}-W{iso_w:02d}",
    }


def _ber_christmas_for_year(greg_year: int) -> dict[str, Any]:
    ber_start = date(greg_year, 9, 1)
    ber_end = date(greg_year, 11, 30)
    xmas = date(greg_year, 12, 25)
    iso_y, iso_w, _ = xmas.isocalendar()
    return {
        "year": greg_year,
        "ber_start": ber_start.isoformat(),
        "ber_end": ber_end.isoformat(),
        "christmas_date": xmas.isoformat(),
        "anchor_date": xmas.isoformat(),
        "anchor_iso_week": f"{iso_y}-W{iso_w:02d}",
    }


def _double_date_for_year(greg_year: int, month: int, day: int, label: str) -> dict[str, Any]:
    d = date(greg_year, month, day)
    # Monday start of ISO week containing d
    week_start = d - timedelta(days=d.weekday())
    iso_y, iso_w, _ = d.isocalendar()
    return {
        "year": greg_year,
        "date": d.isoformat(),
        "anchor_date": d.isoformat(),
        "anchor_iso_week": f"{iso_y}-W{iso_w:02d}",
        "week_start_date": week_start.isoformat(),
        "label": label,
    }


def build_holidays() -> dict[str, Any]:
    years = list(range(START_YEAR, END_YEAR + 1))

    ramadan_eid_occ: list[dict[str, Any]] = []
    for y in years:
        ramadan_eid_occ.extend(_eid_and_ramadan_for_year(y))

    events = [
        {
            "event_id": "ramadan_eid",
            "anchor_field": "eid_date",
            "countries": ["ID", "MY", "BN"],
            "optional_countries": ["SG"],
            "regressor_windows_weeks": {
                "ramadan_pre": [-6.5, -4.3],
                "ramadan_early": [-4.3, -2.0],
                "ramadan_late_peak": [-2.0, -0.3],
                "eid_week": [-0.3, 0.8],
                "eid_post_trough": [0.8, 2.8],
            },
            "occurrences": ramadan_eid_occ,
        },
        {
            "event_id": "cny",
            "anchor_field": "cny_date",
            "countries": ["SG", "VN", "MY", "ID"],
            "optional_countries": ["TH", "PH", "BN"],
            "regressor_windows_weeks": {
                "cny_pre_ramp": [-3.0, -0.5],
                "cny_peak_week": [-0.5, 1.0],
                "cny_post": [1.0, 2.5],
            },
            "occurrences": [_cny_for_year(y) for y in years],
        },
        {
            "event_id": "songkran",
            "anchor_field": "songkran_date",
            "countries": ["TH", "LA", "KH", "MM"],
            "optional_countries": [],
            "regressor_windows_weeks": {
                "songkran_pre": [-2.0, -0.3],
                "songkran_peak": [-0.3, 0.7],
                "songkran_post": [0.7, 2.0],
            },
            "occurrences": [_songkran_for_year(y) for y in years],
        },
        {
            "event_id": "ber_christmas",
            "anchor_field": "christmas_date",
            "countries": ["PH"],
            "optional_countries": ["ID", "SG", "MY", "TL"],
            "regressor_windows_weeks": {
                "ber_ramp_sep_nov": ["09-01", "11-30"],
                "xmas_peak_dec": ["12-15", "12-28"],
                "post_xmas_trough": ["01-01", "01-14"],
            },
            "occurrences": [_ber_christmas_for_year(y) for y in years],
        },
        {
            "event_id": "double_date",
            "anchor_field": "date",
            "countries": ["ID", "MY", "SG", "TH", "VN", "PH"],
            "optional_countries": [],
            "dates_mm_dd": {
                "dd_0909": "09-09",
                "dd_1010": "10-10",
                "dd_1111": "11-11",
                "dd_1212": "12-12",
            },
            "occurrences": [
                _double_date_for_year(y, m, d, label)
                for y in years
                for (m, d, label) in [
                    (9, 9, "dd_0909"),
                    (10, 10, "dd_1010"),
                    (11, 11, "dd_1111"),
                    (12, 12, "dd_1212"),
                ]
            ],
        },
    ]

    return {
        "schema_version": "1.0.0",
        "coverage_years": [START_YEAR, END_YEAR],
        "calendar_method": (
            "Islamic dates via hijridate (Umm al-Qura tabular calendar; actual national "
            "rukyat/isbat dates may differ by +-1 day). Lunar New Year / Tet via lunardate. "
            "Songkran, Ber Months/Christmas, and Double-Date sales are fixed Gregorian dates."
        ),
        "events": events,
    }


def main() -> None:
    payload = build_holidays()
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = OUT_PATH.with_suffix(".json.tmp")
    with tmp_path.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp_path, OUT_PATH)
    print(f"Wrote {OUT_PATH} ({len(payload['events'])} events, {START_YEAR}-{END_YEAR})")
    # Spot-check AC-07 dates
    eid_occ = payload["events"][0]["occurrences"]
    for row in eid_occ:
        if row["year"] in (2025, 2028, 2030):
            print(f"  Eid {row['year']}: ramadan_start={row['ramadan_start']}, eid_date={row['eid_date']}, iso={row['anchor_iso_week']}")


if __name__ == "__main__":
    main()
