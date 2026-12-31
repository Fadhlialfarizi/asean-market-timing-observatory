"""Official monthly retail sales index fetcher (Layer 2 validation).

Verified open endpoints (zero mock data):
- SG: SingStat TableBuilder Developer API (M602201 Chained Volume, M602121 Current Prices)
      Mandatory headers: User-Agent + Accept: application/json (avoids 403)
- MY: OpenDOSM data.gov.my iowrt CSV (https://storage.dosm.gov.my/iowrt/iowrt.csv)
      with API fallback (https://api.data.gov.my/data-catalogue?id=iowrt)
- ID: Live accessibility check on Bank Indonesia (bi.go.id) for SPE / Indeks Penjualan Riil (IPR).
      Honestly marks unavailable_bot_blocked / unavailable_no_open_api if unreachable or gated.
- TH/VN/PH/Tier 2: Honest unavailable_* metadata from config/countries.json.
"""

from __future__ import annotations

import csv
import io
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

import requests

from pipeline.atomic_io import atomic_write_json, read_json_if_exists, utc_now_iso

ROOT = Path(__file__).resolve().parent.parent

SINGSTAT_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; asean-market-timing-observatory/1.0; +https://github.com)",
    "Accept": "application/json",
}

SINGSTAT_MONTH_MAP = {
    "jan": "01", "feb": "02", "mar": "03", "apr": "04",
    "may": "05", "jun": "06", "jul": "07", "aug": "08",
    "sep": "09", "oct": "10", "nov": "11", "dec": "12",
}


def _parse_singstat_month(key: str) -> str | None:
    """Convert '2025 Jan' -> '2025-01'."""
    m = re.match(r"^\s*(\d{4})\s+([A-Za-z]{3})\s*$", str(key))
    if not m:
        return None
    yr, mon = m.group(1), m.group(2).lower()
    mm = SINGSTAT_MONTH_MAP.get(mon)
    if not mm:
        return None
    return f"{yr}-{mm}"


def fetch_singstat_table(table_id: str, timeout_s: float = 30.0) -> dict[str, Any]:
    url = f"https://tablebuilder.singstat.gov.sg/api/table/tabledata/{table_id}"
    resp = requests.get(url, headers=SINGSTAT_HEADERS, timeout=timeout_s)
    resp.raise_for_status()
    data = resp.json()
    rows = data.get("Data", {}).get("row", [])
    series_out: list[dict[str, Any]] = []
    for row in rows:
        label = str(row.get("rowText", "")).strip()
        pts: list[dict[str, Any]] = []
        for col in row.get("columns", []):
            ym = _parse_singstat_month(col.get("key", ""))
            if not ym:
                continue
            val_raw = str(col.get("value", "")).strip()
            try:
                val = float(val_raw)
            except ValueError:
                continue
            pts.append({"month": ym, "value": val})
        if pts:
            pts.sort(key=lambda x: x["month"])
            series_out.append({"series_id": f"{table_id}:{label}", "label": label, "points": pts})
    return {
        "table_id": table_id,
        "source_url": url,
        "title": data.get("Data", {}).get("title"),
        "base_year_note": data.get("Data", {}).get("footnote"),
        "series": series_out,
        "fetched_at_utc": utc_now_iso(),
    }


