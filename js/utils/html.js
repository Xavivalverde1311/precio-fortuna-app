'use strict';

/**
 * Utilidades de HTML compartidas entre oroclub-app y precio-fortuna-app.
 *
 * FUENTE UNICA en /shared/utils/html.js. Sincronizar con `npm run sync-shared`.
 *
 * Exporta:
 *   escapeHtml(str) — escapa los 5 caracteres inseguros (& < > " ') para
 *   interpolar en atributos HTML o contenido de elementos sin crear XSS.
 *
 * Funciona igual en navegador y en node (sin dependencias).
 */

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// En navegador: expone en window.HtmlUtils (no hay import/export sin build step).
if (typeof window !== 'undefined') {
  window.HtmlUtils = Object.assign(window.HtmlUtils || {}, { escapeHtml });
}

// En node: export CommonJS.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { escapeHtml };
}
