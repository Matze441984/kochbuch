import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const KEYLEN = 64;
const N = 16384;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, n, saltB64, keyB64] = String(stored).split('$');
  if (scheme !== 'scrypt') return false;
  const key = Buffer.from(keyB64, 'base64');
  const test = await scrypt(password, Buffer.from(saltB64, 'base64'), key.length, {
    N: Number(n), r: 8, p: 1, maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(key, test);
}

// Fester Hash für Benutzernamen, die es nicht gibt: gleiche Rechenzeit, keine Rückschlüsse.
let dummyHash;
export async function dummyVerify(password) {
  dummyHash ??= await hashPassword('dummy-password-for-timing');
  await verifyPassword(password, dummyHash);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Das Passwort muss mindestens 8 Zeichen haben.';
  if (pw.length > 200) return 'Das Passwort ist zu lang.';
  return null;
}

export function validateUsername(name) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}._-]{2,32}$/u.test(name)) {
    return 'Der Benutzername darf 2 bis 32 Zeichen haben (Buchstaben, Ziffern, . _ -).';
  }
  return null;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const SESSION_COOKIE = 'kb_session';
const REMEMBER_MS = 90 * 24 * 3600 * 1000;
const SHORT_MS = 12 * 3600 * 1000;

export function createSession(db, userId, remember) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const ttl = remember ? REMEMBER_MS : SHORT_MS;
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)')
    .run(sha256(token), userId, now, now + ttl);
  return { token, maxAge: remember ? Math.floor(ttl / 1000) : undefined };
}

export function findSession(db, token) {
  if (!token) return null;
  const row = db.prepare(
    `SELECT u.id, u.username, u.display_name AS displayName, u.is_admin AS isAdmin, s.expires_at AS expiresAt
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
  ).get(sha256(token));
  if (!row) return null;
  if (row.expiresAt < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    return null;
  }
  return { id: row.id, username: row.username, displayName: row.displayName, isAdmin: !!row.isAdmin };
}

export function destroySession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function purgeExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

/** Begrenzt Fehlversuche pro Konto und pro Adresse (im Speicher). */
export class LoginThrottle {
  constructor({ maxFails = 5, windowMs = 15 * 60 * 1000 } = {}) {
    this.maxFails = maxFails;
    this.windowMs = windowMs;
    this.fails = new Map();
  }

  keys(ip, username) {
    return [`ip:${ip}`, `user:${String(username).toLowerCase()}`];
  }

  retryAfter(ip, username) {
    const now = Date.now();
    let wait = 0;
    for (const k of this.keys(ip, username)) {
      const e = this.fails.get(k);
      if (!e) continue;
      if (now - e.first > this.windowMs) { this.fails.delete(k); continue; }
      const limit = k.startsWith('ip:') ? this.maxFails * 4 : this.maxFails;
      if (e.count >= limit) wait = Math.max(wait, Math.ceil((e.first + this.windowMs - now) / 1000));
    }
    return wait;
  }

  fail(ip, username) {
    const now = Date.now();
    for (const k of this.keys(ip, username)) {
      const e = this.fails.get(k);
      if (!e || now - e.first > this.windowMs) this.fails.set(k, { count: 1, first: now });
      else e.count += 1;
    }
  }

  success(ip, username) {
    this.fails.delete(`user:${String(username).toLowerCase()}`);
  }
}
