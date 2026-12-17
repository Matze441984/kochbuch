import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseRecipe } from '../src/recipe-md.js';
import { markdownToForm, formToMarkdown, validateForm, blankStep } from '../web/app/recipe-form.js';

const dir = path.join(import.meta.dirname, '..', 'seed', 'recipes');

test('Formular-Umwandlung erhält alle Seed-Rezepte unverändert', () => {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    const md = fs.readFileSync(path.join(dir, f), 'utf8');
    const a = parseRecipe(md);
    const form = markdownToForm(md);
    assert.equal(validateForm(form), null, f);
    const b = parseRecipe(formToMarkdown(form));
    const strip = (r) => ({
      meta: r.meta,
      zutaten: r.zutaten.map(({ amount, unit, name }) => ({ amount, unit, name })),
      schritte: r.schritte.map((s) => ({ text: s.text, timerSec: s.timerSec, zutaten: s.zutaten.map((z) => ({ i: z.i, share: z.share })) })),
      vorbereiten: r.vorbereiten, aufwaermen: r.aufwaermen, hinweise: r.hinweise,
    });
    assert.deepEqual(strip(b), strip(a), f);
  }
});

test('Validierung meldet fehlende Pflichtfelder', () => {
  const f = markdownToForm('---\ntitel: X\n---\n## Zutaten\n- 1 Ei\n## Schritte\n1. Braten');
  assert.equal(validateForm(f), null);
  assert.match(validateForm({ ...f, titel: ' ' }), /Titel/);
  assert.match(validateForm({ ...f, zutaten: [{ amount: '', unit: '', name: '' }] }), /Zutat/);
  assert.match(validateForm({ ...f, schritte: [blankStep()] }), /Schritt/);
  assert.match(validateForm({ ...f, schritte: [{ ...blankStep(), text: 'a', timer: 'x' }] }), /Timer/);
});

test('Timer, Brüche und Zeilenumbrüche', () => {
  const f = markdownToForm('---\ntitel: T\nportionen: 2\n---\n## Zutaten\n- ½ TL Salz\n- 1 1/2 EL Öl\n- Salz, Pfeffer\n## Schritte\n1. Kochen [Timer: 90 Sek]');
  assert.deepEqual(f.zutaten[0], { amount: '½', unit: 'TL', name: 'Salz' });
  assert.deepEqual(f.zutaten[1], { amount: '1 1/2', unit: 'EL', name: 'Öl' });
  assert.deepEqual(f.zutaten[2], { amount: '', unit: '', name: 'Salz, Pfeffer' });
  assert.deepEqual({ text: f.schritte[0].text, timer: f.schritte[0].timer }, { text: 'Kochen', timer: '1,5' });
  f.titel = 'A\nB';
  assert.match(formToMarkdown(f), /titel: A B/);
});

test('Zutaten-Zuordnung: Tags werden gelesen, im Formular erhalten und beim Speichern geschrieben', () => {
  const md = `---\ntitel: T\nportionen: 2\n---\n## Zutaten\n- 100 g Feta\n- 2 EL Olivenöl\n- Salz, Pfeffer\n## Schritte\n1. Feta bröseln. [Timer: 2 Min] [Zutaten: Feta (⅓)]\n2. Alles mischen. [Zutaten: Feta (⅔), Olivenöl, Salz]\n3. Servieren. [Zutaten: keine]\n4. Mit Olivenöl beträufeln.`;
  const r = parseRecipe(md);
  assert.deepEqual(r.schritte[0].zutaten.map((z) => [z.i, z.share]), [[0, 0.333]]);
  assert.deepEqual(r.schritte[1].zutaten.map((z) => [z.i, z.share]), [[0, 0.667], [1, 1], [2, 1]]);
  assert.deepEqual(r.schritte[2].zutaten, []);
  assert.equal(r.schritte[2].explicit, true);
  assert.equal(r.schritte[3].explicit, false);
  assert.deepEqual(r.schritte[3].zutaten.map((z) => z.i), [1]);
  assert.equal(r.schritte[0].text, 'Feta bröseln.');
  const back = parseRecipe(formToMarkdown(markdownToForm(md)));
  assert.deepEqual(back.schritte.map((s) => s.zutaten.map((z) => [z.i, z.share])), r.schritte.map((s) => s.zutaten.map((z) => [z.i, z.share])));
  assert.equal(back.schritte[3].explicit, false);
});
