// Parser für Rezepte im Markdown-Format des Kochbuchs.
// Format siehe docs/REZEPT-FORMAT.md
import { splitStepTag, linkSteps } from '../web/app/match.js';

const UNITS = new Set([
  'g', 'kg', 'mg', 'ml', 'l', 'cl', 'dl', 'el', 'tl', 'prise', 'prisen', 'packung', 'packungen', 'pck', 'pck.',
  'becher', 'dose', 'dosen', 'stück', 'stk', 'stk.', 'bund', 'zehe', 'zehen', 'scheibe', 'scheiben',
  'glas', 'päckchen', 'tasse', 'tassen', 'schuss', 'handvoll', 'block', 'würfel', 'stange', 'stangen',
]);

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

export class RecipeError extends Error {}

export function slugify(text) {
  return (
    String(text)
      .toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'rezept'
  );
}

function parseNumber(token) {
  if (FRACTIONS[token] !== undefined) return FRACTIONS[token];
  const mixed = token.match(/^(\d+)([½¼¾⅓⅔⅛])$/);
  if (mixed) return Number(mixed[1]) + FRACTIONS[mixed[2]];
  const frac = token.match(/^(\d+)\/(\d+)$/);
  if (frac) return Number(frac[2]) ? Number(frac[1]) / Number(frac[2]) : null;
  if (/^\d+([.,]\d+)?$/.test(token)) return Number(token.replace(',', '.'));
  return null;
}

export function parseIngredient(raw) {
  const text = raw.trim();
  const parts = text.split(/\s+/);
  let amount = null;
  let idx = 0;
  if (parts.length) {
    // Bereich "1-2" wird nicht skaliert, sondern als Text belassen
    const n = parseNumber(parts[0]);
    if (n !== null) {
      amount = n;
      idx = 1;
      // "1 1/2"
      if (parts[1] && /^\d+\/\d+$/.test(parts[1]) && Number.isInteger(n)) {
        const f = parseNumber(parts[1]);
        if (f !== null) { amount = n + f; idx = 2; }
      }
    }
  }
  let unit = '';
  if (amount !== null && parts[idx] && UNITS.has(parts[idx].toLowerCase())) {
    unit = parts[idx];
    idx += 1;
  }
  const name = parts.slice(idx).join(' ');
  if (amount !== null && !name) return { raw: text, amount: null, unit: '', name: text };
  return { raw: text, amount, unit, name: name || text };
}

function parseTimer(text) {
  const m = text.match(/\[\s*timer\s*:?\s*(\d+(?:[.,]\d+)?)\s*(sek|s|min|m|std|h)\.?\s*\]/i);
  if (!m) return { text, timerSec: null };
  const value = Number(m[1].replace(',', '.'));
  const u = m[2].toLowerCase();
  const sec = u.startsWith('s') ? value : u.startsWith('m') ? value * 60 : value * 3600;
  return { text: text.replace(m[0], '').replace(/\s{2,}/g, ' ').trim(), timerSec: Math.round(sec) };
}

function parseBool(v) {
  return ['ja', 'true', 'yes', '1', 'wahr'].includes(String(v || '').trim().toLowerCase());
}

const SECTION_KEYS = {
  zutaten: 'zutaten',
  schritte: 'schritte',
  zubereitung: 'schritte',
  vorbereiten: 'vorbereiten',
  'aufwärmen': 'aufwaermen',
  aufwaermen: 'aufwaermen',
  hinweise: 'hinweise',
};

