import { h, icon, clear } from '../dom.js';
import { post, patch, del } from '../api.js';
import { state, toast } from '../state.js';
import { cachedLists, refreshLists, localList, visibleItems, addItem, toggleItem, removeItem, clearDone, editItem, syncList, onListChange, pendingCount } from '../lists.js';
import { dialog, confirmDialog, emptyState } from '../widgets.js';

export async function shoppingView({ params }) {
  if (params.id) return listView(Number(params.id));
  const root = h('div', { class: 'page' });
  const body = h('div');
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'Einkauf'), h('button', { class: 'btn small-btn', type: 'button', onclick: createList }, icon('plus', 18), 'Neue Liste')), body);

  function render(lists) {
    clear(body);
    if (!lists.length) { body.append(emptyState('Noch keine Liste', 'Lege eine Liste für euren Haushalt an – alle Mitglieder sehen und ändern sie gemeinsam. Oder eine private nur für dich.')); return; }
    for (const l of lists) {
      body.append(h('a', { class: 'card list-card', href: `#/einkauf/${l.id}` },
        h('div', null, h('h3', null, l.name), h('p', { class: 'small' }, l.householdId ? `Haushalt ${l.householdName}` : 'Privat – nur du')),
        h('span', { class: 'badge' }, `${l.open} offen`)));
    }
  }
  async function createList() {
    const name = h('input', { class: 'input', maxlength: '60', placeholder: 'z. B. Wocheneinkauf', 'aria-label': 'Name der Liste' });
    const kind = h('select', { class: 'input', 'aria-label': 'Wer sieht die Liste?' },
      ...state.households.map((x) => h('option', { value: String(x.id) }, `Haushalt „${x.name}“ – alle Mitglieder`)),
      h('option', { value: 'private' }, 'Privat – nur ich'));
    if (state.householdId) kind.value = String(state.householdId);
    const ok = await dialog({ title: 'Neue Einkaufsliste', body: h('div', null, h('label', { class: 'field' }, h('span', null, 'Name'), name), h('label', { class: 'field' }, h('span', null, 'Wer sieht sie?'), kind)),
      actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Anlegen', value: true }] });
    if (!ok) return;
    try {
      const r = await post('/lists', { name: name.value || 'Einkauf', householdId: kind.value === 'private' ? null : Number(kind.value) });
      location.hash = `#/einkauf/${r.id}`;
    } catch (e) { toast(e.offline ? 'Zum Anlegen einer Liste brauchst du kurz eine Verbindung.' : e.message, 'error'); }
  }
  render(cachedLists());
  refreshLists().then(render).catch(() => {});
  return root;
}

function listView(listId) {
  const info = cachedLists().find((l) => l.id === listId);
  const title = h('h1', null, info?.name ?? 'Liste');
  const sub = h('p', { class: 'small' }, info ? (info.householdId ? `Haushalt ${info.householdName} – alle Mitglieder` : 'Privat – nur du') : '');
  const status = h('span', { class: 'sync-state small' });
  const openBox = h('ul', { class: 'shop-list' });
  const doneBox = h('ul', { class: 'shop-list done-list' });
  const doneHead = h('div', { class: 'card-head' }, h('h3', null, 'Erledigt'), h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => clearDone(listId) }, 'Aufräumen'));
  const empty = h('div');
  const name = h('input', { class: 'input', placeholder: 'Artikel hinzufügen …', maxlength: '120', 'aria-label': 'Artikel', autocomplete: 'off', enterkeyhint: 'done' });
  const amount = h('input', { class: 'input amount', placeholder: 'Menge', maxlength: '40', 'aria-label': 'Menge', autocomplete: 'off', enterkeyhint: 'done' });
  const submit = () => { if (addItem(listId, name.value, amount.value)) { name.value = ''; amount.value = ''; name.focus(); } };
  for (const f of [name, amount]) f.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } });

  const row = (it) => h('li', { class: `shop-item${it.done ? ' done' : ''}` },
    h('button', { class: 'check-btn', type: 'button', role: 'checkbox', 'aria-checked': it.done, 'aria-label': `${it.name} ${it.done ? 'wieder offen' : 'abhaken'}`, onclick: () => toggleItem(listId, it.id) }, it.done && icon('check', 18)),
    h('button', { class: 'item-main', type: 'button', onclick: () => edit(it) }, h('span', { class: 'item-name' }, it.name), it.amount && h('span', { class: 'item-amount' }, it.amount)),
    h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': `${it.name} entfernen`, onclick: () => removeItem(listId, it.id) }, icon('x', 18)));

  async function edit(it) {
    const n = h('input', { class: 'input', value: it.name, maxlength: '120', 'aria-label': 'Artikel' });
    const a = h('input', { class: 'input', value: it.amount, maxlength: '40', 'aria-label': 'Menge' });
    const ok = await dialog({ title: 'Artikel ändern', body: h('div', null, h('label', { class: 'field' }, h('span', null, 'Artikel'), n), h('label', { class: 'field' }, h('span', null, 'Menge'), a)),
      actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Speichern', value: true }] });
    if (ok) editItem(listId, it.id, n.value, a.value);
  }

  function render() {
    const items = visibleItems(listId);
    const open = items.filter((i) => !i.done);
    const done = items.filter((i) => i.done);
    clear(openBox).append(...open.map(row));
    clear(doneBox).append(...done.map(row));
    doneHead.hidden = doneBox.hidden = !done.length;
    clear(empty);
    if (!items.length) empty.append(emptyState('Die Liste ist leer', 'Füge oben Artikel hinzu oder schicke Zutaten aus einem Rezept hierher.'));
    const pending = pendingCount(listId);
    status.textContent = !navigator.onLine ? (pending ? `Offline – ${pending} ${pending === 1 ? 'Änderung wird' : 'Änderungen werden'} später abgeglichen` : 'Offline') : pending ? 'Wird abgeglichen …' : 'Auf dem neuesten Stand';
  }

  const off = onListChange((id) => { if (id === listId) render(); });
  const poll = () => { if (document.visibilityState === 'visible' && navigator.onLine) syncList(listId).catch(() => {}); };
  const timer = setInterval(poll, 15000);
  const onVis = () => poll();
  const onNet = () => { render(); poll(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('online', onNet);
  window.addEventListener('offline', onNet);

  const menu = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Listenoptionen', onclick: async () => {
    const c = await dialog({ title: 'Liste', body: (close) => h('div', { class: 'menu' },
      h('button', { class: 'menu-item', type: 'button', onclick: () => close('rename') }, icon('edit', 22), h('div', null, h('strong', null, 'Umbenennen'))),
      h('button', { class: 'menu-item', type: 'button', onclick: () => close('delete') }, icon('trash', 22), h('div', null, h('strong', null, 'Liste löschen'), h('div', { class: 'small' }, 'Für alle, die sie sehen.')))),
    actions: [{ label: 'Schließen', kind: 'ghost', value: null }] });
    try {
      if (c === 'rename') {
        const n = h('input', { class: 'input', value: title.textContent, maxlength: '60', 'aria-label': 'Name' });
        if (await dialog({ title: 'Umbenennen', body: n, actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Speichern', value: true }] })) {
          await patch(`/lists/${listId}`, { name: n.value }); title.textContent = n.value.trim() || title.textContent; refreshLists().catch(() => {});
        }
      } else if (c === 'delete' && await confirmDialog('Liste löschen?', 'Die Liste verschwindet für alle, die sie sehen.', 'Löschen')) {
        await del(`/lists/${listId}`); localStorage.removeItem(`kb_list_${listId}`); await refreshLists().catch(() => {}); location.hash = '#/einkauf';
      }
    } catch (e) { toast(e.offline ? 'Dafür brauchst du eine Verbindung.' : e.message, 'error'); }
  } }, icon('more', 22));

  const root = h('div', { class: 'page' },
    h('a', { class: 'back', href: '#/einkauf' }, icon('back', 20), 'Listen'),
    h('div', { class: 'page-head' }, h('div', null, title, sub), menu),
    h('div', { class: 'add-row' }, name, amount, h('button', { class: 'btn', type: 'button', onclick: submit, 'aria-label': 'Hinzufügen' }, icon('plus', 20))),
    status, openBox, empty, doneHead, doneBox);
  render();
  poll();
  if (!localList(listId).items.length && !navigator.onLine) status.textContent = 'Offline – diese Liste ist noch nicht auf dem Gerät';
  refreshLists().then((ls) => { const l = ls.find((x) => x.id === listId); if (l) { title.textContent = l.name; sub.textContent = l.householdId ? `Haushalt ${l.householdName} – alle Mitglieder` : 'Privat – nur du'; } }).catch(() => {});
  return {
    el: root,
    destroy() { off(); clearInterval(timer); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); },
  };
}
