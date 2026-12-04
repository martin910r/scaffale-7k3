// Ritaglio dei margini bianchi delle copertine (al massimo 12% per lato).
// Non distruttivo: la copertina ritagliata e' un file NUOVO in Dropbox; l'originale resta e si puo' tornare indietro.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const MASSIMO = 0.12;   // limite per lato
  const MINIMO = 0.01;    // sotto l'1% non vale la pena ritagliare
  const LATO_ANALISI = 400;
  // Nel controllo di tutte le copertine si preselezionano solo i margini piccoli: quelli grandi
  // spesso sono una cornice bianca che fa parte della grafica.
  const PRESELEZIONE = 0.05;
  const daControllare = (m) => m.dubbio || Math.max(m.l, m.t, m.r, m.b) > PRESELEZIONE;

  // Pixel "bianco": chiaro e quasi senza colore (tollera la compressione JPEG e il bianco un po' ingiallito).
  const chiaro = (d, i) => {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    return Math.min(r, g, b) >= 225 && Math.max(r, g, b) - Math.min(r, g, b) <= 30;
  };

  async function bitmap(src) {
    const blob = src instanceof Blob ? src : await (await fetch(src)).blob();
    return { bm: await createImageBitmap(blob), blob };
  }

  // Margini in frazioni dell'immagine: { l, t, r, b, dubbio } oppure null se non c'e' nulla da togliere.
  // "dubbio": un lato arriva al limite del 12% (forse e' la grafica della copertina, non un margine).
  async function analizza(src) {
    const { bm } = await bitmap(src);
    const s = Math.min(1, LATO_ANALISI / Math.max(bm.width, bm.height));
    const w = Math.max(1, Math.round(bm.width * s));
    const h = Math.max(1, Math.round(bm.height * s));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(bm, 0, 0, w, h);
    const d = cx.getImageData(0, 0, w, h).data;

    const rigaBianca = (y, x0, x1) => { let n = 0; for (let x = x0; x < x1; x++) if (chiaro(d, (y * w + x) * 4)) n++; return n >= 0.97 * (x1 - x0); };
    const colonnaBianca = (x, y0, y1) => { let n = 0; for (let y = y0; y < y1; y++) if (chiaro(d, (y * w + x) * 4)) n++; return n >= 0.97 * (y1 - y0); };

    const maxV = Math.floor(h * MASSIMO);
    const maxO = Math.floor(w * MASSIMO);
    let t = 0; while (t < maxV && rigaBianca(t, 0, w)) t++;
    let b = 0; while (b < maxV && rigaBianca(h - 1 - b, 0, w)) b++;
    let l = 0; while (l < maxO && colonnaBianca(l, t, h - b)) l++;
    let r = 0; while (r < maxO && colonnaBianca(w - 1 - r, t, h - b)) r++;

    const m = { l: l / w, t: t / h, r: r / w, b: b / h };
    m.dubbio = (t >= maxV && maxV > 0) || (b >= maxV && maxV > 0) || (l >= maxO && maxO > 0) || (r >= maxO && maxO > 0);
    if (Math.max(m.l, m.t, m.r, m.b) < MINIMO) return null;
    return m;
  }

  // Ritaglia l'immagine a piena risoluzione e la restituisce in JPEG.
  async function ritaglia(src, m) {
    const { bm } = await bitmap(src);
    const x = Math.round(bm.width * m.l), y = Math.round(bm.height * m.t);
    const w = bm.width - x - Math.round(bm.width * m.r);
    const h = bm.height - y - Math.round(bm.height * m.b);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bm, x, y, w, h, 0, 0, w, h);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.92));
    return { blob, w, h };
  }

  const perc = (f) => Math.round(f * 1000) / 10 + '%';
  const descrivi = (m) => ['sopra ' + perc(m.t), 'sotto ' + perc(m.b), 'sinistra ' + perc(m.l), 'destra ' + perc(m.r)].join(' · ');

  // Anteprima: l'immagine con le parti che verrebbero tolte coperte da un velo a righe.
  function anteprima(url, m, classe) {
    return `<div class="rit-ant ${classe || ''}"><img src="${url}" alt="">` +
      `<div class="rit-box" style="left:${m.l * 100}%;top:${m.t * 100}%;right:${m.r * 100}%;bottom:${m.b * 100}%"></div></div>`;
  }

  // ---------- nella scheda: un oggetto alla volta ----------
  async function pannello(id, el) {
    const App = window.App;
    const o = window.Archivio.trova(id);
    el.innerHTML = '<p class="nota">Cerco i margini bianchi sulla copertina a piena risoluzione…</p>';
    try {
      const url = await window.Copertine.originale(o);
      if (!url) { el.innerHTML = '<p class="nota errore">Copertina non disponibile.</p>'; return; }
      const m = await analizza(url);
      if (!m) { el.innerHTML = '<p class="nota ok">Nessun margine bianco da togliere su questa copertina.</p>'; return; }
      el.innerHTML = '<div class="online"><h3>Ritaglio dei margini bianchi</h3>' +
        anteprima(url, m, 'grande') +
        `<p class="nota">Da togliere: ${descrivi(m)}. Le zone velate di rosso verranno tolte.</p>` +
        (m.dubbio ? '<p class="nota errore">Un lato arriva al limite del 12%: forse il bianco fa parte della grafica. Controlla bene l\'anteprima.</p>' : '') +
        '<div class="row"><button type="button" class="primario" id="rit-applica">Ritaglia</button><button type="button" id="rit-annulla">Annulla</button></div>' +
        '<p class="nota">La copertina attuale resta in Dropbox: potrai tornare indietro.</p></div>';
      $('rit-annulla').onclick = () => { el.innerHTML = ''; };
      $('rit-applica').onclick = async () => {
        $('rit-applica').disabled = true;
        el.querySelector('.nota').textContent = 'Ritaglio e salvo in Dropbox…';
        try {
          const nuovo = await ritaglia(url, m);
          await App.salvaCopertina(id, nuovo.blob, { ritaglio: true });
          el.innerHTML = '<p class="nota ok">Margini ritagliati.</p>';
        } catch (e) {
          console.error(e);
          el.innerHTML = '<p class="nota errore">Ritaglio non riuscito: ' + App.esc(e.message || e) + '</p>';
        }
      };
    } catch (e) {
      console.error(e);
      el.innerHTML = '<p class="nota errore">Analisi non riuscita: ' + App.esc(e.message || e) + '</p>';
    }
  }

  // ---------- controllo di tutte le copertine di una sezione ----------
  let trovati = [];
  let fermare = false;

  function stato(t, tipo) { const s = $('rit-stato'); if (s) { s.textContent = t || ''; s.className = 'nota' + (tipo ? ' ' + tipo : ''); } }

  async function controllaTutte() {
    const App = window.App;
    const tipo = App.tipo();
    const L = window.Archivio.oggetti().filter((o) => window.Tipi.chiaveDi(o) === tipo && !o.deleted && o.cover_file && window.Copertine.miniatura(o.id));
    trovati = [];
    fermare = false;
    $('rit-avvia').disabled = true;
    $('rit-risultati').innerHTML = '';
    let n = 0;
    for (const o of L) {
      if (fermare) break;
      if (++n % 20 === 0 || n === L.length) stato('Controllo le copertine: ' + n + ' di ' + L.length + '… trovate ' + trovati.length);
      try {
        const m = await analizza(window.Copertine.miniatura(o.id));
        if (m) trovati.push({ o, m });
      } catch (e) { console.warn('Analisi non riuscita', o.id, e); }
    }
    $('rit-avvia').disabled = false;
    stato(trovati.length
      ? trovati.length + ' copertine con margini bianchi su ' + L.length + ' controllate. Quelle "da controllare" non sono selezionate.'
      : 'Nessuna copertina con margini bianchi su ' + L.length + ' controllate.', 'ok');
    disegnaRisultati();
  }

  function disegnaRisultati() {
    const App = window.App;
    if (!trovati.length) { $('rit-risultati').innerHTML = ''; return; }
    $('rit-risultati').innerHTML =
      '<div class="row"><button type="button" id="rit-tutte">Seleziona tutte</button><button type="button" id="rit-nessuna">Nessuna</button></div>' +
      '<div class="rit-griglia">' + trovati.map((x, i) =>
        `<label class="rit-c"><input type="checkbox" data-i="${i}"${daControllare(x.m) ? '' : ' checked'}>` +
        anteprima(window.Copertine.miniatura(x.o.id), x.m) +
        `<span class="t">${App.esc(x.o.title)}</span>` +
        `<span class="nota">${daControllare(x.m) ? '<b class="errore">da controllare</b> · ' : ''}${Math.round(Math.max(x.m.l, x.m.t, x.m.r, x.m.b) * 100)}% max</span></label>`).join('') +
      '</div><div class="row azioni-fisse"><button type="button" class="primario" id="rit-applica-tutte">Ritaglia le selezionate</button></div>';
    const conta = () => { const k = $('rit-risultati').querySelectorAll('[data-i]:checked').length; $('rit-applica-tutte').textContent = 'Ritaglia le selezionate (' + k + ')'; $('rit-applica-tutte').disabled = !k; };
    $('rit-risultati').querySelectorAll('[data-i]').forEach((c) => { c.onchange = conta; });
    $('rit-tutte').onclick = () => { $('rit-risultati').querySelectorAll('[data-i]').forEach((c) => { c.checked = true; }); conta(); };
    $('rit-nessuna').onclick = () => { $('rit-risultati').querySelectorAll('[data-i]').forEach((c) => { c.checked = false; }); conta(); };
    $('rit-applica-tutte').onclick = applicaSelezionate;
    conta();
  }

  async function applicaSelezionate() {
    const App = window.App;
    const scelti = Array.from($('rit-risultati').querySelectorAll('[data-i]:checked')).map((c) => trovati[+c.dataset.i]);
    if (!scelti.length || !confirm('Ritagliare ' + scelti.length + ' copertine?\nLe copertine attuali restano in Dropbox: per ognuna potrai tornare indietro dalla scheda.')) return;
    $('rit-applica-tutte').disabled = true;
    $('rit-avvia').disabled = true;
    let ok = 0, salt = 0, err = 0, n = 0;
    for (const x of scelti) {
      if (fermare) break;
      stato('Ritaglio ' + (++n) + ' di ' + scelti.length + ' (scarico la copertina a piena risoluzione)…');
      try {
        const url = await window.Copertine.originale(x.o);
        // Ricontrollo sull'originale: la miniatura e' piccola e meno precisa.
        const m = url ? await analizza(url) : null;
        if (!m) { salt++; continue; }
        const nuovo = await ritaglia(url, m);
        await App.salvaCopertina(x.o.id, nuovo.blob, { ritaglio: true, silenzioso: true });
        ok++;
      } catch (e) { console.error(e); err++; }
    }
    trovati = [];
    $('rit-risultati').innerHTML = '';
    $('rit-avvia').disabled = false;
    App.render();
    stato(ok + ' copertine ritagliate' + (salt ? ', ' + salt + ' saltate (a piena risoluzione non c\'era margine)' : '') + (err ? ', ' + err + ' non riuscite' : '') + '.', err ? 'errore' : 'ok');
  }

  function apri() {
    const t = window.Tipi.di(window.App.tipo());
    $('rit-corpo').innerHTML =
      '<h2>Margini bianchi</h2>' +
      `<p class="nota">Controllo le copertine di <b>${window.App.esc(t.nome)}</b> e ti mostro quelle con bordi bianchi (al massimo il 12% per lato). ` +
      'Scegli tu quali ritagliare. Le copertine attuali restano in Dropbox e dalla scheda puoi sempre tornare indietro.</p>' +
      '<div class="row"><button type="button" class="primario" id="rit-avvia">Controlla le copertine</button></div>' +
      '<p id="rit-stato" class="nota" role="status"></p><div id="rit-risultati"></div>';
    $('rit-avvia').onclick = controllaTutte;
    trovati = [];
    fermare = false;
    $('ritaglio').showModal();
  }

  $('rit-chiudi').onclick = () => { fermare = true; $('ritaglio').close(); };
  $('ritaglio').addEventListener('close', () => { fermare = true; });

  window.Ritaglio = { analizza, ritaglia, pannello, apri };
})();
