"""Priority-cursor Google Trends Category ID fetcher (zero mock, atomic, anti-429).

Ordering:
  (country_tier ASC, is_indonesia_first DESC, last_fetched_at ASC NULLS FIRST)
So Indonesia (ID) 16 sectors always run first on a cold cache, then remaining Tier 1
(MY, SG, TH, VN, PH), then Tier 2 (BN, KH, LA, MM, TL).
"""

from __future__ import annotations

import argparse
import json
import random
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pipeline.atomic_io import (
    atomic_write_json,
    read_json_if_exists,
    save_trends_snapshot_guarded,
    utc_now_iso,
)
from pipeline.trends_client import TrendsClient, build_default_trends_client

ROOT = Path(__file__).resolve().parent.parent
CURSOR_PATH = ROOT / "data" / "state" / "fetch_cursor.json"
RAW_TRENDS_DIR = ROOT / "data" / "raw" / "trends"


def _load_configs(root: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    countries = json.loads((root / "config" / "countries.json").read_text(encoding="utf-8"))["countries"]
    sectors = json.loads((root / "config" / "sectors.json").read_text(encoding="utf-8"))["sectors"]
    return countries, sectors


def _load_cursor(cursor_path: Path) -> dict[str, Any]:
    data = read_json_if_exists(cursor_path)
    if isinstance(data, dict) and isinstance(data.get("series"), dict):
        return data
    return {"schema_version": "1.0.0", "updated_at_utc": None, "series": {}}


def _parse_ts_sort_key(ts: str | None) -> tuple[int, str]:
    if not ts:
        return (0, "")
    return (1, ts)


def build_fetch_queue(
    countries: list[dict[str, Any]],
    sectors: list[dict[str, Any]],
    cursor: dict[str, Any],
    *,
    only_countries: set[str] | None = None,
) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    series_state = cursor.get("series", {})
    items: list[tuple[tuple[int, int, int, str, int, str], dict[str, Any], dict[str, Any]]] = []
    for c_idx, c in enumerate(countries):
        iso2 = c["iso2"]
        if only_countries and iso2 not in only_countries:
            continue
        id_priority = 0 if iso2 == "ID" else 1
        for s_idx, s in enumerate(sectors):
            key = f"{iso2}:{s['sector_id']}"
            st = series_state.get(key, {})
            last_ok = st.get("last_fetched_at")
            sort_key = (
                int(c["tier"]),
                id_priority,
                _parse_ts_sort_key(last_ok)[0],
                _parse_ts_sort_key(last_ok)[1],
                c_idx,
                f"{s_idx:03d}_{s['sector_id']}",
            )
            items.append((sort_key, c, s))
    items.sort(key=lambda x: x[0])
    return [(c, s) for _, c, s in items]


def run_fetch_trends(
    *,
    root: Path = ROOT,
    max_series: int = 60,
    countries_filter: set[str] | None = None,
    jitter_min_s: float = 3.0,
    jitter_max_s: float = 6.0,
    batch_size: int = 15,
    batch_cooldown_min_s: float = 20.0,
    batch_cooldown_max_s: float = 35.0,
    client: TrendsClient | None = None,
    timeframe: str = "today 5-y",
) -> dict[str, Any]:
    countries, sectors = _load_configs(root)
    cursor_path = root / "data" / "state" / "fetch_cursor.json"
    raw_dir = root / "data" / "raw" / "trends"
    cursor = _load_cursor(cursor_path)
    queue = build_fetch_queue(countries, sectors, cursor, only_countries=countries_filter)
    target = queue[:max_series]

    tc = client or build_default_trends_client()
    attempted = 0
    succeeded = 0
    guarded_rejected = 0
    rate_limited = 0
    failed = 0
    circuit_opened = False
    failures_detail: list[dict[str, Any]] = []

    for idx, (country, sector) in enumerate(target, start=1):
        iso2 = country["iso2"]
        sec_id = sector["sector_id"]
        cat_id = int(sector["trends_cat_id"])
        key = f"{iso2}:{sec_id}"
        out_path = raw_dir / iso2.lower() / f"{sec_id}.json"

        # Respectful jitter & batch cooldown (skip before very first request)
        if idx > 1:
            if batch_size > 0 and (idx - 1) % batch_size == 0:
                cd = random.uniform(batch_cooldown_min_s, batch_cooldown_max_s)
                print(f"[trends] batch cooldown {cd:.1f}s after {idx - 1} requests")
                time.sleep(cd)
            else:
                time.sleep(random.uniform(jitter_min_s, jitter_max_s))

        attempted += 1
        res = tc.fetch_category_series(geo=country["trends_geo"], cat_id=cat_id, timeframe=timeframe)
        now_iso = utc_now_iso()
        prev = cursor["series"].get(key, {})

        if res.ok:
            payload = {
                "schema_version": "1.0.0",
                "iso2": iso2,
                "trends_geo": country["trends_geo"],
                "sector_id": sec_id,
                "trends_cat_id": cat_id,
                "timeframe": timeframe,
                "fetched_at_utc": now_iso,
                "data_through_date": res.data_through_date,
                "source": "google_trends_category_explore",
                "points": res.points,
            }
            saved, guard_reason = save_trends_snapshot_guarded(
                out_path,
                payload,
                http_status=res.http_status,
                points_key="points",
                value_key="value",
            )
            if saved:
                succeeded += 1
                cursor["series"][key] = {
                    "last_fetched_at": now_iso,
                    "last_attempt_at": now_iso,
                    "data_through_date": res.data_through_date,
                    "fetch_status": "ok",
                    "consecutive_failures": 0,
                    "n_points": len(res.points),
                }
                print(f"[trends] ({idx}/{len(target)}) OK {iso2}/{sec_id} (cat={cat_id}): {len(res.points)} pts through {res.data_through_date}")
            else:
                guarded_rejected += 1
                cursor["series"][key] = {
                    "last_fetched_at": prev.get("last_fetched_at"),
                    "last_attempt_at": now_iso,
                    "data_through_date": prev.get("data_through_date"),
                    "fetch_status": f"guard_rejected_{guard_reason}",
                    "consecutive_failures": int(prev.get("consecutive_failures", 0)) + 1,
                    "n_points": prev.get("n_points", 0),
                }
                print(f"[trends] ({idx}/{len(target)}) GUARD REJECTED {iso2}/{sec_id}: {guard_reason}")
        else:
            if res.status in ("rate_limited", "circuit_open"):
                rate_limited += 1
            else:
                failed += 1
            status_label = "rate_limited" if res.status in ("rate_limited", "circuit_open") else res.status
            cursor["series"][key] = {
                "last_fetched_at": prev.get("last_fetched_at"),
                "last_attempt_at": now_iso,
                "data_through_date": prev.get("data_through_date"),
                "fetch_status": "cached_fallback" if out_path.exists() else status_label,
                "last_error": res.error_message,
                "consecutive_failures": int(prev.get("consecutive_failures", 0)) + 1,
                "n_points": prev.get("n_points", 0),
            }
            failures_detail.append({"key": key, "status": res.status, "http_status": res.http_status, "error": res.error_message})
            print(f"[trends] ({idx}/{len(target)}) FAIL {iso2}/{sec_id}: {res.status} ({res.error_message})")

            # Persist cursor incrementally after each failure too
            cursor["updated_at_utc"] = now_iso
            atomic_write_json(cursor_path, cursor, indent=2)

            if res.status == "circuit_open":
                circuit_opened = True
                print("[trends] Circuit breaker opened; stopping early and keeping existing valid snapshots.")
                break

        # Persist cursor incrementally so progress survives interruption
        if idx % 5 == 0 or idx == len(target):
            cursor["updated_at_utc"] = utc_now_iso()
            atomic_write_json(cursor_path, cursor, indent=2)

    cursor["updated_at_utc"] = utc_now_iso()
    atomic_write_json(cursor_path, cursor, indent=2)

    summary = {
        "attempted": attempted,
        "succeeded": succeeded,
        "guarded_rejected": guarded_rejected,
        "rate_limited": rate_limited,
        "failed": failed,
        "circuit_opened": circuit_opened,
        "total_cached_files": len(list(raw_dir.rglob("*.json"))) if raw_dir.exists() else 0,
        "failures_sample": failures_detail[:10],
        "finished_at_utc": utc_now_iso(),
    }
    atomic_write_json(root / "data" / "state" / "last_trends_run.json", summary, indent=2)
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch Google Trends Category ID weekly series.")
    parser.add_argument("--max-series", type=int, default=60)
    parser.add_argument("--countries", type=str, default="", help="Comma-separated ISO2 filter, e.g. ID,MY,SG")
    parser.add_argument("--jitter-min", type=float, default=3.0)
    parser.add_argument("--jitter-max", type=float, default=6.0)
    parser.add_argument("--batch-size", type=int, default=15)
    parser.add_argument("--cooldown-min", type=float, default=20.0)
    parser.add_argument("--cooldown-max", type=float, default=35.0)
    args = parser.parse_args()

    c_filter = {x.strip().upper() for x in args.countries.split(",") if x.strip()} or None
    summary = run_fetch_trends(
        max_series=args.max_series,
        countries_filter=c_filter,
        jitter_min_s=args.jitter_min,
        jitter_max_s=args.jitter_max,
        batch_size=args.batch_size,
        batch_cooldown_min_s=args.cooldown_min,
        batch_cooldown_max_s=args.cooldown_max,
    )
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
