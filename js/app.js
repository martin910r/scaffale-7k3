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
  let vista = 'd'; // 'd' dorsi, 'c' copertine, 'l' lista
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
    aggiornaCoda();
    $('db-stato').textContent = si ? (navigator.onLine ? 'Dropbox collegato' : 'Offline: sola consultazione') : '';
    $('avviso').textContent = modalita === 'prova'
      ? '· Libri di prova (inventati): collega Dropbox per vedere i tuoi.'
      : (!navigator.onLine ? '· Offline: sola consultazione.' : '');
  }

  // ---------- date (sempre nel fuso orario di Parigi) ----------
  const FUSO = 'Europe/Paris';
  // Data e ora di un istante (es. modified_at).
  const dataOraIt = (iso) => new Date(iso).toLocaleString('it-IT', { timeZone: FUSO, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  // Data di calendario "AAAA-MM-GG" (es. prestito dal): mezzogiorno UTC, cosi' il giorno non cambia con il fuso.
  function dataIt(g) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(g || ''))) return String(g || '');
    return new Date(g + 'T12:00:00Z').toLocaleDateString('it-IT', { timeZone: FUSO, day: 'numeric', month: 'long', year: 'numeric' });
  }
  const oggiParigi = () => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  // ---------- elenco ----------
  const CHIAVE_VISTA = 'libreria.vista';
  vista = ['d', 'c', 'l'].includes(localStorage.getItem(CHIAVE_VISTA)) ? localStorage.getItem(CHIAVE_VISTA) : 'd';
  let filtro = '';        // '' tutti, 's' firmati, 'r' regali, 'l' in prestito
  let sel = null;         // oggetto selezionato sullo scaffale (scheda sotto lo scaffale)
  let siTre = false;      // scheda sotto lo scaffale: Piatta (false) o 3D (true)
  let prestaAperto = false;
  let ultimo = [];        // elenco mostrato, per le frecce ← →

  function libri() { return A.oggetti().filter((o) => T.chiaveDi(o) === tipo && !o.deleted); }

  // Misure reali (cm) o null se mancanti. Mai stimate e mai salvate.
  const misura = (o, k) => { const n = Number(valore(o, k)); return Number.isFinite(n) && n > 0 ? n : null; };
  const conMisure = (o) => { const f = T.di(T.chiaveDi(o)).forma; return f === 'libro'; };
  const FILTRI = [
    { k: '', l: 'Tutti', f: () => true },
    { k: 's', l: 'Firmati', f: firmato },
    { k: 'r', l: 'Regali', f: regalo },
    { k: 'l', l: 'In prestito', f: prestato }
  ];

  // Sezioni (Libri, Musica...) come titolo grande: la sezione attiva in nero, le altre in grigio.
  function disegnaTipi() {
    const conta = {};
    A.oggetti().forEach((o) => { if (!o.deleted) { const k = T.chiaveDi(o); conta[k] = (conta[k] || 0) + 1; } });
    // "Altro" compare solo se contiene qualcosa.
    if (tipo === 'Other' && !conta.Other) { tipo = 'Book'; localStorage.setItem(CHIAVE_TIPO, tipo); }
    $('tipi').innerHTML = T.ATTIVI.filter((k) => k !== 'Other' || conta.Other).map((k) =>
      `<button type="button" data-tipo="${k}" aria-current="${k === tipo}">${esc(T.di(k).nome)}<sup>${conta[k] || 0}</sup></button>`).join('');
    $('tipi').querySelectorAll('[data-tipo]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.tipo === tipo) return;
        tipo = b.dataset.tipo;
        localStorage.setItem(CHIAVE_TIPO, tipo);
        $('cerca').value = '';
        sel = null;
        render();
        avviaCopertine();
      };
    });
    $('cerca').placeholder = tipoAttuale().cerca;
    $('aggiungi-btn').textContent = '+ Aggiungi ' + tipoAttuale().articolo;
  }

  function cercati() {
    const q = norm($('cerca').value.trim());
    return libri().filter((o) => !q || norm([o.title, autori(o), o.publisher, o.isbn, o.ean, o.type === 'Music' ? valore(o, 'tracks') : '', o.type === 'Movie' ? valore(o, 'actors') : '', o.type === 'VideoGame' ? valore(o, 'platform') : ''].join(' ')).includes(q));
  }

  function disegnaFiltri(base) {
    if (!FILTRI.some((x) => x.k === filtro)) filtro = '';
    $('filtri').innerHTML = FILTRI.map((x) => {
      const n = base.filter(x.f).length;
      return `<button type="button" data-filtro="${x.k}" class="${x.cl || ''}" aria-pressed="${x.k === filtro}">${esc(x.l)}<sup>${n}</sup></button>`;
    }).join('');
    $('filtri').querySelectorAll('[data-filtro]').forEach((b) => {
      b.onclick = () => { filtro = b.dataset.filtro; render(); };
    });
  }

  function elencoFiltrato() {
    const s = $('ordina').value;
    const ff = (FILTRI.find((x) => x.k === filtro) || FILTRI[0]).f;
    const L = cercati().filter(ff);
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

  // ---------- dimensioni sullo scaffale (solo per la visualizzazione) ----------
  const pxCm = () => (window.innerWidth < 600 ? 5 : 6.5);
  // Custodie standard per dischi e film (non hanno misure nei campi); libri: misure reali o dimensione neutra.
  function forma(o) {
    const f = T.di(T.chiaveDi(o)).forma;
    if (f === 'cd') return { h: 12.5, d: 1.0, w: 14.2 };
    if (f === 'dvd') return { h: 19, d: 1.4, w: 13.5 };
    const h = misura(o, 'height_cm');
    const d = misura(o, 'depth_cm');
    const w = misura(o, 'width_cm');
    return {
      h: h === null ? 22 : Math.min(Math.max(h, 8), 50),
      d: d === null ? 2 : Math.min(Math.max(d, 0.3), 12),
      w
    };
  }
  const LARGHEZZA_MIN = 16;

  function stileDorso(o) {
    const a = window.Colori.aspetto(window.Colori.noto(o));
    return { a, css: `background:${a.sfondo};color:${a.testo}` };
  }

  const largoDorso = (f, s) => Math.max(LARGHEZZA_MIN, Math.round(f.d * s));
  const fontDorso = (w) => Math.max(9, Math.min(12, Math.floor(w * 0.5)));
  const internoDorso = (o, f, w) => `<span style="font-size:${fontDorso(w)}px">${esc(o.title)}</span>`;

  function htmlDorso(o, f, s) {
    const w = largoDorso(f, s);
    const h = Math.round(f.h * s);
    const st = stileDorso(o);
    const etichetta = o.title;
    const aperto = o.id === sel ? libro3(o, f, s) : null;
    return `<button type="button" class="dorso-b${st.a.bordo ? ' bordo' : ''}${aperto ? ' sel tre aperto' : ''}" data-id="${esc(o.id)}" ` +
      `style="width:${aperto ? aperto.W : w}px;height:${h}px;${st.css}" title="${esc(etichetta)}" aria-label="${esc(etichetta)}">` +
      (aperto ? aperto.html : internoDorso(o, f, w)) + '</button>';
  }

  // Libro selezionato: un piccolo volume in CSS 3D (dorso + copertina piatta) che ruota per mostrare la copertina.
  const rapporti = new Map(); // id -> larghezza/altezza dell'immagine di copertina (solo per disegnare)
  function larghezzaCopertina(o, f, h) {
    const r = rapporti.get(o.id) || (f.w ? f.w / f.h : 0.7);
    return Math.round(h * Math.min(Math.max(r, 0.4), 1.8));
  }
  async function misuraRapporto(o) {
    const url = C.miniatura(o.id);
    if (!url || rapporti.has(o.id)) return;
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch (e) { return; }
    if (img.naturalWidth && img.naturalHeight) rapporti.set(o.id, img.naturalWidth / img.naturalHeight);
  }
  function libro3(o, f, s) {
    const D = largoDorso(f, s);
    const H = Math.round(f.h * s);
    const W = larghezzaCopertina(o, f, H);
    const st = stileDorso(o);
    const url = C.miniatura(o.id);
    const html = `<span class="libro3" style="width:${W}px;height:${H}px;margin-left:${-W / 2}px">` +
      `<span class="f3 fronte" style="width:${W}px;height:${H}px;transform:translateZ(${D / 2}px);${url ? `background-image:url('${url}')` : ''}">` +
      (url ? '' : `<span class="ph">${esc(o.title)}</span>`) + '</span>' +
      `<span class="f3 lato${st.a.bordo ? ' bordo' : ''}" style="width:${D}px;height:${H}px;left:${(W - D) / 2}px;transform:rotateY(-90deg) translateZ(${W / 2}px);${st.css}">` +
      internoDorso(o, f, D) + '</span></span>';
    return { W, html };
  }

  const dorsoDi = (id) => document.querySelector('.dorso-b[data-id="' + CSS.escape(id) + '"]');

  async function apriDorso(o) {
    await misuraRapporto(o);
    const el = dorsoDi(o.id);
    if (sel !== o.id || !el) return;
    const b = libro3(o, forma(o), pxCm());
    el.innerHTML = b.html;
    el.classList.add('tre');
    void el.offsetWidth; // parte dal dorso, poi ruota
    el.classList.add('aperto');
    el.style.width = b.W + 'px';
    // a rotazione finita, se la copertina non si vede tutta, la fila scorre
    setTimeout(() => { if (sel === o.id && el.isConnected) scorriFila(el); }, 560);
  }

  function chiudiDorso(id) {
    const el = dorsoDi(id);
    const o = A.trova(id);
    if (!el || !o) return;
    const f = forma(o);
    const w = largoDorso(f, pxCm());
    el.classList.remove('aperto', 'sel');
    el.style.width = w + 'px';
    setTimeout(() => {
      if (sel === id || !el.isConnected || el.classList.contains('aperto')) return;
      el.classList.remove('tre');
      el.innerHTML = internoDorso(o, f, w);
    }, 560);
  }

  function scorriFila(el) {
    const fila = el.parentElement;
    const a = el.offsetLeft - fila.offsetLeft;
    if (a < fila.scrollLeft || a + el.offsetWidth > fila.scrollLeft + fila.clientWidth) {
      fila.scrollTo({ left: Math.max(0, a - (fila.clientWidth - el.offsetWidth) / 2), behavior: 'smooth' });
    }
  }

  // Vista dorsi: una sola fila che scorre in orizzontale.
  function disegnaDorsi(g, L) {
    const s = pxCm();
    g.innerHTML = `<div class="fila-dorsi" id="fila-dorsi">${L.map((o) => htmlDorso(o, forma(o), s)).join('')}</div>`;
    const el = sel && dorsoDi(sel);
    if (el) requestAnimationFrame(() => scorriFila(el));
  }

  // Vista copertine: altezze proporzionali alle misure, ingrandite o ridotte dal cursore (salvato su questo dispositivo).
  const CHIAVE_MISURA = 'libreria.misura-copertine';
  const misuraCop = () => { const v = Number(localStorage.getItem(CHIAVE_MISURA)); return v >= 3 && v <= 14 ? v : pxCm(); };

  function htmlCopertina(o, f) {
    const m = C.miniatura(o.id);
    const etichetta = o.title;
    return `<button type="button" class="cop-b${o.id === sel ? ' sel' : ''}" data-id="${esc(o.id)}" style="--h:${f.h};--w:${f.w || f.h * 0.7}" title="${esc(etichetta)}" aria-label="${esc(etichetta)}">` +
      (m ? `<img loading="lazy" src="${m}" alt="">` : `<span class="ph">${esc(o.title)}</span>`) +
      '</button>';
  }

  function disegnaCopertine(g, L) {
    g.innerHTML = `<div class="fila-cop" id="fila-cop" style="--pxcm:${misuraCop()}">${L.map((o) => htmlCopertina(o, forma(o))).join('')}</div>`;
  }

  // Ultima copertina della riga in cui si trova el (la scheda va subito dopo, a tutta larghezza).
  function fineRiga(el) {
    const fondo = (x) => Math.round(x.offsetTop + x.offsetHeight);
    const b = fondo(el);
    let x = el;
    while (x.nextElementSibling && x.nextElementSibling.classList.contains('cop-b') && Math.abs(fondo(x.nextElementSibling) - b) <= 2) x = x.nextElementSibling;
    return x;
  }

  function render() {
    disegnaTipi(); // prima di tutto: puo' cambiare il tipo attivo (es. "Altro" vuoto)
    const base = cercati();
    disegnaFiltri(base);
    const L = elencoFiltrato();
    ultimo = L;
    if (sel && !L.some((o) => o.id === sel)) { sel = null; prestaAperto = false; }
    const t = tipoAttuale();
    $('conteggio').textContent = L.length + ' ' + (L.length === 1 ? t.uno : t.molti);
    const g = $('elenco');
    g.className = vista === 'l' ? 'lst' : (vista === 'c' ? 'copertine' : 'dorsi');
    if (!L.length) {
      g.innerHTML = `<p class="vuoto">Nessun ${esc(t.uno)} da mostrare.</p>`;
    } else if (vista === 'l') {
      g.innerHTML = L.map((o) => {
        const m = C.miniatura(o.id);
        return `<button class="rw" data-id="${esc(o.id)}"><span data-cop="${esc(o.id)}">${m ? `<img loading="lazy" src="${m}" alt="">` : ''}</span>` +
          `<b>${esc(o.title)}</b><span>${esc(autori(o))}</span><span>${esc(o.publisher)}</span>` +
          `<span>${esc(valore(o, 'year') || '')}</span><span>${esc(etichette(o).join(' · '))}</span></button>`;
      }).join('');
    } else if (vista === 'c') {
      disegnaCopertine(g, L);
    } else {
      disegnaDorsi(g, L);
      coloraMancanti(L);
    }
    segElenco();
    $('misura-cop').hidden = vista !== 'c';
    $('misura-cop-r').value = misuraCop();
    mostraSelezione(false);
    aggiornaTestata();
  }

  // Colori dei dorsi non ancora in cache: si calcolano dalle miniature, pochi alla volta.
  let codaColori = [];
  let coloriAttivi = false;
  function coloraMancanti(L) {
    codaColori = L.filter((o) => o.cover_file && !window.Colori.noto(o) && C.miniatura(o.id)).map((o) => o.id);
    if (!coloriAttivi) prossimoColore();
  }
  function prossimoColore() {
    const id = codaColori.shift();
    if (!id) { coloriAttivi = false; return; }
    coloriAttivi = true;
    const o = A.trova(id);
    const url = C.miniatura(id);
    (o && url ? window.Colori.calcola(o, url) : Promise.resolve(null))
      .then((c) => { if (c && o) applicaColore(o); })
      .finally(() => setTimeout(prossimoColore, 0));
  }
  function applicaColore(o) {
    const el = document.querySelector('.dorso-b[data-id="' + CSS.escape(o.id) + '"]');
    if (!el) return;
    const st = stileDorso(o);
    el.style.background = st.a.sfondo;
    el.style.color = st.a.testo;
    el.classList.toggle('bordo', st.a.bordo);
  }

  function copertinaPronta(id, url) {
    document.querySelectorAll('[data-cop="' + CSS.escape(id) + '"]').forEach((el) => {
      el.innerHTML = `<img loading="lazy" src="${url}" alt="">`;
    });
    const o = A.trova(id);
    const cop = document.querySelector('.cop-b[data-id="' + CSS.escape(id) + '"]');
    if (cop) cop.innerHTML = `<img loading="lazy" src="${url}" alt="">`;
    if (o && document.querySelector('.dorso-b[data-id="' + CSS.escape(id) + '"]')) {
      window.Colori.calcola(o, url).then((c) => { if (c) applicaColore(o); });
    }
    const fronte = document.querySelector('.dorso-b[data-id="' + CSS.escape(id) + '"] .fronte');
    if (fronte) { fronte.style.backgroundImage = `url('${url}')`; fronte.innerHTML = ''; }
    if (sel === id && !grandi.has(id)) disegnaCopSel();
    if (cur === id) preparaInfo(id).then(disegna);
  }

  function avviaCopertine() {
    if (modalita !== 'dropbox') return;
    C.prepara(elencoFiltrato(), copertinaPronta).catch((e) => console.warn(e));
  }

  // ---------- selezione e scheda sotto lo scaffale ----------
  function seleziona(id) {
    const prima = sel;
    sel = sel === id ? null : id;
    prestaAperto = false;
    siTre = false;
    if (vista === 'd') {
      if (prima) chiudiDorso(prima);
      if (sel) { const el = dorsoDi(sel); if (el) el.classList.add('sel'); apriDorso(A.trova(sel)); }
    } else {
      document.querySelectorAll('.cop-b.sel').forEach((el) => el.classList.remove('sel'));
      if (sel) document.querySelectorAll('.cop-b[data-id="' + CSS.escape(sel) + '"]').forEach((el) => el.classList.add('sel'));
    }
    mostraSelezione(true);
  }

  function mostraSelezione(scorri) {
    const vecchia = $('scheda-in');
    if (vecchia) vecchia.remove();
    const o = sel ? A.trova(sel) : null;
    $('chip-sel').hidden = !o || vista === 'l';
    if (!o || vista === 'l') return;
    $('chip-sel-t').textContent = o.title || '—';
    const el = document.querySelector((vista === 'c' ? '.cop-b' : '.dorso-b') + '[data-id="' + CSS.escape(sel) + '"]');
    if (!el) return;
    const dopo = vista === 'c' ? fineRiga(el) : $('fila-dorsi');
    const card = document.createElement('section');
    card.id = 'scheda-in';
    card.className = 'scheda-in';
    card.setAttribute('aria-label', 'Scheda di ' + (o.title || ''));
    dopo.after(card);
    disegnaScheda(o);
    if (scorri) {
      if (vista === 'c') el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    // Copertina a piena risoluzione (come nella scheda completa).
    if (modalita === 'dropbox' && o.cover_file && !grandi.has(o.id)) {
      const id = o.id;
      C.originale(o).then((url) => { if (url) { grandi.set(id, url); if (sel === id) disegnaCopSel(); } });
    }
  }

  const misuraIt = (v) => (v === null ? '—' : numeroIt(v));

  function disegnaCopSel() {
    const o = sel && A.trova(sel);
    const st = $('si-stage');
    if (!o || !st) return;
    const url = grandi.get(o.id) || C.miniatura(o.id);
    st.className = 'si-stage' + (siTre ? ' tre' : '');
    st.innerHTML = url ? `<img src="${url}" alt="Copertina di ${esc(o.title)}">` : `<div class="ph">${esc(o.title)}</div>`;
  }

  function disegnaScheda(o) {
    const card = $('scheda-in');
    const i = ultimo.findIndex((x) => x.id === o.id);
    const puo = modificabile();
    const dis = puo ? '' : ' disabled';
    const libro = conMisure(o);
    const h = misura(o, 'height_cm'), w = misura(o, 'width_cm'), d = misura(o, 'depth_cm');
    const misure = libro ? (h === null && w === null && d === null ? 'Misure mancanti' : `${misuraIt(h)} × ${misuraIt(w)} × ${misuraIt(d)} cm`) : '';
    const anno = valore(o, 'year');
    const editore = [o.publisher, anno].filter(Boolean).join(' · ');
    const g = o.gift || {};
    const l = o.loan || {};
    const badge = [
      regalo(o) ? `<span class="badge">Regalo${g.from ? ' di ' + esc(g.from) : ''}${g.when ? ' · ' + esc(dataIt(g.when)) : ''}</span>` : '',
      prestato(o) ? `<span class="badge">In prestito${l.to ? ' a ' + esc(l.to) : ''}${l.since ? ' dal ' + esc(dataIt(l.since)) : ''}</span>` : '',
      firmato(o) ? '<span class="badge">Firmato</span>' : ''
    ].join('');
    const perche = modalita !== 'dropbox' ? 'Questi sono libri di prova: collega Dropbox per modificare i tuoi.'
      : (!navigator.onLine ? 'Sei offline: sola consultazione.' : '');
    card.innerHTML =
      `<div class="si-nav"><button type="button" id="si-prec" aria-label="Precedente"${i <= 0 ? ' disabled' : ''}>←</button>` +
      `<button type="button" id="si-succ" aria-label="Successivo"${i < 0 || i >= ultimo.length - 1 ? ' disabled' : ''}>→</button></div>` +
      '<div class="si-cop"><div class="si-stage" id="si-stage"></div>' +
      `<div class="seg" role="group" aria-label="Vista copertina"><button type="button" id="si-piatta" aria-pressed="${!siTre}">Piatta</button>` +
      `<button type="button" id="si-3d" aria-pressed="${siTre}">3D</button></div></div>` +
      '<div class="si-testo">' +
      `<h2>${esc(o.title || '—')}</h2>` +
      (autori(o) ? `<p class="si-autore">${esc(autori(o))}</p>` : '') +
      (editore ? `<p class="si-editore">${esc(editore)}</p>` : '') +
      (misure ? `<p class="si-misure">${esc(misure)}</p>` : '') +
      (badge ? `<div class="si-badge">${badge}</div>` : '') +
      '<div class="si-azioni">' +
      `<button type="button" id="si-libreria" aria-pressed="${!prestato(o)}"${dis}>In libreria</button>` +
      `<button type="button" id="si-presta" aria-pressed="${prestato(o)}"${dis}>Presta a…</button>` +
      `<button type="button" id="si-verifica"${dis}>Verifica online</button>` +
      '<button type="button" id="si-scheda">Scheda completa</button></div>' +
      (prestaAperto && puo ? '<div class="si-presta">' +
        `<input type="text" id="si-a" placeholder="A chi" aria-label="A chi" value="${esc(l.to)}">` +
        `<input type="date" id="si-dal" aria-label="Dal" value="${esc(l.since || oggiParigi())}">` +
        '<button type="button" id="si-ok" class="primario">Presta</button><button type="button" id="si-no">Annulla</button></div>' : '') +
      (perche ? `<p class="si-nota">${esc(perche)}</p>` : '') +
      (o.modified_at ? `<p class="si-nota">Ultima modifica: ${esc(dataOraIt(o.modified_at))}</p>` : '') +
      '</div>';
    disegnaCopSel();

    const id = o.id;
    $('si-prec').onclick = () => vaiA(-1);
    $('si-succ').onclick = () => vaiA(1);
    $('si-piatta').onclick = () => { siTre = false; $('si-piatta').setAttribute('aria-pressed', 'true'); $('si-3d').setAttribute('aria-pressed', 'false'); disegnaCopSel(); };
    $('si-3d').onclick = () => { siTre = true; $('si-piatta').setAttribute('aria-pressed', 'false'); $('si-3d').setAttribute('aria-pressed', 'true'); disegnaCopSel(); };
    $('si-scheda').onclick = () => apri(id);
    if (!puo) return;
    $('si-libreria').onclick = () => {
      if (!prestato(o)) return;
      A.modifica(id, { loan: Object.assign({}, o.loan, { is_loaned: false }) });
      prestaAperto = false;
      render();
      messaggio('"' + o.title + '" è di nuovo in libreria.', 'ok');
    };
    $('si-presta').onclick = () => { prestaAperto = !prestaAperto; disegnaScheda(A.trova(id)); if (prestaAperto) $('si-a').focus(); };
    $('si-verifica').onclick = () => {
      apri(id);
      const b = $('cerca-online');
      if (b && !b.disabled) { b.click(); $('online').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    };
    if (prestaAperto) {
      const conferma = () => {
        const a = $('si-a').value.trim();
        if (!a) { messaggio('Scrivi a chi lo presti.', 'errore'); $('si-a').focus(); return; }
        A.modifica(id, { loan: { is_loaned: true, to: a, since: $('si-dal').value } });
        prestaAperto = false;
        render();
        messaggio('Prestato a ' + a + '.', 'ok');
      };
      $('si-ok').onclick = conferma;
      $('si-a').onkeydown = (e) => { if (e.key === 'Enter') conferma(); };
      $('si-no').onclick = () => { prestaAperto = false; disegnaScheda(A.trova(id)); };
    }
  }

  // "Sorprendimi": i libri vicini si accendono uno dopo l'altro, sempre piu' lenti, poi si apre quello scelto a caso.
  let sorpresa = 0;
  async function sorprendimi() {
    const L = ultimo;
    if (!L.length) return;
    const scelto = L[Math.floor(Math.random() * L.length)];
    if (vista === 'l') { apri(scelto.id); return; }
    const g = ++sorpresa;
    if (sel) seleziona(sel);
    const tipoEl = vista === 'c' ? '.cop-b' : '.dorso-b';
    const elDi = (id) => document.querySelector(tipoEl + '[data-id="' + CSS.escape(id) + '"]');
    const meta = elDi(scelto.id);
    if (!meta) return;
    if (vista === 'c') meta.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else { meta.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); scorriFila(meta); }
    const lento = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (lento) {
      const i = L.indexOf(scelto);
      const vicini = L.slice(Math.max(0, i - 10), i + 11).map((o) => elDi(o.id)).filter(Boolean);
      let ritardo = 35;
      let prima = null;
      await new Promise((r) => setTimeout(r, 150));
      for (let k = 0; k < 10 && vicini.length > 1; k++) {
        if (g !== sorpresa) return;
        let el;
        do { el = vicini[Math.floor(Math.random() * vicini.length)]; } while (el === prima || el === meta);
        prima = el;
        el.classList.add('lampo');
        await new Promise((r) => setTimeout(r, ritardo));
        el.classList.remove('lampo');
        ritardo *= 1.18;
      }
    }
    if (g !== sorpresa) return;
    if (sel !== scelto.id) seleziona(scelto.id);
  }

  // Dallo slideshow: mostra quel libro sullo scaffale (o la scheda completa nella vista lista).
  function mostraSulloScaffale(id) {
    if (vista === 'l') { apri(id); return; }
    if (sel !== id) seleziona(id);
  }

  function vaiA(passo) {
    const i = ultimo.findIndex((x) => x.id === sel);
    const n = ultimo[i + passo];
    if (i < 0 || !n) return;
    seleziona(n.id); // n e' diverso da sel: chiude il libro aperto e apre il nuovo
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
      (o.modified_at ? `<p class="nota">Ultima modifica: ${esc(dataOraIt(o.modified_at))}</p>` : '') +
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
    const t = e.target.closest('.dorso-b,.cop-b,.rw');
    if (!t) return;
    sorpresa++; // un tocco ferma un "Sorprendimi" in corso
    if (t.classList.contains('rw')) apri(t.dataset.id);
    else seleziona(t.dataset.id);
  });
  $('chip-sel-x').onclick = () => { if (sel) seleziona(sel); };
  $('cerca').addEventListener('input', render);
  $('ordina').addEventListener('change', render);
  $('cerca-btn').onclick = () => {
    const mostra = $('barra-cerca').hidden;
    $('barra-cerca').hidden = !mostra;
    $('cerca-btn').setAttribute('aria-expanded', String(mostra));
    if (mostra) $('cerca').focus();
    else if ($('cerca').value) { $('cerca').value = ''; render(); }
  };
  function cambiaVista(v) {
    if (v === vista) return;
    vista = v;
    localStorage.setItem(CHIAVE_VISTA, v);
    render();
    if (sel) mostraSelezione(true);
  }
  // Cursore della misura: cambia una sola variabile CSS (in tempo reale) e rimette la scheda dopo la riga giusta.
  $('misura-cop-r').addEventListener('input', () => {
    const v = $('misura-cop-r').value;
    localStorage.setItem(CHIAVE_MISURA, v);
    const fila = $('fila-cop');
    if (!fila) return;
    fila.style.setProperty('--pxcm', v);
    const card = $('scheda-in');
    const el = sel && fila.querySelector('.cop-b[data-id="' + CSS.escape(sel) + '"]');
    if (card && el) { card.remove(); fineRiga(el).after(card); }
  });
  $('vista-dorsi').onclick = () => cambiaVista('d');
  $('vista-copertine').onclick = () => cambiaVista('c');
  $('vista-lista').onclick = () => cambiaVista('l');
  function segElenco() {
    $('vista-dorsi').setAttribute('aria-pressed', String(vista === 'd'));
    $('vista-copertine').setAttribute('aria-pressed', String(vista === 'c'));
    $('vista-lista').setAttribute('aria-pressed', String(vista === 'l'));
  }
  // Frecce della tastiera: libro precedente / successivo (non mentre si scrive o con una finestra aperta).
  document.addEventListener('keydown', (e) => {
    if (!sel || vista === 'l' || document.querySelector('dialog[open]')) return;
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); vaiA(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); vaiA(1); }
    if (e.key === 'Escape') seleziona(sel);
  });
  // Ripiani rifatti quando cambia la larghezza.
  let largoPrima = window.innerWidth;
  let attesaRipiani = null;
  window.addEventListener('resize', () => {
    if (window.innerWidth === largoPrima || vista === 'l') return;
    largoPrima = window.innerWidth;
    clearTimeout(attesaRipiani);
    attesaRipiani = setTimeout(render, 150);
  });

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
    window.Colori.dimentica();
    sel = null;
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
  window.App = { esc, norm, dataIt, dataOraIt, oggiParigi, elenco: () => ultimo, forma, rapportoCop: (id) => rapporti.get(id), mostraSulloScaffale, campiDi, valore, autori, modificabile, render, apri, copertinaPronta, messaggio, salvaCopertina, tipo: () => tipo };
  $('aggiungi-btn').onclick = () => window.Aggiungi.apri();
  $('sorpresa-btn').onclick = sorprendimi;
  $('slide-btn').onclick = () => window.Slideshow.apri();
  $('backup-btn').onclick = () => window.Backup.apri();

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
