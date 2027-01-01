/**
 * Pure view renderers — Refined Tidewell Editorial Minimalist:
 * - Overview: Monumental two-tone hero + pure photo arc + frameless KPIs
 *             + obsidian #12141B spotlight band w/ pastel stickers + airy country ribbon
 * - Explorer: coss ui searchable comboboxes + Bklit UI spline/area chart
 *             + Kibo UI 52-week action timeline (restrained, zero clutter)
 *
 * Zero mock data: renders strictly from real loaded docs/data/*.json payloads.
 */

import {
  t, tCountry, tSector, tRegime, tRegimeExplain, tWindowType, tHolidayTag,
  formatNumber, formatPct, formatCompactUsd, formatDateShort,
} from './i18n.js';
import {
  getSectorIds, getOrderedCountries, selectCountryAndSector, emit,
  ensureCrossCountryLoaded, ensureTradeMacroLoaded, ensureValidationRetailLoaded,
} from './state.js';
import {
  renderDecompForecastChart,
  bindLegendHoverDimming,
  renderCcfBarChart,
  buildCompareBarsHtml,
  formatMacroValue,
} from './charts.js';
import { renderKiboGantt } from './kibo-gantt.js';
import { buildSegmentedHtml, mountCombobox } from './coss-controls.js';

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
      <div class="skeleton skeleton-line" style="max-width: 220px;"></div>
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

function buildCountryOptions(manifest, countries) {
  return countries.map((code) => {
    const tier = manifest.countries?.[code]?.tier || 2;
    return {
      value: code,
      label: `${code} — ${tCountry(code)}`,
      badge: `T${tier}`,
      dotClass: tier === 1 ? 'coss-status-dot--t1' : 'coss-status-dot--t2',
    };
  });
}

function buildSectorOptions(sectors, countryObj = null) {
  return sectors.map((sid) => {
    const elStatus = countryObj?.sectors?.[sid]?.quality_gate?.series_eligibility_status;
    let dotClass = '';
    if (elStatus === 'full_analytics') dotClass = 'coss-status-dot--full';
    else if (elStatus === 'seasonal_only') dotClass = 'coss-status-dot--seasonal';
    else if (elStatus === 'macro_only_sparse') dotClass = 'coss-status-dot--sparse';
    return {
      value: sid,
      label: tSector(sid),
      badge: elStatus === 'full_analytics' ? 'Full' : elStatus === 'seasonal_only' ? 'S+H' : '',
      dotClass,
    };
  });
}

function zoomOptions() {
  return [
    { value: 3, label: t('controls.zoom3m', null, '3M') },
    { value: 6, label: t('controls.zoom6m', null, '6M') },
    { value: 12, label: t('controls.zoom12m', null, '12M') },
  ];
}

