/**
 * Custom interactive SVG chart engine (zero heavy CDN dependencies).
 * Colors resolve directly from CSS tokens (`var(--chart-*)`, `var(--win-*)`)
 * so light/dark theme switching recolors charts instantaneously.
 */

import { t, tHolidayTag, tWindowType, formatNumber, formatPct, formatCompactUsd, formatDateShort } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

function buildLinePath(pts) {
  let d = '';
  let open = false;
  for (const pt of pts) {
    if (pt.y === null || pt.y === undefined || !Number.isFinite(pt.y)) {
      open = false;
      continue;
    }
    d += `${open ? 'L' : 'M'}${pt.x.toFixed(1)},${pt.y.toFixed(1)} `;
    open = true;
  }
  return d.trim();
}

function buildBandPath(upper, lower) {
  if (!upper.length || !lower.length) return '';
  const fwd = upper.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const bwd = [...lower].reverse().map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return `${fwd} ${bwd} Z`;
}

function positionTooltip(stage, tooltip, pxX, pxY) {
  const stageRect = stage.getBoundingClientRect();
  const tw = tooltip.offsetWidth || 220;
  const th = tooltip.offsetHeight || 110;
  let left = pxX + 14;
  if (left + tw > stageRect.width - 8) {
    left = Math.max(8, pxX - tw - 14);
  }
  let top = Math.max(6, Math.min(stageRect.height - th - 6, pxY - 24));
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function niceMax(val) {
  if (!Number.isFinite(val) || val <= 0) return 100;
  if (val <= 105) return 105;
  const step = val > 160 ? 50 : 20;
  return Math.ceil(val / step) * step;
}

/**
 * 1. STL + Moving Holiday + 26-Week Forecast Conformal Fan Chart
 */
export function renderDecompForecastChart(container, sectorObj, layers) {
  container.innerHTML = '';
  const decomp = sectorObj?.decomposition;
  const forecast = sectorObj?.forecast;

  if (!decomp || !Array.isArray(decomp.iso_weeks) || decomp.iso_weeks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-card';
    empty.textContent = t('charts.noChartData');
    container.appendChild(empty);
    return;
  }

  const nHist = decomp.iso_weeks.length;
  const fcSeries = (forecast && Array.isArray(forecast.series)) ? forecast.series : [];
  const nFc = fcSeries.length;
  const totalPts = nHist + nFc;

  // Build unified index-scale arrays (expm1 maps log1p components back into visual index units)
  const histObserved = decomp.observed_index_0_100;
  const histTrend = decomp.trend.map((v) => Math.max(0, Math.expm1(v)));
  const histSeasonalCurve = decomp.trend.map((v, i) => Math.max(0, Math.expm1(v + (decomp.seasonal[i] || 0))));
  const histHolidayCurve = decomp.trend.map((v, i) => Math.max(0, Math.expm1(v + (decomp.holiday[i] || 0))));

  let yMaxRaw = 100;
  for (const v of histObserved) if (Number.isFinite(v)) yMaxRaw = Math.max(yMaxRaw, v);
  if (layers.trend) for (const v of histTrend) yMaxRaw = Math.max(yMaxRaw, v);
  if (layers.seasonal) for (const v of histSeasonalCurve) yMaxRaw = Math.max(yMaxRaw, v);
  if (layers.holiday) for (const v of histHolidayCurve) yMaxRaw = Math.max(yMaxRaw, v);
  if (nFc > 0 && layers.forecast) {
    for (const row of fcSeries) {
      if (layers.band95 && Number.isFinite(row.hi_95)) yMaxRaw = Math.max(yMaxRaw, row.hi_95);
      else if (layers.band80 && Number.isFinite(row.hi_80)) yMaxRaw = Math.max(yMaxRaw, row.hi_80);
      else if (Number.isFinite(row.point)) yMaxRaw = Math.max(yMaxRaw, row.point);
    }
  }
  const yMax = niceMax(yMaxRaw);

  const W = 820;
  const H = 320;
  const pad = { top: 20, right: 20, bottom: 38, left: 44 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const xOf = (idx) => pad.left + (totalPts > 1 ? (idx / (totalPts - 1)) * plotW : plotW / 2);
  const yOf = (val) => pad.top + plotH - (Math.max(0, Math.min(yMax, val)) / yMax) * plotH;

  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'chart-svg',
    role: 'img',
    'aria-label': t('charts.titles.decompForecast'),
  });

  // Gridlines & Y axis ticks
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const val = (yMax / ticks) * i;
    const y = yOf(val);
    svg.appendChild(el('line', {
      x1: pad.left, x2: W - pad.right, y1: y, y2: y,
      stroke: 'var(--chart-grid)', 'stroke-width': i === 0 ? 1.2 : 1,
    }));
    const lbl = el('text', {
      x: pad.left - 8, y: y + 4,
      'text-anchor': 'end', 'font-size': 10.5,
    }, String(Math.round(val)));
    svg.appendChild(lbl);
  }

  // Subtle forecast zone backdrop
  if (nFc > 0 && layers.forecast) {
    const fxStart = xOf(nHist - 1);
    svg.appendChild(el('rect', {
      x: fxStart, y: pad.top,
      width: Math.max(0, W - pad.right - fxStart),
      height: plotH,
      fill: 'var(--chart-band-95)',
      opacity: 0.45,
    }));
    svg.appendChild(el('line', {
      x1: fxStart, x2: fxStart, y1: pad.top, y2: pad.top + plotH,
      stroke: 'var(--border-strong)', 'stroke-width': 1, 'stroke-dasharray': '3,3',
    }));
  }

  // Historical peak = 100 marker
  if (layers.historicalPeak) {
    const py = yOf(100);
    svg.appendChild(el('line', {
      x1: pad.left, x2: W - pad.right, y1: py, y2: py,
      stroke: 'var(--chart-peak-100)', 'stroke-width': 1.2, 'stroke-dasharray': '5,4',
    }));
    svg.appendChild(el('text', {
      x: W - pad.right - 4, y: py - 5,
      'text-anchor': 'end', 'font-size': 9.5, 'font-weight': 700,
      style: 'fill: var(--chart-peak-100);',
    }, t('charts.layers.historicalPeak')));
  }

  // Conformal bands (95% then 80%)
  if (nFc > 0 && layers.forecast) {
    const lastHistIdx = nHist - 1;
    const anchorY = Number.isFinite(histObserved[lastHistIdx]) ? histObserved[lastHistIdx] : histTrend[lastHistIdx];
    const anchor = { x: xOf(lastHistIdx), y: yOf(anchorY) };

    if (layers.band95) {
      const up95 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.hi_95) }))];
      const lo95 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.lo_95) }))];
      svg.appendChild(el('path', { d: buildBandPath(up95, lo95), fill: 'var(--chart-band-95)' }));
    }
    if (layers.band80) {
      const up80 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.hi_80) }))];
      const lo80 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.lo_80) }))];
      svg.appendChild(el('path', { d: buildBandPath(up80, lo80), fill: 'var(--chart-band-80)' }));
    }
  }

  // Historical Observed
  if (layers.observed) {
    const pts = histObserved.map((v, i) => ({ x: xOf(i), y: Number.isFinite(v) ? yOf(v) : null }));
    svg.appendChild(el('path', {
      d: buildLinePath(pts),
      fill: 'none', stroke: 'var(--chart-observed)', 'stroke-width': 1.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: 0.78,
    }));
  }

  // Seasonal overlay (reconstructed around trend)
  if (layers.seasonal) {
    const pts = histSeasonalCurve.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
    svg.appendChild(el('path', {
      d: buildLinePath(pts),
      fill: 'none', stroke: 'var(--chart-seasonal)', 'stroke-width': 1.6, 'stroke-dasharray': '2,2',
    }));
  }

  // Holiday overlay (reconstructed around trend)
  if (layers.holiday) {
    const pts = histHolidayCurve.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
    svg.appendChild(el('path', {
      d: buildLinePath(pts),
      fill: 'none', stroke: 'var(--chart-holiday)', 'stroke-width': 1.6,
    }));
  }

  // Robust STL Trend
  if (layers.trend) {
    const pts = histTrend.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
    svg.appendChild(el('path', {
      d: buildLinePath(pts),
      fill: 'none', stroke: 'var(--chart-trend)', 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  }

  // Forecast Point Curve
  if (nFc > 0 && layers.forecast) {
    const lastHistIdx = nHist - 1;
    const anchorY = Number.isFinite(histObserved[lastHistIdx]) ? histObserved[lastHistIdx] : histTrend[lastHistIdx];
    const pts = [
      { x: xOf(lastHistIdx), y: yOf(anchorY) },
      ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.point) })),
    ];
    svg.appendChild(el('path', {
      d: buildLinePath(pts),
      fill: 'none', stroke: 'var(--chart-forecast)', 'stroke-width': 2.2, 'stroke-dasharray': '6,4',
    }));

    // Exceeds historical peak marker dots
    fcSeries.forEach((r, j) => {
      if (r.exceeds_historical_peak_flag) {
        svg.appendChild(el('circle', {
          cx: xOf(nHist + j), cy: yOf(r.point), r: 3.5,
          fill: 'var(--chart-peak-100)', stroke: 'var(--bg-surface)', 'stroke-width': 1.2,
        }));
      }
    });
  }

  // X axis labels (~6 evenly spaced dates)
  const labelSteps = Math.min(6, totalPts);
  for (let s = 0; s < labelSteps; s++) {
    const idx = Math.round((s / Math.max(1, labelSteps - 1)) * (totalPts - 1));
    const dateStr = idx < nHist ? decomp.week_start_dates[idx] : fcSeries[idx - nHist]?.week_start_date;
    const isoWk = idx < nHist ? decomp.iso_weeks[idx] : fcSeries[idx - nHist]?.iso_week;
    const shortLbl = dateStr ? dateStr.slice(0, 7) : isoWk;
    svg.appendChild(el('text', {
      x: xOf(idx), y: H - 14,
      'text-anchor': s === 0 ? 'start' : s === labelSteps - 1 ? 'end' : 'middle',
      'font-size': 10,
    }, shortLbl));
  }

  // Interactive Crosshair & Tooltip
  const crosshair = el('line', {
    x1: pad.left, x2: pad.left, y1: pad.top, y2: pad.top + plotH,
    stroke: 'var(--chart-crosshair)', 'stroke-width': 1.2, 'stroke-dasharray': '3,3',
    opacity: 0,
  });
  const focusDot = el('circle', {
    cx: pad.left, cy: pad.top, r: 4.5,
    fill: 'var(--chart-crosshair)', stroke: 'var(--bg-surface)', 'stroke-width': 1.8,
    opacity: 0,
  });
  svg.appendChild(crosshair);
  svg.appendChild(focusDot);

  // Invisible full-plot overlay for mouse hover + keyboard focusable scrubber
  const hitRect = el('rect', {
    x: pad.left, y: pad.top, width: plotW, height: plotH,
    fill: 'transparent', tabindex: 0,
    role: 'slider',
    'aria-label': t('charts.axes.week'),
    'aria-valuemin': 1,
    'aria-valuemax': totalPts,
    'aria-valuenow': totalPts,
    style: 'cursor: crosshair; outline: none;',
  });
  svg.appendChild(hitRect);

  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip';
  tooltip.setAttribute('role', 'status');
  tooltip.setAttribute('aria-live', 'polite');

  container.appendChild(svg);
  container.appendChild(tooltip);

  let activeIdx = -1;
  const showAtIndex = (idx) => {
    const clamped = Math.max(0, Math.min(totalPts - 1, idx));
    activeIdx = clamped;
    hitRect.setAttribute('aria-valuenow', String(clamped + 1));

    const sx = xOf(clamped);
    let sy = yOf(50);
    let html = '';

    if (clamped < nHist) {
      const obs = histObserved[clamped];
      const tr = decomp.trend[clamped];
      const se = decomp.seasonal[clamped];
      const ho = decomp.holiday[clamped];
      const re = decomp.residual[clamped];
      sy = yOf(Number.isFinite(obs) ? obs : histTrend[clamped]);

      html = `
        <div class="chart-tooltip-title">${esc(decomp.iso_weeks[clamped])} · ${esc(formatDateShort(decomp.week_start_dates[clamped]))}</div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.observed'))}</span><strong>${Number.isFinite(obs) ? formatNumber(obs, { maximumFractionDigits: 1 }) : '—'}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.trend'))}</span><strong>${formatNumber(histTrend[clamped], { maximumFractionDigits: 1 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.seasonal'))} (log1p)</span><strong>${se >= 0 ? '+' : ''}${formatNumber(se, { maximumFractionDigits: 3 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.holiday'))} (log1p)</span><strong>${ho >= 0 ? '+' : ''}${formatNumber(ho, { maximumFractionDigits: 3 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.residual'))} (log1p)</span><strong>${re >= 0 ? '+' : ''}${formatNumber(re, { maximumFractionDigits: 3 })}</strong></div>
      `;
    } else {
      const row = fcSeries[clamped - nHist];
      sy = yOf(row.point);
      html = `
        <div class="chart-tooltip-title">${esc(row.iso_week)} · ${esc(formatDateShort(row.week_start_date))}</div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.forecastPoint'))}</span><strong>${formatNumber(row.point, { maximumFractionDigits: 1 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.band80'))}</span><strong>${formatNumber(row.lo_80, { maximumFractionDigits: 1 })} – ${formatNumber(row.hi_80, { maximumFractionDigits: 1 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.band95'))}</span><strong>${formatNumber(row.lo_95, { maximumFractionDigits: 1 })} – ${formatNumber(row.hi_95, { maximumFractionDigits: 1 })}</strong></div>
        ${row.exceeds_historical_peak_flag ? `<div class="chart-tooltip-row"><strong style="color:var(--chart-peak-100);">${esc(t('charts.tooltips.exceedsPeak'))}</strong></div>` : ''}
      `;
    }

    crosshair.setAttribute('x1', sx.toFixed(1));
    crosshair.setAttribute('x2', sx.toFixed(1));
    crosshair.setAttribute('opacity', '1');
    focusDot.setAttribute('cx', sx.toFixed(1));
    focusDot.setAttribute('cy', sy.toFixed(1));
    focusDot.setAttribute('opacity', '1');

    tooltip.innerHTML = html;
    tooltip.classList.add('is-visible');

    const rect = svg.getBoundingClientRect();
    const scaleX = rect.width / W;
    const scaleY = rect.height / H;
    positionTooltip(container, tooltip, sx * scaleX, sy * scaleY);
  };

  const hide = () => {
    crosshair.setAttribute('opacity', '0');
    focusDot.setAttribute('opacity', '0');
    tooltip.classList.remove('is-visible');
  };

  hitRect.addEventListener('pointermove', (ev) => {
    const rect = svg.getBoundingClientRect();
    const svgX = ((ev.clientX - rect.left) / rect.width) * W;
    const ratio = Math.max(0, Math.min(1, (svgX - pad.left) / plotW));
    showAtIndex(Math.round(ratio * (totalPts - 1)));
  });
  hitRect.addEventListener('pointerleave', hide);
  hitRect.addEventListener('focus', () => showAtIndex(activeIdx >= 0 ? activeIdx : totalPts - 1));
  hitRect.addEventListener('blur', hide);
  hitRect.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      showAtIndex((activeIdx >= 0 ? activeIdx : totalPts - 1) - 1);
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      showAtIndex((activeIdx >= 0 ? activeIdx : 0) + 1);
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      showAtIndex(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      showAtIndex(totalPts - 1);
    } else if (ev.key === 'Escape') {
      hide();
    }
  });
}

