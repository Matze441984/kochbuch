import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { buildApi, HttpError } from './api.js';
import { findSession, SESSION_COOKIE, LoginThrottle } from './auth.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// Nur diese Dateien sind ohne Anmeldung erreichbar: die Anmeldeseite selbst, Icons und Schriften.
const PUBLIC_FILES = new Set(['/login.js', '/login.css', '/theme.js', '/manifest.webmanifest']);
const isPublicPath = (p) => PUBLIC_FILES.has(p) || p.startsWith('/icons/') || p.startsWith('/fonts/');

export function createApp({ db, recipes, config, webDir }) {
  const app = new Hono();
  const throttle = new LoginThrottle();

  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  app.use('*', async (c, next) => {
    await next();
    c.header('Content-Security-Policy', csp);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (config.cookieSecure) c.header('Strict-Transport-Security', 'max-age=31536000');
  });

  // Schutz vor Fremdseiten-Anfragen: Änderungen nur mit eigenem Header und passender Herkunft.
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      if (c.req.header('x-requested-with') !== 'kochbuch') throw new HttpError(403, 'Ungültige Anfrage.');
      const origin = c.req.header('origin');
      if (origin) {
        let host = '';
        try { host = new URL(origin).host; } catch { /* ungültig */ }
        const allowed = [c.req.header('host'), c.req.header('x-forwarded-host'), config.publicHost].filter(Boolean);
        if (!allowed.includes(host)) throw new HttpError(403, 'Ungültige Herkunft der Anfrage.');
      }
    }
    await next();
  });
  const smallBody = bodyLimit({ maxSize: 300 * 1024, onError: (c) => c.json({ error: 'Die Anfrage ist zu groß.' }, 413) });
  const imageBody = bodyLimit({ maxSize: 4 * 1024 * 1024, onError: (c) => c.json({ error: 'Das Foto ist zu groß.' }, 413) });
  app.use('/api/*', (c, next) => (/^\/api\/recipes\/[^/]+\/images$/.test(new URL(c.req.url).pathname) && c.req.method === 'POST' ? imageBody(c, next) : smallBody(c, next)));

  app.route('/api', buildApi({ db, recipes, throttle, config }));
  app.all('/api/*', (c) => c.json({ error: 'Nicht gefunden.' }, 404));

  const send = (c, file, { cache = 'private, no-cache' } = {}) => {
    let data;
    try { data = fs.readFileSync(file); } catch { return c.text('Nicht gefunden.', 404); }
    c.header('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    c.header('Cache-Control', cache);
    return c.body(data);
  };

  // Alles außerhalb von /api: Dateien der Oberfläche
  app.get('*', (c) => {
    const urlPath = decodeURIComponent(new URL(c.req.url).pathname);
    const authedUser = findSession(db, getCookie(c, SESSION_COOKIE));
    const isAsset = path.extname(urlPath) !== '' && urlPath !== '/';

    if (isPublicPath(urlPath)) {
      const file = path.normalize(path.join(webDir, urlPath));
      if (!file.startsWith(webDir + path.sep)) return c.text('Nicht gefunden.', 404);
      return send(c, file, urlPath.startsWith('/fonts/') ? { cache: 'public, max-age=31536000, immutable' } : undefined);
    }

    if (!authedUser) {
      // Ohne Anmeldung gibt es nur die Anmeldeseite, nie Inhalte der App.
      if (isAsset) return c.text('Bitte anmelden.', 401);
      return send(c, path.join(webDir, 'login.html'));
    }

    if (!isAsset) {
      c.header('X-KB-Shell', 'app'); // damit der Service Worker die App-Hülle von der Anmeldeseite unterscheiden kann
      return send(c, path.join(webDir, 'app.html'));
    }
    const file = path.normalize(path.join(webDir, urlPath));
    if (!file.startsWith(webDir + path.sep) || file === path.join(webDir, 'login.html')) return c.text('Nicht gefunden.', 404);
    const res = send(c, file);
    if (urlPath === '/sw.js') c.header('Service-Worker-Allowed', '/');
    return res;
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    console.error('Fehler:', err);
    return c.json({ error: 'Interner Fehler.' }, 500);
  });

  return app;
}
