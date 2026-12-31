/**
 * Kibo UI Gantt / Roadmap Timeline (zero external deps, pure DOM + SVG markers).
 * Features:
 * - Sticky left lane sidebar (status dot, concise label, lift badge)
 * - Horizontally scrollable month grid with subtle week ticks
 * - Live 'Today' vertical needle + top pill badge
 * - Holiday milestone diamonds on header rail derived from real driver tags & dates
 * - Multi-item-per-row continuous lanes (Launch/Prep -> Peak Surge -> Cool-Down)
 * - Interactive hover/focus popover + optional click callback
 */

import { t, tWindowType, tHolidayTag, formatPct, formatDateShort } from './i18n.js';

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function dayMs(isoDate) {
  if (!isoDate) return NaN;
  const d = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  return d.getTime();
}

function typeMod(type) {
  if (type === 'peak_surge') return 'surge';
  if (type === 'cooldown_validation') return 'cooldown';
  return 'prep';
}

function shortDriverLabel(tag) {
  const map = {
    ramadan_pre: 'Ramadan',
    ramadan_early: 'Ramadan',
    ramadan_late_peak: 'Eid',
    eid_week: 'Eid',
    eid_post_trough: 'Eid',
    cny_pre_ramp: 'CNY',
    cny_peak_week: 'CNY/Tết',
    cny_post: 'CNY',
    songkran_pre: 'Songkran',
    songkran_peak: 'Songkran',
    songkran_post: 'Songkran',
    dd_0909: '9.9',
    dd_1010: '10.10',
    dd_1111: '11.11',
    dd_1212: '12.12',
    xmas_peak_dec: 'Natal',
    ber_ramp_sep_nov: 'Ber Mo',
  };
  return map[tag] || tHolidayTag(tag);
}

/**
 * Render Kibo UI Gantt Roadmap.
 * @param {HTMLElement} container
 * @param {object} opts {
 *   lanes: [{ id, label, sublabel, badge, statusMod, onClick?, items: [{ window_type, date_start, date_end, iso_week_start, iso_week_end, expected_lift_pct, driver_tags, window_confidence_score, window_confidence_label }] }],
 *   zoomMonths: 3 | 6 | 12,
 *   darkTheme?: boolean,
 *   emptyText?: string
 * }
 */
