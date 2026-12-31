# Design Specification — ASEAN Market Timing Observatory

**Visual Archetype:** *Nusantara & ASEAN Maritime Trade Observatory* — an editorial, tactile warm-paper analytical instrument blending publication-grade statistical precision with immediate commercial scannability for Indonesian UMKM owners and regional trade analysts.

**Design Guardrails:**
- Zero generic AI slop (no purple/indigo neon blobs, no glassmorphic noise, no card-in-card heavy shadows, no raw emojis as UI icons).
- Strict light-first editorial default (`#F7F5EE` Warm Alabaster canvas + `#FFFFFF` Pure Ivory cards) paired with a balanced Deep Maritime Chart dark theme (`[data-theme="dark"]`).
- Zero eager non-Latin webfont downloads on initial `id`/`en` load; OS fallbacks + dynamic `<link>` injection only for `my, km, lo, zh, ta, th`.
- Zero horizontal overflow across `360px`, `390px`, `430px`, `768px`, and `1280px+`.
- Full compliance with `Muhamad-Fadhli-Alfarizi.github.io` iframe embed contract (`html.is-embedded` and `html.is-embed-hidden`).

---

## 1. CSS Load Order in `docs/index.html`

Load stylesheets in this exact cascade order inside `<head>` (after the synchronous inline `is-embedded` detection script):

```html
<script>
  try {
    if (window.self !== window.top) document.documentElement.classList.add('is-embedded');
  } catch (_) {
    document.documentElement.classList.add('is-embedded');
  }
</script>
<link rel="stylesheet" href="./css/tokens.css">
<link rel="stylesheet" href="./css/layout.css">
<link rel="stylesheet" href="./css/components.css">
```

> **Font Note:** Do **not** place `<link>` tags for `Noto Sans Myanmar`, `Noto Sans Khmer`, `Noto Sans Lao`, `Noto Sans SC`, `Noto Sans Tamil`, or `Noto Sans Thai` in `docs/index.html`. `tokens.css` defines `:root[lang="my|km|lo|zh|ta|th"]` with immediate OS fallbacks; `i18n.js` sets `document.documentElement.lang` and injects the matching stylesheet dynamically only when chosen.

---

## 2. WCAG 2.2 AA Contrast Audit Table

Every text pairing meets or exceeds **4.5:1** (`AA`), and every UI boundary/accent meets **>= 3.0:1**.

### Light Theme (`:root` Default)
| Element / Token Pair | Foreground | Background | Ratio | Status |
| :--- | :--- | :--- | :---: | :---: |
| Primary Ink on Canvas | `--ink-primary` (`#121B1A`) | `--bg-canvas` (`#F7F5EE`) | **15.8:1** | AAA |
| Secondary Ink on Canvas | `--ink-secondary` (`#3D4D4A`) | `--bg-canvas` (`#F7F5EE`) | **8.0:1** | AAA |
| Muted Ink on Canvas | `--ink-muted` (`#556460`) | `--bg-canvas` (`#F7F5EE`) | **5.7:1** | AA+ |
| Inverse Text on Brand Primary | `#FFFFFF` | `--brand-primary` (`#0A4F4B`) | **9.4:1** | AAA |
| Inverse Text on Brand Accent | `#FFFFFF` | `--brand-accent` (`#0F766E`) | **5.4:1** | AA |
| Launch/Prep Pill Text | `--win-prep-text` (`#92400E`) | `--win-prep-soft` (`#FEF3C7`) | **6.2:1** | AA+ |
| Launch/Prep Gantt Bar Label | `--win-prep-bar-ink` (`#291603`) | `--win-prep-bar` (`#F59E0B`) | **8.0:1** | AAA |
| Peak Surge Pill Text | `--win-surge-text` (`#BE123C`) | `--win-surge-soft` (`#FFE4E6`) | **5.2:1** | AA |
| Peak Surge Gantt Bar Label | `--win-surge-bar-ink` (`#FFFFFF`) | `--win-surge-bar` (`#E11D48`) | **4.8:1** | AA |
| Cool-Down Pill Text | `--win-cool-text` (`#1D4ED8`) | `--win-cool-soft` (`#DBEAFE`) | **5.6:1** | AA |
| Cool-Down Gantt Bar Label | `--win-cool-bar-ink` (`#FFFFFF`) | `--win-cool-bar` (`#2563EB`) | **5.1:1** | AA |
| Structural Growth Badge | `--regime-growth-text` (`#047857`) | `--regime-growth-soft` (`#D1FAE5`) | **4.8:1** | AA |
| Strong Seasonal Badge | `--regime-seasonal-text` (`#3730A3`) | `--regime-seasonal-soft` (`#E0E7FF`) | **8.2:1** | AAA |
| Hype / Volatile Badge | `--regime-hype-text` (`#B91C1C`) | `--regime-hype-soft` (`#FEE2E2`) | **5.3:1** | AA |
| Stable Badge | `--regime-stable-text` (`#334155`) | `--regime-stable-soft` (`#F1F5F9`) | **9.4:1** | AAA |
| Tier 2 Sparse Badge | `--sparse-text` (`#57534E`) | `--sparse-soft` (`#F5F5F4`) | **7.0:1** | AAA |
| Translation Notice Banner | `--notice-text` (`#78350F`) | `--notice-bg` (`#FFFBEB`) | **8.3:1** | AAA |

