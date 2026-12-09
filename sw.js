// Service worker: caches every file of the game on the first visit, so the
// page keeps working with no network at all (for example at an event booth).
// Bump CACHE whenever a file in PRECACHE changes.

const CACHE = 'skill-ceiling-v2';

const PRECACHE = [
  './',
  'index.html',
  'board.html',
  'styles.css',
  'icon.svg',
  'manifest.webmanifest',
  'src/main.js',
  'src/board.js',
  'src/util.js',
  'src/rng.js',
  'src/daily.js',
  'src/run.js',
  'src/bot.js',
  'src/scoring.js',
  'src/leaderboard.js',
  'src/markup.js',
  'src/radar.js',
  'src/icons.js',
  'src/audio.js',
  'src/drills/react.js',
  'src/drills/flick.js',
  'src/drills/track.js',
  'src/drills/aware.js',
  'src/drills/timing.js',
  'src/render/theme.js',
  'src/render/sky.js',
  'src/render/fx.js',
  'src/render/drills.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((hit) => hit || fetch(request)),
  );
});
