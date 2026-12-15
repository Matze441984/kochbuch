import { h } from './dom.js';
import { ingredientText, minutesText } from './util.js';

/** Zeigt ein geparstes Rezept: Kopf, Portionen, Zutaten, Abschnitte, Schritte. */
export function recipeBody(recipe, { onServings, servings } = {}) {
  const base = recipe.meta.portionen;
  const state = { servings: servings ?? base, checked: new Set() };
  const root = h('div', { class: 'recipe-body' });
  const ingList = h('ul', { class: 'ingredients' });
  const count = h('span', { class: 'servings-count' });

  const factor = () => state.servings / base;
  const renderIngredients = () => {
    ingList.replaceChildren(...recipe.zutaten.map((ing, i) => {
      const id = `ing-${Math.random().toString(36).slice(2)}-${i}`;
      const cb = h('input', { type: 'checkbox', id, checked: state.checked.has(i), onchange: (ev) => {
        if (ev.target.checked) state.checked.add(i); else state.checked.delete(i);
        li.classList.toggle('done', ev.target.checked);
      } });
      const li = h('li', { class: state.checked.has(i) ? 'done' : '' }, cb, h('label', { for: id }, ingredientText(ing, factor())));
      return li;
    }));
    count.textContent = `${state.servings} ${state.servings === 1 ? 'Portion' : 'Portionen'}`;
  };
  const set = (n) => {
    state.servings = Math.max(1, Math.min(50, n));
    renderIngredients();
    onServings?.(state.servings);
  };

  const meta = h('div', { class: 'chips' },
    ...(recipe.meta.geraete || []).map((g) => h('span', { class: 'chip device' }, g)),
    recipe.meta.zeit && h('span', { class: 'chip' }, minutesText(recipe.meta.zeit)),
    recipe.meta.aufwaermbar && h('span', { class: 'chip green' }, 'aufwärmbar'),
    recipe.meta.haltbar && h('span', { class: 'chip' }, `hält: ${recipe.meta.haltbar}`),
    ...recipe.meta.tags.filter((t) => t !== 'aufwärmbar').map((t) => h('span', { class: 'chip' }, t)));

  const stepper = h('div', { class: 'stepper' },
    h('button', { class: 'round-btn', type: 'button', 'aria-label': 'Eine Portion weniger', onclick: () => set(state.servings - 1) }, '−'),
    count,
    h('button', { class: 'round-btn', type: 'button', 'aria-label': 'Eine Portion mehr', onclick: () => set(state.servings + 1) }, '+'));

  renderIngredients();
  root.append(meta,
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Zutaten'), stepper), ingList),
    section('Vorbereiten', recipe.vorbereiten, 'prep'),
    h('section', { class: 'card' }, h('h3', null, 'Zubereitung'),
      h('ol', { class: 'steps' }, ...recipe.schritte.map((s) => h('li', null, s.text, s.timerSec && h('span', { class: 'chip' }, `⏱ ${minutesText(Math.round(s.timerSec / 60)) || `${s.timerSec} Sek`}`))))),
    section('Aufwärmen', recipe.aufwaermen, 'warm'),
    section('Hinweise', recipe.hinweise, 'note'));
  return { el: root, getServings: () => state.servings, getFactor: factor };
}

function section(title, items, kind) {
  if (!items?.length) return null;
  return h('section', { class: `card note-card ${kind}` }, h('h3', null, title), h('ul', { class: 'bullets' }, ...items.map((t) => h('li', null, t))));
}
