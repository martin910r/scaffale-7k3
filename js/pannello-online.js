// Pannello di ricerca online riutilizzabile (scheda di un libro e aggiunta di un libro nuovo).
// Cerca per codice (ISBN/EAN) oppure per titolo e autore; propone i dati mancanti e le correzioni,
// sempre con la fonte, e applica solo cio' che l'utente conferma.
(function () {
  'use strict';

  // opzioni:
  //   record()             -> oggetto con i valori attuali (title, creators, publisher, isbn, ean, ...)
  //   applica(cambi)       -> salva i campi scelti (cambi contiene anche "fonti")
  //   copertineTrovate(ids, fonte) -> facoltativo: id di copertine Open Library trovate
  function crea(opzioni) {
    const App = window.App;
    const { esc, norm, valore } = App;
    // Fonti e campi dipendono dal tipo dell'oggetto (libro, disco...).
    const tipoDi = () => window.Tipi.di(window.Tipi.chiaveDi(opzioni.record()));
    const fonti = () => tipoDi().fonti();
    let el = null;
    let stato = { tipo: 'vuoto' };

    function simile(a, b, c) {
      if (c.k === 'isbn' || c.k === 'ean') return String(a).replace(/[^0-9Xx]/g, '').replace(/^0+/, '') === String(b).replace(/[^0-9Xx]/g, '').replace(/^0+/, '');
      if (c.num) {
        const x = Number(a), y = Number(b);
        return c.k === 'height_cm' || c.k === 'depth_cm' ? Math.abs(x - y) < 1 : x === y;
      }
      const parole = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
      return parole(a) === parole(b);
    }
    function mostraValore(c, v) {
      if (c.k === 'creators') return String(v).split('\n').join(', ');
      if (c.lungo) {
        const r = String(v).split('\n').filter(Boolean);
        return r.length > 4 ? r.slice(0, 3).join(' / ') + ' … (' + r.length + ' righe)' : r.join(' / ');
      }
      return String(v);
    }

    function proposte(o, risultati) {
      const mancanti = [];
      const correzioni = [];
      App.campiDi(o).forEach((c) => {
        if (c.k === 'notes') return;
        const valori = [];
        risultati.forEach((r) => {
          const v = r.campi[c.k];
          if (v == null || v === '') return;
          const uguale = valori.find((x) => simile(x.valore, v, c));
          if (uguale) { if (!uguale.fonti.includes(r.fonte)) uguale.fonti.push(r.fonte); } else valori.push({ valore: v, fonti: [r.fonte] });
        });
        if (!valori.length) return;
        const attuale = valore(o, c.k);
        if (attuale == null || attuale === '') {
          valori.forEach((v, i) => mancanti.push({ c, valore: v.valore, fonti: v.fonti, primo: i === 0 }));
        } else {
          if (c.soloSeManca) return; // es. tracce: si propongono solo se mancano
          valori.filter((v) => !simile(v.valore, attuale, c)).forEach((v) => correzioni.push({ c, attuale, valore: v.valore, fonti: v.fonti }));
        }
      });
      return { mancanti, correzioni };
    }

    function linkGoogle(o) {
      const q = [o.title, String(o.creators || '').split('\n')[0], o.type === 'Book' ? 'ISBN' : ''].filter(Boolean).join(' ');
      return `<a href="https://www.google.com/search?q=${encodeURIComponent(q)}" target="_blank" rel="noopener">Cerca su Google ↗</a>`;
    }

    function segnalaCopertine(risultati) {
      if (!opzioni.copertineTrovate) return;
      risultati.forEach((r) => { if (r.copertine && r.copertine.length) opzioni.copertineTrovate(r.copertine, r.fonte); });
    }

    function applicaCambi(scelte) {
      const o = opzioni.record();
      const cambi = {};
      const fonti = Object.assign({}, o.fonti);
      scelte.forEach((s) => { cambi[s.c.k] = s.valore; fonti[s.c.k] = s.fonti.join(', '); });
      cambi.fonti = fonti;
      opzioni.applica(cambi);
      disegna();
    }

    function disegna() {
      if (!el || !el.isConnected) return;
      const o = opzioni.record();
      if (stato.tipo === 'vuoto') { el.innerHTML = ''; return; }
      if (stato.tipo === 'attesa') { el.innerHTML = `<div class="online"><p class="nota">${esc(stato.testo)}</p></div>`; return; }
      if (stato.tipo === 'errore') { el.innerHTML = `<div class="online"><p class="nota errore">${esc(stato.testo)}</p></div>`; return; }

      if (stato.tipo === 'candidati') {
        const L = stato.candidati;
        const opera = fonti().soloTitolo;
        let h = `<div class="online"><h3>${opera ? 'Risultati trovati per titolo' : 'Edizioni trovate per titolo'}</h3>`;
        if (stato.errori.length) h += `<p class="nota errore">${esc(stato.errori.join('; '))}</p>`;
        h += L.length
          ? (opera
            ? '<p class="nota">Scegli quello giusto: poi ti propongo i dati da aggiungere. ' + esc(fonti().nomiFonti) + ' descrive l\'opera (il film, il gioco), non la tua edizione: codice a barre, editore del DVD e formato restano quelli che scrivi tu.</p>'
            : '<p class="nota">Scegli quella che corrisponde al tuo esemplare (guarda editore o etichetta, anno e copertina): poi ti propongo i dati da aggiungere, compreso il codice.</p>') +
            L.map((c, i) => {
              const cop = c.miniatura ? `<img src="${esc(c.miniatura)}" alt="" loading="lazy">` : '<div class="senza">—</div>';
              const d = c.campi;
              return `<div class="cand">${cop}<div><b>${esc(d.title)}</b><br>` +
                (c.dettaglio ? `<span>${esc(c.dettaglio)}</span><br>` : `<span>${esc(String(d.creators || '').split('\n').join(', '))}</span><br>`) +
                (c.descrizione ? `<span class="nota">${esc(c.descrizione)}</span><br>` : '') +
                `<span>${esc([d.publisher, d.year, d.pages ? d.pages + ' pagine' : '', d.format, d.language, c.paese].filter(Boolean).join(' · '))}</span><br>` +
                (fonti().soloTitolo ? '' : `<span>${c.codice ? esc(tipoDi().etichettaCodice) + ' ' + esc(c.codice) : 'senza codice'}</span> `) + `<span class="fonte">da ${esc(c.fonti.join(', '))}</span> ` +
                `<a href="${esc(c.link)}" target="_blank" rel="noopener">scheda ↗</a>` +
                `<div class="row"><button type="button" data-scegli="${i}">È questa</button></div></div></div>`;
            }).join('')
          : '<p class="nota">Nessun risultato con questo titolo. Controlla che sia scritto bene (prova anche il titolo originale), oppure cerca a mano:</p>';
        h += `<p class="nota">${linkGoogle(o)}</p></div>`;
        el.innerHTML = h;
        el.querySelectorAll('[data-scegli]').forEach((b) => { b.onclick = () => scegli(L[+b.dataset.scegli]); });
        return;
      }

      // stato.tipo === 'pronto'
      const e = stato.esito;
      const { mancanti, correzioni } = proposte(o, e.risultati);
      const link = e.risultati.map((r) => `<a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.fonte)} ↗</a>`).join(' · ');
      let h = '<div class="online">';
      h += `<p class="nota">${e.risultati.length ? 'Trovato su: ' + link : 'Nessuna fonte ha trovato questo codice.'}` +
        (e.errori.length ? ` <span class="errore">(${esc(e.errori.join('; '))})</span>` : '') + '</p>';
      if (e.risultati.length) {
        h += '<h3>Dati mancanti</h3>';
        h += mancanti.length
          ? mancanti.map((m, i) => `<label class="prop"><input type="checkbox" data-m="${i}"${m.primo ? ' checked' : ''}>` +
              `<span><span class="et">${esc(m.c.l)}</span> <b>${esc(mostraValore(m.c, m.valore))}</b> <span class="fonte">da ${esc(m.fonti.join(', '))}</span></span></label>`).join('') +
            '<div class="row"><button type="button" class="primario" data-applica-mancanti>Aggiungi i dati selezionati</button></div>'
          : '<p class="nota">Nessun campo vuoto da completare con queste fonti.</p>';
        h += '<h3>Possibili correzioni</h3>';
        h += correzioni.length
          ? correzioni.map((x, i) => `<div class="prop"><span><span class="et">${esc(x.c.l)}</span> ` +
              `<s>${esc(mostraValore(x.c, x.attuale))}</s> → <b>${esc(mostraValore(x.c, x.valore))}</b> <span class="fonte">da ${esc(x.fonti.join(', '))}</span></span>` +
              `<button type="button" data-c="${i}">Applica</button></div>`).join('') +
            '<p class="nota">Le fonti non sono infallibili: applica solo le correzioni che ti convincono.</p>'
          : '<p class="nota">Nessuna differenza rispetto alle fonti.</p>';
      }
      h += `<div class="row"><button type="button" data-per-titolo>${e.risultati.length ? 'Non è quello giusto? Cerca per titolo' : 'Cerca per titolo'}</button></div>`;
      h += `<p class="nota">${linkGoogle(o)}</p></div>`;
      el.innerHTML = h;

      el.querySelectorAll('[data-m]').forEach((cb) => {
        cb.onchange = () => {
          if (!cb.checked) return;
          const k = mancanti[+cb.dataset.m].c.k;
          el.querySelectorAll('[data-m]').forEach((altro) => { if (altro !== cb && mancanti[+altro.dataset.m].c.k === k) altro.checked = false; });
        };
      });
      const bm = el.querySelector('[data-applica-mancanti]');
      if (bm) bm.onclick = () => {
        const scelte = Array.from(el.querySelectorAll('[data-m]:checked')).map((cb) => mancanti[+cb.dataset.m]);
        if (scelte.length) applicaCambi(scelte);
      };
      el.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => applicaCambi([correzioni[+b.dataset.c]]); });
      el.querySelector('[data-per-titolo]').onclick = cercaTitolo;
    }

    async function esegui(testo, lavoro) {
      stato = { tipo: 'attesa', testo };
      disegna();
      try { await lavoro(); } catch (e) {
        console.error(e);
        stato = { tipo: 'errore', testo: 'Ricerca non riuscita: ' + (e.message || e) };
      }
      disegna();
    }

    function cercaCodice() {
      return esegui('Ricerca per codice su ' + fonti().nomiFonti + '…', async () => {
        const esito = await fonti().cerca(opzioni.record());
        if (esito.senzaCodice) { await cercaTitoloOra(); return; }
        stato = { tipo: 'pronto', esito };
        segnalaCopertine(esito.risultati);
      });
    }

    async function cercaTitoloOra() {
      const o = opzioni.record();
      stato = { tipo: 'attesa', testo: 'Ricerca per titolo su ' + fonti().nomiFonti + '…' };
      disegna();
      const r = await fonti().cercaPerTitolo({
        titolo: o.title, autori: o.creators, editore: o.publisher, anno: valore(o, 'year'), lingua: valore(o, 'language'),
        piattaforma: valore(o, 'platform'), annoOpera: valore(o, 'theatrical_year')
      });
      stato = { tipo: 'candidati', candidati: r.candidati, errori: r.errori };
    }

    function cercaTitolo() { return esegui('Ricerca per titolo…', cercaTitoloOra); }

    // Edizione scelta: i suoi dati (con ISBN/EAN) piu' quelli che le altre fonti trovano con il suo codice.
    function scegli(c) {
      return esegui('Completo i dati di questa edizione…', async () => {
        const F = fonti();
        const scelta = { fonte: c.fonti.join(', '), link: c.link, campi: Object.assign({}, c.campi, F.campiCodice(c.codice)), copertine: c.copertine };
        let altri = { risultati: [], errori: [] };
        if (c.dettagli) Object.assign(scelta.campi, await c.dettagli()); // es. tracce del disco scelto
        else if (c.codice) altri = await F.cerca(Object.assign({ type: opzioni.record().type, isbn: '', ean: '' }, F.campiCodice(c.codice)));
        const risultati = [scelta].concat(altri.risultati.filter((r) => !c.fonti.includes(r.fonte)));
        stato = { tipo: 'pronto', esito: { risultati, errori: altri.errori || [] } };
        segnalaCopertine([scelta].concat(altri.risultati));
      });
    }

    return {
      monta(nuovo) { el = nuovo; disegna(); },
      avvia() { return !fonti().soloTitolo && fonti().codici(opzioni.record()).length ? cercaCodice() : cercaTitolo(); },
      cercaCodice,
      cercaTitolo,
      attivo: () => stato.tipo !== 'vuoto'
    };
  }

  window.PannelloOnline = { crea };
})();
