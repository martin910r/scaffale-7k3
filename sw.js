// Service worker: tiene una copia dell'app per l'uso offline (sola consultazione).
// Quando cambi i file dell'app, aumenta VERSIONE cosi' i dispositivi scaricano la nuova copia.
// I dati (library.json) e le copertine stanno in cache separate ('libreria-dati', 'libreria-copertine')
// gestite dall'app: qui non vanno mai cancellate.
const VERSIONE = 'libreria-v29';

const FILE_APP = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/dropbox.js',
  './js/archivio.js',
  './js/copertine.js',
  './js/colori.js',
  './js/fonti.js',
  './js/fonti-musica.js',
  './js/fonti-wikidata.js',
  './js/tipi.js',
  './js/pannello-online.js',
  './js/scelta-copertine.js',
  './js/aggiungi.js',
  './js/zip.js',
  './js/backup.js',
  './js/ritaglio.js',
  './js/slideshow.js',
  './js/dati-prova.js',
  './fonts/Inter-Regular.woff2',
  './fonts/Inter-Medium.woff2',
  './fonts/Inter-SemiBold.woff2',
  './fonts/Inter-Bold.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches.open(VERSIONE).then((cache) => cache.addAll(FILE_APP)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((nomi) => Promise.all(nomi
        .filter((n) => n.startsWith('libreria-v') && n !== VERSIONE)
        .map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (evento) => {
  const richiesta = evento.request;
  if (richiesta.method !== 'GET') return;
  const url = new URL(richiesta.url);
  // Solo i file dell'app (stessa origine). Dropbox e le altre API non passano da qui.
  if (url.origin !== self.location.origin) return;

  // Rete prima, copia locale se offline: cosi' le modifiche all'app arrivano subito.
  evento.respondWith(
    // no-cache: chiede sempre al server se il file e' cambiato (GitHub Pages altrimenti lo riusa fino a 10 minuti).
    fetch(richiesta, { cache: 'no-cache' })
      .then((risposta) => {
        if (risposta.ok && !url.search) {
          const copia = risposta.clone();
          caches.open(VERSIONE).then((cache) => cache.put(richiesta, copia));
        }
        return risposta;
      })
      .catch(() => caches.match(richiesta, { ignoreSearch: true })
        .then((r) => r || caches.match('./index.html')))
  );
});
