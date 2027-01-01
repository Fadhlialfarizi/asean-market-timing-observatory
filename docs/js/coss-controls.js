/**
 * coss ui Primitives — Searchable Combobox & Tactile Segmented Control.
 * Zero external dependencies, full WAI-ARIA keyboard navigation.
 */

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Build accessible tactile Segmented Control HTML (`role="radiogroup"`).
 */
export function buildSegmentedHtml({ id = '', ariaLabel = '', options = [], value = '', action = '', dataAttr = 'value', darkTheme = false }) {
  return `
    <div class="coss-segmented${darkTheme ? ' coss-segmented--dark' : ''}"${id ? ` id="${esc(id)}"` : ''} role="radiogroup" aria-label="${esc(ariaLabel)}">
      ${options.map((opt) => {
        const active = String(opt.value) === String(value);
        return `
          <button
            type="button"
            class="coss-segmented-btn"
            role="radio"
            aria-checked="${active ? 'true' : 'false'}"
            data-action="${esc(action)}"
            data-${esc(dataAttr)}="${esc(opt.value)}"
          >${esc(opt.label)}</button>
        `;
      }).join('')}
    </div>
  `;
}

// Track active open popover closer so only one combobox stays open at once
let closeCurrentCombobox = null;

/**
 * Hydrate a Searchable Combobox into a host element.
 * @param {HTMLElement} host
 * @param {object} cfg {
 *   id, label, items: [{ value, label, meta?, badge?, dotClass? }],
 *   value, searchPlaceholder, emptyText, onSelect: (value) => void
 * }
 */
export function mountCombobox(host, cfg = {}) {
  if (!host) return;
  host.innerHTML = '';

  const {
    id = 'coss-cb',
    label = '',
    items = [],
    value = '',
    searchPlaceholder = 'Search...',
    emptyText = 'No matches',
    onSelect = () => {},
  } = cfg;

  const selectedItem = items.find((it) => it.value === value) || items[0] || { value: '', label: '—' };

  const wrap = document.createElement('div');
  wrap.className = 'coss-combobox';

  const labelEl = label ? `<span class="control-label" id="${esc(id)}-label">${esc(label)}</span>` : '';
  wrap.innerHTML = `
    ${labelEl}
    <button
      type="button"
      class="coss-combobox-trigger"
      id="${esc(id)}-trigger"
      aria-haspopup="listbox"
      aria-expanded="false"
      ${label ? `aria-labelledby="${esc(id)}-label ${esc(id)}-trigger"` : ''}
    >
      <span class="coss-combobox-value">
        ${selectedItem.dotClass ? `<span class="coss-status-dot ${esc(selectedItem.dotClass)}" aria-hidden="true"></span>` : ''}
        <span class="coss-combobox-text">${esc(selectedItem.label)}</span>
        ${selectedItem.badge ? `<span class="coss-option-meta">${esc(selectedItem.badge)}</span>` : ''}
      </span>
      <svg class="coss-combobox-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
    </button>
    <div class="coss-combobox-popover" hidden>
      <div class="coss-combobox-search-wrap">
        <svg class="coss-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path></svg>
        <input type="text" class="coss-combobox-search" placeholder="${esc(searchPlaceholder)}" aria-label="${esc(searchPlaceholder)}" autocomplete="off">
      </div>
      <div class="coss-combobox-list" role="listbox" id="${esc(id)}-listbox"></div>
    </div>
  `;

  host.appendChild(wrap);

  const trigger = wrap.querySelector('.coss-combobox-trigger');
  const popover = wrap.querySelector('.coss-combobox-popover');
  const input = wrap.querySelector('.coss-combobox-search');
  const list = wrap.querySelector('.coss-combobox-list');

  let isOpen = false;
  let highlightedIdx = -1;
  let visibleItems = [...items];

  function renderList(query = '') {
    const q = query.trim().toLowerCase();
    visibleItems = q
      ? items.filter((it) => `${it.label} ${it.value} ${it.meta || ''} ${it.badge || ''}`.toLowerCase().includes(q))
      : [...items];

    if (!visibleItems.length) {
      list.innerHTML = `<div class="coss-combobox-empty">${esc(emptyText)}</div>`;
      highlightedIdx = -1;
      return;
    }

    if (highlightedIdx < 0 || highlightedIdx >= visibleItems.length) {
      const selIdx = visibleItems.findIndex((it) => it.value === value);
      highlightedIdx = selIdx >= 0 ? selIdx : 0;
    }

    list.innerHTML = visibleItems.map((it, idx) => {
      const sel = it.value === value;
      const hi = idx === highlightedIdx;
      return `
        <button
          type="button"
          class="coss-combobox-option${sel ? ' is-selected' : ''}"
          role="option"
          aria-selected="${sel ? 'true' : 'false'}"
          data-highlighted="${hi ? 'true' : 'false'}"
          data-opt-idx="${idx}"
        >
          <span class="coss-option-main">
            ${it.dotClass ? `<span class="coss-status-dot ${esc(it.dotClass)}" aria-hidden="true"></span>` : ''}
            <span class="coss-opt-label">${esc(it.label)}</span>
          </span>
          ${it.badge ? `<span class="coss-option-meta">${esc(it.badge)}</span>` : ''}
        </button>
      `;
    }).join('');
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    popover.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutsideClick, true);
    if (closeCurrentCombobox === close) closeCurrentCombobox = null;
  }

  function open() {
    if (closeCurrentCombobox && closeCurrentCombobox !== close) closeCurrentCombobox();
    isOpen = true;
    closeCurrentCombobox = close;
    input.value = '';
    highlightedIdx = -1;
    renderList('');
    popover.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutsideClick, true);
    requestAnimationFrame(() => input.focus());
  }

  function choose(idx) {
    const it = visibleItems[idx];
    if (!it) return;
    close();
    if (it.value !== value) onSelect(it.value);
  }

  function onOutsideClick(ev) {
    if (!wrap.contains(ev.target)) close();
  }

  trigger.addEventListener('click', () => (isOpen ? close() : open()));
  trigger.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      if (!isOpen) open();
    }
  });

  input.addEventListener('input', () => {
    highlightedIdx = 0;
    renderList(input.value);
  });

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (visibleItems.length) {
        highlightedIdx = (highlightedIdx + 1) % visibleItems.length;
        renderList(input.value);
        list.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (visibleItems.length) {
        highlightedIdx = (highlightedIdx - 1 + visibleItems.length) % visibleItems.length;
        renderList(input.value);
        list.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      choose(highlightedIdx);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
      trigger.focus();
    }
  });

  list.addEventListener('click', (ev) => {
    const opt = ev.target.closest('[data-opt-idx]');
    if (!opt) return;
    choose(Number(opt.getAttribute('data-opt-idx')));
  });
}
