// Service Worker der EStyle-App unter /app/. Hält die App-Hülle offline bereit.
// Aufnahmen, die Warteschlange und Ergebnisdateien laufen nicht hierüber: Ergebnisse legt die
// Seite selbst in der Cache Storage und in IndexedDB ab.

const VERSION = "2026-12-31-4";
const CACHE_NAME = `estyle-huelle-${VERSION}`;
const BASIS = "/app";
const APP_HUELLE = [
  `${BASIS}/`,
  `${BASIS}/index.html`,
  `${BASIS}/app.css`,
  `${BASIS}/js/app.js`,
  `${BASIS}/js/api.js`,
  `${BASIS}/js/logik.js`,
  `${BASIS}/js/scanner.js`,
  `${BASIS}/js/start.js`,
  `${BASIS}/js/profi.js`,
  `${BASIS}/js/profikamera.js`,
  `${BASIS}/manifest.webmanifest`,
  `${BASIS}/icons/icon-192.png`,
  `${BASIS}/icons/icon-512.png`,
  `${BASIS}/icons/maskable-512.png`,
  `${BASIS}/icons/apple-touch-icon.png`,
  `${BASIS}/icons/kleeblatt.png`,
  `${BASIS}/icons/sign_gold.png`,
  `${BASIS}/stoff/seide.webp`,
  `${BASIS}/stoff/seide-form.webp`,
  `${BASIS}/stoff/seide-klein.webp`,
];
const HUELLE = new Set(APP_HUELLE);

function weg(request) {
  const adresse = new URL(request.url);
  if (request.method !== "GET") return "netz";
  if (adresse.origin !== self.location.origin) return "netz";
  const pfad = adresse.pathname;
  if (pfad !== BASIS && !pfad.startsWith(`${BASIS}/`)) return "netz";
  if (request.mode === "navigate") return "seite";
  return HUELLE.has(pfad) ? "huelle" : "netz";
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_HUELLE.map((pfad) => new Request(pfad, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((namen) =>
        Promise.all(
          namen
            .filter((name) => name.startsWith("estyle-huelle-") && name !== CACHE_NAME)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function frischOderGespeichert(event, ersatz) {
  const anfrage = event.request;
  // „no-cache": beim Server nachfragen, damit nach einem Update nie alte und neue Module zusammentreffen
  const antwort = fetch(anfrage, { cache: "no-cache" })
    .then((netz) => {
      if (netz.ok) {
        const kopie = netz.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(anfrage, kopie)));
      }
      return netz;
    })
    .catch(() =>
      caches.open(CACHE_NAME).then((cache) => cache.match(anfrage).then((treffer) => treffer || cache.match(ersatz))),
    );
  event.respondWith(antwort);
}

self.addEventListener("fetch", (event) => {
  const art = weg(event.request);
  if (art === "netz") return;
  frischOderGespeichert(event, art === "seite" ? `${BASIS}/` : null);
});
