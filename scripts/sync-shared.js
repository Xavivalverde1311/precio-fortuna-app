#!/usr/bin/env node
'use strict';

/**
 * Copia los ficheros compartidos desde /shared (checkout monorepo) a esta app.
 *
 * Uso (desde precio-fortuna-app):
 *   npm run sync-shared
 *
 * La fuente unica vive en `../shared` (FUERA de este repo, solo existe en el
 * checkout de desarrollo). Cada PWA guarda su copia commiteada en `js/` para
 * que el deploy no dependa del monorepo.
 *
 * Filosofia: editar en /shared -> ejecutar sync-shared en cada app antes de
 * commitear. El script verifica con SHA-256 que la copia es identica al
 * original antes de dar por buena la operacion.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const APP_ROOT = path.resolve(__dirname, '..');
const SHARED = path.resolve(APP_ROOT, '..', 'shared');

const FILES = [
  { src: 'calc.js', dest: 'js/calc.js' },
  { src: 'utils/html.js', dest: 'js/utils/html.js', optional: true },
];

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function copyOne({ src, dest, optional }) {
  const srcPath = path.join(SHARED, src);
  const destPath = path.join(APP_ROOT, dest);
  if (!fs.existsSync(srcPath)) {
    if (optional) return { skipped: true };
    console.error(`[sync-shared] FAIL: no existe ${srcPath}`);
    console.error('  Esperado: checkout del monorepo ERP con /shared junto a esta app.');
    process.exit(1);
  }
  const data = fs.readFileSync(srcPath);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, data);
  const dataOut = fs.readFileSync(destPath);
  if (sha256(data) !== sha256(dataOut)) {
    console.error(`[sync-shared] FAIL: hashes no coinciden ${src} -> ${dest}`);
    process.exit(1);
  }
  return { src, dest, sha: sha256(data).slice(0, 12) };
}

const results = [];
for (const entry of FILES) {
  const r = copyOne(entry);
  if (!r.skipped) results.push(r);
}
console.log(`[sync-shared] ${results.length} ficheros copiados:`);
for (const r of results) console.log(`  ${r.src} -> ${r.dest} (${r.sha})`);
