import { h, icon, clear } from './dom.js';
import { state, loadMe, loadMeFromCache, toast } from './state.js';
import { syncAll, cachedLists } from './lists.js';
import { homeView } from './views/home.js';
import { recipesView } from './views/recipes.js';
import { recipeView, variantView } from './views/recipe.js';
import { cookView } from './views/cook.js';
import { printView } from './views/print.js';
import { importView } from './views/import.js';
import { editorView } from './views/editor.js';
import { shoppingView } from './views/shopping.js';
import { collectionView } from './views/collection.js';
import { profileView, adminView } from './views/profile.js';

const TABS = [
  ['start', '#/', 'Start', 'home'],
  ['rezepte', '#/rezepte', 'Rezepte', 'book'],
  ['einkauf', '#/einkauf', 'Einkauf', 'cart'],
  ['sammlung', '#/sammlung', 'Sammlung', 'heart'],
  ['profil', '#/profil', 'Profil', 'user'],
];

// Pfadmuster -> { tab, view }
const ROUTES = [
  [/^\/?$/, 'start', homeView, []],
  [/^\/rezepte$/, 'rezepte', recipesView, []],
  [/^\/neu$/, 'rezepte', editorView, []],
  [/^\/import$/, 'rezepte', importView, []],
  [/^\/rezept\/([^/]+)$/, 'rezepte', recipeView, ['id']],
  [/^\/rezept\/([^/]+)\/kochen$/, 'rezepte', cookView, ['id']],
  [/^\/rezept\/([^/]+)\/bearbeiten$/, 'rezepte', editorView, ['id']],
  [/^\/rezept\/([^/]+)\/drucken$/, 'rezepte', printView, ['id']],
  [/^\/variante\/([^/]+)\/drucken$/, 'sammlung', printView, ['vid']],
  [/^\/variante\/([^/]+)$/, 'sammlung', variantView, ['id']],
  [/^\/variante\/([^/]+)\/kochen$/, 'sammlung', cookView, ['vid']],
  [/^\/einkauf$/, 'einkauf', shoppingView, []],
  [/^\/einkauf\/(\d+)$/, 'einkauf', shoppingView, ['id']],
  [/^\/sammlung$/, 'sammlung', collectionView, []],
  [/^\/profil$/, 'profil', profileView, []],
  [/^\/profil\/verwaltung$/, 'profil', adminView, []],
];

const appRoot = document.getElementById('app');
const view = h('main', { id: 'view', class: 'view', tabindex: '-1' });
const banner = h('div', { class: 'offline-banner', role: 'status', hidden: true }, icon('wifi', 16), 'Offline – Rezepte und Listen gehen weiter, Änderungen werden später abgeglichen.');
const nav = h('nav', { class: 'nav', 'aria-label': 'Hauptmenü' },
  h('div', { class: 'nav-brand' }, h('img', { src: '/icons/icon.svg', alt: '', width: '36', height: '36' }), h('span', null, 'Kochbuch')),
  ...TABS.map(([key, href, label, ic]) => h('a', { class: 'nav-item', href, 'data-tab': key }, icon(ic, 24), h('span', null, label))));
const shell = h('div', { class: 'shell' }, nav, h('div', { class: 'content' }, banner, view));

let current = null;
let navToken = 0;

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path: path.replace(/\/+$/, '') || '/', query: new URLSearchParams(qs ?? '') };
}

async function route() {
  const token = ++navToken;
  const { path, query } = parseHash();
  let match = null;
  for (const [re, tab, fn, names] of ROUTES) {
    const m = path.match(re);
    if (m) { match = { tab, fn, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) }; break; }
  }
  if (current?.destroy) { try { current.destroy(); } catch { /* egal */ } }
  current = null;
  if (!match) { location.hash = '#/'; return; }

  document.querySelectorAll('.nav-item').forEach((a) => {
    const on = a.dataset.tab === match.tab;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  clear(view).append(h('div', { class: 'loading', role: 'status' }, 'Lädt …'));

  let result;
  try { result = await match.fn({ params: match.params, query }); } catch (e) {
    console.error(e);
    result = h('div', { class: 'page' }, h('h1', null, 'Hoppla'), h('p', { class: 'muted' }, e.message || 'Hier ist etwas schiefgelaufen.'), h('a', { class: 'btn', href: '#/' }, 'Zur Startseite'));
  }
  if (token !== navToken) { result?.destroy?.(); return; } // inzwischen woanders hingeklickt
  const el = result instanceof Node ? result : result.el;
  current = result instanceof Node ? null : result;
  document.body.classList.toggle('cooking', !!current?.fullscreen);
  clear(view).append(el);
  window.scrollTo({ top: 0 });
}

function updateOnline() {
  banner.hidden = navigator.onLine;
}

async function boot() {
  try {
    await loadMe();
  } catch (e) {
    if (e.offline && loadMeFromCache()) { /* offline weiter mit dem letzten Stand */ } else {
      appRoot.append(h('div', { class: 'page' }, h('h1', null, 'Keine Verbindung'), h('p', { class: 'muted' }, 'Beim ersten Start braucht die App kurz eine Verbindung zum Server.'), h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Erneut versuchen')));
      return;
    }
  }
  appRoot.append(shell);
  updateOnline();
  window.addEventListener('online', () => { updateOnline(); toast('Wieder online.', 'ok'); });
  window.addEventListener('offline', updateOnline);
  window.addEventListener('hashchange', route);
  route();
  cachedLists(); // Liste vorladen
  syncAll().catch(() => {});

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((e) => console.warn('Service Worker:', e));
  }
}

boot();
