import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRecipe, parseIngredient, RecipeError, slugify } from '../src/recipe-md.js';

test('parseIngredient erkennt Menge, Einheit und Name', () => {
  assert.deepEqual(parseIngredient('125 g Schinkenwürfel'), { raw: '125 g Schinkenwürfel', amount: 125, unit: 'g', name: 'Schinkenwürfel' });
  assert.equal(parseIngredient('1,5 l Milch').amount, 1.5);
  assert.equal(parseIngredient('½ Packung Tortelloni').amount, 0.5);
  assert.equal(parseIngredient('1 1/2 EL Öl').amount, 1.5);
  assert.equal(parseIngredient('Salz, Pfeffer').amount, null);
  assert.equal(parseIngredient('3 Eier').unit, '');
  assert.equal(parseIngredient('3 Eier').name, 'Eier');
});

test('Beispielrezepte lassen sich parsen', () => {
  for (const f of fs.readdirSync('seed/recipes')) {
    const r = parseRecipe(fs.readFileSync(`seed/recipes/${f}`, 'utf8'));
    assert.ok(r.meta.titel && r.zutaten.length && r.schritte.length, f);
  }
});

test('Timer werden aus den Schritten gelesen', () => {
  const r = parseRecipe(fs.readFileSync('seed/recipes/tortelloni-auflauf.md', 'utf8'));
  assert.equal(r.schritte[1].timerSec, 300);
  assert.equal(r.schritte[2].timerSec, 60);
  assert.equal(r.schritte[4].timerSec, 900);
  assert.ok(!r.schritte[1].text.includes('Timer'));
  assert.equal(r.meta.aufwaermbar, true);
  assert.equal(r.aufwaermen.length, 2);
});

test('Fehlende Pflichtteile geben deutsche Fehlermeldungen', () => {
  assert.throws(() => parseRecipe('## Zutaten\n- 1 Ei'), (e) => e instanceof RecipeError && /Titel/.test(e.message));
  assert.throws(() => parseRecipe('---\ntitel: X\n---\n## Schritte\n1. a'), /Zutaten/);
  assert.throws(() => parseRecipe('---\ntitel: X\n---\n## Zutaten\n- 1 Ei'), /Schritte/);
});

test('slugify', () => {
  assert.equal(slugify('Käse-Spätzle mit Röstzwiebeln!'), 'kaese-spaetzle-mit-roestzwiebeln');
});
