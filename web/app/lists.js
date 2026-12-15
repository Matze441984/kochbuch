// Einkaufslisten: lokal gespeichert, Abgleich mit dem Server, sobald eine Verbindung besteht.
import { get, post, ApiError } from './api.js';
import { newItemId, norm } from './util.js';

const INDEX_KEY = 'kb_lists';
const itemsKey = (id) => `kb_list_${id}`;

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Speicher voll */ }
};

export const cachedLists = () => read(INDEX_KEY, []);

export async function refreshLists() {
  const { lists } = await get('/lists');
  write(INDEX_KEY, lists);
  return lists;
}

/** Lokaler Stand einer Liste: { items: [...], dirty: { id: true } } */
export function localList(listId) {
  return read(itemsKey(listId), { items: [], dirty: {} });
}

export const visibleItems = (listId) => localList(listId).items.filter((i) => !i.deleted);

const listeners = new Set();
export function onListChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notify = (listId) => listeners.forEach((fn) => fn(listId));

function mutate(listId, fn) {
  const data = localList(listId);
  fn(data);
  write(itemsKey(listId), data);
  notify(listId);
  scheduleSync(listId);
}

const touch = (data, item) => {
  item.updatedAt = Date.now();
  data.dirty[item.id] = true;
};

export function addItem(listId, name, amount = '') {
  const clean = name.trim().slice(0, 120);
  if (!clean) return false;
  mutate(listId, (data) => {
    const item = { id: newItemId(), name: clean, amount: amount.trim().slice(0, 40), done: false, deleted: false, updatedAt: 0 };
    touch(data, item);
    data.items.push(item);
  });
  return true;
}

/** Zutaten hinzufügen; schon vorhandene (offene) Artikel mit gleichem Namen werden übersprungen. */
export function addMany(listId, entries) {
  let added = 0;
  let skipped = 0;
  mutate(listId, (data) => {
    for (const e of entries) {
      const exists = data.items.some((i) => !i.deleted && !i.done && norm(i.name) === norm(e.name));
      if (exists) { skipped += 1; continue; }
      const item = { id: newItemId(), name: e.name.slice(0, 120), amount: (e.amount || '').slice(0, 40), done: false, deleted: false, updatedAt: 0 };
      touch(data, item);
      data.items.push(item);
      added += 1;
    }
  });
  return { added, skipped };
}

export function toggleItem(listId, itemId) {
  mutate(listId, (data) => {
    const it = data.items.find((i) => i.id === itemId);
    if (it) { it.done = !it.done; touch(data, it); }
  });
}

export function removeItem(listId, itemId) {
  mutate(listId, (data) => {
    const it = data.items.find((i) => i.id === itemId);
    if (it) { it.deleted = true; touch(data, it); }
  });
}

export function clearDone(listId) {
  mutate(listId, (data) => {
    for (const it of data.items) if (it.done && !it.deleted) { it.deleted = true; touch(data, it); }
  });
}

export function editItem(listId, itemId, name, amount) {
  mutate(listId, (data) => {
    const it = data.items.find((i) => i.id === itemId);
    if (it && name.trim()) { it.name = name.trim().slice(0, 120); it.amount = amount.trim().slice(0, 40); touch(data, it); }
  });
}

// ---- Abgleich ----
const syncing = new Map();
const timers = new Map();
export const pendingCount = (listId) => Object.keys(localList(listId).dirty).length;

function scheduleSync(listId) {
  clearTimeout(timers.get(listId));
  timers.set(listId, setTimeout(() => { syncList(listId).catch(() => {}); }, 600));
}

export function syncList(listId) {
  if (syncing.has(listId)) return syncing.get(listId);
  const p = (async () => {
    const before = localList(listId);
    const sent = before.items.filter((i) => before.dirty[i.id]);
    let res;
    try {
      res = await post(`/lists/${listId}/sync`, { items: sent.map(({ id, name, amount, done, deleted, updatedAt }) => ({ id, name, amount, done, deleted, updatedAt })) });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) { // Liste gibt es nicht mehr
        localStorage.removeItem(itemsKey(listId));
        notify(listId);
      }
      throw e;
    }
    const now = localList(listId); // kann sich während der Anfrage geändert haben
    const sentAt = new Map(sent.map((i) => [i.id, i.updatedAt]));
    const localById = new Map(now.items.map((i) => [i.id, i]));
    const merged = [];
    const dirty = { ...now.dirty };
    for (const s of res.items) {
      const local = localById.get(s.id);
      const changedMeanwhile = local && now.dirty[s.id] && (!sentAt.has(s.id) || local.updatedAt !== sentAt.get(s.id));
      if (changedMeanwhile) merged.push(local);
      else { merged.push(s); delete dirty[s.id]; }
      localById.delete(s.id);
    }
    for (const rest of localById.values()) if (now.dirty[rest.id]) merged.push(rest); // noch nicht beim Server
    write(itemsKey(listId), { items: merged, dirty });
    notify(listId);
  })().finally(() => syncing.delete(listId));
  syncing.set(listId, p);
  return p;
}

export async function syncAll() {
  let lists = cachedLists();
  try { lists = await refreshLists(); } catch { return false; }
  const results = await Promise.allSettled(lists.map((l) => syncList(l.id)));
  return results.every((r) => r.status === 'fulfilled');
}

window.addEventListener('online', () => { syncAll().catch(() => {}); });
