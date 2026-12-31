"""Layer 1 (Google Trends) vs Layer 2 (Official Monthly Retail Sales Index) validation.

Implements PRD Section 5.7 strictly:
- Day-weighted weekly-to-monthly aggregation requiring >= 21 observed days in month m.
- Exact YYYY-MM alignment between Google Trends monthly aggregate and official retail index.
- Two stationary transforms: YoY % change ("yoy_pct") and linear-detrended log-index ("detrended_level").
- Lag 0 (contemporaneous) and Lag +1 (Trends leads retail by 1 month).
- Pearson r & p-value, Spearman rho & p-value.
- Honest overlap rules (>=24 ok, 12..23 low_sample_warning=True, <12 insufficient_overlap).
- Honest unavailable_* statuses for countries without open monthly retail volume APIs.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Mapping, Sequence

import numpy as np
from scipy.stats import pearsonr, spearmanr


def aggregate_weekly_to_monthly_day_weighted(
    week_start_dates: Sequence[date],
    values: Sequence[float] | np.ndarray,
    min_days_per_month: int = 21,
) -> dict[str, float]:
    """Aggregate weekly series to monthly averages weighted by exact days falling in each month.

    Emits month m ('YYYY-MM') ONLY if total observed days in month m >= min_days_per_month (21).
    """
    weighted_sum: dict[str, float] = {}
    day_counts: dict[str, int] = {}

    for monday, val in zip(week_start_dates, values):
        fval = float(val)
        if not np.isfinite(fval):
            continue
        for offset in range(7):
            d = monday + timedelta(days=offset)
            ym = f"{d.year:04d}-{d.month:02d}"
            weighted_sum[ym] = weighted_sum.get(ym, 0.0) + fval
            day_counts[ym] = day_counts.get(ym, 0) + 1

    monthly: dict[str, float] = {}
    for ym in sorted(weighted_sum.keys()):
        if day_counts[ym] >= min_days_per_month:
            monthly[ym] = weighted_sum[ym] / day_counts[ym]
    return monthly


def _prev_month(ym: str, months_back: int = 1) -> str:
    yr = int(ym[:4])
    mo = int(ym[5:7])
    total = yr * 12 + (mo - 1) - months_back
    return f"{total // 12:04d}-{(total % 12) + 1:02d}"


def compute_yoy_pct(monthly: Mapping[str, float]) -> dict[str, float]:
    """Stationary transform 1: YoY % change matching exact 12-month-prior YYYY-MM."""
    out: dict[str, float] = {}
    for ym in sorted(monthly.keys()):
        prev = _prev_month(ym, 12)
        if prev in monthly:
            cur_v = float(monthly[ym])
            prev_v = float(monthly[prev])
            if np.isfinite(cur_v) and np.isfinite(prev_v) and prev_v > 0.0:
                out[ym] = ((cur_v / prev_v) - 1.0) * 100.0
    return out


def compute_detrended_log_index(monthly: Mapping[str, float]) -> dict[str, float]:
    """Stationary transform 2: linear OLS detrend of log1p(value) over chronological months."""
    months = sorted(ym for ym, v in monthly.items() if np.isfinite(float(v)) and float(v) >= 0.0)
    if len(months) < 3:
        return {}
    vals = np.array([np.log1p(float(monthly[m])) for m in months], dtype=np.float64)
    t_idx = np.array([int(m[:4]) * 12 + int(m[5:7]) for m in months], dtype=np.float64)
    t_idx = t_idx - t_idx[0]
    slope, intercept = np.polyfit(t_idx, vals, 1)
    resid = vals - (slope * t_idx + intercept)
    return {m: float(r) for m, r in zip(months, resid)}


def correlate_monthly_series(
    trends_monthly: Mapping[str, float],
    retail_monthly: Mapping[str, float],
    sector_id: str,
    retail_series_id: str,
    scope_alignment: str = "broad_headline_proxy",
) -> list[dict[str, Any]]:
    """Compute Pearson & Spearman correlations across transforms (yoy_pct, detrended_level)
    and lags (0 contemporaneous, +1 Trends leads retail by 1 month)."""
    transforms = [
        ("yoy_pct", compute_yoy_pct(trends_monthly), compute_yoy_pct(retail_monthly)),
        ("detrended_level", compute_detrended_log_index(trends_monthly), compute_detrended_log_index(retail_monthly)),
    ]

    results: list[dict[str, Any]] = []
    for transform_name, tr_map, rt_map in transforms:
        for lag in (0, 1):
            aligned_months: list[str] = []
            x_vals: list[float] = []
            y_vals: list[float] = []
            for ym in sorted(rt_map.keys()):
                tr_ym = _prev_month(ym, lag) if lag > 0 else ym
                if tr_ym in tr_map:
                    xv = float(tr_map[tr_ym])
                    yv = float(rt_map[ym])
                    if np.isfinite(xv) and np.isfinite(yv):
                        aligned_months.append(ym)
                        x_vals.append(xv)
                        y_vals.append(yv)

            n_months = len(aligned_months)
            if n_months < 12:
                continue

            x_arr = np.asarray(x_vals, dtype=np.float64)
            y_arr = np.asarray(y_vals, dtype=np.float64)
            if float(np.std(x_arr)) < 1e-12 or float(np.std(y_arr)) < 1e-12:
                continue

            pr, pp = pearsonr(x_arr, y_arr)
            sr, sp = spearmanr(x_arr, y_arr)
            if not (np.isfinite(pr) and np.isfinite(pp) and np.isfinite(sr) and np.isfinite(sp)):
                continue

            results.append(
                {
                    "sector_id": sector_id,
                    "retail_series_id": retail_series_id,
                    "scope_alignment": scope_alignment,
                    "transform": transform_name,
                    "lag_months": int(lag),
                    "pearson_r": round(float(pr), 4),
                    "pearson_p": round(float(pp), 6),
                    "spearman_rho": round(float(sr), 4),
                    "spearman_p": round(float(sp), 6),
                    "n_months": int(n_months),
                    "overlap_start_month": aligned_months[0],
                    "overlap_end_month": aligned_months[-1],
                    "low_sample_warning": bool(n_months < 24),
                    "caveat_key": "scope_mismatch_trends_vs_retail",
                }
            )
    return results


# Keyword matching rules to map sectors to official SingStat / OpenDOSM / BI retail sub-series
SECTOR_RETAIL_KEYWORDS: dict[str, list[tuple[str, tuple[str, ...], str]]] = {
    "SG": [
        ("fashion_apparel", ("wearing apparel", "footwear", "apparel"), "sector_matched"),
        ("food_beverage", ("food & alcohol", "food & beverage", "supermarkets", "food"), "sector_matched"),
        ("tech_electronics", ("computer", "telecommunications"), "sector_matched"),
        ("home_living", ("furniture", "household"), "sector_matched"),
        ("beauty_personal_care", ("cosmetics", "toiletries"), "sector_matched"),
        ("health_wellness_pharma", ("cosmetics", "medical", "optical"), "broad_headline_proxy"),
        ("automotive_mobility", ("motor vehicles",), "sector_matched"),
        ("gaming_toys_hobbies", ("recreational", "watches", "jewellery"), "broad_headline_proxy"),
    ],
    "MY": [
        ("automotive_mobility", ("motor",), "sector_matched"),
        ("food_beverage", ("retail",), "broad_headline_proxy"),
        ("fashion_apparel", ("retail",), "broad_headline_proxy"),
        ("tech_electronics", ("retail",), "broad_headline_proxy"),
        ("home_living", ("retail",), "broad_headline_proxy"),
        ("beauty_personal_care", ("retail",), "broad_headline_proxy"),
    ],
    "ID": [
        ("food_beverage", ("fnb", "makanan", "food"), "sector_matched"),
        ("fashion_apparel", ("apparel", "sandang", "pakaian"), "sector_matched"),
        ("tech_electronics", ("ict", "informasi", "komunikasi"), "sector_matched"),
        ("home_living", ("household", "rumah tangga"), "sector_matched"),
        ("automotive_mobility", ("parts", "suku cadang", "motor"), "sector_matched"),
    ],
}


def _collect_series_list(raw_list: Sequence[Any]) -> tuple[dict[str, dict[str, float]], dict[str, str], list[str]]:
    """Parse list of {series_id, label, points: [{month, value}]} into maps."""
    series_maps: dict[str, dict[str, float]] = {}
    labels_by_id: dict[str, str] = {}
    all_months: list[str] = []

    for item in raw_list:
        if not isinstance(item, dict):
            continue
        sid = str(item.get("series_id") or item.get("label") or "headline")
        lbl = str(item.get("label") or sid)
        pts = item.get("points") or []
        m: dict[str, float] = {}
        for pt in pts:
            if not isinstance(pt, dict):
                continue
            ym = str(pt.get("month") or pt.get("date") or "")[:7]
            val = pt.get("value")
            if len(ym) == 7 and val is not None:
                try:
                    fv = float(val)
                    if np.isfinite(fv):
                        m[ym] = fv
                        all_months.append(ym)
                except (TypeError, ValueError):
                    pass
        if m:
            series_maps[sid] = m
            labels_by_id[sid] = lbl
    return series_maps, labels_by_id, all_months


def _extract_retail_series_maps(
    raw_retail_payload: dict[str, Any],
) -> tuple[dict[str, dict[str, float]], dict[str, str], str | None]:
    """Normalize SingStat, OpenDOSM, BI IPR, and generic test payloads into {series_id: {YYYY-MM: float}}."""
    series_maps: dict[str, dict[str, float]] = {}
    labels_by_id: dict[str, str] = {}
    all_months: list[str] = []

    # 1. SingStat layout: {"tables": {"M602201": {"series": [...]}}}
    tables = raw_retail_payload.get("tables")
    if isinstance(tables, dict):
        primary = tables.get("M602201") or next(iter(tables.values()), None)
        if isinstance(primary, dict) and isinstance(primary.get("series"), list):
            sm, lb, ms = _collect_series_list(primary["series"])
            series_maps.update(sm)
            labels_by_id.update(lb)
            all_months.extend(ms)

    # 2. OpenDOSM layout: {"dataset": {"series": [...]}}
    dataset = raw_retail_payload.get("dataset")
    if isinstance(dataset, dict) and isinstance(dataset.get("series"), list):
        sm, lb, ms = _collect_series_list(dataset["series"])
        series_maps.update(sm)
        labels_by_id.update(lb)
        all_months.extend(ms)

    # 3. Direct list layout (BI IPR snapshot): {"series": [{"series_id": ..., "points": [...]}]}
    if isinstance(raw_retail_payload.get("series"), list):
        sm, lb, ms = _collect_series_list(raw_retail_payload["series"])
        series_maps.update(sm)
        labels_by_id.update(lb)
        all_months.extend(ms)

    # 4. Direct dict layout (unit tests / compact format): {"series": {"headline": [{"month": ..., "value": ...}]}}
    if isinstance(raw_retail_payload.get("series"), dict):
        for sid, rows in raw_retail_payload["series"].items():
            if not isinstance(rows, list):
                continue
            m: dict[str, float] = {}
            for row in rows:
                if not isinstance(row, dict):
                    continue
                ym = str(row.get("month") or row.get("date") or "")[:7]
                val = row.get("value")
                if len(ym) == 7 and val is not None:
                    try:
                        fv = float(val)
                        if np.isfinite(fv):
                            m[ym] = fv
                            all_months.append(ym)
                    except (TypeError, ValueError):
                        pass
            if m:
                series_maps[sid] = m
                labels_by_id[sid] = sid

    data_through = max(all_months) if all_months else raw_retail_payload.get("data_through_month")
    return series_maps, labels_by_id, data_through


def _find_matching_series(
    series_maps: Mapping[str, dict[str, float]],
    labels_by_id: Mapping[str, str],
    keywords: Sequence[str],
) -> str | None:
    for sid in series_maps:
        hay = f"{sid} {labels_by_id.get(sid, '')}".lower()
        if any(kw in hay for kw in keywords):
            return sid
    return None


def _pick_headline_series(
    series_maps: Mapping[str, dict[str, float]],
    labels_by_id: Mapping[str, str],
) -> str:
    for kw in ("total", "retail", "headline", "overall"):
        found = _find_matching_series(series_maps, labels_by_id, (kw,))
        if found is not None:
            return found
    return next(iter(series_maps.keys()))


def build_retail_validation(
    countries_config: Sequence[dict[str, Any]],
    trends_weekly_by_pair: Mapping[tuple[str, str], tuple[Sequence[date], np.ndarray]],
    raw_retail_by_country: Mapping[str, dict[str, Any]],
    generated_at_utc: str | None = None,
) -> dict[str, Any]:
    """Assemble docs/data/validation_retail.json for all 11 ASEAN countries honestly."""
    countries_out: dict[str, Any] = {}

    for c_cfg in countries_config:
        cc = c_cfg["iso2"].upper()
        rv_cfg = c_cfg.get("retail_validation", {})
        enabled = bool(rv_cfg.get("enabled", False))
        access_mode = str(rv_cfg.get("access_mode") or "unavailable")
        raw_payload = raw_retail_by_country.get(cc) or {}

        source_name = raw_payload.get("source_name") or rv_cfg.get("source_id") or None
        source_url = raw_payload.get("source_url") or None

        if not enabled:
            status = access_mode if access_mode.startswith("unavailable") else "unavailable"
            countries_out[cc] = {
                "validation_status": status,
                "source_name": source_name,
                "source_url": source_url,
                "data_through_month": None,
                "caveat_key": "scope_mismatch_trends_vs_retail",
                "results": [],
            }
            continue

        raw_status = str(raw_payload.get("status") or "")
        series_maps, labels_by_id, data_through = _extract_retail_series_maps(raw_payload)

        if not series_maps:
            if raw_status.startswith("unavailable"):
                status = raw_status
            elif cc == "ID":
                status = "unavailable_no_open_api"
            else:
                status = "unavailable"
            countries_out[cc] = {
                "validation_status": status,
                "source_name": source_name,
                "source_url": source_url,
                "data_through_month": data_through,
                "caveat_key": "scope_mismatch_trends_vs_retail",
                "results": [],
            }
            continue

        headline_id = _pick_headline_series(series_maps, labels_by_id)
        results: list[dict[str, Any]] = []
        evaluated_sectors: set[str] = set()

        for sector_id, keywords, pref_align in SECTOR_RETAIL_KEYWORDS.get(cc, []):
            if (cc, sector_id) not in trends_weekly_by_pair:
                continue
            ws, vals = trends_weekly_by_pair[(cc, sector_id)]
            tr_monthly = aggregate_weekly_to_monthly_day_weighted(ws, vals, min_days_per_month=21)
            if not tr_monthly:
                continue
            matched = _find_matching_series(series_maps, labels_by_id, keywords)
            if matched is not None:
                use_sid = matched
                use_align = pref_align
            else:
                use_sid = headline_id
                use_align = "broad_headline_proxy"
            results.extend(
                correlate_monthly_series(
                    trends_monthly=tr_monthly,
                    retail_monthly=series_maps[use_sid],
                    sector_id=sector_id,
                    retail_series_id=use_sid,
                    scope_alignment=use_align,
                )
            )
            evaluated_sectors.add(sector_id)

        # Fallback: evaluate any remaining available Trends sector for this country vs headline
        if not results:
            for (c_k, sec_k), (ws, vals) in sorted(trends_weekly_by_pair.items()):
                if c_k != cc or sec_k in evaluated_sectors:
                    continue
                tr_monthly = aggregate_weekly_to_monthly_day_weighted(ws, vals, min_days_per_month=21)
                if not tr_monthly:
                    continue
                results.extend(
                    correlate_monthly_series(
                        trends_monthly=tr_monthly,
                        retail_monthly=series_maps[headline_id],
                        sector_id=sec_k,
                        retail_series_id=headline_id,
                        scope_alignment="broad_headline_proxy",
                    )
                )

        val_status = "validated" if results else "insufficient_overlap"
        countries_out[cc] = {
            "validation_status": val_status,
            "source_name": source_name,
            "source_url": source_url,
            "data_through_month": data_through,
            "caveat_key": "scope_mismatch_trends_vs_retail",
            "results": results,
        }

    payload: dict[str, Any] = {"countries": countries_out}
    if generated_at_utc:
        payload["generated_at_utc"] = generated_at_utc
    return payload
