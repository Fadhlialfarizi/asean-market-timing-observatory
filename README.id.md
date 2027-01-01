# ASEAN Market Timing Observatory

**Baca versi Bahasa Inggris:** [README.md](README.md)

Observatorium web statis berbasis data terbuka yang memantau musiman, pergeseran hari raya bergerak, arus perdagangan, dan **3 jendela aksi bisnis dinamis** di **11 negara ASEAN** (termasuk Timor-Leste) serta **16 sektor inti**. Proyek ini dirancang untuk dua pembaca: pelaku UMKM Indonesia yang merencanakan stok dan kampanye, serta rekruter/praktisi data science yang menilai disiplin metodologi *end-to-end*.

Seluruh antarmuka membaca file JSON statis di folder `docs/data/`. Tidak ada server backend, tidak memerlukan API berbayar, dan **nol data dummy atau sintetis di produksi**.

---

## Masalah yang Ingin Dipecahkan

Pelaku usaha dan UMKM Indonesia sering terjebak pada dua kesalahan penentuan waktu (*timing*):

1. **Kalender Masehi statis meleset saat menghadapi hari raya bergerak.** Ramadan dan Idul Fitri bergeser ~10,88 hari lebih awal setiap tahun, Imlek bergeser hingga empat minggu, lalu bertumpuk dengan promo *double-date* (`9.9`, `10.10`, `11.11`, `12.12`).
2. **Data riset ekspor ASEAN tersebar.** Indikator ukuran pasar (World Bank), perdagangan bilateral (UN Comtrade), indeks ritel resmi (SingStat, OpenDOSM, BI), dan sinyal pencarian digital berada di portal berbeda dengan jeda pelaporan yang tidak seragam.

Observatorium ini menyatukan keempat lapis data terbuka tersebut dalam satu pipeline otomatis dan situs statis (`docs/`), lengkap dengan *quality gate* ketat agar pasar dengan data tipis tidak pernah diberi proyeksi rekaan.

---

## 4 Lapis Data Terbuka

| Lapis | Sumber | Jadwal | Fungsi & Batas Kejujuran |
| :--- | :--- | :--- | :--- |
| **1. Minat Pencarian** | Google Trends Category ID (`today 5-y`, mingguan, bebas bahasa) | 2× seminggu (*cursor sweep*) | Mengukur ritme permintaan lintas 11 bahasa tanpa bias kata kunci. Indeks relatif `0–100` per kueri—**bukan omzet, GMV, atau ukuran pasar absolut antarnegara**. |
| **2. Makro & Validasi Ritel** | World Bank WDI API v2 (`SP.POP.TOTL`, `NY.GDP.PCAP.CD`, `NE.CON.PRVT.CD`, `IT.NET.USER.ZS`) + indeks volume ritel bulanan terbuka (SingStat `M602201`/`M602121`, OpenDOSM `iowrt`, cek BI IPR) | Bulanan | Memberi konteks makro dengan label `latest_year` eksplisit dan memvalidasi arah Google Trends terhadap data ritel resmi. Indeks harga saja (PSA GRPI Filipina) dan rilis PDF (GSO Vietnam) sengaja dikecualikan. |
| **3. Perdagangan Barang** | UN Comtrade Public API v1 (`partner2Code=0&customsCode=C00&motCode=0`) | Bulanan | Ekspor bilateral `ID → ASEAN` dan total impor dunia mitra berdasarkan kode HS. Empat sektor jasa murni (`travel_hospitality`, `education_edtech`, `finance_fintech`, `real_estate_property`) ditandai `not_applicable`, bukan dipaksakan ke kode barang fisik. |
| **4. Kalender Hari Raya** | Generator deterministik (`hijridate` Umm al-Qura + `lunardate`, 2020–2030) | Konfigurasi statis (`config/holidays_asean.json`) | Dipakai bersama oleh mesin statistika Python dan frontend JS untuk Ramadan/Idul Fitri, Imlek/Tết, Songkran, Ber Months/Natal, dan Double-Date. |

