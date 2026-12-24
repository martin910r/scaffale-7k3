// Slideshow "Dallo scaffale alla copertina": i libri della sezione, in ordine casuale.
// Ogni libro entra come un dorso, ruota per mostrare la copertina piatta, si inclina piano mentre resta in vista,
// poi torna dorso ed esce. Lo sfondo prende una tinta leggera del colore della copertina.
// Solo consultazione: non modifica nulla.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ATTESA = 1000;
  const lento = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const T = (ms) => (lento ? ms : 1);

  let ordine = [];
  let pos = 0;
  let gen = 0;
  let pausa = false;
  let attivo = null;     // { el, giro, attesa, barra }
  let pronto = null;     // il prossimo libro, preparato mentre il precedente e' in vista
  const originali = new Map();

  function mescola(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  const fine = (anim) => anim.finished.catch(() => {});

  // Sfondo: due strati; il nuovo colore va su quello nascosto, che compare con una dissolvenza (solo opacita').
  let fondoSopra = false;
  function cambiaFondo(colore) {
    const a = $('sl-fondo'), b = $('sl-fondo2');
    const sopra = fondoSopra ? a : b;   // quello che comparira'
    sopra.getAnimations().forEach((x) => x.cancel());
    sopra.style.background = colore;
    sopra.parentNode.insertBefore(sopra, $('sl-chiudi'));
    sopra.animate([{ opacity: 0 }, { opacity: 1 }], { duration: T(900), easing: 'ease-in-out', fill: 'forwards' });
    fondoSopra = !fondoSopra;
  }

  // Tinta dello sfondo: il colore della copertina mescolato al fondo chiaro dell'app.
  function tinta(hex) {
    const fondo = [245, 243, 239];
    if (!hex) return 'rgb(245,243,239)';
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return 'rgb(' + c.map((v, i) => Math.round(fondo[i] * 0.8 + v * 0.2)).join(',') + ')';
  }

  async function rapporto(o) {
    const noto = App.rapportoCop(o.id);
    if (noto) return noto;
    const url = window.Copertine.miniatura(o.id);
    if (url) {
      const img = new Image();
      img.src = url;
      try { await img.decode(); if (img.naturalHeight) return img.naturalWidth / img.naturalHeight; } catch (e) { /* niente */ }
    }
    const f = App.forma(o);
    return f.w ? f.w / f.h : 0.7;
  }

  async function crea(o) {
    const f = App.forma(o);
    const r = Math.min(Math.max(await rapporto(o), 0.4), 1.8);
    let H = Math.min(window.innerHeight * 0.52, 560);
    let W = H * r;
    const massimo = window.innerWidth * 0.78;
    if (W > massimo) { H *= massimo / W; W = massimo; }
    const D = Math.max(22, H * f.d / f.h);
    let colore = window.Colori.noto(o);
    const mini = window.Copertine.miniatura(o.id);
    if (!colore && mini) colore = await window.Colori.calcola(o, mini);
    const a = window.Colori.aspetto(colore);
    const url = originali.get(o.id) || mini;
    // decodificata prima di comparire, cosi' il browser non si ferma a meta' animazione
    if (url) { const im = new Image(); im.src = url; try { await im.decode(); } catch (e) { /* niente */ } }
    const el = document.createElement('div');
    el.className = 'sl-libro';
    // centrato in modo assoluto: due libri in scena insieme non si spingono a vicenda
    el.style.cssText = `width:${W}px;height:${H}px;margin:${-H / 2}px 0 0 ${-W / 2}px`;
    el.innerHTML =
      `<div class="sl-3d" style="width:${W}px;height:${H}px">` +
      `<div class="sl-f sl-fronte" style="width:${W}px;height:${H}px;transform:translateZ(${D / 2}px);${url ? `background-image:url('${url}')` : ''}">` +
      (url ? '' : `<span class="ph">${App.esc(o.title)}</span>`) + '</div>' +
      `<div class="sl-f sl-lato${a.bordo ? ' bordo' : ''}" style="width:${D}px;height:${H}px;left:${(W - D) / 2}px;transform:rotateY(-90deg) translateZ(${W / 2}px);background:${a.sfondo};color:${a.testo}">` +
      `<span style="font-size:${Math.max(11, Math.min(18, Math.floor(D * 0.45)))}px">${App.esc(o.title)}</span></div></div>` +
      '';
    return { el, colore };
  }

  // Copertina a piena risoluzione per lo schermo grande (questa e la prossima).
  function preparaOriginale(id) {
    const o = window.Archivio.trova(id);
    if (!o || !o.cover_file || originali.has(id)) return;
    window.Copertine.originale(o).then(async (u) => {
      if (!u) return;
      const im = new Image();
      im.src = u;
      try { await im.decode(); } catch (e) { return; }
      originali.set(id, u);
      // sul libro in scena si cambia solo mentre e' fermo sulla copertina (mai durante un movimento)
      const f = attivo && attivo.id === id && attivo.attesa && attivo.el.querySelector('.sl-fronte');
      if (f) f.style.backgroundImage = `url('${u}')`;
    });
  }

  function testo(o) {
    const anno = App.valore(o, 'year');
    $('sl-titolo').textContent = o.title || '—';
    $('sl-autore').textContent = App.autori(o);
    $('sl-editore').textContent = [o.publisher, anno].filter(Boolean).join(' · ');
    $('sl-conta').textContent = (pos + 1) + ' / ' + ordine.length;
  }

  // Uscita: il libro ruota sul dorso e, mentre ruota, comincia gia' a scivolare via.
  async function esci(v, dir) {
    if (!v) return;
    const giro = v.el.querySelector('.sl-3d');
    // La rotazione parte esplicitamente da dove si trova il libro: senza questo il browser saltava subito al dorso.
    const ora = getComputedStyle(giro).transform;
    giro.style.transform = ora === 'none' ? 'rotateY(0deg)' : ora;
    giro.getAnimations().forEach((x) => x.cancel());
    if (v.barra) v.barra.cancel();
    giro.animate([{ transform: giro.style.transform }, { transform: 'rotateY(90deg)' }], { duration: T(700), easing: 'ease-in-out', fill: 'forwards' });
    v.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: T(450), delay: T(750), easing: 'ease-in', fill: 'forwards' });
    await fine(v.el.animate([{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${-dir * 65}vw,0,0)` }],
      { duration: T(1000), delay: T(200), easing: 'cubic-bezier(.55,0,.75,.45)', fill: 'forwards' }));
    v.el.remove();
  }

  async function mostra(i, dir) {
    if (!ordine.length) return;
    const g = ++gen;
    pos = (i + ordine.length) % ordine.length;
    const o = window.Archivio.trova(ordine[pos]);
    preparaOriginale(ordine[pos]);
    preparaOriginale(ordine[(pos + 1) % ordine.length]);
    const nuovo = await (pronto && pronto.id === o.id ? pronto.p : crea(o));
    pronto = null;
    if (g !== gen) return;
    const vecchio = attivo;
    attivo = null;
    $('sl-testo').classList.remove('su');
    // Il vecchio parte e il nuovo arriva insieme, come su un nastro: niente pause in mezzo.
    esci(vecchio, dir);
    cambiaFondo(tinta(nuovo.colore));
    const giro = nuovo.el.querySelector('.sl-3d');
    giro.style.transform = 'rotateY(90deg)';
    $('sl-scena').appendChild(nuovo.el);
    attivo = { id: o.id, el: nuovo.el };
    const ritardo = vecchio ? 300 : 0;
    nuovo.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: T(350), delay: T(ritardo), easing: 'ease-out', fill: 'backwards' });
    nuovo.el.animate([{ transform: `translate3d(${dir * 65}vw,0,0)` }, { transform: 'translate3d(0,0,0)' }],
      { duration: T(950), delay: T(ritardo), easing: 'cubic-bezier(.25,.55,.3,1)', fill: 'backwards' });
    // comincia a girare sulla copertina mentre rallenta, prima di fermarsi
    const gira = giro.animate([{ transform: 'rotateY(90deg)' }, { transform: 'rotateY(0deg)' }],
      { duration: T(750), delay: T(ritardo + 500), easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' });
    setTimeout(() => { if (g === gen) { testo(o); $('sl-testo').classList.add('su'); } }, T(ritardo + 550));
    await fine(gira);
    if (g !== gen) return;
    // in vista: si inclina piano, come tenuto in mano; la barra in basso segna il tempo
    attivo.attesa = giro.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-9deg) rotateX(3deg)' }],
      { duration: ATTESA, easing: 'ease-in-out', fill: 'forwards' });
    attivo.barra = $('sl-barra').animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: ATTESA, fill: 'forwards' });
    if (pausa) { attivo.attesa.pause(); attivo.barra.pause(); }
    const id2 = ordine[(pos + 1) % ordine.length];
    pronto = { id: id2, p: crea(window.Archivio.trova(id2)) };
    await fine(attivo.barra);
    if (g !== gen || !$('slide').open) return;
    if (attivo && attivo.barra && attivo.barra.playState === 'finished') mostra(pos + 1, 1);
  }

  function segPausa() {
    $('sl-pausa').setAttribute('aria-label', pausa ? 'Riprendi' : 'Pausa');
    $('sl-pausa').textContent = pausa ? '▶' : '❚❚';
  }

  function cambiaPausa() {
    pausa = !pausa;
    segPausa();
    if (attivo && attivo.attesa) {
      [attivo.attesa, attivo.barra].forEach((x) => (pausa ? x.pause() : x.play()));
    }
  }

  function apri() {
    const L = App.elenco();
    if (!L.length) { App.messaggio('Nessun oggetto da mostrare.', 'errore'); return; }
    ordine = mescola(L.map((o) => o.id));
    pos = 0;
    pausa = false;
    segPausa();
    $('sl-scena').innerHTML = '';
    attivo = null;
    $('slide').showModal();
    mostra(0, 1);
  }

  function chiudi() {
    gen++;
    attivo = null;
    pronto = null;
    $('sl-scena').getAnimations({ subtree: true }).forEach((a) => a.cancel());
    $('sl-barra').getAnimations().forEach((a) => a.cancel());
    $('sl-scena').innerHTML = '';
  }

  $('sl-chiudi').onclick = () => $('slide').close();
  $('slide').addEventListener('close', chiudi);
  $('sl-prec').onclick = () => mostra(pos - 1, -1);
  $('sl-succ').onclick = () => mostra(pos + 1, 1);
  $('sl-pausa').onclick = cambiaPausa;
  // Vai al libro: chiude lo slideshow e lo apre sullo scaffale.
  $('sl-vai').onclick = () => {
    const id = ordine[pos];
    $('slide').close();
    App.mostraSulloScaffale(id);
  };
  $('slide').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); mostra(pos + 1, 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); mostra(pos - 1, -1); }
    if (e.key === ' ') { e.preventDefault(); cambiaPausa(); }
  });
  // Scorrimento col dito sul telefono.
  let inizio = null;
  $('sl-scena').addEventListener('pointerdown', (e) => { inizio = e.clientX; });
  $('sl-scena').addEventListener('pointerup', (e) => {
    if (inizio === null) return;
    const d = e.clientX - inizio;
    inizio = null;
    if (d < -50) mostra(pos + 1, 1);
    else if (d > 50) mostra(pos - 1, -1);
  });

  window.Slideshow = { apri };
})();