### Dark Theme (`[data-theme="dark"]`)
| Element / Token Pair | Foreground | Background | Ratio | Status |
| :--- | :--- | :--- | :---: | :---: |
| Primary Ink on Surface | `--ink-primary` (`#F2EFE6`) | `--bg-surface` (`#111E1E`) | **14.5:1** | AAA |
| Secondary Ink on Surface | `--ink-secondary` (`#B8C7C4`) | `--bg-surface` (`#111E1E`) | **9.5:1** | AAA |
| Muted Ink on Surface | `--ink-muted` (`#8FA6A2`) | `--bg-surface` (`#111E1E`) | **6.4:1** | AA+ |
| Brand Highlight on Surface | `--brand-primary` (`#2DD4BF`) | `--bg-surface` (`#111E1E`) | **9.1:1** | AAA |
| Launch/Prep Pill (Dark) | `--win-prep-text` (`#FCD34D`) | `--win-prep-soft` (`#332106`) | **10.5:1** | AAA |
| Peak Surge Pill (Dark) | `--win-surge-text` (`#FDA4AF`) | `--win-surge-soft` (`#3B0D18`) | **8.4:1** | AAA |
| Cool-Down Pill (Dark) | `--win-cool-text` (`#93C5FD`) | `--win-cool-soft` (`#0E2244`) | **8.8:1** | AAA |
| Tier 2 Sparse Badge (Dark) | `--sparse-text` (`#D6D3D1`) | `--sparse-soft` (`#1E1D1B`) | **10.5:1** | AAA |

---

## 3. Chart Series Token Contract (For `docs/js/charts.js`)

`charts.js` should resolve live theme colors via `getComputedStyle(document.documentElement)` (or reference `var(--token)` directly on SVG presentation attributes) so light/dark theme toggles recolor all charts instantaneously without re-fetching data:

| CSS Variable | Chart Usage | Light Hex | Dark Hex |
| :--- | :--- | :--- | :--- |
| `--chart-observed` | Weekly Google Trends observed line (`0–100`) | `#1E293B` | `#E2E8F0` |
| `--chart-trend` | Robust STL trend curve | `#0A4F4B` | `#2DD4BF` |
| `--chart-seasonal` | Fourier $K=4$ seasonal component | `#3730A3` | `#818CF8` |
| `--chart-holiday` | Moving-holiday regressor spikes/troughs | `#C2640A` | `#FBBF24` |
| `--chart-forecast` | 13–26w point forecast (dashed/bold) | `#E11D48` | `#FB7185` |
| `--chart-band-80` | 80% Conformal prediction ribbon fill | `rgba(225,29,72,0.22)` | `rgba(251,113,133,0.26)` |
| `--chart-band-95` | 95% Conformal prediction ribbon fill | `rgba(225,29,72,0.10)` | `rgba(251,113,133,0.12)` |
| `--chart-peak-100` | Reference line at historical peak `= 100` | `#B45309` | `#FBBF24` |
| `--chart-grid` | Horizontal/vertical axis hairlines | `#E6E2D6` | `#223534` |
| `--chart-axis` | Tick & axis labels (`tabular-nums`) | `#556460` | `#8FA6A2` |
| `--chart-crosshair` | Interactive hover/focus vertical guide | `#0F766E` | `#2DD4BF` |
| `--chart-export` | ID → ASEAN bilateral export bar | `#0F766E` | `#2DD4BF` |
| `--chart-import` | Partner world import demand bar | `#1D4ED8` | `#60A5FA` |
| `--chart-lead-pos` | Positive lead CCF bar (`partner leads ID`) | `#0F766E` | `#2DD4BF` |
| `--chart-lead-neg` | Negative lag CCF bar (`ID leads partner`) | `#C2640A` | `#FBBF24` |
| `--chart-fdr-ring` | Outline ring for `is_significant_fdr === true` | `#121B1A` | `#F2EFE6` |

