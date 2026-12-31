"""Cross-country rhythm clustering and pre-whitened BH-FDR lead-lag analysis vs Indonesia.

Implements PRD Section 5.5 strictly:
- Participation gate: full_analytics series only; excluded series explicitly logged.
- Clustering: Ward hierarchical clustering on z-scored 52-week S+H target profiles +
  Sakoe-Chiba constrained DTW (band_width=4), Silhouette k* in {2..min(4, M-1)},
  Circular Block Bootstrap ARI (B=200, block_len=8, seed=42).
  Emits cluster_status: "insufficient_countries" when M < 4.
- Lead-lag vs ID: STL+Holiday residuals only, AR(p) pre-whitening (p in 0..4 via BIC,
  extended to 8 if Ljung-Box lag-10 p < 0.05), identical filter applied to ID residuals,
  CCF for lags k in [-8, +8], conservative p = max(p_bartlett, p_boot) with circular block
  bootstrap (B=1000, block_len=4, seed=42), global Benjamini-Hochberg FDR (q=0.05, |ccf|>=0.15),
  and mandatory interpretation_guardrail: "statistical_lead_lag_not_causality".
"""

from __future__ import annotations

from typing import Any, Mapping, Sequence

import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.stats import norm
from sklearn.metrics import adjusted_rand_score, silhouette_score
from statsmodels.stats.diagnostic import acorr_ljungbox


def zscore_profile(profile: np.ndarray) -> np.ndarray:
    arr = np.asarray(profile, dtype=np.float64)
    mu = float(np.mean(arr))
    sd = float(np.std(arr))
    if sd < 1e-10:
        return np.zeros_like(arr)
    return (arr - mu) / sd


def sakoe_chiba_dtw(x: np.ndarray, y: np.ndarray, band_width: int = 4) -> float:
    """Constrained Sakoe-Chiba Dynamic Time Warping distance with |i - j| <= band_width."""
    a = np.asarray(x, dtype=np.float64)
    b = np.asarray(y, dtype=np.float64)
    n, m = len(a), len(b)
    if n == 0 or m == 0:
        return 0.0
    bw = max(band_width, abs(n - m))
    inf = 1e18
    dp = np.full((n + 1, m + 1), inf, dtype=np.float64)
    dp[0, 0] = 0.0
    for i in range(1, n + 1):
        j_lo = max(1, i - bw)
        j_hi = min(m, i + bw)
        ai = a[i - 1]
        for j in range(j_lo, j_hi + 1):
            cost = (ai - b[j - 1]) ** 2
            dp[i, j] = cost + min(dp[i - 1, j], dp[i, j - 1], dp[i - 1, j - 1])
    return float(np.sqrt(dp[n, m]))


def _circular_block_indices(length: int, block_len: int, rng: np.random.Generator) -> np.ndarray:
    """Draw circular block bootstrap indices of exact length."""
    n_blocks = int(np.ceil(length / block_len))
    starts = rng.integers(0, length, size=n_blocks)
    offsets = np.arange(block_len)
    idx = (starts[:, None] + offsets[None, :]) % length
    return idx.ravel()[:length]


