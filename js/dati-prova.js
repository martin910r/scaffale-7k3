// Dati INVENTATI, mostrati solo quando Dropbox non e' collegato. Stessa struttura di library.json.
window.DATI_PROVA = [
  ['Il giardino delle mappe', 'Anna Prova', 'Edizioni Esempio', 2011, 'Paperback', 21, 1.8],
  ['Viaggio al centro del cassetto', 'Bruno Finto', 'Casa Immaginaria', 1998, 'Hardcover', 24, 3.2],
  ['Grammatica dei temporali', 'Carla Inventata', 'Edizioni Esempio', 2020, 'Paperback', 19, 1.2],
  ['Ricette per la luna', 'Dario Demo\nElena Campione', 'Stampa di Prova', 2005, 'Hardcover', 28, 2.4],
  ['Atlante dei treni perduti', 'Elena Campione', 'Casa Immaginaria', 2016, 'Hardcover', 31, 2.9],
  ['Piccolo manuale del silenzio', 'Franco Fittizio', 'Stampa di Prova', 1987, 'Paperback', 18, 0.9],
  ['Le stagioni del faro', 'Giulia Modello', 'Edizioni Esempio', 2023, 'Paperback', 20, 2.1],
  ['Storia naturale delle sedie', 'Ivo Segnaposto', 'Casa Immaginaria', 2009, 'Hardcover', 26, 4.0]
].map(([title, creators, publisher, year, format, h, d], i) => ({
  id: 'prova-' + (i + 1), type: 'Book', title, creators, publisher, year, format,
  isbn: '', ean: '978000000' + String(1000 + i * 7), height_cm: h, width_cm: null, depth_cm: d, weight_g: null,
  notes: '', cover_file: null, cover_custom: false,
  gift: i === 2 ? { is_gift: true, from: 'Un amico inventato', when: '2021', original_note: '' } : null,
  loan: i === 4 ? { is_loaned: true, to: 'Persona di prova', since: '2026-11-01' } : null,
  raw: {}
}));
