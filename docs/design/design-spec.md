# Design Specification — ASEAN Market Timing Observatory (Tidewell Editorial Minimalist)

**Visual Archetype:** *Tidewell Editorial Minimalist* — calm warm alabaster linen (`#F1ECEA`), pure ivory surfaces (`#FBF9F8`), single-family self-hosted **Inter** variable typography (`500–560` calm display weights, tight `-0.032em` tracking, `tabular-nums`), organic `20px–28px` radii with inner hairline light-catch, curated bespoke Southeast Asian photography in a fanned 4-card deck + inline hero photo chip, and a bold `#12141B` obsidian spotlight band with rotated pastel stickers.

**Core Principles:**
- **Ruthless Declutter:** Every screen shows immediate visual signals first. Technical formulas, CV diagnostics, gate reasons, and source telemetry tuck cleanly inside collapsible `<details class="tech-drawer">` elements (default closed).
- **Zero CDN / Zero AI Slop:** Local `docs/fonts/inter-var.woff2` (`@font-face`, zero eager Google Fonts `<link>`), zero CDN JS, zero purple neon blobs, zero boxed 4-card KPI boilerplate, zero numbered tab boxes.
- **Preserved AC-01..AC-13 Guarantees:** `html.is-embedded`, `html.is-embed-hidden` hard animation pause, `@media (prefers-reduced-motion: reduce)`, 12-language strict A–Z lazy i18n, on-demand non-Latin font stacks (`:root[lang="my|km|lo|zh|ta|th"]`), ultra-slim translation transparency banner for non-ID/EN, single-line persistent `.disclaimer-bar`, and zero horizontal overflow at `360px–430px`, `768px`, `1280px+`.

---

## 1. Local Assets & Cascade Order in `docs/index.html`

- **Font (loaded inside `docs/css/tokens.css`):** `../fonts/inter-var.woff2` (`Inter`, `100 900`, `font-display: swap`)
- **Curated Photos (`docs/assets/photos/`):**
  - `./assets/photos/harbour-chip.webp` → inline `.hero-chip` inside the two-tone editorial hero
  - `./assets/photos/sector-fashion.webp`, `./assets/photos/sector-fb.webp`, `./assets/photos/sector-beauty.webp`, `./assets/photos/sector-tech.webp` → interactive 4-card fanned `.photo-deck`
- **Stylesheet Load Order (after synchronous inline `html.is-embedded` `<script>`):**
  1. `./css/tokens.css`
  2. `./css/layout.css`
  3. `./css/components.css`

---

## 2. WCAG 2.2 AA Contrast Audit Table

Every body/UI text pair meets or exceeds **4.5:1** (`AA`); large two-tone editorial display `.g` exceeds **3.0:1** (`AA Large`).

### Light Theme (`:root` Default — Warm Alabaster Linen)
| Element / Token Pair | Foreground | Background | Ratio | Grade |
| :--- | :--- | :--- | :---: | :---: |
| Primary Ink on Linen Canvas | `--ink-primary` (`#1F2430`) | `--bg-canvas` (`#F1ECEA`) | **13.5:1** | AAA |
| Secondary Ink on Linen Canvas | `--ink-secondary` (`#5B5A62`) | `--bg-canvas` (`#F1ECEA`) | **5.8:1** | AA+ |
| Muted Ink on Linen Canvas | `--ink-muted` (`#5F5B61`) | `--bg-canvas` (`#F1ECEA`) | **5.6:1** | AA+ |
| Two-Tone Hero `.g` (Large Display `>= 32px`) | `--ink-display-muted` (`#7C747A`) | `--bg-canvas` (`#F1ECEA`) | **3.9:1** | AA Large |
| Squircle `.nav-cta` Text | `#FFFFFF` | `--brand-primary` (`#1F2430`) | **15.6:1** | AAA |
| Launch/Prep Badge Text | `--win-prep-text` (`#7A4121`) | `--win-prep-soft` (`#F5E2D3`) | **6.5:1** | AA+ |
| Launch/Prep Gantt Bar Ink | `--win-prep-bar-ink` (`#1F2430`) | `--win-prep-bar` (`#D98C64`) | **5.8:1** | AA+ |
| Peak Surge Badge Text | `--win-surge-text` (`#992D3F`) | `--win-surge-soft` (`#F7DFE3`) | **6.0:1** | AA+ |
| Peak Surge Gantt Bar Ink | `--win-surge-bar-ink` (`#FFFFFF`) | `--win-surge-bar` (`#C94B5E`) | **4.8:1** | AA |
| Cool-Down Badge Text | `--win-cool-text` (`#225372`) | `--win-cool-soft` (`#E1EFF6`) | **6.9:1** | AA+ |
| Cool-Down Gantt Bar Ink | `--win-cool-bar-ink` (`#0B151C`) | `--win-cool-bar` (`#5588A8`) | **4.8:1** | AA |
| Structural Growth Badge | `--regime-growth-text` (`#25474A`) | `--regime-growth-soft` (`#E1ECEB`) | **8.3:1** | AAA |
| Strong Seasonal Badge | `--regime-seasonal-text` (`#433E68`) | `--regime-seasonal-soft` (`#EAE8F4`) | **8.1:1** | AAA |
| Stable Badge | `--regime-stable-text` (`#334155`) | `--regime-stable-soft` (`#E6EBF3`) | **8.6:1** | AAA |
| Tier 2 Sparse Honesty Badge | `--sparse-text` (`#4D4947`) | `--sparse-soft` (`#EAE5E1`) | **7.0:1** | AAA |
| Pastel Stickers (`--sticker-peach/rose/ice/lav`) | `--sticker-ink` (`#1F2430`) | `#EFCEBE` / `#F2D6DC` / `#BAD9E6` | **>= 10.2:1** | AAA |
| Translation Notice Strip | `--notice-text` (`#6B3C22`) | `--notice-bg` (`#F6ECE4`) | **7.8:1** | AAA |