def cluster_rhythm_profiles(
    profiles_by_country: Mapping[str, np.ndarray],
    excluded_series: Sequence[dict[str, Any]] | None = None,
    dtw_band_width: int = 4,
    n_bootstrap: int = 200,
    block_len: int = 8,
    seed: int = 42,
) -> dict[str, Any]:
    """Run Ward clustering + Sakoe-Chiba DTW + Circular Block Bootstrap ARI stability test."""
    countries = sorted(profiles_by_country.keys())
    m = len(countries)
    excluded = list(excluded_series or [])

    if m < 4:
        return {
            "cluster_status": "insufficient_countries",
            "k": None,
            "silhouette_score": None,
            "cluster_quality": "insufficient_countries",
            "bootstrap_ari_mean": None,
            "stability_label": "insufficient_countries",
            "clusters": [],
            "pearson_similarity_matrix": {},
            "dtw_distance_matrix": {},
            "excluded_series": excluded,
        }

    # Build z-scored matrix (M x 52)
    X_raw = np.vstack([np.asarray(profiles_by_country[c], dtype=np.float64) for c in countries])
    X_z = np.vstack([zscore_profile(row) for row in X_raw])
    n_weeks = X_z.shape[1]

    # Pairwise Pearson similarity and Sakoe-Chiba DTW distance
    pearson_mat: dict[str, dict[str, float]] = {}
    dtw_mat: dict[str, dict[str, float]] = {}
    for i, ci in enumerate(countries):
        pearson_mat[ci] = {}
        dtw_mat[ci] = {}
        for j, cj in enumerate(countries):
            if i == j:
                pearson_mat[ci][cj] = 1.0
                dtw_mat[ci][cj] = 0.0
            else:
                if float(np.std(X_z[i])) < 1e-10 or float(np.std(X_z[j])) < 1e-10:
                    r = 0.0
                else:
                    r = float(np.corrcoef(X_z[i], X_z[j])[0, 1])
                    if not np.isfinite(r):
                        r = 0.0
                pearson_mat[ci][cj] = round(r, 4)
                dtw_mat[ci][cj] = round(sakoe_chiba_dtw(X_z[i], X_z[j], band_width=dtw_band_width), 4)

    # Ward clustering on standardized Euclidean distance
    Z = linkage(X_z, method="ward")
    k_max = min(4, m - 1)
    best_k = 2
    best_sil = -2.0
    best_labels = fcluster(Z, t=2, criterion="maxclust")

    for k in range(2, k_max + 1):
        labels = fcluster(Z, t=k, criterion="maxclust")
        if len(set(labels)) < 2 or len(set(labels)) >= m:
            continue
        sil = float(silhouette_score(X_z, labels, metric="euclidean"))
        if sil > best_sil:
            best_sil = sil
            best_k = k
            best_labels = labels

    if best_sil < -1.5:
        best_sil = 0.0

    if best_sil < 0.25:
        cluster_quality = "weak_no_clear_clusters"
    elif best_sil < 0.50:
        cluster_quality = "moderate"
    else:
        cluster_quality = "strong"

    # Circular Block Bootstrap ARI stability (B=200, block_len=8, seed=42)
    rng = np.random.default_rng(seed)
    ari_scores: list[float] = []
    for _ in range(n_bootstrap):
        b_idx = _circular_block_indices(n_weeks, block_len=block_len, rng=rng)
        X_boot = np.vstack([zscore_profile(X_raw[i, b_idx]) for i in range(m)])
        Z_boot = linkage(X_boot, method="ward")
        boot_labels = fcluster(Z_boot, t=best_k, criterion="maxclust")
        ari_scores.append(float(adjusted_rand_score(best_labels, boot_labels)))

    ari_mean = float(np.mean(ari_scores)) if ari_scores else 0.0
    if ari_mean >= 0.65:
        stability_label = "stable"
    elif ari_mean >= 0.45:
        stability_label = "moderate"
    else:
        stability_label = "unstable"

    # Assemble canonical cluster objects sorted by cluster_id
    clusters_map: dict[int, list[str]] = {}
    for c, lbl in zip(countries, best_labels):
        clusters_map.setdefault(int(lbl), []).append(c)

    clusters_list = [
        {"cluster_id": idx + 1, "countries": sorted(members)}
        for idx, (_, members) in enumerate(sorted(clusters_map.items()))
    ]

    return {
        "cluster_status": "ok",
        "k": int(best_k),
        "silhouette_score": round(best_sil, 4),
        "cluster_quality": cluster_quality,
        "bootstrap_ari_mean": round(ari_mean, 4),
        "stability_label": stability_label,
        "clusters": clusters_list,
        "pearson_similarity_matrix": pearson_mat,
        "dtw_distance_matrix": dtw_mat,
        "excluded_series": excluded,
    }


def _fit_ar_ols(y: np.ndarray, order: int) -> tuple[np.ndarray, float, np.ndarray, float]:
    """Fit AR(p) on mean-centered series via exact OLS; return (phi, intercept, resid, bic)."""
    arr = np.asarray(y, dtype=np.float64)
    n = len(arr)
    mu = float(np.mean(arr))
    yc = arr - mu
    if order == 0:
        resid = yc.copy()
        sigma2 = max(float(np.mean(resid ** 2)), 1e-12)
        bic = n * np.log(sigma2) + np.log(n)
        return np.array([], dtype=np.float64), mu, resid, float(bic)

    target = yc[order:]
    n_eff = len(target)
    X = np.column_stack([yc[order - lag : n - lag] for lag in range(1, order + 1)])
    phi, _, _, _ = np.linalg.lstsq(X, target, rcond=None)
    resid = target - X @ phi
    sigma2 = max(float(np.mean(resid ** 2)), 1e-12)
    bic = n_eff * np.log(sigma2) + (order + 1) * np.log(n_eff)
    return phi.astype(np.float64), mu, resid.astype(np.float64), float(bic)


