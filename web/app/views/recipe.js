import { h, icon, stars, clear } from '../dom.js';
import { get, post, del } from '../api.js';
import { state, toast } from '../state.js';
import { ingredientParts, ago } from '../util.js';
import { cachedLists, refreshLists, addMany } from '../lists.js';
import { recipeBody } from '../recipe-body.js';
import { recipePhotos } from '../photos.js';
import { downloadUrl } from '../util.js';
import { ratingWidget, commentsWidget, dialog, confirmDialog, emptyState } from '../widgets.js';

const hhQuery = () => (state.householdId ? `?household=${state.householdId}` : '');

async function addToListDialog(recipe, factor) {
  let lists = cachedLists();
  try { lists = await refreshLists(); } catch { /* offline: bekannte Listen */ }
  if (!lists.length) {
    const name = h('input', { class: 'input', value: 'Einkauf', 'aria-label': 'Name der Liste', maxlength: '60' });
    const ok = await dialog({
      title: 'Erste Einkaufsliste anlegen',
      body: h('div', null, h('p', { class: 'muted' }, `Sie gehört deinem Haushalt „${state.households.find((x) => x.id === state.householdId)?.name ?? ''}“ und ist für alle Mitglieder sichtbar.`), name),
      actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Anlegen', value: true }],
    });
    if (!ok) return;
    try {
      await post('/lists', { name: name.value || 'Einkauf', householdId: state.householdId });
      lists = await refreshLists();
    } catch (e) { toast(e.offline ? 'Zum Anlegen einer Liste brauchst du kurz eine Verbindung.' : e.message, 'error'); return; }
  }
  const select = h('select', { class: 'input', 'aria-label': 'Liste wählen' },
    ...lists.map((l) => h('option', { value: String(l.id) }, `${l.name} (${l.householdId ? `Haushalt ${l.householdName}` : 'privat'})`)));
  const checks = recipe.zutaten.map((ing, i) => ({ ing, i, box: h('input', { type: 'checkbox', checked: true, id: `add-${i}` }) }));
  const picked = await dialog({
    title: 'Auf die Einkaufsliste',
    body: h('div', null, select,
      h('div', { class: 'pick-list' }, ...checks.map(({ ing, box, i }) => {
        const p = ingredientParts(ing, factor);
        return h('label', { class: 'check-row', for: `add-${i}` }, box, h('span', null, p.amount ? `${p.amount} ` : '', p.name));
      }))),
    actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Hinzufügen', value: true }],
  });
  if (!picked) return;
  const entries = checks.filter((c) => c.box.checked).map((c) => ingredientParts(c.ing, factor));
  if (!entries.length) return;
  const { added, skipped } = addMany(Number(select.value), entries);
  toast(`${added} ${added === 1 ? 'Artikel' : 'Artikel'} hinzugefügt${skipped ? `, ${skipped} standen schon drauf` : ''}.`, 'ok');
}

function backBar(href, label) {
  return h('a', { class: 'back', href }, icon('back', 20), label);
}

async function shareDialog(recipeId, recipeTitle) {
  const title = h('input', { class: 'input', maxlength: '80', placeholder: 'z. B. Mit Ketchup in der Sauce', 'aria-label': 'Titel der Variante' });
  const note = h('textarea', { class: 'input', rows: '3', maxlength: '500', placeholder: 'Was hast du geändert und warum ist es besser?', 'aria-label': 'Notiz' });
  const ok = await dialog({
    title: 'Fassung freigeben',
    body: h('div', null, h('p', { class: 'muted' }, `Deine Fassung von „${recipeTitle}“ wird für alle sichtbar. Andere können sie bewerten, kommentieren und übernehmen. Dein Original bleibt unverändert.`),
      h('label', { class: 'field' }, h('span', null, 'Titel'), title), h('label', { class: 'field' }, h('span', null, 'Notiz'), note)),
    actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Freigeben', value: true }],
  });
  if (!ok) return false;
  if (!title.value.trim()) { toast('Bitte gib einen Titel an.', 'error'); return false; }
  await post(`/recipes/${recipeId}/share`, { householdId: state.householdId, title: title.value, note: note.value });
  return true;
}

