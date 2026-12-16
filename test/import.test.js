import test from 'node:test';
import assert from 'node:assert/strict';
import { splitRecipes } from '../src/recipe-md.js';
import { makeEnv, client } from '../testlib/helpers.js';

const R = (t) => `---\ntitel: ${t}\nportionen: 2\n---\n\n## Zutaten\n- 100 g Mehl\n\n## Schritte\n1. Backen. [Timer: 5 Min]\n\n## Hinweise\n---\n- Tipp\n`;

test('splitRecipes trennt an Kopfbereichen und ignoriert Zäune und Trennlinien im Text', () => {
  const parts = splitRecipes(`\`\`\`markdown\n${R('A')}\n${R('B')}\n\`\`\``);
  assert.equal(parts.length, 2);
  assert.match(parts[0], /titel: A/);
  assert.match(parts[0], /- Tipp/);
  assert.doesNotMatch(parts[0], /titel: B/);
  assert.match(parts[1], /titel: B/);
  assert.equal(splitRecipes('nur Text').length, 0);
});

async function setupAdmin(app) {
  const admin = client(app);
  assert.equal((await admin.post('/api/setup', { token: 'SETUPCODE', username: 'chef', password: 'Sehr-Langes-Passwort-1' })).status, 200);
  return admin;
}

test('Sammelimport: Vorschau, Bestätigung, Duplikate und Fehler', async () => {
  const { app } = makeEnv();
  const admin = await setupAdmin(app);
  const md = `${R('Neuer Kuchen')}\n${R('Neuer Kuchen')}\n---\ntitel: Kaputt\n---\n\nnix\n\n${R('Tortelloni-Auflauf')}\n${R('Suppe')}`;
  const prev = await admin.post('/api/recipes/import', { markdown: md });
  assert.equal(prev.status, 200);
  assert.deepEqual(prev.json.items.map((i) => i.status), ['neu', 'doppelt', 'fehler', 'doppelt', 'neu']);
  assert.equal(prev.json.created, 0);
  const before = (await admin.get('/api/recipes')).json.recipes.length;
  assert.equal(before, (await admin.get('/api/recipes')).json.recipes.length);
  const done = await admin.post('/api/recipes/import', { markdown: md, confirm: true });
  assert.equal(done.json.created, 2);
  const all = (await admin.get('/api/recipes')).json.recipes;
  assert.equal(all.length, before + 2);
  const list = all.map((r) => r.title);
  assert.ok(list.includes('Neuer Kuchen') && list.includes('Suppe'));
  const again = await admin.post('/api/recipes/import', { markdown: md, confirm: true });
  assert.equal(again.json.created, 0);
});

test('Sammelimport nur für Admins, ohne Rezept Fehlermeldung', async () => {
  const { app } = makeEnv();
  const admin = await setupAdmin(app);
  assert.equal((await admin.post('/api/recipes/import', { markdown: 'Hallo Welt, kein Rezept hier' })).status, 400);
  const un = client(app);
  assert.equal((await un.post('/api/recipes/import', { markdown: R('X') })).status, 401);
});
