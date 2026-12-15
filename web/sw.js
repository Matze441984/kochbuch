// Service Worker: App-Hülle und Rezepte für den Offline-Betrieb.
const VERSION = 'kb-v1';
const SHELL_KEY = '/__shell';
const ASSETS = [
  '/login.css', '/theme.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png',
  '/fonts/inter-latin-wght-normal.woff2', '/fonts/inter-latin-ext-wght-normal.woff2',
  '/fonts/space-grotesk-latin-wght-normal.woff2', '/fonts/space-grotesk-latin-ext-wght-normal.woff2',
  '/app/app.css', '/app/main.js', '/app/dom.js', '/app/api.js', '/app/state.js', '/app/util.js', '/app/lists.js',
  '/app/widgets.js', '/app/recipe-body.js',
  '/app/views/home.js', '/app/views/recipes.js', '/app/views/recipe.js', '/app/views/cook.js', '/app/views/editor.js',
  '/app/views/shopping.js', '/app/views/collection.js', '/app/views/profile.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function networkFirst(request, { key = request, shell = false } = {}) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(request);
    if (res.status === 401) { // abgemeldet: alles Gespeicherte entfernen
      for (const k of await caches.keys()) await caches.delete(k);
      return res;
    }
    if (shell) {
      if (res.ok && res.headers.get('X-KB-Shell') === 'app') await cache.put(SHELL_KEY, res.clone());
      else await cache.delete(SHELL_KEY); // Anmeldeseite bekommen = Sitzung ist weg
    } else if (res.ok) {
      await cache.put(key, res.clone());
    }
    return res;
  } catch (err) {
    const hit = await cache.match(shell ? SHELL_KEY : key);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, { shell: true }));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    // nur lesende Rezept- und Sammlungsdaten für offline merken; Listen und Anmeldung laufen über die App selbst
    if (/^\/api\/(recipes|variants|collection|plan|me|comments|images)/.test(url.pathname)) {
      event.respondWith(networkFirst(request));
    }
    return;
  }
  event.respondWith(networkFirst(request));
});
