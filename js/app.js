// Scheletro dell'app: mostra i dati di prova come scaffale o lista, con ricerca.
(function () {
  'use strict';

  const oggetti = (window.DATI_PROVA || []).slice();
  const elCerca = document.getElementById('cerca');
  const elScaffale = document.getElementById('scaffale');
  const elLista = document.getElementById('lista');
  const elCorpoLista = elLista.querySelector('tbody');
  const elConteggio = document.getElementById('conteggio');
  const btnScaffale = document.getElementById('vista-scaffale');
  const btnLista = document.getElementById('vista-lista');
  let vista = 'scaffale';

  // Colore stabile ricavato dal titolo, per le copertine segnaposto.
  function colore(testo) {
    let h = 0;
    for (const c of testo) h = (h * 31 + c.codePointAt(0)) % 360;
    return 'hsl(' + h + ' 35% 38%)';
  }

  function normalizza(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  function filtrati() {
    const q = normalizza(elCerca.value.trim());
    const elenco = q
      ? oggetti.filter((o) => [o.titolo, o.autore, o.editore, o.isbn].some((v) => normalizza(v).includes(q)))
      : oggetti.slice();
    return elenco.sort((a, b) => a.titolo.localeCompare(b.titolo, 'it'));
  }

  function cella(testo) {
    const td = document.createElement('td');
    td.textContent = testo == null ? '' : String(testo);
    return td;
  }

  function disegna() {
    const elenco = filtrati();
    elConteggio.textContent = elenco.length + (elenco.length === 1 ? ' libro' : ' libri');

    elScaffale.replaceChildren(...elenco.map((o) => {
      const copertina = document.createElement('div');
      copertina.className = 'copertina';
      copertina.style.background = colore(o.titolo);
      const t = document.createElement('strong');
      t.textContent = o.titolo;
      const a = document.createElement('span');
      a.textContent = o.autore;
      copertina.append(t, a);
      return copertina;
    }));

    elCorpoLista.replaceChildren(...elenco.map((o) => {
      const tr = document.createElement('tr');
      tr.append(cella(o.titolo), cella(o.autore), cella(o.editore), cella(o.anno), cella(o.isbn));
      return tr;
    }));

    elScaffale.hidden = vista !== 'scaffale';
    elLista.hidden = vista !== 'lista';
    btnScaffale.classList.toggle('attivo', vista === 'scaffale');
    btnLista.classList.toggle('attivo', vista === 'lista');
  }

  elCerca.addEventListener('input', disegna);
  btnScaffale.addEventListener('click', () => { vista = 'scaffale'; disegna(); });
  btnLista.addEventListener('click', () => { vista = 'lista'; disegna(); });

  // Avviso offline
  const elRete = document.getElementById('stato-rete');
  function aggiornaRete() { elRete.hidden = navigator.onLine; }
  window.addEventListener('online', aggiornaRete);
  window.addEventListener('offline', aggiornaRete);
  aggiornaRete();

  // Service worker (funziona solo su https o su localhost)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { scope: './' }).catch((e) => console.warn('Service worker non registrato:', e));
  }

  disegna();
})();
