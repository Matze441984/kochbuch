import { h, icon, clear } from '../dom.js';
import { post } from '../api.js';
import { state, toast } from '../state.js';
import { emptyState } from '../widgets.js';

const STATUS = {
  neu: ['neu', 'chip green'],
  doppelt: ['gibt es schon, wird übersprungen', 'chip'],
  fehler: ['fehlerhaft, wird übersprungen', 'chip red'],
  angelegt: ['angelegt', 'chip green'],
};

/** Sammelimport (nur Admin): mehrere Rezepte aus Dateien oder eingefügtem Text, mit Vorschau. */
export async function importView() {
  if (!state.user?.isAdmin) {
    return h('div', { class: 'page' }, h('a', { class: 'back', href: '#/rezepte' }, icon('back', 20), 'Rezepte'),
      emptyState('Nur für Administratoren', 'Den Sammelimport dürfen nur Administratoren nutzen.'));
  }
  const area = h('textarea', { class: 'input editor', rows: '10', 'aria-label': 'Rezepte als Markdown', placeholder: '---\ntitel: …\n---\n\n## Zutaten\n…\n\n---\ntitel: nächstes Rezept\n---\n…', spellcheck: 'false' });
  const file = h('input', { type: 'file', accept: '.md,.txt,text/markdown,text/plain', multiple: true, hidden: true });
  const out = h('div');
  const check = h('button', { class: 'btn', type: 'button' }, 'Prüfen');
  let busy = false;

  const read = (f) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(`„${f.name}“ konnte nicht gelesen werden.`));
    r.readAsText(f, 'utf-8');
  });

  file.addEventListener('change', async (ev) => {
    const files = [...(ev.target.files ?? [])];
    ev.target.value = '';
    if (!files.length) return;
    try {
      const texts = await Promise.all(files.map(read));
      area.value = [area.value.trim(), ...texts.map((t) => t.trim())].filter(Boolean).join('\n\n');
      clear(out);
      toast(`${files.length} ${files.length === 1 ? 'Datei' : 'Dateien'} geladen.`, 'ok');
    } catch (e) { toast(e.message, 'error'); }
  });

  function showItems(res, confirmed) {
    clear(out);
    const open = res.items.filter((i) => i.status === 'neu').length;
    out.append(
      h('h3', { class: 'section-title' }, confirmed ? `${res.created} Rezepte angelegt` : `${res.items.length} Rezepte erkannt, ${open} neu`),
      h('div', { class: 'card' }, ...res.items.map((i) => {
        const [label, cls] = STATUS[i.status] ?? [i.status, 'chip'];
        return h('div', { class: 'import-row' },
          h('div', null, h('strong', null, i.titel), i.error && h('div', { class: 'small' }, i.error)),
          h('span', { class: cls }, label),
          confirmed && i.id && h('a', { class: 'link small', href: `#/rezept/${i.id}` }, 'Öffnen'));
      })));
    if (!confirmed && open) {
      out.append(h('div', { class: 'row sticky-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => run(true) }, `${open} ${open === 1 ? 'Rezept' : 'Rezepte'} importieren`)));
    } else if (!confirmed) out.append(h('p', { class: 'muted' }, 'Nichts Neues zu importieren.'));
  }

  async function run(confirm) {
    if (busy) return;
    busy = true;
    check.disabled = true;
    try {
      const res = await post('/recipes/import', { markdown: area.value, confirm });
      showItems(res, confirm);
      if (confirm) toast(`${res.created} angelegt.`, 'ok');
    } catch (e) { toast(e.offline ? 'Zum Importieren brauchst du eine Verbindung.' : e.message, 'error'); }
    busy = false;
    check.disabled = false;
  }
  check.addEventListener('click', () => run(false));

  return h('div', { class: 'page' },
    h('a', { class: 'back', href: '#/rezepte' }, icon('back', 20), 'Rezepte'),
    h('h1', null, 'Sammelimport'),
    h('p', { class: 'muted' }, 'Mehrere Rezepte auf einmal anlegen: Dateien auswählen oder den Text einfügen. Jedes Rezept beginnt mit seinem --- Kopf. Vorhandene Titel werden übersprungen, nichts wird überschrieben.'),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => file.click() }, icon('upload', 18), 'Dateien wählen (.md)')),
    file, area,
    h('div', { class: 'row' }, check),
    out);
}
