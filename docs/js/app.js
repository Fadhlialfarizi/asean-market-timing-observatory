/**
 * Application entry point — Tidewell Editorial Minimalist shell.
 * Wires embed bridge, 12-language A-Z i18n, theme toggle, WAI-ARIA 5-tab nav,
 * gliding tab indicator, directional page transitions, infinite photo wheel,
 * defensive render boundaries, and background prefetch across docs/data/*.json.
 */

import { initEmbedBridge } from './embed.js';
import {
  LANGUAGES, initI18n, setLanguage, onLanguageChange, isAiAssistedLang,
  getLanguageMeta, t,
} from './i18n.js';
import {
  state, TAB_IDS, subscribe, emit, detectInitialTheme, applyTheme, toggleTheme,
  bootstrapData, prefetchSecondaryTabs, setActiveTab, selectCountryAndSector,
  ensureCountryLoaded, ensureCrossCountryLoaded, ensureTradeMacroLoaded,
  ensureValidationRetailLoaded, toggleChartLayer,
} from './state.js';
import {
  renderOverviewTab,
  renderExplorerTab,
  renderCrossCountryTab,
  renderTradeMacroTab,
  renderMethodologyTab,
} from './views.js';

let wheelCleanup = null;
let lastRenderedTab = null;

function runPreloader() {
  const preloader = document.getElementById('preloader');
  if (!preloader) return;
  if (document.documentElement.classList.contains('preloader-skip')) {
    preloader.remove();
    return;
  }

  const img = document.getElementById('preloader-img');
  const frames = [
    './assets/photos/harbour-chip.webp',
    './assets/photos/sector-fashion.webp',
    './assets/photos/sector-fb.webp',
    './assets/photos/sector-realestate.webp',
  ];

  // Warm frame images quietly so swaps feel crisp
  frames.forEach((src) => {
    const p = new Image();
    p.src = src;
  });

  let idx = 0;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try { window.sessionStorage.setItem('amto.preloaderSeen', '1'); } catch (_) {}
    preloader.classList.add('is-leaving');
    window.setTimeout(() => preloader.remove(), 620);
  };

  const intervalId = window.setInterval(() => {
    idx += 1;
    if (idx >= frames.length) {
      window.clearInterval(intervalId);
      window.setTimeout(finish, 180);
      return;
    }
    if (img) img.src = frames[idx];
  }, 210);

  // Hard failsafe so preloader can never stall
  window.setTimeout(() => {
    window.clearInterval(intervalId);
    finish();
  }, 2200);
}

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

