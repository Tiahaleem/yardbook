// The app's helper that runs in the background on the phone (a "service worker").
// It keeps a copy of the app's look (code, styles, fonts, icons) so Yardbook opens faster,
// and shows a friendly offline page when there is no network.
// It never keeps records: anything from the backend, and every page itself, always comes from the network.

export const dynamic = 'force-static';

// A new version on every build, so phones notice an update and offer "Refresh".
const VERSION = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || process.env.RENDER_GIT_COMMIT?.slice(0, 12) || String(Date.now());

const worker = (version: string) => `
const LOOK = 'yb-look-${version}';
const KEEP = ['/offline.html', '/icons/icon-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(LOOK).then((cache) => cache.addAll(KEEP)));
  // A new version waits until the person taps "Refresh", so nothing changes under them mid-order.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== LOOK) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'yb-refresh') self.skipWaiting();
});

// Only the app's look is kept: files whose names change whenever their content does.
const isLook = (url) => url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/');

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // the backend, sign-in and payments are never touched

  if (request.mode === 'navigate') {
    // Pages always come fresh from the network. With no network, the offline page shows in their place.
    event.respondWith(fetch(request).catch(async () => (await caches.match('/offline.html')) || Response.error()));
    return;
  }

  if (isLook(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(LOOK);
      const kept = await cache.match(request);
      if (kept) return kept;
      const fresh = await fetch(request);
      if (fresh.ok) cache.put(request, fresh.clone());
      return fresh;
    })());
  }
  // Everything else (records, data for pages) goes straight to the network as normal.
});
`;

export function GET() {
  return new Response(worker(VERSION), {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      // Always ask for the newest copy, so updates are noticed quickly.
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
}
