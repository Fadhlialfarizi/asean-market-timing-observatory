/**
 * Pure view renderers for all 5 WAI-ARIA tabs.
 * Zero mock data: renders strictly from real loaded docs/data/*.json payloads.
 */

import {
  t, tCountry, tSector, tRegime, tRegimeExplain, tWindowType, tHolidayTag,
  formatNumber, formatPct, formatCompactUsd, formatDateShort,
} from './i18n.js';
import { getSectorIds, getOrderedCountries } from './state.js';
import {
  renderDecompForecastChart,
  renderActionGantt,
  renderCcfBarChart,
  buildCompareBarsHtml,
  formatMacroValue,
} from './charts.js';

export function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function regimeCssClass(regime) {
  const map = {
    structural_growth: 'regime--structural-growth',
    strong_seasonal: 'regime--strong-seasonal',
    hype_volatile: 'regime--hype-volatile',
    stable: 'regime--stable',
    seasonal_only_unclassified: 'regime--seasonal-only',
    insufficient_data: 'regime--insufficient',
  };
  return map[regime] || 'regime--insufficient';
}

function freshnessCssClass(status, staleFlag) {
  if (status === 'rate_limited') return 'freshness--rate-limited';
  if (status === 'cached_fallback') return 'freshness--cached';
  if (staleFlag || status === 'stale' || status === 'error') return 'freshness--stale';
  if (status === 'ok' || status === 'fresh' || status === 'validated') return 'freshness--fresh';
  return 'freshness--cached';
}

function windowModClass(type) {
  if (type === 'peak_surge') return 'surge';
  if (type === 'cooldown_validation') return 'cooldown';
  return 'prep';
}

function renderLoadingCard() {
  return `
    <div class="surface-card" role="status" aria-live="polite">
      <div class="skeleton skeleton-line" style="max-width: 240px;"></div>
      <div class="skeleton skeleton-chart"></div>
      <span class="sr-only">${esc(t('states.loading'))}</span>
    </div>
  `;
}

function renderErrorCard(message, retryAction) {
  return `
    <div class="error-card" role="alert">
      <strong>${esc(t('states.errorTitle'))}</strong>
      <p>${esc(message || t('states.offlineHint'))}</p>
      <button type="button" class="btn btn-secondary" data-action="${esc(retryAction)}">${esc(t('controls.retry'))}</button>
    </div>
  `;
}

/* ==========================================================================
   TAB 1 — Ringkasan Eksekutif ASEAN
   ========================================================================== */
