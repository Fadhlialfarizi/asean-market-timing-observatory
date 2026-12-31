/**
 * Bklit UI-inspired interactive SVG Chart Engine (zero external deps).
 * Features:
 * - Fritsch–Carlson monotone cubic spline paths (zero overshoot)
 * - Soft vertical SVG <linearGradient> area fills fading to 0%
 * - Live Scrubbing Header Readout (big tabular-nums value, week, date & delta)
 * - Time-Range filtering ('1y' | '3y' | '5y') keeping full forecast visible
 * - Magnetic vertical crosshair + halo focus dot + floating popover
 * - Hover-dimming legend API (`data-series` opacity dimming to 0.2)
 * - Colors resolved dynamically from Tidewell CSS tokens (`var(--chart-*)`)
 */

import { t, tHolidayTag, tWindowType, formatNumber, formatPct, formatCompactUsd, formatDateShort } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
let gradientSeq = 0;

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

/**
 * Fritsch–Carlson monotone cubic interpolation path (zero overshoot).
 * Splits cleanly across null/NaN gaps.
 */
function buildMonotoneSplinePath(pts) {
  const segments = [];
  let cur = [];
  for (const pt of pts) {
    if (pt.y === null || pt.y === undefined || !Number.isFinite(pt.y)) {
      if (cur.length) {
        segments.push(cur);
        cur = [];
      }
    } else {
      cur.push(pt);
    }
  }
  if (cur.length) segments.push(cur);

  return segments.map((seg) => {
    const n = seg.length;
    if (n === 1) return `M${seg[0].x.toFixed(1)},${seg[0].y.toFixed(1)}`;
    if (n === 2) return `M${seg[0].x.toFixed(1)},${seg[0].y.toFixed(1)} L${seg[1].x.toFixed(1)},${seg[1].y.toFixed(1)}`;

    const dx = new Array(n - 1);
    const dy = new Array(n - 1);
    const m = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      dx[i] = Math.max(1e-6, seg[i + 1].x - seg[i].x);
      dy[i] = seg[i + 1].y - seg[i].y;
      m[i] = dy[i] / dx[i];
    }

    const tang = new Array(n);
    tang[0] = m[0];
    tang[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++) {
      tang[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    }

    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(m[i]) < 1e-9) {
        tang[i] = 0;
        tang[i + 1] = 0;
      } else {
        const a = tang[i] / m[i];
        const b = tang[i + 1] / m[i];
        const h = Math.hypot(a, b);
        if (h > 3) {
          const s = 3 / h;
          tang[i] = s * a * m[i];
          tang[i + 1] = s * b * m[i];
        }
      }
    }

    let d = `M${seg[0].x.toFixed(1)},${seg[0].y.toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i] / 3;
      const c1x = seg[i].x + h;
      const c1y = seg[i].y + tang[i] * h;
      const c2x = seg[i + 1].x - h;
      const c2y = seg[i + 1].y - tang[i + 1] * h;
      d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${seg[i + 1].x.toFixed(1)},${seg[i + 1].y.toFixed(1)}`;
    }
    return d;
  }).join(' ');
}

