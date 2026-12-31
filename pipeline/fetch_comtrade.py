"""UN Comtrade Public API v1 fetcher (bilateral ID->ASEAN exports & partner world imports).

Mandatory anti-duplication filters (PRD §4.3):
  partner2Code=0&customsCode=C00&motCode=0

Verified live behaviour of the Public Preview endpoint (2026-12):
  * ``period`` accepts ONE year per request (comma-separated multi-year -> HTTP 400).
  * ``partnerCode``, ``reporterCode`` and ``cmdCode`` accept comma lists.
  * Burst requests faster than ~2-3s can trigger HTTP 429; a hard "Quota Exceeded" (403) can occur
    after hundreds of calls, so the fetcher is request-frugal: one call per (flow, year) covering
    ALL sector HS codes at once (<= ~250 rows, under the 500-row preview cap), then aggregates
    per sector locally.

Auto-upgrades to the registered endpoint if COMTRADE_SUBSCRIPTION_KEY is present.
Zero mock data; honest lag disclosure; never overwrites a richer snapshot with an empty run.
"""

from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests

from pipeline.atomic_io import atomic_write_json, read_json_if_exists, utc_now_iso

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_URL = "https://comtradeapi.un.org/public/v1/preview/C/A/HS"
SUB_URL = "https://comtradeapi.un.org/data/v1/get/C/A/HS"


class ComtradeQuotaExceeded(RuntimeError):
    pass


def _get_endpoint_and_headers() -> tuple[str, dict[str, str], bool]:
    key = os.environ.get("COMTRADE_SUBSCRIPTION_KEY", "").strip()
    headers = {"User-Agent": "asean-market-timing-observatory/1.0"}
    if key:
        headers["Ocp-Apim-Subscription-Key"] = key
        return SUB_URL, headers, True
    return PUBLIC_URL, headers, False


def _query_comtrade(
    sess: requests.Session,
    url: str,
    params: dict[str, Any],
    *,
    timeout_s: float = 40.0,
    max_retries: int = 4,
) -> list[dict[str, Any]]:
    base_params = {"partner2Code": 0, "customsCode": "C00", "motCode": 0, **params}
    last_exc: Exception | None = None
    for attempt in range(1, max_retries + 1):
        resp = sess.get(url, params=base_params, timeout=timeout_s)
        if resp.status_code == 429 and attempt < max_retries:
            time.sleep(6.0 * attempt)
            continue
        if resp.status_code == 403 and "quota" in resp.text.lower():
            raise ComtradeQuotaExceeded(resp.text[:200])
        try:
            resp.raise_for_status()
        except requests.HTTPError as exc:
            last_exc = exc
            if resp.status_code >= 500 and attempt < max_retries:
                time.sleep(4.0 * attempt)
                continue
            raise
        body = resp.json()
        rows = body.get("data", []) if isinstance(body, dict) else []
        return rows if isinstance(rows, list) else []
    if last_exc:
        raise last_exc
    return []


def _val(row: dict[str, Any]) -> float | None:
    for k in ("primaryValue", "fobvalue", "cifvalue"):
        v = row.get(k)
        if v is not None:
            try:
                return float(v)
            except (TypeError, ValueError):
                continue
    return None


def _yoy(cur: float | None, prev: float | None) -> float | None:
    if cur is None or prev is None or prev <= 0:
        return None
    return round((cur - prev) / prev * 100.0, 2)


