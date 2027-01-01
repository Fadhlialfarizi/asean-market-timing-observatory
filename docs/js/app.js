/**
 * Application entry point — Tidewell Editorial Minimalist shell.
 * Wires embed bridge, 12-language A-Z i18n, theme toggle, WAI-ARIA 5-tab nav,
 * and reactive rendering across docs/data/*.json.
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
  setText('brand-title', t('brand.shortTitle', null, t('brand.title')));
  setText('lang-label', t('controls.languageLabel'));
  setText('nav-cta-label', t('nav.ctaExplore', null, 'Jelajahi'));
  const brandHome = document.getElementById('brand-home');
  if (brandHome) brandHome.setAttribute('aria-label', t('brand.shortTitle', null, t('brand.title')));
  document.title = t('brand.title');

  const nav = document.getElementById('tab-nav');
  if (nav) nav.setAttribute('aria-label', t('nav.ariaLabel'));

  const langSel = document.getElementById('lang-select');
  if (langSel) {
    langSel.setAttribute('aria-label', t('controls.languageLabel'));
    langSel.value = document.documentElement.lang || 'id';
  }

  for (const id of TAB_IDS) {
    setText(`tab-label-${id}`, t(`nav.${id}Short`, null, t(`nav.${id}`)));
  }

  // Ultra-slim translation transparency badge for ALL 10 non-ID/EN languages
  const transBanner = document.getElementById('translation-banner');
  if (transBanner) {
    const showAi = isAiAssistedLang();
    transBanner.hidden = !showAi;
    if (showAi) {
      setText('translation-banner-badge', t('banners.translationAiTitle'));
      setText('translation-banner-text', t('banners.translationAiBody'));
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
        void panel.offsetWidth;
        panel.classList.add('panel-enter');
      }
    }
  }
}

function bindPhotoWheel(panel) {
  const wheel = panel.querySelector('#overview-photo-wheel');
  if (!wheel || wheel.dataset.bound === '1') return;
  wheel.dataset.bound = '1';

  const cards = Array.from(wheel.querySelectorAll('.wheel-card'));
  const prevBtn = panel.querySelector('[data-wheel-dir="-1"]');
  const nextBtn = panel.querySelector('[data-wheel-dir="1"]');
  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let rafId = 0;

  const updateArc = () => {
    rafId = 0;
    const isHidden = document.documentElement.classList.contains('is-embed-hidden');
    if (prefersReduced || isHidden || window.innerWidth < 640) {
      for (const c of cards) {
        c.style.removeProperty('--arc-rot');
        c.style.removeProperty('--arc-y');
      }
      return;
    }
    const wRect = wheel.getBoundingClientRect();
    const center = wRect.left + wRect.width / 2;
    const half = Math.max(1, wRect.width / 2);
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      const norm = Math.max(-1.4, Math.min(1.4, (r.left + r.width / 2 - center) / half));
      c.style.setProperty('--arc-rot', `${(norm * 5.2).toFixed(2)}deg`);
      c.style.setProperty('--arc-y', `${(Math.pow(norm, 2) * 18).toFixed(1)}px`);
    }
  };

  const scheduleArc = () => {
    if (!rafId) rafId = window.requestAnimationFrame(updateArc);
  };

  const updateButtons = () => {
    if (prevBtn) prevBtn.disabled = wheel.scrollLeft <= 6;
    if (nextBtn) nextBtn.disabled = wheel.scrollLeft >= wheel.scrollWidth - wheel.clientWidth - 6;
  };

  wheel.addEventListener('scroll', () => {
    scheduleArc();
    updateButtons();
  }, { passive: true });
  window.addEventListener('resize', scheduleArc, { passive: true });

  // Quiet pointer drag-to-scroll (distinguishing click vs drag)
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startScroll = 0;
  wheel.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
    dragging = true;
    moved = false;
    startX = ev.clientX;
    startScroll = wheel.scrollLeft;
    wheel.classList.add('is-dragging');
  });
  window.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const dx = ev.clientX - startX;
    if (Math.abs(dx) > 5) moved = true;
    wheel.scrollLeft = startScroll - dx;
  });
  window.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    wheel.classList.remove('is-dragging');
  });
  wheel.addEventListener('click', (ev) => {
    if (moved) {
      ev.preventDefault();
      ev.stopPropagation();
      moved = false;
    }
  }, true);

  // Prev / Next arrow navigation
  const scrollStep = (dir) => {
    const step = Math.max(240, Math.round(wheel.clientWidth * 0.68));
    wheel.scrollBy({ left: dir * step, behavior: prefersReduced ? 'auto' : 'smooth' });
  };
  prevBtn?.addEventListener('click', () => scrollStep(-1));
  nextBtn?.addEventListener('click', () => scrollStep(1));

  // Initial arc + button state
  scheduleArc();
  updateButtons();
}

function renderActivePanel() {
  const panel = document.getElementById(`panel-${state.activeTab}`);
  if (!panel) return;
  switch (state.activeTab) {
    case 'overview':
      renderOverviewTab(panel, state);
      bindPhotoWheel(panel);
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

  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', toggleTheme);
  }

  const navCta = document.getElementById('nav-cta');
  if (navCta) {
    navCta.addEventListener('click', () => setActiveTab('explorer'));
  }

  const brandHome = document.getElementById('brand-home');
  if (brandHome) {
    brandHome.addEventListener('click', (ev) => {
      ev.preventDefault();
      setActiveTab('overview');
    });
  }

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
      } else if (action === 'go-explorer') {
        setActiveTab('explorer');
      } else if (action === 'go-trade-sector') {
        const sec = el.getAttribute('data-sector');
        if (sec) state.tradeSector = sec;
        setActiveTab('tradeMacro');
      } else if (action === 'toggle-layer') {
        const layer = el.getAttribute('data-layer');
        if (layer) toggleChartLayer(layer);
      } else if (action === 'set-chart-range') {
        const nextRange = el.getAttribute('data-range');
        if (nextRange === '1y' || nextRange === '3y' || nextRange === '5y') {
          state.chartRange = nextRange;
          emit('chartRange');
        }
      } else if (action === 'set-gantt-zoom') {
        const nextZoom = Number(el.getAttribute('data-zoom'));
        if (nextZoom === 3 || nextZoom === 6 || nextZoom === 12) {
          state.ganttZoom = nextZoom;
          emit('ganttZoom');
        }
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

  if (state.activeTab === 'crossCountry') ensureCrossCountryLoaded();
  else if (state.activeTab === 'tradeMacro') ensureTradeMacroLoaded();
  else if (state.activeTab === 'methodology') ensureValidationRetailLoaded();
}

init();
