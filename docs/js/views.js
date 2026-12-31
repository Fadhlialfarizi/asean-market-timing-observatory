/**
 * Pure view renderers — Tidewell Editorial Minimalist + 5-Library Upgrade:
 * - mapcn (asean-map.js)
 * - Kibo UI Gantt/Roadmap (kibo-gantt.js)
 * - coss ui Searchable Combobox & Segmented Controls (coss-controls.js)
 * - Bklit UI Spline/Area Charts w/ Live Scrubbing Readout (charts.js)
 * - Fancy Components subtle spring tilt (.fancy-tilt)
 *
 * Zero mock data: renders strictly from real loaded docs/data/*.json payloads.
 */

import {
  t, tCountry, tSector, tRegime, tRegimeExplain, tWindowType, tHolidayTag,
  formatNumber, formatPct, formatCompactUsd, formatDateShort,
} from './i18n.js';
import { getSectorIds, getOrderedCountries, selectCountryAndSector, emit } from './state.js';
import {
  renderDecompForecastChart,
  bindLegendHoverDimming,
  renderCcfBarChart,
  buildCompareBarsHtml,
  formatMacroValue,
} from './charts.js';
import { renderAseanMap } from './asean-map.js';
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
   TAB 1 — Overview (Hero + Fanned Deck + mapcn + Kibo Dark Roadmap + Matrix)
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
  const idSectors = state.data.countries.ID?.sectors || {};
  const tierFilter = state.tierFilter;

  const totalSeries = counts.total_series || 176;
  const fetchedCount = (stats.full_analytics_count || 0) + (stats.seasonal_only_count || 0);
  const statusChipLabel = manifest.partial_refresh
    ? `${manifest.target_action_year} · ${fetchedCount}/${totalSeries}`
    : `${t('brand.liveBadge')} · ${manifest.target_action_year}`;

  // Interactive 4-Card Fanned Photo Deck (with Fancy Components .fancy-tilt)
  const deckSpec = [
    { sec: 'fashion_apparel', img: './assets/photos/sector-fashion.webp', altKey: 'overview.photoAltFashion', altFallback: 'ASEAN linen and fashion textiles', stickerCls: 'sticker--peach' },
    { sec: 'food_beverage', img: './assets/photos/sector-fb.webp', altKey: 'overview.photoAltFb', altFallback: 'Southeast Asian artisan iced coffee', stickerCls: 'sticker--sand' },
    { sec: 'beauty_personal_care', img: './assets/photos/sector-beauty.webp', altKey: 'overview.photoAltBeauty', altFallback: 'Minimal amber skincare bottles', stickerCls: 'sticker--ice' },
    { sec: 'tech_electronics', img: './assets/photos/sector-tech.webp', altKey: 'overview.photoAltTech', altFallback: 'Minimal studio laptop desk', stickerCls: 'sticker--lav' },
  ];

  const deckHtml = deckSpec.map((item) => {
    const sObj = idSectors[item.sec];
    const regime = sObj?.pattern_classification?.market_regime;
    const stickerText = regime && regime !== 'insufficient_data'
      ? tRegime(regime)
      : t(`sectors.${item.sec}`, null, item.sec);
    const nextWin = sObj?.action_windows?.windows?.find((w) => w.window_type === 'peak_surge')
      || sObj?.action_windows?.windows?.[0];
    const metaText = nextWin
      ? `${nextWin.iso_week_start} · ${tCountry('ID')}`
      : tCountry('ID');
    return `
      <button type="button" class="deck-card fancy-tilt" data-action="jump-pair" data-country="ID" data-sector="${esc(item.sec)}">
        <img class="deck-card-img" src="${esc(item.img)}" alt="${esc(t(item.altKey, null, item.altFallback))}" loading="eager" decoding="async">
        <span class="deck-card-scrim" aria-hidden="true"></span>
        <span class="sticker ${item.stickerCls}"><span class="sticker-dot" aria-hidden="true"></span>${esc(stickerText)}</span>
        <span class="deck-card-content">
          <span class="deck-card-title">${esc(tSector(item.sec))}</span>
          <span class="deck-card-meta">${esc(metaText)}</span>
        </span>
      </button>
    `;
  }).join('');

  // Cluster pill in dark band header (if cross-country already loaded)
  const aggCluster = state.data.crossCountry?.clustering?.country_aggregate;
  const clusterPillHtml = (aggCluster && aggCluster.cluster_status === 'ok')
    ? `<span class="dark-stage-cluster-pill">${esc(t('crossCountry.clusteringTitle'))} · k=${formatNumber(aggCluster.k)}</span>`
    : '';

  // Airy 11-Country Matrix with coss ui Segmented Control
  const allCountries = getOrderedCountries();
  const visibleCountries = allCountries.filter((cc) => {
    const tier = String(manifest.countries?.[cc]?.tier || 2);
    return tierFilter === 'all' || tier === tierFilter;
  });
  const tier1List = visibleCountries.filter((cc) => manifest.countries?.[cc]?.tier === 1);
  const tier2List = visibleCountries.filter((cc) => manifest.countries?.[cc]?.tier === 2);

  const buildCountryCard = (cc) => {
    const meta = manifest.countries[cc];
    const isT1 = meta.tier === 1;
    const isSelected = state.selectedCountry === cc;
    const totalPerCountry = counts.sectors || 16;
    const loadedCountry = state.data.countries[cc];

    let miniBarHtml = '';
    if (loadedCountry && loadedCountry.sectors) {
      const cReg = { growth: 0, seasonal: 0, hype: 0, stable: 0, sparse: 0 };
      const secs = Object.values(loadedCountry.sectors);
      for (const s of secs) {
        const reg = s?.pattern_classification?.market_regime;
        if (reg === 'structural_growth') cReg.growth++;
        else if (reg === 'strong_seasonal') cReg.seasonal++;
        else if (reg === 'hype_volatile') cReg.hype++;
        else if (reg === 'stable') cReg.stable++;
        else cReg.sparse++;
      }
      const n = Math.max(1, secs.length);
      miniBarHtml = `
        <div class="regime-mini-bar" aria-hidden="true">
          ${cReg.growth ? `<span class="regime-mini-seg--growth" style="width:${(cReg.growth / n) * 100}%"></span>` : ''}
          ${cReg.seasonal ? `<span class="regime-mini-seg--seasonal" style="width:${(cReg.seasonal / n) * 100}%"></span>` : ''}
          ${cReg.hype ? `<span class="regime-mini-seg--hype" style="width:${(cReg.hype / n) * 100}%"></span>` : ''}
          ${cReg.stable ? `<span class="regime-mini-seg--stable" style="width:${(cReg.stable / n) * 100}%"></span>` : ''}
          ${cReg.sparse ? `<span class="regime-mini-seg--sparse" style="width:${(cReg.sparse / n) * 100}%"></span>` : ''}
        </div>
      `;
    } else {
      const freshPct = totalPerCountry > 0 ? Math.min(100, (meta.fresh_series_count / totalPerCountry) * 100) : 0;
      const stalePct = totalPerCountry > 0 ? Math.min(100 - freshPct, (meta.stale_series_count / totalPerCountry) * 100) : 0;
      const restPct = Math.max(0, 100 - freshPct - stalePct);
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
          <span class="tier-pill ${isT1 ? 'tier-pill--t1' : 'tier-pill--t2'}">${esc(isT1 ? 'T1' : 'T2')}</span>
        </div>
        ${miniBarHtml}
        <div class="country-foot">
          <span>${formatNumber(meta.fresh_series_count)}/${formatNumber(totalPerCountry)}</span>
          <span>${meta.oldest_fetch_utc ? esc(formatDateShort(meta.oldest_fetch_utc)) : '—'}</span>
        </div>
      </button>
    `;
  };

  const tierSegmentedHtml = buildSegmentedHtml({
    ariaLabel: t('controls.tierFilter'),
    options: [
      { value: 'all', label: t('controls.tierAll') },
      { value: '1', label: t('controls.tier1') },
      { value: '2', label: t('controls.tier2') },
    ],
    value: tierFilter,
    action: 'filter-tier',
    dataAttr: 'tier',
  });

  const zoomSegmentedDark = buildSegmentedHtml({
    ariaLabel: 'Gantt zoom',
    options: zoomOptions(),
    value: state.ganttZoom,
    action: 'set-gantt-zoom',
    dataAttr: 'zoom',
    darkTheme: true,
  });

  container.innerHTML = `
    <div class="section-block">
      <section class="editorial-hero">
        <div class="editorial-hero-meta">
          <span class="status-chip"><span class="live-dot" aria-hidden="true"></span>${esc(statusChipLabel)}</span>
        </div>
        <h1 class="editorial-hero-title">
          <span class="g">${esc(t('overview.heroLine1Muted', null, 'Ritme pasar'))}</span>
          ${esc(t('overview.heroLine1Ink', null, 'ASEAN'))}
          <span class="hero-chip"><img src="./assets/photos/harbour-chip.webp" alt="${esc(t('overview.photoAltHarbour', null, 'Southeast Asian harbour at dawn'))}" loading="eager" decoding="async"></span>
          <br>
          <span class="g">${esc(t('overview.heroLine2Muted', null, 'terbaca sebelum'))}</span>
          ${esc(t('overview.heroLine2Ink', null, 'musim dimulai'))}
        </h1>
        <p class="editorial-hero-sub">${esc(t('overview.heroLead'))}</p>
      </section>

      <section class="photo-deck" aria-label="${esc(t('overview.quickJumpTitle'))}">
        ${deckHtml}
      </section>

      <section class="kpi-strip" aria-label="KPI">
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.activeSurges'))}</span>
          <span class="kpi-value">${formatNumber(kpis.active_surges_count)}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.upcomingPrep'))}</span>
          <span class="kpi-value">${formatNumber(kpis.upcoming_prep_windows_count)}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.tier1Coverage'))}</span>
          <span class="kpi-value">${formatPct(kpis.tier1_coverage_pct, 1)}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">${esc(t('kpis.fullAnalytics'))}</span>
          <span class="kpi-value">${formatNumber(stats.full_analytics_count)}</span>
        </div>
      </section>

      <section class="surface-card mapcn-card">
        <div class="chart-header">
          <div>
            <h2 class="chart-title">${esc(t('overview.mapTitle', null, 'ASEAN Pulse Map'))}</h2>
            <p class="chart-subtitle">${esc(t('overview.mapSub', null, 'Click any country.'))}</p>
          </div>
        </div>
        <div id="overview-asean-map"></div>
      </section>

      <section class="dark-stage-band">
        <div class="dark-stage-header">
          <div>
            <h2 class="dark-stage-title">${esc(t('overview.roadmapTitle', null, t('overview.darkBandTitle')))}</h2>
            <p class="dark-stage-sub">${esc(t('overview.roadmapSub', null, t('overview.darkBandSub')))}</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
            ${clusterPillHtml}
            ${zoomSegmentedDark}
          </div>
        </div>
        <div id="overview-kibo-roadmap"></div>
      </section>

      <section class="surface-card">
        <div class="chart-header">
          <h2 class="chart-title">${esc(t('overview.matrixTitle'))}</h2>
          ${tierSegmentedHtml}
        </div>
        ${tier1List.length ? `<div class="asean-matrix">${tier1List.map(buildCountryCard).join('')}</div>` : ''}
        ${tier2List.length ? `
          <div class="tier-group-heading"><span>${esc(t('overview.tier2Group'))}</span><span>${tier2List.length}</span></div>
          <div class="asean-matrix">${tier2List.map(buildCountryCard).join('')}</div>
        ` : ''}
      </section>
    </div>
  `;

  // Hydrate mapcn Interactive ASEAN Map
  const mapHost = container.querySelector('#overview-asean-map');
  if (mapHost) {
    renderAseanMap(mapHost, {
      manifest,
      countriesData: state.data.countries,
      crossCountry: state.data.crossCountry,
      selectedCountry: state.selectedCountry,
      onExplore: (iso2) => selectCountryAndSector(iso2, null, true),
    });
  }

  // Hydrate Kibo UI Multi-Sector Action Roadmap inside dark obsidian band
  const roadmapHost = container.querySelector('#overview-kibo-roadmap');
  if (roadmapHost) {
    const upcoming = Array.isArray(overview.top_upcoming_windows) ? overview.top_upcoming_windows : [];
    // Group upcoming windows into unique (iso2, sector_id) lanes (up to 8 clearest lanes)
    const laneMap = new Map();
    for (const w of upcoming) {
      const key = `${w.iso2}::${w.sector_id}`;
      if (!laneMap.has(key)) {
        laneMap.set(key, {
          id: key,
          label: tSector(w.sector_id),
          sublabel: `${w.iso2} · ${tCountry(w.iso2)}`,
          badge: `${Math.round((w.window_confidence_score || 0) * 100)}%`,
          statusMod: windowModClass(w.window_type),
          items: [],
          onClick: () => selectCountryAndSector(w.iso2, w.sector_id, true),
        });
      }
      laneMap.get(key).items.push(w);
    }
    renderKiboGantt(roadmapHost, {
      lanes: [...laneMap.values()].slice(0, 8),
      zoomMonths: state.ganttZoom,
      darkTheme: true,
      emptyText: t('overview.noUpcomingWindows'),
    });
  }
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
    <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);">
        <span class="tier-pill ${isT2 ? 'tier-pill--t2' : 'tier-pill--t1'}">${esc(isT2 ? t('tiers.tier2SparseBadge') : t('tiers.tier1Badge'))}</span>
        <span class="regime-badge ${regimeCssClass(regime)}">${esc(tRegime(regime))}</span>
      </div>
      <span class="freshness-pill ${freshnessCssClass(fresh.fetch_status, fresh.stale_flag)}">
        ${esc(t(`freshness.labels.${fresh.fetch_status}`, null, fresh.fetch_status || 'unknown'))}
        ${fresh.data_through_date ? `· ${esc(formatDateShort(fresh.data_through_date))}` : ''}
      </span>
    </div>
  `;

  const macroTilesHtml = `
    <div class="metrics-mini-grid">
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.population'))} (${esc(macro.population?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('population', macro.population?.value)}</div></div>
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.gdpPerCapita'))} (${esc(macro.gdp_per_capita_usd?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('gdp_per_capita_usd', macro.gdp_per_capita_usd?.value)}</div></div>
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.householdConsumption'))} (${esc(macro.household_consumption_usd?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('household_consumption_usd', macro.household_consumption_usd?.value)}</div></div>
      <div class="metric-tile"><div class="metric-tile-label">${esc(t('tradeMacro.indicators.internetUsers'))} (${esc(macro.internet_users_pct?.year ?? '—')})</div><div class="metric-tile-val">${formatMacroValue('internet_users_pct', macro.internet_users_pct?.value)}</div></div>
    </div>
  `;

  // Honest Lock Card for macro_only_sparse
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
          <div class="honesty-reasons">${reasons.map((r) => `<span class="honesty-reason-pill">${esc(t(`honestyGate.reasons.${r}`, null, r))}</span>`).join('')}</div>
          ${macroTilesHtml}
          <div class="honesty-actions">
            <button type="button" class="btn btn-primary" data-action="go-trade-sector" data-sector="${esc(secId)}">${esc(t('nav.tradeMacroShort', null, t('nav.tradeMacro')))} →</button>
          </div>
          <details class="tech-drawer">
            <summary>${esc(t('overview.techDetailsToggle', null, 'Technical details'))}</summary>
            <div class="tech-drawer-body">
              <div class="metrics-mini-grid">
                <div class="metric-tile"><div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.validWeeks'))}</div><div class="metric-tile-val">${formatNumber(gate.n_valid_weeks)}</div></div>
                <div class="metric-tile"><div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.zeroRatio'))}</div><div class="metric-tile-val">${gate.zero_week_ratio !== null ? formatPct(gate.zero_week_ratio * 100, 1) : '—'}</div></div>
                <div class="metric-tile"><div class="metric-tile-label">${esc(t('honestyGate.metricsLabels.iqr'))}</div><div class="metric-tile-val">${gate.iqr !== null ? formatNumber(gate.iqr, { maximumFractionDigits: 1 }) : '—'}</div></div>
              </div>
            </div>
          </details>
        </article>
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
  const traits = Array.isArray(pattern.secondary_traits) ? pattern.secondary_traits : [];
  let techDrawerBodyHtml = `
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
  `;
  if (fc) {
    const m26 = fc.cv_metrics?.h1_26 || {};
    const m13 = fc.cv_metrics?.h1_13 || {};
    const warn = Boolean(fc.conformal_calibration?.calibration_warning);
    techDrawerBodyHtml += `
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-top:var(--space-2);border-top:1px solid var(--border-subtle);">
        <span class="trait-chip">${esc(t('forecast.modelSelected'))}: <strong>${esc(t(`forecast.models.${fc.selected_model}`, null, fc.selected_model))}</strong></span>
        <span class="conformal-badge ${warn ? 'conformal-badge--warn' : 'conformal-badge--pass'}">${esc(warn ? t('forecast.calibrationWarning') : t('forecast.calibrationOk'))}</span>
        <span class="trait-chip">${esc(fc.beat_baseline ? t('forecast.beatBaselineTrue') : t('forecast.beatBaselineFalse'))}</span>
      </div>
      <div class="metrics-mini-grid">
        <div class="metric-tile"><div class="metric-tile-label">MASE (26w)</div><div class="metric-tile-val">${formatNumber(m26.mase, { maximumFractionDigits: 3 })}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">RelMAE (26w)</div><div class="metric-tile-val">${formatNumber(m26.rel_mae, { maximumFractionDigits: 3 })}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">sMAPE (13w)</div><div class="metric-tile-val">${formatPct(m13.smape, 1)}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">Skill (26w)</div><div class="metric-tile-val">${formatNumber(m26.skill_score, { maximumFractionDigits: 3 })}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">RMSE (26w)</div><div class="metric-tile-val">${formatNumber(m26.rmse, { maximumFractionDigits: 2 })}</div></div>
        <div class="metric-tile"><div class="metric-tile-label">MASE (13w)</div><div class="metric-tile-val">${formatNumber(m13.mase, { maximumFractionDigits: 3 })}</div></div>
      </div>
    `;
  } else if (status === 'seasonal_only') {
    techDrawerBodyHtml += `<p class="chart-subtitle">${esc(t('honestyGate.lockSubtitleSeasonal'))}</p>`;
  }
  techDrawerBodyHtml += `
    <div style="padding-top:var(--space-2);border-top:1px solid var(--border-subtle);">${macroTilesHtml}</div>
    <p class="chart-footnote">${esc(t('explorer.trendsCaveat'))} ${esc(t('explorer.decompositionIdentityNote'))}</p>
  `;

  container.innerHTML = `
    <div class="section-block">
      ${filterBarHtml}
      ${statusHeaderHtml}

      <article class="chart-card">
        <div class="bklit-chart-header">
          <div>
            <h2 class="chart-title">${esc(t('charts.titles.decompForecast'))}</h2>
            <div class="bklit-readout" id="explorer-bklit-readout"></div>
          </div>
          ${rangeSegmentedHtml}
        </div>
        <div class="layer-chips" id="explorer-layer-legend" role="group" aria-label="${esc(t('charts.legend'))}">${layerChipsHtml}</div>
        <div class="chart-stage" id="explorer-decomp-chart"></div>
      </article>

      <article class="chart-card">
        <div class="chart-header">
          <h2 class="chart-title">${esc(t('windows.sectionTitle'))}</h2>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
            <div class="gantt-legend">
              <span class="gantt-legend-item"><span class="gantt-swatch gantt-swatch--prep"></span>${esc(t('windows.types.launch_prep'))}</span>
              <span class="gantt-legend-item"><span class="gantt-swatch gantt-swatch--surge"></span>${esc(t('windows.types.peak_surge'))}</span>
              <span class="gantt-legend-item"><span class="gantt-swatch gantt-swatch--cooldown"></span>${esc(t('windows.types.cooldown_validation'))}</span>
            </div>
            ${zoomSegmentedHtml}
          </div>
        </div>
        <div id="explorer-kibo-gantt"></div>
        ${windowsCardsHtml}
      </article>

      <details class="tech-drawer">
        <summary>${esc(t('overview.techDetailsToggle', null, 'Technical details'))}</summary>
        <div class="tech-drawer-body">${techDrawerBodyHtml}</div>
      </details>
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
    clusterBodyHtml = `<div class="honesty-card" style="padding:var(--space-4);"><p class="honesty-desc">${esc(t('crossCountry.insufficientCountries'))}</p></div>`;
  } else {
    const groups = Array.isArray(clusterObj.clusters) ? clusterObj.clusters : [];
    clusterBodyHtml = `
      <div class="cluster-grid">
        ${groups.map((grp, i) => `
          <div class="cluster-card">
            <strong style="font-size:var(--text-sm);color:var(--brand-primary);">Cluster ${i + 1}</strong>
            <div class="cluster-members">${(grp.members || grp.countries || []).map((m) => `<span class="cluster-member-chip">${esc(m)} · ${esc(tCountry(m))}</span>`).join('')}</div>
          </div>
        `).join('')}
      </div>
      <details class="tech-drawer">
        <summary>${esc(t('overview.techDetailsToggle', null, 'Technical details'))}</summary>
        <div class="tech-drawer-body">
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <span class="trait-chip">k = <strong>${formatNumber(clusterObj.k)}</strong></span>
            <span class="trait-chip">${esc(t('crossCountry.silhouetteLabel'))}: <strong>${formatNumber(clusterObj.silhouette_score, { maximumFractionDigits: 3 })}</strong></span>
            <span class="trait-chip">${esc(t('crossCountry.ariLabel'))}: <strong>${formatNumber(clusterObj.bootstrap_ari_mean, { maximumFractionDigits: 3 })}</strong> (${esc(t(`crossCountry.stabilityLabels.${clusterObj.stability_label}`, null, clusterObj.stability_label || '—'))})</span>
          </div>
        </div>
      </details>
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
        <div><strong>${esc(t('crossCountry.leadLagGuardrailTitle'))}:</strong> ${esc(t('crossCountry.leadLagGuardrailBody'))}</div>
      </div>

      <section class="surface-card">
        <div class="chart-header">
          <h2 class="chart-title">${esc(t('crossCountry.clusteringTitle'))}</h2>
          <div style="min-width:220px;" id="cluster-mode-cb"></div>
        </div>
        ${clusterBodyHtml}
      </section>

      <section class="split-7-5">
        <article class="chart-card">
          <div class="chart-header">
            <h2 class="chart-title">${esc(t('crossCountry.leadLagTitle'))}</h2>
            <button type="button" class="filter-pill" data-action="toggle-fdr-only" aria-pressed="${state.leadLagSigOnly}">${esc(t('crossCountry.significantOnly'))}</button>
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
            </div>
            <div id="ccf-profile-chart"></div>
            <p class="chart-footnote" style="margin-top:var(--space-2);">
              ${esc(selectedPair.best_lag_weeks > 0
                ? t('crossCountry.lagPositiveExplain', { country: tCountry(selectedPair.country_code), weeks: selectedPair.best_lag_weeks })
                : selectedPair.best_lag_weeks < 0
                  ? t('crossCountry.lagNegativeExplain', { country: tCountry(selectedPair.country_code), weeks: Math.abs(selectedPair.best_lag_weeks) })
                  : t('crossCountry.lagZeroExplain'))}
              · q=${formatNumber(selectedPair.q_value_bh, { maximumFractionDigits: 3 })} · AR(${formatNumber(selectedPair.prewhitening_ar_order)})
            </p>
          ` : `<p class="chart-subtitle">${esc(t('charts.tooltips.clickCellHint'))}</p>`}
        </aside>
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
    container.innerHTML = renderLoadingCard();
    return;
  }

  const sectorIds = Object.keys(tm.comtrade_sectors || {});
  const secId = sectorIds.includes(state.tradeSector) ? state.tradeSector : (sectorIds[0] || '');
  const comSec = tm.comtrade_sectors?.[secId] || {};
  const tradeMode = comSec.trade_mode || 'not_applicable';

  const wdiPanel = tm.world_bank_panel || {};
  const countries = getOrderedCountries();
  const buildWdiSeriesItems = (indCode) => countries.map((code) => {
    const rows = wdiPanel[code]?.[indCode] || [];
    const latest = [...rows].filter((r) => r.value !== null && r.value !== undefined).sort((a, b) => b.year - a.year)[0];
    return {
      code,
      title: tCountry(code),
      value: latest ? latest.value : null,
      sub: latest ? `${latest.year}` : '',
    };
  });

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

  const comtradeBodyHtml = tradeMode === 'not_applicable'
    ? `<div class="honesty-card" style="padding:var(--space-5);">
        <h3 class="honesty-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.notApplicableTitle'))}</h3>
        <p class="honesty-desc">${esc(t('tradeMacro.notApplicableBody'))}</p>
      </div>`
    : `${tradeMode === 'proxy_only' ? `<div class="non-causal-banner" style="margin-bottom:var(--space-3);">${esc(t('tradeMacro.proxyOnlyNote'))}</div>` : ''}
      <div class="split-6-6">
        <div class="surface-card">
          <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.exportsTitle'))}</h3>
          ${expItems.length ? buildCompareBarsHtml(expItems, { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--export' }) : `<p class="chart-subtitle">${esc(t('tradeMacro.noComtradeData'))}</p>`}
        </div>
        <div class="surface-card">
          <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.importsTitle'))}</h3>
          ${impItems.length ? buildCompareBarsHtml(impItems, { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--import' }) : `<p class="chart-subtitle">${esc(t('tradeMacro.noComtradeData'))}</p>`}
        </div>
      </div>`;

  container.innerHTML = `
    <div class="section-block">
      <section class="filter-bar">
        <div class="filter-field" id="trade-sector-cb"></div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
          <span class="trade-mode-badge trade-mode--${modeClass}">${esc(t(`tradeMacro.tradeModes.${tradeMode}`))}</span>
          ${(comSec.hs_codes || []).length ? `<span class="trait-chip">HS ${(comSec.hs_codes || []).map(esc).join(', ')}</span>` : ''}
        </div>
      </section>

      <section class="surface-card">
        <h2 class="chart-title">${esc(t('tradeMacro.comtradeTitle'))}</h2>
        ${comtradeBodyHtml}
      </section>

      <section class="surface-card">
        <h2 class="chart-title">${esc(t('tradeMacro.wdiTitle'))}</h2>
        <div class="split-6-6">
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.gdpPerCapita'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('NY.GDP.PCAP.CD'), { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--export' })}
          </div>
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.internetUsers'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('IT.NET.USER.ZS'), { valueFormatter: (v) => formatPct(v, 1), fillClass: 'bar-fill--import', maxVal: 100 })}
          </div>
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.population'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('SP.POP.TOTL'), { valueFormatter: (v) => formatMacroValue('population', v), fillClass: 'bar-fill--export' })}
          </div>
          <div class="surface-card">
            <h3 class="chart-title" style="font-size:var(--text-base);">${esc(t('tradeMacro.indicators.householdConsumption'))}</h3>
            ${buildCompareBarsHtml(buildWdiSeriesItems('NE.CON.PRVT.CD'), { valueFormatter: (v) => formatCompactUsd(v), fillClass: 'bar-fill--import' })}
          </div>
        </div>
      </section>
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

  container.innerHTML = `
    <div class="section-block">
      <section class="surface-card">
        <div class="chart-header">
          <h2 class="chart-title">${esc(t('retail.title'))}</h2>
          <span class="trait-chip">${esc(t('freshness.statsVersion'))}: <strong>${esc(stats.stats_engine_version || '—')}</strong></span>
        </div>
        <div class="validation-grid">${retailCardsHtml}</div>
      </section>

      <section class="kpi-strip" aria-label="Calibration summary">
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
          <span class="kpi-value">${formatNumber(manifest?.counts?.total_series || 176)}</span>
        </div>
      </section>

      <details class="tech-drawer">
        <summary>${esc(t('overview.techDetailsToggle', null, 'Technical details'))}</summary>
        <div class="tech-drawer-body">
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
          <div class="split-6-6">
            <div class="cluster-card"><strong>${esc(t('methodology.layers.l1Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l1Body'))}</p></div>
            <div class="cluster-card"><strong>${esc(t('methodology.layers.l2Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l2Body'))}</p></div>
            <div class="cluster-card"><strong>${esc(t('methodology.layers.l3Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l3Body'))}</p></div>
            <div class="cluster-card"><strong>${esc(t('methodology.layers.l4Title'))}</strong><p class="chart-subtitle">${esc(t('methodology.layers.l4Body'))}</p></div>
          </div>
          <p class="chart-footnote">${esc(t('methodology.translationBody'))} · ${esc(t('methodology.hijriCaveat'))}</p>
        </div>
      </details>
    </div>
  `;
}
