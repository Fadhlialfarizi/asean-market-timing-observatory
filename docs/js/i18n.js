/**
 * Lazy-loaded 12-language ASEAN i18n manager.
 * - Default language: 'id' (Bahasa Indonesia)
 * - Strict A-Z dropdown ordering matching PRD §6.3
 * - Fallback chain: selected -> en -> id (never leaks raw dotted keys when fallback exists)
 * - Dynamic on-demand <link> injection for non-Latin fonts ONLY when selected:
 *   my, km, lo, zh, ta, th (zero font requests on initial id/en load)
 */

export const DEFAULT_LANG = 'id';
const STORAGE_KEY = 'amto.lang';

/**
 * Strictly sorted A-Z by display label (PRD §6.3).
 */
export const LANGUAGES = Object.freeze([
  { code: 'id', label: 'Bahasa Indonesia', quality: 'curated', script: 'latin' },
  { code: 'ms', label: 'Bahasa Melayu', quality: 'ai_assisted', script: 'latin' },
  { code: 'my', label: 'Burmese (မြန်မာဘာသာ)', quality: 'ai_assisted', script: 'myanmar' },
  { code: 'en', label: 'English', quality: 'curated', script: 'latin' },
  { code: 'tl', label: 'Filipino / Tagalog', quality: 'ai_assisted', script: 'latin' },
  { code: 'km', label: 'Khmer (ភាសាខ្មែរ)', quality: 'ai_assisted', script: 'khmer' },
  { code: 'lo', label: 'Lao (ພາສາລາວ)', quality: 'ai_assisted', script: 'lao' },
  { code: 'zh', label: 'Mandarin (中文)', quality: 'ai_assisted', script: 'han' },
  { code: 'ta', label: 'Tamil (தமிழ்)', quality: 'ai_assisted', script: 'tamil' },
  { code: 'tet', label: 'Tetum', quality: 'ai_assisted', script: 'latin' },
  { code: 'th', label: 'Thai (ไทย)', quality: 'ai_assisted', script: 'thai' },
  { code: 'vi', label: 'Vietnamese (Tiếng Việt)', quality: 'ai_assisted', script: 'latin' },
]);

/**
 * On-demand font stylesheet URLs for non-Latin scripts.
 * NEVER eagerly linked in docs/index.html.
 */
export const NON_LATIN_FONT_MAP = Object.freeze({
  my: {
    href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Myanmar:wght@400;500;600;700&display=swap',
    family: "'Noto Sans Myanmar', 'Myanmar Text', 'Padauk', sans-serif",
  },
  km: {
    href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Khmer:wght@400;500;600;700&display=swap',
    family: "'Noto Sans Khmer', 'Khmer UI', 'Leelawadee UI', sans-serif",
  },
  lo: {
    href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Lao:wght@400;500;600;700&display=swap',
    family: "'Noto Sans Lao', 'Lao UI', 'DokChampa', sans-serif",
  },
  zh: {
    href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700&display=swap',
    family: "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  },
  ta: {
    href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Tamil:wght@400;500;600;700&display=swap',
    family: "'Noto Sans Tamil', 'Nirmala UI', 'Latha', sans-serif",
  },
  th: {
    href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;500;600;700&display=swap',
    family: "'Noto Sans Thai', 'Leelawadee UI', 'Thonburi', sans-serif",
  },
});

const VALID_CODES = new Set(LANGUAGES.map((l) => l.code));
const bundles = new Map();
const inflightFetches = new Map();
const injectedFonts = new Set();

let currentLang = DEFAULT_LANG;
const listeners = new Set();

export function getLanguageMeta(code = currentLang) {
  return LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
}

export function getCurrentLang() {
  return currentLang;
}

export function isAiAssistedLang(code = currentLang) {
  const meta = getLanguageMeta(code);
  const bundleQuality = bundles.get(code)?._meta?.quality;
  if (bundleQuality) return bundleQuality !== 'curated';
  return meta.quality !== 'curated';
}

export function detectInitialLang() {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramLang = params.get('lang')?.toLowerCase().trim();
    if (paramLang && VALID_CODES.has(paramLang)) return paramLang;
  } catch (_) {
    // Ignore URL parsing issues
  }
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)?.toLowerCase().trim();
    if (saved && VALID_CODES.has(saved)) return saved;
  } catch (_) {
    // Ignore storage access errors (sandboxed iframes)
  }
  return DEFAULT_LANG;
}