/* ==========================================================================
   TAB 1 — Overview (True Tidewell 3-Act Editorial Minimalism)
   Act 1: Monumental two-tone hero + pure 4-card photo arc + frameless KPIs
   Act 2: Sculptural #12141B dark obsidian band w/ tilted pastel stickers
   Act 3: Airy 11-country ribbon directly on warm linen canvas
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

  // Act 1: Pure, unobstructed 16-sector scrollable Tidewell curved photo wheel
  const deckSpec = [
    { sec: 'fashion_apparel', img: './assets/photos/sector-fashion.webp', altKey: 'overview.photoAltFashion', altFallback: 'ASEAN linen and fashion textiles' },
    { sec: 'food_beverage', img: './assets/photos/sector-fb.webp', altKey: 'overview.photoAltFb', altFallback: 'Southeast Asian artisan iced coffee' },
    { sec: 'beauty_personal_care', img: './assets/photos/sector-beauty.webp', altKey: 'overview.photoAltBeauty', altFallback: 'Minimal amber skincare bottles' },
    { sec: 'tech_electronics', img: './assets/photos/sector-tech.webp', altKey: 'overview.photoAltTech', altFallback: 'Minimal studio laptop desk' },
    { sec: 'home_living', img: './assets/photos/sector-home.webp', altKey: '', altFallback: 'Minimal oak stool and ceramic vase' },
    { sec: 'travel_hospitality', img: './assets/photos/sector-travel.webp', altKey: '', altFallback: 'Minimal canvas travel bag by coastal window' },
    { sec: 'health_wellness_pharma', img: './assets/photos/sector-health.webp', altKey: '', altFallback: 'Amber glass bottle and marble mortar' },
    { sec: 'fitness_sports', img: './assets/photos/sector-fitness.webp', altKey: '', altFallback: 'Rolled linen yoga mat and ceramic flask' },
    { sec: 'baby_kids_parenting', img: './assets/photos/sector-baby.webp', altKey: '', altFallback: 'Beechwood arch toy and cotton muslin' },
    { sec: 'automotive_mobility', img: './assets/photos/sector-auto.webp', altKey: '', altFallback: 'Pearl-silver car curve in dawn light' },
    { sec: 'gaming_toys_hobbies', img: './assets/photos/sector-gaming.webp', altKey: '', altFallback: 'Ceramic chess piece and game controller' },
    { sec: 'education_edtech', img: './assets/photos/sector-education.webp', altKey: '', altFallback: 'Neutral linen-bound books and notebook' },
    { sec: 'pet_care', img: './assets/photos/sector-pet.webp', altKey: '', altFallback: 'Stoneware pet bowl and woven leash' },
    { sec: 'finance_fintech', img: './assets/photos/sector-finance.webp', altKey: '', altFallback: 'Minimalist metal sculpture on travertine' },
    { sec: 'real_estate_property', img: './assets/photos/sector-realestate.webp', altKey: '', altFallback: 'Modern tropical limestone courtyard arch' },
    { sec: 'b2b_office_packaging_logistics', img: './assets/photos/sector-b2b.webp', altKey: '', altFallback: 'Kraft and alabaster boxes tied with twine' },
  ];

  const deckCopyHtml = (setIdx) => deckSpec.map((item) => {
    const alt = item.altKey ? t(item.altKey, null, item.altFallback) : tSector(item.sec);
    const isClone = setIdx !== 1;
    const targetCc = state.selectedCountry || 'ID';
    return `
      <button type="button" class="wheel-card" data-action="jump-pair" data-country="${esc(targetCc)}" data-sector="${esc(item.sec)}" data-loop-set="${setIdx}"${isClone ? ' aria-hidden="true" tabindex="-1"' : ''}>
        <img class="deck-card-img" src="${esc(item.img)}" alt="${esc(isClone ? '' : alt)}" loading="${setIdx === 1 ? 'eager' : 'lazy'}" decoding="async" draggable="false">
        <span class="deck-card-pill">${esc(tSector(item.sec))}</span>
      </button>
    `;
  }).join('');

  const deckHtml = `${deckCopyHtml(0)}${deckCopyHtml(1)}${deckCopyHtml(2)}`;

  const ctaExploreLabel = t('nav.ctaExplore', null, 'Jelajahi');
  const ctaCrossLabel = t('nav.crossCountry', null, 'Lintas Negara');

  container.innerHTML = `
    <div class="overview-stage">
      <section class="editorial-hero">
        <h1 class="editorial-hero-title">
          <span class="hero-line">${esc(t('overview.heroLine1Muted', null, 'Ritme pasar'))} ${esc(t('overview.heroLine1Ink', null, 'ASEAN'))}</span>
          <span class="hero-line">${esc(t('overview.heroLine2Muted', null, 'terbaca sebelum'))} ${esc(t('overview.heroLine2Ink', null, 'musim dimulai'))}</span>
        </h1>
        <p class="editorial-hero-sub">${esc(t('brand.subtitle'))}. ${esc(t('overview.heroLead'))}</p>
        <div class="hero-cta-row">
          <button type="button" class="hero-pill-cta" data-action="go-explorer">
            <span class="pill-cta-mask">
              <span class="pill-cta-track">
                <span>${esc(ctaExploreLabel)}</span>
                <span aria-hidden="true">${esc(ctaExploreLabel)}</span>
              </span>
            </span>
            <span class="pill-cta-arrow" aria-hidden="true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"></path></svg>
            </span>
          </button>
          <button type="button" class="hero-ghost-cta" data-action="go-cross-country">${esc(ctaCrossLabel)}</button>
        </div>
      </section>

      <section class="photo-wheel" aria-label="${esc(t('overview.quickJumpTitle'))}">
        <button type="button" class="wheel-nav wheel-nav--prev" data-wheel-dir="-1" aria-label="Scroll left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>
        </button>
        <div class="photo-wheel-track" id="overview-photo-wheel" role="region" aria-label="16 sectors">
          ${deckHtml}
        </div>
        <button type="button" class="wheel-nav wheel-nav--next" data-wheel-dir="1" aria-label="Scroll right">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>
        </button>
      </section>
    </div>
  `;
}

/* ==========================================================================
   TAB 2 — Explorer (coss Combobox + Bklit Area Chart + Kibo Gantt + Drawer)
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
      <div class="filter-field" id="explorer-country-cb"></div>
      <div class="filter-field" id="explorer-sector-cb"></div>
    </section>
  `;

  const hydrateCombos = () => {
    mountCombobox(container.querySelector('#explorer-country-cb'), {
      id: 'exp-country',
      label: t('controls.countryLabel'),
      items: buildCountryOptions(manifest, countries),
      value: cc,
      searchPlaceholder: t('controls.searchCountry', null, 'Search country...'),
      emptyText: t('controls.noMatches', null, 'No matches'),
      onSelect: (nextCc) => selectCountryAndSector(nextCc, null, false),
    });
    mountCombobox(container.querySelector('#explorer-sector-cb'), {
      id: 'exp-sector',
      label: t('controls.sectorLabel'),
      items: buildSectorOptions(sectors, countryData),
      value: secId,
      searchPlaceholder: t('controls.searchSector', null, 'Search sector...'),
      emptyText: t('controls.noMatches', null, 'No matches'),
      onSelect: (nextSec) => {
        state.selectedSector = nextSec;
        emit('selection');
      },
    });
  };

  if (state.loading.country === cc || (!countryData && !state.errors.country)) {
    container.innerHTML = `<div class="section-block">${filterBarHtml}${renderLoadingCard()}</div>`;
    hydrateCombos();
    return;
  }
  if (state.errors.country && state.errors.country.iso2 === cc) {
    container.innerHTML = `<div class="section-block">${filterBarHtml}${renderErrorCard(state.errors.country.message, 'retry-country')}</div>`;
    hydrateCombos();
    return;
  }

  const sectorObj = countryData?.sectors?.[secId];
  if (!sectorObj) {
    container.innerHTML = `<div class="section-block">${filterBarHtml}<div class="empty-card">${esc(t('states.noData'))}</div></div>`;
    hydrateCombos();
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

  const statusHeaderHtml = `
    <div class="explorer-status-pills">
      <span class="tier-pill ${isT2 ? 'tier-pill--t2' : 'tier-pill--t1'}">${esc(isT2 ? t('tiers.tier2SparseBadge') : t('tiers.tier1Badge'))}</span>
      <span class="regime-badge ${regimeCssClass(regime)}">${esc(tRegime(regime))}</span>
      <span class="freshness-pill ${freshnessCssClass(fresh.fetch_status, fresh.stale_flag)}">
        ${esc(t(`freshness.labels.${fresh.fetch_status}`, null, fresh.fetch_status || 'unknown'))}
        ${fresh.data_through_date ? `· ${esc(formatDateShort(fresh.data_through_date))}` : ''}
      </span>
    </div>
  `;

  const explorerTopbarHtml = `
    <section class="explorer-topbar">
      <div class="explorer-topbar-selects">
        <div class="filter-field" id="explorer-country-cb"></div>
        <div class="filter-field" id="explorer-sector-cb"></div>
      </div>
      ${statusHeaderHtml}
    </section>
  `;

  const macroTilesHtml = `
    <div class="metrics-mini-grid">
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.population'))} (${esc(macro.population?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('population', macro.population?.value)}</div></div>
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.gdpPerCapita'))} (${esc(macro.gdp_per_capita_usd?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('gdp_per_capita_usd', macro.gdp_per_capita_usd?.value)}</div></div>
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.householdConsumption'))} (${esc(macro.household_consumption_usd?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('household_consumption_usd', macro.household_consumption_usd?.value)}</div></div>
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.internetUsers'))} (${esc(macro.internet_users_pct?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('internet_users_pct', macro.internet_users_pct?.value)}</div></div>
    </div>
  `;

  // Honest Lock Card for macro_only_sparse (balanced 2-col full-height bento)
  if (status === 'macro_only_sparse') {
    const reasons = Array.isArray(gate.gate_failed_reasons) && gate.gate_failed_reasons.length
      ? gate.gate_failed_reasons
      : ['unknown_gate_reason'];
    const activeTier1 = ['ID', 'MY', 'SG', 'TH', 'VN', 'PH']
      .filter((code) => code !== cc && (manifest.countries?.[code]?.fresh_series_count || 0) > 0);
    const quickJumpHtml = activeTier1.length
      ? activeTier1.map((code) => `<button type="button" class="btn btn-secondary btn-compact" data-action="jump-pair" data-country="${esc(code)}" data-sector="${esc(secId)}">${esc(code)} · ${esc(tCountry(code))}</button>`).join('')
      : '';
    container.innerHTML = `
      <div class="bento-page">
        ${explorerTopbarHtml}
        <div class="bento-grid bento-grid--explorer-sparse">
          <article class="honesty-card bento-card">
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
            <div class="honesty-reasons">${reasons.map((r) => `<span class="honesty-reason-pill">${esc(t(`honestyGate.reasons.${r}`, null, r))}</span>`).join('')}</div>
            <div class="metrics-mini-grid">
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.validWeeks'))}</div><div class="metric-tile-val">${formatNumber(gate.n_valid_weeks)}</div></div>
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.zeroRatio'))}</div><div class="metric-tile-val">${gate.zero_week_ratio !== null ? formatPct(gate.zero_week_ratio * 100, 1) : '—'}</div></div>
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.iqr'))}</div><div class="metric-tile-val">${gate.iqr !== null ? formatNumber(gate.iqr, { maximumFractionDigits: 1 }) : '—'}</div></div>
            </div>
          </article>
          <article class="surface-card bento-card">
            <h3 class="chart-title">${esc(t('explorer.macroSnapshotTitle'))} · ${esc(tCountry(cc))}</h3>
            ${macroTilesHtml}
            <div class="honesty-actions" style="margin-top:auto;">
              ${quickJumpHtml}
              <button type="button" class="btn btn-primary btn-compact" data-action="go-trade-sector" data-sector="${esc(secId)}">${esc(t('nav.tradeMacroShort', null, t('nav.tradeMacro')))} →</button>
            </div>
          </article>
        </div>
      </div>
    `;
    hydrateCombos();
    return;
  }

  const layerList = ['observed', 'trend', 'seasonal', 'holiday'];
  if (sectorObj.forecast) layerList.push('forecast', 'band80', 'band95');
  const layerChipsHtml = layerList.map((k) => `
    <button type="button" class="layer-chip" data-action="toggle-layer" data-layer="${k}" aria-pressed="${state.chartLayers[k] ? 'true' : 'false'}">
      <span class="layer-swatch layer-swatch--${k}" aria-hidden="true"></span>
      <span>${esc(t(`charts.layers.${k}`))}</span>
    </button>
  `).join('');

  const rangeSegmentedHtml = buildSegmentedHtml({
    ariaLabel: 'Time range',
    options: [
      { value: '1y', label: t('controls.range1y', null, '1Y') },
      { value: '3y', label: t('controls.range3y', null, '3Y') },
      { value: '5y', label: t('controls.range5y', null, '5Y') },
    ],
    value: state.chartRange,
    action: 'set-chart-range',
    dataAttr: 'range',
  });

  const zoomSegmentedHtml = buildSegmentedHtml({
    ariaLabel: 'Gantt zoom',
    options: zoomOptions(),
    value: state.ganttZoom,
    action: 'set-gantt-zoom',
    dataAttr: 'zoom',
  });

  const aw = sectorObj.action_windows;
  const windowsCardsHtml = (aw && Array.isArray(aw.windows) && aw.windows.length > 0)
    ? `<div class="window-cards-grid">
        ${aw.windows.map((w) => {
          const mod = windowModClass(w.window_type);
          const confPct = Math.round((w.window_confidence_score || 0) * 100);
          const drivers = (w.driver_tags || []).map((d) => `<span class="driver-tag">${esc(tHolidayTag(d))}</span>`).join('');
          return `
            <article class="window-card window-card--${mod}">
              <span class="window-type-label">${esc(tWindowType(w.window_type))}</span>
              <div class="window-dates">${esc(formatDateShort(w.date_start))} – ${esc(formatDateShort(w.date_end))}</div>
              <div class="window-weeks">${esc(w.iso_week_start)} – ${esc(w.iso_week_end)} · <strong>${formatPct(w.expected_lift_pct, 1, true)}</strong></div>
              ${drivers ? `<div class="driver-tags">${drivers}</div>` : ''}
              <div class="confidence-row">
                <span>${esc(t(`windows.confidence.${w.window_confidence_label}`))}</span>
                <div class="confidence-meter" aria-hidden="true"><div class="confidence-fill" style="width:${confPct}%"></div></div>
                <strong>${confPct}%</strong>
              </div>
            </article>
          `;
        }).join('')}
      </div>`
    : `<div class="empty-card"><p>${esc(t('windows.emptyEvergreen'))}</p></div>`;

  const fc = sectorObj.forecast;
  const m26 = fc?.cv_metrics?.h1_26 || {};
  const warn = Boolean(fc?.conformal_calibration?.calibration_warning);
  const statsStripHtml = `
    <section class="surface-card bento-card bento-card--tight">
      <div class="bento-card-head">
        <span class="bento-card-label">${esc(t('explorer.metricsTitle'))}</span>
        ${fc ? `<span class="conformal-badge ${warn ? 'conformal-badge--warn' : 'conformal-badge--pass'}">${esc(warn ? t('forecast.calibrationWarning') : t('forecast.calibrationOk'))}</span>` : `<span class="trait-chip">${esc(t('honestyGate.statusLabels.seasonal_only'))}</span>`}
      </div>
      <div class="metrics-strip-6">
        <div class="metric-tile"><div class="metric-tile-label">F<sub>Trend</sub></div><div class="metric-tile-val">${formatNumber(metrics.f_trend, { maximumFractionDigits: 2 })}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">F<sub>S+H</sub></div><div class="metric-tile-val">${formatNumber(metrics.f_seasonal_holiday, { maximumFractionDigits: 2 })}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">Growth/yr</div><div class="metric-tile-val">${metrics.annualized_growth_rate !== undefined && metrics.annualized_growth_rate !== null ? formatPct(metrics.annualized_growth_rate * 100, 1, true) : '—'}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">Peak / Trough</div><div class="metric-tile-val">${formatNumber(metrics.peak_to_trough_ratio, { maximumFractionDigits: 2 })}×</div></div>
        <div class="metric-tile"><div class="metric-tile-label">${fc ? esc(t(`forecast.models.${fc.selected_model}`, null, fc.selected_model)) : 'MK p-val'}</div><div class="metric-tile-val">${fc ? `MASE ${formatNumber(m26.mase, { maximumFractionDigits: 2 })}` : formatNumber(metrics.mk_p_value, { maximumFractionDigits: 3 })}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">${fc ? 'RelMAE 26w' : 'Spikes'}</div><div class="metric-tile-val">${fc ? formatNumber(m26.rel_mae, { maximumFractionDigits: 2 }) : formatNumber(metrics.spike_count)}</div></div>
      </div>
    </section>
  `;

  container.innerHTML = `
    <div class="bento-page">
      ${explorerTopbarHtml}

      <div class="bento-grid bento-grid--explorer">
        <div class="bento-col bento-col--explorer-left">
          <article class="chart-card bento-card bento-card--fill">
            <div class="bklit-chart-header">
              <div>
                <h2 class="chart-title">${esc(t('charts.titles.decompForecast'))}</h2>
                <div class="bklit-readout" id="explorer-bklit-readout"></div>
              </div>
              ${rangeSegmentedHtml}
            </div>
            <div class="layer-chips" id="explorer-layer-legend" role="group" aria-label="${esc(t('charts.legend'))}">${layerChipsHtml}</div>
            <div class="chart-stage chart-stage--fill" id="explorer-decomp-chart"></div>
          </article>
          ${statsStripHtml}
        </div>

        <div class="bento-col bento-col--explorer-right">
          <article class="chart-card bento-card bento-card--fill">
            <div class="chart-header">
              <h2 class="chart-title">${esc(t('windows.sectionTitle'))}</h2>
              ${zoomSegmentedHtml}
            </div>
            <div id="explorer-kibo-gantt"></div>
            <div class="windows-fill-wrap">${windowsCardsHtml}</div>
          </article>

          <section class="surface-card bento-card bento-card--tight">
            <div class="bento-card-head">
              <span class="bento-card-label">${esc(t('explorer.macroSnapshotTitle'))} · ${esc(tCountry(cc))}</span>
              <span class="lag-note">${esc(t('explorer.trendsCaveat'))}</span>
            </div>
            <div class="metrics-mini-grid metrics-mini-grid--4">
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.population'))} (${esc(macro.population?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('population', macro.population?.value)}</div></div>
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.gdpPerCapita'))} (${esc(macro.gdp_per_capita_usd?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('gdp_per_capita_usd', macro.gdp_per_capita_usd?.value)}</div></div>
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.householdConsumption'))} (${esc(macro.household_consumption_usd?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('household_consumption_usd', macro.household_consumption_usd?.value)}</div></div>
              <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.internetUsers'))} (${esc(macro.internet_users_pct?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('internet_users_pct', macro.internet_users_pct?.value)}</div></div>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;

  hydrateCombos();

  const decompEl = container.querySelector('#explorer-decomp-chart');
  const readoutEl = container.querySelector('#explorer-bklit-readout');
  const legendEl = container.querySelector('#explorer-layer-legend');
  if (decompEl) {
    renderDecompForecastChart(decompEl, sectorObj, state.chartLayers, {
      range: state.chartRange,
      readoutHost: readoutEl,
    });
    bindLegendHoverDimming(legendEl, decompEl);
  }

  const ganttEl = container.querySelector('#explorer-kibo-gantt');
  if (ganttEl && aw && Array.isArray(aw.windows) && aw.windows.length > 0) {
    const ranks = [...new Set(aw.windows.map((w) => w.peak_rank))].sort((a, b) => a - b);
    const lanes = ranks.map((r) => {
      const items = aw.windows.filter((w) => w.peak_rank === r);
      const peak = items.find((w) => w.window_type === 'peak_surge') || items[0];
      return {
        id: `rank-${r}`,
        label: r === 1 ? t('windows.primaryPeak') : t('windows.secondaryPeak'),
        sublabel: peak ? `${peak.iso_week_start}` : '',
        badge: peak ? formatPct(peak.expected_lift_pct, 0, true) : '',
        statusMod: windowModClass(peak?.window_type),
        items,
      };
    });
    renderKiboGantt(ganttEl, {
      lanes,
      zoomMonths: state.ganttZoom,
      darkTheme: state.theme === 'dark',
    });
  } else if (ganttEl) {
    ganttEl.innerHTML = `<div class="empty-card"><p>${esc(t('windows.emptyEvergreen'))}</p></div>`;
  }
}

/* ==========================================================================
   TAB 3 — Cross-Country (coss Combobox + Cluster + Heatmap + CCF Profile)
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
    ensureCrossCountryLoaded();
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

  const pairCountries = [...new Set(allPairs.map((p) => p.country_code))].sort();
  const pairSectors = [...new Set(allPairs.map((p) => p.sector_id))];
  const pairLookup = new Map(allPairs.map((p) => [`${p.country_code}::${p.sector_id}`, p]));

  const selectedKey = state.selectedLeadLagPair
    ? `${state.selectedLeadLagPair.country_code}::${state.selectedLeadLagPair.sector_id}`
    : (filteredPairs[0] ? `${filteredPairs[0].country_code}::${filteredPairs[0].sector_id}` : null);
  const selectedPair = selectedKey ? pairLookup.get(selectedKey) : null;

  let clusterBodyHtml = '';
  if (!clusterObj || clusterObj.cluster_status === 'insufficient_countries') {
    clusterBodyHtml = `<div class="honesty-card" style="padding:var(--space-3);"><p class="honesty-desc">${esc(t('crossCountry.insufficientCountries'))}</p></div>`;
  } else {
    const groups = Array.isArray(clusterObj.clusters) ? clusterObj.clusters : [];
    clusterBodyHtml = `
      <div class="cluster-grid">
        ${groups.map((grp, i) => `
          <div class="cluster-card">
            <strong style="font-size:var(--text-xs);color:var(--brand-accent);">Cluster ${i + 1}</strong>
            <div class="cluster-members">${(grp.members || grp.countries || []).map((m) => `<span class="cluster-member-chip">${esc(m)} · ${esc(tCountry(m))}</span>`).join('')}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  const clusterMetaHtml = (clusterObj && clusterObj.cluster_status !== 'insufficient_countries')
    ? `<div class="cluster-meta-pills">
        <span class="trait-chip">k = <strong>${formatNumber(clusterObj.k)}</strong></span>
        <span class="trait-chip">${esc(t('crossCountry.silhouetteLabel'))}: <strong>${formatNumber(clusterObj.silhouette_score, { maximumFractionDigits: 3 })}</strong></span>
        <span class="trait-chip">${esc(t('crossCountry.ariLabel'))}: <strong>${formatNumber(clusterObj.bootstrap_ari_mean, { maximumFractionDigits: 3 })}</strong></span>
      </div>`
    : '';

  // Bottom-right Regional Insight Card (eliminates empty void on Cross-Country!)
  const rightView = state.crossRightView === 'similarity' ? 'similarity' : 'signals';
  const topSignals = [...allPairs]
    .filter((p) => p.is_significant_fdr)
    .sort((a, b) => Math.abs(b.ccf || 0) - Math.abs(a.ccf || 0))
    .slice(0, 12);

  const pearsonMat = clustering.country_aggregate?.pearson_similarity_matrix || {};
  const corrPairs = [];
  const matKeys = Object.keys(pearsonMat).sort();
  for (let i = 0; i < matKeys.length; i++) {
    for (let j = i + 1; j < matKeys.length; j++) {
      const a = matKeys[i];
      const b = matKeys[j];
      const r = Number(pearsonMat[a]?.[b]);
      if (Number.isFinite(r)) corrPairs.push({ a, b, r });
    }
  }
  corrPairs.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));

  const insightBodyHtml = rightView === 'similarity'
    ? `<div class="insight-scroll-list">
        ${corrPairs.slice(0, 12).map((cp) => {
          const pct = Math.max(4, Math.min(100, Math.abs(cp.r) * 100));
          const pos = cp.r >= 0;
          return `
            <div class="corr-pair-row">
              <span class="country-iso">${esc(cp.a)}–${esc(cp.b)}</span>
              <div class="bar-track" aria-hidden="true">
                <div class="bar-fill ${pos ? 'bar-fill--export' : 'bar-fill--import'}" style="width:${pct.toFixed(1)}%;"></div>
              </div>
              <strong class="tabular-nums">${cp.r >= 0 ? '+' : ''}${formatNumber(cp.r, { maximumFractionDigits: 2 })}</strong>
            </div>
          `;
        }).join('')}
      </div>`
    : `<div class="insight-scroll-list">
        ${topSignals.length ? topSignals.map((p) => {
          const active = selectedKey === `${p.country_code}::${p.sector_id}`;
          return `
            <button type="button" class="signal-row-btn${active ? ' is-selected' : ''}" data-action="select-leadlag" data-country="${esc(p.country_code)}" data-sector="${esc(p.sector_id)}">
              <span class="country-iso">${esc(p.country_code)}</span>
              <span class="signal-row-sector">${esc(tSector(p.sector_id))}</span>
              <span class="signal-row-lag tabular-nums">${p.best_lag_weeks > 0 ? '+' : ''}${p.best_lag_weeks}w</span>
              <strong class="signal-row-ccf tabular-nums">${formatNumber(p.ccf, { maximumFractionDigits: 2 })}</strong>
            </button>
          `;
        }).join('') : `<p class="chart-subtitle">${esc(t('crossCountry.noLeadLagPairs'))}</p>`}
      </div>`;

  const insightSegmentedHtml = buildSegmentedHtml({
    ariaLabel: 'Regional insight view',
    options: [
      { value: 'signals', label: t('crossCountry.significantOnly') },
      { value: 'similarity', label: 'Pearson r' },
    ],
    value: rightView,
    action: 'set-cross-right-view',
    dataAttr: 'view',
  });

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
    <div class="bento-page">
      <div class="compact-topbar">
        <div class="non-causal-banner non-causal-banner--inline" role="note">
          <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4M12 8h.01"></path></svg>
          <div><strong>${esc(t('crossCountry.leadLagGuardrailTitle'))}:</strong> ${esc(t('crossCountry.leadLagGuardrailBody'))}</div>
        </div>
        <div class="compact-topbar-actions">
          <div class="compact-cb" id="cluster-mode-cb"></div>
          <button type="button" class="filter-pill" data-action="toggle-fdr-only" aria-pressed="${state.leadLagSigOnly}">${esc(t('crossCountry.significantOnly'))}</button>
        </div>
      </div>

      <section class="bento-grid bento-grid--cross">
        <div class="bento-col bento-col--cross-left">
          <article class="surface-card bento-card bento-card--tight">
            <div class="chart-header">
              <h2 class="chart-title">${esc(t('crossCountry.clusteringTitle'))}</h2>
              ${clusterMetaHtml}
            </div>
            ${clusterBodyHtml}
          </article>

          <article class="chart-card bento-card bento-card--fill">
            <div class="chart-header">
              <h2 class="chart-title">${esc(t('crossCountry.leadLagTitle'))}</h2>
              <span class="lag-note">${esc(t('crossCountry.fdrTotalTested', { n: formatNumber(leadLag.total_hypotheses_tested || allPairs.length * 17), q: '0.05' }))}</span>
            </div>
            <div class="heatmap-scroll-fill">${heatmapHtml}</div>
          </article>
        </div>

        <div class="bento-col bento-col--cross-right">
          <aside class="surface-card bento-card bento-card--tight">
            <div class="chart-header">
              <h3 class="chart-title">${esc(t('crossCountry.drawerTitle'))}</h3>
              ${selectedPair ? `<div style="display:flex;align-items:center;gap:6px;"><span class="country-iso">${esc(selectedPair.country_code)}</span><strong style="font-size:var(--text-xs);">${esc(tSector(selectedPair.sector_id))}</strong></div>` : ''}
            </div>
            ${selectedPair ? `
              <div class="metrics-mini-grid metrics-mini-grid--4">
                <div class="metric-tile"><div class="metric-tile-label">${esc(t('crossCountry.bestLag'))}</div><div class="metric-tile-val">${selectedPair.best_lag_weeks > 0 ? '+' : ''}${selectedPair.best_lag_weeks}w</div></div>
                <div class="metric-tile"><div class="metric-tile-label">CCF</div><div class="metric-tile-val">${formatNumber(selectedPair.ccf, { maximumFractionDigits: 3 })}</div></div>
                <div class="metric-tile"><div class="metric-tile-label">${esc(t('crossCountry.qValueBh'))}</div><div class="metric-tile-val">${formatNumber(selectedPair.q_value_bh, { maximumFractionDigits: 3 })}</div></div>
                <div class="metric-tile"><div class="metric-tile-label">${esc(t('crossCountry.arOrder'))}</div><div class="metric-tile-val">AR(${formatNumber(selectedPair.prewhitening_ar_order)})</div></div>
              </div>
              <div id="ccf-profile-chart"></div>
              <p class="chart-footnote">
                ${esc(selectedPair.best_lag_weeks > 0
                  ? t('crossCountry.lagPositiveExplain', { country: tCountry(selectedPair.country_code), k: selectedPair.best_lag_weeks })
                  : selectedPair.best_lag_weeks < 0
                    ? t('crossCountry.lagNegativeExplain', { country: tCountry(selectedPair.country_code), k: Math.abs(selectedPair.best_lag_weeks) })
                    : t('crossCountry.lagZeroExplain'))}
              </p>
            ` : `<p class="chart-subtitle">${esc(t('charts.tooltips.clickCellHint'))}</p>`}
          </aside>

          <section class="surface-card bento-card bento-card--fill">
            <div class="chart-header">
              <h3 class="chart-title">${esc(rightView === 'similarity' ? `${t('charts.titles.clusterSummary')} (r)` : `${t('crossCountry.significantOnly')} (${formatNumber(topSignals.length)})`)}</h3>
              ${insightSegmentedHtml}
            </div>
            ${insightBodyHtml}
          </section>
        </div>
      </section>
    </div>
  `;

  mountCombobox(container.querySelector('#cluster-mode-cb'), {
    id: 'cluster-mode',
    items: [
      { value: 'country_aggregate', label: t('crossCountry.countryAggregate'), badge: 'ASEAN' },
      ...buildSectorOptions(sectors),
    ],
    value: state.clusterMode,
    searchPlaceholder: t('controls.searchSector', null, 'Search sector...'),
    emptyText: t('controls.noMatches', null, 'No matches'),
    onSelect: (val) => {
      state.clusterMode = val;
      emit('clusterMode');
    },
  });

  if (selectedPair) {
    const ccfEl = container.querySelector('#ccf-profile-chart');
    if (ccfEl) renderCcfBarChart(ccfEl, selectedPair);
  }
}

/* ==========================================================================
   TAB 4 — Trade & Macro (coss Combobox + UN Comtrade + World Bank WDI)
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
    ensureTradeMacroLoaded();
    container.innerHTML = renderLoadingCard();
    return;
  }

  const sectorIds = Object.keys(tm.comtrade_sectors || {});
  const secId = sectorIds.includes(state.tradeSector) ? state.tradeSector : (sectorIds[0] || '');
  const comSec = tm.comtrade_sectors?.[secId] || {};
  const tradeMode = comSec.trade_mode || 'not_applicable';

  const wdiPanel = tm.world_bank_panel || {};
  const countries = getOrderedCountries();
  const wdiKeyAliases = {
    'NY.GDP.PCAP.CD': 'gdp_per_capita_usd',
    'IT.NET.USER.ZS': 'internet_users_pct',
    'SP.POP.TOTL': 'population',
    'NE.CON.PRVT.CD': 'household_consumption_usd',
  };
  const buildWdiSeriesItems = (indKey) => {
    const resolvedKey = wdiKeyAliases[indKey] || indKey;
    return countries
      .map((code) => {
        const countryPanel = wdiPanel[code] || {};
        const rows = countryPanel[indKey] || countryPanel[resolvedKey] || [];
        const latest = [...rows]
          .filter((r) => r.value !== null && r.value !== undefined)
          .sort((a, b) => b.year - a.year)[0];
        return {
          code,
          title: `${tCountry(code)}${latest ? ` (${latest.year})` : ''}`,
          value: latest ? Number(latest.value) : null,
          sub: latest ? `${latest.year}` : '',
        };
      })
      .sort((a, b) => {
        const aHas = a.value !== null && Number.isFinite(a.value);
        const bHas = b.value !== null && Number.isFinite(b.value);
        if (aHas && bHas) return b.value - a.value;
        if (aHas) return -1;
        if (bHas) return 1;
        return a.code.localeCompare(b.code);
      });
  };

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
      sub: `${r.year}${r.yoy_pct !== null && r.yoy_pct !== undefined ? ` · ${formatPct(r.yoy_pct, 1, true)}` : ''}`,
    }));

  const impItems = (comSec.partner_world_imports || [])
    .slice()
    .sort((a, b) => (b.import_usd || 0) - (a.import_usd || 0))
    .map((r) => ({
      code: r.iso2,
      title: tCountry(r.iso2),
      value: r.import_usd,
      sub: r.latest_reported_year
        ? `${r.latest_reported_year}${r.reporting_lag_years ? ` (lag ${r.reporting_lag_years}y)` : ''}`
        : t('states.notAvailable'),
    }));

  const modeClass = tradeMode === 'merchandise_direct' ? 'direct' : tradeMode === 'proxy_only' ? 'proxy' : 'na';

  const serviceReadinessItems = buildWdiSeriesItems('internet_users_pct')
    .slice(0, 6);

  const tradeLeftCardsHtml = tradeMode === 'not_applicable'
    ? `<article class="honesty-card bento-card bento-card--fill">
        <h2 class="honesty-title">${esc(t('tradeMacro.notApplicableTitle'))}</h2>
        <p class="honesty-desc">${esc(t('tradeMacro.notApplicableBody', { sector: tSector(secId) }))}</p>
        <p class="chart-footnote" style="margin-top:auto;">${esc(t('tradeMacro.nonAdditiveNote'))}</p>
      </article>
      <section class="surface-card bento-card bento-card--fill bar-compare-list--compact">
        <div class="bento-card-head">
          <h3 class="chart-title">${esc(t('tradeMacro.indicators.internetUsers'))} · Digital Readiness</h3>
          <span class="trait-chip">${esc(t('tradeMacro.wdiTitle'))}</span>
        </div>
        ${buildCompareBarsHtml(serviceReadinessItems, { valueFormatter: (v) => formatPct(v, 1), fillClass: 'bar-fill--import', maxVal: 100 })}
      </section>`
    : `<section class="surface-card bento-card bento-card--fill bar-compare-list--compact">
        <div class="bento-card-head">
          <h3 class="chart-title">${esc(t('tradeMacro.exportsTitle'))}</h3>
          ${tradeMode === 'proxy_only' ? `<span class="trade-mode-badge trade-mode--proxy">${esc(t('tradeMacro.tradeModes.proxy_only'))}</span>` : ''}
        </div>
        <div class="bento-scroll-body">
          ${expItems.length ? buildCompareBarsHtml(expItems, { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--export' }) : `<p class="chart-subtitle">${esc(t('tradeMacro.noComtradeData'))}</p>`}
        </div>
      </section>
      <section class="surface-card bento-card bento-card--fill bar-compare-list--compact">
        <div class="bento-card-head">
          <h3 class="chart-title">${esc(t('tradeMacro.importsTitle'))}</h3>
          <span class="lag-note">${esc(t('tradeMacro.nonAdditiveNote'))}</span>
        </div>
        <div class="bento-scroll-body">
          ${impItems.length ? buildCompareBarsHtml(impItems, { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--import' }) : `<p class="chart-subtitle">${esc(t('tradeMacro.noComtradeData'))}</p>`}
        </div>
      </section>`;

  container.innerHTML = `
    <div class="bento-page">
      <section class="explorer-topbar">
        <div class="explorer-topbar-selects">
          <div class="filter-field" id="trade-sector-cb"></div>
        </div>
        <div class="explorer-status-pills">
          <span class="trade-mode-badge trade-mode--${modeClass}">${esc(t(`tradeMacro.tradeModes.${tradeMode}`))}</span>
          ${(comSec.hs_codes || []).length ? `<span class="trait-chip">HS ${(comSec.hs_codes || []).map(esc).join(', ')}</span>` : ''}
        </div>
      </section>

      <div class="bento-grid bento-grid--trade">
        <div class="bento-col bento-col--equal-2">
          ${tradeLeftCardsHtml}
        </div>

        <div class="bento-grid-2x2 bar-compare-list--compact">
          <section class="surface-card bento-card bento-card--fill">
            <h3 class="chart-title wdi-subtitle">${esc(t('tradeMacro.indicators.gdpPerCapita'))}</h3>
            <div class="bento-scroll-body">${buildCompareBarsHtml(buildWdiSeriesItems('gdp_per_capita_usd'), { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--export' })}</div>
          </section>
          <section class="surface-card bento-card bento-card--fill">
            <h3 class="chart-title wdi-subtitle">${esc(t('tradeMacro.indicators.internetUsers'))}</h3>
            <div class="bento-scroll-body">${buildCompareBarsHtml(buildWdiSeriesItems('internet_users_pct'), { valueFormatter: (v) => formatPct(v, 1), fillClass: 'bar-fill--import', maxVal: 100 })}</div>
          </section>
          <section class="surface-card bento-card bento-card--fill">
            <h3 class="chart-title wdi-subtitle">${esc(t('tradeMacro.indicators.population'))}</h3>
            <div class="bento-scroll-body">${buildCompareBarsHtml(buildWdiSeriesItems('population'), { valueFormatter: (v) => formatMacroValue('population', v), fillClass: 'bar-fill--export' })}</div>
          </section>
          <section class="surface-card bento-card bento-card--fill">
            <h3 class="chart-title wdi-subtitle">${esc(t('tradeMacro.indicators.householdConsumption'))}</h3>
            <div class="bento-scroll-body">${buildCompareBarsHtml(buildWdiSeriesItems('household_consumption_usd'), { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--import' })}</div>
          </section>
        </div>
      </div>
    </div>
  `;

  mountCombobox(container.querySelector('#trade-sector-cb'), {
    id: 'trade-sec',
    label: t('controls.sectorLabel'),
    items: sectorIds.map((sid) => ({
      value: sid,
      label: tSector(sid),
      badge: tm.comtrade_sectors?.[sid]?.trade_mode === 'not_applicable' ? 'N/A' : (tm.comtrade_sectors?.[sid]?.trade_mode === 'proxy_only' ? 'Proxy' : 'HS'),
    })),
    value: secId,
    searchPlaceholder: t('controls.searchSector', null, 'Search sector...'),
    emptyText: t('controls.noMatches', null, 'No matches'),
    onSelect: (val) => {
      state.tradeSector = val;
      emit('tradeSector');
    },
  });
}

/* ==========================================================================
   TAB 5 — Methodology & Retail Validation (Clean Cards + Technical Drawer)
   ========================================================================== */
