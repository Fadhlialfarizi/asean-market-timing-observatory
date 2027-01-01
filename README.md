# ASEAN Market Timing Observatory

**Read Bahasa Indonesia version:** [README.id.md](README.id.md)

An open-data static observatory that tracks seasonality, shifting holiday calendars, trade flows, and 3 dynamic business action windows across **11 ASEAN countries** (including Timor-Leste) and **16 core sectors**. Built for two audiences: Indonesian UMKM owners planning inventory and campaign timing, and data-science reviewers auditing end-to-end time-series rigor.

Everything runs from static JSON files under `docs/data/`. There is no backend server, no paid API requirement, and **zero mock or synthetic data in production**.

---

## Why This Project Exists

Indonesian brands and SMEs run into two recurring timing mistakes:

1. **Static Gregorian planning breaks on moving holidays.** Ramadan and Eid al-Fitr shift roughly 10.88 days earlier each year, Lunar New Year moves up to four weeks, and both collide with e-commerce double-date spikes (`9.9`, `10.10`, `11.11`, `12.12`).
2. **Export research across ASEAN is fragmented.** Market sizing (World Bank), actual bilateral trade (UN Comtrade), official retail volume releases (SingStat, OpenDOSM, BI), and digital demand signals live in separate portals with inconsistent definitions and reporting lags.

This observatory puts those four open layers into one auditable pipeline and static web app (`docs/`), with strict quality gates so sparse markets never get dressed up with fabricated forecasts.

---

## 4 Open Data Layers

| Layer | Source | Frequency | Role & Built-In Honesty Guard |
| :--- | :--- | :--- | :--- |
| **1. Search Interest** | Google Trends Category IDs (`today 5-y`, weekly, language-agnostic) | Twice-weekly cursor sweep | Captures demand timing across 11 languages without keyword bias. Relative index `0–100` per query—**not revenue, GMV, or cross-country absolute volume**. |
| **2. Macro & Retail Validation** | World Bank WDI API v2 (`SP.POP.TOTL`, `NY.GDP.PCAP.CD`, `NE.CON.PRVT.CD`, `IT.NET.USER.ZS`) + open monthly retail volume indices (SingStat `M602201`/`M602121`, OpenDOSM `iowrt`, BI IPR check) | Monthly | Grounds market size with explicit `latest_year` tags and cross-checks Trends direction against official retail volume. Price-only indices (PH GRPI) and PDF-only releases (VN GSO) are explicitly excluded. |
| **3. Merchandise Trade** | UN Comtrade Public API v1 (`partner2Code=0&customsCode=C00&motCode=0`) | Monthly | Bilateral `ID → ASEAN` exports and partner total world imports per sector HS codes. Pure service sectors (`travel_hospitality`, `education_edtech`, `finance_fintech`, `real_estate_property`) are flagged `not_applicable` rather than forced into goods codes. |
| **4. Moving-Holiday Calendar** | Deterministic generator (`hijridate` Umm al-Qura + `lunardate`, 2020–2030) | Static config (`config/holidays_asean.json`) | Shared identically by the Python stats engine and JS frontend for Ramadan/Eid, CNY/Tết, Songkran, Ber Months/Christmas, and Double-Date sales. |

---

## Verified Snapshot Coverage

All figures below are read directly from `docs/data/manifest.json`, `docs/data/overview.json`, `docs/data/cross_country.json`, and `docs/data/validation_retail.json` (generated `2027-01-01T15:54:57Z`, `pipeline_run_id: local-20270101T155457Z`, `target_action_year: 2027`, `partial_refresh: true`):