export function renderOverviewTab(container, state) {
  if (state.loading.bootstrap) {
    container.innerHTML = renderLoadingCard();
    return;
  }
  if (state.errors.bootstrap) {
    container.innerHTML = renderErrorCard(state.errors.bootstrap, 'retry-bootstrap');
    return;
  }

  const manifest = state.data.manifest;
  const overview = state.data.overview;
  if (!manifest || !overview) {
    container.innerHTML = renderLoadingCard();
    return;
  }

  const kpis = overview.headline_kpis || {};
  const stats = manifest.stats_summary || {};
  const counts = manifest.counts || {};
  const tierFilter = state.tierFilter;
  const allCountries = getOrderedCountries();
  const visibleCountries = allCountries.filter((cc) => {
    const tier = String(manifest.countries?.[cc]?.tier || 2);
    return tierFilter === 'all' || tier === tierFilter;
  });

  const tier1List = visibleCountries.filter((cc) => manifest.countries?.[cc]?.tier === 1);
  const tier2List = visibleCountries.filter((cc) => manifest.countries?.[cc]?.tier === 2);

  // Quick-jump chips: pick up to 5 featured markets dynamically
  const quickTargets = [
    { cc: 'ID', sec: 'fashion_apparel' },
    { cc: 'ID', sec: 'food_beverage' },
    { cc: 'MY', sec: 'beauty_personal_care' },
    { cc: 'SG', sec: 'tech_electronics' },
    { cc: 'VN', sec: 'home_living' },
  ];
  const validSectors = getSectorIds();
  const quickHtml = quickTargets
    .filter((qt) => manifest.countries?.[qt.cc] && (validSectors.length === 0 || validSectors.includes(qt.sec)))
    .map((qt) => `
      <button type="button" class="quick-chip" data-action="jump-pair" data-country="${esc(qt.cc)}" data-sector="${esc(qt.sec)}">
        <span class="quick-chip-code">${esc(qt.cc)}</span>
        <span>${esc(tSector(qt.sec))}</span>
      </button>
    `).join('');

  const buildCountryCard = (cc) => {
    const meta = manifest.countries[cc];
    const isT1 = meta.tier === 1;
    const isSelected = state.selectedCountry === cc;
    const totalPerCountry = counts.sectors || 16;
    const freshPct = totalPerCountry > 0 ? Math.min(100, (meta.fresh_series_count / totalPerCountry) * 100) : 0;
    const stalePct = totalPerCountry > 0 ? Math.min(100 - freshPct, (meta.stale_series_count / totalPerCountry) * 100) : 0;
    const restPct = Math.max(0, 100 - freshPct - stalePct);

    // If country data already loaded, display real regime mix mini-bar
    const loadedCountry = state.data.countries[cc];
    let miniBarHtml = '';
    if (loadedCountry && loadedCountry.sectors) {
      const countsByReg = { growth: 0, seasonal: 0, hype: 0, stable: 0, sparse: 0 };
      const secs = Object.values(loadedCountry.sectors);
      for (const s of secs) {
        const reg = s?.pattern_classification?.market_regime;
        if (reg === 'structural_growth') countsByReg.growth++;
        else if (reg === 'strong_seasonal') countsByReg.seasonal++;
        else if (reg === 'hype_volatile') countsByReg.hype++;
        else if (reg === 'stable') countsByReg.stable++;
        else countsByReg.sparse++;
      }
      const n = Math.max(1, secs.length);
      miniBarHtml = `
        <div class="regime-mini-bar" aria-hidden="true">
          ${countsByReg.growth ? `<span class="regime-mini-seg--growth" style="width:${(countsByReg.growth / n) * 100}%"></span>` : ''}
          ${countsByReg.seasonal ? `<span class="regime-mini-seg--seasonal" style="width:${(countsByReg.seasonal / n) * 100}%"></span>` : ''}
          ${countsByReg.hype ? `<span class="regime-mini-seg--hype" style="width:${(countsByReg.hype / n) * 100}%"></span>` : ''}
          ${countsByReg.stable ? `<span class="regime-mini-seg--stable" style="width:${(countsByReg.stable / n) * 100}%"></span>` : ''}
          ${countsByReg.sparse ? `<span class="regime-mini-seg--sparse" style="width:${(countsByReg.sparse / n) * 100}%"></span>` : ''}
        </div>
      `;
    } else {
      miniBarHtml = `
        <div class="regime-mini-bar" aria-hidden="true">
          ${freshPct ? `<span class="regime-mini-seg--growth" style="width:${freshPct}%"></span>` : ''}
          ${stalePct ? `<span class="regime-mini-seg--hype" style="width:${stalePct}%"></span>` : ''}
          ${restPct ? `<span class="regime-mini-seg--sparse" style="width:${restPct}%"></span>` : ''}
        </div>
      `;
    }

    return `
      <button type="button" class="country-card ${isT1 ? 'country-card--tier1' : 'country-card--tier2'}${isSelected ? ' is-selected' : ''}" data-action="select-country-card" data-country="${esc(cc)}">
        <div class="country-head">
          <div class="country-id-group">
            <span class="country-iso">${esc(cc)}</span>
            <span class="country-name">${esc(tCountry(cc))}</span>
          </div>
          <span class="tier-pill ${isT1 ? 'tier-pill--t1' : 'tier-pill--t2'}">
            ${esc(isT1 ? t('tiers.tier1Badge') : t('tiers.tier2SparseBadge'))}
          </span>
        </div>
        ${miniBarHtml}
        <div class="country-foot">
          <span>${esc(t('freshness.columns.freshCount'))}: <strong>${formatNumber(meta.fresh_series_count)}</strong>/${formatNumber(totalPerCountry)}</span>
          <span>${meta.oldest_fetch_utc ? esc(formatDateShort(meta.oldest_fetch_utc)) : esc(t('freshness.labels.not_yet_fetched'))}</span>
        </div>
      </button>
    `;
  };

  const upcoming = Array.isArray(overview.top_upcoming_windows) ? overview.top_upcoming_windows.slice(0, 9) : [];
  const upcomingHtml = upcoming.length
    ? `<div class="window-cards-grid">
        ${upcoming.map((w) => {
          const mod = windowModClass(w.window_type);
          const confPct = Math.round((w.window_confidence_score || 0) * 100);
          return `
            <article class="window-card window-card--${mod}">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span class="window-type-label">${esc(tWindowType(w.window_type))}</span>
                <span class="country-iso">${esc(w.iso2)}</span>
              </div>
              <strong style="font-size:var(--text-sm);color:var(--ink-primary);">${esc(tSector(w.sector_id))}</strong>
              <div class="window-dates">${esc(formatDateShort(w.date_start))} – ${esc(formatDateShort(w.date_end))}</div>
              <div class="window-weeks">${esc(w.iso_week_start)} – ${esc(w.iso_week_end)}</div>
              <div class="confidence-row">
                <span>${esc(t('windows.confidenceLabel'))}</span>
                <div class="confidence-meter" aria-hidden="true"><div class="confidence-fill" style="width:${confPct}%"></div></div>
                <strong>${confPct}%</strong>
              </div>
              <button type="button" class="btn btn-ghost" style="align-self:flex-start;min-height:36px;padding:0 var(--space-2);font-size:var(--text-xs);" data-action="jump-pair" data-country="${esc(w.iso2)}" data-sector="${esc(w.sector_id)}">
                ${esc(t('overview.viewDetail'))} →
              </button>
            </article>
          `;
        }).join('')}
      </div>`
    : `<div class="empty-card"><p>${esc(t('overview.noUpcomingWindows'))}</p></div>`;

  // Regime distribution summary across Tier 1 & Tier 2
  const regDist = overview.regime_distribution || {};
  const regEntries = Object.entries(regDist).map(([tierKey, bucket]) => {
    const chips = Object.entries(bucket || {}).map(([reg, cnt]) => `
      <span class="regime-badge ${regimeCssClass(reg)}">${esc(tRegime(reg))}: ${formatNumber(cnt)}</span>
    `).join('');
    return `
      <div style="display:flex;flex-direction:column;gap:8px;">
        <span class="tier-group-heading"><span>${esc(tierKey.replace('_', ' ').toUpperCase())}</span></span>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">${chips || `<span class="trait-chip">—</span>`}</div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="section-block">
      <section class="hero-strip">
        <div class="hero-split">
          <div class="hero-lead">
            <div class="hero-meta-row">
              <span class="hero-pulse-badge"><span class="live-dot" aria-hidden="true"></span>${esc(t('brand.liveBadge'))}</span>
              <span class="trait-chip">${esc(t('freshness.targetYear'))}: <strong>${esc(manifest.target_action_year)}</strong></span>
            </div>
            <h1 class="hero-headline">${esc(t('overview.heroTitle'))}</h1>
            <p class="hero-summary">${esc(t('overview.heroLead'))}</p>
          </div>
          <div class="hero-pulse-panel">
            <span class="hero-panel-title">${esc(t('overview.quickJumpTitle'))}</span>
            <div class="quick-jumper-list">${quickHtml}</div>
            <div class="metrics-mini-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));">
              <div class="metric-tile">
                <div class="metric-tile-label">${esc(t('kpis.fullAnalytics'))}</div>
                <div class="metric-tile-val">${formatNumber(stats.full_analytics_count)}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-tile-label">${esc(t('kpis.seasonalOnly'))}</div>
                <div class="metric-tile-val">${formatNumber(stats.seasonal_only_count)}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-tile-label">${esc(t('kpis.macroOnlySparse'))}</div>
                <div class="metric-tile-val">${formatNumber(stats.macro_only_sparse_count)}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="kpi-grid" aria-label="KPI">
        <article class="kpi-card kpi-card--coral">
          <span class="kpi-label">${esc(t('kpis.activeSurges'))}</span>
          <span class="kpi-value">${formatNumber(kpis.active_surges_count)}</span>
          <div class="kpi-meta"><span>${esc(t('kpis.activeSurgesSub'))}</span></div>
        </article>
        <article class="kpi-card kpi-card--amber">
          <span class="kpi-label">${esc(t('kpis.upcomingPrep'))}</span>
          <span class="kpi-value">${formatNumber(kpis.upcoming_prep_windows_count)}</span>
          <div class="kpi-meta"><span>${esc(t('kpis.upcomingPrepSub'))}</span></div>
        </article>
        <article class="kpi-card kpi-card--teal">
          <span class="kpi-label">${esc(t('kpis.tier1Coverage'))}</span>
          <span class="kpi-value">${formatPct(kpis.tier1_coverage_pct, 1)}</span>
          <div class="kpi-meta"><span>${esc(t('kpis.tier1CoverageSub'))}</span></div>
        </article>
        <article class="kpi-card kpi-card--jade">
          <span class="kpi-label">${esc(t('kpis.tier2Unlocked'))}</span>
          <span class="kpi-value">${formatNumber(kpis.tier2_unlocked_series)}</span>
          <div class="kpi-meta"><span>${esc(t('kpis.tier2UnlockedSub'))}</span></div>
        </article>
      </section>

      <section class="surface-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('overview.matrixTitle'))}</h2>
            <p class="chart-subtitle">${esc(t('overview.matrixSubtitle'))}</p>
          </div>
          <div class="pill-group" role="group" aria-label="${esc(t('controls.tierFilter'))}">
            <button type="button" class="filter-pill" data-action="filter-tier" data-tier="all" aria-pressed="${tierFilter === 'all'}">${esc(t('controls.tierAll'))}</button>
            <button type="button" class="filter-pill" data-action="filter-tier" data-tier="1" aria-pressed="${tierFilter === '1'}">${esc(t('controls.tier1'))}</button>
            <button type="button" class="filter-pill" data-action="filter-tier" data-tier="2" aria-pressed="${tierFilter === '2'}">${esc(t('controls.tier2'))}</button>
          </div>
        </div>

        ${tier1List.length ? `
          <div class="tier-group-heading">
            <span>${esc(t('overview.tier1Group'))}</span>
            <span>${tier1List.length}</span>
          </div>
          <div class="asean-matrix">${tier1List.map(buildCountryCard).join('')}</div>
        ` : ''}

        ${tier2List.length ? `
          <div class="tier-group-heading" style="margin-top:var(--space-2);">
            <span>${esc(t('overview.tier2Group'))}</span>
            <span>${tier2List.length}</span>
          </div>
          <div class="asean-matrix">${tier2List.map(buildCountryCard).join('')}</div>
        ` : ''}
      </section>

      <section class="surface-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('overview.upcomingTitle'))}</h2>
            <p class="chart-subtitle">${esc(t('overview.upcomingSubtitle'))}</p>
          </div>
        </div>
        ${upcomingHtml}
      </section>

      <section class="surface-card">
        <h2 class="chart-title">${esc(t('overview.regimeDistTitle'))}</h2>
        <div class="split-6-6">${regEntries}</div>
      </section>
    </div>
  `;
}

/* ==========================================================================
   TAB 2 — Eksplorator Negara × Sektor
   ========================================================================== */
export function renderExplorerTab(container, state) {
  const manifest = state.data.manifest;
  if (!manifest) {
    container.innerHTML = renderLoadingCard();
    return;
  }

  const countries = getOrderedCountries();
  const sectors = getSectorIds();
  const cc = state.selectedCountry;
  const secId = state.selectedSector;
  const countryData = state.data.countries[cc];

  const filterBarHtml = `
    <section class="filter-bar">
      <div class="filter-field">
        <label class="control-label" for="explorer-country">${esc(t('controls.countryLabel'))}</label>
        <select id="explorer-country" class="control-select" data-action="change-explorer-country">
          ${countries.map((code) => {
            const tier = manifest.countries?.[code]?.tier;
            return `<option value="${esc(code)}"${code === cc ? ' selected' : ''}>${esc(code)} — ${esc(tCountry(code))} (T${tier})</option>`;
          }).join('')}
        </select>
      </div>
      <div class="filter-field">
        <label class="control-label" for="explorer-sector">${esc(t('controls.sectorLabel'))}</label>
        <select id="explorer-sector" class="control-select" data-action="change-explorer-sector">
          ${sectors.map((sid) => `<option value="${esc(sid)}"${sid === secId ? ' selected' : ''}>${esc(tSector(sid))}</option>`).join('')}
        </select>
      </div>
    </section>
  `;

  if (state.loading.country === cc || (!countryData && !state.errors.country)) {
    container.innerHTML = `<div class="section-block">${filterBarHtml}${renderLoadingCard()}</div>`;
    return;
  }
  if (state.errors.country && state.errors.country.iso2 === cc) {
    container.innerHTML = `<div class="section-block">${filterBarHtml}${renderErrorCard(state.errors.country.message, 'retry-country')}</div>`;
    return;
  }

  const sectorObj = countryData?.sectors?.[secId];
  if (!sectorObj) {
    container.innerHTML = `<div class="section-block">${filterBarHtml}<div class="empty-card">${esc(t('states.noData'))}</div></div>`;
    return;
  }

  const gate = sectorObj.quality_gate || {};
  const status = gate.series_eligibility_status || 'macro_only_sparse';
  const fresh = sectorObj.freshness || {};
  const macro = countryData.macro_latest || {};
  const pattern = sectorObj.pattern_classification || {};
  const regime = pattern.market_regime || 'insufficient_data';
  const metrics = pattern.metrics || {};
  const isT2 = countryData.tier === 2;

  const macroTilesHtml = `
    <div class="metrics-mini-grid">
      <div class="metric-tile">
        <div class="metric-tile-label">${esc(t('tradeMacro.indicators.population'))} (${esc(macro.population?.year ?? '—')})</div>
        <div class="metric-tile-val">${formatMacroValue('population', macro.population?.value)}</div>
      </div>
      <div class="metric-tile">
        <div class="metric-tile-label">${esc(t('tradeMacro.indicators.gdpPerCapita'))} (${esc(macro.gdp_per_capita_usd?.year ?? '—')})</div>
        <div class="metric-tile-val">${formatMacroValue('gdp_per_capita_usd', macro.gdp_per_capita_usd?.value)}</div>
      </div>
      <div class="metric-tile">
        <div class="metric-tile-label">${esc(t('tradeMacro.indicators.householdConsumption'))} (${esc(macro.household_consumption_usd?.year ?? '—')})</div>
        <div class="metric-tile-val">${formatMacroValue('household_consumption_usd', macro.household_consumption_usd?.value)}</div>
      </div>
      <div class="metric-tile">
        <div class="metric-tile-label">${esc(t('tradeMacro.indicators.internetUsers'))} (${esc(macro.internet_users_pct?.year ?? '—')})</div>
        <div class="metric-tile-val">${formatMacroValue('internet_users_pct', macro.internet_users_pct?.value)}</div>
      </div>
    </div>
  `;

  const statusHeaderHtml = `
    <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);">
        <span class="tier-pill ${isT2 ? 'tier-pill--t2' : 'tier-pill--t1'}">${esc(isT2 ? t('tiers.tier2SparseBadge') : t('tiers.tier1Badge'))}</span>
        <span class="regime-badge ${regimeCssClass(regime)}">${esc(tRegime(regime))}</span>
        <span class="trait-chip">${esc(t(`honestyGate.statusLabels.${status}`))}</span>
      </div>
      <span class="freshness-pill ${freshnessCssClass(fresh.fetch_status, fresh.stale_flag)}">
        ${esc(t(`freshness.labels.${fresh.fetch_status}`, null, fresh.fetch_status || 'unknown'))}
        ${fresh.data_through_date ? `· ${esc(formatDateShort(fresh.data_through_date))}` : ''}
      </span>
    </div>
  `;

  // Honest Lock Card when series is macro_only_sparse
  if (status === 'macro_only_sparse') {
    const reasons = Array.isArray(gate.gate_failed_reasons) && gate.gate_failed_reasons.length
      ? gate.gate_failed_reasons
      : ['unknown_gate_reason'];
    container.innerHTML = `
      <div class="section-block">
        ${filterBarHtml}
        ${statusHeaderHtml}
        <article class="honesty-card">
          <div class="honesty-header">
            <span class="honesty-icon" aria-hidden="true">
              <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
              </svg>
            </span>
            <div>
              <h2 class="honesty-title">${esc(t('honestyGate.lockTitle'))}</h2>
              <p class="honesty-desc">${esc(t('honestyGate.lockSubtitleSparse', { country: tCountry(cc), sector: tSector(secId) }))}</p>
            </div>
          </div>
          <div class="honesty-reasons">
            ${reasons.map((r) => `<span class="honesty-reason-pill">${esc(t(`honestyGate.reasons.${r}`, null, r))}</span>`).join('')}
          </div>
          <div class="metrics-mini-grid">
            <div class="metric-tile">
              <div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.validWeeks'))}</div>
              <div class="metric-tile-val">${formatNumber(gate.n_valid_weeks)}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.zeroRatio'))}</div>
              <div class="metric-tile-val">${gate.zero_week_ratio !== null ? formatPct(gate.zero_week_ratio * 100, 1) : '—'}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.iqr'))}</div>
              <div class="metric-tile-val">${gate.iqr !== null ? formatNumber(gate.iqr, { maximumFractionDigits: 1 }) : '—'}</div>
            </div>
          </div>
          <div>
            <h3 class="tier-group-heading" style="margin-bottom:var(--space-2);"><span>${esc(t('honestyGate.macroContextAvailable'))}</span></h3>
            ${macroTilesHtml}
          </div>
          <div class="honesty-actions">
            <button type="button" class="btn btn-primary" data-action="go-trade-sector" data-sector="${esc(secId)}">
              ${esc(t('nav.tradeMacro'))} →
            </button>
          </div>
        </article>
      </div>
    `;
    return;
  }

  // Build Layer Chips for STL + Forecast Chart
  const layerList = ['observed', 'trend', 'seasonal', 'holiday'];
  if (sectorObj.forecast) {
    layerList.push('forecast', 'band80', 'band95');
  }
  const layerChipsHtml = layerList.map((k) => `
    <button type="button" class="layer-chip" data-action="toggle-layer" data-layer="${k}" aria-pressed="${state.chartLayers[k] ? 'true' : 'false'}">
      <span class="layer-swatch layer-swatch--${k}" aria-hidden="true"></span>
      <span>${esc(t(`charts.layers.${k}`))}</span>
    </button>
  `).join('');

  // Action Windows Cards
  const aw = sectorObj.action_windows;
  let windowsCardsHtml = '';
  if (aw && Array.isArray(aw.windows) && aw.windows.length > 0) {
    windowsCardsHtml = `
      <div class="window-cards-grid">
        ${aw.windows.map((w) => {
          const mod = windowModClass(w.window_type);
          const confPct = Math.round((w.window_confidence_score || 0) * 100);
          const drivers = (w.driver_tags || []).map((d) => `<span class="driver-tag">${esc(tHolidayTag(d))}</span>`).join('');
          return `
            <article class="window-card window-card--${mod}">
              <span class="window-type-label">${esc(tWindowType(w.window_type))}</span>
              <div class="window-dates">${esc(formatDateShort(w.date_start))} – ${esc(formatDateShort(w.date_end))}</div>
              <div class="window-weeks">${esc(w.iso_week_start)} – ${esc(w.iso_week_end)} · ${esc(t('windows.expectedLift'))}: <strong>${formatPct(w.expected_lift_pct, 1, true)}</strong></div>
              <p style="font-size:var(--text-xs);color:var(--ink-secondary);">${esc(t(`windows.descriptions.${w.window_type}`))}</p>
              ${drivers ? `<div class="driver-tags">${drivers}</div>` : ''}
              <div class="confidence-row">
                <span>${esc(t(`windows.confidence.${w.window_confidence_label}`))}</span>
                <div class="confidence-meter" aria-hidden="true"><div class="confidence-fill" style="width:${confPct}%"></div></div>
                <strong>${confPct}%</strong>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  } else {
    windowsCardsHtml = `<div class="empty-card"><p>${esc(t('windows.emptyEvergreen'))}</p></div>`;
  }

  // Forecast Summary Card
  const fc = sectorObj.forecast;
  let forecastHtml = '';
  if (fc) {
    const m26 = fc.cv_metrics?.h1_26 || {};
    const m13 = fc.cv_metrics?.h1_13 || {};
    const warn = Boolean(fc.conformal_calibration?.calibration_warning);
    const exceedsAny = (fc.series || []).some((pt) => pt.exceeds_historical_peak_flag);
    forecastHtml = `
      <div class="surface-card">
        <div class="chart-header">
          <div>
            <h3 class="chart-title">${esc(t('forecast.sectionTitle'))}</h3>
            <p class="chart-subtitle">${esc(t('forecast.modelSelected'))}: <strong>${esc(t(`forecast.models.${fc.selected_model}`, null, fc.selected_model))}</strong></p>
          </div>
          <span class="conformal-badge ${warn ? 'conformal-badge--warn' : 'conformal-badge--pass'}">
            ${esc(warn ? t('forecast.calibrationWarning') : t('forecast.calibrationOk'))}
          </span>
        </div>
        <div class="trait-chip" style="align-self:flex-start;">
          ${esc(fc.beat_baseline ? t('forecast.beatBaselineTrue') : t('forecast.beatBaselineFalse'))}
        </div>
        <div class="metrics-mini-grid">
          <div class="metric-tile">
            <div class="metric-tile-label">MASE (${esc(t('forecast.metrics.horizon26'))})</div>
            <div class="metric-tile-val">${formatNumber(m26.mase, { maximumFractionDigits: 3 })}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-label">RelMAE (${esc(t('forecast.metrics.horizon26'))})</div>
            <div class="metric-tile-val">${formatNumber(m26.rel_mae, { maximumFractionDigits: 3 })}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-label">sMAPE (${esc(t('forecast.metrics.horizon13'))})</div>
            <div class="metric-tile-val">${formatPct(m13.smape, 1)}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-label">${esc(t('forecast.metrics.skillScore'))} (26w)</div>
            <div class="metric-tile-val">${formatNumber(m26.skill_score, { maximumFractionDigits: 3 })}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-label">RMSE (26w)</div>
            <div class="metric-tile-val">${formatNumber(m26.rmse, { maximumFractionDigits: 2 })}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-label">MASE (13w)</div>
            <div class="metric-tile-val">${formatNumber(m13.mase, { maximumFractionDigits: 3 })}</div>
          </div>
        </div>
        ${exceedsAny ? `<p class="chart-footnote">${esc(t('forecast.exceedsPeakNote'))}</p>` : ''}
      </div>
    `;
  } else if (status === 'seasonal_only') {
    forecastHtml = `
      <div class="honesty-card" style="padding:var(--space-4);">
        <h3 class="honesty-title" style="font-size:var(--text-base);">${esc(t('honestyGate.statusLabels.seasonal_only'))}</h3>
        <p class="honesty-desc">${esc(t('honestyGate.lockSubtitleSeasonal'))}</p>
      </div>
    `;
  }

  const traits = Array.isArray(pattern.secondary_traits) ? pattern.secondary_traits : [];

  container.innerHTML = `
    <div class="section-block">
      ${filterBarHtml}
      ${statusHeaderHtml}

      <article class="chart-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('charts.titles.decompForecast'))}</h2>
            <p class="chart-subtitle">${esc(t('charts.subtitles.decompForecast'))}</p>
          </div>
          <div class="layer-chips" role="group" aria-label="${esc(t('charts.legend'))}">
            ${layerChipsHtml}
          </div>
        </div>
        <div class="chart-stage" id="explorer-decomp-chart"></div>
        <p class="chart-footnote">${esc(t('explorer.trendsCaveat'))} ${esc(t('explorer.decompositionIdentityNote'))}</p>
      </article>

      <article class="chart-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('windows.sectionTitle'))}</h2>
            <p class="chart-subtitle">${esc(t('windows.subtitle'))}</p>
          </div>
          <div class="gantt-legend">
            <span class="gantt-legend-item"><span class="gantt-swatch gantt-swatch--prep"></span>${esc(t('windows.types.launch_prep'))}</span>
            <span class="gantt-legend-item"><span class="gantt-swatch gantt-swatch--surge"></span>${esc(t('windows.types.peak_surge'))}</span>
            <span class="gantt-legend-item"><span class="gantt-swatch gantt-swatch--cooldown"></span>${esc(t('windows.types.cooldown_validation'))}</span>
          </div>
        </div>
        <div id="explorer-gantt-chart"></div>
        ${windowsCardsHtml}
      </article>

      <div class="split-7-5">
        <article class="surface-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <h3 class="chart-title">${esc(t('explorer.regimeCardTitle'))}</h3>
            <span class="regime-badge ${regimeCssClass(regime)}">${esc(tRegime(regime))}</span>
          </div>
          <p style="font-size:var(--text-sm);color:var(--ink-secondary);">${esc(tRegimeExplain(regime))}</p>
          ${traits.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">${traits.map((tr) => `<span class="trait-chip">${esc(t(`regimes.traits.${tr}`, null, tr))}</span>`).join('')}</div>` : ''}
          <div class="metrics-mini-grid">
            <div class="metric-tile"><div class="metric-tile-label">F<sub>Trend</sub></div><div class="metric-tile-val">${formatNumber(metrics.f_trend, { maximumFractionDigits: 2 })}</div></div>
            <div class="metric-tile"><div class="metric-tile-label">F<sub>S+H</sub></div><div class="metric-tile-val">${formatNumber(metrics.f_seasonal_holiday, { maximumFractionDigits: 2 })}</div></div>
            <div class="metric-tile"><div class="metric-tile-label">Growth/yr</div><div class="metric-tile-val">${metrics.annualized_growth_rate !== undefined && metrics.annualized_growth_rate !== null ? formatPct(metrics.annualized_growth_rate * 100, 1, true) : '—'}</div></div>
            <div class="metric-tile"><div class="metric-tile-label">Peak / Trough</div><div class="metric-tile-val">${formatNumber(metrics.peak_to_trough_ratio, { maximumFractionDigits: 2 })}×</div></div>
            <div class="metric-tile"><div class="metric-tile-label">MK p-val</div><div class="metric-tile-val">${formatNumber(metrics.mk_p_value, { maximumFractionDigits: 3 })}</div></div>
            <div class="metric-tile"><div class="metric-tile-label">Spikes</div><div class="metric-tile-val">${formatNumber(metrics.spike_count)}</div></div>
          </div>
          <div style="margin-top:var(--space-2);">
            <h4 class="tier-group-heading" style="margin-bottom:var(--space-2);"><span>${esc(t('explorer.macroSnapshotTitle'))}</span></h4>
            ${macroTilesHtml}
          </div>
        </article>
        ${forecastHtml}
      </div>
    </div>
  `;

  // Hydrate interactive SVG charts after DOM mount
  const decompEl = container.querySelector('#explorer-decomp-chart');
  if (decompEl) renderDecompForecastChart(decompEl, sectorObj, state.chartLayers);

  const ganttEl = container.querySelector('#explorer-gantt-chart');
  if (ganttEl) renderActionGantt(ganttEl, sectorObj.action_windows);
}

/* ==========================================================================
   TAB 3 — Pola Lintas Negara (Clustering & Pre-Whitened Lead-Lag BH-FDR)
   ========================================================================== */
export function renderCrossCountryTab(container, state) {
  if (state.loading.crossCountry) {
    container.innerHTML = renderLoadingCard();
    return;
  }
  if (state.errors.crossCountry) {
    container.innerHTML = renderErrorCard(state.errors.crossCountry, 'retry-cross');
    return;
  }
  const ccData = state.data.crossCountry;
  if (!ccData) {
    container.innerHTML = renderLoadingCard();
    return;
  }

  const clustering = ccData.clustering || {};
  const clusterObj = state.clusterMode === 'country_aggregate'
    ? clustering.country_aggregate
    : clustering.by_sector?.[state.clusterMode];

  const sectors = getSectorIds();
  const leadLag = ccData.lead_lag_vs_id || {};
  const allPairs = Array.isArray(leadLag.pairs) ? leadLag.pairs : [];
  const filteredPairs = state.leadLagSigOnly
    ? allPairs.filter((p) => p.is_significant_fdr)
    : allPairs;

  // Pivot heatmap: rows = partner countries present, cols = sectors present
  const pairCountries = [...new Set(allPairs.map((p) => p.country_code))].sort();
  const pairSectors = [...new Set(allPairs.map((p) => p.sector_id))];
  const pairLookup = new Map(allPairs.map((p) => [`${p.country_code}::${p.sector_id}`, p]));

  const selectedKey = state.selectedLeadLagPair
    ? `${state.selectedLeadLagPair.country_code}::${state.selectedLeadLagPair.sector_id}`
    : (filteredPairs[0] ? `${filteredPairs[0].country_code}::${filteredPairs[0].sector_id}` : null);
  const selectedPair = selectedKey ? pairLookup.get(selectedKey) : null;

  let clusterBodyHtml = '';
  if (!clusterObj || clusterObj.cluster_status === 'insufficient_countries') {
    clusterBodyHtml = `<div class="honesty-card" style="padding:var(--space-4);"><p class="honesty-desc">${esc(t('crossCountry.insufficientCountries'))}</p></div>`;
  } else {
    const groups = Array.isArray(clusterObj.clusters) ? clusterObj.clusters : [];
    clusterBodyHtml = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:var(--space-2);">
        <span class="trait-chip">k = <strong>${formatNumber(clusterObj.k)}</strong></span>
        <span class="trait-chip">${esc(t('crossCountry.silhouetteLabel'))}: <strong>${formatNumber(clusterObj.silhouette_score, { maximumFractionDigits: 3 })}</strong></span>
        <span class="trait-chip">${esc(t('crossCountry.ariLabel'))}: <strong>${formatNumber(clusterObj.bootstrap_ari_mean, { maximumFractionDigits: 3 })}</strong> (${esc(t(`crossCountry.stabilityLabels.${clusterObj.stability_label}`, null, clusterObj.stability_label || '—'))})</span>
      </div>
      <div class="cluster-grid">
        ${groups.map((grp, i) => `
          <div class="cluster-card">
            <strong style="font-size:var(--text-sm);color:var(--brand-primary);">Cluster ${i + 1}</strong>
            <div class="cluster-members">
              ${(grp.members || grp.countries || []).map((m) => `<span class="cluster-member-chip">${esc(m)} · ${esc(tCountry(m))}</span>`).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  let heatmapHtml = '';
  if (!pairCountries.length || !pairSectors.length) {
    heatmapHtml = `<div class="empty-card"><p>${esc(t('crossCountry.noLeadLagPairs'))}</p></div>`;
  } else {
    heatmapHtml = `
      <div class="heatmap-wrap">
        <table class="heatmap-table">
          <thead>
            <tr>
              <th>${esc(t('controls.countryLabel'))}</th>
              ${pairSectors.map((sid) => `<th title="${esc(tSector(sid))}">${esc(tSector(sid).slice(0, 14))}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${pairCountries.map((code) => `
              <tr>
                <th>${esc(code)}</th>
                ${pairSectors.map((sid) => {
                  const p = pairLookup.get(`${code}::${sid}`);
                  if (!p || (state.leadLagSigOnly && !p.is_significant_fdr)) {
                    return `<td><button type="button" class="heatmap-cell-btn is-excluded" disabled>—</button></td>`;
                  }
                  const ccf = Number(p.ccf || 0);
                  let cls = '';
                  if (ccf >= 0.25) cls = 'is-pos-strong';
                  else if (ccf >= 0.12) cls = 'is-pos-mild';
                  else if (ccf <= -0.25) cls = 'is-neg-strong';
                  else if (ccf <= -0.12) cls = 'is-neg-mild';
                  if (p.is_significant_fdr) cls += ' is-fdr-sig';
                  if (selectedKey === `${code}::${sid}`) cls += ' is-selected';
                  return `
                    <td>
                      <button type="button" class="heatmap-cell-btn ${cls}" data-action="select-leadlag" data-country="${esc(code)}" data-sector="${esc(sid)}" title="${esc(tCountry(code))} × ${esc(tSector(sid))}">
                        <span>${p.best_lag_weeks > 0 ? '+' : ''}${p.best_lag_weeks}w</span>
                        <span style="font-size:0.65rem;opacity:0.85;">${formatNumber(ccf, { maximumFractionDigits: 2 })}</span>
                      </button>
                    </td>
                  `;
                }).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="section-block">
      <div class="non-causal-banner" role="note">
        <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4M12 8h.01"></path></svg>
        <div>
          <strong>${esc(t('crossCountry.leadLagGuardrailTitle'))}:</strong>
          ${esc(t('crossCountry.leadLagGuardrailBody'))}
        </div>
      </div>

      <section class="surface-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('crossCountry.clusteringTitle'))}</h2>
            <p class="chart-subtitle">${esc(t('crossCountry.clusteringSubtitle'))}</p>
          </div>
          <div class="filter-field" style="min-width:210px;">
            <label class="sr-only" for="cluster-mode-select">${esc(t('crossCountry.clusterModeLabel'))}</label>
            <select id="cluster-mode-select" class="control-select" data-action="change-cluster-mode">
              <option value="country_aggregate"${state.clusterMode === 'country_aggregate' ? ' selected' : ''}>${esc(t('crossCountry.countryAggregate'))}</option>
              ${sectors.map((sid) => `<option value="${esc(sid)}"${state.clusterMode === sid ? ' selected' : ''}>${esc(tSector(sid))}</option>`).join('')}
            </select>
          </div>
        </div>
        ${clusterBodyHtml}
      </section>

      <section class="split-7-5">
        <article class="chart-card">
          <div class="chart-header">
            <div>
              <h2 class="chart-title">${esc(t('crossCountry.leadLagTitle'))}</h2>
              <p class="chart-subtitle">${esc(t('charts.subtitles.leadLagHeatmap'))} · ${esc(t('crossCountry.fdrTotalTested', { n: formatNumber(leadLag.total_hypotheses_tested || 0) }))}</p>
            </div>
            <button type="button" class="filter-pill" data-action="toggle-fdr-only" aria-pressed="${state.leadLagSigOnly}">
              ${esc(t('crossCountry.significantOnly'))}
            </button>
          </div>
          ${heatmapHtml}
        </article>

        <aside class="ccf-drawer">
          <h3 class="chart-title" style="font-size:var(--text-base);margin-bottom:var(--space-2);">${esc(t('crossCountry.drawerTitle'))}</h3>
          ${selectedPair ? `
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:var(--space-3);">
              <span class="country-iso">${esc(selectedPair.country_code)}</span>
              <strong>${esc(tSector(selectedPair.sector_id))}</strong>
            </div>
            <div class="metrics-mini-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:var(--space-3);">
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('crossCountry.bestLag'))}</div><div class="metric-tile-val">${selectedPair.best_lag_weeks > 0 ? '+' : ''}${selectedPair.best_lag_weeks}w</div></div>
              <div class="metric-tile"><div class="metric-tile-label">CCF</div><div class="metric-tile-val">${formatNumber(selectedPair.ccf, { maximumFractionDigits: 3 })}</div></div>
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('crossCountry.qValueBh'))}</div><div class="metric-tile-val">${formatNumber(selectedPair.q_value_bh, { maximumFractionDigits: 3 })}</div></div>
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('crossCountry.arOrder'))}</div><div class="metric-tile-val">AR(${formatNumber(selectedPair.prewhitening_ar_order)})</div></div>
            </div>
            <p style="font-size:var(--text-xs);color:var(--ink-secondary);margin-bottom:var(--space-2);">
              ${esc(selectedPair.best_lag_weeks > 0
                ? t('crossCountry.lagPositiveExplain', { country: tCountry(selectedPair.country_code), weeks: selectedPair.best_lag_weeks })
                : selectedPair.best_lag_weeks < 0
                  ? t('crossCountry.lagNegativeExplain', { country: tCountry(selectedPair.country_code), weeks: Math.abs(selectedPair.best_lag_weeks) })
                  : t('crossCountry.lagZeroExplain'))}
            </p>
            <div id="ccf-profile-chart"></div>
          ` : `<p class="chart-subtitle">${esc(t('charts.tooltips.clickCellHint'))}</p>`}
        </aside>
      </section>
    </div>
  `;

  if (selectedPair) {
    const ccfEl = container.querySelector('#ccf-profile-chart');
    if (ccfEl) renderCcfBarChart(ccfEl, selectedPair);
  }
}