### Dark Obsidian Band (`.dark-stage-band`) & Dark Theme (`[data-theme="dark"]`)
| Element / Token Pair | Foreground | Background | Ratio | Grade |
| :--- | :--- | :--- | :---: | :---: |
| Obsidian Band Heading | `#FFFFFF` | `--bg-dark-stage` (`#12141B`) | **18.4:1** | AAA |
| Obsidian Band Muted Ink | `--ink-dark-muted` (`#A0A3B0`) | `--bg-dark-card` (`#1A1D27`) | **6.6:1** | AA+ |
| Dark Theme Primary Ink | `--ink-primary` (`#F7F5F4`) | `--bg-surface` (`#1A1D27`) | **15.6:1** | AAA |
| Dark Theme Secondary Ink | `--ink-secondary` (`#C1C4D0`) | `--bg-surface` (`#1A1D27`) | **9.6:1** | AAA |
| Dark Theme Launch/Prep | `--win-prep-text` (`#F5CCB0`) | `--win-prep-soft` (`#2E2119`) | **9.7:1** | AAA |
| Dark Theme Peak Surge | `--win-surge-text` (`#F7BAC4`) | `--win-surge-soft` (`#311A20`) | **8.8:1** | AAA |
| Dark Theme Cool-Down | `--win-cool-text` (`#BAD9E6`) | `--win-cool-soft` (`#172532`) | **10.6:1** | AAA |
| Dark Theme Sparse Badge | `--sparse-text` (`#C8C4C0`) | `--sparse-soft` (`#20222A`) | **9.2:1** | AAA |

---

## 3. Chart Series Token Contract (For `docs/js/charts.js`)

Resolve live CSS variables via `getComputedStyle(document.documentElement)` so theme flips recolor every SVG instantaneously:

| CSS Variable | Series / Element | Light | Dark |
| :--- | :--- | :--- | :--- |
| `--chart-observed` | Weekly Google Trends observed curve | `#1F2430` | `#F0EEF2` |
| `--chart-trend` | Robust STL smooth trend line | `#3F6A6E` | `#8AC2BD` |
| `--chart-seasonal` | Fourier $K=4$ seasonal wave | `#6E689B` | `#B3ADE0` |
| `--chart-holiday` | Moving-holiday impulse spikes | `#C2744B` | `#E6A984` |
| `--chart-forecast` | 13–26w point forecast | `#C94B5E` | `#E87B8D` |
| `--chart-band-80` | 80% Conformal prediction band | `rgba(201,75,94,0.20)` | `rgba(232,123,141,0.24)` |
| `--chart-band-95` | 95% Conformal prediction band | `rgba(201,75,94,0.09)` | `rgba(232,123,141,0.11)` |
| `--chart-peak-100` | Historical `= 100` reference line | `#9C5A34` | `#E6A984` |
| `--chart-grid` | Subtle axis hairlines | `rgba(31,36,48,0.08)` | `rgba(255,255,255,0.08)` |
| `--chart-axis` | Tick & axis labels | `#5F5B61` | `#A0A3B0` |
| `--chart-export` | ID → ASEAN bilateral export bar | `#3F6A6E` | `#8AC2BD` |
| `--chart-import` | Partner world import bar | `#5588A8` | `#82B3CE` |
| `--chart-lead-pos` / `--chart-lead-neg` | Lead-Lag CCF bars | `#3F6A6E` / `#C2744B` | `#8AC2BD` / `#E6A984` |
| `--chart-fdr-ring` | BH-FDR significant cell/bar ring | `#1F2430` | `#FFFFFF` |

---

