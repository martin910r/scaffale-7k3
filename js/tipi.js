// Tipi di oggetti della collezione: campi, nomi, fonti online e forma del 3D.
// I campi non ancora "normalizzati" si leggono dai dati originali dell'export (raw) finche' non vengono
// modificati: la modifica si salva in una chiave a parte, raw resta intatto.
(function () {
  'use strict';

  const righe = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);

  // Valori ricavati dall'export originale di Delicious Library.
  function dalRaw(o, k) {
    const r = o.raw || {};
    switch (k) {
      case 'year': { const m = String(r.publishDate || '').match(/^(\d{4})/); return m ? Number(m[1]) : null; }
      case 'pages': { const n = parseInt(r.pages, 10); return n > 0 ? n : null; }
      case 'format': return r.formatSingularString || '';
      case 'language': {
        const L = righe(r.languagesCompositeString);
        if (!L.length) return '';
        return (L.find((x) => x.includes('(Published)')) || L[0]).replace(/\s*\([^)]*\)\s*$/, '');
      }
      case 'edition': return r.editionsCompositeString || '';
      case 'genre': return righe(r.genresCompositeString).join(', ');
      case 'tracks': return r.tracksCompositeString || '';
      case 'media': { const n = parseInt(r.numberOfMedia, 10); return n > 0 ? n : null; }
      case 'actors': return righe(r.actorsCompositeString).join('\n');
      case 'minutes': { const n = parseInt(r.minutes, 10); return n > 0 ? n : null; }
      case 'platform': return righe(r.platformsCompositeString).join(', ');
      case 'theatrical_year': { const m = String(r.theatricalDate || '').match(/^(\d{4})/); return m ? Number(m[1]) : null; }
      default: return '';
    }
  }

  const TIPI = {
    Book: {
      chiave: 'Book', nome: 'Libri', uno: 'libro', molti: 'libri', articolo: 'un libro',
      forma: 'libro', amazon: 'stripbooks',
      cerca: 'Cerca titolo, autore, editore, ISBN',
      etichettaCodice: 'ISBN',
      fonti: () => window.Fonti,
      campi: [
        { k: 'title', l: 'Titolo' },
        { k: 'creators', l: 'Autore', area: true, aiuto: 'un autore per riga' },
        { k: 'publisher', l: 'Editore' },
        { k: 'year', l: 'Anno', num: true },
        { k: 'format', l: 'Formato' },
        { k: 'language', l: 'Lingua' },
        { k: 'pages', l: 'Pagine', num: true },
        { k: 'edition', l: 'Edizione' },
        { k: 'isbn', l: 'ISBN' },
        { k: 'ean', l: 'EAN' },
        { k: 'genre', l: 'Genere' },
        { k: 'height_cm', l: 'Altezza (cm)', num: true },
        { k: 'width_cm', l: 'Larghezza (cm)', num: true },
        { k: 'depth_cm', l: 'Spessore (cm)', num: true },
        { k: 'weight_g', l: 'Peso (g)', num: true },
        { k: 'notes', l: 'Note', area: true }
      ]
    },
    Music: {
      chiave: 'Music', nome: 'Musica', uno: 'disco', molti: 'dischi', articolo: 'un disco',
      forma: 'cd', amazon: 'popular',
      cerca: 'Cerca titolo, artista, etichetta, brano, codice',
      etichettaCodice: 'Codice a barre',
      fonti: () => window.FontiMusica,
      campi: [
        { k: 'title', l: 'Titolo' },
        { k: 'creators', l: 'Artista', area: true, aiuto: 'un artista per riga' },
        { k: 'publisher', l: 'Etichetta' },
        { k: 'year', l: 'Anno', num: true },
        { k: 'format', l: 'Formato' },
        { k: 'media', l: 'Numero di dischi', num: true },
        { k: 'genre', l: 'Genere' },
        { k: 'ean', l: 'Codice a barre' },
        { k: 'tracks', l: 'Tracce', area: true, lungo: true, soloSeManca: true },
        { k: 'notes', l: 'Note', area: true }
      ]
    },
    Movie: {
      chiave: 'Movie', nome: 'Film', uno: 'film', molti: 'film', articolo: 'un film',
      forma: 'dvd', amazon: 'dvd',
      cerca: 'Cerca titolo, regista, attore, codice',
      etichettaCodice: 'Codice a barre',
      fonti: () => window.FontiWikidata.film,
      campi: [
        { k: 'title', l: 'Titolo', soloSeManca: true },
        { k: 'creators', l: 'Regia', area: true, aiuto: 'un nome per riga' },
        { k: 'actors', l: 'Attori', area: true, aiuto: 'un nome per riga', soloSeManca: true },
        { k: 'theatrical_year', l: 'Anno del film', num: true },
        { k: 'year', l: 'Anno dell\'edizione', num: true },
        { k: 'publisher', l: 'Editore / studio' },
        { k: 'format', l: 'Formato', aiuto: 'DVD, Blu-ray…' },
        { k: 'minutes', l: 'Durata (minuti)', num: true },
        { k: 'language', l: 'Lingua' },
        { k: 'genre', l: 'Genere' },
        { k: 'ean', l: 'Codice a barre' },
        { k: 'notes', l: 'Note', area: true }
      ]
    },
    VideoGame: {
      chiave: 'VideoGame', nome: 'Giochi', uno: 'gioco', molti: 'giochi', articolo: 'un gioco',
      forma: 'dvd', amazon: 'videogames',
      cerca: 'Cerca titolo, sviluppatore, piattaforma, codice',
      etichettaCodice: 'Codice a barre',
      fonti: () => window.FontiWikidata.giochi,
      campi: [
        { k: 'title', l: 'Titolo', soloSeManca: true },
        { k: 'platform', l: 'Piattaforma', soloSeManca: true },
        { k: 'creators', l: 'Sviluppatore', area: true, aiuto: 'uno per riga' },
        { k: 'publisher', l: 'Editore' },
        { k: 'year', l: 'Anno', num: true },
        { k: 'format', l: 'Formato' },
        { k: 'genre', l: 'Genere' },
        { k: 'ean', l: 'Codice a barre' },
        { k: 'notes', l: 'Note', area: true }
      ]
    },
    // Tutto cio' che non e' libro, disco, film o gioco (es. abbigliamento, giocattoli).
    Other: {
      chiave: 'Other', nome: 'Altro', uno: 'oggetto', molti: 'oggetti', articolo: 'un oggetto',
      forma: 'libro', amazon: 'aps',
      cerca: 'Cerca titolo, marca, codice',
      etichettaCodice: 'Codice a barre',
      fonti: () => NESSUNA_FONTE,
      campi: [
        { k: 'title', l: 'Nome' },
        { k: 'creators', l: 'Marca / autore', area: true },
        { k: 'publisher', l: 'Produttore' },
        { k: 'year', l: 'Anno', num: true },
        { k: 'format', l: 'Tipo' },
        { k: 'ean', l: 'Codice a barre' },
        { k: 'notes', l: 'Note', area: true }
      ]
    }
  };

  // "Altro": nessuna fonte online (resta il link a Google e la scelta manuale della copertina).
  const cifre = (s) => String(s || '').replace(/\D/g, '');
  const NESSUNA_FONTE = {
    nomiFonti: 'nessuna fonte', soloTitolo: true,
    codici: (o) => { const c = cifre(o.ean); return c.length >= 8 ? [c] : []; },
    cerca: async () => ({ risultati: [], errori: [], senzaCodice: true }),
    cercaPerTitolo: async () => ({ candidati: [], errori: ['Per questo tipo di oggetti non c\'è una fonte online: usa il link qui sotto.'] }),
    campiCodice: () => ({}), daCodice: (t) => ({ ean: cifre(t) }), copertinePer: async () => [], pulisci: cifre
  };

  // Tipi mostrati nel selettore.
  const ATTIVI = ['Book', 'Music', 'Movie', 'VideoGame', 'Other'];
  // Tipo di un oggetto: quelli senza una sezione propria (Apparel, Toy, vuoto...) vanno in "Altro".
  const chiaveDi = (o) => (o && TIPI[o.type] && o.type !== 'Other' ? o.type : 'Other');

  window.Tipi = {
    TIPI, ATTIVI, dalRaw, chiaveDi,
    di: (chiave) => TIPI[chiave] || TIPI.Other,
    campiDi: (o) => TIPI[chiaveDi(o)].campi
  };
})();