function syncTabIndicator(immediate = false) {
  const tablist = document.getElementById('tablist');
  const indicator = document.getElementById('tab-indicator');
  const activeBtn = document.getElementById(`tab-${state.activeTab}`);
  if (!tablist || !indicator || !activeBtn) return;

  const listRect = tablist.getBoundingClientRect();
  const btnRect = activeBtn.getBoundingClientRect();
  if (!listRect.width || !btnRect.width) return;

  const left = btnRect.left - listRect.left + tablist.scrollLeft + 8;
  const width = Math.max(18, btnRect.width - 16);

  if (immediate) {
    indicator.style.transition = 'none';
  }
  indicator.style.transform = `translate3d(${left.toFixed(1)}px, 0, 0)`;
  indicator.style.width = `${width.toFixed(1)}px`;
  indicator.style.opacity = '1';
  if (immediate) {
    void indicator.offsetWidth;
    indicator.style.transition = '';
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
      const langMeta = getLanguageMeta();
      setText('translation-banner-badge', t('banners.translationAiTitle'));
      setText('translation-banner-text', t('banners.translationAiBody', { language: langMeta.label }));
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

function clearPanelEnterClasses(panel) {
  panel.classList.remove('panel-enter', 'panel-enter--left', 'panel-enter--right', 'panel-enter--fade');
}

function syncTabSelection() {
  const prevIdx = lastRenderedTab ? TAB_IDS.indexOf(lastRenderedTab) : -1;
  const nextIdx = TAB_IDS.indexOf(state.activeTab);
  const tabChanged = state.activeTab !== lastRenderedTab;

  for (const id of TAB_IDS) {
    const btn = document.getElementById(`tab-${id}`);
    const panel = document.getElementById(`panel-${id}`);
    const active = state.activeTab === id;
    if (btn) {
      btn.setAttribute('aria-selected', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
      if (active && tabChanged) {
        btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      }
    }
    if (panel) {
      panel.hidden = !active;
      if (active && tabChanged) {
        clearPanelEnterClasses(panel);
        void panel.offsetWidth;
        const enterCls = prevIdx < 0
          ? 'panel-enter--fade'
          : nextIdx > prevIdx
            ? 'panel-enter--right'
            : 'panel-enter--left';
        panel.classList.add(enterCls);
        panel.addEventListener('animationend', () => clearPanelEnterClasses(panel), { once: true });
      }
    }
  }

  lastRenderedTab = state.activeTab;
  window.requestAnimationFrame(() => syncTabIndicator(prevIdx < 0));
}

function teardownPhotoWheel() {
  if (wheelCleanup) {
    wheelCleanup();
    wheelCleanup = null;
  }
}

function bindPhotoWheel(panel) {
  teardownPhotoWheel();

  const wheel = panel.querySelector('#overview-photo-wheel');
  if (!wheel) return;

  const cards = Array.from(wheel.querySelectorAll('.wheel-card'));
  if (!cards.length) return;

  const prevBtn = panel.querySelector('[data-wheel-dir="-1"]');
  const nextBtn = panel.querySelector('[data-wheel-dir="1"]');
  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const controller = new AbortController();
  const { signal } = controller;

  const SET_SIZE = 16;
  const hasLoopSets = cards.length >= SET_SIZE * 3;
  let setWidth = 0;
  let arcRafId = 0;
  let inertiaRafId = 0;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startScroll = 0;
  let targetLeft = 0;

  const measureSetWidth = () => {
    if (!hasLoopSets) {
      setWidth = 0;
      return 0;
    }
    const w = cards[SET_SIZE].offsetLeft - cards[0].offsetLeft;
    if (w > 0) setWidth = w;
    return setWidth;
  };

  const normalizeLoop = () => {
    if (!hasLoopSets || setWidth <= 0) return;
    if (wheel.scrollLeft < setWidth * 0.5) {
      wheel.scrollLeft += setWidth;
      targetLeft += setWidth;
      startScroll += setWidth;
    } else if (wheel.scrollLeft >= setWidth * 1.5) {
      wheel.scrollLeft -= setWidth;
      targetLeft -= setWidth;
      startScroll -= setWidth;
    }
  };

  const updateArc = () => {
    arcRafId = 0;
    const isHidden = document.documentElement.classList.contains('is-embed-hidden');
    if (prefersReduced || isHidden) {
      for (const c of cards) {
        c.style.removeProperty('--arc-rot');
        c.style.removeProperty('--arc-y');
        c.style.removeProperty('--arc-scale');
      }
      return;
    }
    const wRect = wheel.getBoundingClientRect();
    if (!wRect.width) return;
    const center = wRect.left + wRect.width / 2;
    const half = Math.max(1, wRect.width / 2);
    const isMobile = window.innerWidth < 640;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      // Skip far off-screen cards to keep 60fps silky smooth
      if (r.right < wRect.left - 320 || r.left > wRect.right + 320) continue;
      const norm = Math.max(-1.4, Math.min(1.4, (r.left + r.width / 2 - center) / half));
      const absNorm = Math.abs(norm);
      // Stepped center-focus silhouette (Reel #9) + subtle editorial tilt
      const sc = Math.max(0.84, 1.10 - absNorm * 0.22);
      const y = -10 + Math.pow(norm, 2) * (isMobile ? 16 : 30);
      const rot = norm * (isMobile ? 4.0 : 6.5);
      c.style.setProperty('--arc-rot', `${rot.toFixed(2)}deg`);
      c.style.setProperty('--arc-y', `${y.toFixed(1)}px`);
      c.style.setProperty('--arc-scale', sc.toFixed(3));
    }
  };

  const scheduleArc = () => {
    if (!arcRafId) arcRafId = window.requestAnimationFrame(updateArc);
  };

  const stepInertia = () => {
    inertiaRafId = 0;
    if (document.documentElement.classList.contains('is-embed-hidden')) return;
    const diff = targetLeft - wheel.scrollLeft;
    if (Math.abs(diff) < 0.7) {
      wheel.scrollLeft = targetLeft;
      normalizeLoop();
      scheduleArc();
      return;
    }
    wheel.scrollLeft += diff * 0.13;
    normalizeLoop();
    scheduleArc();
    inertiaRafId = window.requestAnimationFrame(stepInertia);
  };

  const kickInertia = () => {
    if (!inertiaRafId && !prefersReduced) {
      inertiaRafId = window.requestAnimationFrame(stepInertia);
    }
  };

  // Place scroll cleanly inside middle copy so left & right flanks are ALWAYS full and symmetric
  const initLoopPosition = () => {
    measureSetWidth();
    if (hasLoopSets && setWidth > 0) {
      wheel.scrollLeft = setWidth;
      targetLeft = setWidth;
    } else {
      targetLeft = wheel.scrollLeft;
    }
    scheduleArc();
  };

  wheel.addEventListener('scroll', () => {
    if (!dragging && inertiaRafId === 0) {
      normalizeLoop();
      targetLeft = wheel.scrollLeft;
    }
    scheduleArc();
  }, { passive: true, signal });

  window.addEventListener('resize', () => {
    measureSetWidth();
    scheduleArc();
  }, { passive: true, signal });

  // Vertical mouse wheel -> smooth inertial infinite arc scroll (zero page scroll!)
  panel.addEventListener('wheel', (ev) => {
    if (state.activeTab !== 'overview' || ev.ctrlKey) return;
    ev.preventDefault();
    const delta = (Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX)
      * (ev.deltaMode === 1 ? 32 : 1) * 1.15;
    if (inertiaRafId === 0) targetLeft = wheel.scrollLeft;
    targetLeft += delta;
    if (prefersReduced) {
      wheel.scrollLeft = targetLeft;
      normalizeLoop();
      scheduleArc();
    } else {
      kickInertia();
    }
  }, { passive: false, signal });

  // Pointer drag-to-scroll with release velocity inertia (momentum glide)
  let lastDragX = 0;
  let lastDragT = 0;
  let dragVelocity = 0;

  wheel.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
    dragging = true;
    moved = false;
    startX = ev.clientX;
    lastDragX = ev.clientX;
    lastDragT = performance.now();
    dragVelocity = 0;
    startScroll = wheel.scrollLeft;
    targetLeft = startScroll;
    if (inertiaRafId) {
      window.cancelAnimationFrame(inertiaRafId);
      inertiaRafId = 0;
    }
    wheel.classList.add('is-dragging');
  }, { signal });

  window.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const now = performance.now();
    const dt = Math.max(8, now - lastDragT);
    dragVelocity = (ev.clientX - lastDragX) / dt;
    lastDragX = ev.clientX;
    lastDragT = now;
    const dx = ev.clientX - startX;
    if (Math.abs(dx) > 5) moved = true;
    wheel.scrollLeft = startScroll - dx;
    normalizeLoop();
    targetLeft = wheel.scrollLeft;
    scheduleArc();
  }, { signal });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    wheel.classList.remove('is-dragging');
    if (moved && Math.abs(dragVelocity) > 0.08 && !prefersReduced) {
      targetLeft = wheel.scrollLeft - dragVelocity * 190;
      kickInertia();
    }
    dragVelocity = 0;
  };
  window.addEventListener('pointerup', endDrag, { signal });
  window.addEventListener('pointercancel', endDrag, { signal });

  wheel.addEventListener('click', (ev) => {
    if (moved) {
      ev.preventDefault();
      ev.stopPropagation();
      moved = false;
    }
  }, { capture: true, signal });

  // Infinite prev / next arrow navigation (never disabled)
  const scrollStep = (dir) => {
    const step = Math.max(240, Math.round(wheel.clientWidth * 0.45));
    if (inertiaRafId === 0) targetLeft = wheel.scrollLeft;
    targetLeft += dir * step;
    if (prefersReduced) {
      wheel.scrollLeft = targetLeft;
      normalizeLoop();
      scheduleArc();
    } else {
      kickInertia();
    }
  };
  prevBtn?.addEventListener('click', () => scrollStep(-1), { signal });
  nextBtn?.addEventListener('click', () => scrollStep(1), { signal });

  // Center immediately and re-measure on next frame once images/fonts settle
  initLoopPosition();
  const remeasureRaf = window.requestAnimationFrame(initLoopPosition);

  wheelCleanup = () => {
    controller.abort();
    if (arcRafId) window.cancelAnimationFrame(arcRafId);
    if (inertiaRafId) window.cancelAnimationFrame(inertiaRafId);
    window.cancelAnimationFrame(remeasureRaf);
  };
}