## 4. Updated Semantic Class Reference & HTML5 Skeleton

### 4.1 Single-Row Floating `.topbar` (Zero Numbered Boxes)
```html
<header class="topbar">
  <div class="container topbar-inner">
    <div class="topbar-brand">
      <a class="brand-lockup" href="#overview" id="brand-home">
        <!-- Minimal Rising-Tide SVG Mark (28x28, ocean waves + dawn sun dot) -->
        <svg class="brand-logo-svg" viewBox="0 0 28 28" fill="none" aria-hidden="true">...</svg>
        <span class="brand-title" id="brand-title">ASEAN Timing</span>
      </a>
    </div>

    <nav class="tab-nav" id="tab-nav" aria-label="Observatory navigation">
      <div class="tab-nav-inner" role="tablist" id="tablist">
        <button class="tab-btn" type="button" role="tab" data-tab="overview" aria-selected="true">Ringkasan</button>
        <button class="tab-btn" type="button" role="tab" data-tab="explorer" aria-selected="false">Eksplorator</button>
        <button class="tab-btn" type="button" role="tab" data-tab="crossCountry" aria-selected="false">Lintas Negara</button>
        <button class="tab-btn" type="button" role="tab" data-tab="tradeMacro" aria-selected="false">Makro &amp; Ekspor</button>
        <button class="tab-btn" type="button" role="tab" data-tab="methodology" aria-selected="false">Metodologi</button>
      </div>
    </nav>

    <div class="topbar-controls">
      <label class="sr-only" for="lang-select" id="lang-label">Bahasa</label>
      <select id="lang-select" class="lang-select" aria-label="Bahasa"></select>
      <button id="theme-toggle" class="theme-toggle" type="button" aria-label="Toggle theme">...</button>
      <button id="nav-cta" class="nav-cta" type="button" data-action="go-explorer">Jelajahi</button>
    </div>
  </div>
</header>
```

### 4.2 Tab 1 Overview Signature Sections
1. **Two-Tone Editorial Hero (`.editorial-hero`):**
   - `.editorial-hero-meta` → quiet `.status-chip` (live dot + target year + optional partial-refresh count — replaces heavy full-width partial banner!)
   - `<h1 class="editorial-hero-title">` using `<span class="g">` for muted editorial words, default dark ink for focal words, and inline `<span class="hero-chip"><img src="./assets/photos/harbour-chip.webp" alt="..."></span>`
   - `<p class="editorial-hero-sub">` — 1 crisp short line (5–9 words)
2. **Interactive Fanned 4-Card Photo Deck (`.photo-deck`):**
   - 4 `<button type="button" class="deck-card" data-action="jump-pair" data-country="ID" data-sector="...">` cards (`sector-fashion.webp`, `sector-fb.webp`, `sector-beauty.webp`, `sector-tech.webp`)
   - Each card has `<img class="deck-card-img" loading="eager">`, `<span class="deck-card-scrim">`, rotated pastel `<span class="sticker sticker--peach|sand|ice|lav"><span class="sticker-dot"></span>...</span>`, and `.deck-card-content` (`.deck-card-title` + `.deck-card-meta`)
3. **Frameless `.kpi-strip`:**
   - 4 `.kpi-item` children (`.kpi-label` + `.kpi-value` — zero redundant sub-captions, zero boxed card walls!)
4. **Dark Obsidian Contrast Band (`.dark-stage-band`):**
   - `.dark-stage-header` (`.dark-stage-title`, `.dark-stage-sub`, `.dark-stage-cluster-pill` when `cluster_status === "ok"`)
   - `.dark-stage-grid` > `<button type="button" class="dark-window-card" data-action="jump-pair">` with `.dark-window-top` (`.sticker.sticker--prep|surge|cooldown` + `.dark-window-iso`), `.dark-window-sector`, `.dark-window-dates`, `.dark-window-foot`
5. **Airy 11-Country Matrix (`.asean-matrix`):**
   - `.pill-group` > `.filter-pill[aria-pressed]` (All / Tier 1 / Tier 2)
   - `.country-card--tier1` (solid ivory) vs `.country-card--tier2` (subtle dashed warm stone)

### 4.3 Collapsible Technical Details Drawer (`<details class="tech-drawer">`)
Use across Tabs 2, 3, 4, and 5 to keep primary visuals calm and scannable while keeping 100% of statistical diagnostics one click away for Data Science recruiters:
```html
<details class="tech-drawer">
  <summary>Detail teknis &amp; metodologi</summary>
  <div class="tech-drawer-body">
    <!-- Gate diagnostics, Rolling-origin CV metrics, Conformal table, Freshness table -->
  </div>
</details>
```

---

## 5. Upgraded Interactive Components Contract (5 Curated UI Patterns)

