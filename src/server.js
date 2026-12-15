import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { openDb, backupDb } from './db.js';
import { RecipeStore } from './recipes.js';
import { createApp } from './app.js';
import { purgeExpiredSessions } from './auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

const dataDir = path.resolve(env.DATA_DIR || path.join(root, 'data'));
const config = {
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  // Hinter HTTPS-Proxy (Plesk/nginx) bleibt das auf "true". Nur für lokale Tests ohne HTTPS: COOKIE_SECURE=false
  cookieSecure: env.COOKIE_SECURE !== 'false',
  trustProxy: env.TRUST_PROXY === 'true',
  publicHost: env.PUBLIC_HOST || '',
  imagesDir: path.join(dataDir, 'images'),
  setupToken: env.SETUP_TOKEN || crypto.randomBytes(9).toString('base64url'),
};

const db = openDb(path.join(dataDir, 'kochbuch.sqlite'));
const recipes = new RecipeStore(path.join(dataDir, 'recipes'), path.join(root, 'seed', 'recipes'));
const app = createApp({ db, recipes, config, webDir: path.join(root, 'web') });

const { n: userCount } = db.prepare('SELECT COUNT(*) AS n FROM users').get();
if (userCount === 0) {
  console.log('Erster Start: Öffne die Seite und lege das Administrator-Konto an.');
  if (!env.SETUP_TOKEN) console.log(`Einrichtungscode (nur für diesen Start gültig): ${config.setupToken}`);
}

const runMaintenance = () => {
  try {
    purgeExpiredSessions(db);
    backupDb(db, path.join(dataDir, 'backups'));
  } catch (e) {
    console.error('Wartung fehlgeschlagen:', e);
  }
};
runMaintenance();
setInterval(runMaintenance, 24 * 3600 * 1000).unref();

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`Kochbuch läuft auf http://${info.address}:${info.port}`);
});

const shutdown = () => {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
