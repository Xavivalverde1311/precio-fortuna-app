'use strict';

/**
 * Tab Compras:
 *
 * - Summary card arriba con totales de HOY (pagado, valor mercado, margen medio).
 * - Lista agrupada por fecha de compras. Cada card es 3 niveles:
 *     cabecera (avatar + nombre + op/pureza/hora + badge margen),
 *     cuerpo (piezas, peso, total pagado),
 *     pie (valor mercado tachado).
 *
 * Para obtener las piezas detalladas (material/purity/weight_g) el listing
 * ligero no trae piezas, asi que hacemos GET /gold-purchases/:id para cada
 * compra visible. Cachemos el detalle en memoria durante la sesion.
 *
 * Los precios actuales de oro y plata se leen de Calc (los ha cargado
 * Price.init() antes, o los leemos via API.getPrices aqui si hace falta).
 */
const History = (() => {
  const state = {
    loaded: false,
    items: [],          // lista ligera
    detailed: new Map(),// id -> purchase con piezas
    goldBp: null,
    silverBp: null,
  };

  function $(id) { return document.getElementById(id); }

  async function load() {
    const box = $('history-list');
    box.innerHTML = '<div class="empty-state">Cargando...</div>';

    if (!API.isConfigured()) {
      box.innerHTML = '<div class="error-state">API key no configurada. Revisa el servidor.</div>';
      return;
    }

    // Asegurar que tenemos precios actuales para los dos metales
    await ensureBasePrices();

    try {
      const res = await API.getPurchases({ year: new Date().getFullYear(), limit: 50 });
      const items = res.data || [];
      state.items = items;

      if (!items.length) {
        box.innerHTML = '<div class="empty-state">No hay compras registradas este ano.</div>';
        return;
      }

      // Cargar detalle (piezas) en paralelo - limitado al listado visible
      await Promise.all(items.map((p) => loadDetail(p.id).catch(() => null)));

      render();
      state.loaded = true;
    } catch (err) {
      box.innerHTML = `<div class="error-state">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function ensureBasePrices() {
    try {
      // Si Price.js ya los cargo, basta con preguntar a Calc.
      const gold = Calc.getBasePrice('oro');
      const silver = Calc.getBasePrice('plata');
      state.goldBp = gold;
      state.silverBp = silver;

      // Si alguno parece placeholder, re-pedirlos
      if (!gold || !silver) {
        const [g, s] = await Promise.all([
          API.getPrices('gold').catch(() => null),
          API.getPrices('silver').catch(() => null),
        ]);
        if (g && g.base_price_eur_g) {
          Calc.setBasePrice('oro', g.base_price_eur_g);
          state.goldBp = g.base_price_eur_g;
        }
        if (s && s.base_price_eur_g) {
          Calc.setBasePrice('plata', s.base_price_eur_g);
          state.silverBp = s.base_price_eur_g;
        }
      }
    } catch (_e) { /* seguir con defaults */ }
  }

  async function loadDetail(id) {
    if (state.detailed.has(id)) return state.detailed.get(id);
    try {
      const r = await API.getPurchase(id);
      const data = r.data || r;
      state.detailed.set(id, data);
      return data;
    } catch (_e) {
      return null;
    }
  }

  /**
   * Calcula valor de mercado de una compra sumando por pieza:
   *   market_piece = basePrice(material) * purityFactor * weight_g
   * Si un material no es oro/plata, se ignora (valor 0 en ese componente).
   */
  function marketValue(purchase) {
    const pieces = purchase.pieces || [];
    let total = 0;
    for (const p of pieces) {
      const mat = Calc.normalizeMetal(p.material || 'oro');
      if (mat !== 'oro' && mat !== 'plata') continue;
      const bp = Calc.getBasePrice(mat);
      const purFactor = Calc.purityToFactor(p.purity, mat);
      const w = Number(p.weight_g) || 0;
      total += bp * purFactor * w;
    }
    return total;
  }

  function render() {
    const box = $('history-list');
    const todayIso = new Date().toISOString().slice(0, 10);

    // ====== Summary de hoy ======
    const todayPurchases = state.items.filter(
      (p) => (p.operationDate || p.operation_date || '') === todayIso,
    );
    let totalPaid = 0;
    let totalMarket = 0;
    let totalPieces = 0;
    let totalWeight = 0;
    for (const p of todayPurchases) {
      const det = state.detailed.get(p.id) || p;
      totalPaid += Number(det.totalPaid || det.total_paid || 0);
      totalMarket += marketValue(det);
      totalPieces += (det.pieces?.length) || 0;
      totalWeight += Number(det.totalWeightGrams || det.total_weight_grams || 0);
    }
    const avgMargin = totalMarket > 0 ? ((totalMarket - totalPaid) / totalMarket) * 100 : 0;

    let html = renderSummary({
      today: todayIso,
      count: todayPurchases.length,
      weight: totalWeight,
      totalPaid,
      totalMarket,
      avgMargin,
    });

    // ====== Lista agrupada por fecha ======
    const groups = {};
    state.items.forEach((p) => {
      const d = p.operationDate || p.operation_date || '';
      (groups[d] = groups[d] || []).push(p);
    });
    const dates = Object.keys(groups).sort().reverse();

    for (const d of dates) {
      html += `<div class="date-header">${escapeHtml(formatDateHeader(d))}</div>`;
      for (const p of groups[d]) {
        const det = state.detailed.get(p.id) || p;
        html += renderCard(det);
      }
    }

    box.innerHTML = html;
  }

  function renderSummary(s) {
    const marginCls = s.avgMargin >= 0 ? 'sc-positive' : 'sc-negative';
    const marginStr = Calc.formatPct(s.avgMargin, 1);
    const paid = Calc.formatEur(s.totalPaid);
    const market = Calc.formatEur(s.totalMarket);
    const sub = s.count === 0
      ? 'Sin compras hoy'
      : `Total pagado &middot; ${s.count} compra${s.count !== 1 ? 's' : ''} &middot; ${s.weight.toFixed(2).replace('.', ',')} g`;
    return `<div class="summary-card">
      <div class="sc-title">Hoy, ${formatDateLong(s.today)}</div>
      <div class="sc-amount">${paid}</div>
      <div class="sc-sub">${sub}</div>
      <div class="sc-grid">
        <div class="sc-stat">
          <div class="sc-stat-label">Valor mercado</div>
          <div class="sc-stat-value">${market}</div>
        </div>
        <div class="sc-stat">
          <div class="sc-stat-label">Margen medio</div>
          <div class="sc-stat-value ${marginCls}">${s.count > 0 ? marginStr : '—'}</div>
        </div>
      </div>
    </div>`;
  }

  function renderCard(p) {
    const name = p.sellerName || p.seller_name || '—';
    const op = p.operationNumber || p.operation_number || '';
    const time = formatTime(p.capturedAt || p.captured_at || p.createdAt || p.created_at);
    const paid = Number(p.totalPaid || p.total_paid || 0);
    const pieces = p.pieces || [];
    const piecesCount = pieces.length || Number(p.piecesCount || p.pieces_count || 0);
    const weight = Number(p.totalWeightGrams || p.total_weight_grams || 0);
    const mainPur = pieces[0]?.purity || '';

    const market = marketValue(p);
    const margin = Calc.marginFromPaid(market, paid);
    const marginCls = margin >= 0 ? '' : 'loss';
    const marginStr = market > 0 ? Calc.formatPct(margin, 1) : '—';

    const initials = avatarInitials(name);
    const hasMarket = market > 0;

    return `<div class="history-item">
      <div class="hi-head">
        <div class="hi-avatar">${escapeHtml(initials)}</div>
        <div class="hi-head-info">
          <div class="hi-name">${escapeHtml(name)}</div>
          <div class="hi-op">${escapeHtml(op)}${mainPur ? ' &middot; ' + escapeHtml(String(mainPur)) : ''}${time ? ' &middot; ' + time : ''}</div>
        </div>
        ${hasMarket ? `<div class="hi-badge-margin ${marginCls}">${marginStr}</div>` : ''}
      </div>
      <div class="hi-body">
        <div class="hi-body-left">
          <div class="hi-stat"><strong>${piecesCount || 0}</strong>pieza${piecesCount !== 1 ? 's' : ''}</div>
          <div class="hi-stat"><strong>${weight.toFixed(2).replace('.', ',')} g</strong>peso</div>
        </div>
        <div class="hi-amount">${Calc.formatEur(paid)}</div>
      </div>
      ${hasMarket ? `<div class="hi-foot">
        <span class="hi-foot-label">Valor mercado</span>
        <span class="hi-foot-value">${Calc.formatEur(market)}</span>
      </div>` : ''}
    </div>`;
  }

  // ===== Helpers =====
  function avatarInitials(name) {
    if (!name) return '—';
    const parts = String(name).trim().split(/\s+/).slice(0, 2);
    return parts.map((p) => p[0] || '').join('').toUpperCase() || '—';
  }

  function formatDateHeader(iso) {
    if (!iso) return 'Sin fecha';
    const todayIso = new Date().toISOString().slice(0, 10);
    const yIso = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (iso === todayIso) return 'Hoy &middot; ' + formatDateShort(iso);
    if (iso === yIso) return 'Ayer &middot; ' + formatDateShort(iso);
    return formatDateShort(iso);
  }

  function formatDateShort(iso) {
    try {
      return new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: 'long', year: 'numeric' });
    } catch (_e) { return iso; }
  }

  function formatDateLong(iso) {
    try {
      return new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: 'long', year: 'numeric' });
    } catch (_e) { return iso; }
  }

  function formatTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    } catch (_e) { return ''; }
  }

  function escapeHtml(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  return { load, state };
})();
