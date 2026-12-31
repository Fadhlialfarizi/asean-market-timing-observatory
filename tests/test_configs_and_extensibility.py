"""AC-01 & AC-02: Config schema coverage and zero-code sector #17 extensibility tests."""

from __future__ import annotations

import json
import shutil
from datetime import date, timedelta
from pathlib import Path

from scripts.validate_contracts import validate_configs, validate_web_outputs
from stats.run_stats import run_stats_pipeline

ROOT = Path(__file__).resolve().parent.parent


def test_ac01_configs_coverage_and_schema() -> None:
    """AC-01: 11 ASEAN countries (6 T1 / 5 T2, BN 096/96, TL 626) & >=16 unique sectors."""
    errors: list[str] = []
    countries_cfg, sectors_cfg = validate_configs(ROOT, errors)
    assert errors == [], f"Config validation errors: {errors}"

    countries = countries_cfg["countries"]
    assert len(countries) == 11
    by_iso = {c["iso2"]: c for c in countries}
    assert set(by_iso.keys()) == {"ID", "MY", "SG", "TH", "VN", "PH", "BN", "KH", "LA", "MM", "TL"}
    assert sum(1 for c in countries if c["tier"] == 1) == 6
    assert sum(1 for c in countries if c["tier"] == 2) == 5
    assert by_iso["BN"]["un_m49"] == "096"
    assert by_iso["BN"]["comtrade_code"] == 96
    assert by_iso["TL"]["un_m49"] == "626"
    assert by_iso["TL"]["comtrade_code"] == 626

    sectors = sectors_cfg["sectors"]
    assert len(sectors) >= 16
    cat_ids = [s["trends_cat_id"] for s in sectors]
    assert len(set(cat_ids)) == len(cat_ids)
    assert all(isinstance(cid, int) for cid in cat_ids)

    svc_modes = {
        s["sector_id"]: s["trade_mode"]
        for s in sectors
        if s["sector_id"] in {"travel_hospitality", "education_edtech", "finance_fintech", "real_estate_property"}
    }
    assert len(svc_modes) == 4
    assert all(m == "not_applicable" for m in svc_modes.values())


def test_ac02_zero_code_sector_17_extensibility(tmp_path: Path) -> None:
    """AC-02: Adding test sector #17 in config/sectors.json works end-to-end with zero code changes."""
    # Clone config/ and schemas/ into isolated tmp_path
    shutil.copytree(ROOT / "config", tmp_path / "config")
    shutil.copytree(ROOT / "schemas", tmp_path / "schemas")

    sec_path = tmp_path / "config" / "sectors.json"
    sec_doc = json.loads(sec_path.read_text(encoding="utf-8"))
    sec_doc["sectors"].append(
        {
            "sector_id": "halal_modest_test_17",
            "i18n_key": "sectors.halal_modest_test_17",
            "default_name_en": "Halal & Modest Test Sector",
            "default_name_id": "Sektor Uji Halal & Modest",
            "trends_cat_id": 99917,
            "trends_cat_name": "Test Extensibility Category",
            "trends_parent_cat_id": 0,
            "trends_caveat": "Unit-test fixture for AC-02 zero-code extensibility.",
            "hs_codes": ["6204"],
            "trade_mode": "proxy_only",
            "trade_scope_note": "Unit-test proxy HS code.",
        }
    )
    sec_path.write_text(json.dumps(sec_doc, indent=2), encoding="utf-8")

    # Provide one synthetic test trends file strictly inside tmp_path (never in repo docs/data/)
    import math
    start_monday = date(2021, 1, 4)
    points = []
    for i in range(210):
        d = start_monday + timedelta(days=7 * i)
        val = (
            48.0
            + 18.0 * math.sin(2.0 * math.pi * i / 52.0)
            + 20.0 * (1.0 if (i % 52) in (10, 11, 12, 13) else 0.0)
            + (i % 7) * 1.2
        )
        points.append({"date": d.isoformat(), "value": round(max(1.0, min(100.0, val)), 2)})

    raw_dir = tmp_path / "data" / "raw" / "trends" / "id"
    raw_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / "halal_modest_test_17.json").write_text(
        json.dumps(
            {
                "iso2": "ID",
                "sector_id": "halal_modest_test_17",
                "trends_cat_id": 99917,
                "fetched_at_utc": "2026-12-31T00:00:00Z",
                "data_through_date": points[-1]["date"],
                "points": points,
            }
        ),
        encoding="utf-8",
    )

    summary = run_stats_pipeline(root=tmp_path, pipeline_run_id="test-ac02")
    assert summary["stats_summary"]["full_analytics_count"] >= 1

    # Validate contracts on tmp_path
    errors: list[str] = []
    c_cfg, s_cfg = validate_configs(tmp_path, errors)
    validate_web_outputs(tmp_path, c_cfg, s_cfg, errors)
    assert errors == [], f"AC-02 contract errors: {errors}"

    manifest = json.loads((tmp_path / "docs" / "data" / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["counts"]["sectors"] == 17
    assert manifest["counts"]["total_series"] == 11 * 17

    id_doc = json.loads((tmp_path / "docs" / "data" / "countries" / "id.json").read_text(encoding="utf-8"))
    assert "halal_modest_test_17" in id_doc["sectors"]
    assert id_doc["sectors"]["halal_modest_test_17"]["quality_gate"]["series_eligibility_status"] == "full_analytics"
    assert id_doc["sectors"]["halal_modest_test_17"]["forecast"] is not None

    tm_doc = json.loads((tmp_path / "docs" / "data" / "trade_macro.json").read_text(encoding="utf-8"))
    assert "halal_modest_test_17" in tm_doc["comtrade_sectors"]
