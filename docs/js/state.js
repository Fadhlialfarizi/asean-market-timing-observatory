/**
 * Centralized reactive application state & zero-mock JSON data loader.
 * Loads strictly from ./data/*.json relative to docs/index.html.
 * Lazy-loads countries/<cc>.json, trade_macro.json, cross_country.json,
 * and validation_retail.json on demand.
 */

const THEME_STORAGE_KEY = 'amto.theme';

export const TAB_IDS = Object.freeze([
  'overview',
  'explorer',
  'crossCountry',
  'tradeMacro',
  'methodology',
]);

export const ASEAN_ISO2_ORDER = Object.freeze([
  'ID', 'MY', 'SG', 'TH', 'VN', 'PH',
  'BN', 'KH', 'LA', 'MM', 'TL',
]);

export const state = {
  activeTab: 'overview',
  theme: 'light',
  tierFilter: 'all', // 'all' | '1' | '2'
  selectedCountry: 'ID',
  selectedSector: 'fashion_apparel',
  tradeSector: 'fashion_apparel',
  clusterMode: 'country_aggregate', // 'country_aggregate' | sector_id
  leadLagSigOnly: false,
  selectedLeadLagPair: null, // { country_code, sector_id }
  crossRightView: 'signals', // 'signals' | 'similarity'
  methodologyTableView: 'countries', // 'countries' | 'sources'
  chartRange: '5y', // '1y' | '3y' | '5y' (Bklit UI range switcher)
  ganttZoom: 12, // 3 | 6 | 12 months (Kibo UI Gantt zoom)

  // Layer toggles for STL + Forecast chart
  chartLayers: {
    observed: true,
    trend: true,
    seasonal: false,
    holiday: false,
    forecast: true,
    band80: true,
    band95: true,
    historicalPeak: true,
  },

  // Loaded real datasets (NEVER populated with mock/fallback values)
  data: {
    manifest: null,
    overview: null,
    countries: {}, // { ID: {...}, ... }
    tradeMacro: null,
    crossCountry: null,
    validationRetail: null,
  },

  // Loading & error states
  loading: {
    bootstrap: false,
    country: null,
    tradeMacro: false,
    crossCountry: false,
    validationRetail: false,
  },
  errors: {
    bootstrap: null,
    country: null,
    tradeMacro: null,
    crossCountry: null,
    validationRetail: null,
  },
};

const listeners = new Set();
const inflightCountries = new Map();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(reason = 'state') {
  for (const fn of listeners) {
    try {
      fn(state, reason);
    } catch (err) {
      console.error('[state] subscriber error:', err);
    }
  }
}

export function detectInitialTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch (_) {
    // ignore storage errors
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'light'; // PRD §6.1 default editorial light theme unless user explicitly chose dark
  }
  return 'light';
}

export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  state.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch (_) {
    // ignore storage errors
  }
  emit('theme');
}

