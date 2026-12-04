// ZIP minimo, senza librerie: scrittura senza compressione (le JPEG sono gia' compresse)
// e lettura di file "stored" o "deflate" (questi con DecompressionStream del browser).
(function () {
  'use strict';

  const TABELLA = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(byte) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < byte.length; i++) c = TABELLA[(c ^ byte[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function dataDos(d) {
    const ora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const giorno = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { ora, giorno };
  }

  // file: [{ nome, dati: Uint8Array }] -> Blob ZIP
  function crea(file) {
    const enc = new TextEncoder();
    const { ora, giorno } = dataDos(new Date());
    const parti = [];
    const centrale = [];
    let posizione = 0;
    file.forEach((f) => {
      const nome = enc.encode(f.nome);
      const crc = crc32(f.dati);
      const dim = f.dati.length;
      const locale = new DataView(new ArrayBuffer(30));
      locale.setUint32(0, 0x04034b50, true);
      locale.setUint16(4, 20, true);
      locale.setUint16(6, 0x0800, true); // nomi in UTF-8
      locale.setUint16(8, 0, true);      // nessuna compressione
      locale.setUint16(10, ora, true);
      locale.setUint16(12, giorno, true);
      locale.setUint32(14, crc, true);
      locale.setUint32(18, dim, true);
      locale.setUint32(22, dim, true);
      locale.setUint16(26, nome.length, true);
      parti.push(locale.buffer, nome, f.dati);

      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, 20, true);
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x0800, true);
      c.setUint16(10, 0, true);
      c.setUint16(12, ora, true);
      c.setUint16(14, giorno, true);
      c.setUint32(16, crc, true);
      c.setUint32(20, dim, true);
      c.setUint32(24, dim, true);
      c.setUint16(28, nome.length, true);
      c.setUint32(42, posizione, true);
      centrale.push(c.buffer, nome);
      posizione += 30 + nome.length + dim;
    });
    const dimCentrale = centrale.reduce((s, x) => s + (x.byteLength || x.length), 0);
    const fine = new DataView(new ArrayBuffer(22));
    fine.setUint32(0, 0x06054b50, true);
    fine.setUint16(8, file.length, true);
    fine.setUint16(10, file.length, true);
    fine.setUint32(12, dimCentrale, true);
    fine.setUint32(16, posizione, true);
    return new Blob(parti.concat(centrale, [fine.buffer]), { type: 'application/zip' });
  }

  async function inflate(byte) {
    const flusso = new Blob([byte]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(flusso).arrayBuffer());
  }

  // Legge un ZIP: restituisce [{ nome, leggi: () => Promise<Uint8Array> }] (solo file, niente cartelle).
  async function leggi(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const v = new DataView(buf.buffer);
    let fine = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { fine = i; break; }
    }
    if (fine < 0) throw new Error('Il file non è uno ZIP valido.');
    let quanti = v.getUint16(fine + 10, true);
    let inizio = v.getUint32(fine + 16, true);
    // ZIP64 (archivi grandi o con molti file)
    if ((quanti === 0xFFFF || inizio === 0xFFFFFFFF) && fine >= 20 && v.getUint32(fine - 20, true) === 0x07064b50) {
      const fine64 = Number(v.getBigUint64(fine - 12, true));
      quanti = Number(v.getBigUint64(fine64 + 32, true));
      inizio = Number(v.getBigUint64(fine64 + 48, true));
    }
    const dec = new TextDecoder();
    const voci = [];
    let p = inizio;
    for (let n = 0; n < quanti; n++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP danneggiato.');
      const metodo = v.getUint16(p + 10, true);
      let compresso = v.getUint32(p + 20, true);
      let dimensione = v.getUint32(p + 24, true);
      const lNome = v.getUint16(p + 28, true);
      const lExtra = v.getUint16(p + 30, true);
      const lCommento = v.getUint16(p + 32, true);
      let locale = v.getUint32(p + 42, true);
      const nome = dec.decode(buf.subarray(p + 46, p + 46 + lNome));
      // Campo extra ZIP64 per dimensioni/posizioni oltre 4 GB
      let e = p + 46 + lNome;
      const eFine = e + lExtra;
      while (e + 4 <= eFine) {
        const id = v.getUint16(e, true);
        const l = v.getUint16(e + 2, true);
        if (id === 0x0001) {
          let q = e + 4;
          if (dimensione === 0xFFFFFFFF) { dimensione = Number(v.getBigUint64(q, true)); q += 8; }
          if (compresso === 0xFFFFFFFF) { compresso = Number(v.getBigUint64(q, true)); q += 8; }
          if (locale === 0xFFFFFFFF) { locale = Number(v.getBigUint64(q, true)); }
        }
        e += 4 + l;
      }
      p += 46 + lNome + lExtra + lCommento;
      if (nome.endsWith('/')) continue;
      voci.push({
        nome,
        dimensione,
        leggi: async () => {
          const dati = locale + 30 + v.getUint16(locale + 26, true) + v.getUint16(locale + 28, true);
          const grezzi = buf.subarray(dati, dati + compresso);
          if (metodo === 0) return grezzi;
          if (metodo === 8) return inflate(grezzi);
          throw new Error('Compressione non supportata in ' + nome);
        }
      });
    }
    return voci;
  }

  window.Zip = { crea, leggi };
})();
