// Archivio: library.json in Dropbox, con copia locale (per avvio rapido e consultazione offline)
// e salvataggio sicuro: si scrive solo se il file non e' cambiato altrove (rev);
// in caso di conflitto si uniscono le modifiche oggetto per oggetto, campo per campo.
(function () {
  'use strict';

  const db = window.Dropbox;
  const PERCORSO = '/library.json';
  const CACHE = 'libreria-dati';
  const CHIAVE = 'dati/library.json';

  let oggetti = [];        // copia di lavoro (quella mostrata)
  let base = [];           // ultima versione letta/scritta in Dropbox
  let rev = null;          // rev di Dropbox corrispondente a "base"
  const versioni = new Map(); // id -> contatore modifiche locali non ancora salvate
  let timer = null;
  let catena = Promise.resolve();
  let ascoltatori = [];

  const clona = (x) => JSON.parse(JSON.stringify(x));
  const uguale = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function avvisa(evento) { ascoltatori.forEach((f) => f(evento)); }

  async function leggiCache() {
    if (!('caches' in window)) return null;
    const c = await caches.open(CACHE);
    const r = await c.match(CHIAVE);
    if (!r) return null;
    return { dati: await r.json(), rev: r.headers.get('x-rev') };
  }

  async function scriviCache(dati, r) {
    if (!('caches' in window)) return;
    const c = await caches.open(CACHE);
    await c.put(CHIAVE, new Response(JSON.stringify(dati), { headers: { 'Content-Type': 'application/json', 'x-rev': r || '' } }));
  }

  function imposta(dati, nuovoRev) {
    base = dati;
    rev = nuovoRev;
    oggetti = clona(dati);
    versioni.clear();
  }

  // Carica: prima la copia locale (subito), poi Dropbox se raggiungibile e cambiato.
  async function carica() {
    const locale = await leggiCache().catch(() => null);
    if (locale) {
      imposta(locale.dati, locale.rev);
      avvisa({ tipo: 'caricato', origine: 'copia locale' });
    }
    if (!navigator.onLine || !db.collegato()) return { origine: locale ? 'copia locale' : null };

    const meta = await db.metadati(PERCORSO);
    if (!meta) {
      avvisa({ tipo: 'mancante' });
      return { origine: locale ? 'copia locale' : null };
    }
    if (locale && meta.rev === locale.rev) return { origine: 'copia locale (aggiornata)' };
    const remoto = await db.leggiJSON(PERCORSO);
    imposta(remoto.dati, remoto.rev);
    await scriviCache(remoto.dati, remoto.rev).catch(() => {});
    avvisa({ tipo: 'caricato', origine: 'Dropbox' });
    return { origine: 'Dropbox' };
  }

  function trova(id) { return oggetti.find((o) => o.id === id); }

  // Applica una modifica a un oggetto e programma il salvataggio.
  function modifica(id, cambi) {
    const o = trova(id);
    if (!o) return;
    Object.assign(o, clona(cambi), { modified_at: new Date().toISOString() });
    versioni.set(id, (versioni.get(id) || 0) + 1);
    avvisa({ tipo: 'modificato', id });
    clearTimeout(timer);
    timer = setTimeout(salva, 1200);
  }

  // Aggiunge un oggetto nuovo e programma il salvataggio.
  function aggiungi(nuovo) {
    const ora = new Date().toISOString();
    const o = Object.assign(clona(nuovo), { created_at: ora, modified_at: ora });
    oggetti.push(o);
    versioni.set(o.id, 1);
    avvisa({ tipo: 'modificato', id: o.id });
    clearTimeout(timer);
    timer = setTimeout(salva, 300);
    return o;
  }

  // Unione a tre vie: parte dalla versione remota e riapplica solo i campi cambiati qui.
  function unisci(remoto, ids) {
    const perBase = new Map(base.map((o) => [o.id, o]));
    const perRemoto = new Map(remoto.map((o) => [o.id, o]));
    const risultato = clona(remoto);
    const indice = new Map(risultato.map((o) => [o.id, o]));
    const cambiatiAltrove = [];
    perRemoto.forEach((r, id) => { if (!uguale(r, perBase.get(id))) cambiatiAltrove.push(r.title || id); });
    const insieme = [];
    ids.forEach((id) => {
      const loc = trova(id);
      const b = perBase.get(id);
      const r = indice.get(id);
      if (!loc) return;
      if (!r) { risultato.push(clona(loc)); return; }
      const chiavi = new Set([...Object.keys(loc), ...Object.keys(b || {})]);
      chiavi.forEach((k) => {
        if (!uguale(loc[k], b && b[k])) {
          if (!uguale(r[k], b && b[k]) && !uguale(r[k], loc[k]) && k !== 'modified_at') insieme.push((loc.title || id) + ': ' + k);
          r[k] = clona(loc[k]);
        }
      });
    });
    return { risultato, cambiatiAltrove, insieme };
  }

  function salva() {
    catena = catena.then(salvaOra, salvaOra);
    return catena;
  }

  async function salvaOra() {
    if (versioni.size === 0) return;
    // Mai scrivere in Dropbox dati che non vengono da Dropbox (es. i dati di prova).
    if (!rev) { versioni.clear(); avvisa({ tipo: 'errore', testo: 'Nessun archivio Dropbox caricato: modifica non salvata.' }); return; }
    if (!navigator.onLine) { avvisa({ tipo: 'errore', testo: 'Sei offline: la modifica non è stata salvata.' }); return; }
    const istantanea = new Map(versioni);
    avvisa({ tipo: 'salvataggio' });
    try {
      for (let tentativo = 0; tentativo < 3; tentativo++) {
        const daScrivere = clona(oggetti);
        try {
          const esito = await db.scriviJSON(PERCORSO, daScrivere, rev);
          base = daScrivere;
          rev = esito.rev;
          istantanea.forEach((v, id) => { if (versioni.get(id) === v) versioni.delete(id); });
          await scriviCache(base, rev).catch(() => {});
          avvisa({ tipo: 'salvato' });
          return;
        } catch (e) {
          if (!db.eConflitto(e)) throw e;
          // Il file e' stato cambiato da un altro dispositivo: unisco e riprovo.
          const remoto = await db.leggiJSON(PERCORSO);
          const u = unisci(remoto.dati, [...versioni.keys()]);
          base = remoto.dati;
          rev = remoto.rev;
          oggetti = u.risultato;
          avvisa({ tipo: 'unito', cambiatiAltrove: u.cambiatiAltrove, insieme: u.insieme });
        }
      }
      throw new Error('Troppi conflitti di seguito: riprova tra poco.');
    } catch (e) {
      console.error(e);
      avvisa({ tipo: 'errore', testo: 'Salvataggio non riuscito: ' + (e.message || e) });
    }
  }

  async function dimentica() {
    imposta([], null);
    if ('caches' in window) await caches.delete(CACHE);
  }

  window.Archivio = {
    carica, modifica, aggiungi, salva, dimentica, trova,
    oggetti: () => oggetti,
    inAttesa: () => versioni.size > 0,
    ascolta: (f) => { ascoltatori.push(f); },
    usaDatiProva: (dati) => imposta(clona(dati), null)
  };
})();
