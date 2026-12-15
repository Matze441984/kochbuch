import { h, icon, stars } from '../dom.js';
import { get } from '../api.js';
import { ago } from '../util.js';
import { emptyState } from '../widgets.js';

export async function collectionView() {
  const root = h('div', { class: 'page' }, h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Sammlung'), h('p', { class: 'muted' }, 'Varianten, die gut waren – freigegeben von allen.'))));
  let variants;
  try { variants = (await get('/collection')).variants; } catch (e) {
    root.append(emptyState('Sammlung nicht erreichbar', e.offline ? 'Du bist offline.' : e.message));
    return root;
  }
  if (!variants.length) {
    root.append(emptyState('Noch leer', 'Öffne ein Rezept, ändere es für euren Haushalt (Bearbeiten → Eigene Fassung) und gib es frei, wenn es besonders gut war.'));
    return root;
  }
  for (const v of variants) {
    root.append(h('a', { class: 'card variant-card', href: `#/variante/${v.id}` },
      h('p', { class: 'eyebrow' }, v.recipeTitle),
      h('h3', null, v.title),
      v.note && h('p', { class: 'quote' }, v.note),
      h('div', { class: 'row between' },
        h('span', { class: 'small' }, `${v.author} · ${ago(v.updatedAt)}`),
        h('span', { class: 'meta-right' }, stars(v.rating.avg, { size: 14 }), v.comments > 0 && h('span', { class: 'small' }, icon('chat', 14), ` ${v.comments}`)))));
  }
  return root;
}