---

## Cakupan Snapshot Terverifikasi

Seluruh angka di bawah diambil langsung dari `docs/data/manifest.json`, `docs/data/overview.json`, `docs/data/cross_country.json`, dan `docs/data/validation_retail.json` (dibangun `2027-01-01T15:54:57Z`, `pipeline_run_id: local-20270101T155457Z`, `target_action_year: 2027`, `partial_refresh: true`):

- **Ruang lingkup:** `11` negara ASEAN (`6` Tier 1: `ID, MY, SG, TH, VN, PH`; `5` Tier 2: `BN, KH, LA, MM, TL`) × `16` sektor = **`176` seri**.
- **Google Trends (`status: partial`):** **`168 / 176` (`95,45%`)** seri mingguan nyata tersimpan (`10 / 11` negara lengkap `16 / 16` sektor, ditambah `TL` `8 / 16` sebelum *circuit breaker* berhenti rapi pada HTTP `429` di `TL/baby_kids_parenting`; ukuran maksimum `78,6 KB` gzipped per file negara, jauh di bawah batas `250 KB`). Kategori `baby_kids_parenting` memakai kategori resmi `1132` (`Family`) setelah `cat=58`, `1374`, dan `115` mengembalikan `timelineData` kosong.
- **Kelayakan *Quality Gate*:** **`127`** `full_analytics`, **`40`** `seasonal_only`, **`9`** `macro_only_sparse` (`66,67%` cakupan analitik penuh Tier 1; `72` seri Tier 2 terbuka pada `BN, KH, LA, MM, TL`).
- **World Bank WDI (`status: ok`):** **`451`** observasi non-kosong (`2015–2027`, 11 negara × 4 indikator; konsumsi rumah tangga `LA` terisi tahun `2016`, sedangkan `MM` memang belum memiliki rilis resmi `NE.CON.PRVT.CD` di WDI).
- **UN Comtrade v1 (`status: ok`):** **`12 / 12`** sektor barang/proksi terisi (`9` `merchandise_direct`, `3` `proxy_only`; `4` sektor jasa ditandai `not_applicable`), selesai dalam `8` panggilan API dengan `0` error.
- **Jendela Aksi Terdekat (`overview.json`):** `7` jendela `launch_prep` dimulai dalam 90 hari ke depan; `2` seri sedang menyalakan sinyal lonjakan EWMA 4 minggu terakhir.

### Cakupan per Negara & Validasi Ritel

| ISO-2 | Tier | Trends Ditarik | Analitik Penuh | Musiman Saja | Makro / Tipis | JSON Negara (gz) | Validasi Ritel Resmi |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `ID` | 1 | 16 / 16 | 15 | 1 | 0 | 76,8 KB | `unavailable_bot_blocked` (BI IPR) |
| `MY` | 1 | 16 / 16 | 13 | 3 | 0 | 77,0 KB | `validated` (`24` baris, s.d. `2026-10`, OpenDOSM) |
| `SG` | 1 | 16 / 16 | 3 | 12 | 1 | 64,6 KB | `validated` (`28` baris, s.d. `2026-10`, SingStat) |
| `TH` | 1 | 16 / 16 | 14 | 2 | 0 | 76,1 KB | `unavailable_requires_token` (BOT RSI) |
| `VN` | 1 | 16 / 16 | 10 | 6 | 0 | 73,5 KB | `unavailable_no_open_api` (GSO) |
| `PH` | 1 | 16 / 16 | 9 | 7 | 0 | 72,3 KB | `unavailable_price_only` (PSA GRPI dikecualikan) |
| `BN` | 2 | 16 / 16 | 13 | 3 | 0 | 75,0 KB | `unavailable` |
| `KH` | 2 | 16 / 16 | 13 | 3 | 0 | 75,2 KB | `unavailable` |
| `LA` | 2 | 16 / 16 | 15 | 1 | 0 | 78,6 KB | `unavailable` |
| `MM` | 2 | 16 / 16 | 15 | 1 | 0 | 75,4 KB | `unavailable` |
| `TL` | 2 | 8 / 16 | 7 | 1 | 8 | 41,0 KB | `unavailable` |

