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
let closeLangPickerFn = null;

function runPreloader() {
  const preloader = document.getElementById('preloader');
  const markCoverReady = () => {
    const ov = document.getElementById('panel-overview');
    if (ov) ov.classList.add('cover-ready');
  };

  if (!preloader) {
    markCoverReady();
    return;
  }
  if (document.documentElement.classList.contains('preloader-skip')) {
    preloader.remove();
    markCoverReady();
    return;
  }

  const fill = document.getElementById('preloader-fill');
  const pct = document.getElementById('preloader-pct');
  const skipBtn = document.getElementById('preloader-skip-btn');
  const stage3d = document.getElementById('intro-stage-3d');

  // 5-second modern kinetic choreography matching CSS keyframes
  const totalMs = 4700;
  const startTime = performance.now();
  let finished = false;
  let rafId = 0;

  const isFinePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  const onPointerMove = (ev) => {
    if (!stage3d || finished) return;
    const nx = (ev.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (ev.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    stage3d.style.setProperty('--tilt-y', `${(nx * 10).toFixed(2)}deg`);
    stage3d.style.setProperty('--tilt-x', `${(-ny * 10).toFixed(2)}deg`);
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') finish();
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    document.removeEventListener('keydown', onKeyDown);
    if (isFinePointer) window.removeEventListener('pointermove', onPointerMove);
    if (fill) fill.style.width = '100%';
    if (pct) pct.textContent = '100%';
    preloader.classList.add('is-leaving');
    window.setTimeout(markCoverReady, 220);
    window.setTimeout(() => preloader.remove(), 780);
  };

  document.addEventListener('keydown', onKeyDown);
  if (isFinePointer && stage3d) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
  }
  if (skipBtn) {
    skipBtn.addEventListener('click', finish, { once: true });
    window.setTimeout(() => {
      if (!finished) skipBtn.classList.add('is-visible');
    }, 1150);
  }

  const tick = (now) => {
    if (finished) return;
    const raw = Math.min(1, (now - startTime) / totalMs);
    // Smooth editorial pacing: brisk start, poised mid-phase, crisp settle
    const eased = raw < 0.5
      ? 2 * raw * raw
      : 1 - Math.pow(-2 * raw + 2, 2) / 2;
    const pctVal = Math.round(eased * 100);
    if (fill) fill.style.width = `${(eased * 100).toFixed(1)}%`;
    if (pct) pct.textContent = `${String(pctVal).padStart(2, '0')}%`;

    if (raw < 1) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      window.setTimeout(finish, 260);
    }
  };

  rafId = window.requestAnimationFrame(tick);

  // Hard failsafe (~5.9s) so intro can never stall
  window.setTimeout(finish, 5900);
}

let themeTransitioning = false;

/**
 * Generates a unique, organic, blunt-lobed liquid water-wave polygon reveal
 * radiating outward from (cx, cy) using randomized smooth Fourier harmonics.
 * Every click produces a fresh abstract contour with zero sharp spikes.
 */
function buildLiquidWaveKeyframes(cx, cy, vw, vh) {
  const maxR = Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vh - cy));
  const endR = maxR * 1.24;

  // Fresh randomized smooth harmonic lobes per click (unique every time)
  const f1 = Math.random() < 0.5 ? 3 : 4;
  const f2 = Math.random() < 0.5 ? 5 : 6;
  const f3 = 7 + Math.floor(Math.random() * 3); // 7, 8, or 9
  const a1 = 0.08 + Math.random() * 0.06;     // dominant broad swell
  const a2 = 0.04 + Math.random() * 0.045;    // secondary ripple
  const a3 = 0.018 + Math.random() * 0.025;   // subtle organic shimmer
  const p1 = Math.random() * Math.PI * 2;
  const p2 = Math.random() * Math.PI * 2;
  const p3 = Math.random() * Math.PI * 2;
  const d1 = (Math.random() < 0.5 ? 1 : -1) * (0.9 + Math.random() * 0.7);
  const d2 = (Math.random() < 0.5 ? 1 : -1) * (1.3 + Math.random() * 0.9);
  const d3 = (Math.random() < 0.5 ? 1 : -1) * (1.8 + Math.random() * 1.1);

  const STEPS = 42;
  const POINTS = 96;
  const frames = [];

  for (let s = 0; s <= STEPS; s++) {
    const tNorm = s / STEPS;
    // Calm cubic ease-in-out radial expansion
    const eased = tNorm < 0.5
      ? 4 * tNorm * tNorm * tNorm
      : 1 - Math.pow(-2 * tNorm + 2, 3) / 2;
    const baseR = eased * endR;
    // Smooth lobe envelope: organic wavy spread through mid-flight, cleanly covers corners at end
    const waveEnv = Math.sin(Math.PI * Math.pow(tNorm, 0.72));

    const pts = new Array(POINTS);
    for (let i = 0; i < POINTS; i++) {
      const ang = (i / POINTS) * Math.PI * 2;
      const wobble = 1 + waveEnv * (
        a1 * Math.sin(f1 * ang + p1 + tNorm * d1) +
        a2 * Math.sin(f2 * ang + p2 + tNorm * d2) +
        a3 * Math.sin(f3 * ang + p3 + tNorm * d3)
      );
      const r = Math.max(0, baseR * wobble);
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      pts[i] = `${px.toFixed(1)}px ${py.toFixed(1)}px`;
    }
    frames.push({ clipPath: `polygon(${pts.join(',')})` });
  }

  return frames;
}

