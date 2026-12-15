import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeEnv, client, setupAdmin, addUser } from '../testlib/helpers.js';

const TORT = 'tortelloni-auflauf';

test('Ohne Anmeldung gibt es nur die Anmeldeseite', async () => {
  const { app } = makeEnv();
  const c = client(app);
  const home = await c.get('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /LOGIN/);
  assert.doesNotMatch(home.text, /APP/);
  assert.equal((await c.get('/app/main.js')).status, 401);
  assert.equal((await c.get('/sw.js')).status, 401);
  assert.equal((await c.get('/rezepte/irgendwas')).text.includes('LOGIN'), true);
  assert.equal((await c.get('/api/recipes')).status, 401);
  assert.equal((await c.get('/api/me')).status, 401);
  assert.equal((await c.get('/api/collection')).status, 401);
  assert.equal((await c.get('/login.js')).status, 200);
  assert.equal((await c.get('/icons/icon.svg')).status, 200);
  assert.equal((await c.get('/../../etc/passwd')).status === 401 || (await c.get('/../../etc/passwd')).status === 200, true);
});

test('Mit Anmeldung bekommt man die App und kein Verzeichnis-Ausbruch', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  assert.match((await admin.get('/')).text, /APP/);
  assert.equal((await admin.get('/app/main.js')).text, '//geheim');
  assert.equal((await admin.get('/login.html')).status, 404);
  const trav = await admin.get('/app/..%2f..%2fpackage.json');
  assert.ok([404, 200].includes(trav.status));
  assert.doesNotMatch(trav.text, /"name": "kochbuch"/);
});

test('Einrichtung nur mit Code und nur einmal', async () => {
  const { app } = makeEnv();
  const c = client(app);
  assert.equal((await c.get('/api/status')).json.needsSetup, true);
  const bad = await c.post('/api/setup', { token: 'falsch', username: 'matze', password: 'geheim-12345' });
  assert.equal(bad.status, 403);
  const ok = await c.post('/api/setup', { token: 'SETUPCODE', username: 'matze', displayName: 'Matze', password: 'geheim-12345' });
  assert.equal(ok.status, 200);
  assert.ok(c.jar.kb_session);
  const me = await c.get('/api/me');
  assert.equal(me.json.user.isAdmin, true);
  assert.equal(me.json.households.length, 1);
  assert.equal((await c.get('/api/status')).json.needsSetup, false);
  const again = await client(app).post('/api/setup', { token: 'SETUPCODE', username: 'x2', password: 'geheim-12345' });
  assert.equal(again.status, 403);
});

test('Anmeldung: gleiche Meldung bei unbekanntem Benutzer, Sperre nach Fehlversuchen', async () => {
  const env = makeEnv();
  await setupAdmin(env, 'matze');
  const c = client(env.app);
  const wrong = await c.post('/api/login', { username: 'matze', password: 'falsch-falsch' });
  const unknown = await c.post('/api/login', { username: 'gibtsnicht', password: 'falsch-falsch' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.json.error, unknown.json.error);
  for (let i = 0; i < 4; i += 1) await c.post('/api/login', { username: 'matze', password: 'falsch-falsch' });
  const locked = await c.post('/api/login', { username: 'matze', password: 'geheim-12345' });
  assert.equal(locked.status, 429);
  assert.ok(locked.headers.get('retry-after'));
});

test('Cookie ist HttpOnly, SameSite und bei Bedarf Secure', async () => {
  const env = makeEnv({ cookieSecure: true });
  const c = client(env.app);
  const res = await c.raw('POST', '/api/setup', { token: 'SETUPCODE', username: 'matze', password: 'geheim-12345' });
  const sc = res.headers.getSetCookie().join(';');
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Lax/i);
  assert.match(sc, /Secure/i);
});

