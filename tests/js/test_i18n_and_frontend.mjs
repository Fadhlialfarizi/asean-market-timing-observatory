/**
 * Node.js frontend, assets & i18n contract test suite (PRD §7 AC-10, AC-11, AC-12).
 * Zero external deps — uses built-in fs, path, assert.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');
const I18N_DIR = path.join(DOCS_DIR, 'i18n');
const FONTS_DIR = path.join(DOCS_DIR, 'fonts');
const PHOTOS_DIR = path.join(DOCS_DIR, 'assets', 'photos');

const EXPECTED_LANGS_AZ = [
  { code: 'id', label: 'Bahasa Indonesia', quality: 'curated' },
  { code: 'ms', label: 'Bahasa Melayu', quality: 'ai_assisted' },
  { code: 'my', label: 'Burmese (မြန်မာဘာသာ)', quality: 'ai_assisted' },
  { code: 'en', label: 'English', quality: 'curated' },
  { code: 'tl', label: 'Filipino / Tagalog', quality: 'ai_assisted' },
  { code: 'km', label: 'Khmer (ភាសាខ្មែរ)', quality: 'ai_assisted' },
  { code: 'lo', label: 'Lao (ພາສາລາວ)', quality: 'ai_assisted' },
  { code: 'zh', label: 'Mandarin (中文)', quality: 'ai_assisted' },
  { code: 'ta', label: 'Tamil (தமிழ்)', quality: 'ai_assisted' },
  { code: 'tet', label: 'Tetum', quality: 'ai_assisted' },
  { code: 'th', label: 'Thai (ไทย)', quality: 'ai_assisted' },
  { code: 'vi', label: 'Vietnamese (Tiếng Việt)', quality: 'ai_assisted' },
];

const NON_LATIN_CODES = ['my', 'km', 'lo', 'zh', 'ta', 'th'];
const EXPECTED_PHOTOS = [
  'harbour-chip.webp',
  'harbour-cover.webp',
  'sector-fashion.webp',
  'sector-fb.webp',
  'sector-beauty.webp',
  'sector-tech.webp',
  'sector-home.webp',
  'sector-travel.webp',
  'sector-health.webp',
  'sector-fitness.webp',
  'sector-baby.webp',
  'sector-auto.webp',
  'sector-gaming.webp',
  'sector-education.webp',
  'sector-pet.webp',
  'sector-finance.webp',
  'sector-realestate.webp',
  'sector-b2b.webp',
];

function flattenKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, full));
    } else {
      keys.push([full, v]);
    }
  }
  return keys;
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.error(`FAIL: ${name}\n  ${err.message}`);
  }
}

await test('Exactly 12 i18n JSON files exist and parse cleanly', () => {
  const files = fs.readdirSync(I18N_DIR).filter((f) => f.endsWith('.json')).sort();
  const expectedFiles = EXPECTED_LANGS_AZ.map((l) => `${l.code}.json`).sort();
  assert.deepEqual(files, expectedFiles, `Expected 12 i18n files, got: ${files.join(', ')}`);
  for (const f of files) {
    const raw = fs.readFileSync(path.join(I18N_DIR, f), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(typeof parsed, 'object', `${f} must be a JSON object`);
    assert.ok(parsed._meta && parsed._meta.lang, `${f} must include _meta.lang`);
  }
});

await test('100% key parity vs id.json and zero empty string values across all 12 languages', () => {
  const idObj = JSON.parse(fs.readFileSync(path.join(I18N_DIR, 'id.json'), 'utf8'));
  const idPairs = flattenKeys(idObj);
  const idKeys = idPairs.map(([k]) => k).sort();
  assert.ok(idKeys.length > 150, `Expected rich i18n dictionary (>150 keys), got ${idKeys.length}`);

  for (const lang of EXPECTED_LANGS_AZ) {
    const obj = JSON.parse(fs.readFileSync(path.join(I18N_DIR, `${lang.code}.json`), 'utf8'));
    const pairs = flattenKeys(obj);
    const keys = pairs.map(([k]) => k).sort();

    const missing = idKeys.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !idKeys.includes(k));
    assert.equal(missing.length, 0, `${lang.code}.json missing keys: ${missing.slice(0, 10).join(', ')}`);
    assert.equal(extra.length, 0, `${lang.code}.json extra keys: ${extra.slice(0, 10).join(', ')}`);

    for (const [k, v] of pairs) {
      assert.equal(typeof v, 'string', `${lang.code}.json key "${k}" must be a string`);
      assert.ok(v.trim().length > 0, `${lang.code}.json key "${k}" must not be empty`);
    }

    assert.equal(
      obj._meta.quality,
      lang.quality,
      `${lang.code}.json _meta.quality must be "${lang.quality}", got "${obj._meta.quality}"`
    );
  }
});

await test('i18n.js LANGUAGES matches exact A-Z dropdown order from PRD §6.3', async () => {
  const i18nPath = path.join(DOCS_DIR, 'js', 'i18n.js');
  const mod = await import(`file://${i18nPath.replace(/\\/g, '/')}`);
  const actual = mod.LANGUAGES.map((l) => ({ code: l.code, label: l.label, quality: l.quality }));
  assert.deepEqual(actual, EXPECTED_LANGS_AZ, 'LANGUAGES order or metadata does not match PRD §6.3');

  const labels = actual.map((l) => l.label);
  const sorted = [...labels].sort((a, b) => a.localeCompare(b, 'en'));
  assert.deepEqual(labels, sorted, `Labels are not strictly sorted A-Z: ${labels.join(' | ')}`);
});

await test('Non-Latin font lazy map covers my, km, lo, zh, ta, th with zero eager links in index.html', async () => {
  const i18nPath = path.join(DOCS_DIR, 'js', 'i18n.js');
  const mod = await import(`file://${i18nPath.replace(/\\/g, '/')}`);
  const mapKeys = Object.keys(mod.NON_LATIN_FONT_MAP).sort();
  assert.deepEqual(mapKeys, [...NON_LATIN_CODES].sort(), 'NON_LATIN_FONT_MAP must cover exact 6 non-Latin scripts');

  const html = fs.readFileSync(path.join(DOCS_DIR, 'index.html'), 'utf8');
  assert.ok(!/fonts\.googleapis\.com/i.test(html), 'index.html must NOT eagerly link Google Fonts');
  for (const fontName of ['Myanmar', 'Khmer', 'Lao', 'Noto+Sans+SC', 'Tamil', 'Thai']) {
    assert.ok(!html.includes(fontName), `index.html must NOT eagerly reference ${fontName}`);
  }
});

await test('Local Inter variable font (wOF2) and all 18 curated WebP photos exist', () => {
  const fontPath = path.join(FONTS_DIR, 'inter-var.woff2');
  assert.ok(fs.existsSync(fontPath), 'docs/fonts/inter-var.woff2 must exist');
  const header = fs.readFileSync(fontPath).subarray(0, 4).toString('ascii');
  assert.equal(header, 'wOF2', `inter-var.woff2 must start with wOF2 signature, got "${header}"`);

  const tokensCss = fs.readFileSync(path.join(DOCS_DIR, 'css', 'tokens.css'), 'utf8');
  assert.ok(tokensCss.includes('../fonts/inter-var.woff2'), 'tokens.css must load local ../fonts/inter-var.woff2');

  for (const name of EXPECTED_PHOTOS) {
    const p = path.join(PHOTOS_DIR, name);
    assert.ok(fs.existsSync(p), `Missing curated photo: ${name}`);
    const stat = fs.statSync(p);
    assert.ok(stat.size > 1000, `Photo ${name} appears unexpectedly small (${stat.size} bytes)`);
  }
});

await test('Embed protocol (is-embedded + portfolio-embed-visibility), clean footerless shell, and inline disclaimer in Methodology', () => {
  const html = fs.readFileSync(path.join(DOCS_DIR, 'index.html'), 'utf8');
  const embedJs = fs.readFileSync(path.join(DOCS_DIR, 'js', 'embed.js'), 'utf8');
  const viewsJs = fs.readFileSync(path.join(DOCS_DIR, 'js', 'views.js'), 'utf8');

  assert.ok(html.includes('is-embedded'), 'index.html must set html.is-embedded synchronously in <head>');
  assert.ok(html.includes('window.self !== window.top'), 'index.html must detect iframe context');
  assert.ok(embedJs.includes('portfolio-embed-visibility'), 'embed.js must handle portfolio-embed-visibility postMessage');
  assert.ok(embedJs.includes('is-embed-hidden'), 'embed.js must toggle html.is-embed-hidden');
  assert.ok(!html.includes('site-footer'), 'index.html must stay clean without a cluttered footer');
  assert.ok(!html.includes('disclaimer-bar'), 'index.html must stay clean without a sticky bottom disclaimer bar');
  assert.ok(viewsJs.includes('banners.disclaimerTitle') && viewsJs.includes('banners.disclaimerShort'), 'Methodology tab must still include the concise disclaimer note');
});

await test('index.html loads CSS in exact cascade order and has zero heavy CDN JS scripts', () => {
  const html = fs.readFileSync(path.join(DOCS_DIR, 'index.html'), 'utf8');
  const idxTokens = html.indexOf('./css/tokens.css');
  const idxLayout = html.indexOf('./css/layout.css');
  const idxComp = html.indexOf('./css/components.css');
  assert.ok(idxTokens > 0 && idxLayout > idxTokens && idxComp > idxLayout, 'CSS cascade must be tokens -> layout -> components');
  assert.ok(!/<script[^>]+src="https?:/i.test(html), 'index.html must not load external CDN JS scripts');
  assert.ok(html.includes('type="module" src="./js/app.js"'), 'index.html must load ES module ./js/app.js');
});

await test('All 8 clean Vanilla ES modules exist (zero CDN JS, no unused map module)', () => {
  const expected = [
    'app.js',
    'state.js',
    'i18n.js',
    'embed.js',
    'charts.js',
    'views.js',
    'kibo-gantt.js',
    'coss-controls.js',
  ];
  const jsDir = path.join(DOCS_DIR, 'js');
  assert.ok(!fs.existsSync(path.join(jsDir, 'asean-map.js')), 'Removed asean-map.js must not exist');
  for (const file of expected) {
    const full = path.join(jsDir, file);
    assert.ok(fs.existsSync(full), `Missing JS module: docs/js/${file}`);
    const src = fs.readFileSync(full, 'utf8');
    assert.ok(!/https?:\/\/(cdn\.|unpkg\.|esm\.sh|cdnjs\.)/i.test(src), `${file} must not import external CDN JS`);
  }
});

await test('trade_macro WDI semantic keys in views.js match real data (>=10/11 ASEAN countries non-null)', () => {
  const viewsSrc = fs.readFileSync(path.join(DOCS_DIR, 'js', 'views.js'), 'utf8');
  const tmPath = path.join(DOCS_DIR, 'data', 'trade_macro.json');
  const tm = JSON.parse(fs.readFileSync(tmPath, 'utf8'));
  const wdiPanel = tm.world_bank_panel || {};
  const countries = Object.keys(wdiPanel);
  assert.equal(countries.length, 11, `Expected 11 ASEAN countries in world_bank_panel, got ${countries.length}`);

  const matches = [...viewsSrc.matchAll(/buildWdiSeriesItems\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(matches.length >= 4, `Expected >=4 buildWdiSeriesItems calls in views.js, got ${matches.length}`);

  const uniqueKeys = [...new Set(matches)];
  for (const key of uniqueKeys) {
    let nonNullCount = 0;
    for (const cc of countries) {
      const rows = wdiPanel[cc]?.[key];
      assert.ok(Array.isArray(rows), `Missing WDI key "${key}" in trade_macro.json for ${cc}`);
      if (rows.some((r) => r.value !== null && r.value !== undefined && Number.isFinite(Number(r.value)))) {
        nonNullCount += 1;
      }
    }
    assert.ok(
      nonNullCount >= 10,
      `WDI key "${key}" must resolve to non-null real data for >=10/11 ASEAN countries, got ${nonNullCount}`
    );
  }
});

const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  console.error(`\nSummary: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
  process.exit(1);
}
console.log(`\nSummary: ${results.length}/${results.length} passed`);