> Pada `SG`, seluruh `16` seri yang berhasil ditarik tetap diuji secara adil: `SG/health_wellness_pharma` gagal gate kuantitatif (`low_iqr`) sehingga turun ke `macro_only_sparse`, dan `12` seri masuk `seasonal_only`.

### Distribusi Rezim (`overview.json`)

- **Tier 1 (`96` seri):** `seasonal_only_unclassified`: `31` · `stable`: `30` · `hype_volatile`: `17` · `strong_seasonal`: `15` · `structural_growth`: `2` · `insufficient_data`: `1`.
- **Tier 2 (`80` seri):** `stable`: `33` · `hype_volatile`: `17` · `seasonal_only_unclassified`: `9` · `structural_growth`: `9` · `strong_seasonal`: `4` · `insufficient_data`: `8`.

---

## Metodologi Statistika & Hasil Terverifikasi

Mesin statistika (`stats/`, versi `1.0.0`) berjalan di Python 3.12 memakai `numpy`, `pandas`, `scipy`, `statsmodels`, dan `scikit-learn` (eksekusi *multi-core* `ProcessPoolExecutor` menyelesaikan `127` proyeksi dalam `217,71` detik pada 8 worker):

1. **Prapemrosesan & Quality Gate:** Memetakan `"<1"` ke `0,5` dan `"0"` ke `0,0`, mempertahankan minggu kabisat `W53`, menghindari *winsorization* buta, serta memodelkan seri pada skala `log1p(Y)` agar koefisien hari raya mudah diterjemahkan ke persentase angkatan. Ambang gate identik untuk Tier 1 maupun Tier 2.
2. **Dekomposisi:** *Iterative robust backfitting* (`STL(period=52, seasonal=13, trend=89, low_pass=53, robust=True)` + `HuberRegressor` pada harmonik Fourier `K=4` dan regresor hari raya spesifik negara). Identitas `observed ≈ trend + seasonal + holiday + residual` dijaga di bawah `1e-8` dan diverifikasi oleh CI.
3. **Klasifikasi Rezim:** Aturan prioritas deterministik berbasis Modified Mann-Kendall (Hamed-Rao), kemiringan tahunan Theil-Sen, rasio kekuatan varians (`F_T`, `F_{S+H}`), Modified Z-score berbasis MAD, dan Robust EWMA (`λ = 0,25`).
4. **3 Jendela Aksi Dinamis:** Proyeksi 52 minggu ke depan mengikuti pergeseran aktual tanggal hari raya (`peak_surge`, `launch_prep` 4–8 minggu sebelumnya, `cooldown_validation`), dengan deteksi puncak ganda hingga 2 puncak atau `evergreen_no_distinct_peak` jika permintaan datar.
5. **Clustering & Lead-Lag Lintas Negara:**
   - **Ward hierarchical clustering** pada profil musiman + hari raya terstandar di seluruh **11 negara ASEAN** (`cluster_status: "ok"`, `k = 3`, `silhouette_score = 0,3889` `moderate`, **`bootstrap_ari_mean = 0,7497` `stable`**). Pengelompokan tanpa supervisi membentuk tiga blok budaya-hari raya ASEAN secara alami: **`[BN, ID, MY]`** (Ramadan/Idul Fitri), **`[KH, LA, MM, TH]`** (Songkran/Tahun Baru Theravada), dan **`[PH, SG, TL, VN]`** (Imlek/Tết & Ber Months/Natal).
   - **Lead-lag CCF pre-whitened AR(p) vs `ID`:** `105` pasangan memenuhi syarat, `1.785` hipotesis diuji dengan koreksi global Benjamini-Hochberg FDR (`q = 0,05`, `|CCF| >= 0,15`), menghasilkan `36` entri signifikan FDR. Seluruh output menyertakan `interpretation_guardrail: "statistical_lead_lag_not_causality"`.