function renderActivePanel() {
  const panel = document.getElementById(`panel-${state.activeTab}`);
  if (!panel) return;
  if (state.activeTab !== 'overview') {
    teardownPhotoWheel();
  }
  try {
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
  } catch (err) {
    console.error(`[app] render failed for tab "${state.activeTab}":`, err);
    panel.innerHTML = `
      <div class="error-card" role="alert">
        <strong>${t('states.errorTitle')}</strong>
        <p>${String(err?.message || err)}</p>
        <button type="button" class="btn btn-secondary" data-action="retry-render">${t('controls.retry')}</button>
      </div>
    `;
  }
}

function renderAll(reason) {
  syncChromeText();
  if (
    reason === 'tab' ||
    reason === 'selection' ||
    reason === 'bootstrap' ||
    reason === 'init' ||
    reason === 'lang'
  ) {
    syncTabSelection();
  }
  renderActivePanel();
  if (reason === 'lang') {
    window.requestAnimationFrame(() => syncTabIndicator(false));
  }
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

    tablist.addEventListener('scroll', () => syncTabIndicator(true), { passive: true });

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

  window.addEventListener('resize', () => syncTabIndicator(true), { passive: true });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => syncTabIndicator(true)).catch(() => {});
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
        if (cc) {
          if (el.classList.contains('wheel-card')) {
            el.classList.add('is-clicking');
            setTimeout(() => selectCountryAndSector(cc, sec, true), 110);
          } else {
            selectCountryAndSector(cc, sec, true);
          }
        }
      } else if (action === 'go-explorer') {
        setActiveTab('explorer');
      } else if (action === 'go-cross-country') {
        setActiveTab('crossCountry');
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
      } else if (action === 'retry-render') {
        emit('retry');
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
  runPreloader();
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

  // Warm secondary tab JSON payloads quietly in background for instant tab switching
  setTimeout(() => {
    prefetchSecondaryTabs();
  }, 200);
}

init();
