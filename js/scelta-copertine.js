// Scelta manuale della copertina: griglia di candidate con risoluzione in pixel e fonte.
// La copertina attuale e' sempre la prima e resta selezionata finche' l'utente non ne sceglie un'altra;
// la candidata migliore viene solo evidenziata ("consigliata, da confermare").
// Fonti automatiche: Open Library. Per Google Immagini e Amazon solo link di ricerca: l'immagine la sceglie
// e la salva l'utente, poi la carica con "Carica immagine" (anche dalla fotocamera del telefono).
(function () {
  'use strict';

  // Amazon: il paese si sceglie accanto al pulsante e viene ricordato su questo dispositivo.
  const AMAZON = { fr: 'https://www.amazon.fr', us: 'https://www.amazon.com', uk: 'https://www.amazon.co.uk', it: 'https://www.amazon.it' };
  const CHIAVE_AMAZON = 'libreria.amazon';
  const paeseAmazon = () => (AMAZON[localStorage.getItem(CHIAVE_AMAZON)] ? localStorage.getItem(CHIAVE_AMAZON) : 'fr');
  const LATO_MASSIMO = 2000; // le foto del telefono vengono ridotte a questo lato massimo

  // Converte (e se serve riduce) un'immagine in JPEG.
  async function inJpeg(blob, forza) {
    const bm = await createImageBitmap(blob);
    const s = Math.min(1, LATO_MASSIMO / Math.max(bm.width, bm.height));
    if (!forza && s === 1 && blob.type === 'image/jpeg') return { blob, w: bm.width, h: bm.height };
    const w = Math.round(bm.width * s);
    const h = Math.round(bm.height * s);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bm, 0, 0, w, h);
    const nuovo = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.9));
    return { blob: nuovo, w, h };
  }

  // opzioni:
  //   dati()         -> { titolo, autori, codici: [...], amazon: categoria di ricerca Amazon }
  //   cercaCopertine() -> Promise<[{ url, fonte }]> candidate trovabili subito (facoltativo)
  //   attuale        -> Promise<{ url, etichetta }> | null
  //   conferma(scelta) -> Promise; scelta = { blob, fonte, w, h }
  //   testoConferma  -> testo del pulsante
  function crea(opzioni) {
    const esc = window.App.esc;
    let el = null;
    const candidati = []; // { url, fonte, w, h, blob?, attuale? }
    let selezionato = -1; // nessuna scelta finche' l'utente non clicca (o finche' non c'e' una copertina attuale)
    let messaggio = '';
    let occupato = false;

    function consigliato() {
      const att = candidati.find((c) => c.attuale);
      let migliore = -1;
      let area = att ? att.w * att.h * 1.2 : 0;
      candidati.forEach((c, i) => {
        if (c.attuale || !c.w) return;
        if (att && Math.abs(c.w / c.h - att.w / att.h) > 0.15 * (att.w / att.h)) return;
        if (c.w * c.h > area) { area = c.w * c.h; migliore = i; }
      });
      return migliore;
    }

    function aggiungi(c) {
      if (candidati.some((x) => x.url === c.url)) return;
      if (!c.w) {
        const img = new Image();
        img.onload = () => {
          if (img.naturalWidth < 50 || img.naturalHeight < 50) return; // segnaposto vuoti
          if (candidati.some((x) => x.fonte === c.fonte && x.w === img.naturalWidth && x.h === img.naturalHeight)) return; // doppione
          c.w = img.naturalWidth; c.h = img.naturalHeight;
          candidati.push(c);
          disegna();
        };
        img.src = c.url;
        return;
      }
      candidati.push(c);
      disegna();
    }

    function disegna() {
      if (!el || !el.isConnected) return;
      const cons = consigliato();
      el.innerHTML =
        '<div class="online"><h3>Copertina</h3>' +
        '<div class="griglia-cop">' + (candidati.length ? candidati.map((c, i) =>
          `<button type="button" class="cop-c${i === selezionato ? ' on' : ''}" data-i="${i}">` +
          `<span class="t"><img src="${esc(c.url)}" alt=""></span>` +
          `<span>${c.w}×${c.h} px</span><span>${esc(c.attuale ? 'Attuale' : c.fonte)}</span>` +
          (i === cons ? '<span class="cons">Consigliata · da confermare</span>' : '') + '</button>').join('')
          : '<p class="nota">Nessuna immagine per ora.</p>') + '</div>' +
        '<p class="nota">Cerco su Open Library le copertine di questo codice. Per altre fonti apri la ricerca, salva l\'immagine che preferisci (niente foto 3D) e caricala qui.</p>' +
        '<div class="row">' +
        '<label class="bottone">Carica immagine<input type="file" accept="image/*" data-carica hidden></label>' +
        '<button type="button" data-cerca="google">Google Immagini ↗</button>' +
        '<span class="amazon"><button type="button" data-cerca="amazon">Amazon ↗</button>' +
        '<select data-paese aria-label="Paese di Amazon">' +
        Object.keys(AMAZON).map((k) => `<option value="${k}"${k === paeseAmazon() ? ' selected' : ''}>${k.toUpperCase()}</option>`).join('') +
        '</select></span>' +
        '</div>' +
        (opzioni.senzaConferma
          ? `<p class="nota">${selezionato >= 0 ? 'Userò la copertina selezionata.' : 'Nessuna copertina selezionata: clicca quella che vuoi usare.'}</p>`
          : `<div class="row"><button type="button" class="primario" data-conferma${occupato || !candidati[selezionato] || candidati[selezionato].attuale ? ' disabled' : ''}>` +
            `${esc(opzioni.testoConferma || 'Usa la copertina selezionata')}</button></div>`) +
        (messaggio ? `<p class="nota">${esc(messaggio)}</p>` : '') + '</div>';

      // I link si compongono al clic, con titolo e autore scritti in quel momento.
      el.querySelectorAll('[data-cerca]').forEach((b) => {
        b.onclick = () => {
          const d = opzioni.dati();
          const ricerca = [d.titolo, String(d.autori || '').split('\n')[0]].filter(Boolean).join(' ').trim();
          if (!ricerca && !d.codici.length) { messaggio = 'Scrivi prima titolo e autore.'; disegna(); return; }
          const url = b.dataset.cerca === 'google'
            ? 'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(ricerca || d.codici[0])
            : AMAZON[paeseAmazon()] + '/s?k=' + encodeURIComponent(d.codici[0] || ricerca) + '&i=' + (d.amazon || 'stripbooks');
          window.open(url, '_blank', 'noopener');
        };
      });
      el.querySelector('[data-paese]').onchange = (e) => localStorage.setItem(CHIAVE_AMAZON, e.target.value);
      el.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => { selezionato = +b.dataset.i; messaggio = ''; disegna(); }; });
      el.querySelector('[data-carica]').onchange = async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          const j = await inJpeg(f, true);
          const c = { url: URL.createObjectURL(j.blob), blob: j.blob, w: j.w, h: j.h, fonte: 'Caricata da te' };
          candidati.push(c);
          selezionato = candidati.length - 1;
          disegna();
        } catch (x) { messaggio = 'Immagine non leggibile (formato non supportato?).'; disegna(); }
      };
      const bc = el.querySelector('[data-conferma]');
      if (bc) bc.onclick = conferma;
    }

    async function conferma() {
      const c = candidati[selezionato];
      if (!c || c.attuale) return;
      occupato = true;
      messaggio = 'Salvataggio della copertina…';
      disegna();
      try {
        let blob = c.blob;
        if (!blob) {
          const r = await fetch(c.url);
          if (!r.ok) throw new Error('immagine non scaricabile (' + r.status + ')');
          blob = await r.blob();
        }
        const j = await inJpeg(blob, false);
        await opzioni.conferma({ blob: j.blob, fonte: c.fonte, w: j.w, h: j.h });
        candidati.forEach((x) => { x.attuale = false; });
        c.attuale = true;
        messaggio = 'Copertina salvata. La precedente è conservata in Dropbox.';
      } catch (e) {
        console.error(e);
        messaggio = 'Copertina non salvata: ' + (e.message || e);
      }
      occupato = false;
      disegna();
    }

    // Candidate da Open Library: per codice ISBN e per id di copertina.
    function cercaOnline() {
      if (!opzioni.cercaCopertine || !navigator.onLine) return;
      Promise.resolve(opzioni.cercaCopertine())
        .then((lista) => (lista || []).forEach((c) => aggiungi({ url: c.url, fonte: c.fonte })))
        .catch((e) => console.warn('Copertine online non disponibili', e));
    }

    async function prepara() {
      const att = opzioni.attuale ? await opzioni.attuale() : null;
      if (att && att.url) {
        const img = new Image();
        img.src = att.url;
        try { await img.decode(); } catch (e) { /* ignora */ }
        candidati.unshift({ url: att.url, fonte: att.etichetta || 'Attuale', w: img.naturalWidth, h: img.naturalHeight, attuale: true });
        selezionato = 0;
      }
      disegna();
      cercaOnline();
    }

    return {
      monta(nuovo) { el = nuovo; disegna(); },
      prepara,
      aggiungiUrl(urls, fonte) { urls.forEach((url) => aggiungi({ url, fonte })); },
      aggiungiImmagine(blob, fonte) {
        return inJpeg(blob, true).then((j) => {
          candidati.push({ url: URL.createObjectURL(j.blob), blob: j.blob, w: j.w, h: j.h, fonte });
          selezionato = candidati.length - 1;
          disegna();
        });
      },
      scelta() { const c = candidati[selezionato]; return c && !c.attuale ? c : null; },
      cercaOnline
    };
  }

  window.SceltaCopertine = { crea, inJpeg };
})();