6. **Proyeksi 26 Minggu & Kalibrasi Conformal:** *Rolling-origin CV* bebas bocor membandingkan `dhr_ridge_holiday`, `holiday_theta`, dan `arimax_fourier_holiday` terhadap `seasonal_naive` (`beat_baseline` hanya `true` jika `MASE_26w < 1,0` dan `RelMAE_26w < 0,98`), dilengkapi pita Conformal Prediction per *bucket* horizon (`h1_4`, `h5_13`, `h14_26`).
   - Hasil pada `127` seri `full_analytics`: **`forecast_beat_baseline_rate: 0,8031`** (80,31%), **`global_conformal_coverage_80: 0,8084`** (80,84%), **`global_conformal_coverage_95: 0,9597`** (95,97%).

---

## Otomasi Anti-429 & Guardrail Kontrak Data

Dua workflow GitHub Actions menjaga pembaruan data tanpa memicu blokir laju:

- **`.github/workflows/weekly-trends-update.yml`** (`0 3 * * 1,4`, Senin & Kamis 03:00 UTC / 10:00 WIB): *Priority cursor* sekuensial (`max_series=60`, mendahulukan Tier 1 tertua), jeda acak, *exponential backoff*, *circuit breaker* HTTP `429` (`consecutive_429 >= 5`), penulisan atomik (*temp file* → `fsync` → `os.replace`), dan **never-overwrite guard** agar snapshot valid tidak tertimpa respons kosong atau `429`.
- **`.github/workflows/monthly-macro-trade-update.yml`** (`0 4 5 * *`, tanggal 5 tiap bulan 04:00 UTC): Memperbarui World Bank WDI, SingStat, OpenDOSM, cek BI IPR, UN Comtrade v1, dan validasi ritel.

Setiap commit otomatis wajib lolos `pytest tests/ -q` dan `python scripts/validate_contracts.py` (validasi JSON Schema, nol `NaN`/`Infinity`, identitas dekomposisi, serta batas `< 250 KB` gzipped per file negara).

---

## Sistem 12 Bahasa A–Z (Lazy-Loaded) & Protokol Embed

- **12 bahasa urut alfabet A–Z (`docs/i18n/<lang>.json`):** Default awal `Bahasa Indonesia` (`id`). Seluruh 12 file memiliki paritas tepat `447` kunci tanpa string kosong dan placeholder `{var}` identik:
  - *Terkurasi manusia:* `Bahasa Indonesia` (`id`), `English` (`en`).
  - *Berbantuan AI (menampilkan badge transparansi di UI, terbuka untuk PR komunitas):* `Bahasa Melayu` (`ms`), `Burmese (မြန်မာဘာသာ)` (`my`), `Filipino / Tagalog` (`tl`), `Khmer (ភាសាខ្មែរ)` (`km`), `Lao (ພາສາລາວ)` (`lo`), `Mandarin (中文)` (`zh`), `Tamil (தமிழ்)` (`ta`), `Tetum` (`tet`), `Thai (ไทย)` (`th`), `Vietnamese (Tiếng Việt)` (`vi`).
- **Font non-Latin *on-demand*:** Pemuatan awal `id` / `en` mencatat nol unduhan webfont Myanmar, Khmer, Lao, Han, Tamil, atau Thai; font baru disuntikkan saat bahasa terkait dipilih.
- **Protokol embed portofolio:** Skrip sinkron di `<head>` memasang `html.is-embedded` saat dimuat dalam iframe agar header lebih ringkas; `docs/js/embed.js` menangani pesan `{ type: "portfolio-embed-visibility", visible }` untuk menyalakan `html.is-embed-hidden` serta menghentikan animasi CSS dan loop `rAF` saat berada di luar layar.

