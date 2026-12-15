import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { RecipeStore } from '../src/recipes.js';
import { createApp } from '../src/app.js';

export function makeEnv(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kochbuch-test-'));
  const webDir = path.join(dir, 'web');
  fs.mkdirSync(path.join(webDir, 'app'), { recursive: true });
  fs.mkdirSync(path.join(webDir, 'icons'), { recursive: true });
  for (const [f, c] of Object.entries({
    'login.html': '<html>LOGIN</html>', 'login.js': '//login', 'login.css': '/*login*/',
    'app.html': '<html>APP</html>', 'sw.js': '//sw', 'app/main.js': '//geheim', 'manifest.webmanifest': '{}', 'icons/icon.svg': '<svg/>',
  })) fs.writeFileSync(path.join(webDir, f), c);
  const db = openDb(':memory:');
  const recipes = new RecipeStore(path.join(dir, 'recipes'), path.resolve('seed/recipes'));
  const config = { cookieSecure: false, trustProxy: false, publicHost: '', setupToken: 'SETUPCODE', imagesDir: path.join(dir, 'images'), ...overrides };
  const app = createApp({ db, recipes, config, webDir });
  return { app, db, recipes, dir };
}

export function client(app) {
  const jar = {};
  const call = async (method, url, body, extraHeaders = {}) => {
    const headers = { 'x-requested-with': 'kochbuch', ...extraHeaders };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookie) headers.cookie = cookie;
    const res = await app.request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const sc of res.headers.getSetCookie?.() ?? []) {
      const [pair] = sc.split(';');
      const [k, v] = pair.split('=');
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(sc) || v === '') delete jar[k]; else jar[k] = v;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* kein JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  return {
    jar,
    get: (u) => call('GET', u),
    post: (u, b = {}, h) => call('POST', u, b, h),
    put: (u, b = {}) => call('PUT', u, b),
    patch: (u, b = {}) => call('PATCH', u, b),
    del: (u) => call('DELETE', u),
    raw: call,
  };
}

/** Richtet Admin ein und gibt angemeldeten Client zurück. */
export async function setupAdmin(env, name = 'admin') {
  const c = client(env.app);
  const r = await c.post('/api/setup', { token: 'SETUPCODE', username: name, displayName: 'Admin', password: 'geheim-12345' });
  if (r.status !== 200) throw new Error(`setup: ${r.status} ${r.text}`);
  return c;
}

export async function addUser(admin, env, username, householdIds = [], isAdmin = false) {
  const r = await admin.post('/api/admin/users', { username, displayName: username, password: 'passwort-1234', householdIds, isAdmin });
  if (r.status !== 201) throw new Error(`addUser: ${r.status} ${r.text}`);
  const c = client(env.app);
  const l = await c.post('/api/login', { username, password: 'passwort-1234' });
  if (l.status !== 200) throw new Error(`login: ${l.status} ${l.text}`);
  return { c, id: r.json.id };
}
