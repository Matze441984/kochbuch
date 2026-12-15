import { h, icon, clear } from '../dom.js';
import { get, put, del } from '../api.js';
import { state, householdName, toast } from '../state.js';
import { greeting, todayKey, minutesText } from '../util.js';
import { cachedLists, refreshLists } from '../lists.js';
import { recipeCard, loadRecipes, pickRecipe } from './recipes.js';
import { imgUrl } from '../photos.js';

export async function homeView() {
  const root = h('div', { class: 'page' });
  root.append(h('div', { class: 'page-head' },
    h('div', null, h('p', { class: 'muted' }, householdName() || 'Kochbuch'), h('h1', null, `${greeting()}, ${state.user.displayName}`))));

  const today = h('section', { class: 'card hero' });
  const shopping = h('section', { class: 'card' });
  const collectionBox = h('section', { class: 'card' });
  const quick = h('section', null);
  root.append(today, shopping, collectionBox, quick);

  const [recipes, plan, collection] = await Promise.all([
    loadRecipes().catch(() => []),
    state.householdId ? get(`/plan?household=${state.householdId}&day=${todayKey()}`).catch(() => ({ recipeId: null })) : { recipeId: null },
    get('/collection').then((r) => r.variants).catch(() => []),
  ]);
  const byId = new Map(recipes.map((r) => [r.id, r]));

  const renderToday = () => {
    clear(today);
    const r = plan.recipeId ? byId.get(plan.recipeId) : null;
    today.append(h('p', { class: 'eyebrow' }, 'Heute kochen'));
    if (r) {
      today.append(r.cover && h('img', { class: 'today-thumb', src: imgUrl(r.cover, 'thumb'), alt: '' }), h('h2', null, r.title), r.subtitle && h('p', { class: 'muted' }, r.subtitle),
        h('div', { class: 'chips' }, r.minutes && h('span', { class: 'chip' }, icon('clock', 14), minutesText(r.minutes)), r.warmable && h('span', { class: 'chip green' }, 'aufwärmbar')),
        h('div', { class: 'row' },
          h('a', { class: 'btn', href: `#/rezept/${r.id}/kochen` }, icon('play', 18), 'Kochen'),
          h('a', { class: 'btn ghost', href: `#/rezept/${r.id}` }, 'Rezept'),
          h('button', { class: 'btn ghost', type: 'button', onclick: choose }, 'Ändern'),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Heute nichts planen', onclick: async () => {
            try { await del(`/plan?household=${state.householdId}&day=${todayKey()}`); plan.recipeId = null; renderToday(); } catch (e) { toast(e.message, 'error'); }
          } }, icon('x', 20))));
    } else {
      today.append(h('h2', null, 'Noch nichts geplant'), h('p', { class: 'muted' }, 'Such dir ein Rezept für heute aus – dann ist es hier mit einem Tipp startklar.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: choose, disabled: !state.householdId || !recipes.length }, 'Rezept wählen')));
    }
  };
  async function choose() {
    const id = await pickRecipe();
    if (!id) return;
    try { await put('/plan', { householdId: state.householdId, day: todayKey(), recipeId: id }); plan.recipeId = id; renderToday(); } catch (e) { toast(e.message, 'error'); }
  }
  renderToday();

  const renderLists = (lists) => {
    clear(shopping);
    shopping.append(h('div', { class: 'card-head' }, h('h3', null, 'Einkauf'), h('a', { class: 'link', href: '#/einkauf' }, 'Alle Listen')));
    if (!lists.length) { shopping.append(h('p', { class: 'muted' }, 'Noch keine Einkaufsliste.')); return; }
    for (const l of lists.slice(0, 3)) {
      shopping.append(h('a', { class: 'list-row', href: `#/einkauf/${l.id}` },
        icon('cart', 20), h('div', null, h('strong', null, l.name), h('div', { class: 'small' }, l.householdId ? `Haushalt ${l.householdName}` : 'Privat')),
        h('span', { class: 'badge' }, `${l.open} offen`)));
    }
  };
  renderLists(cachedLists());
  refreshLists().then(renderLists).catch(() => {});

  collectionBox.append(h('div', { class: 'card-head' }, h('h3', null, 'Aus der Sammlung'), h('a', { class: 'link', href: '#/sammlung' }, 'Alle')));
  if (!collection.length) collectionBox.append(h('p', { class: 'muted' }, 'Hier erscheinen Varianten, die jemand freigegeben hat.'));
  for (const v of collection.slice(0, 3)) {
    collectionBox.append(h('a', { class: 'list-row', href: `#/variante/${v.id}` }, icon('heart', 20),
      h('div', null, h('strong', null, v.title), h('div', { class: 'small' }, `${v.recipeTitle} · ${v.author}`))));
  }

  const warm = recipes.filter((r) => r.warmable).slice(0, 4);
  if (warm.length) quick.append(h('h3', { class: 'section-title' }, 'Gut vorzubereiten & aufzuwärmen'), h('div', { class: 'recipe-list' }, ...warm.map(recipeCard)));
  return root;
}
