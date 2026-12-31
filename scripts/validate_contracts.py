"""Validate config JSONs and exported docs/data/* JSON contracts.

Checks (PRD §4.4, §7 AC-01, AC-04, AC-05, AC-09):
- jsonschema validation for configs and every exported file
- 11 ASEAN countries (6 Tier 1, 5 Tier 2, BN 096/96, TL 626)
- >= 16 sectors with unique trends_cat_id and 4 service sectors not_applicable
- Zero NaN / Infinity anywhere
- Decomposition identity |observed - (trend + seasonal + holiday + residual)| < 1e-8
- Each docs/data/countries/<cc>.json < 250 KB gzipped
- Tier 2 / failed-gate invariants (nulls on decomposition/action_windows/forecast)
- validation_retail.json has all 11 countries
- cross_country.json has interpretation_guardrail == statistical_lead_lag_not_causality
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import sys
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent.parent
MAX_COUNTRY_GZ_BYTES = 250 * 1024
DECOMP_TOL = 1e-8


def _load_json(path: Path) -> Any:
    def _reject_const(val: str) -> None:
        raise ValueError(f"Illegal JSON constant {val!r} in {path}")

    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh, parse_constant=_reject_const)


def _check_finite(obj: Any, where: str, errors: list[str]) -> None:
    if isinstance(obj, float):
        if math.isnan(obj) or math.isinf(obj):
            errors.append(f"Non-finite float at {where}: {obj}")
    elif isinstance(obj, dict):
        for k, v in obj.items():
            _check_finite(v, f"{where}.{k}", errors)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            _check_finite(v, f"{where}[{i}]", errors)


def _validate_schema(data: Any, schema_path: Path, label: str, errors: list[str]) -> None:
    schema = _load_json(schema_path)
    validator = Draft202012Validator(schema)
    for err in sorted(validator.iter_errors(data), key=lambda e: list(e.path)):
        p = ".".join(str(x) for x in err.path) or "$"
        errors.append(f"[schema:{label}] {p}: {err.message}")


def validate_configs(root: Path, errors: list[str]) -> tuple[dict[str, Any], dict[str, Any]]:
    schemas_dir = root / "schemas"
    config_dir = root / "config"

    countries = _load_json(config_dir / "countries.json")
    sectors = _load_json(config_dir / "sectors.json")
    holidays = _load_json(config_dir / "holidays_asean.json")

    _validate_schema(countries, schemas_dir / "countries.schema.json", "countries.json", errors)
    _validate_schema(sectors, schemas_dir / "sectors.schema.json", "sectors.json", errors)
    _validate_schema(holidays, schemas_dir / "holidays_asean.schema.json", "holidays_asean.json", errors)

    c_list = countries.get("countries", [])
    if len(c_list) != 11:
        errors.append(f"Expected 11 countries, found {len(c_list)}")
    t1 = sum(1 for c in c_list if c.get("tier") == 1)
    t2 = sum(1 for c in c_list if c.get("tier") == 2)
    if (t1, t2) != (6, 5):
        errors.append(f"Expected (6 Tier 1, 5 Tier 2), found ({t1}, {t2})")

    by_iso = {c["iso2"]: c for c in c_list}
    if by_iso.get("BN", {}).get("un_m49") != "096" or by_iso.get("BN", {}).get("comtrade_code") != 96:
        errors.append("Brunei (BN) must have un_m49='096' and comtrade_code=96")
    if by_iso.get("TL", {}).get("un_m49") != "626" or by_iso.get("TL", {}).get("comtrade_code") != 626:
        errors.append("Timor-Leste (TL) must have un_m49='626' and comtrade_code=626")

    s_list = sectors.get("sectors", [])
    if len(s_list) < 16:
        errors.append(f"Expected >=16 sectors, found {len(s_list)}")
    cat_ids = [s.get("trends_cat_id") for s in s_list]
    if len(set(cat_ids)) != len(cat_ids):
        errors.append("Duplicate trends_cat_id detected in config/sectors.json")
    sec_ids = [s.get("sector_id") for s in s_list]
    if len(set(sec_ids)) != len(sec_ids):
        errors.append("Duplicate sector_id detected in config/sectors.json")

    for svc in ("travel_hospitality", "education_edtech", "finance_fintech", "real_estate_property"):
        entry = next((s for s in s_list if s["sector_id"] == svc), None)
        if not entry or entry.get("trade_mode") != "not_applicable":
            errors.append(f"Service sector {svc} must have trade_mode='not_applicable'")

    return countries, sectors


def validate_web_outputs(
    root: Path,
    countries_cfg: dict[str, Any],
    sectors_cfg: dict[str, Any],
    errors: list[str],
) -> None:
    schemas_dir = root / "schemas"
    data_dir = root / "docs" / "data"

    required_files = [
        ("manifest.json", "manifest.schema.json"),
        ("overview.json", "overview.schema.json"),
        ("trade_macro.json", "trade_macro.schema.json"),
        ("cross_country.json", "cross_country.schema.json"),
        ("validation_retail.json", "validation_retail.schema.json"),
    ]
    loaded: dict[str, Any] = {}
    for fname, sname in required_files:
        fpath = data_dir / fname
        if not fpath.exists():
            errors.append(f"Missing required output file: {fpath}")
            continue
        obj = _load_json(fpath)
        _check_finite(obj, fname, errors)
        _validate_schema(obj, schemas_dir / sname, fname, errors)
        loaded[fname] = obj

    # Cross-country guardrail
    cc_obj = loaded.get("cross_country.json")
    if cc_obj:
        guard = cc_obj.get("lead_lag_vs_id", {}).get("interpretation_guardrail")
        if guard != "statistical_lead_lag_not_causality":
            errors.append(f"cross_country.json invalid interpretation_guardrail: {guard!r}")

    # Retail validation 11 countries
    vr_obj = loaded.get("validation_retail.json")
    expected_isos = {c["iso2"] for c in countries_cfg["countries"]}
    if vr_obj:
        vr_isos = set(vr_obj.get("countries", {}).keys())
        if vr_isos != expected_isos:
            errors.append(f"validation_retail.json countries mismatch: missing={expected_isos - vr_isos}, extra={vr_isos - expected_isos}")

    # Country-partitioned JSONs
    expected_sectors = {s["sector_id"] for s in sectors_cfg["sectors"]}
    countries_dir = data_dir / "countries"
    for c in countries_cfg["countries"]:
        iso2 = c["iso2"]
        cpath = countries_dir / f"{iso2.lower()}.json"
        if not cpath.exists():
            errors.append(f"Missing country file: {cpath}")
            continue
        raw_bytes = cpath.read_bytes()
        gz_bytes = len(gzip.compress(raw_bytes))
        if gz_bytes >= MAX_COUNTRY_GZ_BYTES:
            errors.append(f"{cpath.name} gzipped size {gz_bytes} bytes exceeds {MAX_COUNTRY_GZ_BYTES} limit")

        cobj = _load_json(cpath)
        _check_finite(cobj, cpath.name, errors)
        _validate_schema(cobj, schemas_dir / "country_data.schema.json", cpath.name, errors)

        sec_map = cobj.get("sectors", {})
        missing_secs = expected_sectors - set(sec_map.keys())
        if missing_secs:
            errors.append(f"{cpath.name} missing sectors: {sorted(missing_secs)}")

        for sec_id, sdata in sec_map.items():
            qg = sdata.get("quality_gate", {})
            status = qg.get("series_eligibility_status")
            decomp = sdata.get("decomposition")
            pat = sdata.get("pattern_classification", {})
            aw = sdata.get("action_windows")
            fc = sdata.get("forecast")

            if status == "macro_only_sparse":
                if decomp is not None or aw is not None or fc is not None:
                    errors.append(f"{iso2}/{sec_id} macro_only_sparse must have null decomposition/action_windows/forecast")
                if pat.get("market_regime") != "insufficient_data":
                    errors.append(f"{iso2}/{sec_id} macro_only_sparse must have market_regime='insufficient_data'")
            elif status == "seasonal_only":
                if fc is not None:
                    errors.append(f"{iso2}/{sec_id} seasonal_only must have forecast=null")
                if pat.get("market_regime") != "seasonal_only_unclassified":
                    errors.append(f"{iso2}/{sec_id} seasonal_only must have market_regime='seasonal_only_unclassified'")

            if decomp is not None:
                obs = decomp["observed"]
                tr = decomp["trend"]
                se = decomp["seasonal"]
                ho = decomp["holiday"]
                re = decomp["residual"]
                n = len(obs)
                if not (len(tr) == len(se) == len(ho) == len(re) == n):
                    errors.append(f"{iso2}/{sec_id} decomposition array lengths mismatch")
                else:
                    max_diff = max(
                        (abs(obs[i] - (tr[i] + se[i] + ho[i] + re[i])) for i in range(n)),
                        default=0.0,
                    )
                    if max_diff >= DECOMP_TOL:
                        errors.append(f"{iso2}/{sec_id} decomposition identity max error {max_diff:.3e} >= {DECOMP_TOL}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate ASEAN Market Timing Observatory contracts.")
    parser.add_argument("--configs-only", action="store_true", help="Validate config/*.json only.")
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository root path.")
    args = parser.parse_args()

    errors: list[str] = []
    countries_cfg, sectors_cfg = validate_configs(args.root, errors)
    if not args.configs_only:
        validate_web_outputs(args.root, countries_cfg, sectors_cfg, errors)

    if errors:
        print(f"CONTRACT VALIDATION FAILED ({len(errors)} error(s)):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1

    scope = "configs" if args.configs_only else "configs + docs/data/*"
    print(f"CONTRACT VALIDATION PASSED ({scope})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
