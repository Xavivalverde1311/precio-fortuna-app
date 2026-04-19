'use strict';

/**
 * Tab Precio (home):
 * - Toggle oro/plata
 * - Hero con precio live + delta 24h (GET /metal-prices)
 * - Grafica con 4 rangos (GET /metal-prices/history), SVG redibujado
 *   con los datos reales de la API.
 * - Grid de purezas: 6 oro / 3 plata, seleccionables (actualizan la calc)
 * - Calculadora bidireccional usando Calc.recalc()
 *
 * Offline / fallo de API: muestra badge "cacheado hace Xmin" con el
 * ultimo valor conocido (persistencia en localStorage).
 */
const Price = (() => {
  const GPUR = [
    { k: '24K', f: 1, m: '999' },
    { k: '22K', f: 0.916, m: '916' },
    { k: '18K', f: 0.75, m: '750' },
    { k: '14K', f: 0.585, m: '585' },
    { k: '12K', f: 0.5, m: '500' },
    { k: '9K', f: 0.375, m: '375' },
  ];
  const SPUR = [
    { k: '999', f: 1, m: 'Pura' },
    { k: '925', f: 0.925, m: 'Sterling' },
    { k: '800', f: 0.8, m: '800' },
  ];
  const PURS = { oro: GPUR, plata: SPUR };
  const CACHE_KEY = 'pf:priceCache';

  const state = {
    metal: 'oro',
    change24h: null,
    updatedAt: null,
    range: '1d',
    history: null,
    apiFailed: false,
    cachedAt: null,
    currentPurityFactor: null,
  };

  function $(id) { return document.getElementById(id); }

  // ===== Cache local de precios =====
  function loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_e) {
      return null;
    }
  }
  function saveCache(metal, data) {
    try {
      const cache = loadCache() || {};
      cache[metal] = { ...data, savedAt: Date.now() };
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch (_e) { /* ignorar quota */ }
  }

  // ===== Fetch =====
  async function loadPrices(metal) {
    const apiMetal = metal === 'oro' ? 'gold' : 'silver';
    try {
      const r = await API.getPrices(apiMetal);
      if (r && r.base_price_eur_g) {
        Calc.setBasePrice(metal, r.base_price_eur_g);
        state.change24h = r.change_pct_24h ?? null;
        state.updatedAt = r.updated_at || null;
        state.apiFailed = false;
        state.cachedAt = null;
        saveCache(metal, {
          base_price_eur_g: r.base_price_eur_g,
          change_pct_24h: state.change24h,
          updated_at: state.updatedAt,
        });
      }
    } catch (_err) {
      // Fallback al ultimo valor cacheado si existe
      const cache = loadCache() || {};
      const cached = cache[metal];
      if (cached) {
        Calc.setBasePrice(metal, cached.base_price_eur_g);
        state.change24h = cached.change_pct_24h;
        state.updatedAt = cached.updated_at;
        state.cachedAt = cached.savedAt;
      }
      state.apiFailed = true;
    }
    renderHero();
    renderPurityGrid();
    recalc('m');
  }

  async function loadHistory(range) {
    const apiMetal = state.metal === 'oro' ? 'gold' : 'silver';
    try {
      const r = await API.getHistory(apiMetal, range);
      state.history = (r && r.series) || null;
    } catch (_err) {
      state.history = null;
    }
    renderChart();
  }

  // ===== Render =====
  function renderHero() {
    const hero = $('price-hero');
    const bp = Calc.getBasePrice(state.metal);
    hero.className = 'price-hero ' + (state.metal === 'oro' ? 'hm-gold' : 'hm-silver');
    $('h-label').textContent =
      (state.metal === 'oro' ? 'Oro 24K (999)' : 'Plata 999 (Pura)') + ' por gramo';
    $('h-price').innerHTML =
      bp.toFixed(2).replace('.', ',') + '<span class="h-unit"> EUR/g</span>';

    const change = $('h-change');
    if (state.apiFailed && !state.cachedAt) {
      change.innerHTML = '<button class="retry" onclick="Price.retry()">Precio no disponible - Reintentar</button>';
    } else if (state.apiFailed && state.cachedAt) {
      const mins = Math.max(1, Math.round((Date.now() - state.cachedAt) / 60000));
      change.innerHTML = `<span class="cache-badge">&#9432; cacheado hace ${mins} min</span>`;
    } else if (state.change24h != null) {
      const up = state.change24h >= 0;
      const abs = Math.abs(state.change24h).toFixed(2).replace('.', ',');
      change.innerHTML = (up ? '&#9650;' : '&#9660;') + ' ' + (up ? '+' : '-') + abs + '% (24h)';
    } else {
      change.textContent = 'Precio actualizado';
    }
  }

  function renderPurityGrid() {
    const purs = PURS[state.metal];
    const bp = Calc.getBasePrice(state.metal);
    const gc = state.metal === 'oro' ? 'var(--gold-dark)' : '#555';
    const selBg = state.metal === 'oro' ? 'var(--gold-light)' : '#f0f0f0';
    const selBc = state.metal === 'oro' ? 'var(--gold)' : '#c0c0c0';
    const defaultIdx = state.metal === 'oro' ? 2 : 0; // 18K / 999

    $('pgrid').innerHTML = purs
      .map((p, i) => {
        const pr = (bp * p.f).toFixed(2).replace('.', ',');
        const isSel = i === defaultIdx;
        return `<div class="purity-card${isSel ? ' selected' : ''}"
          style="${isSel ? `border-color:${selBc};background:${selBg}` : ''}"
          data-f="${p.f}" data-k="${p.k}"
          onclick="Price.selPur(this)">
          <div class="karat" style="color:${gc}">${p.k}</div>
          <div class="pprice">${pr}</div>
          <div class="pct">${p.m}</div>
        </div>`;
      })
      .join('');

    state.currentPurityFactor = purs[defaultIdx].f;
  }

  function renderChart() {
    const color = state.metal === 'oro' ? '#c9a84c' : '#a0a0a0';
    $('cl').setAttribute('stroke', color);
    $('cd').setAttribute('fill', color);
    $('cs1').setAttribute('stop-color', color);
    $('cs2').setAttribute('stop-color', color);

    const series = state.history && state.history.length ? state.history : defaultSeries();
    if (!series.length) return;

    const values = series.map((s) => s.price_eur_g);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const w = 343;
    const h = 100;
    const step = series.length > 1 ? w / (series.length - 1) : w;
    const pts = series.map((s, i) => {
      const x = i * step;
      const y = h - ((s.price_eur_g - min) / range) * (h - 12) - 6;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const path = 'M' + pts.join(' L');
    const fill = `${path} L${w},${h} L0,${h} Z`;
    $('cl').setAttribute('d', path);
    $('cf').setAttribute('d', fill);

    const [lx, ly] = pts[pts.length - 1].split(',');
    $('cd').setAttribute('cx', lx);
    $('cd').setAttribute('cy', ly);
  }

  function defaultSeries() {
    // Serie sintetica si no hay datos (ligera oscilacion alrededor del precio actual)
    const bp = Calc.getBasePrice(state.metal);
    const pts = [];
    for (let i = 0; i < 18; i++) {
      const noise = Math.sin(i / 2.5) * bp * 0.015;
      pts.push({ t: i, price_eur_g: bp + noise });
    }
    return pts;
  }

  // ===== Interacciones =====
  function setMetal(metalApi) {
    const metal = Calc.normalizeMetal(metalApi);
    state.metal = metal;
    $('tog-g').className = metal === 'oro' ? 'act-gold' : '';
    $('tog-s').className = metal === 'plata' ? 'act-silver' : '';

    document.querySelectorAll('.chart-tab').forEach((tab) => {
      tab.classList.remove('active', 'ct-gold', 'ct-silver');
    });
    const activeTab = document.querySelector(`.chart-tab[data-range="${state.range}"]`)
      || document.querySelector('.chart-tab');
    activeTab.classList.add('active', metal === 'oro' ? 'ct-gold' : 'ct-silver');

    $('c-res').className = 'price-dash ' + (metal === 'oro' ? 't-oro' : 't-plata');
    const mi = $('c-mkt');
    mi.style.background = metal === 'oro' ? 'var(--gold-light)' : 'var(--silver-light)';
    mi.style.color = metal === 'oro' ? 'var(--gold-dark)' : '#505050';

    loadPrices(metal);
    loadHistory(state.range);
  }

  function setRange(range, el) {
    state.range = range;
    document.querySelectorAll('.chart-tab').forEach((tab) => {
      tab.classList.remove('active', 'ct-gold', 'ct-silver');
    });
    el.classList.add('active', state.metal === 'oro' ? 'ct-gold' : 'ct-silver');
    loadHistory(range);
  }

  function selPur(el) {
    const selBg = state.metal === 'oro' ? 'var(--gold-light)' : 'var(--silver-light)';
    const selBc = state.metal === 'oro' ? 'var(--gold)' : 'var(--silver)';
    el.parentElement.querySelectorAll('.purity-card').forEach((c) => {
      c.classList.remove('selected');
      c.style.borderColor = 'transparent';
      c.style.background = '';
    });
    el.classList.add('selected');
    el.style.borderColor = selBc;
    el.style.background = selBg;
    state.currentPurityFactor = parseFloat(el.dataset.f);
    recalc('m');
  }

  function stepMargin(d) {
    const inp = $('c-m');
    let v = parseFloat(inp.value) || 0;
    v = Math.max(0, v + d);
    inp.value = v;
    recalc('m');
  }

  function currentKaratLabel() {
    const purs = PURS[state.metal];
    const f = state.currentPurityFactor;
    const p = purs.find((x) => Math.abs(x.f - f) < 0.001);
    return p ? p.k : '—';
  }

  function recalc(src) {
    const metal = state.metal;
    const purity = state.currentPurityFactor || 1;
    const weight = parseFloat($('c-g').value) || 0;
    const margin = parseFloat($('c-m').value) || 0;
    const price = parseFloat($('c-pr').value) || 0;
    const source = src === 'p' ? 'price' : 'margin';

    const r = Calc.recalc({ metal, purity, weight, margin, price, source });

    $('c-mkt').value = Calc.formatEur(r.market);
    if (source === 'margin') {
      $('c-pr').value = r.price > 0 ? r.price.toFixed(2) : '';
    } else {
      $('c-m').value = r.margin;
    }

    renderDash(r, { metal, weight, karat: currentKaratLabel() });
  }

  function renderDash(r, ctx) {
    const box = $('c-dash');
    if (ctx.weight <= 0) {
      box.innerHTML = '<div class="pd-empty">Introduce los gramos</div>';
      return;
    }
    const mgDisp = formatMargin(r.margin);
    const perG = ctx.weight > 0 ? r.price / ctx.weight : 0;
    let h = '';
    h += `<div class="pd-row">
      <div class="pd-tag">${ctx.karat} &middot; ${ctx.weight.toFixed(2).replace('.', ',')} g</div>
      <div class="pd-market">Mercado: ${Calc.formatEur(r.market)}</div>
    </div>`;
    h += `<div class="pd-big">
      <div class="pd-big-label">Precio de compra</div>
      <div class="pd-big-price" style="${r.belowMkt ? 'color:var(--red)' : ''}">${Calc.formatEur(r.price)}</div>
    </div>`;
    h += '<div class="pd-stats">';
    h += `<div class="pd-stat"><div class="pd-stat-label">Margen</div>
      <div class="pd-stat-value ${r.belowMkt ? 'loss' : 'profit'}">${mgDisp}</div></div>`;
    h += `<div class="pd-stat"><div class="pd-stat-label">${r.belowMkt ? 'Pierdes' : 'Ganas'}</div>
      <div class="pd-stat-value ${r.belowMkt ? 'loss' : 'profit'}">${Calc.formatEur(Math.abs(r.ganancia))}</div></div>`;
    h += `<div class="pd-stat"><div class="pd-stat-label">EUR/g</div>
      <div class="pd-stat-value neutral">${perG.toFixed(2).replace('.', ',')}</div></div>`;
    h += '</div>';
    box.innerHTML = h;
  }

  function formatMargin(mg) {
    if (mg > 999) return '>999%';
    if (mg < -99) return '<-99%';
    if (Math.abs(mg) < 10) return mg.toFixed(1).replace('.', ',') + ' %';
    return Math.round(mg) + ' %';
  }

  function retry() { loadPrices(state.metal); }

  function init() { setMetal('oro'); }

  /** Expuesto para que history.js reutilice los precios actuales. */
  function currentBasePrice(metal) {
    return Calc.getBasePrice(metal);
  }

  return {
    init, setMetal, setRange, selPur, stepMargin, recalc, retry,
    state, currentBasePrice,
  };
})();
