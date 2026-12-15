import { h, icon } from '../dom.js';
import { get, post, put } from '../api.js';
import { state, toast } from '../state.js';

const TEMPLATE = `---
titel: Neues Rezept
untertitel: kurze Beschreibung
portionen: 2
zeit: 30
aufwaermbar: nein
haltbar:
tags: einfach
---

## Zutaten
- 200 g Nudeln
- 1 Zwiebel
- Salz, Pfeffer

## Schritte
1. Wasser zum Kochen bringen und die Nudeln garen. [Timer: 10 Min]
2. Zwiebel anbraten und alles mischen.

## Vorbereiten
- Was lässt sich vorher erledigen?

## Aufwärmen
- Mikrowelle: 2–3 Minuten bei 600 W.

## Hinweise
- Tipps und Abwandlungen.
`;

export async function editorView({ params, query }) {
  const mode = params.id ? (query.get('modus') === 'original' ? 'original' : 'fassung') : 'neu';
  let text = TEMPLATE;
  if (mode !== 'neu') {
    try {
      const d = await get(`/recipes/${encodeURIComponent(params.id)}${state.householdId ? `?household=${state.householdId}` : ''}`);
      text = mode === 'fassung' && d.fassung ? d.fassung.markdown : d.markdown;
      if (mode === 'original' && !d.canEditOriginal) {
        return h('div', { class: 'page' }, h('p', null, 'Das Original darf nur ein Administrator ändern. Speichere stattdessen eine eigene Fassung.'), h('a', { class: 'btn', href: `#/rezept/${params.id}` }, 'Zurück'));
      }
    } catch (e) { return h('div', { class: 'page' }, h('p', null, e.offline ? 'Zum Bearbeiten brauchst du eine Verbindung.' : e.message), h('a', { class: 'btn', href: '#/rezepte' }, 'Zurück')); }
  }
  const area = h('textarea', { class: 'input editor', spellcheck: 'false', 'aria-label': 'Rezepttext', value: text, rows: '24' });
  const error = h('div', { class: 'error', role: 'alert', hidden: true });
  const save = h('button', { class: 'btn', type: 'button' }, mode === 'neu' ? 'Rezept speichern' : mode === 'fassung' ? 'Fassung speichern' : 'Original speichern');
  const file = h('input', { type: 'file', accept: '.md,.markdown,.txt,text/markdown,text/plain', hidden: true, onchange: async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    if (f.size > 100_000) { toast('Die Datei ist zu groß.', 'error'); return; }
    area.value = await f.text();
    toast(`„${f.name}“ geladen – prüfe den Text und speichere.`, 'ok');
    ev.target.value = '';
  } });

  save.addEventListener('click', async () => {
    error.hidden = true;
    save.disabled = true;
    try {
      const markdown = area.value;
      if (mode === 'neu') {
        const r = await post('/recipes', { markdown });
        toast('Rezept gespeichert.', 'ok');
        location.hash = `#/rezept/${r.id}`;
      } else if (mode === 'fassung') {
        await put(`/recipes/${encodeURIComponent(params.id)}/fassung`, { householdId: state.householdId, markdown });
        toast('Eure Fassung ist gespeichert.', 'ok');
        location.hash = `#/rezept/${params.id}`;
      } else {
        await put(`/recipes/${encodeURIComponent(params.id)}`, { markdown });
        toast('Original gespeichert.', 'ok');
        location.hash = `#/rezept/${params.id}`;
      }
    } catch (e) {
      error.textContent = e.offline ? 'Zum Speichern brauchst du eine Verbindung.' : e.message;
      error.hidden = false;
      error.scrollIntoView({ block: 'nearest' });
    }
    save.disabled = false;
  });

  const heading = { neu: 'Neues Rezept', fassung: 'Unsere Fassung bearbeiten', original: 'Original bearbeiten' }[mode];
  return h('div', { class: 'page' },
    h('a', { class: 'back', href: params.id ? `#/rezept/${params.id}` : '#/rezepte' }, icon('back', 20), 'Abbrechen'),
    h('h1', null, heading),
    mode === 'fassung' && h('p', { class: 'muted' }, 'Das Original bleibt unverändert. Deine Änderungen gelten nur für euren Haushalt.'),
    mode === 'original' && h('p', { class: 'muted' }, 'Achtung: Das ändert das Rezept für alle.'),
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => file.click() }, icon('upload', 18), 'Datei laden (.md)'),
      mode === 'neu' && h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => { area.value = TEMPLATE; } }, 'Vorlage')),
    file, error, area,
    h('details', { class: 'card help' }, h('summary', null, 'So ist ein Rezept aufgebaut'),
      h('ul', { class: 'bullets' },
        h('li', null, 'Kopf zwischen zwei Zeilen mit ---: titel, untertitel, portionen, zeit (Minuten), aufwaermbar (ja/nein), haltbar, geraete (Komma getrennt, z. B. Thermomix), tags (Komma getrennt).'),
        h('li', null, 'Abschnitte mit ## Zutaten, ## Schritte, ## Vorbereiten, ## Aufwärmen, ## Hinweise. Zutaten und Schritte sind Pflicht.'),
        h('li', null, 'Eine Zutat pro Zeile, z. B. „250 g Mehl“ oder „½ TL Salz“. Mengen werden beim Ändern der Portionen umgerechnet.'),
        h('li', null, 'Ein Timer im Schritt: [Timer: 5 Min] – im Kochmodus erscheint dafür ein Knopf.'))),
    h('div', { class: 'row sticky-actions' }, save));
}
