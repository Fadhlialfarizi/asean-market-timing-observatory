/**
 * Application entry point — wires embed bridge, 12-language A-Z i18n,
 * light/dark theme toggle, WAI-ARIA 5-tab navigation, and reactive rendering.
 */

import { initEmbedBridge } from './embed.js';
import {
  LANGUAGES, initI18n, setLanguage, onLanguageChange, isAiAssistedLang,
  t, formatDateShort,
} from './i18n.js';
import {
  state, TAB_IDS, subscribe, emit, detectInitialTheme, applyTheme, toggleTheme,
  bootstrapData, setActiveTab, selectCountryAndSector, ensureCountryLoaded,
  ensureCrossCountryLoaded, ensureTradeMacroLoaded, ensureValidationRetailLoaded,
  toggleChartLayer,
} from './state.js';
import {
  renderOverviewTab,
  renderExplorerTab,
  renderCrossCountryTab,
  renderTradeMacroTab,
  renderMethodologyTab,
} from './views.js';

function populateLanguageSelect() {
  const select = document.getElementById('lang-select');
  if (!select) return;
  select.innerHTML = '';
  for (const lang of LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    select.appendChild(opt);
  }
}

function syncChromeText() {
  const setText = (id, val) => {
    const node = document.getElementById(id);
    if (node) node.textContent = val;
  };

  setText('skip-link', t('nav.skipToContent'));
  setText('brand-title', t('brand.title'));
  setText('brand-subtitle', t('brand.subtitle'));
  setText('lang-label', t('controls.languageLabel'));
  document.title = t('brand.title');

  const nav = document.getElementById('tab-nav');
  if (nav) nav.setAttribute('aria-label', t('nav.ariaLabel'));

  const langSel = document.getElementById('lang-select');
  if (langSel) {
    langSel.setAttribute('aria-label', t('controls.languageLabel'));
    langSel.value = document.documentElement.lang || 'id';
  }

  for (const id of TAB_IDS) {
    setText(`tab-label-${id}`, t(`nav.${id}`));
  }

  // Persistent disclaimer (always visible standalone & embedded)
  const discEl = document.getElementById('disclaimer-text');
  if (discEl) {
    discEl.innerHTML = '';
    const strong = document.createElement('strong');
    strong.textContent = `${t('banners.disclaimerTitle')}: `;
    discEl.appendChild(strong);
    discEl.appendChild(document.createTextNode(t('banners.disclaimerBody')));
  }

  // Translation transparency badge for ALL 10 non-ID/EN languages
  const transBanner = document.getElementById('translation-banner');
  if (transBanner) {
    const showAi = isAiAssistedLang();
    transBanner.hidden = !showAi;
    if (showAi) {
      setText('translation-banner-badge', t('banners.translationAiTitle'));
      setText('translation-banner-text', t('banners.translationAiBody'));
    }
  }

  // Partial refresh banner if pipeline hit circuit breaker
  const partialBanner = document.getElementById('partial-banner');
  if (partialBanner) {
    const isPartial = Boolean(state.data.manifest?.partial_refresh);
    partialBanner.hidden = !isPartial;
    if (isPartial) {
      setText('partial-banner-text', t('banners.partialRefreshNotice'));
    }
  }

  // Theme toggle icon + aria state
  const isDark = state.theme === 'dark';
  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.setAttribute('aria-pressed', String(isDark));
    themeBtn.setAttribute('aria-label', t('controls.themeToggleAria'));
    themeBtn.setAttribute('title', isDark ? t('controls.themeLight') : t('controls.themeDark'));
  }
  const sun = document.getElementById('theme-icon-sun');
  const moon = document.getElementById('theme-icon-moon');
  if (sun) sun.hidden = !isDark;
  if (moon) moon.hidden = isDark;

  // Footer
  setText('footer-open-note', t('footer.dataOpenNote'));
  const m = state.data.manifest;
  setText(
    'footer-meta',
    m ? `${t('footer.updatedLabel')}: ${formatDateShort(m.generated_at_utc)} · ${m.counts?.countries || 11} × ${m.counts?.sectors || 16}` : '—'
  );
}