function buildAreaFromSpline(pts, baseY) {
  const valid = pts.filter((p) => p.y !== null && p.y !== undefined && Number.isFinite(p.y));
  if (valid.length < 2) return '';
  const line = buildMonotoneSplinePath(valid);
  const last = valid[valid.length - 1];
  const first = valid[0];
  return `${line} L${last.x.toFixed(1)},${baseY.toFixed(1)} L${first.x.toFixed(1)},${baseY.toFixed(1)} Z`;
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
  const top = Math.max(6, Math.min(stageRect.height - th - 6, pxY - 24));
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
 * 1. Bklit UI-style STL + Moving Holiday + 26w Conformal Forecast Chart.
 * Supports optional `range` ('1y' | '3y' | '5y') and `readoutHost` element
 * for live scrubbing header readout.
 */
export function renderDecompForecastChart(container, sectorObj, layers, opts = {}) {
  container.innerHTML = '';
  const { range = '5y', readoutHost = null } = opts;
  const decomp = sectorObj?.decomposition;
  const forecast = sectorObj?.forecast;

  if (!decomp || !Array.isArray(decomp.iso_weeks) || decomp.iso_weeks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-card';
    empty.textContent = t('charts.noChartData');
    container.appendChild(empty);
    return;
  }

  const fullN = decomp.iso_weeks.length;
  const keepWeeks = range === '1y' ? 52 : range === '3y' ? 156 : fullN;
  const startIdx = Math.max(0, fullN - keepWeeks);

  const isoWeeks = decomp.iso_weeks.slice(startIdx);
  const weekDates = decomp.week_start_dates.slice(startIdx);
  const histObserved = decomp.observed_index_0_100.slice(startIdx);
  const rawTrend = decomp.trend.slice(startIdx);
  const rawSeasonal = decomp.seasonal.slice(startIdx);
  const rawHoliday = decomp.holiday.slice(startIdx);
  const rawResidual = decomp.residual.slice(startIdx);

  const nHist = isoWeeks.length;
  const fcSeries = (forecast && Array.isArray(forecast.series)) ? forecast.series : [];
  const nFc = fcSeries.length;
  const totalPts = nHist + nFc;

  const histTrend = rawTrend.map((v) => Math.max(0, Math.expm1(v)));
  const histSeasonalCurve = rawTrend.map((v, i) => Math.max(0, Math.expm1(v + (rawSeasonal[i] || 0))));
  const histHolidayCurve = rawTrend.map((v, i) => Math.max(0, Math.expm1(v + (rawHoliday[i] || 0))));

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
  const H = 330;
  const pad = { top: 20, right: 20, bottom: 38, left: 44 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const baseY = pad.top + plotH;

  const xOf = (idx) => pad.left + (totalPts > 1 ? (idx / (totalPts - 1)) * plotW : plotW / 2);
  const yOf = (val) => pad.top + plotH - (Math.max(0, Math.min(yMax, val)) / yMax) * plotH;

  const uid = ++gradientSeq;
  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'chart-svg bklit-chart-svg',
    role: 'img',
    'aria-label': t('charts.titles.decompForecast'),
  });

  // Soft vertical linearGradient area defs (Bklit UI aesthetic)
  const defs = el('defs');
  const obsGrad = el('linearGradient', { id: `bklit-obs-${uid}`, x1: '0', y1: '0', x2: '0', y2: '1' });
  obsGrad.appendChild(el('stop', { offset: '0%', 'stop-color': 'var(--chart-observed)', 'stop-opacity': '0.16' }));
  obsGrad.appendChild(el('stop', { offset: '100%', 'stop-color': 'var(--chart-observed)', 'stop-opacity': '0' }));
  defs.appendChild(obsGrad);

  const trendGrad = el('linearGradient', { id: `bklit-trend-${uid}`, x1: '0', y1: '0', x2: '0', y2: '1' });
  trendGrad.appendChild(el('stop', { offset: '0%', 'stop-color': 'var(--chart-trend)', 'stop-opacity': '0.18' }));
  trendGrad.appendChild(el('stop', { offset: '100%', 'stop-color': 'var(--chart-trend)', 'stop-opacity': '0' }));
  defs.appendChild(trendGrad);
  svg.appendChild(defs);

  // Subtle horizontal gridlines
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const val = (yMax / ticks) * i;
    const y = yOf(val);
    svg.appendChild(el('line', {
      x1: pad.left, x2: W - pad.right, y1: y, y2: y,
      stroke: 'var(--chart-grid)', 'stroke-width': i === 0 ? 1.2 : 1,
    }));
    svg.appendChild(el('text', {
      x: pad.left - 8, y: y + 4, 'text-anchor': 'end', 'font-size': 10.5,
    }, String(Math.round(val))));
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
      x1: fxStart, x2: fxStart, y1: pad.top, y2: baseY,
      stroke: 'var(--border-strong)', 'stroke-width': 1, 'stroke-dasharray': '3,3',
    }));
  }

  // Historical peak = 100 marker
  if (layers.historicalPeak) {
    const py = yOf(100);
    svg.appendChild(el('line', {
      x1: pad.left, x2: W - pad.right, y1: py, y2: py,
      stroke: 'var(--chart-peak-100)', 'stroke-width': 1.1, 'stroke-dasharray': '5,4',
    }));
    svg.appendChild(el('text', {
      x: W - pad.right - 4, y: py - 5,
      'text-anchor': 'end', 'font-size': 9.5, 'font-weight': 600,
      style: 'fill: var(--chart-peak-100);',
    }, t('charts.layers.historicalPeak')));
  }

  // Conformal bands
  if (nFc > 0 && layers.forecast) {
    const lastHistIdx = nHist - 1;
    const anchorY = Number.isFinite(histObserved[lastHistIdx]) ? histObserved[lastHistIdx] : histTrend[lastHistIdx];
    const anchor = { x: xOf(lastHistIdx), y: yOf(anchorY) };

    if (layers.band95) {
      const up95 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.hi_95) }))];
      const lo95 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.lo_95) }))];
      svg.appendChild(el('path', {
        d: buildBandPath(up95, lo95),
        fill: 'var(--chart-band-95)',
        class: 'bklit-series',
        'data-series': 'band95',
      }));
    }
    if (layers.band80) {
      const up80 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.hi_80) }))];
      const lo80 = [anchor, ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.lo_80) }))];
      svg.appendChild(el('path', {
        d: buildBandPath(up80, lo80),
        fill: 'var(--chart-band-80)',
        class: 'bklit-series',
        'data-series': 'band80',
      }));
    }
  }

  // Historical Observed (monotone spline + fading vertical gradient area)
  if (layers.observed) {
    const pts = histObserved.map((v, i) => ({ x: xOf(i), y: Number.isFinite(v) ? yOf(v) : null }));
    const gObs = el('g', { class: 'bklit-series', 'data-series': 'observed' });
    gObs.appendChild(el('path', { d: buildAreaFromSpline(pts, baseY), fill: `url(#bklit-obs-${uid})` }));
    gObs.appendChild(el('path', {
      d: buildMonotoneSplinePath(pts),
      fill: 'none', stroke: 'var(--chart-observed)', 'stroke-width': 1.5,
      'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: 0.85,
      class: 'bklit-draw-path',
    }));
    svg.appendChild(gObs);
  }

  // Seasonal overlay (smooth monotone spline)
  if (layers.seasonal) {
    const pts = histSeasonalCurve.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
    svg.appendChild(el('path', {
      d: buildMonotoneSplinePath(pts),
      fill: 'none', stroke: 'var(--chart-seasonal)', 'stroke-width': 1.7, 'stroke-dasharray': '3,3',
      class: 'bklit-series bklit-draw-path', 'data-series': 'seasonal',
    }));
  }

  // Holiday overlay
  if (layers.holiday) {
    const pts = histHolidayCurve.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
    svg.appendChild(el('path', {
      d: buildMonotoneSplinePath(pts),
      fill: 'none', stroke: 'var(--chart-holiday)', 'stroke-width': 1.7,
      class: 'bklit-series bklit-draw-path', 'data-series': 'holiday',
    }));
  }

  // Robust STL Trend (smooth monotone spline + subtle gradient wash)
  if (layers.trend) {
    const pts = histTrend.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
    const gTrend = el('g', { class: 'bklit-series', 'data-series': 'trend' });
    gTrend.appendChild(el('path', { d: buildAreaFromSpline(pts, baseY), fill: `url(#bklit-trend-${uid})` }));
    gTrend.appendChild(el('path', {
      d: buildMonotoneSplinePath(pts),
      fill: 'none', stroke: 'var(--chart-trend)', 'stroke-width': 2.5,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      class: 'bklit-draw-path',
    }));
    svg.appendChild(gTrend);
  }

  // Forecast monotone curve
  if (nFc > 0 && layers.forecast) {
    const lastHistIdx = nHist - 1;
    const anchorY = Number.isFinite(histObserved[lastHistIdx]) ? histObserved[lastHistIdx] : histTrend[lastHistIdx];
    const pts = [
      { x: xOf(lastHistIdx), y: yOf(anchorY) },
      ...fcSeries.map((r, j) => ({ x: xOf(nHist + j), y: yOf(r.point) })),
    ];
    const gFc = el('g', { class: 'bklit-series', 'data-series': 'forecast' });
    gFc.appendChild(el('path', {
      d: buildMonotoneSplinePath(pts),
      fill: 'none', stroke: 'var(--chart-forecast)', 'stroke-width': 2.2, 'stroke-dasharray': '6,4',
      class: 'bklit-draw-path',
    }));
    fcSeries.forEach((r, j) => {
      if (r.exceeds_historical_peak_flag) {
        gFc.appendChild(el('circle', {
          cx: xOf(nHist + j), cy: yOf(r.point), r: 3.5,
          fill: 'var(--chart-peak-100)', stroke: 'var(--bg-surface)', 'stroke-width': 1.2,
        }));
      }
    });
    svg.appendChild(gFc);
  }

  // X-axis date labels
  const labelSteps = Math.min(6, totalPts);
  for (let s = 0; s < labelSteps; s++) {
    const idx = Math.round((s / Math.max(1, labelSteps - 1)) * (totalPts - 1));
    const dateStr = idx < nHist ? weekDates[idx] : fcSeries[idx - nHist]?.week_start_date;
    const isoWk = idx < nHist ? isoWeeks[idx] : fcSeries[idx - nHist]?.iso_week;
    const shortLbl = dateStr ? dateStr.slice(0, 7) : isoWk;
    svg.appendChild(el('text', {
      x: xOf(idx), y: H - 14,
      'text-anchor': s === 0 ? 'start' : s === labelSteps - 1 ? 'end' : 'middle',
      'font-size': 10,
    }, shortLbl));
  }

  // Magnetic Vertical Crosshair + Halo Focus Ring
  const crosshair = el('line', {
    x1: pad.left, x2: pad.left, y1: pad.top, y2: baseY,
    class: 'bklit-crosshair', opacity: 0,
  });
  const focusHalo = el('circle', {
    cx: pad.left, cy: pad.top, r: 9,
    class: 'bklit-focus-halo', opacity: 0,
  });
  const focusDot = el('circle', {
    cx: pad.left, cy: pad.top, r: 4.5,
    fill: 'var(--chart-crosshair)', stroke: 'var(--bg-surface)', 'stroke-width': 2,
    opacity: 0,
  });
  svg.appendChild(crosshair);
  svg.appendChild(focusHalo);
  svg.appendChild(focusDot);

  // Accessible scrubber overlay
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
  tooltip.className = 'chart-tooltip bklit-tooltip';
  tooltip.setAttribute('role', 'status');
  tooltip.setAttribute('aria-live', 'polite');

  container.appendChild(svg);
  container.appendChild(tooltip);

  // Baseline value for delta calculation in live header readout
  const baselineVal = histTrend[0] || histObserved.find(Number.isFinite) || 1;
  const renderReadout = (idx) => {
    if (!readoutHost) return;
    const isHist = idx < nHist;
    const val = isHist
      ? (Number.isFinite(histObserved[idx]) ? histObserved[idx] : histTrend[idx])
      : fcSeries[idx - nHist]?.point;
    const isoWk = isHist ? isoWeeks[idx] : fcSeries[idx - nHist]?.iso_week;
    const dateStr = isHist ? weekDates[idx] : fcSeries[idx - nHist]?.week_start_date;
    const deltaPct = baselineVal > 0 && Number.isFinite(val) ? ((val - baselineVal) / baselineVal) * 100 : null;
    const deltaCls = deltaPct === null ? 'bklit-readout-delta--flat' : deltaPct >= 0 ? 'bklit-readout-delta--up' : 'bklit-readout-delta--down';
    readoutHost.innerHTML = `
      <span class="bklit-readout-val">${Number.isFinite(val) ? formatNumber(val, { maximumFractionDigits: 1 }) : '—'}</span>
      <span class="bklit-readout-meta">${esc(isoWk || '')} · ${esc(formatDateShort(dateStr || ''))}${deltaPct !== null ? ` · <span class="${deltaCls}">${formatPct(deltaPct, 1, true)}</span>` : ''}</span>
    `;
  };

  // Initialize live readout to latest observed week
  renderReadout(nHist - 1);

  let activeIdx = -1;
  const showAtIndex = (idx) => {
    const clamped = Math.max(0, Math.min(totalPts - 1, idx));
    activeIdx = clamped;
    hitRect.setAttribute('aria-valuenow', String(clamped + 1));
    renderReadout(clamped);

    const sx = xOf(clamped);
    let sy = yOf(50);
    let html = '';

    if (clamped < nHist) {
      const obs = histObserved[clamped];
      const se = rawSeasonal[clamped];
      const ho = rawHoliday[clamped];
      const re = rawResidual[clamped];
      sy = yOf(Number.isFinite(obs) ? obs : histTrend[clamped]);
      html = `
        <div class="chart-tooltip-title">${esc(isoWeeks[clamped])} · ${esc(formatDateShort(weekDates[clamped]))}</div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.observed'))}</span><strong>${Number.isFinite(obs) ? formatNumber(obs, { maximumFractionDigits: 1 }) : '—'}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.trend'))}</span><strong>${formatNumber(histTrend[clamped], { maximumFractionDigits: 1 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.seasonal'))}</span><strong>${se >= 0 ? '+' : ''}${formatNumber(se, { maximumFractionDigits: 3 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.holiday'))}</span><strong>${ho >= 0 ? '+' : ''}${formatNumber(ho, { maximumFractionDigits: 3 })}</strong></div>
        <div class="chart-tooltip-row"><span>${esc(t('charts.tooltips.residual'))}</span><strong>${re >= 0 ? '+' : ''}${formatNumber(re, { maximumFractionDigits: 3 })}</strong></div>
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
    focusHalo.setAttribute('cx', sx.toFixed(1));
    focusHalo.setAttribute('cy', sy.toFixed(1));
    focusHalo.setAttribute('opacity', '1');
    focusDot.setAttribute('cx', sx.toFixed(1));
    focusDot.setAttribute('cy', sy.toFixed(1));
    focusDot.setAttribute('opacity', '1');

    tooltip.innerHTML = html;
    tooltip.classList.add('is-visible');

    const rect = svg.getBoundingClientRect();
    positionTooltip(container, tooltip, sx * (rect.width / W), sy * (rect.height / H));
  };

  const hide = () => {
    crosshair.setAttribute('opacity', '0');
    focusHalo.setAttribute('opacity', '0');
    focusDot.setAttribute('opacity', '0');
    tooltip.classList.remove('is-visible');
    renderReadout(nHist - 1);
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
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); showAtIndex((activeIdx >= 0 ? activeIdx : totalPts - 1) - 1); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); showAtIndex((activeIdx >= 0 ? activeIdx : 0) + 1); }
    else if (ev.key === 'Home') { ev.preventDefault(); showAtIndex(0); }
    else if (ev.key === 'End') { ev.preventDefault(); showAtIndex(totalPts - 1); }
    else if (ev.key === 'Escape') { hide(); }
  });
}

/**
 * Interactive Hover-Dimming Legend Helper (Bklit UI pattern).
 */
export function bindLegendHoverDimming(legendHost, chartHost) {
  if (!legendHost || !chartHost) return;
  const setHover = (layerKey) => {
    const seriesEls = chartHost.querySelectorAll('.bklit-series');
    seriesEls.forEach((node) => {
      if (!layerKey) {
        node.classList.remove('is-dimmed');
      } else {
        const match = node.getAttribute('data-series') === layerKey;
        node.classList.toggle('is-dimmed', !match);
      }
    });
  };
  legendHost.addEventListener('pointerover', (ev) => {
    const chip = ev.target.closest('[data-layer]');
    if (!chip) return;
    setHover(chip.getAttribute('data-layer'));
  });
  legendHost.addEventListener('pointerout', () => setHover(null));
}

/**
 * 2. Legacy 52-week Action Gantt wrapper (delegated to kibo-gantt.js in views.js)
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
  const elNote = document.createElement('div');
  elNote.className = 'empty-card';
  elNote.textContent = `${windows.length} ${t('windows.sectionTitle')}`;
  container.appendChild(elNote);
}

/**
 * 3. CCF Lag Profile Bar Chart (k in [-8, +8])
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
      x, y: barY, width: barW, height: barH, rx: 3,
      fill,
      stroke: isSig ? 'var(--chart-fdr-ring)' : 'none',
      'stroke-width': isSig ? 1.8 : 0,
    });
    rect.appendChild(el('title', {}, `k=${pt.lag >= 0 ? '+' : ''}${pt.lag}w | CCF=${formatNumber(pt.ccf, { maximumFractionDigits: 3 })} | q=${formatNumber(pt.q_value_bh, { maximumFractionDigits: 3 })}`));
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
 * 4. Horizontal Bar Comparator (World Bank WDI & UN Comtrade)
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