All 5 patterns are implemented as zero-CDN, zero-bundler Vanilla ES Modules harmonized with Tidewell tokens (`#F1ECEA` / `#FBF9F8` / `#12141B` / local `Inter`):

### 5.1 `mapcn` Interactive 11-Country ASEAN Map (`.mapcn-*`)
- **Tokens (`tokens.css`):** `--map-sea`, `--map-land`, `--map-land-tier2`, `--map-land-hover`, `--map-land-active`, `--map-border`, `--map-border-tier2`, `--map-arc`, `--map-pin-t1`, `--map-pin-t2`.
- **Structure:** `.mapcn-card` > `.mapcn-frame` (24px rounded sea frame, `touch-action: none`) containing:
  - `.mapcn-canvas` (`.is-dragging`) > `svg.mapcn-svg` with `.mapcn-country` (`--tier2` dashed, `.is-active`), `.mapcn-arc` (ID → cluster peer Bézier arc), `.mapcn-pin` (`--t1` solid / `--t2` dashed, `.mapcn-pin-dot`, `.mapcn-pin-pulse`, `.mapcn-pin-label`)
  - Floating top-right `.mapcn-controls` > 3 `button.mapcn-ctrl-btn` (`+`, `−`, `Reset`)
  - Hover `.mapcn-tooltip.is-visible` & click `.mapcn-popup` (`.mapcn-popup-head`, `.mapcn-popup-close`, `.mapcn-popup-stats` > `.mapcn-popup-stat`, `.btn.btn-primary` Explore CTA)
  - Footer `.mapcn-legend` > `.mapcn-legend-item`

### 5.2 `Kibo UI` Gantt / Action Roadmap Timeline (`.kibo-gantt*`)
- **Variants:** `.kibo-gantt` (light ivory Explorer) & `.kibo-gantt.kibo-gantt--dark` (embedded seamlessly inside `.dark-stage-band` on Overview).
- **Structure:** `.kibo-gantt-toolbar` (legend + `.coss-segmented` `3M`/`6M`/`12M` zoom) → `.kibo-gantt-viewport` → `.kibo-gantt-grid`:
  - `.kibo-gantt-header-row`: sticky `.kibo-gantt-corner` + `.kibo-gantt-months` (`.kibo-gantt-month-cell`, `.kibo-today-pill`, `.kibo-holiday-pin` diamond markers)
  - `.kibo-gantt-lane` per row: sticky `.kibo-gantt-sidebar` (`.kibo-lane-dot`, `.kibo-lane-info` > `.kibo-lane-title` + `.kibo-lane-meta`) + `.kibo-gantt-track` (`.kibo-today-line` vertical needle + multi-item `button.kibo-bar--prep/surge/cooldown`)
  - Detail popover `.kibo-popover.is-visible`

### 5.3 `Bklit UI` Charts Upgrade (`.bklit-chart-*`)
- **Live Scrubbing Header:** `.bklit-chart-header` > `.bklit-readout` (`.bklit-readout-val` giant `tabular-nums`, `.bklit-readout-meta`, `.bklit-readout-delta--up/down/flat`) + `.coss-segmented` (`1Y` / `3Y` / `5Y`).
- **Interactive SVG Layers:** `.bklit-series` (add `.is-dimmed` on inactive series when hovering a `.layer-chip`), `.bklit-draw-path`, `.bklit-crosshair`, `.bklit-focus-halo`, and dark-glass `.bklit-tooltip.is-visible` (`--bklit-glass-bg` `rgba(18,20,27,0.94)`, `#FFFFFF` ink `17.5:1`).

### 5.4 `coss ui` Searchable Combobox & Segmented Control (`.coss-*`)
- **Combobox:** `.coss-combobox` > `button.coss-combobox-trigger[aria-expanded]` (`.coss-combobox-value`, `.coss-combobox-chevron`) + `.coss-combobox-popover` (`.coss-combobox-search-wrap` > `input.coss-combobox-search`, `.coss-combobox-list` > `button.coss-combobox-option[aria-selected][data-highlighted]` with `.coss-status-dot--t1/t2/full/seasonal/sparse`, `.coss-option-main`, `.coss-option-meta`, or `.coss-combobox-empty`).
- **Segmented Control:** `.coss-segmented[role="radiogroup"]` (add `.coss-segmented--dark` inside dark obsidian stage) > `button.coss-segmented-btn[role="radio"][aria-checked]`.

### 5.5 `Fancy Components` Subtle Spring Tilt (`.fancy-tilt`)
- Add `.fancy-tilt` to `.deck-card` / `.sticker`; on pointer move set `--tilt-x`, `--tilt-y`, `--tilt-lift` and `.is-tilting`. Automatically disabled (`transform: none !important; transition: none !important;`) under `html.is-embed-hidden` and `@media (prefers-reduced-motion: reduce)`.