function toggleThemeWithRipple(ev) {
  if (themeTransitioning) return;

  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isHidden = document.documentElement.classList.contains('is-embed-hidden');
  if (prefersReduced || isHidden) {
    toggleTheme();
    return;
  }

  const btn = document.getElementById('theme-toggle');
  const rect = btn ? btn.getBoundingClientRect() : null;
  const x = ev && ev.clientX ? ev.clientX : (rect ? rect.left + rect.width / 2 : window.innerWidth - 36);
  const y = ev && ev.clientY ? ev.clientY : (rect ? rect.top + rect.height / 2 : 32);
  const keyframes = buildLiquidWaveKeyframes(x, y, window.innerWidth, window.innerHeight);

  // Preferred modern API: slow, silky 1.2s abstract liquid water wave spreading from button
  if (typeof document.startViewTransition === 'function') {
    themeTransitioning = true;
    const vt = document.startViewTransition(() => {
      toggleTheme();
    });
    vt.ready.then(() => {
      const anim = document.documentElement.animate(keyframes, {
        duration: 1200,
        easing: 'linear',
        fill: 'forwards',
        pseudoElement: '::view-transition-new(root)',
      });
      anim.finished.catch(() => {});
    }).catch(() => {});
    vt.finished.finally(() => {
      themeTransitioning = false;
    });
    return;
  }

  // Fallback for browsers without startViewTransition
  themeTransitioning = true;
  const nextIsDark = state.theme !== 'dark';
  const overlay = document.createElement('div');
  overlay.className = 'theme-ripple-overlay';
  overlay.style.background = nextIsDark ? '#0E1015' : '#F5F3F0';
  document.body.appendChild(overlay);

  const anim = overlay.animate(keyframes, {
    duration: 1200,
    easing: 'linear',
    fill: 'forwards',
  });

  window.setTimeout(() => {
    toggleTheme();
  }, 900);

  anim.finished.finally(() => {
    overlay.style.transition = 'opacity 360ms ease';
    overlay.style.opacity = '0';
    window.setTimeout(() => {
      overlay.remove();
      themeTransitioning = false;
    }, 380);
  });
}

function populateLanguageSelect() {
  const select = document.getElementById('lang-select');
  const menu = document.getElementById('lang-picker-menu');
  const curCode = document.documentElement.lang || 'id';

  if (select) {
    select.innerHTML = '';
    for (const lang of LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = lang.label;
      select.appendChild(opt);
    }
    select.value = curCode;
  }

  if (menu) {
    menu.innerHTML = '';
    for (const lang of LANGUAGES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lang-option';
      btn.setAttribute('role', 'option');
      btn.setAttribute('data-lang-code', lang.code);
      const isSelected = lang.code === curCode;
      btn.setAttribute('aria-selected', String(isSelected));
      const aiBadge = lang.quality !== 'curated'
        ? '<span class="lang-option-badge">AI</span>'
        : '';
      const checkSvg = '<svg class="lang-check-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3 3 7-7"></path></svg>';
      btn.innerHTML = `
        <span class="lang-option-main">
          <span class="lang-option-label">${lang.label}</span>
          ${aiBadge}
        </span>
        <span class="lang-option-right">${isSelected ? checkSvg : ''}</span>
      `;
      menu.appendChild(btn);
    }
  }
}