---

## 4. Semantic Class Reference & Recommended HTML Skeleton

### 4.1 App Shell, Sticky Topbar, Translation Banner & Persistent Disclaimer
```html
<a class="skip-link" href="#main-content">Skip to main content</a>
<div class="app-shell">
  <header class="topbar">
    <div class="container topbar-inner">
      <div class="brand-lockup">
        <span class="brand-mark" aria-hidden="true">AM</span>
        <div class="brand-text">
          <span class="brand-title">ASEAN Market Timing Observatory</span>
          <span class="brand-sub">11 Negara ASEAN · 16 Sektor · Open-Data</span>
        </div>
      </div>
      <div class="topbar-controls">
        <label class="sr-only" for="lang-select">Language</label>
        <select id="lang-select" class="lang-select" aria-label="Language"></select>
        <button id="theme-toggle" class="theme-toggle" type="button" aria-label="Toggle theme"></button>
      </div>
    </div>

    <nav class="tab-nav" aria-label="Observatory sections">
      <div class="container tab-nav-inner" role="tablist">
        <button class="tab-btn" role="tab" id="tab-overview" aria-controls="panel-overview" aria-selected="true">
          <span class="tab-btn-index">1</span><span>Ringkasan ASEAN</span>
        </button>
        <button class="tab-btn" role="tab" id="tab-explorer" aria-controls="panel-explorer" aria-selected="false">
          <span class="tab-btn-index">2</span><span>Negara × Sektor</span>
        </button>
        <button class="tab-btn" role="tab" id="tab-cross" aria-controls="panel-cross" aria-selected="false">
          <span class="tab-btn-index">3</span><span>Pola Lintas Negara</span>
        </button>
        <button class="tab-btn" role="tab" id="tab-macro" aria-controls="panel-macro" aria-selected="false">
          <span class="tab-btn-index">4</span><span>Makro &amp; Ekspor</span>
        </button>
        <button class="tab-btn" role="tab" id="tab-method" aria-controls="panel-method" aria-selected="false">
          <span class="tab-btn-index">5</span><span>Metodologi &amp; Validasi</span>
        </button>
      </div>
    </nav>
  </header>

  <!-- Visible ONLY when selected language is NOT 'id' or 'en' -->
  <div id="translation-banner" class="translation-banner" role="status" hidden>
    <div class="container">
      <span class="translation-banner-badge">AI-Assisted Translation</span>
      <span class="translation-banner-text">...</span>
    </div>
  </div>

  <main id="main-content" class="main-content">
    <div class="container">
      <section id="panel-overview" class="tab-panel panel-enter" role="tabpanel" aria-labelledby="tab-overview">...</section>
      <section id="panel-explorer" class="tab-panel" role="tabpanel" aria-labelledby="tab-explorer" hidden>...</section>
      <section id="panel-cross" class="tab-panel" role="tabpanel" aria-labelledby="tab-cross" hidden>...</section>
      <section id="panel-macro" class="tab-panel" role="tabpanel" aria-labelledby="tab-macro" hidden>...</section>
      <section id="panel-method" class="tab-panel" role="tabpanel" aria-labelledby="tab-method" hidden>...</section>
    </div>
  </main>

  <!-- Persistent Disclaimer (Always Visible Standalone & Embedded) -->
  <aside class="disclaimer-bar" aria-label="Data disclaimer">
    <div class="container disclaimer-bar-inner">
      <!-- Crisp 16px info SVG icon + concise persistent guardrail copy -->
    </div>
  </aside>

  <footer class="site-footer">
    <div class="container site-footer-inner">...</div>
  </footer>
</div>
```

### 4.2 Per-Tab Component Wiring