export function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'default' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} — ${url}`);
  }
  return res.json();
}

export async function bootstrapData() {
  state.loading.bootstrap = true;
  state.errors.bootstrap = null;
  emit('loading');

  try {
    const [manifest, overview, idCountry] = await Promise.all([
      fetchJson('./data/manifest.json'),
      fetchJson('./data/overview.json'),
      fetchJson('./data/countries/id.json'),
    ]);
    state.data.manifest = manifest;
    state.data.overview = overview;
    state.data.countries.ID = idCountry;

    // Derive initial valid sector list dynamically from real data (zero-code extensibility!)
    const sectorIds = Object.keys(idCountry?.sectors || {});
    if (sectorIds.length > 0 && !sectorIds.includes(state.selectedSector)) {
      state.selectedSector = sectorIds[0];
    }
    if (sectorIds.length > 0 && !sectorIds.includes(state.tradeSector)) {
      state.tradeSector = sectorIds[0];
    }

    // Apply URL deep-link params if present (?country=MY&sector=food_beverage&tab=explorer)
    try {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab');
      if (tab && TAB_IDS.includes(tab)) state.activeTab = tab;

      const cc = params.get('country')?.toUpperCase();
      if (cc && manifest?.countries && manifest.countries[cc]) {
        state.selectedCountry = cc;
      }

      const sec = params.get('sector');
      if (sec && sectorIds.includes(sec)) {
        state.selectedSector = sec;
        state.tradeSector = sec;
      }
    } catch (_) {
      // ignore URL errors
    }

    state.loading.bootstrap = false;
    emit('bootstrap');

    // If URL deep-linked to a non-ID country, lazy-load it now
    if (state.selectedCountry !== 'ID') {
      await ensureCountryLoaded(state.selectedCountry);
    }
  } catch (err) {
    console.error('[state] bootstrap failed:', err);
    state.loading.bootstrap = false;
    state.errors.bootstrap = err.message || String(err);
    emit('error');
  }
}

export async function ensureCountryLoaded(iso2) {
  const cc = String(iso2 || 'ID').toUpperCase();
  if (state.data.countries[cc]) return state.data.countries[cc];
  if (inflightCountries.has(cc)) return inflightCountries.get(cc);

  const meta = state.data.manifest?.countries?.[cc];
  const filePath = meta?.file
    ? `./${meta.file.replace(/^\.?\//, '')}`
    : `./data/countries/${cc.toLowerCase()}.json`;

  state.loading.country = cc;
  state.errors.country = null;
  emit('loadingCountry');

  const p = fetchJson(filePath)
    .then((json) => {
      state.data.countries[cc] = json;
      if (state.loading.country === cc) state.loading.country = null;
      emit('countryLoaded');
      return json;
    })
    .catch((err) => {
      console.error(`[state] failed loading country ${cc}:`, err);
      if (state.loading.country === cc) state.loading.country = null;
      state.errors.country = { iso2: cc, message: err.message || String(err) };
      emit('countryError');
      return null;
    })
    .finally(() => {
      inflightCountries.delete(cc);
    });

  inflightCountries.set(cc, p);
  return p;
}

export function prefetchSecondaryTabs() {
  return Promise.allSettled([
    ensureCrossCountryLoaded(),
    ensureTradeMacroLoaded(),
    ensureValidationRetailLoaded(),
  ]);
}

export async function ensureCrossCountryLoaded() {
  if (state.data.crossCountry || state.loading.crossCountry) return state.data.crossCountry;
  state.loading.crossCountry = true;
  state.errors.crossCountry = null;
  emit('loadingCrossCountry');
  try {
    state.data.crossCountry = await fetchJson('./data/cross_country.json');
    state.loading.crossCountry = false;
    emit('crossCountryLoaded');
    return state.data.crossCountry;
  } catch (err) {
    state.loading.crossCountry = false;
    state.errors.crossCountry = err.message || String(err);
    emit('crossCountryError');
    return null;
  }
}

export async function ensureTradeMacroLoaded() {
  if (state.data.tradeMacro || state.loading.tradeMacro) return state.data.tradeMacro;
  state.loading.tradeMacro = true;
  state.errors.tradeMacro = null;
  emit('loadingTradeMacro');
  try {
    state.data.tradeMacro = await fetchJson('./data/trade_macro.json');
    state.loading.tradeMacro = false;
    emit('tradeMacroLoaded');
    return state.data.tradeMacro;
  } catch (err) {
    state.loading.tradeMacro = false;
    state.errors.tradeMacro = err.message || String(err);
    emit('tradeMacroError');
    return null;
  }
}

export async function ensureValidationRetailLoaded() {
  if (state.data.validationRetail || state.loading.validationRetail) return state.data.validationRetail;
  state.loading.validationRetail = true;
  state.errors.validationRetail = null;
  emit('loadingRetail');
  try {
    state.data.validationRetail = await fetchJson('./data/validation_retail.json');
    state.loading.validationRetail = false;
    emit('retailLoaded');
    return state.data.validationRetail;
  } catch (err) {
    state.loading.validationRetail = false;
    state.errors.validationRetail = err.message || String(err);
    emit('retailError');
    return null;
  }
}

export function getSectorIds() {
  const idSectors = state.data.countries.ID?.sectors;
  if (idSectors) return Object.keys(idSectors);
  const tradeSectors = state.data.tradeMacro?.comtrade_sectors;
  if (tradeSectors) return Object.keys(tradeSectors);
  return [];
}

export function getOrderedCountries() {
  const map = state.data.manifest?.countries || {};
  const keys = Object.keys(map);
  const ordered = [];
  for (const cc of ASEAN_ISO2_ORDER) {
    if (map[cc]) ordered.push(cc);
  }
  for (const cc of keys) {
    if (!ordered.includes(cc)) ordered.push(cc);
  }
  return ordered;
}

export function setActiveTab(tabId) {
  if (!TAB_IDS.includes(tabId)) return;
  const changed = state.activeTab !== tabId;
  state.activeTab = tabId;
  if (changed) emit('tab');

  if (tabId === 'explorer' && !state.data.countries[state.selectedCountry]) {
    ensureCountryLoaded(state.selectedCountry);
  } else if (tabId === 'crossCountry' && !state.data.crossCountry && !state.loading.crossCountry) {
    ensureCrossCountryLoaded();
  } else if (tabId === 'tradeMacro' && !state.data.tradeMacro && !state.loading.tradeMacro) {
    ensureTradeMacroLoaded();
  } else if (tabId === 'methodology' && !state.data.validationRetail && !state.loading.validationRetail) {
    ensureValidationRetailLoaded();
  }
}

export async function selectCountryAndSector(iso2, sectorId = null, switchTab = false) {
  const cc = String(iso2 || 'ID').toUpperCase();
  state.selectedCountry = cc;
  if (sectorId) {
    state.selectedSector = sectorId;
  }
  if (switchTab) {
    state.activeTab = 'explorer';
  }
  emit('selection');
  await ensureCountryLoaded(cc);
}

export function toggleChartLayer(layerKey) {
  if (Object.prototype.hasOwnProperty.call(state.chartLayers, layerKey)) {
    state.chartLayers[layerKey] = !state.chartLayers[layerKey];
    emit('chartLayers');
  }
}
