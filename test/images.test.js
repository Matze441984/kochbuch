import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { makeEnv, client, setupAdmin, addUser } from '../testlib/helpers.js';

const TORT = 'tortelloni-auflauf';
// Minimales JPEG: Beginn FF D8 FF, Ende FF D9, dazwischen Füllbytes
const fakeJpeg = (n = 400) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7), Buffer.from([0xff, 0xd9])]).toString('base64');
const upload = (c, id = TORT, body = { full: fakeJpeg(2000), thumb: fakeJpeg(300) }) => c.post(`/api/recipes/${id}/images`, body);

test('Foto hochladen: erstes Bild wird Titelbild, Urheber wird angezeigt', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const anna = await addUser(admin, env, 'anna');
  const r1 = await upload(anna.c);
  assert.equal(r1.status, 201);
  const r2 = await upload(admin);
  assert.equal(r2.status, 201);
  const list = (await anna.c.get(`/api/recipes/${TORT}/images`)).json;
  assert.equal(list.images.length, 2);
  assert.equal(list.images[0].isCover, true);
  assert.equal(list.images[0].author, 'anna');
  assert.equal(list.images[1].isCover, false);
  assert.equal(list.images[0].canDelete, true);
  assert.equal(list.images[1].canDelete, false);
  assert.equal(list.canSetCover, false);
  const rec = (await anna.c.get('/api/recipes')).json.recipes.find((x) => x.id === TORT);
  assert.equal(rec.cover, r1.json.id);
  const file = await anna.c.get(`/api/images/${r1.json.id}/thumb`);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/jpeg');
});

test('Fotos sind nur mit Anmeldung abrufbar', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const r = await upload(admin);
  const anon = client(env.app);
  assert.equal((await anon.get(`/api/images/${r.json.id}/file`)).status, 401);
  assert.equal((await anon.get(`/api/recipes/${TORT}/images`)).status, 401);
});

test('Nur Admins setzen das Titelbild, löschen nur eigene Fotos', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const anna = await addUser(admin, env, 'anna');
  const ben = await addUser(admin, env, 'ben');
  const a = (await upload(anna.c)).json.id;
  const b = (await upload(ben.c)).json.id;
  assert.equal((await ben.c.put(`/api/images/${b}/cover`)).status, 403);
  assert.equal((await admin.put(`/api/images/${b}/cover`)).status, 200);
  const imgs = (await admin.get(`/api/recipes/${TORT}/images`)).json.images;
  assert.equal(imgs.find((i) => i.id === b).isCover, true);
  assert.equal(imgs.find((i) => i.id === a).isCover, false);
  assert.equal((await ben.c.del(`/api/images/${a}`)).status, 403);
  assert.equal((await ben.c.del(`/api/images/${b}`)).status, 200);
  // Titelbild gelöscht → das älteste verbleibende rückt nach
  const after = (await admin.get(`/api/recipes/${TORT}/images`)).json.images;
  assert.deepEqual(after.map((i) => [i.id, i.isCover]), [[a, true]]);
  assert.equal(fs.existsSync(path.join(env.dir, 'images', `${b}.jpg`)), false);
  assert.equal((await admin.del(`/api/images/${a}`)).status, 200);
});

test('Ungültige Uploads werden abgelehnt', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  assert.equal((await upload(admin, TORT, { full: 'abc', thumb: 'abc' })).status, 400);
  assert.equal((await upload(admin, TORT, { full: Buffer.from('GIF89a-kein-jpeg-'.repeat(20)).toString('base64'), thumb: fakeJpeg() })).status, 400);
  assert.ok([400, 413].includes((await upload(admin, TORT, { full: fakeJpeg(3 * 1024 * 1024), thumb: fakeJpeg() })).status));
  assert.equal((await upload(admin, TORT, { full: fakeJpeg(), thumb: fakeJpeg(300 * 1024) })).status, 400);
  assert.equal((await upload(admin, 'gibt-es-nicht')).status, 404);
  assert.equal((await admin.get(`/api/recipes/${TORT}/images`)).json.images.length, 0);
});

test('Rezept löschen entfernt auch die Fotos', async () => {
  const env = makeEnv();
  const admin = await setupAdmin(env);
  const id = (await upload(admin)).json.id;
  assert.equal((await admin.del(`/api/recipes/${TORT}`)).status, 200);
  assert.equal(fs.existsSync(path.join(env.dir, 'images', `${id}.jpg`)), false);
  assert.equal((await admin.get(`/api/images/${id}/file`)).status, 404);
});

test('Datenbank von Version 1 wird auf Fotos migriert, Daten bleiben', () => {
  const file = path.join(fs.mkdtempSync(path.join(env0(), 'mig-')), 'k.sqlite');
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL, pw_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);");
  old.exec("INSERT INTO users (username, display_name, pw_hash, created_at) VALUES ('a','A','x',1); PRAGMA user_version = 1;");
  old.close();
  const db = openDb(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM images').get().n, 0);
  db.close();
});

function env0() { return fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'kb-')); }
