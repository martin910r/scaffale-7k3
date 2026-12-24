// Backup: esporta tutto (library.json + tabella CSV + copertine) in un unico ZIP, e ripristina da un backup.
// Il ripristino non distrugge nulla: prima salva in Dropbox/backup/ una copia dei dati attuali,
// e le copertine vengono solo aggiunte (mai sovrascritte).
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let analisi = null; // backup letto, in attesa di conferma

  function stato(testo, tipo) {
    const el = $('bk-stato');
    el.textContent = testo || '';
    el.className = 'nota' + (tipo ? ' ' + tipo : '');
  }

  const oggi = () => window.App.oggiParigi(); // data nel fuso di Parigi (nome del file di backup)

  function scaricaFile(blob, nome) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
  }

  // Tutti i campi di tutti i tipi (una colonna per campo; nomi comuni per i campi condivisi).
  function campiTutti() {
    const NOMI = { creators: 'Autore / Artista / Regia / Sviluppatore', publisher: 'Editore / Etichetta', ean: 'EAN / Codice a barre', title: 'Titolo', year: 'Anno', format: 'Formato' };
    const visti = new Map();
    window.Tipi.ATTIVI.forEach((t) => window.Tipi.di(t).campi.forEach((c) => {
      if (!visti.has(c.k)) visti.set(c.k, { k: c.k, l: NOMI[c.k] || c.l });
    }));
    return [...visti.values()];
  }

  // Tabella CSV (separatore ";" per Excel/Numbers in italiano e francese).
  function csv(oggetti) {
    const App = window.App;
    const colonne = [
      ['id', (o) => o.id], ['tipo', (o) => o.type],
      ...campiTutti().map((c) => [c.l, (o) => (c.k === 'creators' ? App.autori(o) : App.valore(o, c.k))]),
      ['Firmato', (o) => (Object.prototype.hasOwnProperty.call(o, 'signed') ? (o.signed ? 'sì' : '') : (String((o.raw || {}).isSigned) === '1' ? 'sì' : ''))],
      ['Prestato', (o) => (o.loan && o.loan.is_loaned ? 'sì' : '')], ['Prestato a', (o) => (o.loan && o.loan.to) || ''], ['Prestato dal', (o) => (o.loan && o.loan.since) || ''],
      ['Regalo', (o) => (o.gift && o.gift.is_gift ? 'sì' : '')], ['Regalo da', (o) => (o.gift && o.gift.from) || ''], ['Regalo quando', (o) => (o.gift && o.gift.when) || ''],
      ['Copertina', (o) => o.cover_file || ''], ['Eliminato', (o) => (o.deleted ? 'sì' : '')], ['Ultima modifica', (o) => o.modified_at || '']
    ];
    const cella = (v) => {
      const s = v == null ? '' : String(v);
      return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const righe = [colonne.map((c) => cella(c[0])).join(';')]
      .concat(oggetti.map((o) => colonne.map((c) => cella(c[1](o))).join(';')));
    return '﻿' + righe.join('\r\n');
  }

  // ---------- esporta ----------
  async function esportaTutto() {
    const db = window.Dropbox;
    const b = $('bk-esporta');
    b.disabled = true;
    try {
      stato('1/3 · Salvo le modifiche in sospeso e leggo i dati da Dropbox…');
      await window.Archivio.salva();
      const lib = await db.leggiJSON('/library.json');
      if (!lib) throw new Error('library.json non trovato in Dropbox');
      stato('2/3 · Scarico tutte le copertine da Dropbox (circa 50 MB, può richiedere qualche minuto)…');
      const zipCopertine = await db.scaricaCartellaZip('/covers');
      stato('3/3 · Preparo il file di backup…');
      const voci = await window.Zip.leggi(zipCopertine);
      const enc = new TextEncoder();
      const file = [
        { nome: 'library.json', dati: enc.encode(JSON.stringify(lib.dati, null, 1)) },
        { nome: 'library.csv', dati: enc.encode(csv(lib.dati)) }
      ];
      for (const v of voci) {
        const nome = v.nome.split('/').pop();
        if (/\.(jpe?g|png)$/i.test(nome)) file.push({ nome: 'covers/' + nome, dati: await v.leggi() });
      }
      scaricaFile(window.Zip.crea(file), 'libreria-backup-' + oggi() + '.zip');
      stato('Backup pronto: ' + lib.dati.length + ' oggetti e ' + (file.length - 2) + ' copertine. Il file è nella cartella Download.', 'ok');
    } catch (e) {
      console.error(e);
      stato('Backup non riuscito: ' + (e.message || e), 'errore');
    }
    b.disabled = false;
  }

  function esportaCsv() {
    scaricaFile(new Blob([csv(window.Archivio.oggetti())], { type: 'text/csv;charset=utf-8' }), 'libreria-' + oggi() + '.csv');
    stato('Tabella CSV scaricata (dati di questo dispositivo, senza copertine).', 'ok');
  }

  // ---------- ripristina ----------
  async function analizza(e) {
    const f = e.target.files[0];
    analisi = null;
    $('bk-ripristino').innerHTML = '';
    if (!f) return;
    try {
      stato('Leggo il backup…');
      let dati = null;
      const copertine = [];
      if (/\.json$/i.test(f.name)) {
        dati = JSON.parse(await f.text());
      } else {
        const voci = await window.Zip.leggi(f);
        const vj = voci.find((v) => v.nome.split('/').pop() === 'library.json');
        if (!vj) throw new Error('nel file ZIP non c\'è library.json');
        dati = JSON.parse(new TextDecoder().decode(await vj.leggi()));
        voci.forEach((v) => { if (/(^|\/)covers\/[^/]+\.(jpe?g|png)$/i.test(v.nome)) copertine.push(v); });
      }
      if (!Array.isArray(dati) || !dati.every((o) => o && o.id && o.type)) throw new Error('il file non contiene una libreria valida');
      analisi = { dati, copertine };
      const libri = dati.filter((o) => o.type === 'Book' && !o.deleted).length; // solo per il riepilogo
      const ora = window.Archivio.oggetti().length;
      $('bk-ripristino').innerHTML =
        `<p>Nel backup: <b>${dati.length}</b> oggetti (${libri} libri) e <b>${copertine.length}</b> copertine. In Dropbox ora: <b>${ora}</b> oggetti.</p>` +
        '<div class="row"><button type="button" id="bk-dati">Ripristina i dati del backup</button>' +
        (copertine.length ? '<button type="button" id="bk-cop">Aggiungi le copertine mancanti</button>' : '') + '</div>' +
        '<p class="nota">"Ripristina i dati" sostituisce library.json con quello del backup; prima ne salvo una copia in Dropbox/…/backup/. ' +
        '"Aggiungi le copertine mancanti" carica solo le immagini che in Dropbox non ci sono: non sovrascrive nulla.</p>';
      $('bk-dati').onclick = ripristinaDati;
      if ($('bk-cop')) $('bk-cop').onclick = ripristinaCopertine;
      stato('');
    } catch (x) {
      console.error(x);
      stato('Backup non leggibile: ' + (x.message || x), 'errore');
    }
  }

  async function ripristinaDati() {
    const db = window.Dropbox;
    const A = window.Archivio;
    if (!analisi) return;
    if (A.inAttesa()) { stato('Aspetta che le ultime modifiche siano salvate, poi riprova.', 'errore'); return; }
    if (!confirm('Sostituire i dati attuali con quelli del backup (' + analisi.dati.length + ' oggetti)?\nUna copia dei dati attuali verrà salvata prima in Dropbox, nella cartella "backup".')) return;
    try {
      stato('Salvo una copia dei dati attuali…');
      const attuale = await db.leggiJSON('/library.json');
      if (attuale) {
        const copia = '/backup/library-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
        await db.carica(copia, new Blob([JSON.stringify(attuale.dati)], { type: 'application/json' }), null);
      }
      stato('Ripristino i dati…');
      await db.scriviJSON('/library.json', analisi.dati, attuale ? attuale.rev : null);
      await A.carica();
      window.App.render();
      stato('Dati ripristinati. La copia dei dati precedenti è in Dropbox, nella cartella "backup" dell\'app.', 'ok');
    } catch (e) {
      console.error(e);
      stato('Ripristino non riuscito: ' + (e.message || e) + '. I dati in Dropbox non sono stati cambiati se l\'errore è avvenuto prima del ripristino.', 'errore');
    }
  }

  async function ripristinaCopertine() {
    const db = window.Dropbox;
    if (!analisi) return;
    try {
      stato('Controllo quali copertine mancano in Dropbox…');
      const presenti = new Set((await db.elencaCartella('/covers')).map((v) => v.name.toLowerCase()));
      const mancanti = analisi.copertine.filter((v) => !presenti.has(v.nome.split('/').pop().toLowerCase()));
      if (!mancanti.length) { stato('Tutte le copertine del backup sono già in Dropbox.', 'ok'); return; }
      let n = 0;
      for (const v of mancanti) {
        stato('Carico le copertine mancanti: ' + (++n) + ' di ' + mancanti.length + '…');
        try {
          await db.carica('/covers/' + v.nome.split('/').pop(), new Blob([await v.leggi()], { type: 'image/jpeg' }), null);
        } catch (e) {
          if (!db.eConflitto(e)) throw e; // gia' presente: non si sovrascrive
        }
      }
      stato(mancanti.length + ' copertine aggiunte in Dropbox.', 'ok');
      window.App.render();
    } catch (e) {
      console.error(e);
      stato('Copertine non ripristinate: ' + (e.message || e), 'errore');
    }
  }

  function apri() {
    const online = window.App.modificabile();
    $('bk-corpo').innerHTML =
      '<h2>Backup</h2>' +
      '<h3>Esporta</h3>' +
      '<p class="nota">Un unico file ZIP con i dati (library.json), una tabella da aprire con Excel o Numbers (library.csv) e tutte le copertine. Conservalo fuori da Dropbox, per esempio sul Mac o su un disco esterno.</p>' +
      `<div class="row"><button type="button" id="bk-esporta" class="primario"${online ? '' : ' disabled'}>Scarica backup completo (ZIP)</button>` +
      '<button type="button" id="bk-csv">Solo tabella CSV</button></div>' +
      '<h3>Ripristina</h3>' +
      '<p class="nota">Scegli un file di backup (.zip, oppure library.json). Prima di cambiare qualcosa ti mostro cosa contiene.</p>' +
      `<label class="bottone${online ? '' : ' disabilitato'}">Scegli il file di backup<input type="file" id="bk-file" accept=".zip,.json,application/zip,application/json" hidden${online ? '' : ' disabled'}></label>` +
      '<div id="bk-ripristino"></div>' +
      '<p id="bk-stato" class="nota" role="status"></p>' +
      (online ? '' : '<p class="nota errore">Per il backup completo e il ripristino servono Dropbox collegato e la connessione.</p>');
    $('bk-esporta').onclick = esportaTutto;
    $('bk-csv').onclick = esportaCsv;
    $('bk-file').onchange = analizza;
    analisi = null;
    $('backup').showModal();
  }

  $('bk-chiudi').onclick = () => $('backup').close();
  window.Backup = { apri };
})();
