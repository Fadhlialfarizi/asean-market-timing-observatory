/**
 * Interactive ASEAN 11-Country Vector Map (mapcn pattern, zero external deps).
 * Composable Vanilla structure: MapCanvas, floating MapControls (+/-/Reset),
 * simplified geographic polygons (92°E-142°E, 12°S-29°N), cluster Bézier arcs,
 * Tier 1/2 MapMarker pins, hover MarkerTooltip, and click MarkerPopup.
 */

import { t, tCountry, formatNumber } from './i18n.js';
import { formatMacroValue } from './charts.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Viewport bounds covering all 11 ASEAN nations including Timor-Leste & Papua
const LON_MIN = 91.5;
const LON_MAX = 142.0;
const LAT_MIN = -11.8;
const LAT_MAX = 29.0;
const BASE_W = 860;
const BASE_H = 560;

// Gentle equirectangular-cos projection centered near 8°N
const COS_LAT = Math.cos((8 * Math.PI) / 180);

function proj(lon, lat) {
  const lonSpan = (LON_MAX - LON_MIN) * COS_LAT;
  const latSpan = LAT_MAX - LAT_MIN;
  const scale = Math.min((BASE_W - 24) / lonSpan, (BASE_H - 24) / latSpan);
  const usedW = lonSpan * scale;
  const usedH = latSpan * scale;
  const ox = (BASE_W - usedW) / 2;
  const oy = (BASE_H - usedH) / 2;
  const x = ox + (lon - LON_MIN) * COS_LAT * scale;
  const y = oy + (LAT_MAX - lat) * scale;
  return [x, y];
}