- **Scope:** `11` ASEAN countries (`6` Tier 1: `ID, MY, SG, TH, VN, PH`; `5` Tier 2: `BN, KH, LA, MM, TL`) × `16` sectors = **`176` series**.
- **Google Trends (`status: partial`):** **`168 / 176` (`95.45%`)** real weekly series persisted (`10 / 11` countries complete at `16 / 16` each, plus `TL` at `8 / 16` before the circuit breaker stopped cleanly on HTTP `429` at `TL/baby_kids_parenting`; max `78.6 KB` gzipped per country file, well under the `250 KB` budget). `baby_kids_parenting` uses official category `1132` (`Family`) after `cat=58`, `1374`, and `115` returned empty `timelineData`.
- **Quality-Gate Eligibility:** **`127`** `full_analytics`, **`40`** `seasonal_only`, **`9`** `macro_only_sparse` (`66.67%` Tier 1 full-analytics coverage; `72` Tier 2 series fetched and unlocked across `BN, KH, LA, MM, TL`).
- **World Bank WDI (`status: ok`):** **`451`** non-null observations (`2015–2027`, 11 countries × 4 indicators; `LA` household consumption populated at `2016`, `MM` has no official `NE.CON.PRVT.CD` release in WDI).
- **UN Comtrade v1 (`status: ok`):** **`12 / 12`** trade-mapped sectors populated (`9` `merchandise_direct`, `3` `proxy_only`; `4` service sectors marked `not_applicable`), fetched in `8` API calls with `0` errors.
- **Upcoming Action Windows (`overview.json`):** `7` `launch_prep` windows starting within the next 90 days; `2` series currently flagging an active 4-week EWMA surge.

### Per-Country Coverage & Retail Validation

| ISO-2 | Tier | Trends Fetched | Full Analytics | Seasonal Only | Macro / Sparse | Country JSON (gz) | Official Retail Validation |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `ID` | 1 | 16 / 16 | 15 | 1 | 0 | 76.8 KB | `unavailable_bot_blocked` (BI IPR) |
| `MY` | 1 | 16 / 16 | 13 | 3 | 0 | 77.0 KB | `validated` (`24` rows, thru `2026-10`, OpenDOSM) |
| `SG` | 1 | 16 / 16 | 3 | 12 | 1 | 64.6 KB | `validated` (`28` rows, thru `2026-10`, SingStat) |
| `TH` | 1 | 16 / 16 | 14 | 2 | 0 | 76.1 KB | `unavailable_requires_token` (BOT RSI) |
| `VN` | 1 | 16 / 16 | 10 | 6 | 0 | 73.5 KB | `unavailable_no_open_api` (GSO) |
| `PH` | 1 | 16 / 16 | 9 | 7 | 0 | 72.3 KB | `unavailable_price_only` (PSA GRPI excluded) |
| `BN` | 2 | 16 / 16 | 13 | 3 | 0 | 75.0 KB | `unavailable` |
| `KH` | 2 | 16 / 16 | 13 | 3 | 0 | 75.2 KB | `unavailable` |
| `LA` | 2 | 16 / 16 | 15 | 1 | 0 | 78.6 KB | `unavailable` |
| `MM` | 2 | 16 / 16 | 15 | 1 | 0 | 75.4 KB | `unavailable` |
| `TL` | 2 | 8 / 16 | 7 | 1 | 8 | 41.0 KB | `unavailable` |

> Notice `SG`: all `16` fetched series were evaluated honestly; `SG/health_wellness_pharma` failed the quantitative quality gate (`low_iqr`) into `macro_only_sparse`, while `12` landed in `seasonal_only`.

### Regime Breakdown (`overview.json`)

- **Tier 1 (`96` series):** `seasonal_only_unclassified`: `31` · `stable`: `30` · `hype_volatile`: `17` · `strong_seasonal`: `15` · `structural_growth`: `2` · `insufficient_data`: `1`.
- **Tier 2 (`80` series):** `stable`: `33` · `hype_volatile`: `17` · `seasonal_only_unclassified`: `9` · `structural_growth`: `9` · `strong_seasonal`: `4` · `insufficient_data`: `8`.

---

## Statistical Methodology & Verified Results

The stats engine (`stats/`, version `1.0.0`) runs in Python 3.12 with `numpy`, `pandas`, `scipy`, `statsmodels`, and `scikit-learn` (multi-core `ProcessPoolExecutor` finished `127` forecasts in `217.71s` on 8 workers):

