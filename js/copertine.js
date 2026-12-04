// Copertine: miniature per scaffale e lista (scaricate a gruppi da 25 e tenute in copia locale),
// originale a piena risoluzione solo quando si apre la scheda.
(function () {
  'use strict';

  const db = window.Dropbox;
  const CACHE = 'libreria-copertine';
  const DIMENSIONE = 'w256h256'; // con "fitone_bestfit": lato corto 256 px, adatto agli schermi ad alta densita'
  const indirizzi = new Map();  // id oggetto -> URL locale dell'immagine (miniatura)
  const originali = new Map();  // id oggetto -> URL locale dell'originale
  let generazione = 0;

  const percorso = (o) => '/' + o.cover_file;
  const chiave = (o) => 'copertine/' + o.cover_file.replace(/^covers\//, '');

  function mostra(id, blob, avvisa) {
    const vecchio = indirizzi.get(id);
    if (vecchio) URL.revokeObjectURL(vecchio);
    const url = URL.createObjectURL(blob);
    indirizzi.set(id, url);
    avvisa(id, url);
  }

  // Prepara le miniature per gli oggetti indicati (gia' ordinati: prima quelli in cima).
  // avvisa(id, url) viene chiamata quando ogni copertina e' pronta.
  async function prepara(elenco, avvisa) {
    const mia = ++generazione;
    const conCopertina = elenco.filter((o) => o.cover_file);
    const cache = 'caches' in window ? await caches.open(CACHE) : null;

    // Rev attuali in Dropbox (per sapere se una copia locale e' superata).
    let revRemoti = null;
    if (navigator.onLine && db.collegato()) {
      try {
        revRemoti = new Map((await db.elencaCartella('/covers')).map((v) => ['covers/' + v.name, v.rev]));
      } catch (e) { console.warn('Elenco copertine non disponibile', e); }
    }

    const daScaricare = [];
    for (const o of conCopertina) {
      if (indirizzi.has(o.id)) continue;
      const salvata = cache ? await cache.match(chiave(o)) : null;
      const revRemoto = revRemoti && revRemoti.get(o.cover_file);
      if (salvata && (!revRemoto || salvata.headers.get('x-rev') === revRemoto)) {
        mostra(o.id, await salvata.blob(), avvisa);
      } else if (revRemoti && revRemoto) {
        daScaricare.push(o);
      }
    }

    for (let i = 0; i < daScaricare.length; i += 25) {
      if (mia !== generazione || !navigator.onLine) return;
      const gruppo = daScaricare.slice(i, i + 25);
      let risultati;
      try { risultati = await db.miniature(gruppo.map(percorso), DIMENSIONE); } catch (e) {
        console.warn('Miniature non scaricate', e);
        continue;
      }
      for (let j = 0; j < gruppo.length; j++) {
        const r = risultati[j];
        if (!r) continue;
        if (cache) await cache.put(chiave(gruppo[j]), new Response(r.blob, { headers: { 'Content-Type': 'image/jpeg', 'x-rev': r.rev || '' } }));
        mostra(gruppo[j].id, r.blob, avvisa);
      }
    }
  }

  // Originale a piena risoluzione (per la scheda). Se non raggiungibile, usa la miniatura.
  async function originale(o) {
    if (!o.cover_file) return null;
    if (originali.has(o.id)) return originali.get(o.id);
    if (navigator.onLine && db.collegato()) {
      try {
        const f = await db.scarica(percorso(o));
        if (f) {
          const url = URL.createObjectURL(f.blob);
          originali.set(o.id, url);
          return url;
        }
      } catch (e) { console.warn('Originale non scaricato', e); }
    }
    return indirizzi.get(o.id) || null;
  }

  // Dopo un cambio di copertina: scarica la miniatura del nuovo file.
  async function aggiornaUna(o, avvisa) {
    const u = originali.get(o.id);
    if (u) { URL.revokeObjectURL(u); originali.delete(o.id); }
    if (!o.cover_file) return;
    const [r] = await db.miniature([percorso(o)], DIMENSIONE);
    if (!r) return;
    if ('caches' in window) {
      const cache = await caches.open(CACHE);
      await cache.put(chiave(o), new Response(r.blob, { headers: { 'Content-Type': 'image/jpeg', 'x-rev': r.rev || '' } }));
    }
    mostra(o.id, r.blob, avvisa);
  }

  async function dimentica() {
    generazione++;
    indirizzi.forEach((u) => URL.revokeObjectURL(u));
    originali.forEach((u) => URL.revokeObjectURL(u));
    indirizzi.clear();
    originali.clear();
    if ('caches' in window) await caches.delete(CACHE);
  }

  window.Copertine = { prepara, originale, dimentica, aggiornaUna, miniatura: (id) => indirizzi.get(id) || null };
})();