function ringToPath(coords) {
  return coords
    .map(([lon, lat], i) => {
      const [x, y] = proj(lon, lat);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ') + ' Z';
}

function multiPolyToPath(rings) {
  return rings.map(ringToPath).join(' ');
}

/**
 * Simplified recognizable silhouettes for all 11 ASEAN countries.
 * Each coordinate pair is [longitude, latitude].
 */
const COUNTRY_SHAPES = {
  MM: [[
    [92.3, 20.9], [94.2, 23.0], [96.5, 27.2], [97.8, 28.3], [98.9, 25.0],
    [99.9, 21.5], [98.9, 19.6], [97.8, 17.5], [98.6, 14.5], [99.4, 11.4],
    [98.6, 10.0], [98.1, 13.5], [97.0, 16.2], [95.0, 15.8], [94.3, 17.5],
    [93.2, 19.4],
  ]],
  LA: [[
    [100.1, 20.4], [101.8, 22.3], [103.5, 21.0], [104.9, 19.8], [106.5, 17.4],
    [107.6, 15.1], [106.1, 13.9], [105.5, 15.4], [104.2, 17.8], [102.3, 18.0],
    [100.9, 19.6],
  ]],
  TH: [[
    [97.9, 18.6], [99.9, 20.4], [101.5, 19.2], [102.9, 17.9], [104.8, 16.5],
    [105.5, 14.6], [102.9, 12.6], [100.6, 13.4], [99.9, 10.2], [100.8, 8.2],
    [101.9, 6.2], [100.2, 6.4], [99.2, 8.8], [98.5, 11.2], [99.0, 13.8],
    [98.2, 16.2],
  ]],
  VN: [[
    [102.2, 22.4], [105.2, 23.2], [108.0, 21.5], [106.6, 19.4], [108.2, 16.1],
    [109.3, 13.4], [108.9, 11.2], [106.6, 9.5], [105.0, 8.6], [104.5, 10.6],
    [106.1, 11.6], [107.4, 14.2], [106.0, 17.0], [104.6, 19.5], [103.0, 21.1],
  ]],
  KH: [[
    [102.5, 13.8], [105.0, 14.3], [107.5, 13.8], [106.4, 11.5], [104.8, 10.4],
    [103.1, 10.9], [102.5, 12.4],
  ]],
  MY: [
    // Peninsular Malaysia
    [[100.1, 6.6], [102.2, 6.2], [103.6, 3.8], [104.1, 1.4], [103.2, 1.4], [101.2, 3.1], [100.3, 5.2]],
    // Sarawak + Sabah (Borneo)
    [[109.6, 1.6], [111.5, 1.9], [113.5, 3.4], [115.6, 4.9], [116.8, 6.9], [118.9, 5.2], [118.0, 4.2], [115.8, 3.8], [114.4, 1.4], [111.4, 1.0]],
  ],
  SG: [[
    [103.58, 1.49], [104.04, 1.42], [104.02, 1.24], [103.62, 1.24],
  ]],
  BN: [[
    [114.1, 4.6], [115.1, 5.05], [115.35, 4.55], [114.6, 4.18],
  ]],
  PH: [
    // Luzon
    [[120.0, 18.4], [122.2, 18.3], [122.7, 15.8], [124.1, 13.2], [122.4, 13.6], [120.6, 14.1], [119.9, 16.0]],
    // Visayas
    [[122.0, 11.4], [124.8, 11.7], [125.6, 10.6], [123.5, 9.5], [121.8, 10.5]],
    // Mindanao
    [[122.3, 8.2], [126.2, 9.4], [126.5, 6.9], [125.1, 5.6], [123.1, 6.9]],
  ],
  ID: [
    // Sumatra
    [[95.3, 5.6], [98.7, 3.9], [102.2, 1.2], [105.7, -5.8], [103.6, -5.2], [99.6, -0.8], [96.0, 3.1]],
    // Java & Bali
    [[105.4, -6.2], [108.8, -6.7], [112.9, -7.4], [115.6, -8.4], [114.2, -8.8], [109.2, -7.7], [105.8, -6.9]],
    // Kalimantan
    [[109.0, 1.0], [111.5, 1.0], [114.8, 1.4], [116.2, 3.8], [117.8, 4.0], [118.9, 1.2], [116.2, -3.5], [111.6, -3.4], [109.4, -1.6]],
    // Sulawesi
    [[119.0, -5.4], [120.7, -3.0], [120.2, 0.9], [124.9, 1.4], [122.8, -1.4], [122.4, -4.4], [119.8, -5.6]],
    // Nusa Tenggara
    [[116.0, -8.5], [119.2, -8.6], [123.5, -8.4], [124.8, -9.3], [123.2, -10.2], [119.0, -9.2]],
    // Maluku + Papua
    [[127.8, -3.1], [130.6, -3.4], [130.6, -2.8], [128.0, -2.7]],
    [[132.5, -1.5], [136.0, -2.4], [140.9, -2.6], [140.9, -8.7], [137.4, -7.8], [133.2, -4.0]],
  ],
  TL: [[
    [124.95, -9.25], [125.9, -8.45], [127.3, -8.35], [127.0, -8.9], [125.4, -9.45],
  ]],
};

// Primary capital / marker pin coordinates [lon, lat]
const PIN_COORDS = {
  ID: [106.85, -6.2],
  MY: [101.69, 3.14],
  SG: [103.82, 1.35],
  TH: [100.5, 13.75],
  VN: [105.85, 21.03],
  PH: [120.98, 14.6],
  BN: [114.94, 4.9],
  KH: [104.92, 11.56],
  LA: [102.6, 17.97],
  MM: [96.17, 16.84],
  TL: [125.56, -8.56],
};

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildArcPath(ccA, ccB) {
  const a = PIN_COORDS[ccA];
  const b = PIN_COORDS[ccB];
  if (!a || !b) return '';
  const [x1, y1] = proj(a[0], a[1]);
  const [x2, y2] = proj(b[0], b[1]);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  // Gentle upward arc perpendicular to segment
  const lift = Math.min(48, dist * 0.22);
  const cx = mx - (dy / dist) * lift;
  const cy = my + (dx / dist) * lift - 10;
  return `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
}

/**
 * Mount interactive mapcn-style ASEAN 11-Country Map.
 * @param {HTMLElement} container
 * @param {object} opts { manifest, countriesData, crossCountry, selectedCountry, onExplore }
 */
export function renderAseanMap(container, opts = {}) {
  container.innerHTML = '';
  const {
    manifest = {},
    countriesData = {},
    crossCountry = null,
    selectedCountry = 'ID',
    onExplore = null,
  } = opts;

  const countriesMeta = manifest.countries || {};
  const totalSectors = manifest.counts?.sectors || 16;

  // Frame + pannable canvas wrapper
  const frame = document.createElement('div');
  frame.className = 'mapcn-frame';
  const canvas = document.createElement('div');
  canvas.className = 'mapcn-canvas';

  // Camera state (SVG viewBox pan/zoom)
  const cam = { zoom: 1, cx: BASE_W / 2, cy: BASE_H / 2 };
  const svg = el('svg', {
    viewBox: `0 0 ${BASE_W} ${BASE_H}`,
    class: 'mapcn-svg',
    role: 'region',
    'aria-label': t('overview.mapTitle', null, 'ASEAN Pulse Map'),
  });

  // Subtle decorative graticule lines for cartographic grounding
  const gratGroup = el('g', { class: 'mapcn-graticule', 'aria-hidden': 'true' });
  for (const lat of [-10, 0, 10, 20]) {
    const [x1, y1] = proj(LON_MIN, lat);
    const [x2, y2] = proj(LON_MAX, lat);
    gratGroup.appendChild(el('line', { x1, y1, x2, y2, class: 'mapcn-grid-line' }));
  }
  for (const lon of [100, 110, 120, 130, 140]) {
    const [x1, y1] = proj(lon, LAT_MIN);
    const [x2, y2] = proj(lon, LAT_MAX);
    gratGroup.appendChild(el('line', { x1, y1, x2, y2, class: 'mapcn-grid-line' }));
  }
  svg.appendChild(gratGroup);

  // Vector country polygons
  const landGroup = el('g', { class: 'mapcn-land-layer' });
  const polyByCode = new Map();
  for (const [iso2, rings] of Object.entries(COUNTRY_SHAPES)) {
    const meta = countriesMeta[iso2] || { tier: 2, fresh_series_count: 0 };
    const isT1 = meta.tier === 1;
    const pathEl = el('path', {
      d: multiPolyToPath(rings),
      class: `mapcn-country${isT1 ? '' : ' mapcn-country--tier2'}${iso2 === selectedCountry ? ' is-active' : ''}`,
      'data-iso2': iso2,
    });
    pathEl.addEventListener('click', () => openPopup(iso2));
    landGroup.appendChild(pathEl);
    polyByCode.set(iso2, pathEl);
  }
  svg.appendChild(landGroup);

  // Curved Bézier arcs connecting ID to cluster peers (if cross-country clusters loaded)
  const arcGroup = el('g', { class: 'mapcn-arc-layer', 'aria-hidden': 'true' });
  const aggCluster = crossCountry?.clustering?.country_aggregate;
  let idPeers = [];
  if (aggCluster?.cluster_status === 'ok' && Array.isArray(aggCluster.clusters)) {
    const idGroup = aggCluster.clusters.find((c) => (c.countries || c.members || []).includes('ID'));
    if (idGroup) {
      idPeers = (idGroup.countries || idGroup.members || []).filter((c) => c !== 'ID');
    }
    // Also connect other peers subtly to show ASEAN rhythm grouping
    for (const grp of aggCluster.clusters) {
      const members = grp.countries || grp.members || [];
      if (members.length < 2) continue;
      for (let i = 1; i < members.length; i++) {
        const d = buildArcPath(members[0], members[i]);
        if (!d) continue;
        const isIdArc = members[0] === 'ID' || members[i] === 'ID';
        arcGroup.appendChild(el('path', {
          d,
          class: `mapcn-arc${isIdArc ? ' mapcn-arc--primary' : ''}`,
        }));
      }
    }
  } else if (Object.keys(countriesMeta).length > 0) {
    // Subtle maritime trade reference arcs from ID to Tier 1 neighbors
    for (const peer of ['MY', 'SG', 'TH', 'VN']) {
      const d = buildArcPath('ID', peer);
      if (d) arcGroup.appendChild(el('path', { d, class: 'mapcn-arc mapcn-arc--subtle' }));
    }
  }
  svg.appendChild(arcGroup);

  // Capital / centroid markers (keyboard-focusable)
  const markerGroup = el('g', { class: 'mapcn-marker-layer' });
  const markerByCode = new Map();

  for (const [iso2, [lon, lat]] of Object.entries(PIN_COORDS)) {
    const [cx, cy] = proj(lon, lat);
    const meta = countriesMeta[iso2] || { tier: 2, fresh_series_count: 0 };
    const isT1 = meta.tier === 1;
    const hasData = (meta.fresh_series_count || 0) > 0;

    const g = el('g', {
      class: `mapcn-pin ${isT1 ? 'mapcn-pin--t1' : 'mapcn-pin--t2'}${hasData ? ' has-data' : ''}${iso2 === selectedCountry ? ' is-active' : ''}`,
      transform: `translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`,
      tabindex: '0',
      role: 'button',
      'aria-label': `${tCountry(iso2)} (${iso2})`,
      'data-iso2': iso2,
    });

    if (isT1 && hasData) {
      g.appendChild(el('circle', { r: 10.5, class: 'mapcn-pin-pulse' }));
    }
    g.appendChild(el('circle', { r: isT1 ? 5.5 : 4.5, class: 'mapcn-pin-dot' }));

    // Tiny readable ISO pill label
    const dy = iso2 === 'SG' ? 16 : iso2 === 'MY' ? -10 : iso2 === 'BN' ? -10 : iso2 === 'TL' ? 15 : -10;
    const dx = iso2 === 'SG' ? 14 : iso2 === 'ID' ? -2 : 0;
    g.appendChild(el('text', {
      x: dx, y: dy, 'text-anchor': 'middle', class: 'mapcn-pin-label',
    }, iso2));

    g.addEventListener('pointerenter', () => showTooltip(iso2));
    g.addEventListener('pointerleave', hideTooltip);
    g.addEventListener('focus', () => showTooltip(iso2));
    g.addEventListener('blur', hideTooltip);
    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openPopup(iso2);
    });
    g.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        openPopup(iso2);
      }
    });

    markerGroup.appendChild(g);
    markerByCode.set(iso2, g);
  }
  svg.appendChild(markerGroup);

  // Hover Tooltip
  const tooltip = document.createElement('div');
  tooltip.className = 'mapcn-tooltip';
  tooltip.setAttribute('aria-hidden', 'true');

  // Click Popup
  const popup = document.createElement('div');
  popup.className = 'mapcn-popup';
  popup.hidden = true;
  popup.setAttribute('role', 'dialog');

  // Floating MapControls (+ / - / Reset)
  const controls = document.createElement('div');
  controls.className = 'mapcn-controls';
  controls.innerHTML = `
    <button type="button" class="mapcn-ctrl-btn" data-map-ctrl="in" aria-label="${esc(t('controls.mapZoomIn', null, 'Zoom in'))}" title="${esc(t('controls.mapZoomIn', null, 'Zoom in'))}">+</button>
    <button type="button" class="mapcn-ctrl-btn" data-map-ctrl="out" aria-label="${esc(t('controls.mapZoomOut', null, 'Zoom out'))}" title="${esc(t('controls.mapZoomOut', null, 'Zoom out'))}">−</button>
    <button type="button" class="mapcn-ctrl-btn" data-map-ctrl="reset" aria-label="${esc(t('controls.mapReset', null, 'Reset map'))}" title="${esc(t('controls.mapReset', null, 'Reset map'))}">↺</button>
  `;

  // Legend pill bottom-left
  const legend = document.createElement('div');
  legend.className = 'mapcn-legend';
  legend.innerHTML = `
    <span class="mapcn-legend-item"><span class="mapcn-legend-dot mapcn-legend-dot--t1"></span>Tier 1</span>
    <span class="mapcn-legend-item"><span class="mapcn-legend-dot mapcn-legend-dot--t2"></span>Tier 2</span>
    ${idPeers.length ? `<span class="mapcn-legend-item"><span class="mapcn-legend-line"></span>${esc(t('controls.mapArcHint', null, 'Cluster peers'))}</span>` : ''}
  `;

  canvas.appendChild(svg);
  frame.appendChild(canvas);
  frame.appendChild(controls);
  frame.appendChild(legend);
  frame.appendChild(tooltip);
  frame.appendChild(popup);
  container.appendChild(frame);

  function applyCamera() {
    const w = BASE_W / cam.zoom;
    const h = BASE_H / cam.zoom;
    const halfW = w / 2;
    const halfH = h / 2;
    cam.cx = Math.max(halfW, Math.min(BASE_W - halfW, cam.cx));
    cam.cy = Math.max(halfH, Math.min(BASE_H - halfH, cam.cy));
    svg.setAttribute('viewBox', `${(cam.cx - halfW).toFixed(1)} ${(cam.cy - halfH).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
  }

  function setZoom(nextZoom) {
    cam.zoom = Math.max(1, Math.min(2.8, nextZoom));
    if (cam.zoom === 1) {
      cam.cx = BASE_W / 2;
      cam.cy = BASE_H / 2;
    }
    applyCamera();
  }

  function showTooltip(iso2) {
    if (!popup.hidden) return;
    const meta = countriesMeta[iso2] || { tier: 2, fresh_series_count: 0 };
    const [lon, lat] = PIN_COORDS[iso2];
    const [px, py] = proj(lon, lat);
    const rect = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    const sx = ((px - vb.x) / vb.width) * rect.width;
    const sy = ((py - vb.y) / vb.height) * rect.height;

    tooltip.innerHTML = `<strong>${esc(tCountry(iso2))}</strong> · <span>${meta.fresh_series_count}/${totalSectors}</span>`;
    tooltip.style.left = `${Math.max(12, Math.min(rect.width - 150, sx + 10))}px`;
    tooltip.style.top = `${Math.max(10, sy - 32)}px`;
    tooltip.classList.add('is-visible');
  }

  function hideTooltip() {
    tooltip.classList.remove('is-visible');
  }

  function openPopup(iso2) {
    hideTooltip();
    for (const [c, p] of polyByCode.entries()) p.classList.toggle('is-active', c === iso2);
    for (const [c, m] of markerByCode.entries()) m.classList.toggle('is-active', c === iso2);

    const meta = countriesMeta[iso2] || { tier: 2, fresh_series_count: 0 };
    const cObj = countriesData[iso2];
    const macro = cObj?.macro_latest;
    const isT1 = meta.tier === 1;

    popup.innerHTML = `
      <div class="mapcn-popup-head">
        <div>
          <span class="tier-pill ${isT1 ? 'tier-pill--t1' : 'tier-pill--t2'}">T${meta.tier}</span>
          <strong class="mapcn-popup-title">${esc(tCountry(iso2))}</strong>
        </div>
        <button type="button" class="mapcn-popup-close" aria-label="${esc(t('controls.close', null, 'Close'))}">×</button>
      </div>
      <div class="mapcn-popup-stats">
        <div class="mapcn-popup-stat"><span class="mapcn-popup-stat-label">${esc(t('controls.mapFetched', null, 'Active series'))}</span><strong class="mapcn-popup-stat-val">${formatNumber(meta.fresh_series_count)} / ${formatNumber(totalSectors)}</strong></div>
        ${macro ? `<div class="mapcn-popup-stat"><span class="mapcn-popup-stat-label">GDP/cap</span><strong class="mapcn-popup-stat-val">${formatMacroValue('gdp_per_capita_usd', macro.gdp_per_capita_usd?.value)}</strong></div>` : ''}
        ${macro ? `<div class="mapcn-popup-stat"><span class="mapcn-popup-stat-label">Pop.</span><strong class="mapcn-popup-stat-val">${formatMacroValue('population', macro.population?.value)}</strong></div>` : ''}
      </div>
      <button type="button" class="btn btn-primary mapcn-popup-cta" data-map-explore="${esc(iso2)}">${esc(t('controls.mapExploreCta', null, 'Explore'))} →</button>
    `;
    popup.hidden = false;

    popup.querySelector('.mapcn-popup-close')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      popup.hidden = true;
    });
    popup.querySelector('[data-map-explore]')?.addEventListener('click', () => {
      if (typeof onExplore === 'function') onExplore(iso2);
    });
  }

  // Controls
  controls.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-map-ctrl]');
    if (!btn) return;
    const act = btn.getAttribute('data-map-ctrl');
    if (act === 'in') setZoom(cam.zoom + 0.45);
    else if (act === 'out') setZoom(cam.zoom - 0.45);
    else if (act === 'reset') {
      cam.zoom = 1;
      cam.cx = BASE_W / 2;
      cam.cy = BASE_H / 2;
      applyCamera();
    }
  });

  // Smooth drag pan when zoomed
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  svg.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('.mapcn-pin')) return;
    dragging = true;
    canvas.classList.add('is-dragging');
    lastX = ev.clientX;
    lastY = ev.clientY;
    svg.setPointerCapture?.(ev.pointerId);
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!dragging || cam.zoom <= 1) return;
    const rect = svg.getBoundingClientRect();
    const dx = ((ev.clientX - lastX) / rect.width) * (BASE_W / cam.zoom);
    const dy = ((ev.clientY - lastY) / rect.height) * (BASE_H / cam.zoom);
    cam.cx -= dx;
    cam.cy -= dy;
    lastX = ev.clientX;
    lastY = ev.clientY;
    applyCamera();
  });
  svg.addEventListener('pointerup', () => { dragging = false; canvas.classList.remove('is-dragging'); });
  svg.addEventListener('pointercancel', () => { dragging = false; canvas.classList.remove('is-dragging'); });

  // Clicking empty sea dismisses popup
  svg.addEventListener('click', (ev) => {
    if (ev.target === svg || ev.target.classList.contains('mapcn-grid-line')) {
      popup.hidden = true;
    }
  });
}