1. **Preprocessing & Quality Gate:** Maps `"<1"` to `0.5` and `"0"` to `0.0`, keeps ISO week `W53`, avoids blind winsorization, and models on `log1p(Y)` so additive holiday coefficients map cleanly to percentage lifts. Identical gate thresholds apply to Tier 1 and Tier 2.
2. **Decomposition:** Iterative robust backfitting (`STL(period=52, seasonal=13, trend=89, low_pass=53, robust=True)` + `HuberRegressor` on `K=4` Fourier harmonics and country-scoped moving-holiday regressors). Identity `observed ≈ trend + seasonal + holiday + residual` holds within `1e-8` and is checked by CI.
3. **Regime Classification:** Deterministic priority rules using Modified Mann-Kendall (Hamed-Rao), Theil-Sen annualized slope, variance-strength ratios (`F_T`, `F_{S+H}`), MAD Modified Z-score, and Robust EWMA (`λ = 0.25`).
4. **3 Dynamic Action Windows:** Forward 52-week projection using actual shifted holiday dates (`peak_surge`, `launch_prep` 4–8 weeks prior, `cooldown_validation`), with circular peak detection (up to 2 peaks) or `evergreen_no_distinct_peak` when demand is flat.
5. **Cross-Country Clustering & Lead-Lag:**
   - **Ward hierarchical clustering** on z-scored seasonal + holiday profiles across all **11 ASEAN countries** (`cluster_status: "ok"`, `k = 3`, `silhouette_score = 0.3889` `moderate`, **`bootstrap_ari_mean = 0.7497` `stable`**). Unsupervised clustering cleanly recovers ASEAN's three cultural-holiday blocs: **`[BN, ID, MY]`** (Ramadan/Eid), **`[KH, LA, MM, TH]`** (Songkran/Theravada New Year), and **`[PH, SG, TL, VN]`** (CNY/Tết & Year-End/Ber Months).
   - **Pre-whitened AR(p) lead-lag CCF vs `ID`:** `105` eligible pairs, `1,785` hypotheses tested under global Benjamini-Hochberg FDR (`q = 0.05`, `|CCF| >= 0.15`), yielding `36` FDR-significant lag entries. Always tagged with `interpretation_guardrail: "statistical_lead_lag_not_causality"`.
6. **26-Week Forecasting & Conformal Calibration:** Leak-free rolling-origin CV comparing `dhr_ridge_holiday`, `holiday_theta`, and `arimax_fourier_holiday` against `seasonal_naive` (`beat_baseline` requires `MASE_26w < 1.0` and `RelMAE_26w < 0.98`), paired with horizon-bucketed (`h1_4`, `h5_13`, `h14_26`) Conformal Prediction bands.
   - Verified across the `127` `full_analytics` series: **`forecast_beat_baseline_rate: 0.8031`** (80.31%), **`global_conformal_coverage_80: 0.8084`** (80.84%), **`global_conformal_coverage_95: 0.9597`** (95.97%).

---

## Anti-429 Automation & Contract Safety

Two GitHub Actions workflows keep data fresh without tripping rate limits:

- **`.github/workflows/weekly-trends-update.yml`** (`0 3 * * 1,4`, Mondays & Thursdays 03:00 UTC): Sequential priority cursor (`max_series=60`, oldest Tier 1 first), randomized jitter, exponential backoff, HTTP `429` circuit breaker (`consecutive_429 >= 5`), atomic temp-file → `fsync` → `os.replace` writes, and a **never-overwrite guard** that keeps valid snapshots intact against empty/429 responses.
- **`.github/workflows/monthly-macro-trade-update.yml`** (`0 4 5 * *`, 5th of each month 04:00 UTC): Refreshes World Bank WDI, SingStat, OpenDOSM, BI IPR check, UN Comtrade v1, and retail validation.

Both workflows gate commits on `pytest tests/ -q` and `python scripts/validate_contracts.py` (JSON Schema checks, zero `NaN`/`Infinity`, decomposition identity, and `< 250 KB` gzipped per country file).

---

## 12-Language A–Z Lazy i18n & Portfolio Embed

