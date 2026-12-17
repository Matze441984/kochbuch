const FRACTIONS = [[0.25, '¼'], [0.5, '½'], [0.75, '¾']];
const METRIC = new Set(['g', 'kg', 'mg', 'ml', 'l', 'cl', 'dl']);

const dec = (n) => {
  const t = (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');
  return t.replace(/,00$/, '').replace(/(,\d)0$/, '$1');
};

/** Zahl für Mengen. Gewichte und Volumen immer als Dezimalzahl (266,67 g), sonst nur ¼ ½ ¾ als Bruch. */
export function fmtNumber(n, unit = '') {
  if (n === null || n === undefined || Number.isNaN(n)) return '';
  if (METRIC.has(String(unit).toLowerCase())) return dec(n);
  const whole = Math.floor(n + 1e-9);
  const frac = n - whole;
  if (frac < 0.005) return String(whole);
  for (const [v, ch] of FRACTIONS) {
    if (Math.abs(frac - v) < 0.005) return whole ? `${whole} ${ch}` : ch;
  }
  return dec(n);
}

const UNIT_LABEL = { el: 'EL', tl: 'TL' };

export function ingredientText(ing, factor = 1) {
  if (ing.amount === null || ing.amount === undefined) return ing.raw;
  const amount = fmtNumber(ing.amount * factor, ing.unit);
  const unit = ing.unit ? ` ${UNIT_LABEL[ing.unit.toLowerCase()] ?? ing.unit}` : '';
  return `${amount}${unit} ${ing.name}`.trim();
}

// Für Einkaufslisten: Name und Menge getrennt
export function ingredientParts(ing, factor = 1) {
  if (ing.amount === null || ing.amount === undefined) return { name: ing.raw, amount: '' };
  const unit = ing.unit ? ` ${UNIT_LABEL[ing.unit.toLowerCase()] ?? ing.unit}` : '';
  return { name: ing.name, amount: `${fmtNumber(ing.amount * factor, ing.unit)}${unit}` };
}

export function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function minutesText(min) {
  if (!min) return '';
  if (min < 60) return `${min} Min`;
  const hrs = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${hrs} Std ${rest} Min` : `${hrs} Std`;
}

export function todayKey() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function greeting() {
  const hr = new Date().getHours();
  if (hr < 5) return 'Noch wach';
  if (hr < 11) return 'Guten Morgen';
  if (hr < 17) return 'Hallo';
  return 'Guten Abend';
}

export function ago(ts) {
  const diff = Date.now() - ts;
  const min = Math.round(diff / 60000);
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} Min`;
  const hrs = Math.round(min / 60);
  if (hrs < 24) return `vor ${hrs} Std`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `vor ${days} ${days === 1 ? 'Tag' : 'Tagen'}`;
  return new Date(ts).toLocaleDateString('de-DE');
}

export const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

export function newItemId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `i${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Startet den Download einer (angemeldeten) Adresse, z. B. einer .md-Datei. */
export function downloadUrl(url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
}