def prewhiten_pair(
    r_partner: np.ndarray,
    r_id: np.ndarray,
) -> tuple[int, np.ndarray, np.ndarray]:
    """Fit AR(p) on partner residual (p in 0..4 by BIC; extend to 8 if Ljung-Box lag-10 p<0.05)
    and apply the identical AR filter to Indonesia residuals."""
    rp = np.asarray(r_partner, dtype=np.float64)
    rid = np.asarray(r_id, dtype=np.float64)
    n = len(rp)

    def _pick_best(orders: Sequence[int]) -> tuple[int, np.ndarray, np.ndarray]:
        best_order = 0
        best_bic = float("inf")
        best_phi = np.array([], dtype=np.float64)
        best_alpha = rp - np.mean(rp)
        for p in orders:
            if p >= n // 4:
                continue
            phi, _, alpha, bic = _fit_ar_ols(rp, p)
            if bic < best_bic:
                best_bic = bic
                best_order = p
                best_phi = phi
                best_alpha = alpha
        return best_order, best_phi, best_alpha

    order, phi, alpha = _pick_best(range(0, 5))

    # Check Ljung-Box lag 10 on innovations; if significant autocorrelation remains, extend to p<=8
    if len(alpha) >= 20 and float(np.std(alpha)) > 1e-10:
        try:
            lb_df = acorr_ljungbox(alpha, lags=[10], return_df=True)
            lb_p = float(lb_df["lb_pvalue"].iloc[0])
            if np.isfinite(lb_p) and lb_p < 0.05:
                order, phi, alpha = _pick_best(range(0, 9))
        except Exception:
            pass

    # Apply IDENTICAL filter phi_c(B) to centered Indonesian residuals
    rid_c = rid - float(np.mean(rid))
    if order == 0:
        beta = rid_c.copy()
    else:
        X_id = np.column_stack([rid_c[order - lag : n - lag] for lag in range(1, order + 1)])
        beta = rid_c[order:] - X_id @ phi

    return int(order), alpha.astype(np.float64), beta.astype(np.float64)


def _ccf_at_lag(alpha: np.ndarray, beta: np.ndarray, lag: int) -> tuple[float, int]:
    """CCF(k) = Corr(alpha_{t-k}, beta_t); k > 0 means partner leads ID by k weeks."""
    if lag > 0:
        x = alpha[:-lag]
        y = beta[lag:]
    elif lag < 0:
        m = -lag
        x = alpha[m:]
        y = beta[:-m]
    else:
        x = alpha
        y = beta
    n_eff = len(x)
    if n_eff < 10:
        return 0.0, n_eff
    sx = float(np.std(x))
    sy = float(np.std(y))
    if sx < 1e-10 or sy < 1e-10:
        return 0.0, n_eff
    r = float(np.corrcoef(x, y)[0, 1])
    return (r if np.isfinite(r) else 0.0), n_eff


def _bootstrap_ccf_pvalues(
    alpha: np.ndarray,
    beta: np.ndarray,
    lags: Sequence[int],
    observed_ccfs: Mapping[int, float],
    n_boot: int = 1000,
    block_len: int = 4,
    seed: int = 42,
) -> dict[int, float]:
    """Vectorized circular block bootstrap p-values for all lags simultaneously."""
    n = len(alpha)
    rng = np.random.default_rng(seed)
    n_blocks = int(np.ceil(n / block_len))
    starts = rng.integers(0, n, size=(n_boot, n_blocks))
    offsets = np.arange(block_len)
    # Shape: (n_boot, n)
    idx = ((starts[:, :, None] + offsets[None, None, :]) % n).reshape(n_boot, -1)[:, :n]
    beta_boot = beta[idx]  # (n_boot, n)

    pvals: dict[int, float] = {}
    for k in lags:
        if k > 0:
            a_seg = alpha[:-k]
            b_seg = beta_boot[:, k:]
        elif k < 0:
            m = -k
            a_seg = alpha[m:]
            b_seg = beta_boot[:, :-m]
        else:
            a_seg = alpha
            b_seg = beta_boot

        a_c = a_seg - float(np.mean(a_seg))
        a_norm = float(np.linalg.norm(a_c))
        if a_norm < 1e-12:
            pvals[k] = 1.0
            continue

        b_c = b_seg - np.mean(b_seg, axis=1, keepdims=True)
        b_norm = np.linalg.norm(b_c, axis=1)
        denom = a_norm * np.maximum(b_norm, 1e-12)
        corr_boot = (b_c @ a_c) / denom
        obs_abs = abs(float(observed_ccfs[k]))
        exceed = int(np.sum(np.abs(corr_boot) >= obs_abs - 1e-12))
        pvals[k] = float((1 + exceed) / (n_boot + 1))

    return pvals