/* ==========================================================================
   TAB 4 — Makro & Perdagangan (World Bank WDI + UN Comtrade)
   ========================================================================== */
export function renderTradeMacroTab(container, state) {
  if (state.loading.tradeMacro) {
    container.innerHTML = renderLoadingCard();
    return;
  }
  if (state.errors.tradeMacro) {
    container.innerHTML = renderErrorCard(state.errors.tradeMacro, 'retry-trade');
    return;
  }
  const tm = state.data.tradeMacro;
  if (!tm) {
    container.innerHTML = renderLoadingCard();
    return;
  }

  const sectorIds = Object.keys(tm.comtrade_sectors || {});
  const secId = sectorIds.includes(state.tradeSector) ? state.tradeSector : (sectorIds[0] || '');
  const comSec = tm.comtrade_sectors?.[secId] || {};
  const tradeMode = comSec.trade_mode || 'not_applicable';

  // World Bank WDI latest per country
  const wdiPanel = tm.world_bank_panel || {};
  const countries = getOrderedCountries();
  const buildWdiSeriesItems = (indCode, key) => countries.map((code) => {
    const rows = wdiPanel[code]?.[indCode] || [];
    const latest = [...rows].filter((r) => r.value !== null && r.value !== undefined).sort((a, b) => b.year - a.year)[0];
    return {
      code,
      title: tCountry(code),
      value: latest ? latest.value : null,
      sub: latest ? `${t('tradeMacro.latestYearLabel')}: ${latest.year}` : '',
      key,
    };
  });

  // Comtrade bilateral exports (latest year per partner)
  const expByPartner = new Map();
  for (const r of (comSec.id_exports_to_asean || [])) {
    const cur = expByPartner.get(r.partner_iso2);
    if (!cur || r.year > cur.year) expByPartner.set(r.partner_iso2, r);
  }
  const expItems = [...expByPartner.values()]
    .sort((a, b) => (b.export_usd || 0) - (a.export_usd || 0))
    .map((r) => ({
      code: r.partner_iso2,
      title: tCountry(r.partner_iso2),
      value: r.export_usd,
      sub: `${r.year}${r.yoy_pct !== null && r.yoy_pct !== undefined ? ` · YoY ${formatPct(r.yoy_pct, 1, true)}` : ''}`,
    }));

  const impItems = (comSec.partner_world_imports || [])
    .slice()
    .sort((a, b) => (b.import_usd || 0) - (a.import_usd || 0))
    .map((r) => ({
      code: r.iso2,
      title: tCountry(r.iso2),
      value: r.import_usd,
      sub: r.latest_reported_year
        ? `${r.latest_reported_year}${r.reporting_lag_years ? ` (lag ${r.reporting_lag_years}y)` : ''}${r.mirror_fallback_used ? ` · ${t('tradeMacro.mirrorFallbackBadge')}` : ''}`
        : t('states.notAvailable'),
    }));

  const modeClass = tradeMode === 'merchandise_direct' ? 'direct' : tradeMode === 'proxy_only' ? 'proxy' : 'na';

  let comtradeBodyHtml = '';
  if (tradeMode === 'not_applicable') {
    comtradeBodyHtml = `
      <div class="honesty-card" style="padding:var(--space-5);">
        <h3 class="honesty-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.notApplicableTitle'))}</h3>
        <p class="honesty-desc">${esc(t('tradeMacro.notApplicableBody'))}</p>
        ${comSec.trade_scope_note ? `<span class="trait-chip" style="align-self:flex-start;">${esc(comSec.trade_scope_note)}</span>` : ''}
      </div>
    `;
  } else {
    comtradeBodyHtml = `
      ${tradeMode === 'proxy_only' ? `<div class="non-causal-banner" style="margin-bottom:var(--space-3);">${esc(t('tradeMacro.proxyOnlyNote'))}</div>` : ''}
      <div class="split-6-6">
        <div class="surface-card">
          <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.exportsTitle'))}</h3>
          ${expItems.length ? buildCompareBarsHtml(expItems, { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--export' }) : `<p class="chart-subtitle">${esc(t('tradeMacro.noComtradeData'))}</p>`}
        </div>
        <div class="surface-card">
          <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.importsTitle'))}</h3>
          ${impItems.length ? buildCompareBarsHtml(impItems, { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--import' }) : `<p class="chart-subtitle">${esc(t('tradeMacro.noComtradeData'))}</p>`}
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="section-block">
      <section class="filter-bar">
        <div class="filter-field">
          <label class="control-label" for="trade-sector-select">${esc(t('controls.sectorLabel'))}</label>
          <select id="trade-sector-select" class="control-select" data-action="change-trade-sector">
            ${sectorIds.map((sid) => `<option value="${esc(sid)}"${sid === secId ? ' selected' : ''}>${esc(tSector(sid))}</option>`).join('')}
          </select>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
          <span class="trade-mode-badge trade-mode--${modeClass}">${esc(t(`tradeMacro.tradeModes.${tradeMode}`))}</span>
          ${(comSec.hs_codes || []).length ? `<span class="trait-chip">${esc(t('tradeMacro.hsCodesLabel'))}: ${(comSec.hs_codes || []).map(esc).join(', ')}</span>` : ''}
        </div>
      </section>

      <section class="surface-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('tradeMacro.comtradeTitle'))}</h2>
            <p class="chart-subtitle">${esc(t('tradeMacro.comtradeSubtitle'))} · ${esc(t('tradeMacro.nonAdditiveNote'))}</p>
          </div>
        </div>
        ${comtradeBodyHtml}
      </section>

      <section class="surface-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('tradeMacro.wdiTitle'))}</h2>
            <p class="chart-subtitle">${esc(t('tradeMacro.wdiSubtitle'))} · ${esc(t('tradeMacro.wdiLagNote'))}</p>
          </div>
        </div>
        <div class="split-6-6">
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.gdpPerCapita'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('NY.GDP.PCAP.CD', 'gdp_per_capita_usd'), { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--export' })}
          </div>
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.internetUsers'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('IT.NET.USER.ZS', 'internet_users_pct'), { valueFormatter: (v) => formatPct(v, 1), fillClass: 'bar-fill--import', maxVal: 100 })}
          </div>
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.population'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('SP.POP.TOTL', 'population'), { valueFormatter: (v) => formatMacroValue('population', v), fillClass: 'bar-fill--export' })}
          </div>
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.householdConsumption'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('NE.CON.PRVT.CD', 'household_consumption_usd'), { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--import' })}
          </div>
        </div>
      </section>
    </div>
  `;
}

/* ==========================================================================
   TAB 5 — Metodologi, Validasi Ritel & Kesegaran Data
   ========================================================================== */
export function renderMethodologyTab(container, state) {
  const manifest = state.data.manifest;
  if (state.loading.validationRetail && !state.data.validationRetail) {
    container.innerHTML = renderLoadingCard();
    return;
  }
  const retail = state.data.validationRetail?.countries || {};
  const countries = getOrderedCountries();

  const retailCardsHtml = countries.map((code) => {
    const item = retail[code];
    const st = item?.validation_status || 'unavailable';
    const isVal = st === 'validated';
    const results = Array.isArray(item?.results) ? item.results : [];
    const topRes = results.slice(0, 3);

    return `
      <article class="validation-card ${isVal ? 'validation-card--validated' : 'validation-card--unavailable'}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="country-iso">${esc(code)}</span>
            <strong>${esc(tCountry(code))}</strong>
          </div>
          <span class="freshness-pill ${isVal ? 'freshness--fresh' : 'freshness--cached'}">
            ${esc(t(`retail.statuses.${st}`, null, st))}
          </span>
        </div>
        ${item?.source_name ? `<div class="chart-subtitle">${esc(item.source_name)}${item.data_through_month ? ` · ${esc(item.data_through_month)}` : ''}</div>` : ''}
        <p style="font-size:var(--text-xs);color:var(--ink-secondary);">${esc(t(`retail.statusNotes.${st}`, null, ''))}</p>
        ${topRes.length ? topRes.map((r) => {
          const rPct = Math.min(100, Math.abs(r.pearson_r || 0) * 100);
          return `
            <div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border-subtle);font-size:var(--text-xs);">
              <div style="display:flex;justify-content:space-between;gap:6px;">
                <strong>${esc(tSector(r.sector_id))} (L${r.lag_months})</strong>
                <span>r=${formatNumber(r.pearson_r, { maximumFractionDigits: 2 })} · ρ=${formatNumber(r.spearman_rho, { maximumFractionDigits: 2 })}</span>
              </div>
              <div class="corr-meter" style="margin-top:4px;" aria-hidden="true"><div class="corr-fill" style="width:${rPct.toFixed(0)}%;"></div></div>
            </div>
          `;
        }).join('') : ''}
      </article>
    `;
  }).join('');

  const telemetryRows = countries.map((code) => {
    const m = manifest?.countries?.[code];
    if (!m) return '';
    return `
      <tr>
        <td><span class="country-iso">${esc(code)}</span> ${esc(tCountry(code))}</td>
        <td><span class="tier-pill ${m.tier === 1 ? 'tier-pill--t1' : 'tier-pill--t2'}">T${m.tier}</span></td>
        <td>${formatNumber(m.fresh_series_count)}</td>
        <td>${formatNumber(m.stale_series_count)}</td>
        <td>${m.oldest_fetch_utc ? esc(formatDateShort(m.oldest_fetch_utc)) : esc(t('freshness.labels.not_yet_fetched'))}</td>
      </tr>
    `;
  }).join('');

  const sourcesRows = Object.entries(manifest?.sources || {}).map(([layer, info]) => `
    <tr>
      <td><strong>${esc(t(`freshness.layerNames.${layer}`, null, layer))}</strong></td>
      <td><span class="freshness-pill ${freshnessCssClass(info.status, info.stale_flag)}">${esc(t(`freshness.labels.${info.status}`, null, info.status))}</span></td>
      <td>${info.last_success_utc ? esc(formatDateShort(info.last_success_utc)) : '—'}</td>
    </tr>
  `).join('');

  const stats = manifest?.stats_summary || {};

  container.innerHTML = `
    <div class="section-block">
      <section class="surface-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('retail.title'))}</h2>
            <p class="chart-subtitle">${esc(t('retail.subtitle'))} · ${esc(t('retail.caveatScopeMismatch'))}</p>
          </div>
        </div>
        <div class="validation-grid">${retailCardsHtml}</div>
      </section>

      <section class="surface-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('freshness.title'))}</h2>
            <p class="chart-subtitle">${esc(t('freshness.subtitle'))}</p>
          </div>
          <span class="trait-chip">${esc(t('freshness.statsVersion'))}: <strong>${esc(stats.stats_engine_version || '—')}</strong></span>
        </div>
        <div class="metrics-mini-grid" style="margin-bottom:var(--space-2);">
          <div class="metric-tile">
            <div class="metric-tile-label">${esc(t('kpis.beatBaselineRate'))}</div>
            <div class="metric-tile-val">${stats.forecast_beat_baseline_rate !== null && stats.forecast_beat_baseline_rate !== undefined ? formatPct(stats.forecast_beat_baseline_rate * 100, 1) : '—'}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-label">${esc(t('kpis.conformalCoverage80'))}</div>
            <div class="metric-tile-val">${stats.global_conformal_coverage_80 !== null && stats.global_conformal_coverage_80 !== undefined ? formatPct(stats.global_conformal_coverage_80 * 100, 1) : '—'}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-label">${esc(t('kpis.conformalCoverage95'))}</div>
            <div class="metric-tile-val">${stats.global_conformal_coverage_95 !== null && stats.global_conformal_coverage_95 !== undefined ? formatPct(stats.global_conformal_coverage_95 * 100, 1) : '—'}</div>
          </div>
        </div>
        <div class="split-6-6">
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${esc(t('freshness.columns.country'))}</th>
                  <th>Tier</th>
                  <th>${esc(t('freshness.columns.freshCount'))}</th>
                  <th>${esc(t('freshness.columns.staleCount'))}</th>
                  <th>${esc(t('freshness.columns.lastFetch'))}</th>
                </tr>
              </thead>
              <tbody>${telemetryRows}</tbody>
            </table>
          </div>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${esc(t('freshness.columns.source'))}</th>
                  <th>${esc(t('freshness.columns.status'))}</th>
                  <th>${esc(t('freshness.columns.lastFetch'))}</th>
                </tr>
              </thead>
              <tbody>${sourcesRows}</tbody>
            </table>
          </div>
        </div>
      </section>

      <section class="surface-card">
        <h2 class="chart-title">${esc(t('methodology.title'))}</h2>
        <p class="chart-subtitle">${esc(t('methodology.subtitle'))}</p>
        <div class="split-6-6">
          <div class="cluster-card"><strong>${esc(t('methodology.layers.l1Title'))}</strong><p style="font-size:var(--text-xs);color:var(--ink-secondary);">${esc(t('methodology.layers.l1Body'))}</p></div>
          <div class="cluster-card"><strong>${esc(t('methodology.layers.l2Title'))}</strong><p style="font-size:var(--text-xs);color:var(--ink-secondary);">${esc(t('methodology.layers.l2Body'))}</p></div>
          <div class="cluster-card"><strong>${esc(t('methodology.layers.l3Title'))}</strong><p style="font-size:var(--text-xs);color:var(--ink-secondary);">${esc(t('methodology.layers.l3Body'))}</p></div>
          <div class="cluster-card"><strong>${esc(t('methodology.layers.l4Title'))}</strong><p style="font-size:var(--text-xs);color:var(--ink-secondary);">${esc(t('methodology.layers.l4Body'))}</p></div>
        </div>
        <div class="cluster-card" style="margin-top:var(--space-2);">
          <strong>${esc(t('methodology.translationTitle'))}</strong>
          <p style="font-size:var(--text-xs);color:var(--ink-secondary);">${esc(t('methodology.translationBody'))}</p>
          <p style="font-size:var(--text-xs);color:var(--ink-muted);">${esc(t('methodology.hijriCaveat'))}</p>
        </div>
      </section>
    </div>
  `;
}