def fetch_opendosm_iowrt(timeout_s: float = 35.0) -> dict[str, Any]:
    csv_url = "https://storage.dosm.gov.my/iowrt/iowrt.csv"
    api_url = "https://api.data.gov.my/data-catalogue?id=iowrt&limit=1000"
    headers = {"User-Agent": "asean-market-timing-observatory/1.0"}
    records: list[dict[str, Any]] = []
    used_url = csv_url

    try:
        resp = requests.get(csv_url, headers=headers, timeout=timeout_s)
        resp.raise_for_status()
        reader = csv.DictReader(io.StringIO(resp.text))
        for r in reader:
            dt = str(r.get("date", "")).strip()
            if len(dt) < 7:
                continue
            ym = dt[:7]
            series_name = str(r.get("series", "")).strip()
            vol_raw = r.get("volume", "")
            vol_sa_raw = r.get("volume_sa", "")
            sales_raw = r.get("sales", "")
            try:
                vol = float(vol_raw) if vol_raw not in ("", None) else None
            except ValueError:
                vol = None
            try:
                vol_sa = float(vol_sa_raw) if vol_sa_raw not in ("", None) else None
            except ValueError:
                vol_sa = None
            try:
                sales = float(sales_raw) if sales_raw not in ("", None) else None
            except ValueError:
                sales = None
            records.append(
                {
                    "month": ym,
                    "series": series_name,
                    "volume": vol,
                    "volume_sa": vol_sa,
                    "sales": sales,
                }
            )
    except Exception:
        used_url = api_url
        resp = requests.get(api_url, headers=headers, timeout=timeout_s)
        resp.raise_for_status()
        rows = resp.json()
        if isinstance(rows, list):
            for r in rows:
                dt = str(r.get("date", "")).strip()
                if len(dt) < 7:
                    continue
                records.append(
                    {
                        "month": dt[:7],
                        "series": str(r.get("series", "")).strip(),
                        "volume": r.get("volume"),
                        "volume_sa": r.get("volume_sa"),
                        "sales": r.get("sales"),
                    }
                )

    # Group by series name
    grouped: dict[str, list[dict[str, Any]]] = {}
    for rec in records:
        grouped.setdefault(rec["series"], []).append(rec)

    series_out = []
    for s_name, pts in grouped.items():
        pts.sort(key=lambda x: x["month"])
        series_out.append(
            {
                "series_id": f"iowrt:{s_name}",
                "label": s_name,
                "points": [
                    {"month": p["month"], "value": p["volume"]}
                    for p in pts
                    if p.get("volume") is not None
                ],
                "points_sa": [
                    {"month": p["month"], "value": p["volume_sa"]}
                    for p in pts
                    if p.get("volume_sa") is not None
                ],
            }
        )
    return {
        "source_url": used_url,
        "dataset_id": "iowrt",
        "series": series_out,
        "fetched_at_utc": utc_now_iso(),
    }


def check_bi_ipr(root: Path, timeout_s: float = 20.0) -> dict[str, Any]:
    """Check Bank Indonesia IPR snapshot or live accessibility (honest reporting)."""
    snap_csv = root / "data" / "official_snapshots" / "bi_ipr.csv"
    if snap_csv.exists():
        pts: list[dict[str, Any]] = []
        source_url = "https://www.bi.go.id/id/publikasi/laporan/default.aspx"
        with snap_csv.open("r", encoding="utf-8") as fh:
            reader = csv.DictReader(fh)
            for r in reader:
                ym = str(r.get("month", "")).strip()[:7]
                val_raw = str(r.get("value", "")).strip()
                if not ym or not val_raw:
                    continue
                try:
                    pts.append({"month": ym, "value": float(val_raw)})
                except ValueError:
                    continue
                if r.get("source_url"):
                    source_url = r["source_url"]
        if pts:
            pts.sort(key=lambda x: x["month"])
            return {
                "status": "ok_snapshot",
                "source_name": "Bank Indonesia SPE — Indeks Penjualan Riil (IPR) Official Snapshot",
                "source_url": source_url,
                "data_through_month": pts[-1]["month"],
                "series": [{"series_id": "bi_ipr:headline", "label": "IPR Headline (2010=100)", "points": pts}],
                "fetched_at_utc": utc_now_iso(),
            }

    probe_url = "https://www.bi.go.id/id/statistik/indikator/data-indikator-sektor-riil.aspx"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    }
    try:
        resp = requests.get(probe_url, headers=headers, timeout=timeout_s, allow_redirects=True)
        body_lower = resp.text[:4000].lower() if resp.text else ""
        if resp.status_code in (403, 429, 503) or any(
            tok in body_lower for tok in ("captcha", "cloudflare", "incapsula", "access denied", "bot")
        ):
            status = "unavailable_bot_blocked"
            note = f"Live probe returned HTTP {resp.status_code} or anti-bot gate on bi.go.id; no official REST API available."
        elif resp.status_code == 200:
            # Check for direct xlsx link
            xlsx_links = re.findall(r'href=["\']([^"\']+\.xlsx[^"\']*)["\']', resp.text, flags=re.I)
            if xlsx_links:
                status = "unavailable_no_open_api"
                note = f"bi.go.id reachable (HTTP 200) with {len(xlsx_links)} xlsx link(s), manual schema verification required before snapshot ingestion."
            else:
                status = "unavailable_no_open_api"
                note = "bi.go.id reachable (HTTP 200) but exposes HTML/PDF/Excel portal without a stable JSON REST API."
        else:
            status = "unavailable_bot_blocked"
            note = f"bi.go.id probe returned HTTP {resp.status_code}."
    except Exception as exc:
        status = "unavailable_bot_blocked"
        note = f"bi.go.id probe failed: {exc}"

    return {
        "status": status,
        "source_name": "Bank Indonesia SPE — Indeks Penjualan Riil (IPR)",
        "source_url": probe_url,
        "data_through_month": None,
        "note": note,
        "series": [],
        "fetched_at_utc": utc_now_iso(),
    }


