// Aggiunta di un libro: a mano, con il codice a barre (fotocamera), con la foto della copertina
// (anche da inviare a Google Lens) e completamento dei dati online con fonte.
// Senza rete: si compilano tutti i campi (anche la foto) e il libro va IN CODA sul dispositivo;
// quando torna la rete si riapre gia' compilato, si completa online e si conferma.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let bozza = null;
  let pannello = null;
  let scelta = null;
  let flusso = null;
  let inScansione = false;
  let foto = null;
  let voceCoda = null; // libro ripreso dalla coda (id della voce)

  // ---------- coda dei libri preparati senza rete ----------
  // Dati in localStorage; le foto (troppo grandi per localStorage) nella cache 'libreria-coda'.
  const CHIAVE_CODA = 'libreria.coda';
  const CACHE_CODA = 'libreria-coda';

  function coda() {
    let c = [];
    try { c = JSON.parse(localStorage.getItem(CHIAVE_CODA)) || []; } catch (e) { c = []; }
    // Voci della versione precedente (solo codice): convertite.
    return c.map((x) => (x.id ? x : { id: 'c' + x.codice, quando: x.quando, etichetta: x.codice, bozza: { ean: x.codice }, foto: false }));
  }
  function salvaCoda(c) { localStorage.setItem(CHIAVE_CODA, JSON.stringify(c)); if (window.App) window.App.render(); }

  async function togliDaCoda(id) {
    salvaCoda(coda().filter((x) => x.id !== id));
    if ('caches' in window) { const ca = await caches.open(CACHE_CODA); await ca.delete('coda/' + id + '.jpg'); }
  }

  async function fotoInCoda(id) {
    if (!('caches' in window)) return null;
    const r = await (await caches.open(CACHE_CODA)).match('coda/' + id + '.jpg');
    return r ? r.blob() : null;
  }

  // Fonti e campi dipendono dal tipo (libro, disco...).
  const tipoB = () => window.Tipi.di(window.Tipi.chiaveDi(bozza));
  const F = () => tipoB().fonti();
  const campi = () => window.Tipi.campiDi(bozza);

  function nuovaBozza(tipo) {
    const b = {
      id: '', type: tipo || 'Book', title: '', creators: '', publisher: '', isbn: '', ean: '',
      height_cm: null, width_cm: null, depth_cm: null, weight_g: null,
      notes: '', signed: false, cover_file: null, cover_custom: false, gift: null, loan: null, raw: {}, fonti: {}
    };
    window.Tipi.campiDi(b).forEach((c) => { if (!(c.k in b)) b[c.k] = c.num ? null : ''; });
    return b;
  }

  function messaggio(t, tipo) {
    const el = $('ag-msg');
    if (!el) return;
    el.textContent = t || '';
    el.className = 'nota' + (tipo ? ' ' + tipo : '');
  }

  // ---------- modulo <-> bozza ----------
  function leggiModulo() {
    campi().forEach((c) => {
      const el = $('ag_' + c.k);
      if (!el) return;
      let v = el.value.trim();
      if (c.k === 'creators') v = v.split('\n').map((s) => s.trim()).filter(Boolean).join('\n');
      if (c.num) { const n = Number(v.replace(',', '.')); v = v === '' || !Number.isFinite(n) ? null : n; }
      if (bozza[c.k] !== v && !(v === '' && bozza[c.k] == null)) {
        if (bozza.fonti[c.k] && String(bozza[c.k]) !== String(v)) delete bozza.fonti[c.k]; // riscritto a mano
        bozza[c.k] = v;
      }
    });
    const f = $('ag-firmato');
    if (f) bozza.signed = f.checked;
  }

  function scriviModulo() {
    const { esc } = window.App;
    campi().forEach((c) => {
      $('ag_' + c.k).value = bozza[c.k] == null ? '' : String(bozza[c.k]);
      $('ag_f_' + c.k).innerHTML = bozza.fonti[c.k] ? `<span class="fonte">da ${esc(bozza.fonti[c.k])}</span>` : '';
    });
    $('ag-firmato').checked = !!bozza.signed;
  }

  // Il codice scritto o scansionato riempie ISBN (10 cifre) ed EAN (13 cifre).
  function usaCodice(testo) {
    if (!String(testo || '').replace(/\D/g, '')) return;
    Object.assign(bozza, F().daCodice(testo));
    scriviModulo();
    controllaDoppione();
    if (scelta && navigator.onLine) scelta.cercaOnline();
  }

  function controllaDoppione() {
    const { esc } = window.App;
    const f = F();
    const miei = f.codici(bozza);
    const el = $('ag-doppione');
    const gia = miei.length ? window.Archivio.oggetti().find((o) => window.Tipi.chiaveDi(o) === window.Tipi.chiaveDi(bozza) && !o.deleted && f.codici(o).some((x) => miei.includes(x))) : null;
    el.innerHTML = gia ? `Attenzione: questo codice è già nella tua libreria: <b>${esc(gia.title)}</b> <button type="button" id="ag-apri">Apri</button>` : '';
    el.hidden = !gia;
    if (gia) $('ag-apri').onclick = () => { chiudi(); window.App.apri(gia.id); };
    return gia;
  }

  // ---------- fotocamera: codice a barre ----------
  function fermaScansione() {
    inScansione = false;
    if (flusso) { flusso.getTracks().forEach((t) => t.stop()); flusso = null; }
    const v = $('ag-video');
    if (v) { v.srcObject = null; v.hidden = true; }
    const b = $('ag-scansiona');
    if (b) b.textContent = 'Scansiona codice a barre';
  }

  async function scansiona() {
    if (inScansione) { fermaScansione(); return; }
    if (!('BarcodeDetector' in window)) {
      messaggio('La lettura del codice a barre non è disponibile in questo browser (sul telefono funziona con Chrome). Scrivi il codice a mano.', 'errore');
      return;
    }
    try {
      const formati = await window.BarcodeDetector.getSupportedFormats();
      const voluti = ['ean_13', 'ean_8', 'upc_a', 'upc_e'].filter((f) => formati.includes(f));
      const rilevatore = new window.BarcodeDetector({ formats: voluti.length ? voluti : undefined });
      flusso = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const v = $('ag-video');
      v.srcObject = flusso;
      v.hidden = false;
      await v.play();
      inScansione = true;
      $('ag-scansiona').textContent = 'Ferma fotocamera';
      messaggio('Inquadra il codice a barre sul retro…');
      const giro = async () => {
        if (!inScansione) return;
        try {
          const r = await rilevatore.detect(v);
          if (r.length) {
            const codice = r[0].rawValue;
            fermaScansione();
            if (navigator.vibrate) navigator.vibrate(80);
            $('ag-codice').value = codice;
            usaCodice(codice);
            if (!navigator.onLine) { messaggio('Codice letto: ' + codice + '. Completa gli altri campi se vuoi, poi premi "Salva in coda".', 'ok'); return; }
            messaggio('Codice letto: ' + codice + '. Cerco i dati online…', 'ok');
            if (!controllaDoppione()) cercaOnline();
            return;
          }
        } catch (e) { /* fotogramma non leggibile: riprova */ }
        setTimeout(giro, 200);
      };
      giro();
    } catch (e) {
      fermaScansione();
      messaggio('Fotocamera non disponibile (' + (e.message || e.name) + '). Controlla di aver dato il permesso alla fotocamera.', 'errore');
    }
  }

  // ---------- foto della copertina e Google Lens ----------
  async function fotoScelta(e) {
    const f = e.target.files[0];
    if (!f) return;
    foto = f;
    try {
      await scelta.aggiungiImmagine(f, 'Foto dal telefono');
      $('ag-lens').hidden = !navigator.onLine;
      messaggio(navigator.onLine
        ? 'Foto aggiunta alle copertine. Puoi usarla come copertina, o inviarla a Google Lens per riconoscerlo.'
        : 'Foto aggiunta: verrà salvata in coda insieme ai dati.');
    } catch (x) { messaggio('Foto non leggibile.', 'errore'); }
  }

  async function googleLens() {
    if (!foto) return;
    const file = foto instanceof File ? foto : new File([foto], 'copertina.jpg', { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        messaggio('Nel menu di condivisione scegli "Google Lens" (o "Google"). Quando hai trovato titolo e autore, scrivili qui e premi "Cerca online".');
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    window.open('https://lens.google.com/', '_blank', 'noopener');
    messaggio('Si è aperto Google Lens: carica lì la foto. Quando hai trovato titolo e autore, scrivili qui e premi "Cerca online".');
  }

  // ---------- ricerca online ----------
  function cercaOnline() {
    leggiModulo();
    if (!navigator.onLine) { messaggio('Sei offline: la ricerca online sarà possibile quando torna la rete.', 'errore'); return; }
    const codice = $('ag-codice').value.trim();
    if (codice && !F().codici(bozza).length) usaCodice(codice);
    if (!F().codici(bozza).length && !bozza.title) {
      messaggio('Scrivi il codice oppure almeno il titolo, poi premi "Cerca online".', 'errore');
      return;
    }
    messaggio('');
    pannello.avvia();
  }

  // ---------- salvataggio ----------
  // Senza rete: il libro (con l'eventuale foto) va in coda su questo dispositivo.
  async function salvaInCoda() {
    leggiModulo();
    const codice = $('ag-codice').value.trim();
    if (codice && !F().codici(bozza).length && !bozza.ean) usaCodice(codice);
    if (!bozza.title && !bozza.isbn && !bozza.ean) { messaggio('Scrivi almeno il titolo o il codice.', 'errore'); return; }
    const id = voceCoda || ('q' + Date.now());
    const cop = scelta.scelta();
    let conFoto = false;
    if (cop && cop.blob && 'caches' in window) {
      const ca = await caches.open(CACHE_CODA);
      await ca.put('coda/' + id + '.jpg', new Response(cop.blob, { headers: { 'Content-Type': 'image/jpeg' } }));
      conFoto = true;
    }
    const voce = { id, quando: new Date().toISOString(), etichetta: bozza.title || bozza.ean || bozza.isbn, bozza: JSON.parse(JSON.stringify(bozza)), foto: conFoto };
    salvaCoda(coda().filter((x) => x.id !== id).concat(voce));
    chiudi();
    window.App.messaggio('"' + voce.etichetta + '" salvato in coda: lo completerai quando torna la rete.', 'ok');
  }

  async function salva() {
    const App = window.App;
    leggiModulo();
    if (!navigator.onLine) { await salvaInCoda(); return; }
    if (!App.modificabile()) { messaggio('Per aggiungere serve Dropbox collegato.', 'errore'); return; }
    if (!bozza.title) { messaggio('Il titolo è obbligatorio.', 'errore'); $('ag_title').focus(); return; }
    if (controllaDoppione() && !confirm('Questo codice è già nella libreria. Aggiungere comunque un altro esemplare?')) return;
    const n = App.norm;
    const stesso = window.Archivio.oggetti().find((o) => window.Tipi.chiaveDi(o) === window.Tipi.chiaveDi(bozza) && !o.deleted && n(o.title) === n(bozza.title) && n(App.autori(o)) === n(bozza.creators.split('\n').join(', ')));
    if (stesso && !confirm('Esiste già "' + stesso.title + '" dello stesso autore. Aggiungere comunque?')) return;

    const bottone = $('ag-salva');
    bottone.disabled = true;
    try {
      const nuovo = JSON.parse(JSON.stringify(bozza));
      nuovo.id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())).toUpperCase();
      const cop = scelta.scelta();
      if (cop) {
        messaggio('Carico la copertina in Dropbox…');
        let blob = cop.blob;
        if (!blob) {
          const r = await fetch(cop.url);
          if (!r.ok) throw new Error('copertina non scaricabile');
          blob = await r.blob();
        }
        const j = await window.SceltaCopertine.inJpeg(blob, false);
        nuovo.cover_file = 'covers/' + nuovo.id + '.jpg';
        await window.Dropbox.carica('/' + nuovo.cover_file, j.blob, null);
        nuovo.cover_source = cop.fonte;
        nuovo.cover_custom = !['Open Library', 'Cover Art Archive'].includes(cop.fonte);
      }
      const o = window.Archivio.aggiungi(nuovo);
      if (voceCoda) await togliDaCoda(voceCoda);
      chiudi();
      App.render();
      App.apri(o.id);
      if (o.cover_file) window.Copertine.aggiornaUna(o, App.copertinaPronta);
    } catch (e) {
      console.error(e);
      messaggio('Libro non aggiunto: ' + (e.message || e), 'errore');
    }
    bottone.disabled = false;
  }

  // ---------- apertura / chiusura ----------
  function chiudi() {
    fermaScansione();
    if ($('aggiungi').open) $('aggiungi').close();
  }

  function elencoCoda() {
    const { esc } = window.App;
    const el = $('ag-coda');
    const c = coda();
    el.innerHTML = c.length && !navigator.onLine
      ? '<h3>Già in coda su questo dispositivo</h3>' + c.map((x) => `<div class="prop"><span>${esc(x.etichetta)}${x.foto ? ' · con foto' : ''}</span>` +
          `<button type="button" data-togli="${esc(x.id)}">Togli</button></div>`).join('')
      : '';
    el.querySelectorAll('[data-togli]').forEach((b) => {
      b.onclick = async () => { if (confirm('Togliere dalla coda?')) { await togliDaCoda(b.dataset.togli); elencoCoda(); } };
    });
  }

  // idCoda: se indicato, riapre un libro preparato offline.
  async function apri(idCoda) {
    const { esc } = window.App;
    const online = navigator.onLine;
    foto = null;
    const voce = idCoda ? coda().find((x) => x.id === idCoda) : null;
    bozza = nuovaBozza(voce ? (voce.bozza.type || 'Book') : window.App.tipo());
    const CAMPI = campi();
    const t = tipoB();
    voceCoda = voce ? voce.id : null;
    if (voce) Object.assign(bozza, voce.bozza, { fonti: Object.assign({}, voce.bozza.fonti) });

    $('ag-corpo').innerHTML =
      `<h2>${voce ? 'Completa e aggiungi' : 'Aggiungi ' + esc(t.articolo)}</h2>` +
      (online ? '' : '<p class="nota errore">Sei offline: compila quello che vuoi e premi "Salva in coda". Quando torna la rete lo ritroverai in alto, da completare e confermare.</p>') +
      (voce ? `<p class="nota">Preparato offline il ${esc(new Date(voce.quando).toLocaleString('it-IT'))}.</p>` : '') +
      `<div class="row" style="margin-top:0"><input id="ag-codice" placeholder="${bozza.type === 'Book' ? 'ISBN / codice a barre' : 'Codice a barre'}" inputmode="numeric" autocomplete="off">` +
      '<button type="button" id="ag-scansiona">Scansiona codice a barre</button></div>' +
      '<video id="ag-video" hidden playsinline muted></video>' +
      '<p id="ag-doppione" class="nota errore" hidden></p>' +
      '<div class="row"><label class="bottone">Foto della copertina<input type="file" id="ag-foto" accept="image/*" capture="environment" hidden></label>' +
      '<button type="button" id="ag-lens" hidden>Cerca con Google Lens</button>' +
      (online ? '<button type="button" id="ag-cerca" class="primario">Cerca online</button>' : '') + '</div>' +
      '<p id="ag-msg" class="nota" role="status"></p>' +
      '<div id="ag-online"></div>' +
      '<div class="fl">' + CAMPI.map((c) => `<label for="ag_${c.k}">${esc(c.l)}</label><div>` +
        (c.area ? `<textarea id="ag_${c.k}" rows="${c.lungo ? 8 : 2}"${c.aiuto ? ` placeholder="${esc(c.aiuto)}"` : ''}></textarea>`
          : `<input id="ag_${c.k}"${c.num ? ' inputmode="decimal"' : ''}>`) + `<span id="ag_f_${c.k}"></span></div>`).join('') + '</div>' +
      '<label class="chk"><input type="checkbox" id="ag-firmato"> Firmato</label>' +
      '<div id="ag-cop"></div>' +
      '<div id="ag-coda"></div>' +
      `<div class="azioni-fisse"><button type="button" id="ag-salva" class="primario">${online ? 'Aggiungi alla libreria' : 'Salva in coda'}</button>` +
      (voce ? '<button type="button" id="ag-scarta">Togli dalla coda</button>' : '') + '</div>';

    pannello = window.PannelloOnline.crea({
      record: () => bozza,
      applica: (cambi) => { Object.assign(bozza, cambi); scriviModulo(); controllaDoppione(); if (scelta) scelta.cercaOnline(); },
      copertineTrovate: (urls, fonte) => scelta.aggiungiUrl(urls, fonte)
    });
    pannello.monta($('ag-online'));
    scelta = window.SceltaCopertine.crea({
      dati: () => { leggiModulo(); return { titolo: bozza.title, autori: bozza.creators, codici: F().codici(bozza), amazon: tipoB().amazon }; },
      cercaCopertine: () => F().copertinePer(bozza),
      attuale: null,
      senzaConferma: true,
      conferma: async () => {}
    });
    scelta.monta($('ag-cop'));
    scriviModulo();
    if (online) scelta.prepara(); else scelta.monta($('ag-cop'));

    $('ag-codice').value = bozza.ean || bozza.isbn || '';
    $('ag-codice').onchange = () => usaCodice($('ag-codice').value);
    $('ag-codice').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); usaCodice($('ag-codice').value); if (navigator.onLine) cercaOnline(); } };
    $('ag-scansiona').onclick = scansiona;
    $('ag-foto').onchange = fotoScelta;
    $('ag-lens').onclick = googleLens;
    if ($('ag-cerca')) $('ag-cerca').onclick = cercaOnline;
    $('ag-salva').onclick = salva;
    if ($('ag-scarta')) $('ag-scarta').onclick = async () => {
      if (!confirm('Togliere dalla coda senza aggiungerlo alla libreria?')) return;
      await togliDaCoda(voceCoda);
      chiudi();
    };
    $('aggiungi').querySelectorAll('.fl input, .fl textarea').forEach((x) => { x.onchange = leggiModulo; });
    elencoCoda();
    $('aggiungi').showModal();

    if (voce) {
      if (voce.foto) {
        const b = await fotoInCoda(voce.id);
        if (b) { foto = b; await scelta.aggiungiImmagine(b, 'Foto dal telefono'); $('ag-lens').hidden = !online; }
      }
      if (online) {
        controllaDoppione();
        messaggio('Cerco online i dati mancanti: non cambio nulla di quello che hai scritto senza il tuo clic.');
        if (F().codici(bozza).length || bozza.title) pannello.avvia();
      }
    }
  }

  $('ag-chiudi').onclick = chiudi;
  $('aggiungi').addEventListener('close', fermaScansione);
  window.Aggiungi = { apri, coda, togliDaCoda };
})();
