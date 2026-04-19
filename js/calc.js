'use strict';

/**
 * Precio Fortuna - calculo bidireccional precio <-> margen.
 * Misma formula que oroclub-app, reducida a los metales oro/plata
 * (esta app no registra piezas de material 'otro').
 *
 *   mercado  = basePrice * purityFactor * weight
 *   margen % = ((precio - mercado) / mercado) * 100
 *   precio   = mercado * (1 + margen/100)
 *
 * Invariantes:
 *   - Si source === 'margin' -> el margen manda, recalculamos precio.
 *   - Si source === 'price'  -> el precio manda, recalculamos margen.
 *   - Si weight <= 0 o mercado = 0 -> devolvemos valores vacios sin dividir.
 *   - belowMkt = precio < mercado
 *
 * Para calcular margen de una pieza historica ya registrada usamos
 *   marginFromPaid(market, paidPrice)
 *
 * Tests inline al final del modulo.
 */
const Calc = (() => {
  const BASE_PRICES = { oro: 132.11, plata: 2.21 };

  function normalizeMetal(m) {
    if (m === 'gold' || m === 'oro') return 'oro';
    if (m === 'silver' || m === 'plata') return 'plata';
    return m;
  }

  function basePrice(metal) {
    const key = normalizeMetal(metal);
    if (key === 'oro') return BASE_PRICES.oro;
    if (key === 'plata') return BASE_PRICES.plata;
    return 0;
  }

  function setBasePrice(metal, value) {
    const key = normalizeMetal(metal);
    if (key === 'oro' || key === 'plata') BASE_PRICES[key] = Number(value) || BASE_PRICES[key];
  }

  function getBasePrice(metal) {
    return basePrice(metal);
  }

  /**
   * Recalcula precio o margen segun que fuente cambio.
   * @param {object} input
   *   - metal: 'oro'|'plata'
   *   - purity: factor [0..1]
   *   - weight: gramos
   *   - margin: porcentaje actual del input (0-999)
   *   - price: precio actual del input
   *   - source: 'margin'|'price'
   * @returns {{price, margin, market, ganancia, belowMkt}}
   */
  function recalc({ metal, purity, weight, margin, price, source }) {
    const bp = basePrice(metal);
    const pur = Number(purity) || 1;
    const wt = Math.max(0, Number(weight) || 0);
    let mg = Number(margin);
    let pr = Math.max(0, Number(price) || 0);
    if (!Number.isFinite(mg)) mg = 0;

    const market = bp * pur * wt;

    if (market <= 0) {
      return { price: 0, margin: mg, market: 0, ganancia: 0, belowMkt: false };
    }

    if (source === 'price') {
      mg = ((pr - market) / market) * 100;
      mg = Math.round(mg * 2) / 2;
    } else {
      pr = market * (1 + mg / 100);
      if (pr < 0) pr = 0;
      // Evita artefactos de coma flotante (ej. 0.1+0.2 -> 0.300000...04).
      // Redondeamos a centimos, que es la precision en EUR.
      pr = Math.round(pr * 100) / 100;
    }

    const ganancia = pr - market;
    const belowMkt = pr < market - 0.005;

    return { price: pr, margin: mg, market, ganancia, belowMkt };
  }

  /**
   * Dado un mercado y un precio pagado, calcula el margen del comprador.
   *   margen_comprador = ((mercado - pagado) / mercado) * 100
   * Positivo = se pago por debajo del mercado (ganamos).
   */
  function marginFromPaid(market, paid) {
    if (!market || market <= 0) return 0;
    return ((market - paid) / market) * 100;
  }

  /**
   * Convierte string de pureza (ej "750", "18K", "925") a factor decimal.
   * Para las compras historicas el backend guarda purity como string suelto.
   */
  function purityToFactor(purity, metal) {
    if (purity == null) return 1;
    const s = String(purity).trim().toUpperCase();
    // Quilates (oro): NK o N.NK. Probamos primero por que "24K" tambien
    // parsearia como milesimas si no lo detectamos antes.
    const mKt = s.match(/^(\d+(?:\.\d+)?)K$/);
    if (mKt) {
      const k = parseFloat(mKt[1]);
      return k / 24;
    }
    // Milesimas (numero puro: 750, 925, 999, etc.)
    if (/^\d+$/.test(s)) {
      const numMill = parseInt(s, 10);
      if (numMill >= 1 && numMill <= 1000) {
        return numMill / 1000;
      }
    }
    return normalizeMetal(metal) === 'plata' ? 0.925 : 0.75;
  }

  function formatEur(n) {
    if (!Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 100000) return Math.round(n).toLocaleString('es-ES') + ' EUR';
    if (abs >= 10000) return n.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' EUR';
    return n.toFixed(2).replace('.', ',') + ' EUR';
  }

  function formatPct(n, decimals = 1) {
    if (!Number.isFinite(n)) return '—';
    const sign = n > 0 ? '+' : '';
    return sign + n.toFixed(decimals).replace('.', ',') + '%';
  }

  return {
    recalc,
    marginFromPaid,
    purityToFactor,
    basePrice,
    setBasePrice,
    getBasePrice,
    formatEur,
    formatPct,
    normalizeMetal,
    BASE_PRICES,
  };
})();

