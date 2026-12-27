/*
 * The service worker: a small program the browser keeps even when no page is open. It opens
 * the app without a network, and shows the wickets and scores our server sends.
 *
 * vite.config.ts puts two lines on top of it: FILES, everything the app is made of, and
 * VERSION, which changes when any of them does. The scores are not its business: the page
 * itself remembers the last one (src/saved.ts).
 */
const CACHE = `krikbuzz-${VERSION}`;

// The first visit, or a new version: store the whole app on the phone.
self.addEventListener('install', (event) => {
  self.skipWaiting();
  const fresh = FILES.map((path) => new Request(path, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)));
});

// It is complete: forget the version before it.
self.addEventListener('activate', (event) => {
  const tidy = async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('krikbuzz-') && name !== CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  };
  event.waitUntil(tidy());
});

// Anything that is not one of our files, such as the API, goes past us to the network.
self.addEventListener('fetch', (event) => {
  const { origin, pathname } = new URL(event.request.url);
  if (event.request.method !== 'GET' || origin !== location.origin || !FILES.includes(pathname)) return;
  event.respondWith(pathname === '/' ? page(event.request) : file(event.request, pathname));
});

/** The page comes from the network, so that a new version is seen at once, but only if that is quick. */
async function page(request) {
  const stored = await caches.match('/');
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(3000) });
    if (response.status < 500 || !stored) return response;
  } catch (err) {
    if (!stored) throw err;
  }
  return stored;
}

/** The names of the other files change with what is in them, so a stored one is never old. */
async function file(request, pathname) {
  return (await caches.match(pathname)) ?? fetch(request);
}

self.addEventListener('push', (event) => {
  const { title, body, quiet, seq, match } = event.data.json();
  const options = {
    body,
    icon: '/icon-192.png',
    badge: '/badge.png',
    data: { seq, match },
    // There is one scoreboard for every match on the lock screen: the new one takes the place of the last.
    tag: `score-${match}`,
    silent: quiet,
    renotify: !quiet,
  };
  const show = async () => {
    await self.registration.showNotification(title, options);
    // iPhones do not know tags and would pile them up, so we clear the older ones ourselves.
    for (const shown of await self.registration.getNotifications()) {
      if (shown.data?.match === match && shown.data.seq !== seq) shown.close();
    }
  };
  event.waitUntil(show());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { match } = event.notification.data;
  const open = async () => {
    const [page] = await self.clients.matchAll({ type: 'window' });
    if (!page) return self.clients.openWindow(`/?match=${match}#live`);
    page.postMessage({ watch: match });
    await page.focus();
  };
  event.waitUntil(open());
});
