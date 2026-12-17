import { downloadUrl } from '../util.js';
import { imgUrl } from '../photos.js';
import { h, icon, stars, clear } from '../dom.js';
import { get } from '../api.js';
import { state } from '../state.js';
import { minutesText, norm } from '../util.js';
import { emptyState, dialog } from '../widgets.js';

export const loadRecipes = () => get(`/recipes${state.householdId ? `?household=${state.householdId}` : ''}`).then((r) => r.recipes);

export function recipeCard(r) {
  return h('a', { class: 'recipe-card', href: `#/rezept/${r.id}` },
    r.cover && h('img', { class: 'recipe-thumb', src: imgUrl(r.cover, 'thumb'), alt: '', loading: 'lazy' }),
    h('div', { class: 'recipe-card-main' },
      h('h3', null, r.title),
      r.subtitle && h('p', { class: 'muted' }, r.subtitle),
      h('div', { class: 'chips' },
        ...(r.devices || []).map((g) => h('span', { class: 'chip device' }, g)),
        r.minutes && h('span', { class: 'chip' }, icon('clock', 14), minutesText(r.minutes)),
        h('span', { class: 'chip' }, icon('users', 14), String(r.servings)),
        r.warmable && h('span', { class: 'chip green' }, 'aufwärmbar'),
        r.customized && h('span', { class: 'chip red' }, 'Unsere Fassung'),
        r.sharedVariants > 0 && h('span', { class: 'chip' }, `${r.sharedVariants} ${r.sharedVariants === 1 ? 'Variante' : 'Varianten'}`))),
    h('div', { class: 'recipe-card-side' }, stars(r.rating.avg, { size: 14 }), r.rating.count > 0 && h('span', { class: 'small' }, `${r.rating.count}`)));
}

export async function recipesView() {
  const root = h('div', { class: 'page' });
  const head = h('div', { class: 'page-head' }, h('h1', null, 'Rezepte'),
    h('div', { class: 'row' },
      state.user?.isAdmin && h('button', { class: 'btn small-btn ghost', type: 'button', onclick: () => downloadUrl('/api/recipes/export') }, 'Export'),
      state.user?.isAdmin && h('a', { class: 'btn small-btn ghost', href: '#/import' }, icon('upload', 18), 'Import'),
      h('a', { class: 'btn small-btn', href: '#/neu' }, icon('plus', 18), 'Neu')));
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Rezept suchen …', 'aria-label': 'Rezept suchen', autocomplete: 'off' });
  const chips = h('div', { class: 'chips scroll' });
  const list = h('div', { class: 'recipe-list' });
  root.append(head, search, chips, list);

  let recipes;
  try { recipes = await loadRecipes(); } catch (e) {
    return h('div', { class: 'page' }, head, emptyState('Rezepte nicht erreichbar', e.offline ? 'Du bist offline und die Rezepte sind noch nicht auf diesem Gerät gespeichert. Öffne die App einmal mit Verbindung.' : e.message));
  }
  let tag = null;
  const tags = [...new Set(recipes.flatMap((r) => [...(r.devices || []), ...r.tags]))].sort((a, b) => a.localeCompare(b, 'de'));

  const render = () => {
    const q = norm(search.value.trim());
    const shown = recipes.filter((r) => (!tag || r.tags.includes(tag) || (r.devices || []).includes(tag))
      && (!q || norm(`${r.title} ${r.subtitle} ${(r.devices || []).join(' ')} ${r.tags.join(' ')}`).includes(q)));
    clear(list);
    if (!shown.length) list.append(emptyState('Nichts gefunden', recipes.length ? 'Versuche einen anderen Suchbegriff.' : 'Lade das erste Rezept hoch.', recipes.length ? null : h('a', { class: 'btn', href: '#/neu' }, 'Rezept hinzufügen')));
    for (const r of shown) list.append(recipeCard(r));
    clear(chips);
    for (const t of tags) {
      chips.append(h('button', { class: `chip btn-chip${tag === t ? ' active' : ''}`, type: 'button', 'aria-pressed': tag === t, onclick: () => { tag = tag === t ? null : t; render(); } }, t));
    }
  };
  search.addEventListener('input', render);
  render();
  return root;
}

/** Auswahl eines Rezepts (z. B. für „Heute kochen“). Gibt die Rezept-ID zurück oder null. */
export async function pickRecipe() {
  let recipes;
  try { recipes = await loadRecipes(); } catch { return null; }
  return dialog({
    title: 'Was kochen wir?',
    body: (close) => {
      const search = h('input', { class: 'input', type: 'search', placeholder: 'Suchen …', 'aria-label': 'Rezept suchen' });
      const list = h('div', { class: 'pick-list' });
      const render = () => {
        const q = norm(search.value.trim());
        clear(list);
        for (const r of recipes.filter((x) => !q || norm(`${x.title} ${x.tags.join(' ')}`).includes(q))) {
          list.append(h('button', { class: 'pick-item', type: 'button', onclick: () => close(r.id) },
            h('strong', null, r.title), r.subtitle && h('span', { class: 'small' }, r.subtitle)));
        }
      };
      search.addEventListener('input', render);
      render();
      return h('div', null, search, list);
    },
    actions: [{ label: 'Abbrechen', kind: 'ghost', value: null }],
  });
}
