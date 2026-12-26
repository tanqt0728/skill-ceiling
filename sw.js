// Service worker: caches every file of the game on the first visit, so the
// page keeps working with no network at all (for example at an event booth).
// Bump CACHE whenever a file in PRECACHE changes.

const CACHE = 'skill-ceiling-v4';

const PRECACHE = [
  './',
  'index.html',
  'board.html',
  'card.html',
  'styles.css',
  'board.css',
  'card.css',
  'icon.svg',
  'manifest.webmanifest',
  'src/main.js',
  'src/board.js',
  'src/card.js',
  'src/util.js',
  'src/rng.js',
  'src/daily.js',
  'src/run.js',
  'src/bot.js',
  'src/scoring.js',
  'src/rival.js',
  'src/line.js',
  'src/live.js',
  'src/words.js',
  'src/leaderboard.js',
  'src/markup.js',
  'src/cardlink.js',
  'src/qr.js',
  'src/radar.js',
  'src/icons.js',
  'src/audio.js',
  'src/ui/dom.js',
  'src/ui/tag.js',
  'src/ui/staff.js',
  'src/board/state.js',
  'src/board/tower.js',
  'src/drills/react.js',
  'src/drills/flick.js',
  'src/drills/track.js',
  'src/drills/aware.js',
  'src/drills/timing.js',
  'src/render/theme.js',
  'src/render/sky.js',
  'src/render/climb.js',
  'src/render/fx.js',
  'src/render/drills.js',
  'src/render/title.js',
];

self.addEventListener('install', (event) => {
  // 'reload' goes past the browser's own cache. Without it, a visitor who saw the old page a few minutes ago
  // would fill the new cache with the old files and keep them for good.
  const fresh = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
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
