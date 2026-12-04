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
        { k: 'depth_cm', l: 'Spessore (cm)', num: true },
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
    }
  };

  // Tipi mostrati nel selettore (film, videogiochi e altri arriveranno dopo).
  const ATTIVI = ['Book', 'Music'];

  window.Tipi = {
    TIPI, ATTIVI, dalRaw,
    di: (chiave) => TIPI[chiave] || TIPI.Book,
    campiDi: (o) => (TIPI[o && o.type] || TIPI.Book).campi
  };
})();