export function renderMethodologyTab(container, state) {
  const manifest = state.data.manifest;
  if (state.loading.validationRetail && !state.data.validationRetail) {
    container.innerHTML = renderLoadingCard();
    return;
  }
  if (!state.data.validationRetail && !state.errors.validationRetail) {
    ensureValidationRetailLoaded();
  }
  const retail = state.data.validationRetail?.countries || {};
  const countries = getOrderedCountries();

  const retailCardsHtml = countries.map((code) => {
    const item = retail[code];
    const st = item?.validation_status || 'unavailable';
    const isVal = st === 'validated';
    const results = Array.isArray(item?.results) ? item.results : [];
    const topRes = results.slice(0, 2);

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
        ${topRes.length ? topRes.map((r) => {
          const rPct = Math.min(100, Math.abs(r.pearson_r || 0) * 100);
          return `
            <div style="margin-top:4px;font-size:var(--text-xs);">
              <div style="display:flex;justify-content:space-between;gap:6px;">
                <span>${esc(tSector(r.sector_id))} (L${r.lag_months})</span>
                <strong>r=${formatNumber(r.pearson_r, { maximumFractionDigits: 2 })}</strong>
              </div>
              <div class="corr-meter" style="margin-top:4px;" aria-hidden="true"><div class="corr-fill" style="width:${rPct.toFixed(0)}%;"></div></div>
            </div>
          `;
        }).join('') : `<p class="chart-subtitle">${esc(t(`retail.statusNotes.${st}`, null, ''))}</p>`}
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
        <td>${m.oldest_fetch_utc ? esc(formatDateShort(m.oldest_fetch_utc)) : '—'}</td>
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
  const tableView = state.methodologyTableView === 'sources' ? 'sources' : 'countries';
  const fetchedCount = manifest?.sources?.trends?.fetched_series_count || 0;
  const totalSeries = manifest?.counts?.total_series || 176;

  const disclaimerCardHtml = `
    <article class="validation-card validation-card--note">
      <div class="bento-card-head">
        <strong>${esc(t('banners.disclaimerTitle'))}</strong>
      </div>
      <p class="chart-subtitle">${esc(t('banners.disclaimerShort'))}</p>
      <p class="chart-subtitle">${esc(t('methodology.translationBody'))}</p>
    </article>
  `;

  const tableSegmentedHtml = buildSegmentedHtml({
    ariaLabel: 'Data freshness table',
    options: [
      { value: 'countries', label: t('controls.countryLabel') },
      { value: 'sources', label: t('freshness.columns.source') },
    ],
    value: tableView,
    action: 'set-methodology-table',
    dataAttr: 'table',
  });

  const freshnessTableHtml = tableView === 'sources'
    ? `<table class="data-table">
        <thead>
          <tr>
            <th>${esc(t('freshness.columns.source'))}</th>
            <th>${esc(t('freshness.columns.status'))}</th>
            <th>${esc(t('freshness.columns.lastFetch'))}</th>
          </tr>
        </thead>
        <tbody>${sourcesRows}</tbody>
      </table>`
    : `<table class="data-table">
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
      </table>`;

  container.innerHTML = `
    <div class="bento-page">
      <section class="kpi-strip kpi-strip--compact" aria-label="Calibration summary">
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.beatBaselineRate'))}</span>
          <span class="kpi-value">${stats.forecast_beat_baseline_rate !== null && stats.forecast_beat_baseline_rate !== undefined ? formatPct(stats.forecast_beat_baseline_rate * 100, 1) : '—'}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.conformalCoverage80'))}</span>
          <span class="kpi-value">${stats.global_conformal_coverage_80 !== null && stats.global_conformal_coverage_80 !== undefined ? formatPct(stats.global_conformal_coverage_80 * 100, 1) : '—'}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.conformalCoverage95'))}</span>
          <span class="kpi-value">${stats.global_conformal_coverage_95 !== null && stats.global_conformal_coverage_95 !== undefined ? formatPct(stats.global_conformal_coverage_95 * 100, 1) : '—'}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.totalSeries'))}</span>
          <span class="kpi-value">${formatNumber(fetchedCount)}/${formatNumber(totalSeries)}</span>
        </div>
      </section>

      <div class="bento-grid bento-grid--method">
        <section class="surface-card bento-card bento-card--fill">
          <div class="chart-header">
            <h2 class="chart-title">${esc(t('retail.title'))}</h2>
            <span class="trait-chip">${esc(t('freshness.statsVersion'))}: <strong>${esc(stats.stats_engine_version || '—')}</strong></span>
          </div>
          <div class="validation-grid-12">${retailCardsHtml}${disclaimerCardHtml}</div>
        </section>

        <div class="bento-col bento-col--method-right">
          <section class="surface-card bento-card bento-card--fill">
            <div class="chart-header">
              <h2 class="chart-title">${esc(t('freshness.columns.status'))}</h2>
              ${tableSegmentedHtml}
            </div>
            <div class="data-table-wrap bento-scroll-body">${freshnessTableHtml}</div>
          </section>

          <section class="surface-card bento-card bento-card--tight">
            <div class="layers-grid-2x2">
              <div class="cluster-card"><strong>${esc(t('methodology.layers.l1Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l1Body'))}</p></div>
              <div class="cluster-card"><strong>${esc(t('methodology.layers.l2Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l2Body'))}</p></div>
              <div class="cluster-card"><strong>${esc(t('methodology.layers.l3Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l3Body'))}</p></div>
              <div class="cluster-card"><strong>${esc(t('methodology.layers.l4Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l4Body'))}</p></div>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
}