function parseIsoWeekOffset(startStr, targetStr) {
  // Compute approximate week delta between YYYY-MM-DD dates using Monday starts
  const a = new Date(`${startStr}T00:00:00Z`);
  const b = new Date(`${targetStr}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return (b - a) / (7 * 86400000);
}

/**
 * 2. 52-Week Dynamic Action Windows Gantt Ribbon
 */
export function renderActionGantt(container, actionWindows) {
  container.innerHTML = '';
  const windows = actionWindows?.windows || [];
  if (!windows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-card';
    empty.textContent = t('windows.emptyEvergreen');
    container.appendChild(empty);
    return;
  }

  // Derive 52-week timeline bounds from horizon start date or earliest window
  let minDate = null;
  for (const w of windows) {
    if (w.date_start && (!minDate || w.date_start < minDate)) minDate = w.date_start;
  }
  const horizonStart = new Date(`${minDate}T00:00:00Z`);
  horizonStart.setUTCDate(horizonStart.getUTCDate() - 14);
  const startIso = horizonStart.toISOString().slice(0, 10);

  const ranks = [...new Set(windows.map((w) => w.peak_rank))].sort((a, b) => a - b);
  const W = 780;
  const rowH = 54;
  const pad = { top: 28, right: 20, bottom: 26, left: 108 };
  const H = pad.top + ranks.length * rowH + pad.bottom;
  const plotW = W - pad.left - pad.right;
  const totalWeeks = 54;
  const xOfWk = (wk) => pad.left + (Math.max(0, Math.min(totalWeeks, wk)) / totalWeeks) * plotW;

  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'gantt-svg',
    role: 'img',
    'aria-label': t('windows.ganttTitle'),
  });

  // Month/quarter vertical ticks across 52 weeks
  for (let w = 0; w <= 52; w += 4) {
    const x = xOfWk(w);
    const d = new Date(horizonStart.getTime() + w * 7 * 86400000);
    const lbl = d.toISOString().slice(0, 7);
    svg.appendChild(el('line', {
      x1: x, x2: x, y1: pad.top - 4, y2: H - pad.bottom,
      stroke: 'var(--chart-grid)', 'stroke-width': 1,
    }));
    if (w % 8 === 0 && w <= 48) {
      svg.appendChild(el('text', {
        x, y: pad.top - 10, 'text-anchor': 'middle', 'font-size': 10,
      }, lbl));
    }
  }

  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip';

  const typeClass = {
    launch_prep: 'prep',
    peak_surge: 'surge',
    cooldown_validation: 'cooldown',
  };

  ranks.forEach((rank, rIdx) => {
    const cy = pad.top + rIdx * rowH;
    svg.appendChild(el('text', {
      x: pad.left - 12, y: cy + rowH / 2 + 4,
      'text-anchor': 'end', 'font-size': 11, 'font-weight': 700,
    }, rank === 1 ? t('windows.primaryPeak') : t('windows.secondaryPeak')));

    svg.appendChild(el('rect', {
      x: pad.left, y: cy + 12, width: plotW, height: rowH - 24,
      rx: 6, fill: 'var(--bg-subtle)',
    }));

    const rowWins = windows.filter((w) => w.peak_rank === rank);
    rowWins.forEach((w) => {
      const sWk = parseIsoWeekOffset(startIso, w.date_start);
      const eWk = parseIsoWeekOffset(startIso, w.date_end) + 1;
      const x1 = xOfWk(sWk);
      const x2 = xOfWk(Math.max(sWk + 1.2, eWk));
      const cls = typeClass[w.window_type] || 'prep';

      const bar = el('rect', {
        x: x1, y: cy + 12, width: Math.max(12, x2 - x1), height: rowH - 24,
        rx: 5, class: `gantt-bar gantt-bar--${cls}`,
        tabindex: 0,
        role: 'button',
        'aria-label': `${tWindowType(w.window_type)}: ${w.iso_week_start} - ${w.iso_week_end}`,
      });

      const showTip = () => {
        const drivers = (w.driver_tags || []).map((d) => tHolidayTag(d)).join(', ');
        tooltip.innerHTML = `
          <div class="chart-tooltip-title">${esc(tWindowType(w.window_type))}</div>
          <div class="chart-tooltip-row"><span>${esc(t('windows.weekPrefix'))}</span><strong>${esc(w.iso_week_start)} – ${esc(w.iso_week_end)}</strong></div>
          <div class="chart-tooltip-row"><span>Date</span><strong>${esc(formatDateShort(w.date_start))} – ${esc(formatDateShort(w.date_end))}</strong></div>
          <div class="chart-tooltip-row"><span>${esc(t('windows.expectedLift'))}</span><strong>${formatPct(w.expected_lift_pct, 1, true)}</strong></div>
          <div class="chart-tooltip-row"><span>${esc(t('windows.confidenceLabel'))}</span><strong>${esc(t(`windows.confidence.${w.window_confidence_label}`))} (${formatNumber(w.window_confidence_score, { maximumFractionDigits: 2 })})</strong></div>
          ${drivers ? `<div class="chart-tooltip-row"><span>${esc(t('windows.drivers'))}</span><strong>${esc(drivers)}</strong></div>` : ''}
        `;
        tooltip.classList.add('is-visible');
        const svgRect = svg.getBoundingClientRect();
        const scaleX = svgRect.width / W;
        const scaleY = svgRect.height / H;
        positionTooltip(container, tooltip, ((x1 + x2) / 2) * scaleX, (cy + 12) * scaleY);
      };
      const hideTip = () => tooltip.classList.remove('is-visible');

      bar.addEventListener('pointerenter', showTip);
      bar.addEventListener('pointerleave', hideTip);
      bar.addEventListener('focus', showTip);
      bar.addEventListener('blur', hideTip);

      svg.appendChild(bar);
    });
  });

  const scrollWrap = document.createElement('div');
  scrollWrap.className = 'gantt-scroll';
  scrollWrap.appendChild(svg);

  container.style.position = 'relative';
  container.appendChild(scrollWrap);
  container.appendChild(tooltip);
}

/**
 * 3. CCF Lag Profile Bar Chart (k in [-8, +8]) inside Lead-Lag drawer
 */
export function renderCcfBarChart(container, pair) {
  container.innerHTML = '';
  const profile = pair?.lag_profile || [];
  if (!profile.length) {
    container.textContent = t('charts.noChartData');
    return;
  }

  const maxAbs = Math.max(0.25, ...profile.map((p) => Math.abs(p.ccf || 0)));
  const W = 440;
  const H = 190;
  const pad = { top: 18, right: 16, bottom: 30, left: 38 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const zeroY = pad.top + plotH / 2;

  const yOf = (v) => zeroY - (v / maxAbs) * (plotH / 2 - 6);
  const bandW = plotW / profile.length;
  const barW = Math.max(8, bandW * 0.68);

  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'chart-svg',
    role: 'img',
    'aria-label': t('charts.titles.leadLagProfile'),
  });

  // Zero line & +/- 0.15 threshold guides
  svg.appendChild(el('line', {
    x1: pad.left, x2: W - pad.right, y1: zeroY, y2: zeroY,
    stroke: 'var(--border-strong)', 'stroke-width': 1.2,
  }));
  for (const ref of [0.15, -0.15]) {
    if (Math.abs(ref) <= maxAbs) {
      svg.appendChild(el('line', {
        x1: pad.left, x2: W - pad.right, y1: yOf(ref), y2: yOf(ref),
        stroke: 'var(--chart-grid)', 'stroke-width': 1, 'stroke-dasharray': '3,3',
      }));
    }
  }

  svg.appendChild(el('text', { x: pad.left - 6, y: pad.top + 8, 'text-anchor': 'end', 'font-size': 9.5 }, `+${maxAbs.toFixed(2)}`));
  svg.appendChild(el('text', { x: pad.left - 6, y: zeroY + 3, 'text-anchor': 'end', 'font-size': 9.5 }, '0'));
  svg.appendChild(el('text', { x: pad.left - 6, y: pad.top + plotH - 2, 'text-anchor': 'end', 'font-size': 9.5 }, `-${maxAbs.toFixed(2)}`));

  profile.forEach((pt, idx) => {
    const cx = pad.left + idx * bandW + bandW / 2;
    const x = cx - barW / 2;
    const yVal = yOf(pt.ccf || 0);
    const barY = Math.min(zeroY, yVal);
    const barH = Math.max(1.5, Math.abs(zeroY - yVal));
    const isSig = Number.isFinite(pt.q_value_bh) && pt.q_value_bh < 0.05 && Math.abs(pt.ccf || 0) >= 0.15;
    const fill = pt.ccf >= 0 ? 'var(--chart-lead-pos)' : 'var(--chart-lead-neg)';

    const rect = el('rect', {
      x, y: barY, width: barW, height: barH, rx: 2,
      fill,
      stroke: isSig ? 'var(--chart-fdr-ring)' : 'none',
      'stroke-width': isSig ? 1.8 : 0,
    });
    const title = el('title', {}, `k=${pt.lag >= 0 ? '+' : ''}${pt.lag}w | CCF=${formatNumber(pt.ccf, { maximumFractionDigits: 3 })} | q=${formatNumber(pt.q_value_bh, { maximumFractionDigits: 3 })}`);
    rect.appendChild(title);
    svg.appendChild(rect);

    if (pt.lag % 2 === 0) {
      svg.appendChild(el('text', {
        x: cx, y: H - 10, 'text-anchor': 'middle', 'font-size': 9.5,
      }, `${pt.lag > 0 ? '+' : ''}${pt.lag}`));
    }
  });

  container.appendChild(svg);
}

/**
 * 4. Horizontal Bar Comparator (used for World Bank WDI & UN Comtrade)
 */
export function buildCompareBarsHtml(items, { valueFormatter, fillClass = 'bar-fill--export', maxVal = null } = {}) {
  const valid = items.filter((it) => it.value !== null && it.value !== undefined && Number.isFinite(Number(it.value)));
  const max = maxVal ?? Math.max(1e-9, ...valid.map((it) => Math.abs(Number(it.value))));

  return `
    <div class="bar-compare-list">
      ${items.map((it) => {
        const hasVal = it.value !== null && it.value !== undefined && Number.isFinite(Number(it.value));
        const pct = hasVal ? Math.max(2, Math.min(100, (Math.abs(Number(it.value)) / max) * 100)) : 0;
        const formatted = hasVal
          ? (valueFormatter ? valueFormatter(Number(it.value), it) : formatNumber(it.value))
          : '—';
        return `
          <div class="bar-compare-row">
            <span class="country-iso" title="${esc(it.title || it.code)}">${esc(it.code)}</span>
            <div>
              <div class="bar-track" aria-hidden="true">
                <div class="bar-fill ${fillClass}" style="width:${pct.toFixed(1)}%;"></div>
              </div>
              ${it.sub ? `<div class="lag-note">${esc(it.sub)}</div>` : ''}
            </div>
            <strong style="white-space:nowrap;">${esc(formatted)}</strong>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function formatMacroValue(key, val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  if (key === 'population') return formatNumber(val, { notation: 'compact', maximumFractionDigits: 2 });
  if (key === 'gdp_per_capita_usd' || key === 'household_consumption_usd') return formatCompactUsd(val);
  if (key === 'internet_users_pct') return formatPct(val, 1);
  return formatNumber(val);
}
