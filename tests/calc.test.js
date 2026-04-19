#!/usr/bin/env node
'use strict';

/**
 * Tests independientes (sin jest) para js/calc.js.
 * Se ejecutan en Node puro: `node tests/calc.test.js`.
 * El archivo calc.js asume `window`/browser, asi que simulamos el entorno
 * minimo antes de cargarlo.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let calcSource = fs.readFileSync(path.join(__dirname, '..', 'js', 'calc.js'), 'utf8');
// El IIFE devuelve Calc pero no lo asigna a window. Lo exponemos al sandbox.
calcSource += '\n;this.Calc = Calc;';

const sandbox = { console, window: {} };
vm.createContext(sandbox);
vm.runInContext(calcSource, sandbox);

const { Calc, window: win } = sandbox;
if (!Calc || typeof Calc.recalc !== 'function') {
  console.error('FAIL: Calc no se expuso tras cargar calc.js');
  process.exit(1);
}

let pass = 0;
let fail = 0;
function t(name, cond) {
  if (cond) { pass++; return; }
  fail++;
  console.error('FAIL:', name);
}
const approx = (a, b, eps = 0.01) => Math.abs(a - b) < eps;

// 1) Tests inline de calc.js OK.
t('calc.js tests inline OK', win.__calcTestsOk === true);

// 2) API superset disponible (precio-fortuna lo usa).
t('marginFromPaid es funcion', typeof Calc.marginFromPaid === 'function');
t('purityToFactor es funcion', typeof Calc.purityToFactor === 'function');
t('formatPct es funcion', typeof Calc.formatPct === 'function');
t('normalizeMetal es funcion', typeof Calc.normalizeMetal === 'function');

// 3) marginFromPaid con escenarios reales.
t('marginFromPaid(100,60) = 40', approx(Calc.marginFromPaid(100, 60), 40));
t('marginFromPaid(100,100) = 0', approx(Calc.marginFromPaid(100, 100), 0));
t('marginFromPaid(100,120) = -20', approx(Calc.marginFromPaid(100, 120), -20));
t('marginFromPaid(0,50) = 0 (sin mercado)', Calc.marginFromPaid(0, 50) === 0);

// 4) purityToFactor: casos tipicos del historial.
t('purityToFactor "750" -> 0.75', approx(Calc.purityToFactor('750', 'oro'), 0.75));
t('purityToFactor "18K" -> 0.75', approx(Calc.purityToFactor('18K', 'oro'), 0.75));
t('purityToFactor "925" -> 0.925', approx(Calc.purityToFactor('925', 'plata'), 0.925));
t('purityToFactor "24K" -> 1', approx(Calc.purityToFactor('24K', 'oro'), 1));
t('purityToFactor null -> 1', Calc.purityToFactor(null, 'oro') === 1);
t('purityToFactor "" -> default oro 0.75', approx(Calc.purityToFactor('', 'oro'), 0.75));

// 5) formatPct.
t('formatPct(10) -> "+10,0%"', Calc.formatPct(10) === '+10,0%');
t('formatPct(-5) -> "-5,0%"', Calc.formatPct(-5) === '-5,0%');
t('formatPct(0) -> "0,0%"', Calc.formatPct(0) === '0,0%');
t('formatPct(NaN) -> "—"', Calc.formatPct(NaN) === '—');

// 6) normalizeMetal.
t('normalizeMetal "gold" -> "oro"', Calc.normalizeMetal('gold') === 'oro');
t('normalizeMetal "silver" -> "plata"', Calc.normalizeMetal('silver') === 'plata');
t('normalizeMetal "oro" -> "oro"', Calc.normalizeMetal('oro') === 'oro');

// 7) Float precision (el bug que arreglamos).
t('formatEur(0.1+0.2) -> "0,30 EUR"', Calc.formatEur(0.1 + 0.2) === '0,30 EUR');
const rfp = Calc.recalc({ metal: 'oro', purity: 1, weight: 0.01, margin: 7, price: 0, source: 'margin' });
t('recalc price con 2 decimales', Math.round(rfp.price * 100) / 100 === rfp.price);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
