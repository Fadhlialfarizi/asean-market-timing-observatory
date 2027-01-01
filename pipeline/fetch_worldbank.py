"""World Bank WDI API v2 fetcher (11 ASEAN countries x 4 verified indicators).

Dynamic rolling window: date={current_year-7}:{current_year} (never hardcoded).
Zero mock data; strict never-overwrite on failed/empty responses.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests

from pipeline.atomic_io import atomic_write_json, read_json_if_exists, utc_now_iso

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "data" / "raw" / "worldbank" / "wdi_asean.json"

INDICATORS: dict[str, str] = {
    "population": "SP.POP.TOTL",
    "gdp_per_capita_usd": "NY.GDP.PCAP.CD",
    "household_consumption_usd": "NE.CON.PRVT.CD",
    "internet_users_pct": "IT.NET.USER.ZS",
}


def fetch_worldbank(*, root: Path = ROOT, timeout_s: float = 30.0) -> dict[str, Any]:
    countries_cfg = json.loads((root / "config" / "countries.json").read_text(encoding="utf-8"))["countries"]
    iso3_list = [c["iso3"] for c in countries_cfg]
    iso3_to_iso2 = {c["iso3"]: c["iso2"] for c in countries_cfg}
    country_param = ";".join(iso3_list)

    current_year = datetime.now(timezone.utc).year
    start_year = current_year - 12
    date_range = f"{start_year}:{current_year}"

    panel: dict[str, dict[str, list[dict[str, Any]]]] = {c["iso2"]: {k: [] for k in INDICATORS} for c in countries_cfg}
    errors: dict[str, str] = {}
    fetched_obs = 0

    sess = requests.Session()
    sess.headers.update({"User-Agent": "asean-market-timing-observatory/1.0 (open-data research)"})

    for field_name, code in INDICATORS.items():
        url = (
            f"https://api.worldbank.org/v2/country/{country_param}/indicator/{code}"
            f"?date={date_range}&per_page=1000&format=json"
        )
        try:
            resp = sess.get(url, timeout=timeout_s)
            resp.raise_for_status()
            body = resp.json()
            if not isinstance(body, list) or len(body) < 2 or not isinstance(body[1], list):
                errors[field_name] = "unexpected_response_shape"
                continue
            rows = body[1]
            for row in rows:
                c_iso3 = row.get("countryiso3code")
                iso2 = iso3_to_iso2.get(c_iso3)
                if not iso2:
                    continue
                yr_raw = row.get("date")
                val_raw = row.get("value")
                try:
                    yr = int(yr_raw)
                except (TypeError, ValueError):
                    continue
                val = float(val_raw) if val_raw is not None else None
                panel[iso2][field_name].append({"year": yr, "value": val})
                if val is not None:
                    fetched_obs += 1
        except Exception as exc:
            errors[field_name] = str(exc)

    # Sort chronologically ascending
    for iso2 in panel:
        for field_name in INDICATORS:
            panel[iso2][field_name].sort(key=lambda r: r["year"])

    out_path = root / "data" / "raw" / "worldbank" / "wdi_asean.json"
    if fetched_obs == 0:
        existing = read_json_if_exists(out_path)
        return {
            "ok": False,
            "fetched_obs": 0,
            "errors": errors,
            "kept_existing": existing is not None,
        }

    payload = {
        "schema_version": "1.0.0",
        "source": "World Bank WDI API v2",
        "date_range": date_range,
        "indicators": INDICATORS,
        "fetched_at_utc": utc_now_iso(),
        "fetched_non_null_obs": fetched_obs,
        "errors": errors,
        "panel": panel,
    }
    atomic_write_json(out_path, payload, indent=2)
    print(f"[worldbank] Saved {fetched_obs} non-null observations ({date_range}) -> {out_path}")
    return {"ok": True, "fetched_obs": fetched_obs, "errors": errors, "path": str(out_path)}


def main() -> int:
    res = fetch_worldbank()
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
