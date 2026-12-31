/**
 * Portfolio embed protocol & visibility pause/resume controller.
 * Matches hub contract in Muhamad-Fadhli-Alfarizi.github.io:
 * - html.is-embedded is set synchronously in <head>
 * - postMessage { type: 'portfolio-embed-visibility', visible: boolean }
 *   toggles html.is-embed-hidden and pauses/resumes registered loops.
 */

const pauseCallbacks = new Set();
const resumeCallbacks = new Set();
let initialized = false;
let isVisible = true;

export function isEmbedded() {
  return document.documentElement.classList.contains('is-embedded');
}

export function isEmbedHidden() {
  return document.documentElement.classList.contains('is-embed-hidden');
}

export function onEmbedPause(fn) {
  if (typeof fn === 'function') pauseCallbacks.add(fn);
  return () => pauseCallbacks.delete(fn);
}

export function onEmbedResume(fn) {
  if (typeof fn === 'function') resumeCallbacks.add(fn);
  return () => resumeCallbacks.delete(fn);
}

function setVisibility(visible) {
  const next = Boolean(visible);
  if (next === isVisible && document.documentElement.classList.contains('is-embed-hidden') === !next) {
    return;
  }
  isVisible = next;
  document.documentElement.classList.toggle('is-embed-hidden', !next);

  const targets = next ? resumeCallbacks : pauseCallbacks;
  for (const cb of targets) {
    try {
      cb();
    } catch (err) {
      console.error('[embed] callback error:', err);
    }
  }
}

export function initEmbedBridge() {
  if (initialized) return;
  initialized = true;

  // Ensure class is set if module runs standalone after load
  try {
    if (window.self !== window.top) {
      document.documentElement.classList.add('is-embedded');
    }
  } catch (_) {
    document.documentElement.classList.add('is-embedded');
  }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type !== 'portfolio-embed-visibility') return;
    setVisibility(Boolean(d.visible));
  });

  // Also respect browser tab visibility
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      setVisibility(false);
    } else if (!document.documentElement.classList.contains('is-embed-hidden')) {
      setVisibility(true);
    }
  });
}

// Helper for any animated chart/canvas loops to obey embed pause state
export function createManagedRAF(stepFn) {
  let rafId = null;
  let running = false;

  const tick = (ts) => {
    if (!running || isEmbedHidden() || document.hidden) {
      rafId = null;
      return;
    }
    const keepGoing = stepFn(ts);
    if (keepGoing !== false && running && !isEmbedHidden()) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      running = false;
      rafId = null;
    }
  };

  const stop = () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const start = () => {
    running = true;
    if (rafId === null && !isEmbedHidden() && !document.hidden) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const unsubPause = onEmbedPause(stop);
  const unsubResume = onEmbedResume(() => {
    if (running && rafId === null) {
      rafId = window.requestAnimationFrame(tick);
    }
  });

  return {
    start,
    stop: () => {
      running = false;
      stop();
    },
    destroy: () => {
      running = false;
      stop();
      unsubPause();
      unsubResume();
    },
  };
}