export function renderKiboGantt(container, opts = {}) {
  container.innerHTML = '';
  const { lanes = [], zoomMonths = 12, darkTheme = false, emptyText = null } = opts;

  const allItems = lanes.flatMap((l) => l.items || []).filter((it) => it.date_start && it.date_end);
  if (!lanes.length || !allItems.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-card';
    empty.textContent = emptyText || t('windows.emptyEvergreen');
    container.appendChild(empty);
    return;
  }

  // Timeline span covers earliest item minus 14d (or today minus 14d) across 12 months
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const minItemMs = Math.min(...allItems.map((it) => dayMs(it.date_start)).filter(Number.isFinite));
  const maxItemMs = Math.max(...allItems.map((it) => dayMs(it.date_end)).filter(Number.isFinite));

  const startMs = Math.min(minItemMs, todayUtc) - 14 * 86400000;
  const startDate = new Date(startMs);
  // Snap start to 1st of month for crisp month grid
  const gridStartMs = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1);
  const rawMonths = Math.ceil((maxItemMs - gridStartMs) / (30.44 * 86400000)) + 1;
  const totalMonths = Math.max(6, Math.min(14, rawMonths));

  const months = [];
  for (let i = 0; i < totalMonths; i++) {
    const d = new Date(gridStartMs);
    d.setUTCMonth(d.getUTCMonth() + i);
    const next = new Date(gridStartMs);
    next.setUTCMonth(next.getUTCMonth() + i + 1);
    months.push({
      label: new Intl.DateTimeFormat(document.documentElement.lang || 'id', { month: 'short', timeZone: 'UTC' }).format(d),
      year: d.getUTCFullYear(),
      startMs: d.getTime(),
      endMs: next.getTime(),
    });
  }
  const gridEndMs = months[months.length - 1].endMs;
  const spanMs = Math.max(1, gridEndMs - gridStartMs);

  // Zoom controls horizontal track width so 3M/6M zoom into wider month columns
  const pxPerMonth = zoomMonths === 3 ? 190 : zoomMonths === 6 ? 128 : 82;
  const trackW = totalMonths * pxPerMonth;

  const pctOf = (ms) => Math.max(0, Math.min(100, ((ms - gridStartMs) / spanMs) * 100));

  // Derive unique holiday milestone diamonds from real driver_tags on peak_surge windows
  const milestones = [];
  const seenKeys = new Set();
  for (const it of allItems) {
    if (it.window_type !== 'peak_surge' || !Array.isArray(it.driver_tags)) continue;
    const tag = it.driver_tags[0];
    if (!tag) continue;
    const midMs = (dayMs(it.date_start) + dayMs(it.date_end)) / 2;
    const key = `${shortDriverLabel(tag)}-${Math.round(midMs / (14 * 86400000))}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    milestones.push({
      label: shortDriverLabel(tag),
      pct: pctOf(midMs),
      dateLabel: formatDateShort(it.date_start),
    });
  }

  const root = document.createElement('div');
  root.className = `kibo-gantt${darkTheme ? ' kibo-gantt--dark' : ''}`;

  const scroll = document.createElement('div');
  scroll.className = 'kibo-gantt-viewport';

  const inner = document.createElement('div');
  inner.className = 'kibo-gantt-grid';
  inner.style.minWidth = `calc(var(--kibo-sidebar-w, 168px) + ${trackW}px)`;

  // Header Row
  const header = document.createElement('div');
  header.className = 'kibo-gantt-header-row';
  header.innerHTML = `
    <div class="kibo-gantt-corner">${esc(t('windows.horizonLabel', null, 'Timeline'))}</div>
    <div class="kibo-gantt-months" style="width:${trackW}px;">
      ${months.map((m) => {
        const wPct = ((m.endMs - m.startMs) / spanMs) * 100;
        return `<div class="kibo-gantt-month-cell" style="width:${wPct.toFixed(3)}%;"><span>${esc(m.label)}</span></div>`;
      }).join('')}
      ${milestones.slice(0, 6).map((ms) => `
        <span class="kibo-holiday-pin" style="left:${ms.pct.toFixed(2)}%;" title="${esc(ms.label)} · ${esc(ms.dateLabel)}"></span>
      `).join('')}
    </div>
  `;
  inner.appendChild(header);

  // Body Container with Today vertical needle overlay
  const body = document.createElement('div');
  body.className = 'kibo-gantt-body';

  const todayInRange = todayUtc >= gridStartMs && todayUtc <= gridEndMs;
  const todayPct = pctOf(todayUtc);

  // Popover tooltip
  const popover = document.createElement('div');
  popover.className = 'chart-tooltip kibo-popover';
  popover.setAttribute('role', 'status');

  lanes.forEach((lane) => {
    const row = document.createElement('div');
    row.className = 'kibo-gantt-lane';

    const side = document.createElement('div');
    side.className = 'kibo-gantt-sidebar';
    side.innerHTML = `
      <span class="kibo-lane-dot kibo-lane-dot--${esc(lane.statusMod || 'surge')}" aria-hidden="true"></span>
      <div class="kibo-lane-info">
        <span class="kibo-lane-title">${esc(lane.label)}</span>
        ${lane.sublabel || lane.badge ? `<span class="kibo-lane-meta">${esc([lane.sublabel, lane.badge].filter(Boolean).join(' · '))}</span>` : ''}
      </div>
    `;
    if (typeof lane.onClick === 'function') {
      side.classList.add('is-clickable');
      side.tabIndex = 0;
      side.setAttribute('role', 'button');
      side.addEventListener('click', lane.onClick);
      side.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          lane.onClick();
        }
      });
    }

    const track = document.createElement('div');
    track.className = 'kibo-gantt-track';
    track.style.width = `${trackW}px`;

    // Subtle month gridlines
    months.forEach((m) => {
      const line = document.createElement('span');
      line.className = 'kibo-grid-tick';
      line.style.left = `${pctOf(m.startMs).toFixed(2)}%`;
      track.appendChild(line);
    });

    if (todayInRange) {
      const needle = document.createElement('span');
      needle.className = 'kibo-today-line';
      needle.style.left = `${todayPct.toFixed(2)}%`;
      track.appendChild(needle);
    }

    (lane.items || []).forEach((it) => {
      const sMs = dayMs(it.date_start);
      const eMs = dayMs(it.date_end) + 86400000;
      if (!Number.isFinite(sMs) || !Number.isFinite(eMs)) return;
      const left = pctOf(sMs);
      const width = Math.max(2.6, pctOf(eMs) - left);
      const mod = typeMod(it.window_type);

      const bar = document.createElement('button');
      bar.type = 'button';
      bar.className = `kibo-bar kibo-bar--${mod}`;
      bar.style.left = `${left.toFixed(2)}%`;
      bar.style.width = `${width.toFixed(2)}%`;
      bar.setAttribute('aria-label', `${lane.label} — ${tWindowType(it.window_type)}: ${it.iso_week_start} – ${it.iso_week_end}`);
      bar.innerHTML = `<span class="kibo-bar-label">${esc(tWindowType(it.window_type))}</span>`;

      const showPop = () => {
        const drivers = Array.isArray(it.driver_tags) && it.driver_tags.length
          ? it.driver_tags.map((d) => shortDriverLabel(d)).join(', ')
          : '';
        const liftRow = it.expected_lift_pct !== undefined && it.expected_lift_pct !== null
          ? `<div class="chart-tooltip-row"><span>${esc(t('windows.expectedLift'))}</span><strong>${formatPct(it.expected_lift_pct, 1, true)}</strong></div>`
          : '';
        const confPct = it.window_confidence_score !== undefined ? Math.round(it.window_confidence_score * 100) : null;
        popover.innerHTML = `
          <div class="chart-tooltip-title">${esc(lane.label)} · ${esc(tWindowType(it.window_type))}</div>
          <div class="chart-tooltip-row"><span>${esc(t('windows.weekPrefix'))}</span><strong>${esc(it.iso_week_start)} – ${esc(it.iso_week_end)}</strong></div>
          <div class="chart-tooltip-row"><span>Date</span><strong>${esc(formatDateShort(it.date_start))} – ${esc(formatDateShort(it.date_end))}</strong></div>
          ${liftRow}
          ${confPct !== null ? `<div class="chart-tooltip-row"><span>${esc(t('windows.confidenceLabel'))}</span><strong>${confPct}%</strong></div>` : ''}
          ${drivers ? `<div class="chart-tooltip-row"><span>${esc(t('windows.drivers'))}</span><strong>${esc(drivers)}</strong></div>` : ''}
        `;
        const rootRect = root.getBoundingClientRect();
        const barRect = bar.getBoundingClientRect();
        let lx = barRect.left - rootRect.left + barRect.width / 2 - 110;
        lx = Math.max(8, Math.min(rootRect.width - 236, lx));
        const ty = Math.max(8, barRect.top - rootRect.top - 108);
        popover.style.left = `${lx}px`;
        popover.style.top = `${ty}px`;
        popover.classList.add('is-visible');
      };
      const hidePop = () => popover.classList.remove('is-visible');

      bar.addEventListener('pointerenter', showPop);
      bar.addEventListener('pointerleave', hidePop);
      bar.addEventListener('focus', showPop);
      bar.addEventListener('blur', hidePop);
      if (typeof lane.onClick === 'function') {
        bar.addEventListener('click', lane.onClick);
      }

      track.appendChild(bar);
    });

    row.appendChild(side);
    row.appendChild(track);
    body.appendChild(row);
  });

  // Top 'Today' pill positioned inside grid header
  if (todayInRange) {
    const headTrack = header.querySelector('.kibo-gantt-months');
    if (headTrack) {
      const pill = document.createElement('span');
      pill.className = 'kibo-today-pill';
      pill.style.left = `${todayPct.toFixed(2)}%`;
      pill.textContent = t('controls.todayMarker', null, 'Today');
      headTrack.appendChild(pill);
    }
  }

  inner.appendChild(body);
  scroll.appendChild(inner);
  root.appendChild(scroll);
  root.appendChild(popover);
  container.appendChild(root);
}
