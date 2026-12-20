// Classic Cards service worker
// Bump CACHE_NAME any time you change a cached file so clients pick up the update.
const CACHE_NAME = "classic-cards-v1";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/core.css",
  "./css/cards.css",
  "./css/game-table.css",
  "./js/core/router.js",
  "./js/core/state.js",
  "./js/core/audio.js",
  "./js/core/deck.js",
  "./js/core/ai-core.js",
  "./js/core/poker-hand.js",
  "./js/core/meld-logic.js",
  "./js/games/crazy-eights.js",
  "./js/games/baccarat.js",
  "./js/games/blackjack.js",
  "./js/games/solitaire.js",
  "./js/games/speed.js",
  "./js/games/five-card-draw.js",
  "./js/games/texas-holdem.js",
  "./js/games/rummy.js",
  "./js/games/gin-rummy.js",
  "./js/games/hearts.js",
  "./js/games/spades.js",
  "./js/games/euchre.js",
  "./js/main.js",
  "./assets/icons/logo.svg",
  "./assets/icons/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Cache-first for core app shell + assets, network-first fallback for anything else
// (this keeps multiplayer/Firebase calls from ever hitting the cache).
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const isSameOrigin = url.origin === self.location.origin;

  if (!isSameOrigin) return; // let Firebase / network calls pass straight through

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return response;
        })
        .catch(() => cached);
    })
  );
});
