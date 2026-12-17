// Zuordnung von Zutaten zu Schritten (ohne DOM; wird vom Server und vom Editor genutzt).

const STOP = new Set([
  'optional', 'frisch', 'frische', 'frischen', 'mittelgroße', 'mittelgroßen', 'mittelgroß', 'große', 'großen', 'kleine', 'kleinen',
  'aus', 'der', 'dem', 'den', 'die', 'das', 'ein', 'eine', 'oder', 'und', 'nach', 'belieben', 'etwas', 'ohne', 'mit', 'für', 'als',
  'dose', 'tiefgekühlt', 'tiefgekühlte', 'roh', 'rohe', 'rohen', 'trocken', 'alternativ', 'packung', 'ganze', 'ganzen', 'ca',
]);

const words = (text) => String(text).toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);

/** Kurzname für Tags: ohne Klammern, nur der Teil vor dem ersten Komma. */
export const tagName = (name) => String(name).replace(/\([^)]*\)/g, '').split(',')[0].replace(/\s+/g, ' ').trim();

function sameWord(w, k) {
  if (w === k) return true;
  const min = Math.min(w.length, k.length);
  if (min < 4) return false;
  let lcp = 0;
  while (lcp < min && w[lcp] === k[lcp]) lcp += 1;
  if (k.length >= w.length) {
    // Zutat ist länger: Beugung ("Zwiebel/Zwiebeln") oder Kurzform im Schritt ("Hähnchen" für "Hähnchenbrust")
    if (lcp >= w.length || (lcp >= 4 && lcp >= min - 1)) return true;
  } else if (lcp >= k.length && w.length - k.length <= 2) {
    return true; // Beugung im Schritt ("Zwiebeln" für "Zwiebel"), aber nicht "Tomatenmark" für "Tomaten"
  }
  return min >= 5 && (w.endsWith(k) || k.endsWith(w)); // Grundwort ("Sahne/Schlagsahne")
}

const keyWords = (name) => words(String(name).replace(/\([^)]*\)/g, ' ')).filter((w) => w.length >= 2 && !STOP.has(w));

/** Indizes der Zutaten, die im Schritttext vorkommen. */
export function autoMatch(stepText, zutaten) {
  const sw = words(stepText);
  const out = [];
  zutaten.forEach((z, i) => {
    const keys = keyWords(z.name);
    if (keys.some((k) => sw.some((w) => sameWord(w, k)))) out.push(i);
  });
  return out;
}

/** Findet die Zutat zu einem Tag-Namen: erst genau, dann enthalten, zuletzt ähnlich. */
export function findIngredient(token, zutaten) {
  const t = String(token).trim().toLowerCase();
  if (!t) return -1;
  let i = zutaten.findIndex((z) => tagName(z.name).toLowerCase() === t);
  if (i < 0) i = zutaten.findIndex((z) => String(z.name).toLowerCase() === t);
  if (i < 0) i = zutaten.findIndex((z) => String(z.name).toLowerCase().includes(t));
  if (i < 0) i = zutaten.findIndex((z) => z.name.length >= 3 && t.includes(String(z.name).toLowerCase()));
  if (i < 0) i = autoMatch(token, zutaten)[0] ?? -1;
  return i;
}

const FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

/** Anteil aus "⅓", "1/3", "50%" oder "0,5". Ungültig ergibt 1. */
export function parseShare(text) {
  const t = String(text ?? '').trim();
  let v = null;
  if (FRAC[t] !== undefined) v = FRAC[t];
  else if (/^\d+\s*\/\s*\d+$/.test(t)) { const [a, b] = t.split('/').map(Number); v = b ? a / b : null; }
  else if (/^\d+([.,]\d+)?\s*%$/.test(t)) v = Number(t.replace('%', '').replace(',', '.')) / 100;
  else if (/^\d*[.,]\d+$/.test(t)) v = Number(t.replace(',', '.'));
  return v !== null && v > 0 && v < 1 ? Math.round(v * 1000) / 1000 : 1;
}

export const SHARE_LABELS = [['1', 'alles'], ['0.5', '½'], ['0.333', '⅓'], ['0.25', '¼'], ['0.667', '⅔'], ['0.75', '¾']];
export const shareLabel = (share) => (SHARE_LABELS.find(([v]) => Math.abs(Number(v) - share) < 0.002)?.[1] ?? `${Math.round(share * 100)} %`);

const TAG_RE = /\[\s*zutaten?\s*:\s*([^\]]*)\]/i;

/** Trennt ein [Zutaten: …]-Tag vom Schritttext. */
export function splitStepTag(line) {
  const m = line.match(TAG_RE);
  if (!m) return { text: line, tokens: null };
  const raw = m[1].trim();
  const tokens = /^(keine|-|–)?$/i.test(raw) ? [] : raw.split(',').map((p) => {
    const mm = p.trim().match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    return mm ? { name: mm[1].trim(), share: parseShare(mm[2]) } : { name: p.trim(), share: 1 };
  }).filter((x) => x.name);
  return { text: line.replace(m[0], '').replace(/\s{2,}/g, ' ').trim(), tokens };
}

/** Baut für alle Schritte die Zuordnung: ausdrückliche Tags gelten, sonst automatisch. */
export function linkSteps(steps, zutaten) {
  const autoCount = new Map();
  const res = steps.map((s) => {
    if (s.tokens) {
      const seen = new Map();
      for (const t of s.tokens) {
        const i = findIngredient(t.name, zutaten);
        if (i >= 0 && !seen.has(i)) seen.set(i, t.share);
      }
      return { explicit: true, zutaten: [...seen].map(([i, share]) => ({ i, share })) };
    }
    const idx = autoMatch(s.text, zutaten);
    idx.forEach((i) => autoCount.set(i, (autoCount.get(i) ?? 0) + 1));
    return { explicit: false, zutaten: idx.map((i) => ({ i, share: 1 })) };
  });
  for (const r of res) {
    if (r.explicit) continue;
    for (const z of r.zutaten) if ((autoCount.get(z.i) ?? 0) > 1) z.total = true;
  }
  return res;
}
