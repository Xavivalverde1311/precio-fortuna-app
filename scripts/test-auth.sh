#!/usr/bin/env bash
#
# Tests manuales de auth contra el ERP para la shell SPA.
#
# Uso:
#   ./scripts/test-auth.sh [base_url]
#
# base_url por defecto: http://localhost:3004
#
# Comprueba 4 flujos:
#   1) GET /env.js sin auth -> 200 (asset publico).
#   2) GET /sw.js sin auth -> 200.
#   3) GET / sin cookie -> 302 redirect a /login del ERP.
#   4) GET / con cookie invalida -> 302 (tambien redirect).
#
# No ejerce el flujo de usuario autenticado con area 'precios' (requiere
# ERP real con sesion valida).
#
# Salida:
#   OK  <caso>
#   FAIL <caso> (expected <x>, got <y>)
# Exit 0 si todos OK, 1 si falla alguno.

set -euo pipefail

BASE="${1:-http://localhost:3004}"
PASS=0
FAIL=0

check() {
  local name="$1"
  local expected="$2"
  local actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "OK  $name ($actual)"
    PASS=$((PASS+1))
  else
    echo "FAIL $name (expected $expected, got $actual)"
    FAIL=$((FAIL+1))
  fi
}

status() {
  curl -s -o /dev/null -w '%{http_code}' "$@"
}

# 1) env.js publico
check 'GET /env.js publico' 200 "$(status "${BASE}/env.js")"

# 2) sw.js publico
check 'GET /sw.js publico' 200 "$(status "${BASE}/sw.js")"

# 3) / sin cookie -> nunca sirve el HTML directo (302 a login, 502/503 si
#    el ERP esta caido). Chequeamos que NO sea 200.
CODE="$(status "${BASE}/")"
if [[ "$CODE" == "200" ]]; then
  echo "FAIL GET / sin cookie NO debe ser 200 (got ${CODE})"
  FAIL=$((FAIL+1))
else
  echo "OK  GET / sin cookie NO es 200 (got ${CODE})"
  PASS=$((PASS+1))
fi

# 4) / con cookie bogus -> tampoco debe ser 200.
CODE="$(status -b 'sess=bogus' "${BASE}/")"
if [[ "$CODE" == "200" ]]; then
  echo "FAIL GET / cookie invalida NO debe ser 200 (got ${CODE})"
  FAIL=$((FAIL+1))
else
  echo "OK  GET / cookie invalida NO es 200 (got ${CODE})"
  PASS=$((PASS+1))
fi

echo ""
echo "Total: ${PASS} OK, ${FAIL} FAIL"
if [[ "$FAIL" -gt 0 ]]; then exit 1; fi
