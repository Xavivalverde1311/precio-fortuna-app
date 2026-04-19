'use strict';

/**
 * Wrapper fetch con X-API-Key. Todas las llamadas pasan por aqui.
 * Expone GETs contra el ERP: metal-prices, history, gold-purchases.
 * Esta app es solo lectura; no exponemos POST/PUT/DELETE.
 */
const API = {
  apiUrl: (window.__ENV__ && window.__ENV__.apiUrl) || 'https://erp.fortuna24.es/api/v1',
  apiKey: (window.__ENV__ && window.__ENV__.apiKey) || '',

  isConfigured() {
    return Boolean(this.apiKey);
  },

  async request(method, path, { timeout = 15000 } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(`${this.apiUrl}${path}`, {
        method,
        headers: { 'X-API-Key': this.apiKey },
        signal: ctrl.signal,
      });
      const txt = await res.text();
      const json = txt ? JSON.parse(txt) : {};
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      return json;
    } finally {
      clearTimeout(t);
    }
  },

  // ===== Precios live =====
  // GET /metal-prices?metal=gold|silver
  // -> { base_price_eur_g, change_pct_24h, updated_at, source, cached }
  getPrices(metal = 'gold') {
    return this.request('GET', `/metal-prices?metal=${encodeURIComponent(metal)}`);
  },

  // ===== Historico =====
  // GET /metal-prices/history?metal=gold|silver&range=1d|1w|1m|1y
  // -> { metal, range, series: [{t, price_eur_g}], source }
  getHistory(metal = 'gold', range = '1d') {
    return this.request('GET', `/metal-prices/history?metal=${encodeURIComponent(metal)}&range=${encodeURIComponent(range)}`);
  },

  // ===== Compras de oro =====
  // GET /gold-purchases?year=YYYY&limit=N
  // -> { ok, data: [...], count }
  getPurchases({ year, limit = 50, offset = 0 } = {}) {
    const params = new URLSearchParams();
    if (year) params.set('year', year);
    params.set('limit', limit);
    if (offset) params.set('offset', offset);
    return this.request('GET', `/gold-purchases?${params.toString()}`);
  },

  // GET /gold-purchases/:id (trae piezas detalladas)
  // -> { ok, data: { ..., pieces: [{material, purity, weight_g, unit_price_eur, ...}] } }
  getPurchase(id) {
    return this.request('GET', `/gold-purchases/${id}`);
  },
};
