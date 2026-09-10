'use strict';

/**
 * App - navegacion entre 2 tabs (Precio, Compras).
 * Esta app solo es lectura, no tiene wizard de compra.
 */
const App = (() => {
  const state = { screen: 'price' };

  function $(id) { return document.getElementById(id); }

  function switchScreen(n) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    $('screen-' + n).classList.add('active');
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    $('nav-' + n).classList.add('active');
    state.screen = n;

    const titles = {
      price: 'Precio en tiempo real',
      history: 'Compras registradas',
    };
    $('header-sub').textContent = titles[n] || '';

    if (n === 'history') History.load();
    document.querySelector('.content-area')?.scrollTo?.(0, 0);
  }

  function toast(msg, type) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (type === 'error' ? ' error' : type === 'warn' ? ' warn' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.className = 'toast'; }, 3000);
  }

  function init() {
    const back = $('back-to-today');
    if (back) back.href = window.__SESSION__?.returnUrl || '/';
    Price.init();
    switchScreen('price');
  }

  return { init, switchScreen, toast, state };
})();

document.addEventListener('DOMContentLoaded', App.init);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
