import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { Hono } from 'hono';
import {
  hashPassword, verifyPassword, dummyVerify, validatePassword, validateUsername,
  createSession, findSession, destroySession, SESSION_COOKIE,
} from './auth.js';
import { tx } from './db.js';
import { parseRecipe, summarize, splitRecipes, withTitle, RecipeError } from './recipe-md.js';
import { isValidRecipeId } from './recipes.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ITEM_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const TOMBSTONE_MS = 30 * 24 * 3600 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const forbidden = (msg = 'Dafür fehlt die Berechtigung.') => new HttpError(403, msg);
const notFound = (msg = 'Nicht gefunden.') => new HttpError(404, msg);

const str = (v, max, { min = 0, label = 'Eingabe' } = {}) => {
  if (typeof v !== 'string') throw bad(`${label} fehlt.`);
  const t = v.trim();
  if (t.length < min) throw bad(`${label} fehlt.`);
  if (t.length > max) throw bad(`${label} ist zu lang.`);
  return t;
};
const int = (v, label = 'Wert') => {
  const n = Number(v);
  if (!Number.isInteger(n)) throw bad(`${label} ist ungültig.`);
  return n;
};

export function buildApi({ db, recipes, throttle, config }) {
  const api = new Hono();

  // ---------- Hilfsfunktionen ----------
  const readBody = async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Ungültige Anfrage.');
    return body;
  };

  const clientIp = (c) => {
    if (config.trustProxy) {
      const xff = c.req.header('x-forwarded-for');
      if (xff) return xff.split(',')[0].trim();
    }
    return c.env?.incoming?.socket?.remoteAddress || '127.0.0.1';
  };

  const isMember = (userId, householdId) =>
    !!db.prepare('SELECT 1 FROM household_members WHERE household_id = ? AND user_id = ?').get(householdId, userId);

  const requireMember = (user, householdId) => {
    const id = int(householdId, 'Haushalt');
    if (!isMember(user.id, id)) throw forbidden('Du gehörst nicht zu diesem Haushalt.');
    return id;
  };

  const userHouseholds = (userId) =>
    db.prepare(
      `SELECT h.id, h.name FROM households h JOIN household_members m ON m.household_id = h.id
       WHERE m.user_id = ? ORDER BY h.name`,
    ).all(userId);

  const ratingInfo = (type, id, userId) => {
    const agg = db.prepare('SELECT AVG(stars) AS avg, COUNT(*) AS count FROM ratings WHERE target_type = ? AND target_id = ?')
      .get(type, String(id));
    const mine = db.prepare('SELECT stars FROM ratings WHERE user_id = ? AND target_type = ? AND target_id = ?')
      .get(userId, type, String(id));
    return { avg: agg.count ? Math.round(agg.avg * 10) / 10 : null, count: agg.count, mine: mine?.stars ?? null };
  };

  const parseOrThrow = (md) => {
    try { return parseRecipe(md); } catch (e) {
      if (e instanceof RecipeError) throw bad(e.message);
      throw e;
    }
  };

  const publicUser = (u) => ({ id: u.id, username: u.username, displayName: u.displayName, isAdmin: !!u.isAdmin });

  // ---------- öffentliche Routen ----------
  api.get('/status', (c) => {
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get();
    return c.json({ needsSetup: n === 0 });
  });

  const startSession = (c, userId, remember) => {
    const s = createSession(db, userId, remember);
    setCookie(c, SESSION_COOKIE, s.token, {
      httpOnly: true, sameSite: 'Lax', secure: config.cookieSecure, path: '/', maxAge: s.maxAge,
    });
  };

  api.post('/setup', async (c) => {
    const body = await readBody(c);
    const ip = clientIp(c);
    const wait = throttle.retryAfter(ip, '__setup__');
    if (wait) { c.header('Retry-After', String(wait)); throw new HttpError(429, 'Zu viele Versuche. Bitte später erneut versuchen.'); }
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get();
    if (n > 0) throw forbidden('Die Einrichtung ist bereits abgeschlossen.');
    const given = Buffer.from(String(body.token ?? ''));
    const expected = Buffer.from(config.setupToken);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      throttle.fail(ip, '__setup__');
      throw forbidden('Der Einrichtungscode stimmt nicht.');
    }
    const username = str(body.username, 32, { min: 2, label: 'Benutzername' });
    const displayName = str(body.displayName || username, 60, { min: 1, label: 'Anzeigename' });
    const uErr = validateUsername(username); if (uErr) throw bad(uErr);
    const pErr = validatePassword(body.password); if (pErr) throw bad(pErr);
    const pw = await hashPassword(body.password);
    const userId = tx(db, () => {
      const res = db.prepare('INSERT INTO users (username, display_name, pw_hash, is_admin, created_at) VALUES (?,?,?,1,?)')
        .run(username, displayName, pw, Date.now());
      const uid = Number(res.lastInsertRowid);
      const h = db.prepare('INSERT INTO households (name) VALUES (?)').run('Mein Haushalt');
      db.prepare('INSERT INTO household_members (household_id, user_id) VALUES (?,?)').run(Number(h.lastInsertRowid), uid);
      return uid;
    });
    startSession(c, userId, true);
    return c.json({ ok: true });
  });

  api.post('/login', async (c) => {
    const body = await readBody(c);
    const username = typeof body.username === 'string' ? body.username.trim().slice(0, 64) : '';
    const password = typeof body.password === 'string' ? body.password.slice(0, 300) : '';
    const ip = clientIp(c);
    const wait = throttle.retryAfter(ip, username);
    if (wait) {
      c.header('Retry-After', String(wait));
      throw new HttpError(429, 'Zu viele Fehlversuche. Bitte später erneut versuchen.');
    }
    const row = username ? db.prepare('SELECT id, pw_hash FROM users WHERE username = ?').get(username) : null;
    let valid = false;
    if (row) valid = await verifyPassword(password, row.pw_hash);
    else await dummyVerify(password);
    if (!valid) {
      throttle.fail(ip, username);
      throw new HttpError(401, 'Benutzername oder Passwort falsch.');
    }
    throttle.success(ip, username);
    startSession(c, row.id, body.remember !== false);
    return c.json({ ok: true });
  });

  // ---------- ab hier nur mit Anmeldung ----------
  const authed = new Hono();
  authed.use('*', async (c, next) => {
    const user = findSession(db, getCookie(c, SESSION_COOKIE));
    if (!user) throw new HttpError(401, 'Bitte anmelden.');
    c.set('user', user);
    await next();
  });

  authed.post('/logout', (c) => {
    destroySession(db, getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  authed.get('/me', (c) => {
    const user = c.get('user');
    return c.json({ user: publicUser(user), households: userHouseholds(user.id) });
  });

  authed.post('/me/password', async (c) => {
    const user = c.get('user');
    const body = await readBody(c);
    const row = db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(user.id);
    if (!(await verifyPassword(String(body.current ?? ''), row.pw_hash))) throw new HttpError(400, 'Das aktuelle Passwort stimmt nicht.');
    const pErr = validatePassword(body.password); if (pErr) throw bad(pErr);
    const hash = await hashPassword(body.password);
    const keep = getCookie(c, SESSION_COOKIE);
    tx(db, () => {
      db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(hash, user.id);
      // andere Geräte abmelden, dieses behalten
      const { createHash } = crypto;
      const keepHash = createHash('sha256').update(keep).digest('hex');
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(user.id, keepHash);
    });
    return c.json({ ok: true });
  });

  // ---------- Verwaltung (nur Admin) ----------
  const admin = new Hono();
  admin.use('*', async (c, next) => {
    if (!c.get('user').isAdmin) throw forbidden('Nur für Administratoren.');
    await next();
  });

  const adminCount = () => db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1').get().n;

  admin.get('/users', (c) => {
    const users = db.prepare('SELECT id, username, display_name AS displayName, is_admin AS isAdmin FROM users ORDER BY username').all();
    const mem = db.prepare('SELECT household_id AS hid, user_id AS uid FROM household_members').all();
    return c.json({
      users: users.map((u) => ({
        ...u, isAdmin: !!u.isAdmin, householdIds: mem.filter((m) => m.uid === u.id).map((m) => m.hid),
      })),
    });
  });

  admin.post('/users', async (c) => {
    const body = await readBody(c);
    const username = str(body.username, 32, { min: 2, label: 'Benutzername' });
    const displayName = str(body.displayName || username, 60, { min: 1, label: 'Anzeigename' });
    const uErr = validateUsername(username); if (uErr) throw bad(uErr);
    const pErr = validatePassword(body.password); if (pErr) throw bad(pErr);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw bad('Diesen Benutzernamen gibt es schon.');
    const hash = await hashPassword(body.password);
    const householdIds = Array.isArray(body.householdIds) ? body.householdIds.map((x) => int(x, 'Haushalt')) : [];
    const id = tx(db, () => {
      const res = db.prepare('INSERT INTO users (username, display_name, pw_hash, is_admin, created_at) VALUES (?,?,?,?,?)')
        .run(username, displayName, hash, body.isAdmin ? 1 : 0, Date.now());
      const uid = Number(res.lastInsertRowid);
      for (const hid of householdIds) {
        if (db.prepare('SELECT 1 FROM households WHERE id = ?').get(hid)) {
          db.prepare('INSERT OR IGNORE INTO household_members (household_id, user_id) VALUES (?,?)').run(hid, uid);
        }
      }
      return uid;
    });
    return c.json({ id }, 201);
  });

  admin.patch('/users/:id', async (c) => {
    const id = int(c.req.param('id'), 'Benutzer');
    const body = await readBody(c);
    const target = db.prepare('SELECT id, is_admin AS isAdmin FROM users WHERE id = ?').get(id);
    if (!target) throw notFound('Benutzer nicht gefunden.');
    let hash = null;
    if (body.password !== undefined) {
      const pErr = validatePassword(body.password); if (pErr) throw bad(pErr);
      hash = await hashPassword(body.password);
    }
    tx(db, () => {
      if (body.displayName !== undefined) {
        db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(str(body.displayName, 60, { min: 1, label: 'Anzeigename' }), id);
      }
      if (body.isAdmin !== undefined) {
        if (!body.isAdmin && target.isAdmin && adminCount() <= 1) throw bad('Es muss mindestens einen Administrator geben.');
        db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(body.isAdmin ? 1 : 0, id);
      }
      if (hash) {
        db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(hash, id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      }
    });
    return c.json({ ok: true });
  });

  admin.delete('/users/:id', (c) => {
    const me = c.get('user');
    const id = int(c.req.param('id'), 'Benutzer');
    if (id === me.id) throw bad('Du kannst dich nicht selbst löschen.');
    const target = db.prepare('SELECT is_admin AS isAdmin FROM users WHERE id = ?').get(id);
    if (!target) throw notFound('Benutzer nicht gefunden.');
    if (target.isAdmin && adminCount() <= 1) throw bad('Es muss mindestens einen Administrator geben.');
    tx(db, () => {
      // Haushaltslisten bleiben erhalten und gehen an den löschenden Admin
      db.prepare('UPDATE lists SET owner_id = ? WHERE owner_id = ? AND household_id IS NOT NULL').run(me.id, id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    });
    return c.json({ ok: true });
  });

  const householdsWithMembers = () => {
    const hs = db.prepare('SELECT id, name FROM households ORDER BY name').all();
    const mem = db.prepare(
      'SELECT m.household_id AS hid, u.id, u.display_name AS displayName FROM household_members m JOIN users u ON u.id = m.user_id',
    ).all();
    return hs.map((h) => ({ ...h, members: mem.filter((m) => m.hid === h.id).map(({ id, displayName }) => ({ id, displayName })) }));
  };

  admin.get('/households', (c) => c.json({ households: householdsWithMembers() }));

  const setMembers = (hid, memberIds) => {
    db.prepare('DELETE FROM household_members WHERE household_id = ?').run(hid);
    for (const uid of memberIds) {
      if (db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)) {
        db.prepare('INSERT OR IGNORE INTO household_members (household_id, user_id) VALUES (?,?)').run(hid, uid);
      }
    }
  };

  admin.post('/households', async (c) => {
    const body = await readBody(c);
    const name = str(body.name, 60, { min: 1, label: 'Name' });
    if (db.prepare('SELECT 1 FROM households WHERE name = ?').get(name)) throw bad('Diesen Haushalt gibt es schon.');
    const memberIds = Array.isArray(body.memberIds) ? body.memberIds.map((x) => int(x, 'Benutzer')) : [];
    const id = tx(db, () => {
      const hid = Number(db.prepare('INSERT INTO households (name) VALUES (?)').run(name).lastInsertRowid);
      setMembers(hid, memberIds);
      return hid;
    });
    return c.json({ id }, 201);
  });

  admin.put('/households/:id', async (c) => {
    const hid = int(c.req.param('id'), 'Haushalt');
    if (!db.prepare('SELECT 1 FROM households WHERE id = ?').get(hid)) throw notFound('Haushalt nicht gefunden.');
    const body = await readBody(c);
    tx(db, () => {
      if (body.name !== undefined) {
        const name = str(body.name, 60, { min: 1, label: 'Name' });
        const clash = db.prepare('SELECT id FROM households WHERE name = ?').get(name);
        if (clash && clash.id !== hid) throw bad('Diesen Haushalt gibt es schon.');
        db.prepare('UPDATE households SET name = ? WHERE id = ?').run(name, hid);
      }
      if (Array.isArray(body.memberIds)) setMembers(hid, body.memberIds.map((x) => int(x, 'Benutzer')));
    });
    return c.json({ ok: true });
  });

  admin.delete('/households/:id', (c) => {
    const hid = int(c.req.param('id'), 'Haushalt');
    if (!db.prepare('DELETE FROM households WHERE id = ?').run(hid).changes) throw notFound('Haushalt nicht gefunden.');
    return c.json({ ok: true });
  });

  authed.route('/admin', admin);

  // ---------- Rezepte ----------
  const recipeRatings = () => {
    const map = new Map();
    for (const r of db.prepare("SELECT target_id AS id, AVG(stars) AS avg, COUNT(*) AS count FROM ratings WHERE target_type = 'recipe' GROUP BY target_id").all()) {
      map.set(r.id, { avg: Math.round(r.avg * 10) / 10, count: r.count });
    }
    return map;
  };

  authed.get('/recipes', (c) => {
    const user = c.get('user');
    const hid = c.req.query('household');
    const householdId = hid ? requireMember(user, hid) : null;
    const ratings = recipeRatings();
    const shared = new Map(
      db.prepare("SELECT recipe_id AS id, COUNT(*) AS n FROM variants WHERE kind = 'shared' GROUP BY recipe_id").all().map((r) => [r.id, r.n]),
    );
    const custom = new Set(
      householdId
        ? db.prepare("SELECT recipe_id FROM variants WHERE kind = 'household' AND household_id = ?").all(householdId).map((r) => r.recipe_id)
        : [],
    );
    const covers = new Map(db.prepare('SELECT recipe_id AS id, id AS image FROM images WHERE is_cover = 1').all().map((r) => [r.id, r.image]));
    return c.json({
      recipes: recipes.list().map((e) => ({
        id: e.id,
        ...summarize(e.parsed),
        cover: covers.get(e.id) ?? null,
        rating: ratings.get(e.id) ?? { avg: null, count: 0 },
        sharedVariants: shared.get(e.id) ?? 0,
        customized: custom.has(e.id),
      })),
    });
  });

  // Export: einzelnes Original für alle Angemeldeten, alle Originale gesammelt nur für Admins (gleiches Format wie der Sammelimport).
  const mdDownload = (c, text, filename) => new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
  authed.get('/recipes/export', (c) => {
    if (!c.get('user').isAdmin) throw forbidden('Nur für Administratoren.');
    const all = recipes.list().map((e) => e.md.trim()).join('\n\n');
    return mdDownload(c, `${all}\n`, `kochbuch-rezepte-${new Date().toISOString().slice(0, 10)}.md`);
  });
  authed.get('/recipes/:id/export', (c) => {
    const id = c.req.param('id');
    const rec = isValidRecipeId(id) ? recipes.read(id) : null;
    if (!rec) throw notFound('Rezept nicht gefunden.');
    return mdDownload(c, rec.md, `${id}.md`);
  });
  authed.get('/recipes/:id/export-fassung', (c) => {
    const id = c.req.param('id');
    const hid = int(c.req.query('household'), 'Haushalt');
    if (!isMember(c.get('user').id, hid)) throw forbidden('Du gehörst nicht zu diesem Haushalt.');
    const row = db.prepare("SELECT body FROM variants WHERE recipe_id = ? AND household_id = ? AND kind = 'household'").get(id, hid);
    if (!row) throw notFound('Es gibt keine eigene Fassung.');
    return mdDownload(c, row.body, `${id}-fassung.md`);
  });
  authed.get('/variants/:id/export', (c) => {
    const v = variantRow(int(c.req.param('id'), 'Variante'));
    if (!v || v.kind !== 'shared') throw notFound('Variante nicht gefunden.');
    return mdDownload(c, v.body, `${v.recipe_id}-variante-${v.id}.md`);
  });

  // Sammelimport (nur Admin). Ohne confirm: Vorschau (bei Duplikaten mit altem und neuem Text für den Vergleich).
  // Mit confirm: decisions = [{ index, action: 'skip' | 'overwrite' | 'new', titel? }]. Ohne Entscheidung wird Neues angelegt
  // und ein Duplikat übersprungen. Beim Überschreiben bleibt die alte Fassung als <id>.md.bak liegen.
  authed.post('/recipes/import', async (c) => {
    if (!c.get('user').isAdmin) throw forbidden('Nur für Administratoren.');
    const body = await readBody(c);
    const text = str(body.markdown, 280_000, { min: 10, label: 'Der Text' });
    const chunks = splitRecipes(text);
    if (!chunks.length) throw bad('Es wurde kein Rezept erkannt. Jedes Rezept beginnt mit --- und einer Zeile „titel: …“.');
    if (chunks.length > 100) throw bad('Maximal 100 Rezepte pro Import.');
    const norm = (t) => String(t).trim().toLocaleLowerCase('de');
    const decisions = new Map();
    if (body.confirm === true) {
      for (const d of Array.isArray(body.decisions) ? body.decisions : []) {
        const idx = Number(d?.index);
        if (!Number.isInteger(idx) || idx < 0 || idx >= chunks.length) continue;
        if (!['skip', 'overwrite', 'new'].includes(d.action)) continue;
        decisions.set(idx, { action: d.action, titel: typeof d.titel === 'string' ? d.titel.trim().slice(0, 120) : '' });
      }
    }
    const existing = new Map(recipes.list().map((e) => [norm(e.parsed.meta.titel), e]));
    const takenInBatch = new Set();
    const items = chunks.map((original, index) => {
      const dec = decisions.get(index);
      let md = original;
      try {
        if (dec?.titel) md = withTitle(original, dec.titel);
        const parsed = parseRecipe(md);
        const key = norm(parsed.meta.titel);
        const hit = existing.get(key);
        const base = { index, titel: parsed.meta.titel, md };
        if (hit) return { ...base, status: 'doppelt', existingId: hit.id, old: hit.md };
        if (takenInBatch.has(key)) return { ...base, status: 'doppelt', error: 'Der Titel kommt im Import mehrfach vor.' };
        takenInBatch.add(key);
        return { ...base, status: 'neu' };
      } catch (e) {
        if (!(e instanceof RecipeError)) throw e;
        return { index, titel: original.match(/^titel:\s*(.+)$/mi)?.[1] ?? '(ohne Titel)', status: 'fehler', error: e.message, md };
      }
    });
    if (body.confirm !== true) {
      return c.json({ created: 0, items: items.map(({ md, ...rest }) => ({ ...rest, new: md })) });
    }
    let created = 0;
    let overwritten = 0;
    for (const it of items) {
      const dec = decisions.get(it.index);
      if (it.status === 'neu' && dec?.action !== 'skip') {
        it.id = recipes.create(it.md).id;
        it.status = 'angelegt';
        created += 1;
      } else if (it.status === 'doppelt' && it.existingId && dec?.action === 'overwrite') {
        recipes.update(it.existingId, it.md, { backup: true });
        it.id = it.existingId;
        it.status = 'überschrieben';
        overwritten += 1;
      } else if (it.status !== 'fehler') {
        it.status = 'übersprungen';
      }
    }
    return c.json({ created, overwritten, items: items.map(({ md, old, ...rest }) => rest) });
  });

  authed.post('/recipes', async (c) => {
    const body = await readBody(c);
    const md = str(body.markdown, 60_000, { min: 10, label: 'Das Rezept' });
    parseOrThrow(md);
    const entry = recipes.create(md);
    return c.json({ id: entry.id }, 201);
  });

  const variantRow = (id) => db.prepare(
    `SELECT v.*, u.display_name AS author, h.name AS household FROM variants v
     LEFT JOIN users u ON u.id = v.author_id JOIN households h ON h.id = v.household_id WHERE v.id = ?`,
  ).get(id);

  const variantSummary = (v, userId) => ({
    id: v.id, recipeId: v.recipe_id, title: v.title, note: v.note, author: v.author ?? 'gelöscht',
    household: v.household, updatedAt: v.updated_at, rating: ratingInfo('variant', v.id, userId),
  });

  authed.get('/recipes/:id', (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const entry = recipes.read(id);
    if (!entry?.parsed) throw notFound('Rezept nicht gefunden.');
    const hid = c.req.query('household');
    const householdId = hid ? requireMember(user, hid) : null;
    const fassung = householdId
      ? db.prepare("SELECT * FROM variants WHERE recipe_id = ? AND household_id = ? AND kind = 'household'").get(id, householdId)
      : null;
    const sharedRows = db.prepare(
      `SELECT v.*, u.display_name AS author, h.name AS household FROM variants v
       LEFT JOIN users u ON u.id = v.author_id JOIN households h ON h.id = v.household_id
       WHERE v.recipe_id = ? AND v.kind = 'shared' ORDER BY v.updated_at DESC`,
    ).all(id);
    const shared = sharedRows.map((v) => variantSummary(v, user.id)).sort((a, b) => (b.rating.avg ?? 0) - (a.rating.avg ?? 0));
    const mine = householdId ? sharedRows.find((v) => v.household_id === householdId) : null;
    return c.json({
      id,
      markdown: entry.md,
      recipe: entry.parsed,
      rating: ratingInfo('recipe', id, user.id),
      fassung: fassung ? {
        id: fassung.id, markdown: fassung.body, recipe: parseRecipe(fassung.body), updatedAt: fassung.updated_at,
        sourceVariantId: fassung.source_variant_id, sharedVariantId: mine?.id ?? null,
      } : null,
      variants: shared,
      canEditOriginal: !!user.isAdmin,
    });
  });

  authed.put('/recipes/:id', async (c) => {
    if (!c.get('user').isAdmin) throw forbidden('Originalrezepte darf nur ein Administrator ändern. Speichere stattdessen eine eigene Fassung.');
    const id = c.req.param('id');
    const md = str((await readBody(c)).markdown, 60_000, { min: 10, label: 'Das Rezept' });
    parseOrThrow(md);
    if (!recipes.update(id, md)) throw notFound('Rezept nicht gefunden.');
    return c.json({ ok: true });
  });

  authed.delete('/recipes/:id', (c) => {
    if (!c.get('user').isAdmin) throw forbidden('Nur Administratoren dürfen Originalrezepte löschen.');
    const id = c.req.param('id');
    if (!recipes.remove(id)) throw notFound('Rezept nicht gefunden.');
    for (const img of db.prepare('SELECT id FROM images WHERE recipe_id = ?').all(id)) removeImageFiles(img.id);
    tx(db, () => {
      db.prepare('DELETE FROM images WHERE recipe_id = ?').run(id);
      db.prepare('DELETE FROM variants WHERE recipe_id = ?').run(id);
      db.prepare("DELETE FROM ratings WHERE target_type = 'recipe' AND target_id = ?").run(id);
      db.prepare("DELETE FROM comments WHERE target_type = 'recipe' AND target_id = ?").run(id);
      db.prepare('DELETE FROM plan WHERE recipe_id = ?').run(id);
    });
    return c.json({ ok: true });
  });

  // ---------- Fotos ----------
  const MAX_IMAGES_PER_RECIPE = 40;
  const MAX_FULL = 2.5 * 1024 * 1024;
  const MAX_THUMB = 200 * 1024;
  const imgFile = (id, kind) => path.join(config.imagesDir, kind === 'thumb' ? `${id}-t.jpg` : `${id}.jpg`);
  const removeImageFiles = (id) => {
    for (const kind of ['file', 'thumb']) fs.rmSync(imgFile(id, kind), { force: true });
  };
  const decodeJpeg = (value, max, label) => {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw bad(`${label} ist ungültig.`);
    const buf = Buffer.from(value, 'base64');
    if (buf.length < 100 || buf.length > max) throw bad(`${label} hat eine ungültige Größe.`);
    if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff || buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== 0xd9) {
      throw bad(`${label} ist kein gültiges JPEG-Bild.`);
    }
    return buf;
  };
  const imageList = (recipeId, user) => db.prepare(
    `SELECT i.id, i.user_id, i.is_cover, i.created_at, u.display_name AS author
     FROM images i LEFT JOIN users u ON u.id = i.user_id WHERE i.recipe_id = ? ORDER BY i.created_at, i.id`,
  ).all(recipeId).map((r) => ({
    id: r.id,
    author: r.author ?? 'gelöscht',
    createdAt: r.created_at,
    isCover: !!r.is_cover,
    canDelete: !!user.isAdmin || r.user_id === user.id,
  }));

  authed.get('/recipes/:id/images', (c) => {
    const id = c.req.param('id');
    if (!recipes.read(id)?.parsed) throw notFound('Rezept nicht gefunden.');
    return c.json({ images: imageList(id, c.get('user')), canSetCover: !!c.get('user').isAdmin });
  });

  authed.post('/recipes/:id/images', async (c) => {
    const user = c.get('user');
    const recipeId = c.req.param('id');
    if (!recipes.read(recipeId)?.parsed) throw notFound('Rezept nicht gefunden.');
    const body = await readBody(c);
    const full = decodeJpeg(body.full, MAX_FULL, 'Das Foto');
    const thumb = decodeJpeg(body.thumb, MAX_THUMB, 'Die Vorschau');
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM images WHERE recipe_id = ?').get(recipeId);
    if (n >= MAX_IMAGES_PER_RECIPE) throw bad(`Zu diesem Rezept gibt es schon ${MAX_IMAGES_PER_RECIPE} Fotos.`);
    fs.mkdirSync(config.imagesDir, { recursive: true });
    const id = tx(db, () => {
      const hasCover = db.prepare('SELECT 1 FROM images WHERE recipe_id = ? AND is_cover = 1').get(recipeId);
      return Number(db.prepare('INSERT INTO images (recipe_id, user_id, is_cover, created_at) VALUES (?, ?, ?, ?)')
        .run(recipeId, user.id, hasCover ? 0 : 1, Date.now()).lastInsertRowid);
    });
    try {
      fs.writeFileSync(imgFile(id, 'file'), full);
      fs.writeFileSync(imgFile(id, 'thumb'), thumb);
    } catch (e) {
      removeImageFiles(id);
      db.prepare('DELETE FROM images WHERE id = ?').run(id);
      throw e;
    }
    return c.json({ id }, 201);
  });

  authed.get('/images/:id/:kind', (c) => {
    const id = int(c.req.param('id'), 'Foto');
    const kind = c.req.param('kind');
    if (kind !== 'file' && kind !== 'thumb') throw notFound();
    if (!db.prepare('SELECT 1 FROM images WHERE id = ?').get(id)) throw notFound('Foto nicht gefunden.');
    let data;
    try { data = fs.readFileSync(imgFile(id, kind)); } catch { throw notFound('Foto nicht gefunden.'); }
    c.header('Content-Type', 'image/jpeg');
    c.header('Cache-Control', 'private, max-age=31536000, immutable');
    return c.body(data);
  });

  authed.put('/images/:id/cover', (c) => {
    if (!c.get('user').isAdmin) throw forbidden('Das Titelbild darf nur ein Administrator festlegen.');
    const id = int(c.req.param('id'), 'Foto');
    const img = db.prepare('SELECT recipe_id FROM images WHERE id = ?').get(id);
    if (!img) throw notFound('Foto nicht gefunden.');
    tx(db, () => {
      db.prepare('UPDATE images SET is_cover = 0 WHERE recipe_id = ?').run(img.recipe_id);
      db.prepare('UPDATE images SET is_cover = 1 WHERE id = ?').run(id);
    });
    return c.json({ ok: true });
  });

  authed.delete('/images/:id', (c) => {
    const user = c.get('user');
    const id = int(c.req.param('id'), 'Foto');
    const img = db.prepare('SELECT recipe_id, user_id, is_cover FROM images WHERE id = ?').get(id);
    if (!img) throw notFound('Foto nicht gefunden.');
    if (!user.isAdmin && img.user_id !== user.id) throw forbidden('Du darfst nur eigene Fotos löschen.');
    tx(db, () => {
      db.prepare('DELETE FROM images WHERE id = ?').run(id);
      if (img.is_cover) {
        const next = db.prepare('SELECT id FROM images WHERE recipe_id = ? ORDER BY created_at, id LIMIT 1').get(img.recipe_id);
        if (next) db.prepare('UPDATE images SET is_cover = 1 WHERE id = ?').run(next.id);
      }
    });
    removeImageFiles(id);
    return c.json({ ok: true });
  });

  // ---------- Fassungen und Varianten ----------
  authed.put('/recipes/:id/fassung', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    if (!recipes.read(id)?.parsed) throw notFound('Rezept nicht gefunden.');
    const body = await readBody(c);
    const hid = requireMember(user, body.householdId);
    const md = str(body.markdown, 60_000, { min: 10, label: 'Das Rezept' });
    parseOrThrow(md);
    const now = Date.now();
    db.prepare(
      `INSERT INTO variants (recipe_id, household_id, author_id, kind, title, body, created_at, updated_at)
       VALUES (?,?,?,'household','',?,?,?)
       ON CONFLICT (recipe_id, household_id, kind) DO UPDATE SET body = excluded.body, author_id = excluded.author_id, updated_at = excluded.updated_at`,
    ).run(id, hid, user.id, md, now, now);
    return c.json({ ok: true });
  });

  authed.delete('/recipes/:id/fassung', (c) => {
    const user = c.get('user');
    const hid = requireMember(user, c.req.query('household'));
    db.prepare("DELETE FROM variants WHERE recipe_id = ? AND household_id = ? AND kind = 'household'").run(c.req.param('id'), hid);
    return c.json({ ok: true });
  });

  authed.post('/recipes/:id/share', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const body = await readBody(c);
    const hid = requireMember(user, body.householdId);
    const fassung = db.prepare("SELECT body FROM variants WHERE recipe_id = ? AND household_id = ? AND kind = 'household'").get(id, hid);
    if (!fassung) throw bad('Es gibt noch keine eigene Fassung, die freigegeben werden könnte.');
    const title = str(body.title ?? '', 80, { min: 1, label: 'Der Titel' });
    const note = typeof body.note === 'string' ? str(body.note, 500, { label: 'Die Notiz' }) : '';
    const now = Date.now();
    db.prepare(
      `INSERT INTO variants (recipe_id, household_id, author_id, kind, title, note, body, created_at, updated_at)
       VALUES (?,?,?,'shared',?,?,?,?,?)
       ON CONFLICT (recipe_id, household_id, kind) DO UPDATE SET
         title = excluded.title, note = excluded.note, body = excluded.body, author_id = excluded.author_id, updated_at = excluded.updated_at`,
    ).run(id, hid, user.id, title, note, fassung.body, now, now);
    const row = db.prepare("SELECT id FROM variants WHERE recipe_id = ? AND household_id = ? AND kind = 'shared'").get(id, hid);
    return c.json({ id: row.id });
  });

  authed.get('/variants/:id', (c) => {
    const user = c.get('user');
    const v = variantRow(int(c.req.param('id'), 'Variante'));
    if (!v || v.kind !== 'shared') throw notFound('Variante nicht gefunden.');
    return c.json({
      ...variantSummary(v, user.id),
      markdown: v.body,
      recipe: parseRecipe(v.body),
      canDelete: !!user.isAdmin || v.author_id === user.id || isMember(user.id, v.household_id),
    });
  });

  authed.delete('/variants/:id', (c) => {
    const user = c.get('user');
    const v = variantRow(int(c.req.param('id'), 'Variante'));
    if (!v || v.kind !== 'shared') throw notFound('Variante nicht gefunden.');
    if (!(user.isAdmin || v.author_id === user.id || isMember(user.id, v.household_id))) throw forbidden();
    tx(db, () => {
      db.prepare('DELETE FROM variants WHERE id = ?').run(v.id);
      db.prepare("DELETE FROM ratings WHERE target_type = 'variant' AND target_id = ?").run(String(v.id));
      db.prepare("DELETE FROM comments WHERE target_type = 'variant' AND target_id = ?").run(String(v.id));
    });
    return c.json({ ok: true });
  });

  authed.post('/variants/:id/adopt', async (c) => {
    const user = c.get('user');
    const v = variantRow(int(c.req.param('id'), 'Variante'));
    if (!v || v.kind !== 'shared') throw notFound('Variante nicht gefunden.');
    const hid = requireMember(user, (await readBody(c)).householdId);
    const now = Date.now();
    db.prepare(
      `INSERT INTO variants (recipe_id, household_id, author_id, kind, title, body, source_variant_id, created_at, updated_at)
       VALUES (?,?,?,'household','',?,?,?,?)
       ON CONFLICT (recipe_id, household_id, kind) DO UPDATE SET
         body = excluded.body, source_variant_id = excluded.source_variant_id, author_id = excluded.author_id, updated_at = excluded.updated_at`,
    ).run(v.recipe_id, hid, user.id, v.body, v.id, now, now);
    return c.json({ recipeId: v.recipe_id });
  });

  authed.get('/collection', (c) => {
    const user = c.get('user');
    const rows = db.prepare(
      `SELECT v.*, u.display_name AS author, h.name AS household FROM variants v
       LEFT JOIN users u ON u.id = v.author_id JOIN households h ON h.id = v.household_id
       WHERE v.kind = 'shared' ORDER BY v.updated_at DESC`,
    ).all();
    const comments = new Map(
      db.prepare("SELECT target_id AS id, COUNT(*) AS n FROM comments WHERE target_type = 'variant' GROUP BY target_id").all().map((r) => [r.id, r.n]),
    );
    const items = rows.map((v) => {
      const r = recipes.read(v.recipe_id);
      return r?.parsed ? {
        ...variantSummary(v, user.id), recipeTitle: r.parsed.meta.titel, comments: comments.get(String(v.id)) ?? 0,
      } : null;
    }).filter(Boolean).sort((a, b) => (b.rating.avg ?? 0) - (a.rating.avg ?? 0) || b.updatedAt - a.updatedAt);
    return c.json({ variants: items });
  });

  // ---------- Bewertungen und Kommentare ----------
  const checkTarget = (type, id) => {
    if (type === 'recipe') {
      if (!isValidRecipeId(id) || !recipes.read(id)?.parsed) throw notFound('Rezept nicht gefunden.');
    } else if (type === 'variant') {
      if (!db.prepare("SELECT 1 FROM variants WHERE id = ? AND kind = 'shared'").get(Number(id))) throw notFound('Variante nicht gefunden.');
    } else throw bad('Ungültiges Ziel.');
    return String(id);
  };

  authed.put('/ratings', async (c) => {
    const user = c.get('user');
    const body = await readBody(c);
    const id = checkTarget(body.type, body.id);
    const stars = int(body.stars, 'Die Bewertung');
    if (stars < 1 || stars > 5) throw bad('Die Bewertung muss zwischen 1 und 5 liegen.');
    db.prepare(
      `INSERT INTO ratings (user_id, target_type, target_id, stars, updated_at) VALUES (?,?,?,?,?)
       ON CONFLICT (user_id, target_type, target_id) DO UPDATE SET stars = excluded.stars, updated_at = excluded.updated_at`,
    ).run(user.id, body.type, id, stars, Date.now());
    return c.json(ratingInfo(body.type, id, user.id));
  });

  authed.delete('/ratings', (c) => {
    const user = c.get('user');
    const type = c.req.query('type');
    const id = checkTarget(type, c.req.query('id'));
    db.prepare('DELETE FROM ratings WHERE user_id = ? AND target_type = ? AND target_id = ?').run(user.id, type, id);
    return c.json(ratingInfo(type, id, user.id));
  });

  authed.get('/comments', (c) => {
    const user = c.get('user');
    const type = c.req.query('type');
    const id = checkTarget(type, c.req.query('id'));
    const rows = db.prepare(
      `SELECT c.id, c.body, c.created_at AS createdAt, c.user_id AS userId, u.display_name AS author
       FROM comments c LEFT JOIN users u ON u.id = c.user_id WHERE c.target_type = ? AND c.target_id = ? ORDER BY c.created_at`,
    ).all(type, id);
    return c.json({
      comments: rows.map((r) => ({
        id: r.id, body: r.body, createdAt: r.createdAt, author: r.author ?? 'gelöscht',
        canDelete: !!user.isAdmin || r.userId === user.id,
      })),
    });
  });

  authed.post('/comments', async (c) => {
    const user = c.get('user');
    const body = await readBody(c);
    const id = checkTarget(body.type, body.id);
    const text = str(body.body, 1000, { min: 1, label: 'Der Kommentar' });
    const res = db.prepare('INSERT INTO comments (user_id, target_type, target_id, body, created_at) VALUES (?,?,?,?,?)')
      .run(user.id, body.type, id, text, Date.now());
    return c.json({ id: Number(res.lastInsertRowid) }, 201);
  });

  authed.delete('/comments/:id', (c) => {
    const user = c.get('user');
    const row = db.prepare('SELECT user_id AS userId FROM comments WHERE id = ?').get(int(c.req.param('id'), 'Kommentar'));
    if (!row) throw notFound();
    if (!user.isAdmin && row.userId !== user.id) throw forbidden();
    db.prepare('DELETE FROM comments WHERE id = ?').run(int(c.req.param('id')));
    return c.json({ ok: true });
  });

  // ---------- Einkaufslisten ----------
  const listAccess = (user, listId) => {
    const list = db.prepare('SELECT * FROM lists WHERE id = ?').get(int(listId, 'Liste'));
    if (!list) throw notFound('Liste nicht gefunden.');
    const allowed = list.household_id ? isMember(user.id, list.household_id) : list.owner_id === user.id;
    if (!allowed) throw notFound('Liste nicht gefunden.'); // nicht verraten, dass es sie gibt
    return list;
  };

  const itemsOf = (listId) => db.prepare(
    'SELECT id, name, amount, done, deleted, updated_at AS updatedAt FROM list_items WHERE list_id = ? ORDER BY updated_at',
  ).all(listId).map((r) => ({ ...r, done: !!r.done, deleted: !!r.deleted }));

  authed.get('/lists', (c) => {
    const user = c.get('user');
    const rows = db.prepare(
      `SELECT l.id, l.name, l.household_id AS householdId, h.name AS householdName,
         (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id AND i.deleted = 0 AND i.done = 0) AS open,
         (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id AND i.deleted = 0) AS total
       FROM lists l LEFT JOIN households h ON h.id = l.household_id
       WHERE (l.household_id IS NULL AND l.owner_id = ?)
          OR l.household_id IN (SELECT household_id FROM household_members WHERE user_id = ?)
       ORDER BY l.created_at`,
    ).all(user.id, user.id);
    return c.json({ lists: rows });
  });

  authed.post('/lists', async (c) => {
    const user = c.get('user');
    const body = await readBody(c);
    const name = str(body.name, 60, { min: 1, label: 'Der Name' });
    const hid = body.householdId === null || body.householdId === undefined ? null : requireMember(user, body.householdId);
    const res = db.prepare('INSERT INTO lists (name, owner_id, household_id, created_at) VALUES (?,?,?,?)')
      .run(name, user.id, hid, Date.now());
    return c.json({ id: Number(res.lastInsertRowid) }, 201);
  });

  authed.patch('/lists/:id', async (c) => {
    const list = listAccess(c.get('user'), c.req.param('id'));
    const name = str((await readBody(c)).name, 60, { min: 1, label: 'Der Name' });
    db.prepare('UPDATE lists SET name = ? WHERE id = ?').run(name, list.id);
    return c.json({ ok: true });
  });

  authed.delete('/lists/:id', (c) => {
    const list = listAccess(c.get('user'), c.req.param('id'));
    db.prepare('DELETE FROM lists WHERE id = ?').run(list.id);
    return c.json({ ok: true });
  });

  // Abgleich: Das Gerät schickt geänderte Einträge, der Server antwortet mit dem Gesamtstand.
  // Pro Eintrag gewinnt die neueste Änderung (updatedAt vom Gerät, höchstens 1 Minute in der Zukunft).
  authed.post('/lists/:id/sync', async (c) => {
    const list = listAccess(c.get('user'), c.req.param('id'));
    const body = await readBody(c);
    const incoming = Array.isArray(body.items) ? body.items : [];
    if (incoming.length > 500) throw bad('Zu viele Einträge auf einmal.');
    const now = Date.now();
    tx(db, () => {
      const upsert = db.prepare(
        `INSERT INTO list_items (id, list_id, name, amount, done, deleted, updated_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, amount = excluded.amount, done = excluded.done,
           deleted = excluded.deleted, updated_at = excluded.updated_at
         WHERE list_items.list_id = excluded.list_id AND excluded.updated_at >= list_items.updated_at`,
      );
      for (const it of incoming) {
        if (!it || typeof it.id !== 'string' || !ITEM_ID_RE.test(it.id)) throw bad('Ungültiger Eintrag.');
        const name = str(it.name, 120, { min: 1, label: 'Der Artikelname' });
        const amount = typeof it.amount === 'string' ? str(it.amount, 40, { label: 'Die Menge' }) : '';
        const updatedAt = Math.min(int(it.updatedAt, 'Der Zeitstempel'), now + 60_000);
        upsert.run(it.id, list.id, name, amount, it.done ? 1 : 0, it.deleted ? 1 : 0, updatedAt);
      }
      db.prepare('DELETE FROM list_items WHERE list_id = ? AND deleted = 1 AND updated_at < ?').run(list.id, now - TOMBSTONE_MS);
    });
    return c.json({ items: itemsOf(list.id), serverTime: now });
  });

  // ---------- Plan: Was kochen wir heute? ----------
  authed.get('/plan', (c) => {
    const user = c.get('user');
    const hid = requireMember(user, c.req.query('household'));
    const day = c.req.query('day') ?? '';
    if (!DAY_RE.test(day)) throw bad('Ungültiges Datum.');
    const row = db.prepare('SELECT recipe_id AS recipeId FROM plan WHERE household_id = ? AND day = ?').get(hid, day);
    return c.json({ recipeId: row?.recipeId ?? null });
  });

  authed.put('/plan', async (c) => {
    const user = c.get('user');
    const body = await readBody(c);
    const hid = requireMember(user, body.householdId);
    if (!DAY_RE.test(body.day ?? '')) throw bad('Ungültiges Datum.');
    if (!isValidRecipeId(body.recipeId) || !recipes.read(body.recipeId)?.parsed) throw notFound('Rezept nicht gefunden.');
    db.prepare(
      `INSERT INTO plan (household_id, day, recipe_id) VALUES (?,?,?)
       ON CONFLICT (household_id, day) DO UPDATE SET recipe_id = excluded.recipe_id`,
    ).run(hid, body.day, body.recipeId);
    db.prepare('DELETE FROM plan WHERE household_id = ? AND day < ?').run(hid, new Date(Date.now() - 14 * 86400e3).toISOString().slice(0, 10));
    return c.json({ ok: true });
  });

  authed.delete('/plan', (c) => {
    const hid = requireMember(c.get('user'), c.req.query('household'));
    db.prepare('DELETE FROM plan WHERE household_id = ? AND day = ?').run(hid, c.req.query('day') ?? '');
    return c.json({ ok: true });
  });

  api.route('/', authed);
  return api;
}

export { HttpError };
