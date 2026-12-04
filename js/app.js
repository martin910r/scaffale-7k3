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

  // ---- Dropbox ----
  const db = window.Dropbox;
  const elDbStato = document.getElementById('db-stato');
  const elDbMsg = document.getElementById('db-messaggio');
  const btnCollega = document.getElementById('db-collega');
  const btnProva = document.getElementById('db-prova');
  const btnScollega = document.getElementById('db-scollega');
  const FILE_PROVA = '/prova-collegamento.json';

  function messaggio(testo, tipo) {
    elDbMsg.textContent = testo || '';
    elDbMsg.className = 'db-messaggio' + (tipo ? ' ' + tipo : '');
  }

  function aggiornaDropbox() {
    const si = db.collegato();
    elDbStato.textContent = si ? 'Collegato a Dropbox.' : 'Dropbox non collegato.';
    btnCollega.hidden = si;
    btnProva.hidden = !si;
    btnScollega.hidden = !si;
  }

  // Cerca library.json nella cartella dell'app (per ora mostra solo quanti oggetti contiene).
  async function controllaLibreria() {
    const lib = await db.leggiJSON('/library.json');
    if (!lib) return 'Nella cartella Dropbox dell\'app non c\'è ancora library.json (lo importeremo nel prossimo passo).';
    const elenco = Array.isArray(lib.dati) ? lib.dati : (lib.dati.items || lib.dati.oggetti || []);
    return 'Trovato library.json con ' + elenco.length + ' oggetti.';
  }

  async function esegui(azione) {
    [btnCollega, btnProva, btnScollega].forEach((b) => { b.disabled = true; });
    try { await azione(); } catch (e) {
      console.error(e);
      messaggio(e.message || String(e), 'errore');
    } finally {
      [btnCollega, btnProva, btnScollega].forEach((b) => { b.disabled = false; });
      aggiornaDropbox();
    }
  }

  btnCollega.addEventListener('click', () => {
    if (!navigator.onLine) { messaggio('Serve la connessione a internet per collegarsi.', 'errore'); return; }
    esegui(() => db.avviaLogin());
  });

  // Scrive un piccolo file di prova, lo rilegge e controlla che coincida; poi verifica il controllo dei conflitti.
  btnProva.addEventListener('click', () => esegui(async () => {
    messaggio('Prova in corso…');
    const esistente = await db.leggiJSON(FILE_PROVA);
    const contenuto = { prova: 'collegamento', scritto: new Date().toISOString(), àccénti: 'è ok' };
    const scritto = await db.scriviJSON(FILE_PROVA, contenuto, esistente ? esistente.rev : null);
    const riletto = await db.leggiJSON(FILE_PROVA);
    if (!riletto || riletto.dati.scritto !== contenuto.scritto || riletto.dati.àccénti !== 'è ok') {
      throw new Error('Il file riletto non coincide con quello scritto.');
    }
    // Scrivere con un rev vecchio deve essere rifiutato (protezione da sovrascritture tra Mac e telefono).
    let conflittoRilevato = false;
    if (esistente) {
      try { await db.scriviJSON(FILE_PROVA, { prova: 'non deve essere scritto' }, esistente.rev); } catch (e) {
        if (!db.eConflitto(e)) throw e;
        conflittoRilevato = true;
      }
    }
    const info = await controllaLibreria();
    messaggio('Funziona: scrittura e rilettura riuscite (rev ' + scritto.rev + ')' +
      (esistente ? (conflittoRilevato ? ', conflitti rilevati correttamente' : ', ATTENZIONE: conflitto NON rilevato') : '') +
      '. ' + info, conflittoRilevato || !esistente ? 'ok' : 'errore');
  }));

  btnScollega.addEventListener('click', () => esegui(async () => {
    await db.scollega();
    messaggio('Scollegato. I file in Dropbox restano dove sono.');
  }));

  aggiornaDropbox();
  esegui(async () => {
    if (await db.completaLogin()) {
      messaggio('Collegato! Ora premi "Prova collegamento".', 'ok');
    }
  });
})();