export async function recipeView({ params: { id } }) {
  let data;
  try { data = await get(`/recipes/${encodeURIComponent(id)}${hhQuery()}`); } catch (e) {
    return h('div', { class: 'page' }, backBar('#/rezepte', 'Rezepte'), emptyState('Rezept nicht verfügbar', e.offline ? 'Du bist offline und dieses Rezept ist nicht auf diesem Gerät gespeichert.' : e.message));
  }
  const root = h('div', { class: 'page' });
  let showFassung = !!data.fassung;
  const content = h('div');
  const tabs = h('div', { class: 'segmented', role: 'tablist' });

  const current = () => (showFassung && data.fassung ? data.fassung.recipe : data.recipe);

  function render() {
    const recipe = current();
    clear(tabs);
    if (data.fassung) {
      tabs.append(
        h('button', { role: 'tab', 'aria-selected': showFassung, class: showFassung ? 'active' : '', type: 'button', onclick: () => { showFassung = true; render(); } }, 'Unsere Fassung'),
        h('button', { role: 'tab', 'aria-selected': !showFassung, class: !showFassung ? 'active' : '', type: 'button', onclick: () => { showFassung = false; render(); } }, 'Original'));
    }
    const body = recipeBody(recipe);
    const q = showFassung && data.fassung ? '?fassung=1' : '';
    clear(content).append(
      h('div', { class: 'row actions' },
        h('a', { class: 'btn', href: `#/rezept/${id}/kochen${q}` }, icon('play', 18), 'Kochen'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => addToListDialog(recipe, body.getFactor()) }, icon('cart', 18), 'Auf die Liste'),
        h('a', { class: 'btn ghost', href: `#/rezept/${id}/drucken?p=${body.getServings()}${q ? '&fassung=1' : ''}` }, icon('print', 18), 'Drucken'),
        h('button', { class: 'btn ghost', type: 'button', onclick: openMenu }, icon('edit', 18), 'Bearbeiten')),
      showFassung && data.fassung?.sourceVariantId && h('p', { class: 'small' }, 'Übernommen aus einer Variante der Sammlung.'),
      body.el);
  }

  async function openMenu() {
    const choice = await dialog({
      title: 'Bearbeiten',
      body: (close) => h('div', { class: 'menu' },
        menuItem('edit', data.fassung ? 'Unsere Fassung bearbeiten' : 'Eigene Fassung erstellen', 'Gilt nur für deinen Haushalt, das Original bleibt wie es ist.', () => close('fassung')),
        data.fassung && menuItem('share', data.fassung && data.fassung.sharedVariantId ? 'Freigabe aktualisieren' : 'Fassung freigeben', 'Für alle sichtbar in der Sammlung.', () => close('share')),
        data.fassung && menuItem('trash', 'Unsere Fassung verwerfen', 'Zurück zum Original.', () => close('reset')),
        data.canEditOriginal && menuItem('edit', 'Original bearbeiten', 'Nur Administratoren. Ändert es für alle.', () => close('original')),
        menuItem('upload', 'Original als .md herunterladen', 'Als Textdatei, zum Sichern oder Weitergeben.', () => close('export')),
        data.fassung && menuItem('upload', 'Unsere Fassung als .md herunterladen', 'Die Fassung deines Haushalts.', () => close('export-fassung')),
        data.canEditOriginal && menuItem('trash', 'Rezept löschen', 'Entfernt das Original samt aller Fassungen.', () => close('delete'))),
      actions: [{ label: 'Schließen', kind: 'ghost', value: null }],
    });
    if (!choice) return;
    try {
      if (choice === 'fassung') location.hash = `#/rezept/${id}/bearbeiten?modus=fassung`;
      else if (choice === 'original') location.hash = `#/rezept/${id}/bearbeiten?modus=original`;
      else if (choice === 'export') downloadUrl(`/api/recipes/${encodeURIComponent(id)}/export`);
      else if (choice === 'export-fassung') downloadUrl(`/api/recipes/${encodeURIComponent(id)}/export-fassung${hhQuery()}`);
      else if (choice === 'share') { if (await shareDialog(id, data.fassung.recipe.meta.titel)) { toast('Freigegeben – jetzt in der Sammlung.', 'ok'); await reload(); } }
      else if (choice === 'reset') {
        if (await confirmDialog('Fassung verwerfen?', 'Eine bereits freigegebene Variante bleibt in der Sammlung bestehen.', 'Verwerfen')) { await del(`/recipes/${id}/fassung${hhQuery()}`); showFassung = false; await reload(); }
      } else if (choice === 'delete') {
        if (await confirmDialog('Rezept löschen?', 'Das Original, alle Fassungen, Varianten, Fotos, Bewertungen und Kommentare werden entfernt. Nur der Rezepttext bleibt als Sicherungsdatei auf dem Server liegen. Tipp: Lade das Rezept vorher als .md herunter.', 'Löschen')) { await del(`/recipes/${id}`); location.hash = '#/rezepte'; }
      }
    } catch (e) { toast(e.message, 'error'); }
  }

  async function reload() {
    data = await get(`/recipes/${encodeURIComponent(id)}${hhQuery()}`);
    if (!data.fassung) showFassung = false;
    renderAll();
  }

  const extra = h('div');
  function renderAll() {
    render();
    clear(extra);
    extra.append(h('section', { class: 'card' }, ratingWidget({ type: 'recipe', id }, data.rating, { label: 'Original bewerten' })));
    extra.append(h('h3', { class: 'section-title' }, `Varianten der Sammlung (${data.variants.length})`));
    if (!data.variants.length) extra.append(h('p', { class: 'muted' }, 'Noch hat niemand eine Variante freigegeben. Bearbeite das Rezept für euren Haushalt und gib deine Fassung frei, wenn sie gut war.'));
    for (const v of data.variants) {
      extra.append(h('div', { class: 'card variant' },
        h('div', { class: 'card-head' }, h('h3', null, v.title), stars(v.rating.avg, { size: 14 })),
        v.note && h('p', null, v.note),
        h('p', { class: 'small' }, `von ${v.author} · Haushalt ${v.household} · ${ago(v.updatedAt)}`),
        h('div', { class: 'row' },
          h('a', { class: 'btn small-btn ghost', href: `#/variante/${v.id}` }, 'Ansehen'),
          h('button', { class: 'btn small-btn', type: 'button', onclick: async () => {
            if (!state.householdId) return;
            if (data.fassung && !(await confirmDialog('Unsere Fassung ersetzen?', 'Deine aktuelle Fassung wird durch diese Variante ersetzt.', 'Übernehmen', ''))) return;
            try { await post(`/variants/${v.id}/adopt`, { householdId: state.householdId }); showFassung = true; await reload(); toast('Übernommen als „Unsere Fassung“.', 'ok'); window.scrollTo({ top: 0 }); } catch (e) { toast(e.message, 'error'); }
          } }, 'Übernehmen'))));
    }
    extra.append(commentsWidget({ type: 'recipe', id }));
  }

  const photos = recipePhotos(id);
  root.append(backBar('#/rezepte', 'Rezepte'),
    h('h1', null, data.recipe.meta.titel), data.recipe.meta.untertitel && h('p', { class: 'muted lead' }, data.recipe.meta.untertitel), photos.hero, tabs, content, photos.gallery, extra);
  renderAll();
  return root;
}

