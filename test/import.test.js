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

test('Sammelimport: Vergleich, Überschreiben mit Sicherung, Umbenennen', async () => {
  const { app, dir } = makeEnv();
  const admin = await setupAdmin(app);
  const alt = R('Tortelloni-Auflauf').replace('100 g Mehl', '999 g Mehl');
  const prev = await admin.post('/api/recipes/import', { markdown: alt });
  const it = prev.json.items[0];
  assert.equal(it.status, 'doppelt');
  assert.equal(it.existingId, 'tortelloni-auflauf');
  assert.match(it.old, /Tortelloni/);
  assert.match(it.new, /999 g Mehl/);
  // Überschreiben
  const ow = await admin.post('/api/recipes/import', { markdown: alt, confirm: true, decisions: [{ index: 0, action: 'overwrite' }] });
  assert.equal(ow.json.overwritten, 1);
  assert.equal(ow.json.items[0].status, 'überschrieben');
  const rec = (await admin.get('/api/recipes/tortelloni-auflauf')).json;
  assert.equal(rec.recipe.zutaten[0].amount, 999);
  const fs = await import('node:fs');
  assert.ok(fs.existsSync(`${dir}/recipes/tortelloni-auflauf.md.bak`));
  assert.match(fs.readFileSync(`${dir}/recipes/tortelloni-auflauf.md.bak`, 'utf8'), /Tortelloni/);
  // Als neues Rezept mit Umbenennen
  const nw = await admin.post('/api/recipes/import', { markdown: alt, confirm: true, decisions: [{ index: 0, action: 'new', titel: 'Tortelloni-Auflauf deftig' }] });
  assert.equal(nw.json.created, 1);
  assert.equal(nw.json.items[0].titel, 'Tortelloni-Auflauf deftig');
  // Umbenennen auf vorhandenen Titel bleibt Duplikat und wird übersprungen
  const clash = await admin.post('/api/recipes/import', { markdown: alt, confirm: true, decisions: [{ index: 0, action: 'new', titel: 'tortelloni-auflauf' }] });
  assert.equal(clash.json.created, 0);
  assert.equal(clash.json.items[0].status, 'übersprungen');
});

test('Export: einzeln für alle Angemeldeten, gesammelt nur für Admins und wieder importierbar', async () => {
  const { app } = makeEnv();
  const admin = await setupAdmin(app);
  const one = await admin.get('/api/recipes/tortelloni-auflauf/export');
  assert.equal(one.status, 200);
  assert.match(one.headers.get('content-disposition'), /tortelloni-auflauf\.md/);
  assert.match(one.text, /^---/);
  assert.equal((await admin.get('/api/recipes/gibt-es-nicht/export')).status, 404);
  const all = await admin.get('/api/recipes/export');
  assert.equal(all.status, 200);
  const text = all.text;
  const prev = await admin.post('/api/recipes/import', { markdown: text });
  assert.ok(prev.json.items.length >= 19);
  assert.ok(prev.json.items.every((i) => i.status === 'doppelt'));
  assert.equal((await client(app).get('/api/recipes/export')).status, 401);
});

test('Löschen behält die letzte Textfassung als Sicherung', async () => {
  const { app, dir } = makeEnv();
  const admin = await setupAdmin(app);
  const fs = await import('node:fs');
  assert.equal((await admin.del('/api/recipes/tortelloni-auflauf')).status, 200);
  assert.ok(fs.existsSync(`${dir}/recipes/tortelloni-auflauf.md.bak`));
  assert.ok(!fs.existsSync(`${dir}/recipes/tortelloni-auflauf.md`));
});