- **Lazy 12-language support (`docs/i18n/<lang>.json`, sorted strictly A–Z):** Defaults to `Bahasa Indonesia` (`id`). All 12 files share `447` leaf keys with zero empty strings and exact `{var}` placeholder parity:
  - *Curated:* `Bahasa Indonesia` (`id`), `English` (`en`).
  - *AI-assisted (badge shown in UI, open to community PRs):* `Bahasa Melayu` (`ms`), `Burmese (မြန်မာဘာသာ)` (`my`), `Filipino / Tagalog` (`tl`), `Khmer (ភាសាខ្មែរ)` (`km`), `Lao (ພາສາລາວ)` (`lo`), `Mandarin (中文)` (`zh`), `Tamil (தமிழ்)` (`ta`), `Tetum` (`tet`), `Thai (ไทย)` (`th`), `Vietnamese (Tiếng Việt)` (`vi`).
- **On-demand non-Latin fonts:** Initial `id` / `en` loads send zero requests for Myanmar, Khmer, Lao, Han, Tamil, or Thai webfonts; fonts inject only when that language is selected.
- **Embed protocol:** Synchronous inline `<head>` script detects iframe context and sets `html.is-embedded` to trim chrome; `docs/js/embed.js` listens for `{ type: "portfolio-embed-visibility", visible }` messages to toggle `html.is-embed-hidden` and pause CSS animations / `rAF` loops when off-screen.

---

## Repository Layout

```text
asean-market-timing-observatory/
├── .github/workflows/     # weekly-trends-update.yml, monthly-macro-trade-update.yml
├── config/                # countries.json (11), sectors.json (16+), holidays_asean.json (2020–2030)
├── schemas/               # 9 JSON Schemas validating configs and docs/data/*
├── pipeline/              # Fetchers, TrendsClient, atomic_io, never-overwrite guard, CLI runners
├── stats/                 # 11-module statistical engine + web JSON exporter
├── scripts/               # build_holidays.py, validate_contracts.py
├── data/                  # raw/ open-data snapshots + state/fetch_cursor.json
├── docs/                  # 100% static GitHub Pages app (index.html, css/, js/, i18n/, data/, design/)
└── tests/                 # 9 pytest suites + conftest.py + tests/js/test_i18n_and_frontend.mjs
```

---

## Local Run & Top-Up Commands

```powershell
# 1. Serve the static observatory locally
python -m http.server 8000 --directory docs

# 2. Fetch the next Google Trends cursor shard (VN remaining + PH + Tier 2)
.venv\Scripts\python.exe -m pipeline.run_weekly --mode local --max-series 60

# 3. Refresh monthly open macro, retail, and UN Comtrade layers
.venv\Scripts\python.exe -m pipeline.run_monthly

# 4. Recompute statistics and export docs/data/*.json
.venv\Scripts\python.exe -m stats.run_stats

# 5. Run all quality gates
.venv\Scripts\pytest.exe tests/ -q
.venv\Scripts\python.exe scripts/validate_contracts.py
node tests/js/test_i18n_and_frontend.mjs
```

Adding sector #17+ requires only appending a valid object to `config/sectors.json` (plus optional translations in `docs/i18n/<lang>.json`); the pipeline, stats engine, contract validator, and frontend iterate dynamically.

---

## Honest Limitations & Disclaimer

- **Google Trends ≠ revenue or GMV:** Indices (`0–100`) measure relative search interest per query and cannot be compared across countries or sectors as absolute market size.
- **Partial initial coverage:** `PH` and all Tier 2 markets (`BN, KH, LA, MM, TL`) remain queued in `data/state/fetch_cursor.json` because Google Trends throttles rapid sweeps with HTTP `429`. Re-run the weekly cursor command to advance coverage safely.
- **Official retail access gaps:** Bank Indonesia IPR blocked automated downloads (`unavailable_bot_blocked`), Thailand BOT requires a registered API token, Vietnam GSO has no open REST API, and Philippines PSA GRPI tracks prices rather than volume.
- **Hijri calendar variance:** Umm al-Qura dates (`hijridate`) can differ by ±1 day from national moonsighting declarations in `ID`, `MY`, and `BN`.
- **Lead-lag ≠ causality:** Pre-whitened residual correlations identify historical statistical lead-lag only, not economic causation.
- **Not financial advice:** This observatory is an open-data market research aid—not investment advice, export tax/legal guidance, or a guarantee of sales performance.
