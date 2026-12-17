// Umwandlung zwischen dem Rezept-Markdown und dem Formularmodell des Editors (ohne DOM, testbar).
import { splitStepTag, linkSteps, tagName, shareLabel } from './match.js';

export const COMMON_UNITS = [
  'g', 'kg', 'ml', 'l', 'EL', 'TL', 'Prise', 'Packung', 'Dose', 'Becher', 'Bund', 'Zehe', 'Scheibe', 'Stück', 'Stange', 'Schuss', 'Handvoll', 'Päckchen', 'Glas', 'Tasse',
];
const UNITS = new Set([
  'g', 'kg', 'mg', 'ml', 'l', 'cl', 'dl', 'el', 'tl', 'prise', 'prisen', 'packung', 'packungen', 'pck', 'pck.',
  'becher', 'dose', 'dosen', 'stück', 'stk', 'stk.', 'bund', 'zehe', 'zehen', 'scheibe', 'scheiben',
  'glas', 'päckchen', 'tasse', 'tassen', 'schuss', 'handvoll', 'block', 'würfel', 'stange', 'stangen',
]);
const NUM_RE = /^(\d+([.,]\d+)?|\d+\/\d+|\d*[½¼¾⅓⅔⅛])$/;

export const blankStep = () => ({ text: '', timer: '', links: [], explicit: false });

export function emptyForm() {
  return {
    titel: '', untertitel: '', portionen: '2', zeit: '', aufwaermbar: false, haltbar: '', geraete: '', tags: '',
    zutaten: [{ amount: '', unit: '', name: '' }],
    schritte: [blankStep()],
    vorbereiten: '', aufwaermen: '', hinweise: '',
  };
}

const SECTION_KEYS = {
  zutaten: 'zutaten', schritte: 'schritte', zubereitung: 'schritte', vorbereiten: 'vorbereiten',
  'aufwärmen': 'aufwaermen', aufwaermen: 'aufwaermen', hinweise: 'hinweise',
};

function parseIngredient(line) {
  const parts = line.trim().split(/\s+/);
  let amount = '';
  let i = 0;
  if (parts[0] && NUM_RE.test(parts[0])) {
    amount = parts[0];
    i = 1;
    if (/^\d+$/.test(parts[0]) && parts[1] && /^\d+\/\d+$/.test(parts[1])) { amount = `${parts[0]} ${parts[1]}`; i = 2; }
  }
  let unit = '';
  if (amount && parts[i] && UNITS.has(parts[i].toLowerCase())) { unit = parts[i]; i += 1; }
  const name = parts.slice(i).join(' ');
  if (amount && !name) return { amount: '', unit: '', name: line.trim() };
  return { amount, unit, name };
}

function parseStep(raw) {
  const { text: line, tokens } = splitStepTag(raw);
  const m = line.match(/\[\s*timer\s*:?\s*(\d+(?:[.,]\d+)?)\s*(sek|s|min|m|std|h)\.?\s*\]/i);
  if (!m) return { text: line, timer: '', tokens };
  const value = Number(m[1].replace(',', '.'));
  const u = m[2].toLowerCase();
  const min = u.startsWith('s') ? value / 60 : u.startsWith('m') ? value : value * 60;
  const timer = String(Math.round(min * 100) / 100).replace('.', ',');
  return { text: line.replace(m[0], '').replace(/\s{2,}/g, ' ').trim(), timer, tokens };
}