test('CSRF: Änderungen brauchen den Header und eine passende Herkunft', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const noHeader = await env.app.request('/api/lists', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: `kb_session=${admin.jar.kb_session}` }, body: JSON.stringify({ name: 'X' }),
  });
  assert.equal(noHeader.status, 403);
  const foreign = await admin.raw('POST', '/api/lists', { name: 'X' }, { origin: 'https://boese.example', host: 'kochen.example' });
  assert.equal(foreign.status, 403);
  const same = await admin.raw('POST', '/api/lists', { name: 'X' }, { origin: 'https://kochen.example', host: 'kochen.example' });
  assert.equal(same.status, 201);
});

test('Rechte: Admin-Bereich und Originalrezepte nur für Administratoren', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const { c: user } = await addUser(admin, env, 'tina', [1]);
  assert.equal((await user.get('/api/admin/users')).status, 403);
  assert.equal((await user.post('/api/admin/users', { username: 'x1', password: 'passwort-1234' })).status, 403);
  const md = fs.readFileSync('seed/recipes/tortelloni-auflauf.md', 'utf8');
  assert.equal((await user.put(`/api/recipes/${TORT}`, { markdown: md })).status, 403);
  assert.equal((await user.del(`/api/recipes/${TORT}`)).status, 403);
  assert.equal((await admin.put(`/api/recipes/${TORT}`, { markdown: md })).status, 200);
});

test('Neue Rezepte hochladen und Validierung', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const { c: user } = await addUser(admin, env, 'tina', [1]);
  const bad = await user.post('/api/recipes', { markdown: 'kein rezept, nur text genug' });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /Titel/);
  const ok = await user.post('/api/recipes', { markdown: '---\ntitel: Pfannkuchen\nportionen: 2\n---\n## Zutaten\n- 2 Eier\n## Schritte\n1. Backen.' });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.id, 'pfannkuchen');
  const list = await user.get('/api/recipes');
  assert.ok(list.json.recipes.some((r) => r.id === 'pfannkuchen'));
  const again = await user.post('/api/recipes', { markdown: '---\ntitel: Pfannkuchen\n---\n## Zutaten\n- 2 Eier\n## Schritte\n1. Backen.' });
  assert.equal(again.json.id, 'pfannkuchen-2');
});

test('Haushalte: Fassungen bleiben im Haushalt, Original bleibt unverändert', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const h2 = (await admin.post('/api/admin/households', { name: 'Eltern' })).json.id;
  const a = await addUser(admin, env, 'anna', [1]);
  const b = await addUser(admin, env, 'bernd', [h2]);
  const original = (await a.c.get(`/api/recipes/${TORT}`)).json.markdown;
  const changed = original.replace('## Zutaten\n', '## Zutaten\n- 2 EL Ketchup\n');
  assert.equal((await a.c.put(`/api/recipes/${TORT}/fassung`, { householdId: 1, markdown: changed })).status, 200);
  assert.equal((await a.c.put(`/api/recipes/${TORT}/fassung`, { householdId: h2, markdown: changed })).status, 403);
  const viewA = (await a.c.get(`/api/recipes/${TORT}?household=1`)).json;
  assert.ok(viewA.fassung.recipe.zutaten.some((z) => /Ketchup/.test(z.name)));
  assert.ok(!viewA.recipe.zutaten.some((z) => /Ketchup/.test(z.name)));
  const viewB = (await b.c.get(`/api/recipes/${TORT}?household=${h2}`)).json;
  assert.equal(viewB.fassung, null);
  assert.equal((await b.c.get(`/api/recipes/${TORT}?household=1`)).status, 403);
  assert.equal((await b.c.get('/api/recipes?household=1')).status, 403);
  assert.equal((await a.c.del(`/api/recipes/${TORT}/fassung?household=1`)).status, 200);
  assert.equal((await a.c.get(`/api/recipes/${TORT}?household=1`)).json.fassung, null);
});