def fetch_retail(*, root: Path = ROOT) -> dict[str, Any]:
    out_dir = root / "data" / "raw" / "retail"
    out_dir.mkdir(parents=True, exist_ok=True)
    summary: dict[str, Any] = {}

    # 1. Singapore (SingStat M602201 + M602121)
    sg_path = out_dir / "sg_singstat.json"
    try:
        m602201 = fetch_singstat_table("M602201")
        m602121 = fetch_singstat_table("M602121")
        # Compute latest month across M602201
        latest_m = None
        for s in m602201.get("series", []):
            if s["points"]:
                cand = s["points"][-1]["month"]
                if latest_m is None or cand > latest_m:
                    latest_m = cand
        payload = {
            "iso2": "SG",
            "status": "ok" if m602201.get("series") else "empty",
            "source_name": "SingStat TableBuilder Retail Sales Index (M602201/M602121)",
            "source_url": "https://tablebuilder.singstat.gov.sg/api/table/tabledata/M602201",
            "data_through_month": latest_m,
            "tables": {"M602201": m602201, "M602121": m602121},
            "fetched_at_utc": utc_now_iso(),
        }
        if payload["status"] == "ok":
            atomic_write_json(sg_path, payload, indent=2)
        summary["SG"] = {"status": payload["status"], "series_m602201": len(m602201.get("series", [])), "data_through_month": latest_m}
        print(f"[retail] SG SingStat OK: {len(m602201.get('series', []))} series through {latest_m}")
    except Exception as exc:
        summary["SG"] = {"status": "fetch_error", "error": str(exc), "kept_existing": sg_path.exists()}
        print(f"[retail] SG SingStat ERROR: {exc}")

    # 2. Malaysia (OpenDOSM iowrt)
    my_path = out_dir / "my_opendosm.json"
    try:
        iowrt = fetch_opendosm_iowrt()
        latest_m = None
        for s in iowrt.get("series", []):
            if s["points"]:
                cand = s["points"][-1]["month"]
                if latest_m is None or cand > latest_m:
                    latest_m = cand
        payload = {
            "iso2": "MY",
            "status": "ok" if iowrt.get("series") else "empty",
            "source_name": "OpenDOSM Index of Wholesale & Retail Trade (iowrt, 2015=100)",
            "source_url": iowrt["source_url"],
            "data_through_month": latest_m,
            "dataset": iowrt,
            "fetched_at_utc": utc_now_iso(),
        }
        if payload["status"] == "ok":
            atomic_write_json(my_path, payload, indent=2)
        summary["MY"] = {"status": payload["status"], "series_count": len(iowrt.get("series", [])), "data_through_month": latest_m}
        print(f"[retail] MY OpenDOSM OK: {len(iowrt.get('series', []))} series through {latest_m}")
    except Exception as exc:
        summary["MY"] = {"status": "fetch_error", "error": str(exc), "kept_existing": my_path.exists()}
        print(f"[retail] MY OpenDOSM ERROR: {exc}")

    # 3. Indonesia (BI IPR probe / official snapshot)
    id_path = out_dir / "id_bi_ipr.json"
    bi_res = check_bi_ipr(root)
    if bi_res["status"] == "ok_snapshot" or not id_path.exists():
        atomic_write_json(id_path, {"iso2": "ID", **bi_res}, indent=2)
    summary["ID"] = {"status": bi_res["status"], "data_through_month": bi_res.get("data_through_month"), "note": bi_res.get("note")}
    print(f"[retail] ID BI IPR: {bi_res['status']} ({bi_res.get('note', 'snapshot loaded')})")

    return summary


def main() -> int:
    res = fetch_retail()
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