function menuItem(ic, title, text, onclick) {
  return h('button', { class: 'menu-item', type: 'button', onclick }, icon(ic, 22), h('div', null, h('strong', null, title), h('div', { class: 'small' }, text)));
}

export async function variantView({ params: { id } }) {
  let v;
  try { v = await get(`/variants/${encodeURIComponent(id)}`); } catch (e) {
    return h('div', { class: 'page' }, backBar('#/sammlung', 'Sammlung'), emptyState('Variante nicht verfügbar', e.message));
  }
  const body = recipeBody(v.recipe);
  const photos = recipePhotos(v.recipeId);
  const root = h('div', { class: 'page' },
    backBar('#/sammlung', 'Sammlung'),
    h('p', { class: 'eyebrow' }, 'Variante von ', h('a', { class: 'link', href: `#/rezept/${v.recipeId}` }, v.recipe.meta.titel)),
    h('h1', null, v.title),
    v.note && h('p', { class: 'quote' }, v.note),
    h('p', { class: 'small' }, `von ${v.author} · Haushalt ${v.household} · ${ago(v.updatedAt)}`),
    photos.hero,
    h('div', { class: 'row actions' },
      h('a', { class: 'btn', href: `#/variante/${v.id}/kochen` }, icon('play', 18), 'Kochen'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => addToListDialog(v.recipe, body.getFactor()) }, icon('cart', 18), 'Auf die Liste'),
      h('a', { class: 'btn ghost', href: `#/variante/${v.id}/drucken?p=${body.getServings()}` }, icon('print', 18), 'Drucken'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => downloadUrl(`/api/variants/${v.id}/export`) }, icon('upload', 18), '.md'),
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
        if (!state.householdId) return;
        if (!(await confirmDialog('Variante übernehmen?', 'Sie wird „Unsere Fassung“ dieses Rezepts. Eine vorhandene eigene Fassung wird ersetzt.', 'Übernehmen', ''))) return;
        try { await post(`/variants/${v.id}/adopt`, { householdId: state.householdId }); toast('Übernommen.', 'ok'); location.hash = `#/rezept/${v.recipeId}`; } catch (e) { toast(e.message, 'error'); }
      } }, icon('heart', 18), 'Übernehmen'),
      v.canDelete && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Variante löschen', onclick: async () => {
        if (!(await confirmDialog('Variante löschen?', 'Bewertungen und Kommentare dazu werden ebenfalls entfernt.', 'Löschen'))) return;
        try { await del(`/variants/${v.id}`); location.hash = '#/sammlung'; } catch (e) { toast(e.message, 'error'); }
      } }, icon('trash', 20))),
    body.el,
    photos.gallery,
    h('section', { class: 'card' }, ratingWidget({ type: 'variant', id: String(v.id) }, v.rating, { label: 'Diese Variante bewerten' })),
    commentsWidget({ type: 'variant', id: String(v.id) }));
  return root;
}