| Tab | Key Container & Component Classes |
| :--- | :--- |
| **1. Ringkasan Eksekutif ASEAN** | `.hero-strip` > `.hero-split` (`.hero-lead` with `.hero-pulse-badge`, `.live-dot`, `.hero-headline`, `.hero-summary` + `.hero-pulse-panel` with `.quick-jumper-list` / `.quick-chip`) · `.kpi-grid` > `.kpi-card` (`--teal`, `--coral`, `--amber`, `--jade`) · `.pill-group` > `button.filter-pill[aria-pressed]` · `.tier-group-heading` · `.asean-matrix` > `button.country-card` (`--tier1` solid vs `--tier2` dashed, `.is-selected`, `.tier-pill--t1/--t2`, `.regime-mini-bar` with `.regime-mini-seg--*`) · `.window-cards-grid` > `.window-card--prep/--surge/--cooldown` |
| **2. Eksplorator Negara × Sektor** | `.filter-bar` > `.filter-field` + `.control-select` + `.freshness-pill` · **If `full_analytics` / `seasonal_only`:** `.chart-card` (`.chart-header`, `.layer-chips` > `button.layer-chip[aria-pressed]`, `.chart-stage` > `.chart-svg` + `.chart-tooltip.is-visible`) + `.chart-card` (52-Week Gantt `.gantt-scroll` > `.gantt-svg` with `.gantt-bar--prep/--surge/--cooldown`) + `.window-cards-grid` + `.split-7-5` (`.regime-badge.regime--*`, `.trait-chip`, `.metrics-mini-grid` > `.metric-tile`, `.conformal-badge--pass/--warn`) · **If `macro_only_sparse`:** `.honesty-card` (`.honesty-icon`, `.honesty-reasons` > `.honesty-reason-pill`, `.honesty-actions` > `.btn.btn-primary` jumping to Tab 4) |
| **3. Pola Lintas Negara** | `.non-causal-banner` · `.filter-bar` (sector selector) · `.split-7-5`: Left `.chart-card` (`.heatmap-wrap` > `.heatmap-table` > `button.heatmap-cell-btn` with `.is-pos-strong/.is-neg-strong/.is-fdr-sig/.is-selected/.is-excluded`) + Right `.ccf-drawer` (interactive lag profile `k ∈ [-8, +8]`) · `.cluster-grid` > `.cluster-card` (`.cluster-members` > `.cluster-member-chip`) |
| **4. Makro & Perdagangan (Ekspor)** | `.filter-bar` (sector + partner filter) · `.trade-mode-badge` (`--direct`, `--proxy`, `--na`) · `.split-6-6` (Left: World Bank WDI `.kpi-grid`/`.bar-compare-list`; Right: UN Comtrade `.bar-compare-row` with `.bar-fill--export`, `.bar-fill--import`, `.lag-note`) |
| **5. Metodologi, Validasi & Kesegaran Data** | `.validation-grid` > `.validation-card--validated` vs `.validation-card--unavailable` · `.data-table-wrap` > `.data-table` (11-country freshness telemetry + `.freshness-pill--fresh/--stale/--cached/--rate-limited` + Conformal coverage table) |

---

## 5. Interactive States & Responsive Rules

1. **Keyboard & Focus:** All clickable elements (`country-card`, `tab-btn`, `layer-chip`, `heatmap-cell-btn`, `quick-chip`) use native `<button type="button">` with visible `2px solid var(--focus-ring)` outlines on `:focus-visible`.
2. **Touch Targets:** Primary controls (`.tab-btn`, `.btn`, `.control-select`, `.heatmap-cell-btn`) enforce `min-height: 44px` on touch screens.
3. **Mobile `360px–430px` Overflow Safeguards:**
   - `html, body { overflow-x: clip; }` prevents viewport horizontal scrolling without breaking `position: sticky`.
   - Wide instruments (`.tab-nav-inner`, `.gantt-scroll`, `.heatmap-wrap`, `.data-table-wrap`) scroll internally with smooth momentum scrolling (`-webkit-overflow-scrolling: touch`).
   - All grid tracks use `minmax(0, 1fr)` so long translated labels (e.g., Burmese, Khmer, Tamil, Indonesian) wrap cleanly without blowing out grid columns.
4. **Embed Performance Pause (`html.is-embed-hidden`):**
   - `layout.css` pauses all CSS keyframe animations (`pulseRing`, `skeletonShimmer`, `panelFadeSlide`) and disables transitions immediately whenever `embed.js` toggles `html.is-embed-hidden` on `{ type: 'portfolio-embed-visibility', visible: false }`.
5. **Colorblind Safety:**
   - Action Windows combine distinct hues (Marigold-Amber, Vermilion-Coral, Maritime Cobalt) with explicit text labels (`Launch / Prep`, `Peak Surge`, `Cool-Down`) and temporal position.
   - Tier 1 vs Tier 2 cards combine color, border style (**solid** vs **dashed**), and explicit tier pills.
   - BH-FDR significance in the Lead-Lag heatmap adds a crisp solid outline ring (`.is-fdr-sig`) and bold weight on top of diverging fill intensity.
