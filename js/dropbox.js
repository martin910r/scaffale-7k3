// Collegamento a Dropbox con OAuth 2 "code flow + PKCE" (nessun segreto nel codice).
// L'app vede solo la sua cartella: Dropbox/Apps/<nome app>/
// Documentazione: https://docs.dropboxapi.com/dropbox-api/docs/oauth
(function () {
  'use strict';

  // App key: pubblica per natura (identifica l'app, non da' accesso senza il login dell'utente).
  const APP_KEY = '5lrqlno3814zipm';

  const URL_AUTORIZZA = 'https://www.dropbox.com/oauth2/authorize';
  const URL_TOKEN = 'https://api.dropboxapi.com/oauth2/token';
  const API = 'https://api.dropboxapi.com/2/';
  const CONTENUTI = 'https://content.dropboxapi.com/2/';
  const CHIAVE_TOKEN = 'libreria.dropbox';
  const CHIAVE_PKCE = 'libreria.dropbox.pkce';

  // L'indirizzo di ritorno deve coincidere con uno dei "Redirect URIs" registrati nell'app Dropbox.
  function indirizzoRitorno() {
    return location.origin + location.pathname.replace(/index\.html$/, '');
  }

  function casuale(n) {
    const caratteri = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const byte = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(byte, (b) => caratteri[b % caratteri.length]).join('');
  }

  function base64url(buffer) {
    let s = '';
    for (const b of new Uint8Array(buffer)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function leggiToken() {
    try { return JSON.parse(localStorage.getItem(CHIAVE_TOKEN)); } catch (e) { return null; }
  }
  function salvaToken(t) { localStorage.setItem(CHIAVE_TOKEN, JSON.stringify(t)); }

  function collegato() { return !!(leggiToken() || {}).refresh_token; }

  // 1) Porta l'utente alla pagina di consenso di Dropbox.
  async function avviaLogin() {
    const verifier = casuale(64);
    const stato = casuale(24);
    const sfida = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    sessionStorage.setItem(CHIAVE_PKCE, JSON.stringify({ verifier, stato }));
    const p = new URLSearchParams({
      client_id: APP_KEY,
      response_type: 'code',
      redirect_uri: indirizzoRitorno(),
      code_challenge: sfida,
      code_challenge_method: 'S256',
      token_access_type: 'offline', // refresh token: niente riconnessioni frequenti
      state: stato
    });
    location.assign(URL_AUTORIZZA + '?' + p.toString());
  }

  async function richiestaToken(parametri) {
    const r = await fetch(URL_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(parametri)
    });
    const dati = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Dropbox: ' + (dati.error_description || dati.error || r.status));
    return dati;
  }

  // 2) Al ritorno da Dropbox: scambia il "code" con i token. Restituisce true se ha completato un login.
  async function completaLogin() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return false;
    // Toglie code/state dall'indirizzo, cosi' non restano nella cronologia.
    history.replaceState(null, '', indirizzoRitorno());
    if (q.has('error')) throw new Error('Accesso a Dropbox annullato (' + (q.get('error_description') || q.get('error')) + ')');

    const pkce = JSON.parse(sessionStorage.getItem(CHIAVE_PKCE) || 'null');
    sessionStorage.removeItem(CHIAVE_PKCE);
    if (!pkce || pkce.stato !== q.get('state')) throw new Error('Risposta di Dropbox non valida: riprova a collegarti.');

    const t = await richiestaToken({
      grant_type: 'authorization_code',
      code: q.get('code'),
      client_id: APP_KEY,
      code_verifier: pkce.verifier,
      redirect_uri: indirizzoRitorno()
    });
    salvaToken({
      access_token: t.access_token,
      scade: Date.now() + (t.expires_in - 60) * 1000,
      refresh_token: t.refresh_token,
      account_id: t.account_id
    });
    return true;
  }

  // Token di accesso valido (rinnovato con il refresh token quando scade).
  async function tokenValido(forza) {
    const t = leggiToken();
    if (!t || !t.refresh_token) throw new Error('Non collegato a Dropbox');
    if (!forza && t.access_token && Date.now() < t.scade) return t.access_token;
    const n = await richiestaToken({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: APP_KEY });
    t.access_token = n.access_token;
    t.scade = Date.now() + (n.expires_in - 60) * 1000;
    salvaToken(t);
    return t.access_token;
  }

  // Il JSON nell'intestazione Dropbox-API-Arg deve essere ASCII: i caratteri accentati vanno in \uXXXX.
  function argIntestazione(obj) {
    return JSON.stringify(obj).replace(/[\u007f-￿]/g, (c) => '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4));
  }

  class ErroreDropbox extends Error {
    constructor(stato, dati) {
      super((dati && dati.error_summary) || ('Errore Dropbox ' + stato));
      this.stato = stato;
      this.dati = dati;
      this.riepilogo = (dati && dati.error_summary) || '';
    }
  }

  // Esegue una chiamata; se il token e' scaduto lo rinnova e riprova una volta; rispetta i limiti di frequenza (429).
  async function chiama(url, opzioni, tentativo) {
    tentativo = tentativo || 0;
    const token = await tokenValido(tentativo === 1);
    const r = await fetch(url, Object.assign({}, opzioni, {
      headers: Object.assign({ Authorization: 'Bearer ' + token }, opzioni.headers)
    }));
    if (r.status === 401 && tentativo === 0) return chiama(url, opzioni, 1);
    if (r.status === 429 && tentativo < 3) {
      const attesa = Number(r.headers.get('Retry-After')) || 2;
      await new Promise((ok) => setTimeout(ok, attesa * 1000));
      return chiama(url, opzioni, tentativo + 2);
    }
    if (!r.ok) {
      const testo = await r.text();
      let dati = null;
      try { dati = JSON.parse(testo); } catch (e) { dati = { error_summary: testo }; }
      throw new ErroreDropbox(r.status, dati);
    }
    return r;
  }

  async function rpc(percorso, arg) {
    const r = await chiama(API + percorso, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(arg === undefined ? null : arg) // senza parametri Dropbox vuole "null"
    });
    return r.json();
  }

  // Scarica un file. Restituisce { blob, rev } oppure null se il file non esiste.
  async function scarica(percorso) {
    try {
      const r = await chiama(CONTENUTI + 'files/download', {
        method: 'POST',
        headers: { 'Dropbox-API-Arg': argIntestazione({ path: percorso }) }
      });
      const meta = JSON.parse(r.headers.get('Dropbox-API-Result') || '{}');
      return { blob: await r.blob(), rev: meta.rev };
    } catch (e) {
      if (e.riepilogo && e.riepilogo.startsWith('path/not_found')) return null;
      throw e;
    }
  }

  // Carica un file (fino a 150 MB per richiesta, limite di Dropbox).
  // rev: se indicato, scrive SOLO se il file in Dropbox ha ancora quel rev (altrimenti ErroreDropbox con conflitto).
  // rev === null: crea il file solo se non esiste gia'.
  async function carica(percorso, contenuto, rev) {
    const modo = rev ? { '.tag': 'update', update: rev } : { '.tag': 'add' };
    const r = await chiama(CONTENUTI + 'files/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': argIntestazione({ path: percorso, mode: modo, autorename: false, mute: true, strict_conflict: true })
      },
      body: contenuto
    });
    return r.json(); // contiene il nuovo rev
  }

  // Chiamata con parametri JSON nel corpo, ma sul server dei contenuti (es. miniature).
  async function rpcContenuti(percorso, arg) {
    const r = await chiama(CONTENUTI + percorso, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(arg)
    });
    return r.json();
  }

  function nonTrovato(e) { return !!(e && e.riepilogo && e.riepilogo.includes('not_found')); }

  // Metadati di un file (contiene rev); null se non esiste.
  async function metadati(percorso) {
    try { return await rpc('files/get_metadata', { path: percorso }); } catch (e) {
      if (nonTrovato(e)) return null;
      throw e;
    }
  }

  // Elenco completo di una cartella (segue le pagine successive).
  async function elencaCartella(percorso) {
    let r;
    try { r = await rpc('files/list_folder', { path: percorso, limit: 2000 }); } catch (e) {
      if (nonTrovato(e)) return [];
      throw e;
    }
    const voci = r.entries.slice();
    while (r.has_more) {
      r = await rpc('files/list_folder/continue', { cursor: r.cursor });
      voci.push(...r.entries);
    }
    return voci;
  }

  // Miniature JPEG di al massimo 25 file per chiamata (limite di Dropbox).
  // Restituisce un array nello stesso ordine: { blob, rev } oppure null se fallita.
  async function miniature(percorsi, dimensione) {
    const r = await rpcContenuti('files/get_thumbnail_batch', {
      entries: percorsi.map((p) => ({ path: p, format: 'jpeg', size: dimensione, mode: 'fitone_bestfit' }))
    });
    return r.entries.map((v) => {
      if (v['.tag'] !== 'success') return null;
      const bin = atob(v.thumbnail);
      const byte = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) byte[i] = bin.charCodeAt(i);
      return { blob: new Blob([byte], { type: 'image/jpeg' }), rev: v.metadata && v.metadata.rev };
    });
  }

  // Scarica un'intera cartella come file ZIP (un'unica richiesta; limite Dropbox: 10.000 file).
  async function scaricaCartellaZip(percorso) {
    const r = await chiama(CONTENUTI + 'files/download_zip', {
      method: 'POST',
      headers: { 'Dropbox-API-Arg': argIntestazione({ path: percorso }) }
    });
    return r.blob();
  }

  function eConflitto(errore) {
    return !!(errore && errore.riepilogo && errore.riepilogo.includes('/conflict'));
  }

  async function leggiJSON(percorso) {
    const f = await scarica(percorso);
    if (!f) return null;
    return { dati: JSON.parse(await f.blob.text()), rev: f.rev };
  }

  async function scriviJSON(percorso, dati, rev) {
    const blob = new Blob([JSON.stringify(dati, null, 1)], { type: 'application/json' });
    return carica(percorso, blob, rev);
  }

  async function scollega() {
    try { await rpc('auth/token/revoke'); } catch (e) { /* anche se fallisce, dimentichiamo i token */ }
    localStorage.removeItem(CHIAVE_TOKEN);
  }

  window.Dropbox = {
    collegato, avviaLogin, completaLogin, scollega,
    scarica, carica, leggiJSON, scriviJSON, eConflitto, ErroreDropbox,
    metadati, elencaCartella, miniature, scaricaCartellaZip
  };
})();
