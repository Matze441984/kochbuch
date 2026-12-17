import { h, icon, clear } from '../dom.js';
import { post } from '../api.js';
import { state, toast } from '../state.js';
import { emptyState } from '../widgets.js';
import { diffLines, hasChanges } from '../diff.js';

/** Sammelimport (nur Admin): mehrere Rezepte aus Dateien oder Text, mit Vergleich, Überschreiben und Umbenennen. */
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
  let rows = []; // { item, action, titel, ... }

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
      rows = [];
      clear(out);
      toast(`${files.length} ${files.length === 1 ? 'Datei' : 'Dateien'} geladen.`, 'ok');
    } catch (e) { toast(e.message, 'error'); }
  });

  const sameTitle = (a, b) => a.trim().toLocaleLowerCase('de') === b.trim().toLocaleLowerCase('de');

  // Wird true, sobald an einer Zeile etwas für den Import vorgesehen ist.
  const willDo = (r) => {
    if (r.item.status === 'neu') return r.action !== 'skip';
    if (r.item.status === 'doppelt') {
      if (r.action === 'overwrite') return !!r.item.existingId && r.changed;
      if (r.action === 'new') return !!r.titel.trim() && !sameTitle(r.titel, r.item.titel);
    }
    return false;
  };

  // Nur Änderungen mit je 2 Zeilen Umgebung zeigen, der Rest wird mit „…“ zusammengefasst.
  function diffBox(r) {
    const keep = r.diff.map((d) => d.type !== 'same');
    const show = keep.map((_, i) => { for (let k = i - 2; k <= i + 2; k += 1) if (keep[k]) return true; return false; });
    const nodes = [];
    r.diff.forEach((d, i) => {
      if (!show[i]) { if (show[i - 1] || i === 0) nodes.push(h('div', { class: 'diff-gap' }, '…')); return; }
      nodes.push(h('div', { class: `diff-${d.type}` }, h('span', { class: 'diff-mark' }, d.type === 'add' ? '+' : d.type === 'del' ? '−' : ' '), d.text || ' '));
    });
    return h('pre', { class: 'diff' }, ...nodes);
  }

  function renderRow(r, refresh) {
    const { item } = r;
    if (item.status === 'fehler') {
      return h('div', { class: 'import-row' }, h('div', null, h('strong', null, item.titel), h('div', { class: 'small' }, item.error)),
        h('span', { class: 'chip red' }, 'fehlerhaft, wird übersprungen'));
    }
    if (item.status === 'neu') {
      const title = h('input', { class: 'input', value: r.titel, 'aria-label': 'Titel', maxlength: '120' });
      title.addEventListener('input', () => { r.titel = title.value; });
      const skip = h('input', { type: 'checkbox', checked: r.action !== 'skip' });
      skip.addEventListener('change', () => { r.action = skip.checked ? 'new' : 'skip'; refresh(); });
      return h('div', { class: 'import-row col' },
        h('div', { class: 'row-line' }, h('label', { class: 'check-line' }, skip, ' importieren'), h('span', { class: 'chip green' }, 'neu')),
        title);
    }
    // doppelt
    const sel = h('select', { class: 'input', 'aria-label': 'Aktion' },
      h('option', { value: 'skip' }, 'Überspringen'),
      r.item.existingId && h('option', { value: 'overwrite' }, 'Vorhandenes überschreiben'),
      h('option', { value: 'new' }, 'Als neues Rezept anlegen'));
    sel.value = r.action;
    const title = h('input', { class: 'input', value: r.titel, 'aria-label': 'Neuer Titel', maxlength: '120' });
    title.hidden = r.action !== 'new';
    title.addEventListener('input', () => { r.titel = title.value; refresh(); });
    sel.addEventListener('change', () => {
      r.action = sel.value;
      if (r.action === 'new' && sameTitle(r.titel, item.titel)) r.titel = `${item.titel} (2)`;
      refresh(true);
    });
    const diff = diffBox(r);
    diff.hidden = !r.showDiff;
    const toggle = r.item.existingId && h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => { r.showDiff = !r.showDiff; diff.hidden = !r.showDiff; } },
      r.changed ? 'Unterschiede anzeigen' : 'Keine Unterschiede');
    if (toggle && !r.changed) toggle.disabled = true;
    return h('div', { class: 'import-row col' },
      h('div', { class: 'row-line' }, h('strong', null, item.titel),
        h('span', { class: 'chip' }, item.error ?? (r.changed ? 'gibt es schon, anders' : 'gibt es schon, identisch'))),
      h('div', { class: 'import-actions' }, sel, toggle), title, diff);
  }

  function render(confirmedRes) {
    clear(out);
    if (confirmedRes) {
      out.append(
        h('h3', { class: 'section-title' }, `${confirmedRes.created} angelegt, ${confirmedRes.overwritten} überschrieben`),
        h('div', { class: 'card' }, ...confirmedRes.items.map((i) => h('div', { class: 'import-row' },
          h('div', null, h('strong', null, i.titel), i.error && h('div', { class: 'small' }, i.error)),
          h('span', { class: ['angelegt', 'überschrieben'].includes(i.status) ? 'chip green' : 'chip' }, i.status),
          i.id && h('a', { class: 'link small', href: `#/rezept/${i.id}` }, 'Öffnen')))));
      return;
    }
    const count = h('button', { class: 'btn', type: 'button', onclick: () => run(true) });
    const refresh = (full) => {
      const n = rows.filter(willDo).length;
      count.textContent = n ? `${n} ${n === 1 ? 'Rezept' : 'Rezepte'} importieren` : 'Nichts zu importieren';
      count.disabled = !n;
      if (full === true) render();
    };
    const overw = rows.filter((r) => r.action === 'overwrite' && willDo(r)).length;
    const setAll = (mode) => {
      for (const r of rows) {
        if (r.item.status === 'neu') r.action = mode === 'none' ? 'skip' : 'new';
        else if (r.item.status === 'doppelt') {
          if (mode === 'all' && r.item.existingId && r.changed) r.action = 'overwrite';
          else if (mode === 'none' || !r.item.existingId || !r.changed) r.action = 'skip';
        }
      }
      render();
    };
    const hasDup = rows.some((r) => r.item.status === 'doppelt');
    out.append(h('h3', { class: 'section-title' }, `${rows.length} Rezepte erkannt`),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => setAll('all') }, hasDup ? 'Alle übernehmen (Geänderte überschreiben)' : 'Alle übernehmen'),
        h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => setAll('none') }, 'Keins übernehmen')),
      h('div', { class: 'card' }, ...rows.map((r) => renderRow(r, refresh))),
      overw ? h('p', { class: 'small' }, 'Beim Überschreiben bleibt die alte Fassung als Sicherungsdatei im Datenordner liegen. Fotos, Bewertungen und Fassungen bleiben erhalten.') : null,
      h('div', { class: 'row sticky-actions' }, count));
    refresh();
  }

  async function run(confirm) {
    if (busy) return;
    busy = true;
    check.disabled = true;
    try {
      if (!confirm) {
        const res = await post('/recipes/import', { markdown: area.value, confirm: false });
        rows = res.items.map((item) => {
          const diff = item.old ? diffLines(item.old, item.new) : [];
          return { item, action: 'skip', titel: item.titel, diff, changed: item.old ? hasChanges(diff) : true, showDiff: false };
        });
        for (const r of rows) if (r.item.status === 'neu') r.action = 'new';
        render();
      } else {
        const decisions = rows.map((r, index) => {
          if (r.item.status === 'neu') return { index, action: r.action, titel: r.titel.trim() === r.item.titel ? '' : r.titel.trim() };
          if (r.item.status === 'doppelt') return { index, action: willDo(r) ? r.action : 'skip', titel: r.action === 'new' ? r.titel.trim() : '' };
          return { index, action: 'skip' };
        });
        const res = await post('/recipes/import', { markdown: area.value, confirm: true, decisions });
        render(res);
        toast(`${res.created} angelegt, ${res.overwritten} überschrieben.`, 'ok');
      }
    } catch (e) { toast(e.offline ? 'Zum Importieren brauchst du eine Verbindung.' : e.message, 'error'); }
    busy = false;
    check.disabled = false;
  }
  check.addEventListener('click', () => run(false));

  return h('div', { class: 'page' },
    h('a', { class: 'back', href: '#/rezepte' }, icon('back', 20), 'Rezepte'),
    h('h1', null, 'Sammelimport'),
    h('p', { class: 'muted' }, 'Mehrere Rezepte auf einmal anlegen: Dateien auswählen oder Text einfügen. Jedes Rezept beginnt mit seinem --- Kopf. Bei vorhandenen Titeln siehst du die Unterschiede und entscheidest: überspringen, überschreiben oder unter neuem Titel anlegen.'),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => file.click() }, icon('upload', 18), 'Dateien wählen (.md)')),
    file, area,
    h('div', { class: 'row' }, check),
    out);
}