def benjamini_hochberg(p_values: Sequence[float]) -> np.ndarray:
    """Global Benjamini-Hochberg FDR adjusted q-values."""
    p = np.asarray(p_values, dtype=np.float64)
    m = len(p)
    if m == 0:
        return np.array([], dtype=np.float64)
    order = np.argsort(p)
    ranked_p = p[order]
    ranks = np.arange(1, m + 1, dtype=np.float64)
    q_ranked = ranked_p * (m / ranks)
    # Enforce monotonicity from right to left
    q_ranked = np.minimum.accumulate(q_ranked[::-1])[::-1]
    q_ranked = np.clip(q_ranked, 0.0, 1.0)
    q_out = np.empty(m, dtype=np.float64)
    q_out[order] = q_ranked
    return q_out


def compute_lead_lag_vs_id(
    residuals_by_pair: Mapping[tuple[str, str], tuple[Sequence[str], np.ndarray]],
    excluded_series: Sequence[dict[str, Any]] | None = None,
    max_lag: int = 8,
    fdr_alpha: float = 0.05,
    min_abs_ccf: float = 0.15,
    n_boot: int = 1000,
    block_len: int = 4,
    seed: int = 42,
) -> dict[str, Any]:
    """Compute pre-whitened lead-lag CCF vs Indonesia with global Benjamini-Hochberg FDR.

    Args:
        residuals_by_pair: map (country_code, sector_id) -> (iso_weeks, residuals_array)
            containing ONLY full_analytics series.
    """
    lags = list(range(-max_lag, max_lag + 1))
    excluded = list(excluded_series or [])

    pair_records: list[dict[str, Any]] = []
    all_p_values: list[float] = []
    # Keep track of index mapping into global BH vector
    hypothesis_slices: list[tuple[int, int]] = []

    eligible_keys = sorted(k for k in residuals_by_pair.keys() if k[0] != "ID")
    for pair_idx, (cc, sector_id) in enumerate(eligible_keys):
        id_key = ("ID", sector_id)
        if id_key not in residuals_by_pair:
            continue
        p_weeks, p_res = residuals_by_pair[(cc, sector_id)]
        id_weeks, id_res = residuals_by_pair[id_key]

        # Align on exact matching ISO weeks
        id_map = {w: float(v) for w, v in zip(id_weeks, id_res)}
        aligned_p: list[float] = []
        aligned_id: list[float] = []
        for w, v in zip(p_weeks, p_res):
            if w in id_map:
                aligned_p.append(float(v))
                aligned_id.append(id_map[w])

        if len(aligned_p) < 52:
            continue

        ar_order, alpha, beta = prewhiten_pair(np.asarray(aligned_p), np.asarray(aligned_id))
        if len(alpha) < 30:
            continue

        ccf_map: dict[int, float] = {}
        p_bart_map: dict[int, float] = {}
        for k in lags:
            r_k, n_eff = _ccf_at_lag(alpha, beta, k)
            ccf_map[k] = r_k
            p_bart_map[k] = float(2.0 * norm.sf(abs(r_k) * np.sqrt(max(n_eff, 1))))

        # Deterministic per-pair seed offset from global seed=42
        p_boot_map = _bootstrap_ccf_pvalues(
            alpha=alpha,
            beta=beta,
            lags=lags,
            observed_ccfs=ccf_map,
            n_boot=n_boot,
            block_len=block_len,
            seed=seed + pair_idx,
        )

        start_i = len(all_p_values)
        p_cons_map: dict[int, float] = {}
        for k in lags:
            p_cons = max(p_bart_map[k], p_boot_map[k])
            p_cons_map[k] = p_cons
            all_p_values.append(p_cons)
        end_i = len(all_p_values)
        hypothesis_slices.append((start_i, end_i))

        pair_records.append(
            {
                "country_code": cc,
                "sector_id": sector_id,
                "prewhitening_ar_order": ar_order,
                "_ccf_map": ccf_map,
                "_p_cons_map": p_cons_map,
            }
        )

    q_all = benjamini_hochberg(all_p_values)
    pairs_out: list[dict[str, Any]] = []
    for rec, (start_i, end_i) in zip(pair_records, hypothesis_slices):
        q_slice = q_all[start_i:end_i]
        ccf_map = rec["_ccf_map"]
        p_cons_map = rec["_p_cons_map"]

        lag_profile: list[dict[str, Any]] = []
        best_lag = 0
        best_q = 2.0
        best_abs_ccf = -1.0

        for k, q_val in zip(lags, q_slice):
            ccf_v = float(ccf_map[k])
            q_v = float(q_val)
            lag_profile.append(
                {
                    "lag": int(k),
                    "ccf": round(ccf_v, 4),
                    "q_value_bh": round(q_v, 6),
                }
            )
            if (q_v < best_q - 1e-12) or (abs(q_v - best_q) <= 1e-12 and abs(ccf_v) > best_abs_ccf):
                best_q = q_v
                best_abs_ccf = abs(ccf_v)
                best_lag = k

        best_ccf = float(ccf_map[best_lag])
        best_p = float(p_cons_map[best_lag])
        is_sig = bool(best_q < fdr_alpha and abs(best_ccf) >= min_abs_ccf)

        pairs_out.append(
            {
                "country_code": rec["country_code"],
                "sector_id": rec["sector_id"],
                "prewhitening_ar_order": int(rec["prewhitening_ar_order"]),
                "best_lag_weeks": int(best_lag),
                "ccf": round(best_ccf, 4),
                "p_value_conservative": round(best_p, 6),
                "q_value_bh": round(best_q, 6),
                "is_significant_fdr": is_sig,
                "lag_profile": lag_profile,
            }
        )

    return {
        "fdr_alpha": float(fdr_alpha),
        "total_hypotheses_tested": int(len(all_p_values)),
        "interpretation_guardrail": "statistical_lead_lag_not_causality",
        "pairs": pairs_out,
        "excluded_series": excluded,
    }