async function fetchBundle(code) {
  if (bundles.has(code)) return bundles.get(code);
  if (inflightFetches.has(code)) return inflightFetches.get(code);

  const p = fetch(`./i18n/${encodeURIComponent(code)}.json`, { cache: 'default' })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status} loading i18n/${code}.json`);
      const json = await res.json();
      bundles.set(code, json);
      return json;
    })
    .finally(() => {
      inflightFetches.delete(code);
    });

  inflightFetches.set(code, p);
  return p;
}

export function injectNonLatinFontIfNeeded(code) {
  const entry = NON_LATIN_FONT_MAP[code];
  if (!entry) {
    document.documentElement.removeAttribute('data-script-font');
    document.documentElement.style.removeProperty('--font-script-override');
    return;
  }

  document.documentElement.setAttribute('data-script-font', code);
  document.documentElement.style.setProperty('--font-script-override', entry.family);

  if (injectedFonts.has(code)) return;
  const linkId = `lazy-font-${code}`;
  if (document.getElementById(linkId)) {
    injectedFonts.add(code);
    return;
  }

  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = entry.href;
  link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
  injectedFonts.add(code);
}

export async function initI18n() {
  const initial = detectInitialLang();
  // Always load id (default fallback) and en (secondary fallback) lazily only as needed.
  // For initial 'id', load only 'id.json' so initial page load stays ultra-light!
  await fetchBundle('id');
  if (initial !== 'id') {
    await Promise.allSettled([fetchBundle('en'), fetchBundle(initial)]);
  }
  currentLang = bundles.has(initial) ? initial : DEFAULT_LANG;
  applyLangAttributes(currentLang);
  return currentLang;
}

export async function setLanguage(code) {
  const target = VALID_CODES.has(code) ? code : DEFAULT_LANG;
  const tasks = [fetchBundle(target)];
  if (!bundles.has('id')) tasks.push(fetchBundle('id'));
  if (target !== 'id' && !bundles.has('en')) tasks.push(fetchBundle('en'));

  const results = await Promise.allSettled(tasks);
  if (results[0].status === 'rejected') {
    console.error(`[i18n] failed loading ${target}:`, results[0].reason);
    throw results[0].reason;
  }

  currentLang = target;
  applyLangAttributes(target);
  try {
    window.localStorage.setItem(STORAGE_KEY, target);
  } catch (_) {
    // Ignore storage restriction
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('lang', target);
    window.history.replaceState(null, '', url.toString());
  } catch (_) {
    // Ignore history restriction in sandboxed frames
  }

  for (const fn of listeners) fn(target);
  return target;
}

function applyLangAttributes(code) {
  const meta = getLanguageMeta(code);
  document.documentElement.lang = code;
  document.documentElement.dir = bundles.get(code)?._meta?.dir || 'ltr';
  document.documentElement.setAttribute('data-lang', code);
  document.documentElement.setAttribute('data-i18n-quality', isAiAssistedLang(code) ? 'ai_assisted' : 'curated');
  injectNonLatinFontIfNeeded(meta.code);
}

export function onLanguageChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function lookup(obj, path) {
  if (!obj) return undefined;
  const parts = path.split('.');
  let cur = obj;
  for (const key of parts) {
    if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, key)) {
      cur = cur[key];
    } else {
      return undefined;
    }
  }
  return typeof cur === 'string' && cur.length > 0 ? cur : undefined;
}

function interpolate(template, vars) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k) => {
    return Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== null && vars[k] !== undefined
      ? String(vars[k])
      : `{${k}}`;
  });
}

/**
 * Translate key with fallback chain: selected -> en -> id -> readable fallback.
 */
export function t(key, vars = null, fallback = null) {
  const order = currentLang === 'id'
    ? ['id', 'en']
    : currentLang === 'en'
      ? ['en', 'id']
      : [currentLang, 'en', 'id'];

  for (const code of order) {
    const val = lookup(bundles.get(code), key);
    if (val !== undefined) return interpolate(val, vars);
  }
  if (fallback !== null) return interpolate(String(fallback), vars);
  return key.split('.').pop();
}

export function tCountry(iso2) {
  if (!iso2) return '';
  const code = String(iso2).toLowerCase();
  return t(`countries.${code}`, null, iso2.toUpperCase());
}

export function tSector(sectorId, fallbackName = null) {
  if (!sectorId) return '';
  return t(`sectors.${sectorId}`, null, fallbackName || sectorId.replace(/_/g, ' '));
}

export function tRegime(regime) {
  if (!regime) return '';
  return t(`regimes.labels.${regime}`, null, regime);
}

export function tRegimeExplain(regime) {
  if (!regime) return '';
  return t(`regimes.explanations.${regime}`, null, '');
}

export function tWindowType(type) {
  if (!type) return '';
  return t(`windows.types.${type}`, null, type);
}

export function tHolidayTag(tag) {
  if (!tag) return '';
  return t(`holidays.${tag}`, null, tag.replace(/_/g, ' '));
}

export function formatNumber(val, opts = {}) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  const localeMap = {
    id: 'id-ID', ms: 'ms-MY', my: 'my-MM', en: 'en-US', tl: 'fil-PH',
    km: 'km-KH', lo: 'lo-LA', zh: 'zh-CN', ta: 'ta-IN', tet: 'pt-TL',
    th: 'th-TH', vi: 'vi-VN',
  };
  const locale = localeMap[currentLang] || 'id-ID';
  try {
    return new Intl.NumberFormat(locale, opts).format(Number(val));
  } catch (_) {
    return new Intl.NumberFormat('en-US', opts).format(Number(val));
  }
}

export function formatCompactUsd(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  const num = Number(val);
  const abs = Math.abs(num);
  if (abs >= 1e12) return `$${formatNumber(num / 1e12, { maximumFractionDigits: 2 })}T`;
  if (abs >= 1e9) return `$${formatNumber(num / 1e9, { maximumFractionDigits: 2 })}B`;
  if (abs >= 1e6) return `$${formatNumber(num / 1e6, { maximumFractionDigits: 1 })}M`;
  if (abs >= 1e3) return `$${formatNumber(num / 1e3, { maximumFractionDigits: 1 })}K`;
  return `$${formatNumber(num, { maximumFractionDigits: 0 })}`;
}

export function formatDateShort(isoDate) {
  if (!isoDate) return '—';
  const d = new Date(isoDate.length === 10 ? `${isoDate}T00:00:00Z` : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  const locale = currentLang === 'id' ? 'id-ID' : currentLang === 'en' ? 'en-US' : currentLang;
  try {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(d);
  } catch (_) {
    return new Intl.DateTimeFormat('en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(d);
  }
}

export function formatPct(val, digits = 1, signed = false) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  const num = Number(val);
  const prefix = signed && num > 0 ? '+' : '';
  return `${prefix}${formatNumber(num, { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}