test('Freigeben, bewerten, kommentieren und übernehmen', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const h2 = (await admin.post('/api/admin/households', { name: 'Eltern' })).json.id;
  const a = await addUser(admin, env, 'anna', [1]);
  const b = await addUser(admin, env, 'bernd', [h2]);
  const original = (await a.c.get(`/api/recipes/${TORT}`)).json.markdown;
  const changed = original.replace('## Zutaten\n', '## Zutaten\n- 2 EL Ketchup\n');
  assert.equal((await a.c.post(`/api/recipes/${TORT}/share`, { householdId: 1, title: 'Mit Ketchup', note: 'perfekt' })).status, 400);
  await a.c.put(`/api/recipes/${TORT}/fassung`, { householdId: 1, markdown: changed });
  const shared = await a.c.post(`/api/recipes/${TORT}/share`, { householdId: 1, title: 'Mit Ketchup', note: 'Mit 2 EL Ketchup perfekt' });
  assert.equal(shared.status, 200);
  const vid = shared.json.id;
  const col = (await b.c.get('/api/collection')).json.variants;
  assert.equal(col.length, 1);
  assert.equal(col[0].title, 'Mit Ketchup');
  assert.equal(col[0].recipeTitle, 'Tortelloni-Auflauf');
  assert.equal((await b.c.put('/api/ratings', { type: 'variant', id: vid, stars: 5 })).json.avg, 5);
  assert.equal((await a.c.put('/api/ratings', { type: 'variant', id: vid, stars: 4 })).json.avg, 4.5);
  assert.equal((await b.c.put('/api/ratings', { type: 'variant', id: vid, stars: 9 })).status, 400);
  assert.equal((await b.c.put('/api/ratings', { type: 'recipe', id: TORT, stars: 3 })).json.count, 1);
  assert.equal((await b.c.post('/api/comments', { type: 'variant', id: vid, body: 'Gut!' })).status, 201);
  const comments = (await a.c.get(`/api/comments?type=variant&id=${vid}`)).json.comments;
  assert.equal(comments.length, 1);
  assert.equal(comments[0].canDelete, false);
  assert.equal((await a.c.del(`/api/comments/${comments[0].id}`)).status, 403);
  assert.equal((await b.c.del(`/api/comments/${comments[0].id}`)).status, 200);
  const adopt = await b.c.post(`/api/variants/${vid}/adopt`, { householdId: h2 });
  assert.equal(adopt.json.recipeId, TORT);
  assert.ok((await b.c.get(`/api/recipes/${TORT}?household=${h2}`)).json.fassung.recipe.zutaten.some((z) => /Ketchup/.test(z.name)));
  assert.equal((await b.c.del(`/api/variants/${vid}`)).status, 403);
  assert.equal((await a.c.del(`/api/variants/${vid}`)).status, 200);
  assert.equal((await b.c.get('/api/collection')).json.variants.length, 0);
});

test('Einkaufslisten: privat, Haushalt und Abgleich mit neuester Änderung', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const a = await addUser(admin, env, 'anna', [1]);
  const b = await addUser(admin, env, 'bernd', [1]);
  const outsider = await addUser(admin, env, 'carl', []);
  const shared = (await a.c.post('/api/lists', { name: 'Wocheneinkauf', householdId: 1 })).json.id;
  const priv = (await a.c.post('/api/lists', { name: 'Geschenke', householdId: null })).json.id;
  assert.equal((await outsider.c.post('/api/lists', { name: 'x', householdId: 1 })).status, 403);
  assert.equal((await b.c.get('/api/lists')).json.lists.length, 1);
  assert.equal((await b.c.post(`/api/lists/${priv}/sync`, { items: [] })).status, 404);
  assert.equal((await outsider.c.post(`/api/lists/${shared}/sync`, { items: [] })).status, 404);
  const t = Date.now();
  const r1 = await a.c.post(`/api/lists/${shared}/sync`, { items: [
    { id: 'item-milch-0001', name: 'Milch', amount: '1 l', done: false, deleted: false, updatedAt: t },
    { id: 'item-brot-00001', name: 'Brot', amount: '', done: false, deleted: false, updatedAt: t },
  ] });
  assert.equal(r1.json.items.length, 2);
  // B war offline und hakt später ab, A hatte vorher schon geändert: neuere Änderung gewinnt
  await a.c.post(`/api/lists/${shared}/sync`, { items: [{ id: 'item-milch-0001', name: 'Milch', amount: '2 l', done: false, deleted: false, updatedAt: t + 2000 }] });
  const r2 = await b.c.post(`/api/lists/${shared}/sync`, { items: [{ id: 'item-milch-0001', name: 'Milch', amount: '1 l', done: true, deleted: false, updatedAt: t + 1000 }] });
  assert.equal(r2.json.items.find((i) => i.id === 'item-milch-0001').amount, '2 l');
  assert.equal(r2.json.items.find((i) => i.id === 'item-milch-0001').done, false);
  const r3 = await b.c.post(`/api/lists/${shared}/sync`, { items: [{ id: 'item-milch-0001', name: 'Milch', amount: '2 l', done: true, deleted: false, updatedAt: t + 3000 }, { id: 'item-brot-00001', name: 'Brot', amount: '', done: false, deleted: true, updatedAt: t + 3000 }] });
  assert.equal(r3.json.items.find((i) => i.id === 'item-milch-0001').done, true);
  assert.equal(r3.json.items.find((i) => i.id === 'item-brot-00001').deleted, true);
  const lists = (await a.c.get('/api/lists')).json.lists;
  assert.equal(lists.find((l) => l.id === shared).total, 1);
  // Eintrag-ID einer fremden Liste lässt sich nicht kapern
  const priv2 = await a.c.post(`/api/lists/${priv}/sync`, { items: [{ id: 'item-milch-0001', name: 'Fremd', amount: '', done: false, deleted: false, updatedAt: t + 9000 }] });
  assert.equal(priv2.json.items.length, 0);
  assert.equal((await a.c.post(`/api/lists/${shared}/sync`, { items: [{ id: 'x', name: 'Zu kurz', updatedAt: 1 }] })).status, 400);
});