def build_cross_country_analysis(
    full_analytics_profiles: Mapping[tuple[str, str], np.ndarray],
    full_analytics_residuals: Mapping[tuple[str, str], tuple[Sequence[str], np.ndarray]],
    sector_ids: Sequence[str],
    excluded_series: Sequence[dict[str, Any]],
) -> dict[str, Any]:
    """Assemble full docs/data/cross_country.json payload."""
    # 1. Country aggregate profiles (mean of z-scored sector profiles per country)
    by_country_lists: dict[str, list[np.ndarray]] = {}
    for (cc, _sec), prof in full_analytics_profiles.items():
        by_country_lists.setdefault(cc, []).append(zscore_profile(prof))

    country_agg_profiles = {
        cc: zscore_profile(np.mean(np.vstack(profs), axis=0))
        for cc, profs in by_country_lists.items()
        if profs
    }
    country_agg = cluster_rhythm_profiles(country_agg_profiles, excluded_series=excluded_series)

    # 2. Per-sector clustering
    by_sector: dict[str, Any] = {}
    for sec in sector_ids:
        sec_profiles = {
            cc: prof for (cc, s), prof in full_analytics_profiles.items() if s == sec
        }
        sec_excluded = [e for e in excluded_series if e.get("sector_id") == sec]
        by_sector[sec] = cluster_rhythm_profiles(sec_profiles, excluded_series=sec_excluded)

    # 3. Pre-whitened Lead-Lag vs ID
    lead_lag = compute_lead_lag_vs_id(
        residuals_by_pair=full_analytics_residuals,
        excluded_series=excluded_series,
    )

    return {
        "clustering": {
            "country_aggregate": country_agg,
            "by_sector": by_sector,
        },
        "lead_lag_vs_id": lead_lag,
    }