---

## Struktur Repositori

```text
asean-market-timing-observatory/
├── .github/workflows/     # weekly-trends-update.yml, monthly-macro-trade-update.yml
├── config/                # countries.json (11), sectors.json (16+), holidays_asean.json (2020–2030)
├── schemas/               # 9 JSON Schema untuk validasi config dan docs/data/*
├── pipeline/              # Fetcher, TrendsClient, atomic_io, never-overwrite guard, CLI runner
├── stats/                 # 11 modul mesin statistika + exporter JSON web
├── scripts/               # build_holidays.py, validate_contracts.py
├── data/                  # raw/ snapshot data terbuka + state/fetch_cursor.json
├── docs/                  # Aplikasi statis GitHub Pages (index.html, css/, js/, i18n/, data/, design/)
└── tests/                 # 9 file pytest + conftest.py + tests/js/test_i18n_and_frontend.mjs
```

---

## Cara Menjalankan Lokal & Melanjutkan Fetch

```powershell
# 1. Jalankan server statis lokal
python -m http.server 8000 --directory docs

# 2. Lanjutkan rotasi cursor Google Trends berikutnya (sisa VN + PH + Tier 2)
.venv\Scripts\python.exe -m pipeline.run_weekly --mode local --max-series 60

# 3. Segarkan data makro, ritel, dan UN Comtrade bulanan
.venv\Scripts\python.exe -m pipeline.run_monthly

# 4. Hitung ulang mesin statistika dan ekspor docs/data/*.json
.venv\Scripts\python.exe -m stats.run_stats

# 5. Jalankan seluruh pengujian dan validasi kontrak
.venv\Scripts\pytest.exe tests/ -q
.venv\Scripts\python.exe scripts/validate_contracts.py
node tests/js/test_i18n_and_frontend.mjs
```

Untuk menambahkan sektor #17 dan seterusnya, cukup tambahkan objek valid ke `config/sectors.json` (plus terjemahan opsional di `docs/i18n/<lang>.json`); pipeline, mesin statistika, validator kontrak, dan frontend membaca daftar sektor secara dinamis.

---

## Keterbatasan & Disclaimer

- **Google Trends ≠ omzet atau GMV:** Indeks `0–100` mengukur minat pencarian relatif per kueri, sehingga level mentahnya tidak sebanding antarnegara atau antarsektor sebagai ukuran pasar absolut.
- **Cakupan awal masih parsial:** `PH` dan seluruh negara Tier 2 (`BN, KH, LA, MM, TL`) masih antre di `data/state/fetch_cursor.json` karena pembatasan HTTP `429` dari Google Trends. Jalankan perintah cursor mingguan untuk memperluas cakupan secara bertahap.
- **Keterbatasan akses data ritel resmi:** Unduhan otomatis BI IPR diblokir (`unavailable_bot_blocked`), BOT Thailand memerlukan token API terdaftar, GSO Vietnam belum memiliki REST API terbuka, dan PSA GRPI Filipina mengukur harga bukan volume.
- **Selisih kalender Hijriah:** Perhitungan Umm al-Qura (`hijridate`) dapat berbeda ±1 hari dari ketetapan rukyat/isbat nasional di `ID`, `MY`, atau `BN`.
- **Lead-lag ≠ kausalitas:** Korelasi residual *pre-whitened* hanya menunjukkan keterdahuluan statistik historis, bukan bukti sebab-akibat ekonomi.
- **Bukan nasihat keuangan:** Observatorium ini merupakan alat bantu riset pasar berbasis data terbuka—bukan rekomendasi investasi, nasihat pajak/hukum ekspor, maupun jaminan penjualan.
