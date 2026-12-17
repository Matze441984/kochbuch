import { shareLabel } from '../match.js';
import { h, icon, clear } from '../dom.js';
import { get } from '../api.js';
import { state, toast } from '../state.js';
import { ingredientText, fmtDuration } from '../util.js';
import { dialog } from '../widgets.js';

let audio = null;
function beep() {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const t0 = audio.currentTime;
    for (let i = 0; i < 4; i += 1) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = i % 2 ? 880 : 1175;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.35);
      gain.gain.exponentialRampToValueAtTime(0.4, t0 + i * 0.35 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.35 + 0.3);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + i * 0.35);
      osc.stop(t0 + i * 0.35 + 0.32);
    }
  } catch { /* Ton nicht verfügbar */ }
  try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch { /* egal */ }
}

export async function cookView({ params, query }) {
  let recipe;
  let backHref;
  let title;
  try {
    if (params.vid) {
      const v = await get(`/variants/${encodeURIComponent(params.vid)}`);
      recipe = v.recipe; backHref = `#/variante/${v.id}`; title = v.title;
    } else {
      const d = await get(`/recipes/${encodeURIComponent(params.id)}${state.householdId ? `?household=${state.householdId}` : ''}`);
      recipe = query.get('fassung') && d.fassung ? d.fassung.recipe : d.recipe;
      backHref = `#/rezept/${params.id}`; title = recipe.meta.titel;
    }
  } catch (e) {
    return h('div', { class: 'page' }, h('a', { class: 'back', href: '#/rezepte' }, icon('back', 20), 'Rezepte'), h('p', null, e.offline ? 'Dieses Rezept ist offline nicht gespeichert.' : e.message));
  }

  const base = recipe.meta.portionen;
  const servings = Math.max(1, Number(query.get('p')) || base);
  const factor = servings / base;
  const steps = recipe.schritte;
  let index = 0;
  const checked = new Set();
  const timers = [];
  let wake = null;

  const timerBar = h('div', { class: 'timer-bar', 'aria-live': 'polite' });
  const stepBox = h('div', { class: 'cook-step' });
  const ingBox = h('aside', { class: 'cook-ing' });
  const progress = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
  const fill = progress.firstChild;
  const counter = h('span', { class: 'small' });
  const prev = h('button', { class: 'btn ghost big', type: 'button', onclick: () => go(-1) }, icon('back', 22), 'Zurück');
  const next = h('button', { class: 'btn big', type: 'button', onclick: () => go(1) });

  function renderIngredients() {
    clear(ingBox).append(h('h3', null, `Zutaten für ${servings}`), h('ul', { class: 'ingredients' },
      ...recipe.zutaten.map((ing, i) => {
        const cb = h('input', { type: 'checkbox', id: `ck-${i}`, checked: checked.has(i), onchange: (ev) => { ev.target.checked ? checked.add(i) : checked.delete(i); li.classList.toggle('done', ev.target.checked); } });
        const li = h('li', { class: checked.has(i) ? 'done' : '' }, cb, h('label', { for: `ck-${i}` }, ingredientText(ing, factor)));
        return li;
      })));
  }

  function renderStep() {
    clear(stepBox);
    const done = index >= steps.length;
    fill.style.width = `${Math.round((Math.min(index, steps.length) / steps.length) * 100)}%`;
    counter.textContent = done ? 'Fertig' : `Schritt ${index + 1} von ${steps.length}`;
    prev.disabled = index === 0;
    clear(next);
    if (done) {
      stepBox.append(h('div', { class: 'cook-done' }, icon('check', 48), h('h2', null, 'Guten Appetit!'),
        ...[['Aufwärmen', recipe.aufwaermen], ['Vorbereiten', recipe.vorbereiten], ['Hinweise', recipe.hinweise]].filter(([, l]) => l?.length)
          .map(([t, l]) => h('div', { class: 'card' }, h('h3', null, t), h('ul', { class: 'bullets' }, ...l.map((x) => h('li', null, x))))),
        h('a', { class: 'btn', href: backHref }, 'Zurück zum Rezept')));
      next.append('Fertig');
      next.disabled = true;
      return;
    }
    const s = steps[index];
    stepBox.append(h('p', { class: 'step-no' }, String(index + 1)), h('p', { class: 'step-text' }, s.text));
    if (s.zutaten?.length) {
      stepBox.append(h('ul', { class: 'step-ings', 'aria-label': 'Zutaten für diesen Schritt' }, ...s.zutaten.map((z) => {
        const ing = recipe.zutaten[z.i];
        if (!ing) return null;
        const part = z.share < 1 ? ` (${shareLabel(z.share)} davon)` : z.total ? ' (gesamt)' : '';
        return h('li', { class: checked.has(z.i) ? 'done' : '' }, ingredientText(ing, factor * z.share), part && h('span', { class: 'small' }, part));
      })));
    }
    if (s.timerSec) stepBox.append(h('button', { class: 'btn timer-start', type: 'button', onclick: () => startTimer(s.timerSec, `Schritt ${index + 1}`) }, icon('clock', 22), `Timer ${fmtDuration(s.timerSec)}`));
    next.disabled = false;
    next.append(index === steps.length - 1 ? 'Fertig' : 'Weiter', icon(index === steps.length - 1 ? 'check' : 'next', 22));
  }

  function go(d) {
    index = Math.max(0, Math.min(steps.length, index + d));
    renderStep();
  }

  function startTimer(sec, label) {
    audio ??= new (window.AudioContext || window.webkitAudioContext)(); // Ton wird durch die Antipp-Geste freigeschaltet
    timers.push({ id: Math.random(), label, end: Date.now() + sec * 1000, total: sec, fired: false });
    tick();
  }

  function tick() {
    let changed = false;
    for (const t of timers) {
      if (!t.fired && Date.now() >= t.end) { t.fired = true; beep(); toast(`${t.label}: Timer abgelaufen!`, 'ok'); changed = true; }
    }
    clear(timerBar);
    for (const t of timers) {
      const left = (t.end - Date.now()) / 1000;
      timerBar.append(h('div', { class: `timer${t.fired ? ' ring' : ''}` },
        icon('clock', 18), h('span', null, t.label), h('strong', null, t.fired ? 'Fertig!' : fmtDuration(left)),
        h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': t.fired ? 'Timer ausblenden' : 'Timer abbrechen', onclick: () => { timers.splice(timers.indexOf(t), 1); tick(); } }, icon('x', 16))));
    }
    return changed;
  }
  const interval = setInterval(() => { if (timers.length) tick(); }, 250);

  async function lock() {
    try { if (document.visibilityState === 'visible') wake = await navigator.wakeLock?.request('screen'); } catch { /* nicht unterstützt */ }
  }
  const onVis = () => { if (document.visibilityState === 'visible') lock(); };
  document.addEventListener('visibilitychange', onVis);
  lock();

  const onKey = (ev) => {
    if (ev.target.closest?.('input, textarea')) return;
    if (ev.key === 'ArrowRight' || ev.key === ' ') { ev.preventDefault(); if (index < steps.length) go(1); } else if (ev.key === 'ArrowLeft') go(-1);
  };
  document.addEventListener('keydown', onKey);

  const showIng = () => dialog({ title: 'Zutaten', body: () => { const box = h('div'); box.append(...ingBox.cloneNode(true).childNodes); return box; }, actions: [{ label: 'Schließen', kind: 'ghost', value: null }] });

  const el = h('div', { class: 'cook' },
    h('header', { class: 'cook-top' },
      h('a', { class: 'icon-btn', href: backHref, 'aria-label': 'Kochmodus beenden' }, icon('x', 24)),
      h('div', { class: 'cook-title' }, h('strong', null, title), counter),
      h('button', { class: 'btn ghost small-btn show-phone', type: 'button', onclick: showIng }, 'Zutaten')),
    progress, timerBar,
    h('div', { class: 'cook-main' }, ingBox, stepBox),
    h('footer', { class: 'cook-nav' }, prev, next));
  renderIngredients();
  renderStep();

  return {
    el,
    fullscreen: true,
    destroy() {
      clearInterval(interval);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      wake?.release?.().catch(() => {});
    },
  };
}