function syncTabSelection() {
  for (const id of TAB_IDS) {
    const btn = document.getElementById(`tab-${id}`);
    const panel = document.getElementById(`panel-${id}`);
    const active = state.activeTab === id;
    if (btn) {
      btn.setAttribute('aria-selected', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }
    if (panel) {
      panel.hidden = !active;
      if (active) {
        panel.classList.remove('panel-enter');
        // Force reflow so smooth enter animation triggers once per tab switch
        void panel.offsetWidth;
        panel.classList.add('panel-enter');
      }
    }
  }
}

function renderActivePanel() {
  const panel = document.getElementById(`panel-${state.activeTab}`);
  if (!panel) return;
  switch (state.activeTab) {
    case 'overview':
      renderOverviewTab(panel, state);
      break;
    case 'explorer':
      renderExplorerTab(panel, state);
      break;
    case 'crossCountry':
      renderCrossCountryTab(panel, state);
      break;
    case 'tradeMacro':
      renderTradeMacroTab(panel, state);
      break;
    case 'methodology':
      renderMethodologyTab(panel, state);
      break;
    default:
      break;
  }
}

function renderAll(reason) {
  syncChromeText();
  if (reason === 'tab' || reason === 'selection' || reason === 'bootstrap' || reason === 'init') {
    syncTabSelection();
  }
  renderActivePanel();
}

function bindEvents() {
  // Language switcher (strict A-Z dropdown)
  const langSelect = document.getElementById('lang-select');
  if (langSelect) {
    langSelect.addEventListener('change', async (ev) => {
      const code = ev.target.value;
      langSelect.disabled = true;
      try {
        await setLanguage(code);
      } catch (err) {
        console.error('[app] language switch failed:', err);
      } finally {
        langSelect.disabled = false;
      }
    });
  }

  // Light / Dark theme toggle
  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', toggleTheme);
  }

  // Brand home link
  const brandHome = document.getElementById('brand-home');
  if (brandHome) {
    brandHome.addEventListener('click', (ev) => {
      ev.preventDefault();
      setActiveTab('overview');
    });
  }

  // WAI-ARIA Tablist clicks & arrow-key navigation
  const tablist = document.getElementById('tablist');
  if (tablist) {
    tablist.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[role="tab"]');
      if (!btn) return;
      const tabId = btn.getAttribute('data-tab');
      if (tabId) setActiveTab(tabId);
    });

    tablist.addEventListener('keydown', (ev) => {
      const idx = TAB_IDS.indexOf(state.activeTab);
      let nextIdx = -1;
      if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_IDS.length;
      else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_IDS.length) % TAB_IDS.length;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = TAB_IDS.length - 1;
      if (nextIdx >= 0) {
        ev.preventDefault();
        const nextId = TAB_IDS[nextIdx];
        setActiveTab(nextId);
        document.getElementById(`tab-${nextId}`)?.focus();
      }
    });
  }

  // Delegated click actions inside <main>
  const main = document.getElementById('main-content');
  if (main) {
    main.addEventListener('click', (ev) => {
      const el = ev.target.closest('[data-action]');
      if (!el) return;
      const action = el.getAttribute('data-action');

      if (action === 'filter-tier') {
        state.tierFilter = el.getAttribute('data-tier') || 'all';
        emit('tierFilter');
      } else if (action === 'select-country-card') {
        const cc = el.getAttribute('data-country');
        if (cc) selectCountryAndSector(cc, null, true);
      } else if (action === 'jump-pair') {
        const cc = el.getAttribute('data-country');
        const sec = el.getAttribute('data-sector');
        if (cc) selectCountryAndSector(cc, sec, true);
      } else if (action === 'go-trade-sector') {
        const sec = el.getAttribute('data-sector');
        if (sec) state.tradeSector = sec;
        setActiveTab('tradeMacro');
      } else if (action === 'toggle-layer') {
        const layer = el.getAttribute('data-layer');
        if (layer) toggleChartLayer(layer);
      } else if (action === 'toggle-fdr-only') {
        state.leadLagSigOnly = !state.leadLagSigOnly;
        emit('leadLagFilter');
      } else if (action === 'select-leadlag') {
        const cc = el.getAttribute('data-country');
        const sec = el.getAttribute('data-sector');
        if (cc && sec) {
          state.selectedLeadLagPair = { country_code: cc, sector_id: sec };
          emit('leadLagSelect');
        }
      } else if (action === 'retry-bootstrap') {
        bootstrapData();
      } else if (action === 'retry-country') {
        ensureCountryLoaded(state.selectedCountry);
      } else if (action === 'retry-cross') {
        ensureCrossCountryLoaded();
      } else if (action === 'retry-trade') {
        ensureTradeMacroLoaded();
      } else if (action === 'retry-retail') {
        ensureValidationRetailLoaded();
      }
    });

    main.addEventListener('change', (ev) => {
      const el = ev.target.closest('[data-action]');
      if (!el) return;
      const action = el.getAttribute('data-action');
      if (action === 'change-explorer-country') {
        selectCountryAndSector(el.value, null, false);
      } else if (action === 'change-explorer-sector') {
        state.selectedSector = el.value;
        emit('selection');
      } else if (action === 'change-trade-sector') {
        state.tradeSector = el.value;
        emit('tradeSector');
      } else if (action === 'change-cluster-mode') {
        state.clusterMode = el.value;
        emit('clusterMode');
      }
    });
  }
}

async function init() {
  initEmbedBridge();
  applyTheme(detectInitialTheme());
  populateLanguageSelect();
  bindEvents();

  subscribe((_, reason) => renderAll(reason));
  onLanguageChange(() => renderAll('lang'));

  try {
    await initI18n();
  } catch (err) {
    console.error('[app] i18n init error:', err);
  }

  syncChromeText();
  syncTabSelection();
  await bootstrapData();

  // If deep-linked directly to a lazy tab, fetch its dataset right away
  if (state.activeTab === 'crossCountry') ensureCrossCountryLoaded();
  else if (state.activeTab === 'tradeMacro') ensureTradeMacroLoaded();
  else if (state.activeTab === 'methodology') ensureValidationRetailLoaded();
}

init();
