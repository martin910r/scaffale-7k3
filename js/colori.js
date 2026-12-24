// Colore dei dorsi: colore dominante della copertina, calcolato nel browser dalla miniatura
// e tenuto in una cache locale (localStorage). Non viene mai scritto nei dati della libreria.
(function () {
  'use strict';

  const CHIAVE = 'libreria.colori';
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(CHIAVE) || '{}') || {}; } catch (e) { cache = {}; }
  let daSalvare = null;

  function salvaPresto() {
    if (daSalvare) return;
    daSalvare = setTimeout(() => {
      daSalvare = null;
      try { localStorage.setItem(CHIAVE, JSON.stringify(cache)); } catch (e) { /* spazio pieno: pazienza */ }
    }, 800);
  }

  const esadecimale = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

  // Colore dominante: istogramma con 8 livelli per canale, si prende il gruppo piu' numeroso e se ne fa la media.
  function dominante(img) {
    const L = 40;
    const c = document.createElement('canvas');
    c.width = L; c.height = L;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, L, L);
    const p = cx.getImageData(0, 0, L, L).data;
    const gruppi = new Map();
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] < 128) continue;
      const k = (p[i] >> 5) * 64 + (p[i + 1] >> 5) * 8 + (p[i + 2] >> 5);
      const g = gruppi.get(k) || [0, 0, 0, 0];
      g[0]++; g[1] += p[i]; g[2] += p[i + 1]; g[3] += p[i + 2];
      gruppi.set(k, g);
    }
    let meglio = null;
    gruppi.forEach((g) => { if (!meglio || g[0] > meglio[0]) meglio = g; });
    if (!meglio) return null;
    return esadecimale(Math.round(meglio[1] / meglio[0]), Math.round(meglio[2] / meglio[0]), Math.round(meglio[3] / meglio[0]));
  }

  // Luminanza relativa (0 = nero, 1 = bianco).
  function luminanza(hex) {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }

  // Aspetto del dorso: sfondo, testo e bordo. I colori quasi bianchi diventano un grigio chiaro con un bordo sottile.
  function aspetto(hex) {
    if (!hex) return { sfondo: '#e6e3dc', testo: '#161616', bordo: false };
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    const quasiBianco = Math.min(r, g, b) >= 225 && Math.max(r, g, b) - Math.min(r, g, b) <= 30;
    if (quasiBianco) return { sfondo: '#ece9e3', testo: '#161616', bordo: true };
    return { sfondo: hex, testo: luminanza(hex) > 0.35 ? '#161616' : '#ffffff', bordo: false };
  }

  // Colore gia' noto per questa copertina (la cache vale finche' il file della copertina non cambia).
  function noto(o) {
    const x = o && o.cover_file && cache[o.id];
    return x && x[0] === o.cover_file ? x[1] : null;
  }

  // Calcola il colore dalla miniatura (URL locale). Restituisce il colore o null.
  const inCorso = new Map();
  function calcola(o, url) {
    const gia = noto(o);
    if (gia) return Promise.resolve(gia);
    if (!o.cover_file || !url) return Promise.resolve(null);
    const k = o.id + '|' + o.cover_file;
    if (inCorso.has(k)) return inCorso.get(k);
    const lavoro = (async () => {
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch (e) { return null; }
      let c = null;
      try { c = dominante(img); } catch (e) { return null; }
      if (c) { cache[o.id] = [o.cover_file, c]; salvaPresto(); }
      return c;
    })().finally(() => inCorso.delete(k));
    inCorso.set(k, lavoro);
    return lavoro;
  }

  function dimentica() {
    cache = {};
    try { localStorage.removeItem(CHIAVE); } catch (e) { /* niente */ }
  }

  window.Colori = { noto, calcola, aspetto, dimentica };
})();