test('Passwort ändern meldet andere Geräte ab, Löschen schützt letzten Admin', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env, 'matze');
  const second = client(env.app);
  await second.post('/api/login', { username: 'matze', password: 'geheim-12345' });
  assert.equal((await second.get('/api/me')).status, 200);
  assert.equal((await admin.post('/api/me/password', { current: 'falsch', password: 'neues-passwort-1' })).status, 400);
  assert.equal((await admin.post('/api/me/password', { current: 'geheim-12345', password: 'neues-passwort-1' })).status, 200);
  assert.equal((await second.get('/api/me')).status, 401);
  assert.equal((await admin.get('/api/me')).status, 200);
  const me = (await admin.get('/api/me')).json.user.id;
  assert.equal((await admin.del(`/api/admin/users/${me}`)).status, 400);
  assert.equal((await admin.patch(`/api/admin/users/${me}`, { isAdmin: false })).status, 400);
  const u = await addUser(admin, env, 'tina', [1]);
  assert.equal((await admin.patch(`/api/admin/users/${u.id}`, { password: 'zurueckgesetzt-1' })).status, 200);
  assert.equal((await u.c.get('/api/me')).status, 401);
  assert.equal((await admin.del(`/api/admin/users/${u.id}`)).status, 200);
});

test('Abmelden beendet die Sitzung', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  assert.equal((await admin.post('/api/logout')).status, 200);
  assert.equal((await admin.get('/api/me')).status, 401);
});

test('Plan für heute', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  assert.equal((await admin.get('/api/plan?household=1&day=2026-12-15')).json.recipeId, null);
  assert.equal((await admin.put('/api/plan', { householdId: 1, day: '2026-12-15', recipeId: TORT })).status, 200);
  assert.equal((await admin.get('/api/plan?household=1&day=2026-12-15')).json.recipeId, TORT);
  assert.equal((await admin.put('/api/plan', { householdId: 1, day: 'morgen', recipeId: TORT })).status, 400);
});

test('Datenbank-Backup entsteht', async () => {
  const { backupDb } = await import('../src/db.js');
  const { openDb } = await import('../src/db.js');
  const fs2 = await import('node:fs');
  const os = await import('node:os');
  const dir = fs2.mkdtempSync(path.join(os.tmpdir(), 'kb-backup-'));
  const db = openDb(path.join(dir, 'x.sqlite'));
  const file = backupDb(db, path.join(dir, 'backups'));
  assert.ok(fs2.existsSync(file));
});