export function markdownToForm(markdown) {
  const form = emptyForm();
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  const meta = {};
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  if (lines[i]?.trim() === '---') {
    i += 1;
    while (i < lines.length && lines[i].trim() !== '---') {
      const m = lines[i].match(/^([\p{L}_ -]+?):\s*(.*)$/u);
      if (m) meta[m[1].trim().toLowerCase()] = m[2].trim();
      i += 1;
    }
    i += 1;
  }
  const sections = {};
  let current = null;
  for (; i < lines.length; i += 1) {
    const hm = lines[i].match(/^##\s+(.+?)\s*$/);
    if (hm) {
      current = SECTION_KEYS[hm[1].toLowerCase()] || null;
      if (current && !sections[current]) sections[current] = [];
      continue;
    }
    if (current && lines[i].trim()) sections[current].push(lines[i].trim());
  }
  const bullets = (arr = []) => arr.map((l) => l.replace(/^[-*•]\s+/, '').replace(/^\d+[.)]\s+/, '')).filter(Boolean);

  form.titel = meta.titel || meta.title || '';
  form.untertitel = meta.untertitel || '';
  form.portionen = meta.portionen || '2';
  form.zeit = meta.zeit || '';
  form.aufwaermbar = ['ja', 'true', 'yes', '1', 'wahr'].includes((meta.aufwaermbar || '').toLowerCase());
  form.haltbar = meta.haltbar || '';
  form.geraete = meta.geraete || '';
  form.tags = meta.tags || '';
  const zut = bullets(sections.zutaten).map(parseIngredient);
  form.zutaten = zut.length ? zut : [{ amount: '', unit: '', name: '' }];
  const sch = bullets(sections.schritte).map(parseStep);
  const linked = linkSteps(sch, form.zutaten);
  form.schritte = sch.length
    ? sch.map((st, k) => ({ text: st.text, timer: st.timer, explicit: linked[k].explicit, links: linked[k].zutaten.map((z) => ({ ing: form.zutaten[z.i], share: z.share })) }))
    : [blankStep()];
  form.vorbereiten = bullets(sections.vorbereiten).join('\n');
  form.aufwaermen = bullets(sections.aufwaermen).join('\n');
  form.hinweise = bullets(sections.hinweise).join('\n');
  return form;
}

const one = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();

export function formToMarkdown(f) {
  const out = ['---', `titel: ${one(f.titel)}`];
  if (one(f.untertitel)) out.push(`untertitel: ${one(f.untertitel)}`);
  out.push(`portionen: ${one(f.portionen) || '2'}`);
  if (one(f.zeit)) out.push(`zeit: ${one(f.zeit)}`);
  out.push(`aufwaermbar: ${f.aufwaermbar ? 'ja' : 'nein'}`);
  if (one(f.haltbar)) out.push(`haltbar: ${one(f.haltbar)}`);
  if (one(f.geraete)) out.push(`geraete: ${one(f.geraete)}`);
  if (one(f.tags)) out.push(`tags: ${one(f.tags)}`);
  out.push('---', '', '## Zutaten');
  for (const z of f.zutaten) {
    const line = [one(z.amount), one(z.unit), one(z.name)].filter(Boolean).join(' ');
    if (line) out.push(`- ${line}`);
  }
  out.push('', '## Schritte');
  let n = 0;
  for (const s of f.schritte) {
    const text = one(s.text);
    if (!text) continue;
    n += 1;
    const t = one(s.timer);
    // Zuordnung nur schreiben, wenn sie ausdrücklich gesetzt wurde; sonst bleibt die automatische Erkennung aktiv.
    const links = (s.links ?? []).filter((l) => f.zutaten.includes(l.ing) && tagName(l.ing.name));
    let tag = '';
    if (s.explicit) {
      tag = links.length
        ? ` [Zutaten: ${links.map((l) => `${tagName(l.ing.name)}${l.share < 1 ? ` (${shareLabel(l.share)})` : ''}`).join(', ')}]`
        : ' [Zutaten: keine]';
    }
    out.push(`${n}. ${text}${t ? ` [Timer: ${t} Min]` : ''}${tag}`);
  }
  for (const [key, title] of [['vorbereiten', 'Vorbereiten'], ['aufwaermen', 'Aufwärmen'], ['hinweise', 'Hinweise']]) {
    const items = String(f[key] || '').split('\n').map((l) => l.trim().replace(/^[-*•]\s+/, '')).filter(Boolean);
    if (items.length) out.push('', `## ${title}`, ...items.map((l) => `- ${l}`));
  }
  return `${out.join('\n')}\n`;
}

/** Prüfung vor dem Speichern; gibt eine Fehlermeldung oder null zurück. */
export function validateForm(f) {
  if (!one(f.titel)) return 'Bitte gib einen Titel ein.';
  if (!f.zutaten.some((z) => one(z.name))) return 'Mindestens eine Zutat fehlt.';
  if (!f.schritte.some((s) => one(s.text))) return 'Mindestens ein Schritt fehlt.';
  const p = Number(String(f.portionen).replace(',', '.'));
  if (!(p >= 1)) return 'Die Portionen müssen mindestens 1 sein.';
  if (one(f.zeit) && !(Number(one(f.zeit)) > 0)) return 'Die Zeit muss eine Zahl in Minuten sein.';
  for (const s of f.schritte) if (one(s.timer) && !/^\d+([.,]\d+)?$/.test(one(s.timer))) return 'Ein Timer muss eine Zahl in Minuten sein.';
  return null;
}
