import { h, icon } from '../dom.js';
import { get } from '../api.js';
import { state } from '../state.js';
import { ingredientText, minutesText } from '../util.js';
import { imgUrl } from '../photos.js';

/** Druckansicht: ein Rezept auf A4, mit gewählter Portionszahl. „Als PDF speichern“ im Druckdialog ergibt die PDF-Datei. */
export async function printView({ params, query }) {
  let recipe;
  let title;
  let recipeId;
  let backHref;
  let byline = '';
  try {
    if (params.vid) {
      const v = await get(`/variants/${encodeURIComponent(params.vid)}`);
      recipe = v.recipe; title = v.title; recipeId = v.recipeId; backHref = `#/variante/${v.id}`;
      byline = `Variante von ${v.author} (Haushalt ${v.household})`;
    } else {
      const d = await get(`/recipes/${encodeURIComponent(params.id)}${state.householdId ? `?household=${state.householdId}` : ''}`);
      const useFassung = query.get('fassung') && d.fassung;
      recipe = useFassung ? d.fassung.recipe : d.recipe;
      title = recipe.meta.titel; recipeId = params.id; backHref = `#/rezept/${params.id}`;
      if (useFassung) byline = 'Unsere Fassung';
    }
  } catch (e) {
    return h('div', { class: 'page' }, h('a', { class: 'back', href: '#/rezepte' }, icon('back', 20), 'Rezepte'), h('p', null, e.offline ? 'Zum Drucken braucht dieses Rezept einmal eine Verbindung.' : e.message));
  }

  const base = recipe.meta.portionen;
  const servings = Math.max(1, Math.min(50, Number(query.get('p')) || base));
  const factor = servings / base;
  const m = recipe.meta;

  const photoBox = h('div', { class: 'print-photo', hidden: true });
  get(`/recipes/${encodeURIComponent(recipeId)}/images`).then(({ images }) => {
    const cover = images.find((i) => i.isCover);
    if (!cover) return;
    photoBox.append(h('img', { src: imgUrl(cover.id, 'file'), alt: '' }), h('div', { class: 'print-credit' }, `Bild von ${cover.author}`));
    photoBox.hidden = false;
  }).catch(() => {});

  const list = (items) => h('ul', null, ...items.map((t) => h('li', null, t)));
  const extra = (heading, items) => (items?.length ? h('section', { class: 'print-extra' }, h('h3', null, heading), list(items)) : null);

  const sheet = h('article', { class: 'print-doc' },
    h('header', null,
      h('h1', null, title),
      m.untertitel && h('p', { class: 'print-sub' }, m.untertitel),
      byline && h('p', { class: 'print-sub' }, byline),
      h('p', { class: 'print-meta' }, [
        `${servings} ${servings === 1 ? 'Portion' : 'Portionen'}`,
        m.zeit ? minutesText(m.zeit) : null,
        m.aufwaermbar ? 'aufwärmbar' : null,
        m.haltbar ? `hält: ${m.haltbar}` : null,
        ...(m.geraete || []),
      ].filter(Boolean).join(' · '))),
    photoBox,
    h('div', { class: 'print-cols' },
      h('section', { class: 'print-ing' }, h('h2', null, 'Zutaten'),
        h('ul', { class: 'print-checks' }, ...recipe.zutaten.map((ing) => h('li', null, ingredientText(ing, factor))))),
      h('section', { class: 'print-steps' }, h('h2', null, 'Zubereitung'),
        h('ol', null, ...recipe.schritte.map((s) => h('li', null, s.text, s.timerSec ? ` (${minutesText(Math.max(1, Math.round(s.timerSec / 60)))})` : ''))))),
    extra('Vorbereiten', recipe.vorbereiten),
    extra('Aufwärmen', recipe.aufwaermen),
    extra('Hinweise', recipe.hinweise),
    h('footer', { class: 'print-foot' }, `Kochbuch · gedruckt am ${new Date().toLocaleDateString('de-DE')}`));

  return h('div', { class: 'page print-page' },
    h('div', { class: 'no-print' },
      h('a', { class: 'back', href: backHref }, icon('back', 20), 'Zurück zum Rezept'),
      h('div', { class: 'row actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, icon('print', 18), 'Drucken / Als PDF speichern')),
      h('p', { class: 'small' }, 'Im Druckdialog „Als PDF speichern“ wählen, wenn du eine Datei möchtest. Die Portionen entsprechen deiner Auswahl auf der Rezeptseite.')),
    sheet);
}