/* ===== Tests inline (solo console.log/assert; no rompen produccion) ===== */
(function runCalcTests() {
  const results = [];
  const approxEq = (a, b, eps = 0.01) => Math.abs(a - b) < eps;
  const t = (name, cond) => results.push({ name, ok: !!cond });

  // 1. Margen 10% sobre oro 24K 1g -> precio = base * 1.1
  let r = Calc.recalc({ metal: 'oro', purity: 1, weight: 1, margin: 10, price: 0, source: 'margin' });
  t('margen 10 oro 1g -> precio +10% sobre mercado', approxEq(r.price, Calc.getBasePrice('oro') * 1.1));
  t('margen 10 no es belowMkt', r.belowMkt === false);

  // 2. Precio escrito 20% por encima del mercado -> margen 20
  r = Calc.recalc({ metal: 'oro', purity: 1, weight: 1, margin: 0, price: Calc.getBasePrice('oro') * 1.2, source: 'price' });
  t('precio 20% por encima -> margen ~20', approxEq(r.margin, 20));

  // 3. Precio menor que mercado -> belowMkt
  r = Calc.recalc({ metal: 'oro', purity: 1, weight: 1, margin: -10, price: 0, source: 'margin' });
  t('margen negativo -> belowMkt', r.belowMkt === true);

  // 4. Peso 0 -> sin division por cero
  r = Calc.recalc({ metal: 'oro', purity: 1, weight: 0, margin: 10, price: 0, source: 'margin' });
  t('peso 0 -> market = 0', r.market === 0);

  // 5. Plata 925 con 10g
  const silver = Calc.getBasePrice('plata');
  r = Calc.recalc({ metal: 'plata', purity: 0.925, weight: 10, margin: 0, price: 0, source: 'margin' });
  t('plata 925 10g market correcto', approxEq(r.market, silver * 0.925 * 10));
  t('margen 0 plata -> precio = mercado', approxEq(r.price, r.market));

  // 6. marginFromPaid (calculo para historial)
  // mercado 100, pagado 60 -> margen del comprador = 40%
  t('marginFromPaid 100/60 = 40', approxEq(Calc.marginFromPaid(100, 60), 40));
  t('marginFromPaid con mercado 0 = 0', Calc.marginFromPaid(0, 50) === 0);

  // 7. purityToFactor
  t('purityToFactor "750" -> 0.75', approxEq(Calc.purityToFactor('750', 'oro'), 0.75));
  t('purityToFactor "18K" -> 0.75', approxEq(Calc.purityToFactor('18K', 'oro'), 0.75));
  t('purityToFactor "925" -> 0.925', approxEq(Calc.purityToFactor('925', 'plata'), 0.925));
  t('purityToFactor "24K" -> 1', approxEq(Calc.purityToFactor('24K', 'oro'), 1));

  // 8. Formateo euro
  t('format 1.2 -> "1,20 EUR"', Calc.formatEur(1.2) === '1,20 EUR');
  t('format 0 -> "0,00 EUR"', Calc.formatEur(0) === '0,00 EUR');

  // 9. Metal alias
  t('normalizeMetal "gold" -> "oro"', Calc.normalizeMetal('gold') === 'oro');
  t('normalizeMetal "silver" -> "plata"', Calc.normalizeMetal('silver') === 'plata');

  // 10. Float precision: sumas imprecisas deben formatear a 2 decimales limpios.
  t('format 0.1+0.2 = "0,30 EUR"', Calc.formatEur(0.1 + 0.2) === '0,30 EUR');
  const rfp = Calc.recalc({ metal: 'oro', purity: 1, weight: 0.01, margin: 7, price: 0, source: 'margin' });
  t('recalc price redondeado a centimos', Math.round(rfp.price * 100) / 100 === rfp.price);

  const failed = results.filter((x) => !x.ok);
  if (failed.length) {
    console.warn('[Calc tests] FALLOS:', failed.map((f) => f.name));
  } else {
    console.log(`[Calc tests] ${results.length} OK`);
  }
  if (typeof window !== 'undefined') window.__calcTestsOk = failed.length === 0;
})();
