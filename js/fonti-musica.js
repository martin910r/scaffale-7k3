// Fonti online per la musica: MusicBrainz (dati, licenza CC0) e Cover Art Archive (copertine).
// Regole rispettate: al massimo ~1 richiesta al secondo, solo su richiesta esplicita, risultati in memoria.
// Se MusicBrainz e' sovraccarico (503) si riprova dopo qualche secondo.
// Documentazione: https://musicbrainz.org/doc/MusicBrainz_API  -  https://coverartarchive.org/
(function () {
  'use strict';

  const MB = 'https://musicbrainz.org/ws/2/';
  const memoria = new Map();
  let ultimo = 0;
  const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

  async function attendi() {
    const ora = Date.now();
    const quando = Math.max(ora, ultimo + 1100);
    ultimo = quando;
    if (quando > ora) await pausa(quando - ora);
  }

  async function prendi(url) {
    if (memoria.has(url)) return memoria.get(url);
    for (let t = 0; t < 5; t++) {
      await attendi();
      const r = await fetch(url);
      if (r.status === 503 || r.status === 429) { await pausa(2000 * (t + 1)); continue; }
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('MusicBrainz: errore ' + r.status);
      const dati = await r.json();
      memoria.set(url, dati);
      return dati;
    }
    throw new Error('MusicBrainz è sovraccarico in questo momento: riprova tra un minuto');
  }

  // ---------- codici a barre (EAN-13 / UPC-12) ----------
  const cifre = (s) => String(s || '').replace(/\D/g, '');
  // Forma unica per confronti: 13 cifre (un UPC a 12 cifre diventa 0 + UPC).
  const normale = (c) => (c.length === 12 ? '0' + c : c);
  function codici(o) {
    const c = cifre(o.ean);
    return c.length >= 8 ? [normale(c)] : [];
  }
  // Varianti da cercare: 13 cifre e, se inizia con 0, anche l'UPC a 12.
  const varianti = (c) => (c.length === 13 && c[0] === '0' ? [c, c.slice(1)] : [c]);
  const campiCodice = (c) => (c ? { ean: c } : {});
  const daCodice = (testo) => ({ ean: cifre(testo) });

  // ---------- dati di una pubblicazione ----------
  const anno = (s) => { const m = String(s || '').match(/^(\d{4})/); return m ? Number(m[1]) : null; };
  const nomeArtisti = (r) => (r['artist-credit'] || []).map((a) => a.name || (a.artist && a.artist.name)).filter(Boolean);
  const urlCopertina = (id, misura) => 'https://coverartarchive.org/release/' + id + '/front' + (misura ? '-' + misura : '');

  function formato(media) {
    const conta = {};
    (media || []).forEach((m) => { const f = m.format || 'Disco'; conta[f] = (conta[f] || 0) + 1; });
    return Object.keys(conta).map((f) => (conta[f] > 1 ? conta[f] + '×' + f : f)).join(' + ');
  }

  function campiPubblicazione(r) {
    const etichette = [...new Set((r['label-info'] || []).map((l) => l.label && l.label.name).filter(Boolean))];
    return {
      title: r.title || '',
      creators: nomeArtisti(r).join('\n'),
      publisher: etichette.join(', '),
      year: anno(r.date),
      format: formato(r.media),
      media: (r.media || []).length || null,
      ean: r.barcode ? normale(cifre(r.barcode)) : ''
    };
  }

  const durata = (ms) => { const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  // Tracce e generi: richiedono il dettaglio della pubblicazione.
  async function dettagli(id) {
    const rel = await prendi(MB + 'release/' + id + '?inc=recordings+genres&fmt=json');
    if (!rel) return {};
    const media = rel.media || [];
    const righe = [];
    media.forEach((d, i) => {
      if (media.length > 1) righe.push((d.format || 'Disco') + ' ' + (i + 1) + (d.title ? ': ' + d.title : ''));
      (d.tracks || []).forEach((t) => righe.push((t.number || t.position) + '. ' + t.title + (t.length ? ' (' + durata(t.length) + ')' : '')));
    });
    const generi = (rel.genres || []).slice().sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 3).map((g) => g.name);
    const out = {};
    if (righe.length) out.tracks = righe.join('\n');
    if (generi.length) out.genre = generi.join(', ');
    return out;
  }

  async function perCodice(c) {
    for (const v of varianti(c)) {
      const d = await prendi(MB + 'release/?query=' + encodeURIComponent('barcode:' + v) + '&fmt=json&limit=5');
      const rel = ((d && d.releases) || []).filter((r) => (r.score || 0) >= 90);
      if (rel.length) return rel;
    }
    return [];
  }

  // Cerca per codice a barre. Restituisce { risultati, errori } come le fonti dei libri.
  async function cerca(o) {
    const cc = codici(o);
    if (!cc.length) return { risultati: [], errori: [], senzaCodice: true };
    try {
      const rel = await perCodice(cc[0]);
      if (!rel.length) return { risultati: [], errori: [] };
      const r = rel[0];
      const campi = Object.assign(campiPubblicazione(r), await dettagli(r.id));
      return {
        risultati: [{
          fonte: 'MusicBrainz',
          fonteCopertine: 'Cover Art Archive',
          link: 'https://musicbrainz.org/release/' + r.id,
          campi,
          copertine: rel.slice(0, 3).map((x) => urlCopertina(x.id))
        }],
        errori: []
      };
    } catch (e) {
      return { risultati: [], errori: ['MusicBrainz: ' + (e.message || e)] };
    }
  }

  // ---------- ricerca per titolo e artista ----------
  const parole = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((p) => p.length > 1);
  const virgolette = (s) => String(s || '').replace(/["\\]/g, ' ').trim();

  async function cercaPerTitolo(dati) {
    const titolo = String(dati.titolo || '').split(/\s*[(\[]/)[0].trim();
    if (!titolo) return { candidati: [], errori: ['Serve almeno il titolo.'] };
    const artista = String(dati.autori || '').split('\n')[0].trim();
    let q = 'release:"' + virgolette(titolo) + '"';
    if (artista) q += ' AND artist:"' + virgolette(artista) + '"';
    try {
      const d = await prendi(MB + 'release/?query=' + encodeURIComponent(q) + '&fmt=json&limit=25');
      const etichetta = new Set(parole(dati.editore));
      const L = ((d && d.releases) || []).map((r) => {
        const campi = campiPubblicazione(r);
        let p = (r.score || 0) / 50;
        if (campi.ean) p += 2;
        if (etichetta.size && parole(campi.publisher).some((x) => etichetta.has(x))) p += 3;
        if (dati.anno && campi.year) p += campi.year === dati.anno ? 3 : (Math.abs(campi.year - dati.anno) <= 1 ? 1 : 0);
        if (/cd/i.test(campi.format)) p += 1;
        return {
          fonte: 'MusicBrainz',
          fonti: ['MusicBrainz'],
          fonteCopertine: 'Cover Art Archive',
          link: 'https://musicbrainz.org/release/' + r.id,
          codice: campi.ean || null,
          paese: r.country || '',
          miniatura: urlCopertina(r.id, 250),
          copertine: [urlCopertina(r.id)],
          campi,
          dettagli: () => dettagli(r.id),
          punti: p
        };
      });
      L.sort((a, b) => b.punti - a.punti);
      return { candidati: L.slice(0, 8), errori: [] };
    } catch (e) {
      return { candidati: [], errori: ['MusicBrainz: ' + (e.message || e)] };
    }
  }

  // Copertine candidate dal codice a barre (per la griglia delle copertine).
  async function copertinePer(o) {
    const cc = codici(o);
    if (!cc.length) return [];
    const rel = await perCodice(cc[0]);
    return rel.slice(0, 3).map((r) => ({ url: urlCopertina(r.id), fonte: 'Cover Art Archive' }));
  }

  window.FontiMusica = {
    cerca, cercaPerTitolo, codici, campiCodice, daCodice, copertinePer,
    pulisci: cifre, nomiFonti: 'MusicBrainz'
  };
})();
