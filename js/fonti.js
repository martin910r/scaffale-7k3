// Fonti online per completare i dati: Open Library e BnF (Biblioteca nazionale di Francia).
// Regole rispettate: una richiesta alla volta per fonte (al massimo ~1 al secondo), risultati tenuti in memoria,
// solo su richiesta esplicita (mai scaricamenti in blocco).
// Open Library: https://openlibrary.org/developers/api  -  BnF SRU: https://api.bnf.fr/fr/api-sru-catalogue-general
(function () {
  'use strict';

  const ultimo = {};
  const memoria = new Map();

  async function attendi(fonte, ms) {
    const ora = Date.now();
    const quando = Math.max(ora, (ultimo[fonte] || 0) + ms);
    ultimo[fonte] = quando;
    if (quando > ora) await new Promise((ok) => setTimeout(ok, quando - ora));
  }

  async function prendi(url, fonte, comeTesto) {
    await attendi(fonte, 1100);
    const r = await fetch(url);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(fonte + ': errore ' + r.status);
    return comeTesto ? r.text() : r.json();
  }

  // ---------- ISBN ----------
  const pulisci = (s) => String(s || '').replace(/[^0-9Xx]/g, '').toUpperCase();

  function isbn13da10(c) {
    const b = '978' + c.slice(0, 9);
    let s = 0;
    for (let i = 0; i < 12; i++) s += Number(b[i]) * (i % 2 ? 3 : 1);
    return b + ((10 - (s % 10)) % 10);
  }

  function isbn10da13(c) {
    if (!c.startsWith('978')) return null;
    const b = c.slice(3, 12);
    let s = 0;
    for (let i = 0; i < 9; i++) s += Number(b[i]) * (10 - i);
    const k = (11 - (s % 11)) % 11;
    return b + (k === 10 ? 'X' : String(k));
  }

  // Codici ISBN-13 del libro (da ISBN o EAN); gli EAN che non sono libri (non 978/979) vengono ignorati.
  function codici(o) {
    const out = [];
    [o.isbn, o.ean].map(pulisci).forEach((c) => {
      let x = null;
      if (c.length === 13 && /^97[89]/.test(c)) x = c;
      else if (c.length === 10) x = isbn13da10(c);
      if (x && !out.includes(x)) out.push(x);
    });
    return out;
  }

  // ---------- normalizzazioni ----------
  const LINGUE = {
    eng: 'English', fre: 'French', fra: 'French', ita: 'Italian', ger: 'German', deu: 'German',
    spa: 'Spanish', por: 'Portuguese', dut: 'Dutch', nld: 'Dutch', jpn: 'Japanese', chi: 'Chinese', zho: 'Chinese',
    rus: 'Russian', lat: 'Latin', gre: 'Greek', swe: 'Swedish', dan: 'Danish', nor: 'Norwegian', pol: 'Polish'
  };
  const lingua = (codice) => LINGUE[codice] || codice || '';
  const anno = (s) => { const m = String(s || '').match(/\b(1[4-9]\d\d|20\d\d)\b/); return m ? Number(m[1]) : null; };

  // "Camus, Albert (1913-1960). Auteur du texte" -> "Albert Camus"
  function nomeBnf(s) {
    const nome = s.split(/\.\s/)[0].replace(/\s*\([^)]*\)\s*$/, '').trim();
    const parti = nome.split(/,\s*/);
    return parti.length === 2 ? parti[1] + ' ' + parti[0] : nome;
  }

  // ---------- Open Library ----------
  async function openLibrary(isbn) {
    const d = await prendi('https://openlibrary.org/api/books?bibkeys=ISBN:' + isbn + '&format=json&jscmd=data', 'openlibrary');
    const b = d && d['ISBN:' + isbn];
    if (!b) return null;
    const campi = {
      title: b.title || '',
      creators: (b.authors || []).map((a) => a.name).filter(Boolean).join('\n'),
      publisher: (b.publishers || []).map((p) => p.name).filter(Boolean).join(', '),
      year: anno(b.publish_date),
      pages: b.number_of_pages || null
    };
    let copertine = [];
    const e = await prendi('https://openlibrary.org/isbn/' + isbn + '.json', 'openlibrary').catch(() => null);
    if (e) {
      campi.format = e.physical_format || '';
      campi.language = e.languages && e.languages[0] ? lingua(e.languages[0].key.split('/').pop()) : '';
      campi.edition = e.edition_name || '';
      copertine = (e.covers || []).filter((n) => n > 0);
    }
    return { fonte: 'Open Library', link: (b.url || ('https://openlibrary.org/isbn/' + isbn)).replace(/^http:/, 'https:'), campi, copertine: copertine.map((id) => urlCopertinaOL(id, 'L')) };
  }

  // ---------- BnF ----------
  // Legge una notizia bibliografica BnF (formato Dublin Core).
  function notiziaBnf(nodo) {
    const dc = (tag) => Array.from(nodo.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', tag)).map((n) => n.textContent.trim());
    const titoli = dc('title');
    if (!titoli.length) return null;
    const creatori = dc('creator');
    const autori = creatori.filter((c) => /auteur|autrice/i.test(c));
    const formato = dc('format').join(' ; ');
    const pagine = formato.match(/(\d+)\s*(?:p\.|pages)/);
    const altezza = formato.match(/(\d+(?:[.,]\d+)?)\s*cm/);
    const identificatori = dc('identifier');
    const ark = identificatori.find((x) => x.startsWith('http'));
    let isbn13 = null;
    identificatori.filter((x) => /isbn/i.test(x)).some((x) => {
      const m = x.replace(/isbn/ig, '').replace(/[\s-]/g, '').match(/(97[89]\d{10}|\d{9}[\dXx])/);
      if (m) isbn13 = m[1].length === 13 ? m[1] : isbn13da10(m[1].toUpperCase());
      return !!m;
    });
    return {
      fonte: 'BnF',
      link: ark || 'https://catalogue.bnf.fr',
      isbn13,
      codice: isbn13,
      miniatura: null,
      campi: {
        title: titoli[0].split(' / ')[0].trim(),
        creators: (autori.length ? autori : creatori).map(nomeBnf).join('\n'),
        publisher: dc('publisher').map((p) => p.replace(/\s*\([^)]*\)\s*$/, '')).join(', '),
        year: anno(dc('date')[0]),
        pages: pagine ? Number(pagine[1]) : null,
        language: lingua(dc('language')[0]),
        height_cm: altezza ? Number(altezza[1].replace(',', '.')) : null
      },
      copertine: []
    };
  }

  async function interrogaBnf(query, quanti) {
    const xml = await prendi('https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=' +
      encodeURIComponent(query) + '&recordSchema=dublincore&maximumRecords=' + quanti, 'bnf', true);
    if (!xml) return [];
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return Array.from(doc.getElementsByTagNameNS('http://www.loc.gov/zing/srw/', 'record')).map(notiziaBnf).filter(Boolean);
  }

  async function bnfUno(codice) {
    return (await interrogaBnf('bib.isbn all "' + codice + '"', 1))[0] || null;
  }

  async function bnf(isbn) {
    const r = await bnfUno(isbn);
    if (r) return r;
    const dieci = isbn10da13(isbn);
    return dieci ? bnfUno(dieci) : null;
  }

  // Cerca un libro su tutte le fonti. Restituisce { risultati: [...], errori: [...] }.
  async function cerca(o) {
    const codiciLibro = codici(o);
    if (!codiciLibro.length) return { risultati: [], errori: [], senzaCodice: true };
    const chiave = codiciLibro.join(',');
    if (memoria.has(chiave)) return memoria.get(chiave);
    const risultati = [];
    const errori = [];
    const prova = async (nome, f) => {
      for (const c of codiciLibro) {
        try {
          const r = await f(c);
          if (r) { Object.assign(r.campi, campiCodice(c)); risultati.push(r); return; }
        } catch (e) { errori.push(nome + ': ' + (e.message || e)); return; }
      }
    };
    await Promise.all([prova('Open Library', openLibrary), prova('BnF', bnf)]);
    const esito = { risultati, errori };
    if (!errori.length) memoria.set(chiave, esito);
    return esito;
  }

  // ---------- ricerca per titolo e autore (per libri senza codice, o per trovarlo) ----------
  const PAROLE_GENERICHE = new Set(['editions', 'edition', 'editeur', 'editore', 'edizioni', 'verlag', 'press', 'publishing', 'publishers',
    'books', 'libri', 'casa', 'the', 'and', 'les', 'des', 'del', 'della', 'inc', 'ltd', 'gmbh', 'spa', 'srl', 'sa']);
  const parole = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/).filter((p) => p.length > 1);
  const senzaVirgolette = (s) => String(s || '').replace(/"/g, ' ').trim();

  function cognome(autori) {
    const a = String(autori || '').split('\n')[0].trim();
    if (!a) return '';
    if (a.includes(',')) return a.split(',')[0].trim();
    const p = a.split(/\s+/);
    return p[p.length - 1];
  }
  const titoloBreve = (t) => String(t || '').split(/\s*[:(\[]/)[0].trim();
  function parolaEditore(e) {
    const p = parole(e).filter((x) => !PAROLE_GENERICHE.has(x));
    return p.sort((a, b) => b.length - a.length)[0] || '';
  }

  const NOMI_LINGUE = { francais: 'french', anglais: 'english', italiano: 'italian', italien: 'italian', allemand: 'german', espagnol: 'spanish', deutsch: 'german' };
  const linguaUniforme = (s) => { const n = parole(s)[0] || ''; return NOMI_LINGUE[n] || n; };

  async function olPerTitolo(q) {
    const p = new URLSearchParams({ title: q.titolo, limit: '2', fields: 'key,title,author_name' });
    if (q.autore) p.set('author', q.autore);
    const s = await prendi('https://openlibrary.org/search.json?' + p.toString(), 'openlibrary');
    if (!s || !s.docs || !s.docs.length) return [];
    const opera = s.docs[0];
    const ed = await prendi('https://openlibrary.org' + opera.key + '/editions.json?limit=200', 'openlibrary');
    return ((ed && ed.entries) || []).map((e) => {
      const i13 = (e.isbn_13 || [])[0];
      const i10 = (e.isbn_10 || [])[0];
      const ids = (e.covers || []).filter((n) => n > 0);
      const codice = i13 ? pulisci(i13) : (i10 ? isbn13da10(pulisci(i10)) : null);
      return {
        fonte: 'Open Library',
        link: 'https://openlibrary.org' + e.key,
        isbn13: codice,
        codice,
        miniatura: ids.length ? urlCopertinaOL(ids[0], 'M') : null,
        copertine: ids.map((id) => urlCopertinaOL(id, 'L')),
        campi: {
          title: e.title || '',
          creators: (opera.author_name || []).join('\n'),
          publisher: (e.publishers || []).join(', '),
          year: anno(e.publish_date),
          pages: e.number_of_pages || null,
          format: e.physical_format || '',
          language: e.languages && e.languages[0] ? lingua(e.languages[0].key.split('/').pop()) : '',
          edition: e.edition_name || ''
        }
      };
    });
  }

  async function bnfPerTitolo(q) {
    const base = ['bib.title all "' + senzaVirgolette(q.titolo) + '"'];
    if (q.autore) base.push('bib.author all "' + senzaVirgolette(q.autore) + '"');
    base.push('bib.doctype any "a"'); // solo testi stampati
    const ed = parolaEditore(q.editore);
    if (ed) {
      const conEditore = await interrogaBnf(base.concat('bib.publisher all "' + ed + '"').join(' and '), 30);
      if (conEditore.length) return conEditore;
    }
    return interrogaBnf(base.join(' and '), 30);
  }

  // Quanto un'edizione somiglia al libro cercato (editore, anno, lingua, titolo); con ISBN vale di piu'.
  function punteggio(c, q) {
    let p = c.isbn13 ? 4 : 0;
    const pe = new Set(parole(q.editore).filter((x) => !PAROLE_GENERICHE.has(x)));
    if (pe.size && parole(c.campi.publisher).some((x) => pe.has(x))) p += 3;
    if (q.anno && c.campi.year) p += c.campi.year === q.anno ? 3 : (Math.abs(c.campi.year - q.anno) <= 2 ? 1 : 0);
    if (q.lingua && c.campi.language && linguaUniforme(q.lingua) === linguaUniforme(c.campi.language)) p += 2;
    if (parole(c.campi.title).join(' ') === parole(q.titolo).join(' ')) p += 1;
    if (c.copertine.length) p += 0.5;
    return p;
  }

  // q = { titolo, autori, editore, anno, lingua }. Restituisce { candidati: [...], errori: [...] }.
  async function cercaPerTitolo(dati) {
    const q = {
      titolo: titoloBreve(dati.titolo),
      autore: cognome(dati.autori),
      editore: dati.editore || '',
      anno: dati.anno || null,
      lingua: dati.lingua || ''
    };
    if (!q.titolo) return { candidati: [], errori: ['Serve almeno il titolo.'] };
    const errori = [];
    const elenchi = await Promise.all([
      olPerTitolo(q).catch((e) => { errori.push('Open Library: ' + (e.message || e)); return []; }),
      bnfPerTitolo(q).catch((e) => { errori.push('BnF: ' + (e.message || e)); return []; })
    ]);
    // Unisce le stesse edizioni (stesso ISBN) trovate da entrambe le fonti.
    const perIsbn = new Map();
    const tutti = [];
    elenchi.flat().forEach((c) => {
      c.fonti = [c.fonte];
      const doppio = c.isbn13 && perIsbn.get(c.isbn13);
      if (doppio) {
        if (!doppio.fonti.includes(c.fonte)) doppio.fonti.push(c.fonte);
        Object.keys(c.campi).forEach((k) => { if (doppio.campi[k] == null || doppio.campi[k] === '') doppio.campi[k] = c.campi[k]; });
        if (!doppio.copertine.length) { doppio.copertine = c.copertine; doppio.miniatura = c.miniatura; }
        return;
      }
      if (c.isbn13) perIsbn.set(c.isbn13, c);
      tutti.push(c);
    });
    tutti.forEach((c) => { c.punti = punteggio(c, q); });
    tutti.sort((a, b) => b.punti - a.punti);
    return { candidati: tutti.slice(0, 8), errori };
  }

  // Campi ISBN (10 cifre) ed EAN (13 cifre) ricavati da un ISBN-13, nel formato usato da library.json.
  function campiCodice(isbn13) {
    if (!isbn13) return {};
    return { isbn: isbn10da13(isbn13) || '', ean: isbn13 };
  }

  const urlCopertinaOL = (id, misura) => 'https://covers.openlibrary.org/b/id/' + id + '-' + (misura || 'L') + '.jpg';

  // Copertine candidate trovabili direttamente dal codice (per la griglia delle copertine).
  async function copertinePer(o) {
    return codici(o).map((c) => ({ url: 'https://covers.openlibrary.org/b/isbn/' + c + '-L.jpg?default=false', fonte: 'Open Library' }));
  }

  // Campi (ISBN, EAN) da un codice scritto o scansionato.
  function daCodice(testo) {
    const c = pulisci(testo);
    const tredici = codici({ isbn: c, ean: '' })[0] || codici({ isbn: '', ean: c })[0];
    return tredici ? campiCodice(tredici) : { ean: c };
  }

  window.Fonti = { cerca, codici, cercaPerTitolo, campiCodice, daCodice, urlCopertinaOL, pulisci, copertinePer, nomiFonti: 'Open Library e BnF' };
})();