def fetch_comtrade(*, root: Path = ROOT, pace_s: float = 3.0) -> dict[str, Any]:
    countries_cfg = json.loads((root / "config" / "countries.json").read_text(encoding="utf-8"))["countries"]
    sectors_cfg = json.loads((root / "config" / "sectors.json").read_text(encoding="utf-8"))["sectors"]

    url, headers, using_sub = _get_endpoint_and_headers()
    sess = requests.Session()
    sess.headers.update(headers)

    current_year = datetime.now(timezone.utc).year
    years = [current_year - 4, current_year - 3, current_year - 2, current_year - 1]

    code_to_iso2 = {int(c["comtrade_code"]): c["iso2"] for c in countries_cfg}
    partners = [c for c in countries_cfg if c["iso2"] != "ID"]
    partner_codes = ",".join(str(int(c["comtrade_code"])) for c in partners)
    all_reporter_codes = ",".join(str(int(c["comtrade_code"])) for c in countries_cfg)

    merch_sectors = [s for s in sectors_cfg if s["trade_mode"] != "not_applicable" and s.get("hs_codes")]
    all_hs = sorted({h for s in merch_sectors for h in s["hs_codes"]})
    all_hs_csv = ",".join(all_hs)

    out_path = root / "data" / "raw" / "comtrade" / "comtrade_asean.json"

    # (reporter_iso2, partner_iso2|'WORLD', year, hs) -> value
    exports: dict[tuple[str, int, str], float] = {}  # (partner_iso2, year, hs)
    imports: dict[tuple[str, int, str], float] = {}  # (reporter_iso2, year, hs)
    errors: list[str] = []
    req_count = 0
    quota_hit = False

    for yr in years:
        for flow in ("X", "M"):
            if quota_hit:
                break
            if req_count > 0:
                time.sleep(pace_s)
            req_count += 1
            if flow == "X":
                params = {"reporterCode": 360, "partnerCode": partner_codes, "flowCode": "X", "cmdCode": all_hs_csv, "period": yr}
            else:
                params = {"reporterCode": all_reporter_codes, "partnerCode": 0, "flowCode": "M", "cmdCode": all_hs_csv, "period": yr}
            try:
                rows = _query_comtrade(sess, url, params)
            except ComtradeQuotaExceeded as exc:
                errors.append(f"{flow}:{yr}:quota_exceeded:{exc}")
                quota_hit = True
                print(f"[comtrade] QUOTA EXCEEDED at flow={flow} year={yr}; stopping.")
                break
            except Exception as exc:
                errors.append(f"{flow}:{yr}:{exc}")
                print(f"[comtrade] ERROR flow={flow} year={yr}: {exc}")
                continue
            print(f"[comtrade] flow={flow} year={yr}: {len(rows)} rows")
            for r in rows:
                v = _val(r)
                if v is None:
                    continue
                cmd = str(r.get("cmdCode"))
                if flow == "X":
                    iso2 = code_to_iso2.get(int(r.get("partnerCode", -1)))
                    if iso2:
                        exports[(iso2, yr, cmd)] = exports.get((iso2, yr, cmd), 0.0) + v
                else:
                    iso2 = code_to_iso2.get(int(r.get("reporterCode", -1)))
                    if iso2:
                        imports[(iso2, yr, cmd)] = imports.get((iso2, yr, cmd), 0.0) + v

    sectors_out: dict[str, Any] = {}
    ok_export_sectors = 0
    ok_import_sectors = 0
    for sec in sectors_cfg:
        sec_id = sec["sector_id"]
        hs = sec.get("hs_codes", [])
        base = {
            "trade_mode": sec["trade_mode"],
            "hs_codes": hs,
            "trade_scope_note": sec["trade_scope_note"],
        }
        if sec["trade_mode"] == "not_applicable" or not hs:
            sectors_out[sec_id] = {**base, "reason": "pure_service_sector_no_merchandise_hs",
                                   "id_exports_to_asean": [], "partner_world_imports": []}
            continue

        def sector_sum(store: dict[tuple[str, int, str], float], iso2: str, yr: int) -> tuple[float | None, int]:
            vals = [store[(iso2, yr, h)] for h in hs if (iso2, yr, h) in store]
            return (round(sum(vals), 2) if vals else None, len(vals))

        exp_rows: list[dict[str, Any]] = []
        for p in partners:
            for yr in years:
                val, n_hs = sector_sum(exports, p["iso2"], yr)
                if val is None:
                    continue
                prev, _ = sector_sum(exports, p["iso2"], yr - 1)
                exp_rows.append({"partner_iso2": p["iso2"], "year": yr, "export_usd": val,
                                 "yoy_pct": _yoy(val, prev), "n_hs_codes_reported": n_hs, "n_hs_codes": len(hs)})
        if exp_rows:
            ok_export_sectors += 1

        imp_rows: list[dict[str, Any]] = []
        for c in countries_cfg:
            iso2 = c["iso2"]
            reported = [yr for yr in years if sector_sum(imports, iso2, yr)[0] is not None]
            if reported:
                latest = max(reported)
                val, n_hs = sector_sum(imports, iso2, latest)
                prev, _ = sector_sum(imports, iso2, latest - 1)
                imp_rows.append({"iso2": iso2, "latest_reported_year": latest,
                                 "reporting_lag_years": max(0, (current_year - 1) - latest),
                                 "import_usd": val, "yoy_pct": _yoy(val, prev), "mirror_fallback_used": False,
                                 "n_hs_codes_reported": n_hs, "n_hs_codes": len(hs)})
            else:
                imp_rows.append({"iso2": iso2, "latest_reported_year": None, "reporting_lag_years": None,
                                 "import_usd": None, "yoy_pct": None, "mirror_fallback_used": False,
                                 "n_hs_codes_reported": 0, "n_hs_codes": len(hs)})
        if any(r["import_usd"] is not None for r in imp_rows):
            ok_import_sectors += 1

        sectors_out[sec_id] = {**base, "reason": None, "id_exports_to_asean": exp_rows, "partner_world_imports": imp_rows}

    # Never overwrite a valid snapshot with an empty run
    if ok_export_sectors == 0 and ok_import_sectors == 0:
        print("[comtrade] No usable data returned; NOT writing snapshot.")
        return {"ok": False, "requests_made": req_count, "errors": errors[:10],
                "kept_existing": out_path.exists(), "quota_hit": quota_hit}

    payload = {
        "schema_version": "1.0.0",
        "source": "UN Comtrade v1 Registered" if using_sub else "UN Comtrade v1 Public Preview",
        "filters": {"partner2Code": 0, "customsCode": "C00", "motCode": 0},
        "years_queried": years,
        "fetched_at_utc": utc_now_iso(),
        "requests_made": req_count,
        "ok_export_sectors": ok_export_sectors,
        "ok_import_sectors": ok_import_sectors,
        "errors_count": len(errors),
        "errors_sample": errors[:15],
        "sectors": sectors_out,
    }
    atomic_write_json(out_path, payload, indent=2)
    print(f"[comtrade] Saved exports for {ok_export_sectors} and imports for {ok_import_sectors} sectors ({req_count} reqs) -> {out_path}")
    return {"ok": True, "ok_export_sectors": ok_export_sectors, "ok_import_sectors": ok_import_sectors,
            "requests_made": req_count, "errors_count": len(errors), "path": str(out_path)}


def main() -> int:
    res = fetch_comtrade()
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
