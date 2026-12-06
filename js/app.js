// Interfaccia dei libri: scaffale, lista, ricerca, ordinamento, filtri, scheda con 3D, modifica, prestiti, regali.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const db = window.Dropbox;
  const A = window.Archivio;
  const C = window.Copertine;

  // Tipi di oggetto (libri, musica...): campi e valori dall'export originale sono in tipi.js.
  const T = window.Tipi;
  const CHIAVE_TIPO = 'libreria.tipo';
  let tipo = T.ATTIVI.includes(localStorage.getItem(CHIAVE_TIPO)) ? localStorage.getItem(CHIAVE_TIPO) : 'Book';
  const tipoAttuale = () => T.di(tipo);
  const campiDi = (o) => T.campiDi(o);
  const dalRaw = T.dalRaw;
  const valore = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : dalRaw(o, k));
  const autori = (o) => String(valore(o, 'creators') || '').split('\n').map((s) => s.trim()).filter(Boolean).join(', ');
  const prestato = (o) => !!(o.loan && o.loan.is_loaned);
  const regalo = (o) => !!(o.gift && o.gift.is_gift);
  // "Firmato": dal campo signed se l'hai impostato, altrimenti dall'export originale (isSigned).
  const firmato = (o) => (Object.prototype.hasOwnProperty.call(o, 'signed') ? !!o.signed : String((o.raw || {}).isSigned) === '1');
  const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  let modalita = 'prova'; // 'prova' (dati inventati) oppure 'dropbox'
  let vista = 'g';
  let cur = null;
  let piatta = false;
  let inModifica = false;
  let ry = 28;
  let trascina = null;
  const grandi = new Map();  // id -> URL originale
  const info = new Map();    // id -> { px: [w, h], colore }

  // ---------- messaggi ----------
  function messaggio(testo, tipo) {
    const el = $('messaggio');
    el.textContent = testo || '';
    el.className = 'messaggio' + (tipo ? ' ' + tipo : '');
  }

  function modificabile() { return modalita === 'dropbox' && navigator.onLine && db.collegato(); }

  // Libri preparati offline in attesa: appena c'e' rete si possono completare.
  function aggiornaCoda() {
    const el = $('coda');
    const c = window.Aggiungi ? window.Aggiungi.coda() : [];
    const mostra = c.length && modalita === 'dropbox' && navigator.onLine && db.collegato();
    el.hidden = !mostra;
    if (!mostra) { el.innerHTML = ''; return; }
    el.innerHTML = `Preparati offline da completare (${c.length}): ` +
      c.map((x) => `<button type="button" data-coda="${esc(x.id)}">${esc(x.etichetta)}</button>`).join(' ');
    el.querySelectorAll('[data-coda]').forEach((b) => { b.onclick = () => window.Aggiungi.apri(b.dataset.coda); });
  }

  function aggiornaTestata() {
    const si = db.collegato();
    $('db-collega').hidden = si;
    $('db-scollega').hidden = !si;
    $('aggiungi-btn').hidden = !(modalita === 'dropbox' && si);
    $('backup-btn').hidden = !(modalita === 'dropbox' && si);
    $('margini-btn').hidden = !(modalita === 'dropbox' && si);
    aggiornaCoda();
    $('db-stato').textContent = si ? (navigator.onLine ? 'Dropbox collegato' : 'Offline: sola consultazione') : '';
    $('avviso').textContent = modalita === 'prova'
      ? '· Libri di prova (inventati): collega Dropbox per vedere i tuoi.'
      : (!navigator.onLine ? '· Offline: sola consultazione.' : '');
  }

  // ---------- elenco ----------
  function libri() { return A.oggetti().filter((o) => T.chiaveDi(o) === tipo && !o.deleted); }

  // Selettore del tipo (Libri, Musica...) con il numero di oggetti.
  function disegnaTipi() {
    const conta = {};
    A.oggetti().forEach((o) => { if (!o.deleted) { const k = T.chiaveDi(o); conta[k] = (conta[k] || 0) + 1; } });
    // "Altro" compare solo se contiene qualcosa.
    if (tipo === 'Other' && !conta.Other) { tipo = 'Book'; localStorage.setItem(CHIAVE_TIPO, tipo); }
    $('tipi').innerHTML = T.ATTIVI.filter((k) => k !== 'Other' || conta.Other).map((k) => `<button type="button" data-tipo="${k}" aria-pressed="${k === tipo}">${esc(T.di(k).nome)} <span>${conta[k] || 0}</span></button>`).join('');
    $('tipi').querySelectorAll('[data-tipo]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.tipo === tipo) return;
        tipo = b.dataset.tipo;
        localStorage.setItem(CHIAVE_TIPO, tipo);
        $('cerca').value = '';
        render();
        avviaCopertine();
      };
    });
    $('cerca').placeholder = tipoAttuale().cerca;
    $('aggiungi-btn').textContent = '+ Aggiungi ' + tipoAttuale().articolo;
  }

  function elencoFiltrato() {
    const q = norm($('cerca').value.trim());
    const s = $('ordina').value;
    const f = $('filtra').value;
    const L = libri().filter((o) =>
      (!q || norm([o.title, autori(o), o.publisher, o.isbn, o.ean, o.type === 'Music' ? valore(o, 'tracks') : '', o.type === 'Movie' ? valore(o, 'actors') : '', o.type === 'VideoGame' ? valore(o, 'platform') : ''].join(' ')).includes(q)) &&
      (f === '' || (f === 'l' && prestato(o)) || (f === 'r' && regalo(o)) || (f === 's' && firmato(o))));
    const confronta = (a, b) => a.localeCompare(b, 'it', { sensitivity: 'base' });
    if (s === 'a') L.sort((x, y) => confronta(autori(x) || '~', autori(y) || '~') || confronta(x.title || '', y.title || ''));
    if (s === 't') L.sort((x, y) => confronta(x.title || '', y.title || ''));
    if (s === 'y') L.sort((x, y) => (valore(x, 'year') || 9999) - (valore(y, 'year') || 9999));
    return L;
  }

  function etichette(o) {
    return [
      prestato(o) ? 'Prestato' + (o.loan.to ? ' a ' + o.loan.to : '') : '',
      regalo(o) ? 'Regalo' + (o.gift.from ? ' di ' + o.gift.from : '') : '',
      firmato(o) ? 'Firmato' : ''
    ].filter(Boolean);
  }

  function render() {
    disegnaTipi(); // prima di tutto: puo' cambiare il tipo attivo (es. "Altro" vuoto)
    const L = elencoFiltrato();
    const t = tipoAttuale();
    $('conteggio').textContent = L.length + ' ' + (L.length === 1 ? t.uno : t.molti);
    const g = $('elenco');
    if (vista === 'l') {
      g.className = 'lst';
      g.innerHTML = L.map((o) => {
        const m = C.miniatura(o.id);
        return `<button class="rw" data-id="${esc(o.id)}"><span data-cop="${esc(o.id)}">${m ? `<img loading="lazy" src="${m}" alt="">` : ''}</span>` +
          `<b>${esc(o.title)}</b><span>${esc(autori(o))}</span><span>${esc(o.publisher)}</span>` +
          `<span>${esc(valore(o, 'year') || '')}</span><span>${esc(etichette(o).join(' · '))}</span></button>`;
      }).join('');
    } else {
      g.className = t.forma === 'cd' ? 'quadrato' : '';
      g.innerHTML = L.map((o) => {
        const m = C.miniatura(o.id);
        return `<button class="bk" data-id="${esc(o.id)}"><div class="im" data-cop="${esc(o.id)}">` +
          (m ? `<img loading="lazy" src="${m}" alt="">` : `<div class="ph">${esc(o.title)}</div>`) +
          `</div><b>${esc(o.title)}</b><span>${esc(autori(o))}</span>` +
          (prestato(o) ? `<span class="tag">${esc(etichette(o)[0])}</span>` : '') + '</button>';
      }).join('');
    }
    aggiornaTestata();
  }

  function copertinaPronta(id, url) {
    document.querySelectorAll('[data-cop="' + CSS.escape(id) + '"]').forEach((el) => {
      el.innerHTML = `<img loading="lazy" src="${url}" alt="">`;
    });
    if (cur === id) preparaInfo(id).then(disegna);
  }

  function avviaCopertine() {
    if (modalita !== 'dropbox') return;
    C.prepara(elencoFiltrato(), copertinaPronta).catch((e) => console.warn(e));
  }

  // ---------- scheda ----------
  // Dimensioni dell'immagine e colore del bordo sinistro (per il dorso del 3D).
  async function preparaInfo(id) {
    const url = grandi.get(id) || C.miniatura(id);
    if (!url) return;
    const prec = info.get(id);
    if (prec && prec.url === url) return;
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch (e) { return; }
    const t = document.createElement('canvas');
    t.width = 1; t.height = 1;
    const cx = t.getContext('2d');
    cx.drawImage(img, 0, 0, Math.max(2, img.naturalWidth * 0.05), img.naturalHeight, 0, 0, 1, 1);
    const p = cx.getImageData(0, 0, 1, 1).data;
    const scuro = [p[0], p[1], p[2]].map((v) => Math.round(v * 0.8));
    info.set(id, {
      url,
      px: [img.naturalWidth, img.naturalHeight],
      colore: 'rgb(' + scuro.join(',') + ')',
      testoChiaro: (0.299 * scuro[0] + 0.587 * scuro[1] + 0.114 * scuro[2]) < 140
    });
  }

  function apri(id) {
    cur = id;
    piatta = false;
    inModifica = false;
    ry = 28;
    segVista();
    disegna();
    meta();
    if (!$('scheda').open) $('scheda').showModal();
    const o = A.trova(id);
    preparaInfo(id).then(() => { if (cur === id) disegna(); });
    if (modalita === 'dropbox' && o && o.cover_file) {
      C.originale(o).then((url) => {
        if (!url || cur !== id) return;
        grandi.set(id, url);
        preparaInfo(id).then(() => { if (cur === id) disegna(); });
      });
    }
  }

  function segVista() {
    $('v3d').setAttribute('aria-pressed', String(!piatta));
    $('vpiatta').setAttribute('aria-pressed', String(piatta));
  }

  function disegna() {
    const o = A.trova(cur);
    if (!o) return;
    const st = $('stage');
    const url = grandi.get(cur) || C.miniatura(cur);
    const inf = info.get(cur) || {};
    if (piatta) {
      st.innerHTML = url ? `<img class="piatta" src="${url}" alt="">` : `<div class="ph" style="max-width:200px;height:300px">${esc(o.title)}</div>`;
      return;
    }
    let H = 300;
    const forma = T.di(T.chiaveDi(o)).forma;
    const cd = forma === 'cd' || forma === 'dvd';
    // Custodie: CD quadrata (14,2 x 12,5 cm, spessore ~1 cm), DVD 13,5 x 19 cm (spessore ~1,4 cm);
    // libro: proporzioni della copertina e spessore reale se plausibile.
    let W = inf.px ? H * inf.px[0] / inf.px[1] : (forma === 'cd' ? H : (forma === 'dvd' ? H * 0.71 : 200));
    // Spessore dalle misure reali solo se plausibili, altrimenti un valore tipico.
    const h = Number(valore(o, 'height_cm'));
    const d = Number(valore(o, 'depth_cm'));
    const plausibile = h >= 10 && h <= 60 && d >= 0.2 && d <= 15 && d < h / 2;
    let D = cd ? H * (forma === 'dvd' ? 0.075 : 0.07) : (plausibile ? Math.min(Math.max(H * d / h, 6), 90) : Math.max(H * 0.09, 16));
    const lato = cd ? 'custodia' : 'carta';
    const sw = st.clientWidth || 360;
    const s = Math.min(1, 0.86 * sw / Math.hypot(W, D), 340 / H);
    W *= s; D *= s; H *= s;
    const k = inf.colore || '#555';
    const testo = inf.colore && !inf.testoChiaro ? '#111' : '#fff';
    // Apici singoli: l'URL finisce dentro un attributo style="..." racchiuso da doppi apici.
    const img = url ? `url('${url}')` : 'none';
    st.innerHTML = `<div class="book" id="libro3d" style="width:${W}px;height:${H}px;transform:rotateY(${ry}deg)">` +
      `<div class="f" style="width:${W}px;height:${H}px;background-color:${k};background-image:${img};transform:translateZ(${D / 2}px)">` +
      (url ? '' : `<div class="ph" style="background:transparent;color:${testo}">${esc(o.title)}</div>`) + '</div>' +
      `<div style="width:${W}px;height:${H}px;background:${k};transform:rotateY(180deg) translateZ(${D / 2}px)"></div>` +
      `<div class="dorso" style="width:${D}px;height:${H}px;background:${k};left:${(W - D) / 2}px;transform:rotateY(-90deg) translateZ(${W / 2}px)">` +
      `<span style="color:${testo};max-height:${H - 20}px">${esc(o.title)}</span></div>` +
      `<div class="${lato}" style="width:${D}px;height:${H}px;left:${(W - D) / 2}px;transform:rotateY(90deg) translateZ(${W / 2}px)"></div>` +
      `<div class="${lato}" style="width:${W}px;height:${D}px;top:${(H - D) / 2}px;transform:rotateX(90deg) translateZ(${H / 2}px)"></div>` +
      `<div class="${lato}" style="width:${W}px;height:${D}px;top:${(H - D) / 2}px;transform:rotateX(-90deg) translateZ(${H / 2}px)"></div></div>`;
  }

  // Numeri mostrati con la virgola (23,7), senza arrotondare: si salvano come numero (23.7).
  const numeroIt = (v) => String(v).replace('.', ',');

  function testoCampo(o, c) {
    const v = c.k === 'creators' ? autori(o) : valore(o, c.k);
    return v == null || v === '' ? '—' : (c.num ? numeroIt(v) : String(v));
  }

  // ---------- ricerca online e copertine (un pannello per libro, conservato tra un ridisegno e l'altro) ----------
  const pannelli = new Map();
  const sceltaCop = new Map();

  function pannelloPer(id) {
    if (!pannelli.has(id)) {
      pannelli.set(id, window.PannelloOnline.crea({
        record: () => A.trova(id),
        applica: (cambi) => { A.modifica(id, cambi); if (cur === id) { meta(); disegna(); } render(); },
        copertineTrovate: (urls, fonte) => { const s = sceltaCop.get(id); if (s) s.aggiungiUrl(urls, fonte); }
      }));
    }
    return pannelli.get(id);
  }

  // Salva una nuova copertina come file NUOVO in Dropbox: la precedente resta e va in cover_history.
  // opz: { fonte } per una copertina scelta; { ritaglio: true } per i margini ritagliati.
  async function salvaCopertina(id, blob, opz) {
    const o = A.trova(id);
    const file = 'covers/' + id + '-' + Date.now() + '.jpg';
    await db.carica('/' + file, blob, null);
    const cambi = {
      cover_file: file,
      cover_history: (o.cover_history || []).concat(o.cover_file ? [o.cover_file] : [])
    };
    if (opz.ritaglio) {
      cambi.cover_source = String(o.cover_source || 'Copertina originale').replace(/ · margini ritagliati$/, '') + ' · margini ritagliati';
    } else {
      cambi.cover_source = opz.fonte;
      cambi.cover_custom = opz.fonte === 'Caricata da te';
    }
    A.modifica(id, cambi);
    dopoCambioCopertina(id, !opz.daScelta);
    if (opz.silenzioso) C.aggiornaUna(A.trova(id), copertinaPronta).catch((e) => console.warn(e));
    else await C.aggiornaUna(A.trova(id), copertinaPronta);
    if (!opz.silenzioso) render();
  }

  function dopoCambioCopertina(id, rifaiScelta) {
    grandi.delete(id);
    info.delete(id);
    if (rifaiScelta) sceltaCop.delete(id); // la "copertina attuale" della griglia e' cambiata
    if (cur === id) { preparaInfo(id).then(disegna); copertinaUI(A.trova(id), modificabile()); }
  }

  // Torna alla copertina precedente (quella ora in uso resta comunque in Dropbox).
  async function tornaPrecedente(id) {
    const o = A.trova(id);
    const storia = (o.cover_history || []).slice();
    if (!storia.length) return;
    if (!confirm('Tornare alla copertina precedente?\nQuella attuale resta comunque in Dropbox.')) return;
    const prec = storia.pop();
    A.modifica(id, { cover_file: prec, cover_history: storia, cover_source: storia.length ? 'Copertina precedente' : '' });
    dopoCambioCopertina(id, true);
    await C.aggiornaUna(A.trova(id), copertinaPronta);
    render();
    messaggio('Ripristinata la copertina precedente.', 'ok');
  }

  function sceltaPer(id) {
    if (!sceltaCop.has(id)) {
      const s = window.SceltaCopertine.crea({
        dati: () => { const o = A.trova(id); const t = T.di(T.chiaveDi(o)); return { titolo: o.title, autori: o.creators, codici: t.fonti().codici(o), amazon: t.amazon }; },
        cercaCopertine: () => { const o = A.trova(id); return T.di(T.chiaveDi(o)).fonti().copertinePer(o); },
        attuale: async () => {
          const o = A.trova(id);
          const url = grandi.get(id) || (o.cover_file ? await C.originale(o) : null);
          return url ? { url, etichetta: 'Attuale' } : null;
        },
        conferma: (scelta) => salvaCopertina(id, scelta.blob, { fonte: scelta.fonte, daScelta: true })
      });
      sceltaCop.set(id, s);
      s.prepara();
    }
    return sceltaCop.get(id);
  }


  function meta() {
    const o = A.trova(cur);
    if (!o) return;
    const puo = modificabile();
    const righe = campiDi(o).map((c) => {
      const fonte = o.fonti && o.fonti[c.k];
      if (!inModifica) return `<label>${esc(c.l)}</label><div class="v">${esc(testoCampo(o, c))}` +
        (fonte ? ` <span class="fonte">da ${esc(fonte)}</span>` : '') + '</div>';
      const v = valore(o, c.k);
      const testo = v == null ? '' : (c.num ? numeroIt(v) : String(v));
      return `<label for="f_${c.k}">${esc(c.l)}</label>` + (c.area
        ? `<textarea id="f_${c.k}" data-k="${c.k}" rows="${c.lungo ? 12 : (c.k === 'notes' ? 4 : 2)}"${c.aiuto ? ` placeholder="${esc(c.aiuto)}"` : ''}>${esc(testo)}</textarea>`
        : `<input id="f_${c.k}" data-k="${c.k}" value="${esc(testo)}"${c.num ? ' inputmode="decimal"' : ''}>`);
    }).join('');
    const loan = o.loan || {};
    const gift = o.gift || {};
    const dis = puo ? '' : ' disabled';
    const perche = modalita !== 'dropbox' ? 'Questi sono libri di prova: collega Dropbox per modificare i tuoi.'
      : (!navigator.onLine ? 'Sei offline: sola consultazione.' : '');
    $('meta').innerHTML =
      `<h2>${esc(o.title)}</h2><p>${esc(autori(o))}</p>` +
      `<div class="fl">${inModifica ? selettoreTipo(o) : ''}${righe}</div>` +
      (inModifica ? '' : `<div class="row"><button id="modifica" type="button"${dis}>Modifica</button>` +
          `<button id="cerca-online" type="button"${dis}>Cerca dati online</button></div>`) +
      (perche ? `<p class="nota">${esc(perche)}</p>` : '') +
      '<div id="online"></div>' +
      `<div class="sec"><label class="chk"><input type="checkbox" id="firmato"${firmato(o) ? ' checked' : ''}${dis}> Firmato</label></div>` +
      `<div class="sec"><h3>Prestito</h3><label class="chk"><input type="checkbox" id="lo"${prestato(o) ? ' checked' : ''}${dis}> Prestato</label>` +
      `<div class="fl"><label for="lt">A chi</label><input id="lt" value="${esc(loan.to)}"${dis}>` +
      `<label for="lw">Dal</label><input id="lw" type="date" value="${esc(loan.since)}"${dis}></div></div>` +
      `<div class="sec"><h3>Regalo</h3><label class="chk"><input type="checkbox" id="go"${regalo(o) ? ' checked' : ''}${dis}> È un regalo</label>` +
      `<div class="fl"><label for="gf">Da chi</label><input id="gf" value="${esc(gift.from)}"${dis}>` +
      `<label for="gw">Quando</label><input id="gw" value="${esc(gift.when)}"${dis}></div>` +
      (gift.original_note ? `<p class="nota">Nota originale: ${esc(gift.original_note)}</p>` : '') + '</div>' +
      (o.modified_at ? `<p class="nota">Ultima modifica: ${esc(new Date(o.modified_at).toLocaleString('it-IT'))}</p>` : '') +
      (inModifica
        ? '<div class="azioni-fisse"><button id="salva" type="button" class="primario">Salva</button><button id="annulla" type="button">Annulla</button></div>'
        : `<div class="sec"><div class="row"><button id="elimina" type="button"${dis}>Elimina</button></div></div>`);
    copertinaUI(o, puo);

    const id = o.id;
    const cambiaPrestito = () => { A.modifica(id, { loan: { is_loaned: $('lo').checked, to: $('lt').value.trim(), since: $('lw').value } }); render(); };
    const cambiaRegalo = () => {
      A.modifica(id, { gift: Object.assign({}, o.gift || { original_note: '' }, { is_gift: $('go').checked, from: $('gf').value.trim(), when: $('gw').value.trim() }) });
      render();
    };
    if (puo) {
      ['lo', 'lt', 'lw'].forEach((x) => { $(x).onchange = cambiaPrestito; });
      ['go', 'gf', 'gw'].forEach((x) => { $(x).onchange = cambiaRegalo; });
      $('firmato').onchange = () => { A.modifica(id, { signed: $('firmato').checked }); render(); };
    }
    if ($('modifica')) $('modifica').onclick = () => { inModifica = true; meta(); const f = $('f_title'); if (f) f.focus(); };
    if ($('annulla')) $('annulla').onclick = () => { inModifica = false; meta(); };
    if ($('salva')) $('salva').onclick = salvaCampi;
    if (puo && !inModifica) {
      const p = pannelloPer(id);
      p.monta($('online'));
      $('cerca-online').onclick = () => p.avvia();
      $('elimina').onclick = () => {
        if (!confirm('Eliminare "' + o.title + '" dalla libreria?\nViene solo segnato come eliminato: i dati e la copertina restano in Dropbox.')) return;
        A.modifica(id, { deleted: true });
        $('scheda').close();
        render();
        messaggio('Eliminato.', 'ok');
      };
    }
  }

  // Pulsante e scelta della copertina, nella colonna della copertina (sotto 3D / Piatta).
  function copertinaUI(o, puo) {
    const b = $('cambia-copertina');
    const nota = $('origine-copertina');
    b.disabled = !puo;
    nota.hidden = !o.cover_source;
    nota.textContent = o.cover_source
      ? 'Copertina: ' + o.cover_source + ((o.cover_history || []).length ? ' · le precedenti sono conservate in Dropbox' : '')
      : '';
    const id = o.id;
    $('ritaglia-copertina').disabled = !puo || !o.cover_file;
    $('ritaglia-copertina').onclick = () => {
      $('scelta-copertina').innerHTML = '';
      window.Ritaglio.pannello(id, $('ritaglio-copertina'));
    };
    $('torna-copertina').hidden = !puo || !(o.cover_history || []).length;
    $('torna-copertina').onclick = () => tornaPrecedente(id);
    $('ritaglio-copertina').innerHTML = '';
    b.onclick = () => {
      $('ritaglio-copertina').innerHTML = '';
      const s = sceltaPer(id);
      s.monta($('scelta-copertina'));
      $('scelta-copertina').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    if (puo && sceltaCop.has(id)) sceltaCop.get(id).monta($('scelta-copertina'));
    else $('scelta-copertina').innerHTML = '';
  }

  // In modifica: per spostare un oggetto finito nella sezione sbagliata (es. un DVD registrato come CD).
  function selettoreTipo(o) {
    const ora = T.chiaveDi(o);
    const scelte = T.ATTIVI.filter((k) => k !== 'Other' || ora === 'Other');
    return '<label for="f__tipo">Tipo</label><select id="f__tipo">' +
      scelte.map((k) => `<option value="${k}"${k === ora ? ' selected' : ''}>${esc(T.di(k).nome)}</option>`).join('') + '</select>';
  }

  function salvaCampi() {
    const o = A.trova(cur);
    const cambi = {};
    const nuovoTipo = $('f__tipo') ? $('f__tipo').value : T.chiaveDi(o);
    for (const c of campiDi(o)) {
      const el = $('f_' + c.k);
      let v = el.value.trim();
      if (c.k === 'creators') v = v.split('\n').map((s) => s.trim()).filter(Boolean).join('\n');
      if (c.num) {
        if (v === '') v = null;
        else {
          const n = Number(v.replace(/\s/g, '').replace(',', '.'));
          if (!Number.isFinite(n)) { messaggio(c.l + ': serve un numero.', 'errore'); el.focus(); return; }
          v = n;
        }
      }
      const prima = valore(o, c.k);
      const vuoto = (x) => x == null || x === '';
      if (!(vuoto(prima) && vuoto(v)) && String(prima) !== String(v)) cambi[c.k] = v;
    }
    if (nuovoTipo !== T.chiaveDi(o)) {
      // I campi dell'altro tipo si vedono dopo il salvataggio; i valori gia' scritti restano.
      cambi.type = nuovoTipo;
      messaggio('Spostato in ' + T.di(nuovoTipo).nome + '.', 'ok');
    }
    inModifica = false;
    // Un campo riscritto a mano non viene piu' da una fonte online.
    if (o.fonti && Object.keys(cambi).some((k) => o.fonti[k])) {
      cambi.fonti = Object.assign({}, o.fonti);
      Object.keys(cambi).forEach((k) => { delete cambi.fonti[k]; });
    }
    if (Object.keys(cambi).length) A.modifica(o.id, cambi);
    meta();
    disegna();
    render();
  }

  // ---------- eventi ----------
  $('elenco').addEventListener('click', (e) => {
    const t = e.target.closest('.bk,.rw');
    if (t) apri(t.dataset.id);
  });
  $('cerca').addEventListener('input', render);
  $('ordina').addEventListener('change', render);
  $('filtra').addEventListener('change', render);
  $('vista-scaffale').onclick = () => { vista = 'g'; segElenco(); render(); };
  $('vista-lista').onclick = () => { vista = 'l'; segElenco(); render(); };
  function segElenco() {
    $('vista-scaffale').setAttribute('aria-pressed', String(vista === 'g'));
    $('vista-lista').setAttribute('aria-pressed', String(vista === 'l'));
  }

  $('chiudi').onclick = () => $('scheda').close();
  $('scheda').addEventListener('close', () => { cur = null; inModifica = false; });
  $('v3d').onclick = () => { piatta = false; segVista(); disegna(); };
  $('vpiatta').onclick = () => { piatta = true; segVista(); disegna(); };
  const st = $('stage');
  st.addEventListener('pointerdown', (e) => { if (piatta) return; trascina = e.clientX; st.setPointerCapture(e.pointerId); });
  st.addEventListener('pointermove', (e) => {
    if (trascina === null || piatta) return;
    ry += (e.clientX - trascina) * 0.6;
    trascina = e.clientX;
    const b = $('libro3d');
    if (b) { b.style.transition = 'none'; b.style.transform = `rotateY(${ry}deg)`; }
  });
  const fine = () => { trascina = null; };
  st.addEventListener('pointerup', fine);
  st.addEventListener('pointercancel', fine);
  window.addEventListener('resize', () => { if (cur) disegna(); });

  function cambioRete() {
    aggiornaTestata();
    if (cur) meta();
    if (navigator.onLine && modalita === 'dropbox') {
      A.salva();
      avviaCopertine();
    }
  }
  window.addEventListener('online', cambioRete);
  window.addEventListener('offline', cambioRete);
  window.addEventListener('beforeunload', (e) => { if (A.inAttesa()) { e.preventDefault(); e.returnValue = ''; } });

  // Eventi dell'archivio (caricamento, salvataggio, unione con modifiche di un altro dispositivo).
  A.ascolta((ev) => {
    if (ev.tipo === 'caricato') { render(); avviaCopertine(); if (cur) meta(); }
    if (ev.tipo === 'salvataggio') messaggio('Salvataggio in Dropbox…');
    if (ev.tipo === 'salvato') messaggio('Salvato in Dropbox.', 'ok');
    if (ev.tipo === 'errore') messaggio(ev.testo, 'errore');
    if (ev.tipo === 'mancante') messaggio('In Dropbox non c\'è library.json: mostro i dati di prova.', 'errore');
    if (ev.tipo === 'unito') {
      let t = 'Il file era stato cambiato anche su un altro dispositivo: ho unito le modifiche.';
      if (ev.cambiatiAltrove.length) t += ' Cambiati altrove: ' + ev.cambiatiAltrove.slice(0, 5).join(', ') + (ev.cambiatiAltrove.length > 5 ? '…' : '') + '.';
      if (ev.insieme.length) t += ' Campi cambiati su entrambi (ho tenuto i tuoi): ' + ev.insieme.slice(0, 5).join('; ') + '.';
      messaggio(t);
      render();
      if (cur && !inModifica) meta();
    }
  });

  // ---------- Dropbox ----------
  $('db-collega').onclick = () => {
    if (!navigator.onLine) { messaggio('Serve la connessione a internet per collegarsi.', 'errore'); return; }
    db.avviaLogin().catch((e) => messaggio(e.message, 'errore'));
  };
  $('db-scollega').onclick = async () => {
    const extra = A.inAttesa() ? '\n\nAttenzione: ci sono modifiche non ancora salvate, andrebbero perse.' : '';
    if (!confirm('Scollegare Dropbox da questo dispositivo?\nLa copia locale dei dati verrà cancellata da qui; i file in Dropbox restano dove sono.' + extra)) return;
    await db.scollega();
    await A.dimentica();
    await C.dimentica();
    grandi.clear();
    info.clear();
    pannelli.clear();
    sceltaCop.clear();
    usaProva();
    messaggio('Scollegato. I tuoi dati restano in Dropbox.');
  };

  function usaProva() {
    modalita = 'prova';
    A.usaDatiProva(window.DATI_PROVA || []);
    render();
  }

  // Funzioni condivise con gli altri moduli (pannello online, copertine, aggiunta).
  window.App = { esc, norm, campiDi, valore, autori, modificabile, render, apri, copertinaPronta, messaggio, salvaCopertina, tipo: () => tipo };
  $('aggiungi-btn').onclick = () => window.Aggiungi.apri();
  $('backup-btn').onclick = () => window.Backup.apri();
  $('margini-btn').onclick = () => window.Ritaglio.apri();

  // ---------- avvio ----------
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).catch((e) => console.warn('Service worker non registrato:', e));
  }

  (async function avvio() {
    try {
      if (await db.completaLogin()) messaggio('Collegato a Dropbox.', 'ok');
    } catch (e) { messaggio(e.message, 'errore'); }

    if (db.collegato()) {
      modalita = 'dropbox';
      try {
        await A.carica();
      } catch (e) {
        console.error(e);
        messaggio('Dropbox non raggiungibile: ' + (e.message || e), 'errore');
      }
      if (!A.oggetti().length) usaProva();
      else if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } else {
      usaProva();
    }
    render();
  })();
})();
