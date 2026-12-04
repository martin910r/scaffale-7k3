// Fonte online per film e videogiochi: Wikidata (dati CC0, nessuna chiave, CORS aperto).
// 1) ricerca per titolo (API wbsearchentities, in italiano, inglese e francese);
// 2) dettagli dei risultati con UNA interrogazione SPARQL, tenendo solo film/serie o videogiochi.
// Wikidata descrive l'OPERA (il film, il gioco), non la tua edizione: niente codici a barre.
// Documentazione: https://www.wikidata.org/wiki/Wikidata:Data_access
(function () {
  'use strict';

  const API = 'https://www.wikidata.org/w/api.php?';
  const SPARQL = 'https://query.wikidata.org/sparql?';
  const LINGUE = ['it', 'en', 'fr'];
  const memoria = new Map();
  let ultimo = 0;
  const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

  async function prendi(url) {
    if (memoria.has(url)) return memoria.get(url);
    for (let t = 0; t < 3; t++) {
      const quando = Math.max(Date.now(), ultimo + 300);
      ultimo = quando;
      if (quando > Date.now()) await pausa(quando - Date.now());
      const r = await fetch(url, { headers: { Accept: 'application/json, application/sparql-results+json' } });
      if (r.status === 429 || r.status >= 500) { await pausa(2000 * (t + 1)); continue; }
      if (!r.ok) throw new Error('Wikidata: errore ' + r.status);
      const d = await r.json();
      memoria.set(url, d);
      return d;
    }
    throw new Error('Wikidata non risponde in questo momento: riprova tra un minuto');
  }

  const qs = (o) => Object.keys(o).map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(o[k])).join('&');
  const parole = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter((p) => p.length > 1);
  const compatto = (s) => parole(s).join('');
  function somiglianza(a, b) {
    const A = new Set(parole(a)), B = new Set(parole(b));
    if (!A.size || !B.size) return 0;
    let n = 0;
    A.forEach((p) => { if (B.has(p)) n++; });
    return n / Math.max(A.size, B.size);
  }
  // Titolo senza aggiunte dell'edizione: "(Édition collector)", "[Blu-ray]", "- Edizione speciale"...
  const titoloPulito = (s) => String(s || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+[-–]\s+.*(edition|édition|edizione|collector|special|deluxe).*$/i, '').trim();

  // Configurazione per tipo: classi Wikidata accettate e proprieta' da leggere.
  const CONF = {
    film: {
      nome: 'film',
      classi: ['Q11424', 'Q5398426'], // film, serie televisiva (e tutte le sottoclassi)
      prop: { regia: 'P57', attori: 'P161', anno: 'P577', durata: 'P2047', genere: 'P136', img: 'P18' },
      campi(v) {
        return {
          creators: v.regia.join('\n'),
          actors: v.attori.slice(0, 10).join('\n'),
          theatrical_year: v.anno.length ? Math.min(...v.anno) : null,
          minutes: v.durata.length ? Math.round(Number(v.durata[0])) || null : null,
          genre: v.genere.slice(0, 3).join(', ')
        };
      },
      punti(v, dati) {
        let p = 0;
        if (dati.autori && somiglianza(dati.autori, v.regia.join(' ')) > 0) p += 3;
        const anno = dati.annoOpera || dati.anno;
        if (anno && v.anno.length) p += v.anno.includes(anno) ? 3 : (v.anno.some((a) => Math.abs(a - anno) <= 1) ? 1 : 0);
        return p;
      },
      dettaglio: (v) => [v.regia.join(', '), v.anno.length ? Math.min(...v.anno) : '', v.durata.length ? Math.round(v.durata[0]) + ' min' : ''].filter(Boolean).join(' · ')
    },
    gioco: {
      nome: 'videogiochi',
      classi: ['Q7889'], // videogioco (e sottoclassi)
      prop: { svil: 'P178', editore: 'P123', piatt: 'P400', anno: 'P577', genere: 'P136', img: 'P18' },
      campi(v) {
        return {
          creators: v.svil.join('\n'),
          publisher: v.editore.join(', '),
          platform: v.piatt.join(', '),
          year: v.anno.length ? Math.min(...v.anno) : null,
          genre: v.genere.slice(0, 3).join(', ')
        };
      },
      punti(v, dati) {
        let p = 0;
        if (dati.piattaforma) {
          const mia = compatto(dati.piattaforma);
          if (v.piatt.some((x) => { const c = compatto(x); return c && (mia.includes(c) || c.includes(mia)); })) p += 4;
        }
        if (dati.editore && somiglianza(dati.editore, v.editore.concat(v.svil).join(' ')) > 0) p += 2;
        if (dati.anno && v.anno.length) p += v.anno.some((a) => Math.abs(a - dati.anno) <= 1) ? 2 : 0;
        return p;
      },
      dettaglio: (v) => [v.svil.join(', '), v.piatt.slice(0, 4).join(', ') + (v.piatt.length > 4 ? '…' : ''), v.anno.length ? Math.min(...v.anno) : ''].filter(Boolean).join(' · ')
    }
  };

  async function ricerca(testo) {
    const trovati = [];
    const descrizioni = {};
    for (const l of LINGUE) {
      const d = await prendi(API + qs({ action: 'wbsearchentities', search: testo, language: l, uselang: 'it', type: 'item', limit: 10, format: 'json', origin: '*' }));
      ((d && d.search) || []).forEach((x) => {
        if (!trovati.includes(x.id)) trovati.push(x.id);
        if (x.description && !descrizioni[x.id]) descrizioni[x.id] = x.description;
      });
    }
    return { ids: trovati.slice(0, 25), descrizioni };
  }

  async function dettagli(ids, conf) {
    const unioni = Object.keys(conf.prop).map((k) => `{ ?item wdt:${conf.prop[k]} ?v. BIND("${k}" AS ?p) }`)
      .concat(['{ ?item rdfs:label ?v. BIND("titolo" AS ?p) FILTER(LANG(?v) IN ("it","en","fr")) }']).join(' UNION ');
    const q = `SELECT ?item ?p ?v ?vLabel WHERE { VALUES ?item { ${ids.map((i) => 'wd:' + i).join(' ')} } ` +
      `FILTER EXISTS { ?item wdt:P31/wdt:P279* ?cl. VALUES ?cl { ${conf.classi.map((c) => 'wd:' + c).join(' ')} } } ` +
      `${unioni} SERVICE wikibase:label { bd:serviceParam wikibase:language "it,en,fr". } }`;
    const d = await prendi(SPARQL + qs({ query: q, format: 'json' }));
    const per = {};
    ((d && d.results && d.results.bindings) || []).forEach((b) => {
      const id = b.item.value.split('/').pop();
      const v = per[id] || (per[id] = { titoli: [] });
      Object.keys(conf.prop).forEach((k) => { if (!v[k]) v[k] = []; });
      const p = b.p.value;
      if (p === 'titolo') { v.titoli.push(b.v.value); return; }
      let x;
      if (p === 'anno') x = Number(String(b.v.value).slice(0, 4)) || null;
      else if (p === 'durata') x = Number(b.v.value);
      else if (p === 'img') x = String(b.v.value).replace(/^http:/, 'https:');
      else x = b.vLabel ? b.vLabel.value : b.v.value;
      if (x == null || x === '' || /^Q\d+$/.test(x) || /^https?:\/\/www\.wikidata\.org/.test(x)) return; // senza nome leggibile
      if (!v[p].includes(x)) v[p].push(x);
    });
    return per;
  }

  const immagine = (url, w) => url + (url.includes('?') ? '&' : '?') + 'width=' + w;

  async function cercaPerTitolo(dati, conf) {
    const titolo = titoloPulito(dati.titolo);
    if (!titolo) return { candidati: [], errori: ['Serve almeno il titolo.'] };
    try {
      const { ids, descrizioni } = await ricerca(titolo);
      if (!ids.length) return { candidati: [], errori: [] };
      const per = await dettagli(ids, conf);
      const L = ids.filter((id) => per[id]).map((id, rango) => {
        const v = per[id];
        // Il titolo, tra italiano, inglese e francese, piu' simile a quello che hai scritto.
        const nome = v.titoli.slice().sort((a, b) => somiglianza(titolo, b) - somiglianza(titolo, a))[0] || id;
        const campi = Object.assign({ title: nome }, conf.campi(v));
        const copertine = v.img.map((u) => immagine(u, 1200));
        return {
          fonte: 'Wikidata',
          fonti: ['Wikidata'],
          link: 'https://www.wikidata.org/wiki/' + id,
          codice: null,
          paese: '',
          descrizione: descrizioni[id] || '',
          dettaglio: conf.dettaglio(v),
          miniatura: v.img.length ? immagine(v.img[0], 250) : null,
          copertine,
          campi,
          punti: somiglianza(titolo, nome) * 6 + conf.punti(v, dati) + (25 - rango) / 25
        };
      });
      L.sort((a, b) => b.punti - a.punti);
      return { candidati: L.slice(0, 8), errori: [] };
    } catch (e) {
      return { candidati: [], errori: ['Wikidata: ' + (e.message || e)] };
    }
  }

  function crea(chiave) {
    const conf = CONF[chiave];
    const cifre = (s) => String(s || '').replace(/\D/g, '');
    return {
      nomiFonti: 'Wikidata',
      soloTitolo: true,
      // Il codice a barre serve solo per riconoscere i doppioni: Wikidata non lo conosce.
      codici: (o) => { const c = cifre(o.ean); return c.length >= 8 ? [c.length === 12 ? '0' + c : c] : []; },
      cerca: async () => ({ risultati: [], errori: [], senzaCodice: true }),
      cercaPerTitolo: (dati) => cercaPerTitolo(dati, conf),
      campiCodice: () => ({}),
      daCodice: (t) => ({ ean: cifre(t) }),
      copertinePer: async () => [],
      pulisci: cifre
    };
  }

  window.FontiWikidata = { film: crea('film'), giochi: crea('gioco') };
})();
