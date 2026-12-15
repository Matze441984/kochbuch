import { get } from './api.js';
import { h } from './dom.js';

export const state = { user: null, households: [], householdId: null };

const HH_KEY = 'kb_household';

export async function loadMe() {
  const me = await get('/me');
  state.user = me.user;
  state.households = me.households;
  let saved = null;
  try { saved = Number(localStorage.getItem(HH_KEY)); } catch { /* egal */ }
  const ids = me.households.map((x) => x.id);
  state.householdId = ids.includes(saved) ? saved : (ids[0] ?? null);
  try { localStorage.setItem('kb_me', JSON.stringify(me)); } catch { /* egal */ }
}

export function loadMeFromCache() {
  try {
    const me = JSON.parse(localStorage.getItem('kb_me') || 'null');
    if (!me) return false;
    state.user = me.user;
    state.households = me.households;
    const saved = Number(localStorage.getItem(HH_KEY));
    const ids = me.households.map((x) => x.id);
    state.householdId = ids.includes(saved) ? saved : (ids[0] ?? null);
    return true;
  } catch { return false; }
}

export function setHousehold(id) {
  state.householdId = id;
  try { localStorage.setItem(HH_KEY, String(id)); } catch { /* egal */ }
}

export const householdName = () => state.households.find((x) => x.id === state.householdId)?.name ?? '';

// ---- Farbschema ----
export function getTheme() {
  try { return localStorage.getItem('kb_theme') || 'system'; } catch { return 'system'; }
}
export function setTheme(t) {
  try {
    if (t === 'system') localStorage.removeItem('kb_theme'); else localStorage.setItem('kb_theme', t);
  } catch { /* egal */ }
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  else document.documentElement.removeAttribute('data-theme');
}

// ---- Hinweise ----
let toastTimer = 0;
export function toast(msg, kind = '') {
  let box = document.getElementById('toast');
  if (!box) {
    box = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  box.textContent = msg;
  box.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = 'toast'; }, 3200);
}

// ---- Abmelden: alle lokalen Daten dieses Geräts entfernen ----
export async function wipeLocal() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('kb_') && k !== 'kb_theme') localStorage.removeItem(k);
  } catch { /* egal */ }
  try {
    if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    for (const r of regs ?? []) await r.unregister();
  } catch { /* egal */ }
}
