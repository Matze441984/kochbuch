import { h, icon, clear } from '../dom.js';
import { markdownToForm, formToMarkdown, validateForm, emptyForm, blankStep, COMMON_UNITS } from '../recipe-form.js';
import { SHARE_LABELS } from '../match.js';
import { get, post, put } from '../api.js';
import { state, toast } from '../state.js';

export async function editorView({ params, query }) {
  const mode = params.id ? (query.get('modus') === 'original' ? 'original' : 'fassung') : 'neu';
  let text = '';
  if (mode !== 'neu') {
    try {
      const d = await get(`/recipes/${encodeURIComponent(params.id)}${state.householdId ? `?household=${state.householdId}` : ''}`);
      text = mode === 'fassung' && d.fassung ? d.fassung.markdown : d.markdown;
      if (mode === 'original' && !d.canEditOriginal) {
        return h('div', { class: 'page' }, h('p', null, 'Das Original darf nur ein Administrator ändern. Speichere stattdessen eine eigene Fassung.'), h('a', { class: 'btn', href: `#/rezept/${params.id}` }, 'Zurück'));
      }
    } catch (e) { return h('div', { class: 'page' }, h('p', null, e.offline ? 'Zum Bearbeiten brauchst du eine Verbindung.' : e.message), h('a', { class: 'btn', href: '#/rezepte' }, 'Zurück')); }
  }
  let form = mode === 'neu' ? emptyForm() : markdownToForm(text);
  let advanced = false;
  const area = h('textarea', { class: 'input editor', spellcheck: 'false', 'aria-label': 'Rezepttext (Markdown)', rows: '24', hidden: true });
  const error = h('div', { class: 'error', role: 'alert', hidden: true });
  const save = h('button', { class: 'btn', type: 'button' }, mode === 'neu' ? 'Rezept speichern' : mode === 'fassung' ? 'Fassung speichern' : 'Original speichern');
  const formBox = h('div', { class: 'recipe-form' });
  const switchBtn = h('button', { class: 'btn ghost small-btn', type: 'button' }, 'Als Markdown bearbeiten');

  const showError = (msg) => { error.textContent = msg; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); };

  const field = (label, input, cls = '') => h('label', { class: `field ${cls}` }, h('span', null, label), input);
  const bind = (obj, key, el) => { el.addEventListener('input', () => { obj[key] = el.value; }); return el; };
  const textInput = (obj, key, props = {}) => bind(obj, key, h('input', { class: 'input', type: 'text', value: obj[key], ...props }));

  const move = (arr, i, d, rerender) => {
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    rerender();
  };
  const rowTools = (arr, i, rerender, blank) => h('div', { class: 'row-tools' },
    h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Nach oben', disabled: i === 0, onclick: () => move(arr, i, -1, rerender) }, '↑'),
    h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Nach unten', disabled: i === arr.length - 1, onclick: () => move(arr, i, 1, rerender) }, '↓'),
    h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Zeile löschen', onclick: () => { arr.splice(i, 1); if (!arr.length) arr.push(blank()); rerender(); } }, icon('trash', 18)));

  const ingBox = h('div', { class: 'form-rows' });
  ingBox.addEventListener('change', () => refreshLinks());
  const renderIngs = () => {
    clear(ingBox);
    form.zutaten.forEach((z, i) => {
      ingBox.append(h('div', { class: 'ing-row' },
        bind(z, 'amount', h('input', { class: 'input amt', type: 'text', inputmode: 'text', placeholder: 'Menge', 'aria-label': 'Menge', value: z.amount })),
        bind(z, 'unit', h('input', { class: 'input unit', type: 'text', list: 'kb-units', placeholder: 'Einheit', 'aria-label': 'Einheit', value: z.unit })),
        bind(z, 'name', h('input', { class: 'input name', type: 'text', placeholder: 'Zutat', 'aria-label': 'Zutat', value: z.name })),
        rowTools(form.zutaten, i, renderIngs, () => ({ amount: '', unit: '', name: '' }))));
    });
    refreshLinks();
  };
  const stepBox = h('div', { class: 'form-rows' });

  // Zutaten-Zuordnung pro Schritt (aufklappbar). Erst eine Änderung macht die Zuordnung „ausdrücklich“ und wird als Tag gespeichert.
  let linkBoxes = [];
  const linkList = (st) => {
    const box = h('div', { class: 'link-list' });
    const named = form.zutaten.filter((z) => String(z.name).trim());
    if (!named.length) box.append(h('p', { class: 'small' }, 'Trage zuerst Zutaten ein.'));
    for (const z of named) {
      const link = st.links.find((l) => l.ing === z);
      const cb = h('input', { type: 'checkbox', checked: !!link });
      const sel = h('select', { class: 'input share', 'aria-label': `Anteil von ${z.name}` },
        ...SHARE_LABELS.map(([v, label]) => h('option', { value: v }, label)));
      sel.value = String(SHARE_LABELS.find(([v]) => Math.abs(Number(v) - (link?.share ?? 1)) < 0.002)?.[0] ?? 1);
      sel.hidden = !link;
      const apply = () => {
        st.links = st.links.filter((l) => l.ing !== z);
        if (cb.checked) st.links.push({ ing: z, share: Number(sel.value) });
        st.links.sort((a, b) => form.zutaten.indexOf(a.ing) - form.zutaten.indexOf(b.ing));
        st.explicit = true;
        sel.hidden = !cb.checked;
        const sum = box.closest('details')?.querySelector('summary');
        if (sum) sum.textContent = `Zutaten für diesen Schritt (${st.links.length})`;
      };
      cb.addEventListener('change', apply);
      sel.addEventListener('change', apply);
      box.append(h('label', { class: 'link-item' }, cb, h('span', null, `${z.amount} ${z.unit} ${z.name}`.replace(/\s+/g, ' ').trim()), sel));
    }
    return box;
  };
  function refreshLinks() {
    for (const { st, holder } of linkBoxes) { clear(holder); holder.append(linkList(st)); }
  }

  const renderSteps = () => {
    clear(stepBox);
    linkBoxes = [];
    form.schritte.forEach((st, i) => {
      stepBox.append(h('div', { class: 'step-row' },
        h('span', { class: 'form-step-no' }, String(i + 1)),
        h('div', { class: 'step-main' },
          bind(st, 'text', h('textarea', { class: 'input', rows: '2', placeholder: 'Was ist zu tun?', 'aria-label': `Schritt ${i + 1}`, value: st.text })),
          h('label', { class: 'timer-field' }, 'Timer',
            bind(st, 'timer', h('input', { class: 'input', type: 'text', inputmode: 'decimal', placeholder: 'Min', 'aria-label': 'Timer in Minuten', value: st.timer })), 'Min'),
          linksFor(st)),
        rowTools(form.schritte, i, renderSteps, blankStep)));
    });
  };
  function linksFor(st) {
    const holder = h('div');
    linkBoxes.push({ st, holder });
    holder.append(linkList(st));
    return h('details', { class: 'step-links' },
      h('summary', null, `Zutaten für diesen Schritt (${st.links.length})`), holder,
      h('p', { class: 'small' }, st.explicit ? 'Ausdrücklich festgelegt.' : 'Automatisch erkannt. Eine Änderung hier legt die Zuordnung fest.'));
  }
  const section = (title, key, placeholder) => field(title, bind(form, key, h('textarea', { class: 'input', rows: '3', placeholder, value: form[key] })));

  const buildForm = () => {
    clear(formBox);
    const units = h('datalist', { id: 'kb-units' }, ...COMMON_UNITS.map((u) => h('option', { value: u })));
    const warm = h('input', { type: 'checkbox', checked: form.aufwaermbar });
    warm.addEventListener('change', () => { form.aufwaermbar = warm.checked; });
    renderIngs();
    renderSteps();
    formBox.append(
      units,
      field('Titel', textInput(form, 'titel', { placeholder: 'z. B. Tortelloni-Auflauf', required: true })),
      field('Kurzbeschreibung', textInput(form, 'untertitel', { placeholder: 'ein Satz dazu' })),
      h('div', { class: 'form-grid' },
        field('Portionen', textInput(form, 'portionen', { inputmode: 'numeric' })),
        field('Zeit (Minuten)', textInput(form, 'zeit', { inputmode: 'numeric', placeholder: 'z. B. 40' }))),
      h('label', { class: 'check-line' }, warm, 'Gut aufwärmbar'),
      field('Haltbarkeit', textInput(form, 'haltbar', { placeholder: 'z. B. 2–3 Tage im Kühlschrank' })),
      field('Geräte (Komma getrennt)', textInput(form, 'geraete', { placeholder: 'z. B. Thermomix, Bosch AutoCook' })),
      field('Tags (Komma getrennt)', textInput(form, 'tags', { placeholder: 'z. B. nudeln, auflauf' })),
      h('h2', { class: 'form-h' }, 'Zutaten'),
      ingBox,
      h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => { form.zutaten.push({ amount: '', unit: '', name: '' }); renderIngs(); ingBox.lastElementChild?.querySelector('.amt')?.focus(); } }, icon('plus', 18), 'Zutat hinzufügen'),
      h('h2', { class: 'form-h' }, 'Schritte'),
      stepBox,
      h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => { form.schritte.push(blankStep()); renderSteps(); stepBox.lastElementChild?.querySelector('textarea')?.focus(); } }, icon('plus', 18), 'Schritt hinzufügen'),
      h('h2', { class: 'form-h' }, 'Zusätzliches (optional)'),
      section('Vorbereiten (eine Zeile pro Punkt)', 'vorbereiten', 'Was lässt sich vorher erledigen?'),
      section('Aufwärmen (eine Zeile pro Punkt)', 'aufwaermen', 'z. B. Mikrowelle: 2–3 Minuten bei 600 W'),
      section('Hinweise (eine Zeile pro Punkt)', 'hinweise', 'Tipps und Abwandlungen'));
  };

  const setAdvanced = (on) => {
    error.hidden = true;
    if (on) {
      area.value = formToMarkdown(form);
    } else {
      form = markdownToForm(area.value);
      buildForm();
    }
    advanced = on;
    area.hidden = !on;
    formBox.hidden = on;
    switchBtn.textContent = on ? 'Zurück zum Formular' : 'Als Markdown bearbeiten';
  };
  switchBtn.addEventListener('click', () => setAdvanced(!advanced));
  buildForm();

  const file = h('input', { type: 'file', accept: '.md,.markdown,.txt,text/markdown,text/plain', hidden: true, onchange: async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    if (f.size > 100_000) { toast('Die Datei ist zu groß.', 'error'); return; }
    const t = await f.text();
    if (advanced) area.value = t; else { form = markdownToForm(t); buildForm(); }
    toast(`„${f.name}“ geladen – prüfe die Angaben und speichere.`, 'ok');
    ev.target.value = '';
  } });

  save.addEventListener('click', async () => {
    error.hidden = true;
    let markdown;
    if (advanced) {
      markdown = area.value;
    } else {
      const problem = validateForm(form);
      if (problem) { showError(problem); return; }
      markdown = formToMarkdown(form);
    }
    save.disabled = true;
    try {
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
      showError(e.offline ? 'Zum Speichern brauchst du eine Verbindung.' : e.message);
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
      switchBtn),
    file, error, formBox, area,
    h('details', { class: 'card help' }, h('summary', null, 'Hinweise zum Ausfüllen'),
      h('ul', { class: 'bullets' },
        h('li', null, 'Mengen werden beim Ändern der Portionen umgerechnet: Menge, Einheit und Zutat getrennt eintragen, z. B. „250“, „g“, „Mehl“. Ohne Menge (z. B. „Salz, Pfeffer“) nur den Namen ausfüllen.'),
        h('li', null, 'Ein Timer (in Minuten) erzeugt im Kochmodus einen Zeitknopf am Schritt.'),
        h('li', null, 'Mit „Als Markdown bearbeiten“ siehst du den Rohtext des Rezepts.'))),
    h('div', { class: 'row sticky-actions' }, save));
}