/** Parst Markdown in eine strukturierte Form. Wirft RecipeError mit deutscher Meldung. */
export function parseRecipe(markdown) {
  if (typeof markdown !== 'string') throw new RecipeError('Kein Text übergeben.');
  if (markdown.length > 60_000) throw new RecipeError('Das Rezept ist zu lang (maximal 60.000 Zeichen).');
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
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
    const line = lines[i];
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      current = SECTION_KEYS[h[1].toLowerCase()] || null;
      if (current && !sections[current]) sections[current] = [];
      continue;
    }
    if (current && line.trim()) sections[current].push(line.trim());
  }

  const title = meta.titel || meta.title;
  if (!title) throw new RecipeError('Es fehlt der Titel (Zeile „titel: …“ im Kopfbereich).');
  if (title.length > 120) throw new RecipeError('Der Titel ist zu lang.');
  const bullets = (arr = []) => arr.map((l) => l.replace(/^[-*•]\s+/, '').replace(/^\d+[.)]\s+/, '')).filter(Boolean);

  const zutaten = bullets(sections.zutaten).map(parseIngredient);
  if (!zutaten.length) throw new RecipeError('Es fehlt der Abschnitt „## Zutaten“ mit mindestens einer Zeile.');
  const rawSteps = bullets(sections.schritte).map((line) => {
    const { text, tokens } = splitStepTag(line);
    return { ...parseTimer(text), tokens };
  });
  if (!rawSteps.length) throw new RecipeError('Es fehlt der Abschnitt „## Schritte“ mit mindestens einer Zeile.');
  const links = linkSteps(rawSteps, zutaten);
  const schritte = rawSteps.map((s, k) => ({ text: s.text, timerSec: s.timerSec, zutaten: links[k].zutaten, explicit: links[k].explicit }));

  const portionen = Math.max(1, Math.min(100, Math.round(Number(String(meta.portionen || '2').replace(',', '.'))) || 2));
  const zeit = Number(meta.zeit) > 0 ? Math.round(Number(meta.zeit)) : null;
  const geraete = (meta.geraete || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 6);
  const tags = (meta.tags || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10);

  return {
    meta: {
      titel: title,
      untertitel: meta.untertitel || '',
      portionen,
      zeit,
      aufwaermbar: parseBool(meta.aufwaermbar),
      haltbar: meta.haltbar || '',
      geraete,
      tags,
    },
    zutaten,
    schritte,
    vorbereiten: bullets(sections.vorbereiten),
    aufwaermen: bullets(sections.aufwaermen),
    hinweise: bullets(sections.hinweise),
  };
}

export function summarize(parsed) {
  const { meta } = parsed;
  return {
    title: meta.titel,
    subtitle: meta.untertitel,
    servings: meta.portionen,
    minutes: meta.zeit,
    warmable: meta.aufwaermbar,
    devices: meta.geraete,
    tags: meta.tags,
  };
}

/**
 * Teilt einen Text mit mehreren Rezepten in einzelne Rezepttexte.
 * Ein Rezept beginnt mit einem Kopfbereich (--- / key: wert / ---). Ein "---" im Text, auf das keine
 * "key: wert"-Zeile folgt, gilt als Trennlinie im Rezept und teilt nichts. Code-Zäune (```) werden ignoriert.
 */
export function splitRecipes(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n').filter((l) => !/^\s*```/.test(l));
  const keyLine = /^[\p{L}_ -]+?:/u;
  const chunks = [];
  let cur = null;
  let inHead = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (inHead) {
      cur.push(line);
      if (line.trim() === '---') inHead = false;
      continue;
    }
    if (line.trim() === '---') {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j += 1;
      if (j < lines.length && keyLine.test(lines[j])) {
        cur = [line];
        chunks.push(cur);
        inHead = true;
        continue;
      }
    }
    if (cur) cur.push(line);
  }
  return chunks.map((c) => `${c.join('\n').trim()}\n`);
}

/** Setzt (oder ergänzt) die Zeile "titel:" im Kopfbereich. */
export function withTitle(markdown, titel) {
  const clean = String(titel).replace(/[\r\n]+/g, ' ').trim();
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  if (lines[i]?.trim() !== '---') return `---\ntitel: ${clean}\n---\n\n${markdown}`;
  for (let j = i + 1; j < lines.length && lines[j].trim() !== '---'; j += 1) {
    if (/^titel\s*:/i.test(lines[j])) { lines[j] = `titel: ${clean}`; return lines.join('\n'); }
  }
  lines.splice(i + 1, 0, `titel: ${clean}`);
  return lines.join('\n');
}
