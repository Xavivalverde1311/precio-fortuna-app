#!/usr/bin/env node
'use strict';

/**
 * Bump centralizado de la version de cache-busting.
 *
 * Uso:
 *   node scripts/bump-version.js <nueva>
 *
 * Actualiza en un solo paso:
 *   - index.html:      todos los `?v=N`.
 *   - sw.js:           CACHE_NAME = 'precio-fortuna-vN', STATIC_ASSETS `?v=N`.
 *
 * Detecta automaticamente la version actual (lee de index.html). Aborta si
 * ya estamos en esa version. No hace git commit — el usuario decide cuando.
 */

const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');

function readFile(rel) { return fs.readFileSync(path.join(APP_ROOT, rel), 'utf8'); }
function writeFile(rel, content) { fs.writeFileSync(path.join(APP_ROOT, rel), content); }

function detectCurrentVersion() {
  const html = readFile('index.html');
  const m = html.match(/\?v=(\d+)/);
  return m ? Number(m[1]) : null;
}

function bumpFile(rel, currentV, nextV) {
  const before = readFile(rel);
  const after = before.replace(new RegExp(`\\?v=${currentV}\\b`, 'g'), `?v=${nextV}`);
  if (after === before) return { rel, changes: 0 };
  writeFile(rel, after);
  const changes = (before.match(new RegExp(`\\?v=${currentV}\\b`, 'g')) || []).length;
  return { rel, changes };
}

function bumpSwCacheName(currentV, nextV) {
  const before = readFile('sw.js');
  const pattern = new RegExp(`precio-fortuna-v${currentV}\\b`, 'g');
  const after = before.replace(pattern, `precio-fortuna-v${nextV}`);
  if (after === before) return { rel: 'sw.js (CACHE_NAME)', changes: 0 };
  writeFile('sw.js', after);
  return { rel: 'sw.js (CACHE_NAME)', changes: (before.match(pattern) || []).length };
}

function main() {
  const arg = process.argv[2];
  if (!arg || !/^\d+$/.test(arg)) {
    console.error('Uso: node scripts/bump-version.js <numero>');
    process.exit(1);
  }
  const nextV = Number(arg);
  const currentV = detectCurrentVersion();
  if (currentV == null) {
    console.error('No se pudo detectar la version actual en index.html');
    process.exit(1);
  }
  if (currentV === nextV) {
    console.error(`Ya estas en la version ${nextV}. Nada que hacer.`);
    process.exit(0);
  }

  const results = [
    bumpFile('index.html', currentV, nextV),
    bumpFile('sw.js', currentV, nextV),
    bumpSwCacheName(currentV, nextV),
  ];

  const total = results.reduce((s, r) => s + r.changes, 0);
  console.log(`[bump-version] ${currentV} -> ${nextV} (${total} sustituciones):`);
  for (const r of results) console.log(`  ${r.rel}: ${r.changes}`);
  console.log('\nAhora revisa el diff y commitea:');
  console.log('  git diff');
  console.log(`  git commit -am "chore: bump cache-busting a v${nextV}"`);
}

main();