function syncLangPickerState() {
  const curCode = document.documentElement.lang || 'id';
  const codeEl = document.getElementById('lang-picker-code');
  const btn = document.getElementById('lang-picker-btn');
  const menu = document.getElementById('lang-picker-menu');
  const meta = getLanguageMeta(curCode);

  if (codeEl) codeEl.textContent = curCode.toUpperCase();
  if (btn) {
    btn.setAttribute('title', meta.label);
    btn.setAttribute('aria-label', `${t('controls.languageLabel')}: ${meta.label}`);
  }
  if (menu) {
    const checkSvg = '<svg class="lang-check-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3 3 7-7"></path></svg>';
    menu.querySelectorAll('.lang-option').forEach((opt) => {
      const sel = opt.getAttribute('data-lang-code') === curCode;
      opt.setAttribute('aria-selected', String(sel));
      const right = opt.querySelector('.lang-option-right');
      if (right) right.innerHTML = sel ? checkSvg : '';
    });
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
  syncLangPickerState();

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
      // Upright architectural stepped gallery silhouette (Reel #8 / #9 — poised, zero clumsy tilt)
      const sc = Math.max(0.84, 1.12 - absNorm * 0.24);
      const y = -6 + Math.pow(absNorm, 1.5) * (isMobile ? 14 : 24);
      const rot = norm * (isMobile ? 0 : 1.8);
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
  const langPicker = document.getElementById('lang-picker');
  const langPickerBtn = document.getElementById('lang-picker-btn');
  const langPickerMenu = document.getElementById('lang-picker-menu');
  const langSelect = document.getElementById('lang-select');

  const switchLang = async (code) => {
    if (!code) return;
    if (langPickerBtn) langPickerBtn.disabled = true;
    try {
      await setLanguage(code);
    } catch (err) {
      console.error('[app] language switch failed:', err);
    } finally {
      if (langPickerBtn) langPickerBtn.disabled = false;
    }
  };

  if (langSelect) {
    langSelect.addEventListener('change', (ev) => switchLang(ev.target.value));
  }

  if (langPicker && langPickerBtn && langPickerMenu) {
    const closeMenu = () => {
      if (langPickerMenu.hidden) return;
      langPickerMenu.hidden = true;
      langPickerBtn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onOutsideLang, true);
    };
    const onOutsideLang = (ev) => {
      if (!langPicker.contains(ev.target)) closeMenu();
    };
    closeLangPickerFn = closeMenu;

    const openMenu = () => {
      langPickerMenu.hidden = false;
      langPickerBtn.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', onOutsideLang, true);
      const activeOpt = langPickerMenu.querySelector('[aria-selected="true"]') || langPickerMenu.querySelector('.lang-option');
      requestAnimationFrame(() => activeOpt?.focus());
    };

    langPickerBtn.addEventListener('click', () => {
      if (langPickerMenu.hidden) openMenu();
      else closeMenu();
    });

    langPickerBtn.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        if (langPickerMenu.hidden) openMenu();
      }
    });

    langPickerMenu.addEventListener('click', (ev) => {
      const opt = ev.target.closest('[data-lang-code]');
      if (!opt) return;
      const code = opt.getAttribute('data-lang-code');
      closeMenu();
      langPickerBtn.focus();
      if (code && code !== document.documentElement.lang) switchLang(code);
    });

    langPickerMenu.addEventListener('keydown', (ev) => {
      const opts = Array.from(langPickerMenu.querySelectorAll('.lang-option'));
      const curIdx = opts.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        opts[(curIdx + 1) % opts.length]?.focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        opts[(curIdx - 1 + opts.length) % opts.length]?.focus();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        closeMenu();
        langPickerBtn.focus();
      }
    });
  }

  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', (ev) => toggleThemeWithRipple(ev));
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
      } else if (action === 'set-cross-right-view') {
        const view = el.getAttribute('data-view');
        if (view === 'signals' || view === 'similarity') {
          state.crossRightView = view;
          emit('crossRightView');
        }
      } else if (action === 'set-methodology-table') {
        const view = el.getAttribute('data-table');
        if (view === 'countries' || view === 'sources') {
          state.methodologyTableView = view;
          emit('methodologyTable');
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
