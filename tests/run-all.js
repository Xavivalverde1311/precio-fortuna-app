#!/usr/bin/env node
'use strict';

/**
 * Runner agregado: corre secuencialmente todos los tests/*.test.js
 * y devuelve exit 1 si alguno falla. Sirve para `npm test`.
 *
 * QUIET=1 se pasa a los tests para que el server no imprima banner de boot.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const TESTS_DIR = __dirname;
const files = fs.readdirSync(TESTS_DIR)
  .filter((f) => f.endsWith('.test.js'))
  .sort();

if (!files.length) {
  console.error('No hay tests en tests/');
  process.exit(1);
}

let failed = 0;
for (const f of files) {
  const full = path.join(TESTS_DIR, f);
  const r = spawnSync(process.execPath, [full], {
    stdio: 'inherit',
    env: { ...process.env, QUIET: '1' },
  });
  if (r.status !== 0) failed += 1;
}

if (failed > 0) {
  console.error(`\n${failed} test file(s) FAIL`);
  process.exit(1);
}
console.log(`\n${files.length} test file(s) OK`);
