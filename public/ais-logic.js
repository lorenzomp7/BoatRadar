// Logica AIS pura di BoatRadar, senza DOM né rete: la usa la pagina (window.AisLogic) e si può
// usare da Node (require('./public/ais-logic')). Ogni funzione è coperta da test/ais-logic.test.js.
// Per aggiungere una funzione: definiscila dentro l'involucro e aggiungila all'oggetto restituito.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.AisLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Categorie per colore e legenda (codici AIS del tipo di nave); l'ultima prende tutto il resto.
  // Punto 18: nove categorie (la vecchia «service» divisa in tug e authority, più le unità veloci), nell'ordine della
  // legenda. Colori ricavati dalla palette di Okabe-Ito, schiariti per la mappa scura: almeno 3:1 sul fondo senza tile e
  // sulla mappa invertita, coppie distinte in OKLab anche con protanopia, deuteranopia e tritanopia simulate
  // (test/simboli-logica.test.js; revisione del lotto A, 9: unità veloci, diporto e rimorchi cambiati per la tritanopia).
  const TYPES = [
    { key:'cargo',     label:'Cargo',            color:'#33e39a', test:t => t >= 70 && t <= 79 },
    { key:'tanker',    label:'Petroliera',       color:'#ff5a1f', test:t => t >= 80 && t <= 89 },
    { key:'passenger', label:'Passeggeri',       color:'#4a88ff', test:t => t >= 60 && t <= 69 },
    { key:'highspeed', label:'Unità veloce / aliscafo', color:'#c8b0fc', test:t => (t >= 40 && t <= 49) || (t >= 20 && t <= 29) },
    { key:'fishing',   label:'Pesca',            color:'#f5b01a', test:t => t === 30 },
    { key:'pleasure',  label:'Diporto / vela',   color:'#dc4cd4', test:t => t === 36 || t === 37 },
    { key:'tug',       label:'Rimorchio, pilota e servizi', color:'#d8f000', test:t => [31, 32, 33, 34, 50, 52, 53, 54, 56, 57].includes(t) },
    { key:'authority', label:'Soccorso, autorità e militari', color:'#ffffff', test:t => [35, 51, 55, 58, 59].includes(t) },
    { key:'other',     label:'Altro / sconosciuto',  color:'#868b93', test:() => true },
  ];
  // Chiavi di prima del punto 18 ancora accettate nei filtri (pagine vecchie, filtri salvati, link): solo per i tipi
  const TYPE_ALIASES = Object.freeze({ service: Object.freeze(['tug', 'authority']) });
  const typeOf = t => TYPES.find(x => x.test(t ?? -1));

  // Nome preciso del tipo di nave (codici AIS)
  function typeName(t) {
    const exact = { 30:'Peschereccio', 31:'Rimorchiatore', 32:'Rimorchiatore', 33:'Draga', 34:'Operazioni subacquee', 35:'Nave militare',
      36:'Barca a vela', 37:'Imbarcazione da diporto', 50:'Pilotina', 51:'Ricerca e soccorso', 52:'Rimorchiatore', 53:'Servizio portuale',
      54:'Antinquinamento', 55:'Forze dell\'ordine', 58:'Trasporto sanitario', 59:'Nave speciale' };
    if (exact[t]) return exact[t];
    if (t >= 20 && t <= 29) return 'Aliscafo / WIG';
    if (t >= 40 && t <= 49) return 'Unità veloce';
    if (t >= 60 && t <= 69) return 'Nave passeggeri';
    if (t >= 70 && t <= 79) return 'Nave cargo';
    if (t >= 80 && t <= 89) return 'Petroliera / cisterna';
    return null;
  }

  // Prua vera (TrueHeading, anche properties.heading di Digitraffic): interi 0-359, altrimenti null
  // (511 = non disponibile; 0 = nord è una prua valida)
  const validHeading = h => Number.isInteger(h) && h >= 0 && h <= 359 ? h : null;
  // In movimento: oltre 0,5 kn (sog 102.3 = non disponibile)
  const moving = p => p.sog > 0.5 && p.sog < 102.3;
  // Direzione della freccia: la prua vera se c'è, altrimenti la rotta solo per navi in movimento (cog 360 = n.d.)
  const heading = p => validHeading(p.heading) ?? (moving(p) && p.cog != null && p.cog < 360 ? p.cog : null);
  // Simbolo della nave: heading null = pallino; short = freccia corta, per una nave con la prua nota che non è in
  // moto, cioè ferma (all'ancora, ormeggiata) o con la velocità non nota, così non sembra in moto (come la legenda)
  // Punto 16: hollow = classe B (simbolo vuoto); fromCog = direzione presa dalla rotta, non dalla prua vera (sagoma
  // tratteggiata, punto 15)
  const symbol = p => ({ heading: heading(p), short: validHeading(p.heading) != null && !moving(p), hollow: p.cls === 'B',
    fromCog: validHeading(p.heading) == null && heading(p) != null });
  // Ferma (per il tooltip): velocità nota fino a 0,5 kn; velocità mancante o n.d. (102.3) = non si sa
  const stopped = p => typeof p.sog === 'number' && p.sog >= 0 && p.sog <= 0.5;

  // Lotto A (punti 16, 14, 15 + 64): simboli della mappa. Test in test/simboli-logica.test.js e test/pagina-simboli.test.js.
  // Punto 16: grandezza del simbolo per lunghezza (m): sotto 100 m 0,75, 100-200 m 0,9, oltre 200 m 1,1; non nota 0,75
  function lengthScale(len) {
    if (typeof len !== 'number' || !Number.isFinite(len) || len <= 0) return 0.75;
    return len < 100 ? 0.75 : len <= 200 ? 0.9 : 1.1;
  }
  // Simbolo di una nave a un dato zoom: { shape: 'dot'|'arrow'|'hull', r, hollow, hit, dashed, cx, cy }.
  // base: raggio di STYLE (4, selezionata 8). Zoom ≤ 5 punto da 0,6 × base (la selezionata resta freccia); 6-11 freccia
  // base × lengthScale; da 12 × 1,25 in più; senza direzione (heading null) punto della stessa grandezza. hollow = classe
  // B. hit: raggio dell'area toccabile attorno a (cx, cy) (px dal punto dell'antenna): la punta della freccia (2 r), mai
  // sotto il doppio della base (la base per i punti da lontano, come il cerchio di prima). Mai eccezioni.
  // Punto 15: con le dimensioni (dims, [A, B, C, D] o cleanDims), una direzione e hullWanted la sagoma: poly (hullPolygon,
  // px dall'antenna), (cx, cy) centro dello scafo in px, dashed se la direzione viene dalla rotta (fromCog). Con la sagoma
  // l'area toccabile è il poligono più il raggio del dito o del mouse (distToPolygon, nearbyMarkers); hit è solo il raggio
  // attorno a (cx, cy) che contiene tutta la sagoma (per scartare in fretta i marker lontani e per keepVisible).
  // mPerPx: metri per pixel (se manca, da lat e zoom).
  function symbolSpec({ zoom, length, cls, heading: h, selected = false, base, dims, lat, mPerPx, fromCog = false } = {}) {
    const b = typeof base === 'number' && base > 0 ? base : selected ? 8 : 4;
    const z = typeof zoom === 'number' && Number.isFinite(zoom) ? zoom : 0, hollow = cls === 'B';
    const out = (shape, r, hit) => ({ shape, r: Math.round(r * 1000) / 1000, hollow, hit: Math.round(hit * 1000) / 1000, dashed: false, cx: 0, cy: 0 });
    if (z <= 5 && !selected) return out('dot', 0.6 * b, b);
    const r = b * lengthScale(length) * (z >= 12 ? 1.25 : 1);
    if (h == null || !Number.isFinite(h)) return out('dot', r, Math.max(r, z <= 5 ? b : 2 * b));
    const k = dimsOf(dims), mpp = mPerPx > 0 ? mPerPx : finite(lat) ? metersPerPixel(lat, z) : 0;
    if (k && mpp > 0 && hullWanted({ zoom: z, length: k.length, lengthPx: k.length / mpp })) {
      const c = shipToEN((k.a - k.b) / 2, (k.d - k.c) / 2, h), cx = c.east / mpp, cy = -c.north / mpp, poly = hullPolygon(k, h, mpp);
      const reach = Math.max(0, ...poly.map(q => Math.hypot(q.x - cx, q.y - cy)));
      return { ...out('hull', r, reach), dashed: !!fromCog, cx, cy, poly };
    }
    return out('arrow', r, Math.max(2 * r, 2 * b));
  }
  // Punto 64: dimensioni A-D (distanze dell'antenna da prua, poppa, sinistra e dritta, in m) ripulite →
  // { length, width, a, b, c, d, antennaKnown, widthEstimated } o null (non interi o fuori dai campi AIS: A e B 0-511,
  // C e D 0-63; A + B = 0). A o B a zero: antenna non nota per lungo, lunghezza divisa a metà (idem C e D per largo);
  // senza larghezza, o con lunghezza / larghezza sotto 3,5 su una nave oltre 40 m (valore sospetto), larghezza stimata =
  // lunghezza / 7 al centro. antennaKnown (revisione del lotto A, 6): dopo la pulizia l'antenna è fuori dal centro in modo
  // noto (a ≠ b o c ≠ d), cioè proprio quando symbolSpec sposta il centro dello scafo (cx, cy); false con A = 0 e C = 0
  // (punto di riferimento ignoto per ITU-R M.1371), con le due coppie a zero o con l'antenna «al centro» (A = B e C = D,
  // di solito perché non indicata).
  function cleanDims(dim) {
    if (!Array.isArray(dim) || dim.length !== 4) return null;
    let [a, b, c, d] = dim;
    const ok = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
    if (!ok(a, 511) || !ok(b, 511) || !ok(c, 63) || !ok(d, 63) || a + b <= 0) return null;
    const length = a + b;
    if (a === 0 || b === 0) a = b = length / 2;
    let width = c + d, widthEstimated = false;
    if (c === 0 || d === 0) c = d = width / 2;
    if (width === 0 || (length > 40 && length / width < 3.5)) { width = length / 7; c = d = width / 2; widthEstimated = true; }
    return { length, width, a, b, c, d, antennaKnown: a !== b || c !== d, widthEstimated };
  }
  // Revisione del lotto A, 3 e 4: distanze dell'antenna A-D di un messaggio AIS (server.js) o di Digitraffic
  // (referencePointA-D, la pagina) → { length, width, dim }: length = A + B con A e B interi 0-511 e somma > 0, width =
  // C + D con C e D interi 0-63 e somma > 0, dim [A, B, C, D] con tutti e quattro validi e A + B > 0; null altrimenti.
  const dimField = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
  function dimFields(a, b, c, d) {
    const along = dimField(a, 511) && dimField(b, 511) && a + b > 0, across = dimField(c, 63) && dimField(d, 63);
    return { length: along ? a + b : null, width: across && c + d > 0 ? c + d : null, dim: along && across ? [a, b, c, d] : null };
  }
  // Revisione del lotto A, 3: le quattro distanze A-D in un solo intero (A 9 bit, B 9, C 6, D 6: meno di 2^30, un intero
  // piccolo di V8 senza oggetti) per la memoria del server; unpackDim → [A, B, C, D] o undefined se n non è un intero
  // fra 0 e 2^30 − 1. packDim non controlla i campi: server.js lo chiama solo con A e B 0-511, C e D 0-63.
  const packDim = (a, b, c, d) => a | b << 9 | c << 18 | d << 24;
  const unpackDim = n => (Number.isInteger(n) && n >= 0 && n < 2 ** 30
    ? [n & 511, n >> 9 & 511, n >> 18 & 63, n >> 24 & 63] : undefined);
  const dimsOf = dim => (Array.isArray(dim) ? cleanDims(dim) : dim && typeof dim === 'object' && dim.length > 0 ? dim : null);
  // spostamento in m (forward verso prua, starboard verso dritta) ruotato sulla prua h → { east, north }
  const shipToEN = (f, s, h) => { const r = h * RAD; return { east: f * Math.sin(r) + s * Math.cos(r), north: f * Math.cos(r) - s * Math.sin(r) }; };
  // Punto 15: sagoma (come OpenCPN) in px attorno all'antenna, per lo schermo (y verso il basso): punta a prua (A, sulla
  // chiglia), spalle a A − 0,2 L sulle due murate (−C a sinistra, +D a dritta), poppa a −B; ruotata sulla prua.
  function hullPolygon(dims, headingDeg, mPerPx) {
    const k = dimsOf(dims);
    if (!k || !finite(headingDeg) || !(mPerPx > 0)) return [];
    const L = k.length, keel = (k.d - k.c) / 2, sh = k.a - 0.2 * L;
    return [[k.a, keel], [sh, k.d], [-k.b, k.d], [-k.b, -k.c], [sh, -k.c]].map(([f, s]) => {
      const { east, north } = shipToEN(f, s, headingDeg);
      return { x: east / mPerPx, y: -north / mPerPx };
    });
  }
  // Tabella del punto 64: sagoma da zoom 13 per le navi oltre 100 m, da 14 oltre 60 m, da 15 tutte; sempre almeno 20 px
  const HULL_MIN_PX = 20;
  function hullWanted({ zoom, length, lengthPx } = {}) {
    if (!(lengthPx >= HULL_MIN_PX) || !finite(zoom)) return false;
    return zoom >= 15 || (zoom >= 14 && length > 60) || (zoom >= 13 && length > 100);
  }

  // Punto 14: accostata dal ROT AIS (-127..127, segno = lato): °/min = segno × (|ROT| / 4,733)². -128 (n.d.), valori non
  // interi o fuori intervallo → null; ±127 (oltre 5° in 30 s senza indicatore di accostata) → null: si sa il lato, non quanto
  const validRot = r => Number.isInteger(r) && r >= -127 && r <= 127;
  function turnRate(rot) {
    if (!validRot(rot) || Math.abs(rot) === 127) return null;
    return Math.sign(rot) * (Math.abs(rot) / 4.733) ** 2;
  }
  // lato dell'accostata ('right' a dritta, 'left' a sinistra) anche con ±127; nessuna accostata o n.d. → null
  const turnSide = rot => (validRot(rot) && rot !== 0 ? (rot > 0 ? 'right' : 'left') : null);
  // Vettore di rotta: dove sarà la nave nei prossimi minutes minuti da fix = { lat, lon, cog, sog } (solo se in moto,
  // oltre 0,5 kn, con rotta e velocità valide), a passi di stepS secondi lungo la lossodromia (rhumbDestination); con
  // rate (°/min, turnRate) la rotta cresce di rate × stepS / 60 gradi a passo e la curva si ferma dopo 180° di accostata.
  // → { points: [{lat, lon}] (il primo è fix), ticks: indici dei punti a ogni minuto (0 compreso) }; vuoto altrimenti.
  function predictorPath(fix, { minutes = 6, stepS = 10, rate = null } = {}) {
    const empty = { points: [], ticks: [] };
    if (!fix || !finite(fix.lat) || !finite(fix.lon) || !validCog(fix.cog) || !validSog(fix.sog) || fix.sog <= 0.5) return empty;
    if (!(minutes > 0) || !(stepS > 0)) return empty;
    const steps = Math.round(minutes * 60 / stepS), perTick = Math.max(1, Math.round(60 / stepS));
    const turn = finite(rate) ? rate * stepS / 60 : 0, dist = fix.sog * KN * stepS;
    let at = { lat: fix.lat, lon: normLon(fix.lon) }, course = fix.cog, turned = 0;
    const points = [at], ticks = [0];
    for (let i = 1; i <= steps; i++) {
      if (turn && Math.abs(turned) >= 180 - 1e-9) break;
      at = rhumbDestination(at.lat, at.lon, course, dist);
      points.push(at);
      if (i % perTick === 0) ticks.push(i);
      course = ((course + turn) % 360 + 360) % 360;
      turned += turn;
    }
    return { points, ticks };
  }

  // ETA di Digitraffic, un intero: mese << 16 | giorno << 11 | ora << 6 | minuto (UTC, senza anno).
  // Mese 0 o giorno 0 = non disponibile; ora 24 e minuto 60 = non disponibili.
  function decodeEta(e) {
    const month = (e >> 16) & 15, day = (e >> 11) & 31, hour = (e >> 6) & 31, minute = e & 63;
    if (!(month >= 1 && month <= 12) || !day) return null;
    return { month, day, hour: hour < 24 ? hour : null, minute: minute < 60 ? minute : null };
  }

  // Ricerca locale: la nave corrisponde a q se searchScore (punto 12, in fondo) è maggiore di 0
  function matchesQuery(v, mmsi, q) {
    return searchScore(v, mmsi, q) > 0;
  }

  // Fonti dei dati di posizione e testo mostrato nella scheda (riga «Fonte»)
  const SOURCE_LABEL = { digitraffic: 'Digitraffic (Fintraffic, Baltico)', aisstream: 'aisstream.io', openwaters: 'Open Waters AIS (fonti: Kystverket NLOD, AISHub, ricevitori volontari ODbL)',
    barentswatch: 'BarentsWatch (Kystverket, NLOD) · Data delivered by BarentsWatch', kystverket: 'Kystverket (NLOD)' };
  // Gruppo 6, lotto A (fonti AIS a moduli del server, sources/ di server.js; test in test/pagina-fonti.test.js): codice src delle
  // posizioni del server → fonte. aisstream non ha src (null); 'ky' solo come etichetta.
  const SRC_SOURCE = Object.freeze({ ow: 'openwaters', dt: 'digitraffic', bw: 'barentswatch', ky: 'kystverket' });
  // Fonte della riga «Fonte» di una posizione unita (properties.source di mergeFeatures, src del server): una nave del server
  // con src nota è di quella fonte, il resto come prima (aisstream o il Baltico letto dalla pagina)
  const sourceKey = p => (p && p.source === 'aisstream' && Object.hasOwn(SRC_SOURCE, p.src) ? SRC_SOURCE[p.src] : p ? p.source : undefined);
  // Attribuzioni (licenze delle fonti, punto 87 del Piano): short = parte AIS dell'attribuzione della mappa (HTML fisso, nessun
  // dato del server dentro), name, url e license per la riga «Fonti» della legenda. BarentsWatch: «Data delivered by
  // BarentsWatch» visibile sulla mappa, con il link (termini NLOD di BarentsWatch).
  const SOURCE_ORDER = ['aisstream', 'openwaters', 'digitraffic', 'barentswatch', 'kystverket'];
  const SOURCE_CREDIT = Object.freeze({
    aisstream: { short: 'aisstream.io', name: 'aisstream.io', url: 'https://aisstream.io/', license: null },
    openwaters: { short: '<a href="https://openwaters.io/ais/" rel="noopener">Open Waters</a>', name: 'Open Waters AIS',
      url: 'https://openwaters.io/ais/', license: 'fonti: Kystverket NLOD, AISHub, ricevitori volontari ODbL' },
    digitraffic: { short: 'Fintraffic / digitraffic.fi (CC BY 4.0)', name: 'Fintraffic / digitraffic.fi', url: 'https://www.digitraffic.fi/',
      license: 'CC BY 4.0' },
    barentswatch: { short: '<a href="https://www.barentswatch.no/" rel="noopener">Data delivered by BarentsWatch</a>',
      name: 'Data delivered by BarentsWatch', url: 'https://www.barentswatch.no/', license: 'NLOD' },
    kystverket: { short: 'Kystverket (NLOD)', name: 'Kystverket', url: 'https://www.kystverket.no/', license: 'NLOD' },
  });
  // Fonti da citare: active = nomi delle fonti attive del server (status.sources), null = server di prima (le tre di sempre);
  // baltic = la pagina legge da sé il Baltico (Digitraffic). Solo nomi noti, nell'ordine di SOURCE_ORDER.
  function creditNames(active, { baltic = true } = {}) {
    const set = new Set(Array.isArray(active) ? active : ['aisstream', 'openwaters', 'digitraffic']);
    if (baltic) set.add('digitraffic');
    return SOURCE_ORDER.filter(n => set.has(n));
  }
  // Parte AIS dell'attribuzione della mappa: «AIS: aisstream.io, Open Waters, Fintraffic / digitraffic.fi (CC BY 4.0)»; '' senza fonti
  function creditsHtml(active, opts) {
    const names = creditNames(active, opts);
    return names.length ? 'AIS: ' + names.map(n => SOURCE_CREDIT[n].short).join(', ') : '';
  }
  // Riga «Fonti» della legenda: nomi con link e licenze (HTML fisso)
  function sourcesLine(active, opts) {
    const names = creditNames(active, opts);
    if (!names.length) return 'Fonti dei dati AIS: nessuna attiva ora.';
    return 'Fonti dei dati AIS: ' + names.map(n => {
      const c = SOURCE_CREDIT[n];
      return `<a href="${c.url}" rel="noopener">${c.name}</a>${c.license ? ` (${c.license})` : ''}`;
    }).join(' · ') + '.';
  }

  // Orario in millisecondi: numero finito così com'è, stringa numerica → numero, stringa ISO →
  // Date.parse; tutto il resto (mancante, illeggibile) = -Infinity, cioè il più vecchio possibile.
  function toMs(t) {
    if (typeof t === 'number') return Number.isFinite(t) ? t : -Infinity;
    if (typeof t !== 'string' || !t.trim()) return -Infinity;
    const n = Number(t);
    if (Number.isFinite(n)) return n;
    const d = Date.parse(t);
    return Number.isFinite(d) ? d : -Infinity;
  }

  // true se l'orario a è più recente di b (confronto con toMs; a parità false)
  const isNewer = (a, b) => toMs(a) > toMs(b);

  // Dati statici che la pagina prende dalle posizioni e mette in meta: se la posizione vincente
  // non li ha (null, undefined o testo vuoto), restano quelli della perdente.
  const STATIC_FIELDS = ['name', 'shipType'];
  const missing = v => v == null || v === '';

  // MMSI come intero positivo, altrimenti null
  function mmsiOf(f) {
    const n = Number(f.mmsi ?? f.properties?.mmsi);
    return Number.isInteger(n) && n > 0 ? n : null;
  }

  // Unisce le posizioni di più fonti: groups = [{ source, features }] (features può mancare).
  // Restituisce Map<mmsi numerico, feature>: per ogni MMSI vince properties.timestampExternal più alto
  // (toMs; mancante o illeggibile = la più vecchia); a parità resta la prima nell'ordine dei gruppi
  // (e, nello stesso gruppo, nell'ordine dell'array). Ogni feature è una copia con properties.source
  // e i STATIC_FIELDS mancanti presi dalla perdente; gli originali non vengono toccati.
  // Feature null o con MMSI non intero o ≤ 0 sono scartate.
  function mergeFeatures(groups) {
    const out = new Map(), time = new Map();
    for (const { source, features } of groups) {
      for (const f of features || []) {
        if (!f) continue;
        const mmsi = mmsiOf(f);
        if (mmsi == null) continue;
        const t = toMs(f.properties?.timestampExternal);
        const prev = out.get(mmsi);
        const win = !prev || t > time.get(mmsi);
        const winner = win ? { ...f, properties: { ...f.properties, source } } : prev;
        const loser = win ? prev?.properties : f.properties;
        for (const k of STATIC_FIELDS)
          if (missing(winner.properties[k]) && loser && !missing(loser[k])) winner.properties[k] = loser[k];
        if (win) { out.set(mmsi, winner); time.set(mmsi, t); }
      }
    }
    return out;
  }

  // Punto 43: orologio del telefono corretto con l'ora del server (serverTime di /api/status).
  // Campione da una richiesta: t0 e t1 = ora del telefono a inizio e fine, serverTime = ora del server
  // nella risposta. offset = quanto il telefono è avanti (ms), rtt = durata della richiesta.
  // null se serverTime non è un numero finito o se l'orologio è andato indietro durante la richiesta.
  function clockSample(t0, t1, serverTime) {
    if (![t0, t1, serverTime].every(x => typeof x === 'number' && Number.isFinite(x)) || t1 < t0) return null;
    return { offset: (t0 + t1) / 2 - serverTime, rtt: t1 - t0 };
  }

  // Orologio corretto: offset = mediana degli ultimi keep campioni con rtt ≤ maxRtt (le risposte lente
  // misurano male), 0 senza campioni. now() = ora del telefono − offset (arrotondata al ms), letta a ogni chiamata.
  function createClock({ now = () => Date.now(), keep = 5, maxRtt = 2000 } = {}) {
    const samples = [];
    // mediana calcolata a ogni campione nuovo, non a ogni now() (che la pagina chiama spesso)
    let median = 0;
    const offset = () => median;
    const update = () => {
      const s = [...samples].sort((a, b) => a - b), mid = s.length >> 1;
      median = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };
    return {
      add(sample) {
        // rtt valido: numero finito fra 0 e maxRtt (negativo = orologio spostato, non finito = misura rotta)
        if (!sample || !Number.isFinite(sample.rtt) || sample.rtt < 0 || sample.rtt > maxRtt
          || !Number.isFinite(sample.offset)) return;
        samples.push(sample.offset);
        if (samples.length > keep) samples.shift();
        update();
      },
      offset,
      // intero: l'offset (mediana di metà richieste) può avere ,5 e from= di Digitraffic vuole millisecondi interi
      now: () => Math.round(now() - offset()),
    };
  }

  // Punto 3: query di /api/locations?include=… per le navi da avere sempre in mappa (la selezionata, più
  // avanti le preferite), chiesta a parte dalla vista. Solo interi > 0, senza doppioni, al massimo 50
  // nell'ordine dato: 'include=1,2'; '' se nessuno o se list non è un array.
  function includeParam(list) {
    if (!Array.isArray(list)) return '';
    const ids = [...new Set(list.filter(n => Number.isInteger(n) && n > 0))].slice(0, 50);
    return ids.length ? 'include=' + ids.join(',') : '';
  }

  // Punto 8: età della posizione. Una nave in moto si conserva movingMs (30 min); ferma, all'ancora o
  // ormeggiata stillMs (6 h, come la conservazione per stato di OpenCPN), disegnata sbiadita e tratteggiata.
  // Li usa anche server.js (pulizia e filtro delle risposte), con i limiti da STALE_MOVING_MS / STALE_STILL_MS.
  const MIN_MS = 60 * 1000, HOUR_MS = 60 * MIN_MS;
  const DEFAULT_LIMITS = Object.freeze({ movingMs: 30 * MIN_MS, stillMs: 6 * HOUR_MS });
  // Velocità nota: numero fra 0 e 102,2 kn (102,3 = non disponibile)
  const validSog = s => typeof s === 'number' && s >= 0 && s < 102.3;
  // Ferma: velocità nota fino a 0,5 kn, oppure stato all'ancora (1), ormeggiata (5) o incagliata (6) se la velocità
  // nota non dice che va ad almeno 3 kn (stato non aggiornato dall'equipaggio). Senza dati = in moto (limite corto).
  const STILL_STATUS = [1, 5, 6];
  const isStill = p => (validSog(p.sog) && p.sog <= 0.5) || (STILL_STATUS.includes(p.navStat) && !(validSog(p.sog) && p.sog >= 3));
  // Per quanto si conserva la posizione p (ms); una nave ferma mai meno di una in moto
  const retentionMs = (p, limits = DEFAULT_LIMITS) => isStill(p) ? Math.max(limits.stillMs, limits.movingMs) : limits.movingMs;
  // Età (ms) di un orario (toMs: numero, stringa numerica o ISO) all'ora now; mai negativa; orario non valido = Infinity
  function ageMs(ts, now) {
    const t = toMs(ts);
    return Number.isFinite(t) && Number.isFinite(now) ? Math.max(0, now - t) : Infinity;
  }
  // Limiti di conservazione riportati dal server (limits di /api/status): validi se movingMs e stillMs sono numeri
  // finiti > 0, altrimenti DEFAULT_LIMITS
  const positive = x => typeof x === 'number' && Number.isFinite(x) && x > 0;
  const normLimits = l => (l && positive(l.movingMs) && positive(l.stillMs) ? { movingMs: l.movingMs, stillMs: l.stillMs } : DEFAULT_LIMITS);
  // Opacità per età (come fadeCurve di AIS-catcher): 1 fino a fullMs, poi lineare fino a min a endMs, poi min.
  // min 0,35 (era 0,2: dopo il QA, una nave in moto sbiadita restava quasi invisibile sulla mappa scura).
  // Età non valida (non un numero, anche una stringa numerica, o NaN) = la più vecchia.
  function fadeOpacity(age, { fullMs = 2 * MIN_MS, endMs = 30 * MIN_MS, min = 0.35 } = {}) {
    if (typeof age !== 'number' || Number.isNaN(age)) return min;
    if (!(age > fullMs)) return 1;
    if (age >= endMs) return min;
    return 1 - (1 - min) * (age - fullMs) / (endMs - fullMs);
  }
  // Aspetto di una nave dalle sue properties (timestampExternal, sog, navStat) all'ora now (clock.now() nella pagina):
  // age in ms, opacity, dashed = più vecchia del limite delle navi in moto (solo le ferme arrivano a esserlo),
  // gone = oltre la sua conservazione (da togliere). Al limite esatto vale ancora come prima.
  function ageStyle(p, now, limits = DEFAULT_LIMITS) {
    const age = ageMs(p.timestampExternal, now);
    return { age, opacity: fadeOpacity(age), dashed: age > limits.movingMs, gone: !(age <= retentionMs(p, limits)) };
  }
  // Età in parole: «adesso» sotto il minuto, «12 min fa», «1 h 30 min fa», «3 h fa»; non finita = null
  function formatAge(age) {
    if (typeof age !== 'number' || !Number.isFinite(age)) return null;
    if (age < MIN_MS) return 'adesso';
    const min = Math.floor(age / MIN_MS);
    if (min < 60) return `${min} min fa`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} h ${m} min fa` : `${h} h fa`;
  }

  // Punto 62: colore dell'età della posizione (soglie di MyShipTracking): 'verde' sotto 5 min, 'arancio' sotto 15 min,
  // poi 'rosso' (anche età non valida). Nella pagina il pallino colorato è sempre accompagnato dal testo dell'età.
  const ageClass = age => typeof age !== 'number' || Number.isNaN(age) ? 'rosso' : age < 5 * MIN_MS ? 'verde' : age < 15 * MIN_MS ? 'arancio' : 'rosso';

  // Punti 13, 63, 42: posizione stimata, riproduzione in differita e animazione limitata (test in test/movimento.test.js).
  // Un fix è { lat, lon, sog, cog, heading, navStat, ts } con ts in ms (toMs); una posizione mostrata è
  // { lat, lon, cog, sog, heading, mode, aheadMs } con mode 'fix' (ultimo segnale), 'interp' (fra due segnali)
  // o 'estimate' (proiettata da velocità e rotta, aheadMs ms oltre il fix).
  const KN = 0.514444;               // 1 nodo in m/s
  const R_EARTH = 6371008.8;         // raggio medio della Terra (m)
  const ANIM_DELAY_MS = 15000;       // ritardo della riproduzione = intervallo di aggiornamento della pagina
  const RAD = Math.PI / 180;
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  // Longitudine in [-180, 180); i valori già nell'intervallo restano identici (niente errori di arrotondamento)
  const normLon = x => x >= -180 && x < 180 ? x : ((x + 180) % 360 + 360) % 360 - 180;
  // COG valida: numero in [0, 360) (360 = non disponibile)
  const validCog = c => finite(c) && c >= 0 && c < 360;

  // Per quanto si stima oltre il fix (ms), dai limiti di Boat Watch: niente stima fino a 0,5 kn (come isStill) o senza
  // velocità nota; 242 s fino a 3 kn compresi; 122 s oltre. 0 = nessuna stima.
  function estimateLimitMs(sog) {
    if (!finite(sog) || sog < 0 || sog >= 102.3 || sog <= 0.5) return 0;
    return sog <= 3 ? 242000 : 122000;
  }
  // Stimabile: velocità utile, COG valida (solo la rotta, mai la prua: la nave può derivare) e nave non ferma (punto 8)
  const canEstimate = p => estimateLimitMs(p.sog) > 0 && validCog(p.cog) && !isStill(p);

  // Punto d'arrivo lungo una lossodromia (rotta a direzione costante) di distM metri con rotta bearingDeg.
  // Oltre un polo la latitudine si riflette; longitudine in [-180, 180). Ai poli (|lat| = 90, dove la proiezione di
  // Mercatore va all'infinito) le latitudini della formula della longitudine sono limitate a ±POLE_LAT: risultato
  // sempre finito (al polo ogni longitudine è lo stesso punto); se non lo fosse resta il punto di partenza.
  const POLE_LAT = 89.9999 * RAD;
  function rhumbDestination(lat, lon, bearingDeg, distM) {
    const d = distM / R_EARTH, th = bearingDeg * RAD, p1 = lat * RAD;
    let p2 = p1 + d * Math.cos(th);
    if (Math.abs(p2) > Math.PI / 2) p2 = p2 > 0 ? Math.PI - p2 : -Math.PI - p2;
    const c1 = Math.max(-POLE_LAT, Math.min(POLE_LAT, p1)), c2 = Math.max(-POLE_LAT, Math.min(POLE_LAT, p2));
    const dPsi = Math.log(Math.tan(Math.PI / 4 + c2 / 2) / Math.tan(Math.PI / 4 + c1 / 2));
    const q = Math.abs(dPsi) > 1e-12 ? (c2 - c1) / dPsi : Math.cos(c1);
    const dLon = d * Math.sin(th) / q;
    const out = { lat: p2 / RAD, lon: normLon(lon + dLon / RAD) };
    return finite(out.lat) && finite(out.lon) ? out : { lat, lon };
  }

  // Posizione del fix p proiettata all'ora now (punto 13, come Lat_projected di OpenCPN), al massimo estimateLimitMs.
  // final: true quando la posizione non cambierà più (nave non stimabile, o stima arrivata al suo limite).
  function project(p, now) {
    const out = { lat: p.lat, lon: p.lon, cog: p.cog, sog: p.sog, heading: p.heading, mode: 'fix', aheadMs: 0 };
    if (!canEstimate(p) || !finite(p.ts)) return { ...out, final: true };
    const limit = estimateLimitMs(p.sog), aheadMs = Math.min(Math.max(finite(now) ? now - p.ts : 0, 0), limit);
    const to = aheadMs > 0 ? rhumbDestination(p.lat, p.lon, p.cog, p.sog * KN * aheadMs / 1000) : p;
    return { ...out, lat: to.lat, lon: to.lon, mode: 'estimate', aheadMs, ...(aheadMs >= limit && { final: true }) };
  }

  // Angolo fra a e b (gradi) alla frazione f, girando dal lato più corto; risultato in [0, 360)
  const lerpAngle = (a, b, f) => (a + (((b - a) % 360 + 540) % 360 - 180) * f + 360) % 360;

  // Posizione fra i fix a e b all'ora t (punto 42, come MyShipTracking): lat lineare, lon dal lato corto, rotta e prua
  // dal lato corto se valide in entrambi; altrimenti la rotta valida di b o di a (null se nessuna: mai 360 o 511 come
  // rotta) e la prua di b (arrotondata al grado, come nei messaggi AIS); velocità lineare se nota in entrambi
  // (altrimenti quella di b). Fuori da [a.ts, b.ts] resta all'estremo.
  function interpolate(a, b, t) {
    const span = b.ts - a.ts;
    const f = span > 0 ? Math.min(1, Math.max(0, (t - a.ts) / span)) || 0 : 1;
    const dLon = ((b.lon - a.lon + 540) % 360) - 180;
    const ha = validHeading(a.heading), hb = validHeading(b.heading);
    return {
      // agli estremi le coordinate esatte del fix (niente errori di arrotondamento)
      lat: f === 1 ? b.lat : a.lat + (b.lat - a.lat) * f,
      lon: f === 1 ? b.lon : normLon(a.lon + dLon * f),
      cog: validCog(a.cog) && validCog(b.cog) ? lerpAngle(a.cog, b.cog, f) : validCog(b.cog) ? b.cog : validCog(a.cog) ? a.cog : null,
      sog: validSog(a.sog) && validSog(b.sog) ? a.sog + (b.sog - a.sog) * f : b.sog,
      heading: ha != null && hb != null ? Math.round(lerpAngle(ha, hb, f)) % 360 : b.heading,
      mode: 'interp', aheadMs: 0,
    };
  }

  // Traccia di una nave (ultimi max fix, dal più vecchio): array nuovo. Un fix più vecchio dell'ultimo è ignorato, come
  // uno con la stessa ora e le stesse coordinate; con la stessa ora e coordinate diverse (due fonti) sostituisce l'ultimo,
  // come fa la scheda (m.props). Un fix senza ora valida, o una traccia il cui ultimo fix non ha ora valida, ricomincia
  // da [fix].
  function pushFix(track, fix, max = 3) {
    const last = track?.length ? track[track.length - 1] : null;
    if (!last || !finite(fix.ts) || !finite(last.ts)) return [fix];
    if (fix.ts === last.ts && (fix.lat !== last.lat || fix.lon !== last.lon)) return [...track.slice(0, -1), fix];
    if (!(fix.ts > last.ts)) return track.slice();
    return [...track, fix].slice(-max);
  }

  // Posizione da mostrare all'ora t (di riproduzione): prima del primo fix il primo, fra due fix interpolate,
  // oltre l'ultimo la stima del punto 13 (final se non si sposterà più, vedi project). Traccia vuota = null.
  function positionAt(track, t) {
    if (!track?.length) return null;
    const first = track[0];
    if (t <= first.ts) return { lat: first.lat, lon: first.lon, cog: first.cog, sog: first.sog, heading: first.heading, mode: 'fix', aheadMs: 0 };
    for (let i = 1; i < track.length; i++) if (t <= track[i].ts) return interpolate(track[i - 1], track[i], t);
    return project(track[track.length - 1], t);
  }

  // Ora di riproduzione: now − delayMs (now = clock.now() del punto 43), mai indietro rispetto a prev per piccole
  // correzioni; se prev è avanti più di maxAheadMs (orologio di sistema saltato avanti e tornato, o corretto indietro
  // dal primo /api/status valido) riparte da now − delayMs, altrimenti resterebbe avanti finché l'ora vera non lo
  // raggiunge. I ritorni sotto 300 m li evita approach; le navi non animate vanno al bersaglio.
  const playbackTime = (now, delayMs = ANIM_DELAY_MS, prev = -Infinity, maxAheadMs = 2000) => {
    const t = now - delayMs;
    return prev - t > maxAheadMs ? t : Math.max(prev, t);
  };

  // Metri per pixel di Web Mercator (tile di 256 px) alla latitudine lat e allo zoom zoom
  const metersPerPixel = (lat, zoom) => 156543.03392 * Math.cos(lat * RAD) / 2 ** zoom;

  // Spostamento equirettangolare in metri da a a b (x verso est, y verso nord), lon dal lato corto
  function offsetM(a, b) {
    const dLon = ((b.lon - a.lon + 540) % 360) - 180;
    return { x: dLon * RAD * Math.cos((a.lat + b.lat) / 2 * RAD) * R_EARTH, y: (b.lat - a.lat) * RAD * R_EARTH, dLon };
  }
  // Posizione da disegnare a questo passo: dalla posizione mostrata shown verso target senza salti (punto 13: all'arrivo
  // del fix vero). Senza shown o oltre snapM metri salta al target; se il target è dietro (componente lungo una rotta
  // valida target.cog negativa) entro maxBackM e si sposterà ancora (non final) la nave resta ferma invece di tornare
  // indietro, perché il target la raggiungerà; altrimenti (anche verso un target fermo, final) fa la frazione
  // dtMs/blendMs della strada. I campi diversi da lat/lon sono sempre quelli del target.
  function approach(shown, target, { dtMs, blendMs = 1000, maxBackM = 300, snapM = 5000 } = {}) {
    if (!shown) return { ...target };
    const o = offsetM(shown, target), dist = Math.hypot(o.x, o.y);
    if (!(dist <= snapM)) return { ...target };
    if (!target.final && validCog(target.cog) && dist <= maxBackM && o.x * Math.sin(target.cog * RAD) + o.y * Math.cos(target.cog * RAD) < 0)
      return { ...target, lat: shown.lat, lon: shown.lon };
    const k = !(blendMs > 0) ? 1 : finite(dtMs) && dtMs > 0 ? Math.min(1, dtMs / blendMs) : 0;
    return { ...target, lat: shown.lat + (target.lat - shown.lat) * k, lon: normLon(shown.lon + o.dLon * k) };
  }

  // Priorità di animazione (punto 63, allineato a sample.js senza classe e movimento: si animano solo navi in moto):
  // selezionata +1000; tipo 60-89 +1; lunghezza log2(m / 10) da 0 a 5 (metri interi); età come agePenalty di sample.js:
  // -1 ogni 10 min fino a -3 (30 min), poi -1 per ogni ora o frazione in più fino a -8 (ora non valida = -8).
  function animPriority(p, v, isSelected, now) {
    let s = isSelected ? 1000 : 0;
    if (v?.shipType >= 60 && v?.shipType <= 89) s += 1;
    const len = Math.round(v?.length);
    if (len > 0) s += Math.min(5, Math.max(0, Math.log2(len / 10)));
    const age = finite(p.ts) && finite(now) ? Math.max(0, now - p.ts) : Infinity;
    const oldMs = 30 * MIN_MS;
    return s - (age <= oldMs ? Math.floor(age / (10 * MIN_MS)) : Math.min(8, 3 + Math.ceil((age - oldMs) / HOUR_MS)));
  }
  // MMSI da animare: items = [{ mmsi, score }], per score decrescente poi MMSI crescente, i primi n
  const pickAnimated = (items, n) => [...items].sort((a, b) => b.score - a.score || a.mmsi - b.mmsi).slice(0, Math.max(0, n)).map(x => x.mmsi);

  // Ogni quanti ms fare un passo: almeno 4 volte il ridisegno misurato e il tempo per mezzo pixel della nave più veloce
  // sullo schermo (maxPxPerS px/s; 0 = niente si muove), fra minMs e maxMs
  function frameInterval({ redrawMs, maxPxPerS, minMs = 16, maxMs = 1000 }) {
    const redraw = finite(redrawMs) ? redrawMs : 0;
    const halfPx = maxPxPerS > 0 ? 500 / maxPxPerS : Infinity;
    return Math.min(maxMs, Math.max(minMs, 4 * redraw, halfPx));
  }

  // Area della vista [w, s, e, n] (e < w = attraversa l'antimeridiano), come viewBox() della pagina ma senza margine:
  // più di un giro = mondo intero, longitudini in [-180, 180), latitudini entro ±90
  function boundsBox(w, s, e, n) {
    if (e - w >= 360) return [-180, -90, 180, 90];
    return [normLon(w), Math.max(s, -90), normLon(e), Math.min(n, 90)];
  }
  // Punto dentro l'area (bordi inclusi); box null = tutto. Nome diverso da inBox(box, p) di server.js.
  function inViewBox(box, lat, lon) {
    if (!box) return true;
    const [w, s, e, n] = box;
    if (lat < s || lat > n) return false;
    return w <= e ? lon >= w && lon <= e : lon >= w || lon <= e;
  }

  // Lotto A (media-3, punti 20, 65, 45): storico. Scia della nave scelta campionata come FixSampler di AIS-catcher (la
  // stessa funzione sul server, track.js, e nella pagina per le navi solo del Baltico), colori per velocità.
  // Test in test/scia-logica.test.js.
  // minGapMs: mai due fix più vicini; movingMs: in moto un fix almeno ogni 10 min; stillMs: da ferma ogni 6 h; sogDeltaKn:
  // cambio di velocità che vale un fix; turnM: scostamento del report precedente dalla linea ultimo conservato → report
  // attuale oltre cui si conserva il precedente (punto di svolta); idleM: deriva da ferma che vale un fix, per stato
  const SAMPLER = Object.freeze({ minGapMs: 30000, movingMs: 600000, stillMs: 21600000, sogDeltaKn: 2, turnM: 50,
    idleM: Object.freeze({ moored: 50, anchor: 200, other: 100 }) });
  // banda di deriva di una nave ferma (m): ormeggiata (5) 50 m, all'ancora (1) 200 m, altrimenti 100 m
  const idleBand = (navStat, idle = SAMPLER.idleM) => (navStat === 5 ? idle.moored : navStat === 1 ? idle.anchor : idle.other);
  // distanza (m) del punto p dal segmento a → b (equirettangolare attorno ad a, lon dal lato corto); a = b: distanza da a
  function crossTrackM(a, b, p) {
    const ob = offsetM(a, b), op = offsetM(a, p), len2 = ob.x * ob.x + ob.y * ob.y;
    const k = len2 > 0 ? Math.max(0, Math.min(1, (op.x * ob.x + op.y * ob.y) / len2)) : 0;
    return Math.hypot(op.x - k * ob.x, op.y - k * ob.y);
  }
  const validFix = f => !!f && typeof f === 'object' && finite(f.t) && finite(f.lat) && finite(f.lon);
  // Un passo del campionamento. st = { kept, prev, cand } (ultimo fix conservato, report precedente e candidato
  // all'accostata; null all'inizio), fix = { t (ms), lat, lon, sog, cog, navStat }. Restituisce il nuovo stato e i fix da
  // conservare (0, 1 o 2, in ordine di t). Regole: primo report sempre; mai due fix a meno di minGapMs; in moto (!isStill)
  // il candidato se dista più di turnM dalla linea ultimo conservato → report attuale (accostata: il fix cade sul punto di
  // svolta), il report attuale se la velocità cambia di almeno sogDeltaKn o dopo movingMs; da ferma solo con una deriva oltre
  // idleBand o dopo stillMs. Candidato (revisione del lotto A, 1) = fra i report dopo l'ultimo conservato quello più lontano
  // dalla linea ultimo conservato → report attuale: a ogni passo il report precedente lo sostituisce solo se se ne scosta di
  // più. Con il solo report precedente, a report fitti (classe A in accostata ogni 2 s) lo scostamento restava sotto turnM e
  // la scia tagliava l'angolo. Report senza ora o posizione finita, o più vecchio dell'ultimo conservato: ignorato (stato
  // invariato). Mai eccezioni.
  function sampleStep(st, fix, opts = SAMPLER) {
    const o = opts || SAMPLER;
    if (!validFix(fix)) return { st: st || null, keep: [] };
    const kept = st?.kept;
    if (!validFix(kept)) return { st: { kept: fix, prev: null, cand: null }, keep: [fix] };
    if (fix.t < kept.t) return { st, keep: [] };
    const keep = [];
    let last = kept, cand = null;
    const gap = f => f.t - last.t >= o.minGapMs;
    if (!isStill(fix)) {
      const after = f => validFix(f) && f.t > last.t && f.t < fix.t;
      let dev = after(st.cand) ? crossTrackM(last, fix, st.cand) : -1;
      cand = dev >= 0 ? st.cand : null;
      if (after(st.prev)) { const d = crossTrackM(last, fix, st.prev); if (d > dev) { cand = st.prev; dev = d; } }
      if (cand && gap(cand) && dev > o.turnM) { keep.push(cand); last = cand; cand = after(st.prev) ? st.prev : null; }
      const dSog = validSog(fix.sog) && validSog(last.sog) ? Math.abs(fix.sog - last.sog) : 0;
      if (gap(fix) && (dSog >= o.sogDeltaKn - 1e-9 || fix.t - last.t >= o.movingMs)) { keep.push(fix); last = fix; cand = null; }
    } else {
      const o2 = offsetM(last, fix), drift = Math.hypot(o2.x, o2.y);
      if (gap(fix) && (drift > idleBand(fix.navStat, o.idleM || SAMPLER.idleM) || fix.t - last.t >= o.stillMs)) { keep.push(fix); last = fix; }
    }
    return { st: { kept: last, prev: fix, cand }, keep };
  }
  // Unione di due elenchi di righe [t, …] (scia del server e aggiornamenti since=, o campionamento locale): t crescente,
  // stesso t → la riga di b. Righe senza t finito scartate.
  function mergeTrack(a, b) {
    const byT = new Map();
    for (const list of [a, b]) for (const r of Array.isArray(list) ? list : []) if (Array.isArray(r) && finite(r[0])) byT.set(r[0], r);
    return [...byT.values()].sort((x, y) => x[0] - y[0]);
  }
  // Colore della scia per velocità (kn): rampa a luminosità crescente (l'ordine si legge anche senza distinguere i colori),
  // tutti ≥ 5:1 sul fondo #0b1118 e ≥ 3:1 sulla mappa invertita (#6886e0 invece del #5d7bd5 del piano, 2,9:1 sul mare); velocità non nota (102,3, mancante, negativa) grigio
  const SPEED_COLORS = Object.freeze([{ max: 1, color: '#6886e0' }, { max: 5, color: '#4f9fc8' }, { max: 10, color: '#3fbfa6' },
    { max: 15, color: '#7fd77a' }, { max: 20, color: '#c9e35a', upTo: true }, { max: Infinity, color: '#fff3a0' }]);
  const SPEED_ND = '#868b93';
  function speedColor(sog) {
    if (!validSog(sog)) return SPEED_ND;
    return SPEED_COLORS.find(c => (c.upTo ? sog <= c.max : sog < c.max)).color;
  }
  // Punto 65: un tratto della scia con più di TRAIL_GAP_MS fra i due punti è un buco (tratteggiato): la nave non è stata
  // ricevuta, la linea dritta fra i due punti non è la sua rotta
  const TRAIL_GAP_MS = 2 * HOUR_MS;
  // Riga «Scia» della scheda: «34 punti nelle ultime 9 h · 1 buco» (righe [t, …], t in ms), «1 punto negli ultimi 20 min»
  function trailWords(rows, now) {
    const list = Array.isArray(rows) ? rows.filter(r => Array.isArray(r) && finite(r[0])).sort((a, b) => a[0] - b[0]) : [];
    if (!list.length || !finite(now)) return 'nessun punto registrato';
    const span = Math.max(0, now - list[0][0]);
    const n = list.length === 1 ? '1 punto' : `${list.length} punti`;
    let gaps = 0;
    for (let i = 1; i < list.length; i++) if (list[i][0] - list[i - 1][0] > TRAIL_GAP_MS) gaps++;
    return (span < HOUR_MS ? `${n} negli ultimi ${Math.max(1, Math.ceil(span / MIN_MS))} min` : `${n} nelle ultime ${Math.ceil(span / HOUR_MS)} h`)
      + (gaps ? ` · ${gaps} ${gaps === 1 ? 'buco' : 'buchi'}` : '');
  }
  // Piano 88.4: coda della riga «Scia» per la parte di Open Waters (ext di /api/track): ok con righe → « · fino alle HH:MM da
  // <attribuzione>» (senza scia locale « · da <attribuzione>»; attribuzione = i testi di Open Waters, al più 3, o «Open
  // Waters AIS»; QA 7: al più TRAIL_CREDIT_MAX caratteri in tutto, poi «…»: l'attribuzione completa resta quella della
  // mappa); pending → « · scia precedente in arrivo da Open Waters AIS…»; altrimenti ''. Testo semplice (la pagina lo
  // passa da esc()); fmtTime(ms) → «HH:MM» (default: ora del browser). Mai eccezioni.
  const TRAIL_CREDIT_MAX = 120;
  function trailExtWords(ext, fmtTime = hhmm) {
    if (!ext || typeof ext !== 'object') return '';
    if (ext.state === 'pending') return ' · scia precedente in arrivo da Open Waters AIS…';
    if (ext.state !== 'ok' || !(ext.rows > 0)) return '';
    const list = Array.isArray(ext.credits) ? ext.credits.filter(c => typeof c === 'string' && c.trim()).slice(0, 3) : [];
    let who = list.length ? list.map(c => c.trim()).join('; ') : 'Open Waters AIS';
    if (who.length > TRAIL_CREDIT_MAX) who = who.slice(0, TRAIL_CREDIT_MAX - 1).trimEnd() + '…';
    return ext.local > 0 && finite(ext.until) ? ` · fino alle ${fmtTime(ext.until)} da ${who}` : ` · da ${who}`;
  }
  // Una freccia ogni quanti ms di scia allo zoom z: 5760 × (1/5760)^(z/15) min, cioè 4 giorni a zoom 0, ~5,4 h a zoom 5 e
  // 1 min da zoom 15 in su (da vicino più frecce, da lontano non si sovrappongono)
  const arrowIntervalMs = zoom => 5760 * (1 / 5760) ** (Math.max(0, Math.min(15, finite(zoom) ? zoom : 0)) / 15) * MIN_MS;
  // direzione (gradi) da a verso b, lossodromica approssimata (lon dal lato corto); null se coincidono
  const bearing = (a, b) => { const o = offsetM(a, b); return o.x || o.y ? (Math.atan2(o.x, o.y) / RAD + 360) % 360 : null; };
  // Frecce diradate della scia: righe [t, lon, lat, sog, cog] → [{ i, lat, lon, dir }] con una freccia sul primo punto e poi
  // su ogni punto ad almeno arrowIntervalMs(zoom) dall'ultima; dir = 0-63 (64 passi, 0 = nord, 16 = est) dalla rotta valida
  // o, se manca (360, n.d.), dalla direzione verso il punto dopo (l'ultimo: dal precedente). Senza direzione nessuna freccia.
  function thinTrack(points, zoom) {
    const list = Array.isArray(points) ? points.filter(r => Array.isArray(r) && finite(r[0]) && finite(r[1]) && finite(r[2])) : [];
    const step = arrowIntervalMs(zoom), out = [];
    let lastT = -Infinity;
    const ll = r => ({ lat: r[2], lon: r[1] });
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r[0] - lastT < step) continue;
      const deg = validCog(r[4]) ? r[4] : list[i + 1] ? bearing(ll(r), ll(list[i + 1])) : list[i - 1] ? bearing(ll(list[i - 1]), ll(r)) : null;
      if (deg == null) continue;
      out.push({ i, lat: r[2], lon: r[1], dir: Math.round(deg / 5.625) % 64 });
      lastT = r[0];
    }
    return out;
  }
  // Stile di un tratto: tratteggiato se fra i due punti passano più di 2 h (buco), colore per velocità
  const segmentStyle = (intervalMs, sog) => ({ dashed: finite(intervalMs) && intervalMs > TRAIL_GAP_MS, color: speedColor(sog) });
  // Scia spezzata all'antimeridiano: fra due righe con un salto di longitudine oltre 180° il punto di passaggio (ora e
  // latitudine interpolate) chiude un pezzo a ±180 e apre il successivo dall'altra parte. Restituisce i pezzi (righe).
  function splitAntimeridian(points) {
    const list = Array.isArray(points) ? points : [], segs = [];
    let cur = [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i], p = cur[cur.length - 1];
      if (p && Math.abs(r[1] - p[1]) > 180) {
        const east = p[1] > 0, d = east ? 180 - p[1] + (r[1] + 180) : (p[1] + 180) + (180 - r[1]);   // gradi fino all'altra riga
        const k = d > 0 ? (east ? 180 - p[1] : p[1] + 180) / d : 0.5;
        const t = p[0] + (r[0] - p[0]) * k, lat = p[2] + (r[2] - p[2]) * k;
        cur.push([t, east ? 180 : -180, lat, p[3], p[4]]);
        segs.push(cur);
        cur = [[t, east ? -180 : 180, lat, p[3], p[4]]];
      }
      cur.push(r);
    }
    if (cur.length) segs.push(cur);
    return segs;
  }

  // Punto 45: perché una nave non si vede più (come Boat Watch). p: { ts o timestampExternal (ms), sog, navStat }. Oltre 48 h
  // fuori copertura; da più di 1 h con una velocità nota oltre 0,583 kn (0,3 m/s) fuori copertura mentre navigava; ferma
  // (isStill, punto 8) AIS spento in porto o all'ancora; altrimenti non si sa. Ora non valida → null.
  const GONE_LONG_MS = 48 * HOUR_MS, GONE_SOG_KN = 0.3 / KN;
  function whyGone(p, now) {
    if (!p || typeof p !== 'object' || !finite(now)) return null;
    const ts = toMs(p.ts ?? p.timestampExternal);
    if (!Number.isFinite(ts)) return null;
    const age = Math.max(0, now - ts);
    if (age > GONE_LONG_MS) return { kind: 'coverage-48h', text: 'Nessun segnale da più di 48 h: probabilmente fuori dalla copertura delle stazioni' };
    if (age > HOUR_MS && validSog(p.sog) && p.sog > GONE_SOG_KN)
      return { kind: 'coverage', text: `Probabilmente fuori dalla copertura delle stazioni (andava a ${p.sog.toFixed(1).replace('.', ',')} kn)` };
    if (isStill(p)) return { kind: 'off', text: 'Ultima posizione nota: probabilmente AIS spento in porto o all\'ancora' };
    const words = age < HOUR_MS ? `${Math.max(1, Math.floor(age / MIN_MS))} min` : `${Math.floor(age / HOUR_MS)} h`;
    return { kind: 'unknown', text: `Nessun segnale da ${words}: fuori copertura o AIS spento` };
  }

  // Lotto A (media-4, punti 17, 19): oltre le navi. Test in test/oltre-logica.test.js (server: test/objects.test.js,
  // test/oltre-server.test.js; pagina: test/pagina-oltre.test.js).
  // Punto 17: oggetti che non sono navi, dalla stessa connessione con aisstream: boe e fari (AidsToNavigationReport, aton),
  // stazioni base a terra (BaseStationReport, base), aerei ed elicotteri SAR (StandardSearchAndRescueAircraftReport, air) e
  // radiofari di emergenza (posizioni da MMSI 970/972/974: AIS-SART, MOB, EPIRB; beacon). Non sono navi: mai in /api/locations.
  const OBJECT_KINDS = Object.freeze(['aton', 'base', 'air', 'beacon']);
  // Tipi di AtoN (ITU-R M.1371, messaggio 21): 1-19 fissi, 20-31 galleggianti; 0 e valori fuori tabella = non specificato
  const ATON_TYPES = Object.freeze(['Aiuto alla navigazione (tipo non specificato)', 'Punto di riferimento', 'Racon',
    'Struttura fissa in mare', 'Segnalamento di relitto (emergenza)', 'Fanale senza settori', 'Fanale a settori',
    'Fanale d\'allineamento anteriore', 'Fanale d\'allineamento posteriore', 'Meda cardinale nord', 'Meda cardinale est',
    'Meda cardinale sud', 'Meda cardinale ovest', 'Meda laterale di sinistra', 'Meda laterale di dritta',
    'Meda di canale preferito a sinistra', 'Meda di canale preferito a dritta', 'Meda di pericolo isolato', 'Meda di acque sicure',
    'Meda speciale', 'Boa cardinale nord', 'Boa cardinale est', 'Boa cardinale sud', 'Boa cardinale ovest',
    'Boa laterale di sinistra', 'Boa laterale di dritta', 'Boa di canale preferito a sinistra', 'Boa di canale preferito a dritta',
    'Boa di pericolo isolato', 'Boa di acque sicure', 'Boa speciale', 'Battello faro / LANBY / piattaforma']);
  const atonType = t => Number.isInteger(t) && t >= 0 && t <= 31 ? t : 0;
  const atonName = t => ATON_TYPES[atonType(t)];
  const atonFloating = t => Number.isInteger(t) && t >= 20 && t <= 31;
  // radiofaro di emergenza dall'MMSI (mmsiKind del punto 27): 'sart' | 'mob' | 'epirb' o null
  const BEACON_SUBS = Object.freeze(['sart', 'mob', 'epirb']);
  function beaconKind(mmsi) {
    const k = mmsiKind(mmsi).kind;
    return BEACON_SUBS.includes(k) ? k : null;
  }
  // Stato di un radiofaro: 'active' con lo stato di navigazione 14 (AIS-SART attivo), 'test' con 15 (in prova); altrimenti
  // dal testo di sicurezza (messaggio 14) degli ultimi 10 min o dal nome («SART ACTIVE», «SART TEST»); senza niente 'unknown'
  // (la pagina lo tratta come un allarme: «stato non dichiarato»).
  const BEACON_TEXT_MS = 10 * MIN_MS;
  const wordIn = (s, w) => typeof s === 'string' && new RegExp(`\\b${w}\\b`, 'i').test(s);
  function beaconState(b) {
    if (!b || typeof b !== 'object') return 'unknown';
    if (b.navStat === 14) return 'active';
    if (b.navStat === 15) return 'test';
    for (const s of [finite(b.textAgeMs) && b.textAgeMs <= BEACON_TEXT_MS ? b.text : null, b.name]) {
      if (wordIn(s, 'ACTIVE')) return 'active';
      if (wordIn(s, 'TEST')) return 'test';
    }
    return 'unknown';
  }
  // Gravità di un messaggio di sicurezza (testo AIS): 'alarm' da un radiofaro con «ACTIVE» o con MAYDAY / SART ACTIVE /
  // MOB ACTIVE / EPIRB ACTIVE da chiunque; 'test' con «TEST»; altrimenti 'info'
  function safetySeverity(mmsi, text) {
    if (typeof text !== 'string' || !text) return 'info';
    if (/\bMAYDAY\b|\b(SART|MOB|EPIRB) ACTIVE\b/i.test(text)) return 'alarm';
    if (wordIn(text, 'TEST')) return 'test';
    if (beaconKind(mmsi) && wordIn(text, 'ACTIVE')) return 'alarm';
    return 'info';
  }
  // Corpo compatto di /api/objects: { time, total, cols: OBJ_COLS, rows }, ago e textAgo = ms prima di time (ora del server),
  // lon e lat a 5 decimali, null finali tolti. sub = tipo AtoN (0-31) o 'sart' | 'mob' | 'epirb'.
  const OBJ_COLS = Object.freeze(['kind', 'mmsi', 'lon', 'lat', 'ago', 'name', 'sub', 'virtual', 'off', 'alt', 'sog', 'cog',
    'state', 'text', 'textAgo']);
  function encodeObjects(list, { time, total } = {}) {
    const rows = [];
    for (const o of Array.isArray(list) ? list : []) {
      const row = OBJ_COLS.map(k => k === 'lon' || k === 'lat' ? round5(o[k]) : k === 'ago' ? time - o.ts
        : k === 'textAgo' ? (finite(o.textTs) ? time - o.textTs : null) : o[k] ?? null);
      while (row.length && row[row.length - 1] === null) row.pop();
      rows.push(row);
    }
    return { time, total: finite(total) ? total : rows.length, cols: OBJ_COLS, rows };
  }
  // → { time, total, objects: [{ kind, mmsi, lon, lat, ts, … }] } (solo i campi presenti, ts e textTs nell'ora del server);
  // righe non valide (tipo sconosciuto, MMSI, coordinate) scartate; corpo non valido = null. Mai eccezioni.
  function decodeObjects(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !finite(body.time) || !Array.isArray(body.rows)) return null;
    const cols = Array.isArray(body.cols) && body.cols.every(k => typeof k === 'string') ? body.cols : OBJ_COLS;
    const objects = [];
    for (const row of body.rows) {
      if (!Array.isArray(row)) continue;
      const v = {};
      cols.forEach((k, i) => { if (row[i] != null) v[k] = row[i]; });
      if (!OBJECT_KINDS.includes(v.kind) || !validMmsi(v.mmsi) || !finite(v.lon) || !finite(v.lat) || Math.abs(v.lat) > 90
        || Math.abs(v.lon) > 180) continue;
      const o = { kind: v.kind, mmsi: v.mmsi, lon: v.lon, lat: v.lat, ts: finite(v.ago) ? body.time - v.ago : body.time };
      for (const k of ['name', 'sub', 'virtual', 'off', 'alt', 'sog', 'cog', 'state', 'text']) if (k in v) o[k] = v[k];
      if (finite(v.textAgo)) o.textTs = body.time - v.textAgo;
      objects.push(o);
    }
    return { time: body.time, total: finite(body.total) ? body.total : objects.length, objects };
  }
  const BEACON_SHORT = Object.freeze({ sart: 'AIS-SART', mob: 'uomo a mare, MOB', epirb: 'EPIRB' });
  const STATE_WORDS = Object.freeze({ active: 'ATTIVO: possibile persona o mezzo in pericolo', test: 'in prova',
    unknown: 'stato non dichiarato: trattato come attivo' });
  const decimalComma = x => String(Math.round(x * 10) / 10).replace('.', ',');
  // Righe del popup di un oggetto: [[etichetta, valore]] in testo semplice (la pagina le passa da esc())
  function objectWords(o, now, units) {
    if (!o || typeof o !== 'object' || !OBJECT_KINDS.includes(o.kind)) return [];
    const out = [];
    if (o.kind === 'aton') {
      out.push(['Tipo', atonName(o.sub)]);
      if (o.virtual) out.push(['Virtuale', 'sì (segnalamento solo elettronico, in mare non c\'è)']);
      if (o.off) out.push(['Fuori posizione', 'sì']);
    } else if (o.kind === 'base') out.push(['Tipo', 'Stazione base AIS a terra']);
    else if (o.kind === 'air') {
      out.push(['Tipo', 'Aereo o elicottero di soccorso (SAR)']);
      out.push(['Quota', !Number.isInteger(o.alt) || o.alt < 0 || o.alt > 4094 ? 'n.d.' : o.alt === 4094 ? '4.094 m o più' : `${dotThousands(o.alt)} m`]);
      if (finite(o.sog)) out.push(['Velocità', (units ? fmtSpeed(o.sog, units) : `${decimalComma(o.sog)} kn`) + (finite(o.cog) ? ` · rotta ${Math.round(o.cog)}°` : '')]);
    } else {
      out.push(['Tipo', MMSI_KIND_LABEL[o.sub] || 'Radiofaro di emergenza']);
      out.push(['Stato', STATE_WORDS[o.state] || STATE_WORDS.unknown]);
    }
    if (validMmsi(o.mmsi)) out.push(['MMSI', String(o.mmsi).padStart(9, '0')]);
    const age = formatAge(finite(now) && finite(o.ts) ? Math.max(0, now - o.ts) : NaN);
    if (age) out.push(['Ultimo segnale', age]);
    if (typeof o.text === 'string' && o.text) {
      const ta = formatAge(finite(now) && finite(o.textTs) ? Math.max(0, now - o.textTs) : NaN);
      out.push(['Messaggio', `«${o.text}»` + (ta ? ` (${ta})` : '')]);
    }
    return out;
  }
  // Avviso dei radiofari attivi nella vista: a = { n, ago (ms dell'ultimo segnale del più recente), sub, state } → testo senza
  // secondi, o null senza radiofari
  function alarmText(a) {
    if (!a || typeof a !== 'object' || !(a.n >= 1)) return null;
    const age = formatAge(finite(a.ago) ? Math.max(0, a.ago) : 0);
    if (a.n > 1) return `⚠ ${a.n} radiofari di emergenza qui vicino: il più recente ${age}.`;
    const what = BEACON_SHORT[a.sub] || 'AIS-SART';
    return a.state === 'active' ? `⚠ Radiofaro di emergenza attivo (${what}) qui vicino: ultimo segnale ${age}.`
      : `⚠ Radiofaro di emergenza (${what}) qui vicino, stato non dichiarato: ultimo segnale ${age}.`;
  }
  // Colori dei simboli degli strati (pagina): chiari sul fondo scuro, tutti con il contorno #0b1118; rosso solo per i
  // radiofari attivi e il segno «fuori posizione». ≥ 3:1 sul fondo e sulla mappa invertita (test/oltre-logica.test.js).
  const OBJ_COLORS = Object.freeze({ aton: '#e6edf3', base: '#c9d4e0', air: '#e6edf3', beacon: '#c9d4e0', alarm: '#ff5a5a',
    off: '#ff5a5a', outline: '#0b1118' });
  // Punto 19: copertura. aisstream non dice quale stazione riceve: si contano i messaggi di posizione di navi e radiofari
  // per cella di 0,25° (circa 28 × 20 km alle nostre latitudini), in 24 contatori orari sul server (CoverageGrid di
  // objects.js). cellId = riga × 1440 + colonna dall'angolo sud-ovest (-90, -180); 90 nell'ultima riga, 180 = -180.
  // colors: quattro gradini di messaggi in 24 h per cella da 0,25° (< 10, 10-100, 100-1.000, > 1.000) a luminosità crescente.
  const COV = Object.freeze({ step: 0.25, hours: 24, lowH: 20, colors: Object.freeze(['#3b5b8c', '#3f8fb0', '#58c0a0', '#c8f08f']),
    limits: Object.freeze([10, 100, 1000]) });
  const COV_COLS = 1440, COV_ROWS = 720;
  function cellId(lat, lon) {
    if (!finite(lat) || !finite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const row = Math.min(COV_ROWS - 1, Math.floor((lat + 90) / COV.step)), col = Math.floor((lon + 180) / COV.step) % COV_COLS;
    return row * COV_COLS + col;
  }
  const cellOrigin = id => ({ lat: Math.floor(id / COV_COLS) * COV.step - 90, lon: (id % COV_COLS) * COV.step - 180 });
  // passo delle celle per lo zoom della pagina: ≤ 4 → 4°, 5-7 → 1°, ≥ 8 → 0,25°
  const covStep = zoom => zoom <= 4 ? 4 : zoom <= 7 ? 1 : 0.25;
  // gradino 0-3 dei messaggi in 24 h di una cella di passo step, riportati all'area di una cella da 0,25°
  function covLevel(n24, step) {
    const k = finite(step) && step > 0 ? (step / COV.step) ** 2 : 1, n = finite(n24) ? n24 / k : 0;
    return n < COV.limits[0] ? 0 : n < COV.limits[1] ? 1 : n <= COV.limits[2] ? 2 : 3;
  }
  const COV_STEPS = Object.freeze([0.25, 1, 4]);
  // corpo di /api/coverage → { time, step, hour, cells: [{ lon, lat, n, h }], stations: [{ kind: 'base', mmsi, lon, lat, ts }] }
  // (angolo sud-ovest della cella, n in 24 h, h nell'ultima ora completa); righe non valide scartate; corpo non valido = null
  function decodeCoverage(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !finite(body.time) || !COV_STEPS.includes(body.step)
      || !Array.isArray(body.rows)) return null;
    const cells = [], stations = [];
    for (const r of body.rows) {
      if (!Array.isArray(r) || !finite(r[0]) || !finite(r[1]) || !finite(r[2])) continue;
      cells.push({ lon: r[0], lat: r[1], n: r[2], h: finite(r[3]) ? r[3] : 0 });
    }
    for (const r of Array.isArray(body.stations) ? body.stations : []) {
      if (!Array.isArray(r) || !validMmsi(r[0]) || !finite(r[1]) || !finite(r[2])) continue;
      stations.push({ kind: 'base', mmsi: r[0], lon: r[1], lat: r[2], ts: finite(r[3]) ? body.time - r[3] : body.time });
    }
    return { time: body.time, step: body.step, hour: finite(body.hour) ? body.hour : null, cells, stations };
  }
  // cov della vista fmt=2: { h (ultima ora completa, null se non nota), n (24 h) } o null
  const covOf = c => c && typeof c === 'object' && finite(c.n) && (c.h === null || finite(c.h)) ? { h: c.h, n: c.n } : null;
  // avviso «pochi segnali»: meno di COV.lowH messaggi nell'ultima ora nel riquadro chiesto, da zoom 7, meno di 10 navi
  // nella vista, a giro finito
  function lowSignal(s) {
    if (!s || typeof s !== 'object' || !s.loaded) return false;
    const c = covOf(s.cov);
    return !!c && finite(c.h) && c.h < COV.lowH && finite(s.zoom) && s.zoom >= 7 && finite(s.inView) && s.inView < 10;
  }
  // Righe dei radiofari attivi nella vista fmt=2 ([mmsi, lon, lat, ago, sub, state, name]) → oggetti { mmsi, lon, lat, ts,
  // sub, state, name } (ts nell'ora del server); solo stato 'active' o 'unknown', righe non valide scartate
  const ALARMS_MAX = 20;
  function decodeAlarms(list, time) {
    const out = [];
    if (!Array.isArray(list) || !finite(time)) return out;
    for (const r of list) {
      if (!Array.isArray(r)) continue;
      const [mmsi, lon, lat, ago, sub, state, name] = r;
      if (!validMmsi(mmsi) || !finite(lon) || !finite(lat) || !BEACON_SUBS.includes(sub) || (state !== 'active' && state !== 'unknown')) continue;
      out.push({ mmsi, lon, lat, ts: finite(ago) ? time - ago : time, sub, state, name: typeof name === 'string' ? name : null });
      if (out.length >= ALARMS_MAX) break;
    }
    return out;
  }

  // Lotto A (gruppo 5, punti 54, 34, 32, 33): salute del flusso, messaggi ritrasmessi e a lungo raggio, diretta.
  // Punto 34 (test in test/salute.test.js): parole e grafico del riquadro «Stato del server» dalla voce health di /api/status
  // (health.js del server). healthWords(h) → { lines, alerts, chart }: righe in italiano (numeri con il punto delle migliaia,
  // percentuali con la virgola, «n.d.» per una media che non c'è ancora), testi degli avvisi del server e descrizione del
  // grafico per il lettore di schermo (aria-label); senza health (server vecchio) il testo fisso. Mai eccezioni.
  const pctWords = x => { const v = (x * 100).toFixed(1).replace('.', ','); return (v.endsWith(',0') ? v.slice(0, -2) : v) + ' %'; };
  function healthWords(h) {
    if (!h || typeof h !== 'object') return { lines: ['Il server non dà questi dati.'], alerts: [], chart: null };
    const n = x => (finite(x) ? dotThousands(x) : 'n.d.');
    const lines = [`${n(h.lastMin)} messaggi al minuto (media dell'ultima ora ${n(h.avg60)}, delle 24 h ${n(h.avg24h)})`];
    if (finite(h.unique24h)) lines.push(`${h.unique24hPartial ? 'almeno ' : ''}${n(h.unique24h)} navi nelle ultime 24 h`);
    if (finite(h.availability24h)) lines.push(`connessione ${pctWords(h.availability24h)} nelle 24 h`);
    if (finite(h.rejectRate1h)) lines.push(`${pctWords(h.rejectRate1h)} delle posizioni scartate nell'ultima ora`);
    if (finite(h.reconnects1h) && h.reconnects1h > 0) lines.push(`${n(h.reconnects1h)} riconnessioni nell'ultima ora`);
    const alerts = Array.isArray(h.alerts) ? h.alerts.filter(a => a && typeof a.text === 'string').map(a => a.text) : [];
    let chart = null;
    if (Array.isArray(h.minutes) && h.minutes.length) {
      const v = h.minutes.map(x => (finite(x) ? x : 0)), lo = Math.min(...v), hi = Math.max(...v);
      chart = 'Messaggi al minuto nell\'ultima ora: ' + (hi === 0 ? 'nessun messaggio'
        : `da ${dotThousands(lo)} a ${dotThousands(hi)}, ultimo ${dotThousands(v[v.length - 1])}`);
    }
    return { lines, alerts, chart };
  }
  // Gruppo 6, lotto A: righe delle fonti per «Stato del server» (voce sources di /api/status: nome → { state, connected,
  // active, error, lastDataAt, lastMin, retired, endAt, … }). Testo semplice (la pagina lo passa da esc()); mai eccezioni.
  // fmtTime(ms) → «HH:MM» (default: ora del browser). aisstream in pensione: «aisstream: chiuso (dal 31/12/2026), riprovo ogni
  // ora · prossimo tentativo HH:MM» o «aisstream: nessun dato da 5 connessioni, riprovo ogni ora · prossimo tentativo HH:MM».
  const SOURCE_SHORT = { aisstream: 'aisstream', openwaters: 'Open Waters', digitraffic: 'Digitraffic', barentswatch: 'BarentsWatch',
    kystverket: 'Kystverket' };
  const SOURCE_STATE = { connected: 'collegata', connecting: 'in connessione', waiting: 'in attesa (server di riserva)',
    off: 'spenta (mancano le credenziali)', paused: 'in pausa', error: 'non raggiungibile', retired: 'in pensione' };
  const hhmm = t => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  function agoWords(ms) {
    if (!(ms >= 0)) return null;
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s} s fa` : s < 3600 ? `${Math.round(s / 60)} min fa` : `${Math.round(s / 3600)} h fa`;
  }
  function sourcesWords(sources, now, fmtTime = hhmm) {
    try {
      if (!sources || typeof sources !== 'object' || Array.isArray(sources)) return [];
      const names = Object.keys(sources).sort((a, b) => (SOURCE_ORDER.indexOf(a) + 1 || 99) - (SOURCE_ORDER.indexOf(b) + 1 || 99));
      const out = [];
      for (const n of names) {
        const s = sources[n];
        if (!s || typeof s !== 'object') continue;
        const label = SOURCE_SHORT[n] || n;
        const r = s.retired && typeof s.retired === 'object' ? s.retired : null;
        const next = r && finite(r.nextRetryAt) && r.nextRetryAt > now ? ` · prossimo tentativo ${fmtTime(r.nextRetryAt)}` : '';
        const rate = finite(s.lastMin) ? ` · ${dotThousands(s.lastMin)} msg/min` : '';
        if (r && !s.connected) {
          if (r.reason === 'end-date') {
            const end = finite(s.endAt) ? new Date(s.endAt - 1) : null;
            const day = end ? ` (dal ${String(end.getUTCDate()).padStart(2, '0')}/${String(end.getUTCMonth() + 1).padStart(2, '0')}/${end.getUTCFullYear()})` : '';
            out.push(`${label}: chiuso${day}, riprovo ogni ora${next}`);
          } else out.push(`${label}: nessun dato da ${finite(r.emptyCloses) ? r.emptyCloses : 5} connessioni, riprovo ogni ora${next}`);
          continue;
        }
        const ago = finite(s.lastDataAt) ? agoWords(now - s.lastDataAt) : null;
        const state = s.active ? 'attiva' : SOURCE_STATE[s.state] || 'stato sconosciuto';
        const err = !s.active && typeof s.error === 'string' && s.error ? ` · ${s.error.slice(0, 160)}` : '';
        out.push(`${label}: ${state}${r ? ' (chiusa, risponde ancora)' : ''}${rate}${ago ? ` · ultimo dato ${ago}` : s.active ? '' : ' · nessun dato'}${err}`);
      }
      return out;
    } catch { return []; }
  }
  // Percorso SVG (attributo d) dei valori in un riquadro w × h, dal più vecchio a sinistra; scala = il più alto fra i valori,
  // la media avg (se data) e 1; 1 px di margine sopra e sotto; avgY = altezza della media (null senza). Valori non validi = 0.
  function sparkPath(values, w, h, avg) {
    const v = Array.isArray(values) ? values.map(x => (finite(x) ? x : 0)) : [];
    const max = Math.max(1, ...v, finite(avg) ? avg : 0);
    const r1 = x => Math.round(x * 10) / 10, y = x => r1(1 + (1 - x / max) * (h - 2));
    const d = v.map((x, i) => `${i ? 'L' : 'M'}${r1(v.length > 1 ? i * w / (v.length - 1) : 0)},${y(x)}`).join('');
    return { d, max, avgY: finite(avg) && v.length ? y(avg) : null };
  }

  // Punto 33 (test in test/lungo-raggio.test.js): messaggio ritrasmesso da un ripetitore (RepeatIndicator > 0). Ignorato per la
  // posizione se la nave ha un fix diretto da meno di REPEAT_MS (prev.dts = ora dell'ultimo fix diretto accettato): una copia
  // ritrasmessa arriva in ritardo e farebbe tornare indietro la nave. repeatOk(prev, now) → true = la si può accettare.
  const REPEAT_MS = 60000;
  const repeatOk = (prev, now, ms = REPEAT_MS) => !(prev && finite(prev.dts) && now - prev.dts < ms);

  // Punto 32 (test in test/lungo-raggio.test.js): posizione approssimata del tipo 27 (AIS a lungo raggio, ~185 m), regola di
  // AIS-catcher: la si prende solo se l'ultimo fix è già approssimato, manca, o è più vecchio di min(maxMs, 0,25 NM / velocità)
  // (velocità valida > 0 dell'ultimo fix; n.d. o 0 → maxMs, 10 min). longRangeOk(prev, now) → true = la si può accettare.
  // Revisione 5: latency (PositionLatency = 1, posizione più vecchia di 5 s) → mai al posto di un fix di meno di
  // LONG_RANGE_LATE_MS (3 min), nemmeno approssimato.
  const LONG_RANGE_MAX_MS = 600000, LONG_RANGE_LATE_MS = 180000;
  function longRangeOk(prev, now, maxMs = LONG_RANGE_MAX_MS, { latency = false } = {}) {
    if (latency && prev && finite(prev.ts) && finite(now) && now - prev.ts < LONG_RANGE_LATE_MS) return false;
    if (!prev || prev.approx) return true;
    if (!finite(prev.ts) || !finite(now)) return true;
    const kn = finite(prev.sog) && prev.sog > 0 && prev.sog < 102.3 ? prev.sog : 0;
    const limit = kn ? Math.min(maxMs, 0.25 / kn * 3600e3) : maxMs;
    return now - prev.ts >= limit;
  }

  // Punto 54, decisione 5 (test in test/diretta-logica.test.js): ritardo della riproduzione. Con la diretta attiva la mappa
  // può stare a STREAM_DELAY_MS (7 s = push di 5 s + 2 s) invece di ANIM_DELAY_MS (15 s); delayStep(cur, target, dtMs) sposta
  // il ritardo verso target di al più 0,5 s per secondo (scendendo la riproduzione va a 1,5×, salendo a 0,5×: mai indietro,
  // nessuna nave salta). dt non finito o negativo = fermo.
  const STREAM_DELAY_MS = 7000;
  // Revisione del lotto A: il server dice ogni quanto manda i cambi (status.streamEveryMs; 10 s di default): ritardo = quello
  // + 2 s, mai oltre ANIM_DELAY_MS; senza il dato (server di prima della revisione) STREAM_DELAY_MS.
  const liveDelayMs = everyMs => (finite(everyMs) && everyMs > 0 ? Math.min(ANIM_DELAY_MS, everyMs + 2000) : STREAM_DELAY_MS);
  function delayStep(cur, target, dtMs) {
    if (!finite(cur)) return finite(target) ? target : ANIM_DELAY_MS;
    if (!finite(target) || !finite(dtMs) || dtMs <= 0) return cur;
    const step = dtMs * 0.5;
    return cur > target ? Math.max(target, cur - step) : Math.min(target, cur + step);
  }

  // Punto 9: filtri su tipo, stato di navigazione, velocità, ricezione recente e movimento. Gli stessi in /api/locations
  // (parametri types, status, minSog, maxSog, seen, moving, applicati prima del campione) e nella pagina.
  // Test in test/filtri-logica.test.js e test/filtri.test.js.
  // Gruppi dello stato di navigazione AIS (0-15); 'other' prende 9-15, stato mancante o non valido e la classe B.
  const NAV_GROUPS = [
    { key: 'underway', label: 'In navigazione', codes: [0, 8] },
    { key: 'anchor', label: 'All\'ancora', codes: [1] },
    { key: 'moored', label: 'Ormeggiata', codes: [5] },
    { key: 'fishing', label: 'In pesca', codes: [7] },
    { key: 'limited', label: 'Manovra limitata o incagliata', codes: [2, 3, 4, 6] },
    { key: 'other', label: 'Altro / non indicato', codes: [] },
  ];
  const navGroup = navStat => (NAV_GROUPS.find(g => g.codes.includes(navStat)) || NAV_GROUPS[NAV_GROUPS.length - 1]).key;

  // Testo di un parametro (null, numero o stringa); qualunque altra cosa o un errore = ''
  function paramText(x) {
    if (x == null) return '';
    if (typeof x === 'number') return String(x);
    if (typeof x !== 'string') return '';
    return x.trim();
  }
  // Numero decimale scritto per esteso (anche con esponente); '', esadecimale, Infinity, NaN, '5kn' = null
  function decimal(x) {
    const s = paramText(x);
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  // Chiavi valide fra quelle separate da virgola, nell'ordine di list e senza doppioni; nessuna o tutte = null.
  // aliases: chiavi vecchie → chiavi nuove (punto 18, solo per i tipi: service = tug + authority)
  function keysOf(x, list, aliases = null) {
    const asked = new Set(paramText(x).split(',').map(k => k.trim()));
    if (aliases) for (const k of [...asked]) if (Object.hasOwn(aliases, k)) for (const a of aliases[k]) asked.add(a);
    const keys = list.map(t => t.key).filter(k => asked.has(k));
    return keys.length && keys.length < list.length ? keys : null;
  }
  // Revisione del lotto A, 2: service c'è solo nelle chiavi di prima del punto 18 (pagine vecchie, filtri salvati, link),
  // quando «other» comprendeva anche le unità veloci: con service, other aggiunge highspeed. Senza service non si sa
  // (deploy/README.md, «Compatibilità fra pagina e server»).
  function legacyTypes(x) {
    const text = paramText(x), keys = text.split(',').map(k => k.trim());
    return keys.includes('service') && keys.includes('other') && !keys.includes('highspeed') ? text + ',highspeed' : x;
  }
  // Filtri salvati dalla pagina (localStorage['boatradar:filtri']): davanti FILTER_SAVE_MARK, così un valore senza è di
  // prima del punto 18. migrateSavedFilter(raw) → la query del filtro nel formato di adesso: senza marcatore, other
  // comprende anche highspeed (aggiunta a types). savedFilterText(key): il valore da salvare ('' = niente filtro).
  const FILTER_SAVE_MARK = 'v=2';
  function migrateSavedFilter(raw) {
    if (typeof raw !== 'string') return '';
    const parts = raw.split('&');
    if (parts[0] === FILTER_SAVE_MARK) return parts.slice(1).join('&');
    return parts.map(p => {
      if (!p.startsWith('types=')) return p;
      const keys = p.slice(6).split(',');
      return keys.includes('other') && !keys.includes('highspeed') ? `${p},highspeed` : p;
    }).join('&');
  }
  const savedFilterText = key => (typeof key === 'string' && key ? `${FILTER_SAVE_MARK}&${key}` : '');
  // Arrotondamento a 1/scale; + 0 trasforma -0 in 0
  const roundTo = (n, scale) => Math.round(n * scale) / scale + 0;

  // Filtro normalizzato dai parametri q = { types, status, minSog, maxSog, seen, moving, hazard } (stringhe, come da URL):
  // { types, status, minSog, maxSog, seen, moving, hazard } con null = nessun vincolo, oppure null se nessun vincolo resta.
  // types e status: chiavi di TYPES e NAV_GROUPS separate da virgola (sconosciute scartate, tutte = nessun vincolo);
  // minSog e maxSog in nodi fra 0 e 102,2 arrotondati a 0,1 (minimo 0 = nessuno; minimo oltre il massimo = entrambi
  // ignorati); seen in minuti, > 0 e ≤ 1440, arrotondato a 0,01; moving '1' = in moto, '0' = ferme; hazard '1' = solo
  // carichi pericolosi o inquinanti (punto 46, hazardCategory), qualunque altro valore nessun vincolo. Mai eccezioni.
  function parseFilter(q) {
    if (!q || typeof q !== 'object') return null;
    const sog = x => { const n = decimal(x); if (n === null) return null; const r = roundTo(n, 10); return r >= 0 && r <= 102.2 ? r : null; };
    let minSog = sog(q.minSog), maxSog = sog(q.maxSog);
    if (minSog === 0) minSog = null;
    if (minSog !== null && maxSog !== null && minSog > maxSog) minSog = maxSog = null;
    const seenN = decimal(q.seen), seenR = seenN === null ? null : roundTo(seenN, 100);
    const mv = paramText(q.moving);
    const f = { types: keysOf(legacyTypes(q.types), TYPES, TYPE_ALIASES), status: keysOf(q.status, NAV_GROUPS), minSog, maxSog,
      seen: seenR > 0 && seenR <= 1440 ? seenR : null, moving: mv === '1' ? true : mv === '0' ? false : null,
      hazard: paramText(q.hazard) === '1' ? true : null };
    return Object.values(f).some(v => v !== null) ? f : null;
  }

  // Forma canonica del filtro, solo i campi presenti in ordine fisso:
  // 'types=cargo,tanker&status=moored&minSog=5&maxSog=20&seen=15&moving=1&hazard=1'; '' senza filtro (hazard in coda:
  // le chiavi di prima del punto 46 non cambiano).
  // parseFilter dei suoi parametri restituisce lo stesso filtro (la usano la chiave della cache e localStorage).
  function filterKey(f) {
    if (!f) return '';
    const parts = [];
    if (f.types) parts.push('types=' + f.types.join(','));
    if (f.status) parts.push('status=' + f.status.join(','));
    for (const k of ['minSog', 'maxSog', 'seen']) if (f[k] != null) parts.push(`${k}=${f[k]}`);
    if (f.moving != null) parts.push('moving=' + (f.moving ? 1 : 0));
    if (f.hazard) parts.push('hazard=1');
    return parts.join('&');
  }

  // true se la posizione p = { sog, navStat, ts } della nave v = { shipType } passa il filtro f all'ora now (ms).
  // Velocità non nota (mancante o 102,3) non passa né minimo né massimo; seen: età ≤ seen minuti, ora non valida no;
  // moving: in moto = non ferma (isStill del punto 8), così in moto e ferme dividono tutte le navi; hazard: tipo con
  // categoria di carico pericoloso (punto 46). f null = passa.
  function passesFilter(p, v, f, now) {
    if (!f) return true;
    if (f.types && !f.types.includes(typeOf(v?.shipType).key)) return false;
    if (f.status && !f.status.includes(navGroup(p.navStat))) return false;
    if (f.minSog != null && !(validSog(p.sog) && p.sog >= f.minSog)) return false;
    if (f.maxSog != null && !(validSog(p.sog) && p.sog <= f.maxSog)) return false;
    if (f.seen != null && !(now - toMs(p.ts) <= f.seen * MIN_MS)) return false;
    if (f.moving != null && isStill(p) === f.moving) return false;
    if (f.hazard && !hazardCategory(v?.shipType)) return false;
    return true;
  }

  // Revisione 6 (lotto C): parte del filtro mandato (sent, forma di filterKey) che il server ha applicato (got, filter della
  // risposta), confrontata campo per campo con parseFilter: restano solo i campi mandati con lo stesso valore. '' = niente.
  // Un campo applicato a metà (es. un tipo sconosciuto tolto da types) non resta: lo applica solo la pagina.
  function acceptedFilterKey(sent, got) {
    const parse = key => parseFilter(Object.fromEntries(new URLSearchParams(typeof key === 'string' ? key : '')));
    const a = parse(sent), b = parse(got);
    if (!a || !b) return '';
    const part = {};
    for (const k of Object.keys(a)) part[k] = a[k] != null && JSON.stringify(a[k]) === JSON.stringify(b[k]) ? a[k] : null;
    return filterKey(part);
  }

  // Quanti criteri sono attivi (per «· 2 attivi»): tipi, stato, velocità (da e a contano una volta), ricezione, movimento,
  // carico pericoloso
  const filterCount = f => !f ? 0 : [f.types, f.status, f.minSog ?? f.maxSog, f.seen, f.moving, f.hazard].filter(x => x != null).length;

  // Lotto B (punti 27, 44, 46, 23): dati della scheda nave. Test in test/scheda-logica.test.js e test/pagina-scheda.test.js.
  // Punto 27: tipo di MMSI (ITU-R M.585). Prime 3 cifre dell'identità (MID) = paese. Tabella parziale.
  const MID_NAMES = Object.freeze({201:'Albania',205:'Belgio',209:'Cipro',210:'Cipro',211:'Germania',212:'Cipro',215:'Malta',218:'Germania',219:'Danimarca',
    220:'Danimarca',224:'Spagna',225:'Spagna',226:'Francia',227:'Francia',228:'Francia',229:'Malta',230:'Finlandia',231:'Isole Faroe',
    232:'Regno Unito',233:'Regno Unito',234:'Regno Unito',235:'Regno Unito',236:'Gibilterra',237:'Grecia',238:'Croazia',239:'Grecia',
    240:'Grecia',241:'Grecia',244:'Paesi Bassi',245:'Paesi Bassi',246:'Paesi Bassi',247:'Italia',248:'Malta',249:'Malta',250:'Irlanda',
    251:'Islanda',253:'Lussemburgo',255:'Madeira',256:'Malta',257:'Norvegia',258:'Norvegia',259:'Norvegia',261:'Polonia',263:'Portogallo',
    265:'Svezia',266:'Svezia',269:'Svizzera',271:'Turchia',272:'Ucraina',273:'Russia',275:'Lettonia',276:'Estonia',277:'Lituania',
    303:'USA (Alaska)',304:'Antigua e Barbuda',305:'Antigua e Barbuda',308:'Bahamas',309:'Bahamas',310:'Bermuda',311:'Bahamas',
    316:'Canada',319:'Isole Cayman',338:'USA',351:'Panama',352:'Panama',353:'Panama',354:'Panama',355:'Panama',356:'Panama',357:'Panama',
    366:'USA',367:'USA',368:'USA',369:'USA',370:'Panama',371:'Panama',372:'Panama',373:'Panama',374:'Panama',375:'St. Vincent e Grenadine',
    376:'St. Vincent e Grenadine',377:'St. Vincent e Grenadine',378:'Isole Vergini Brit.',412:'Cina',413:'Cina',414:'Cina',431:'Giappone',
    432:'Giappone',440:'Corea del Sud',441:'Corea del Sud',477:'Hong Kong',518:'Isole Cook',538:'Isole Marshall',563:'Singapore',
    564:'Singapore',565:'Singapore',566:'Singapore',636:'Liberia',637:'Liberia',
    242:'Marocco',252:'Liechtenstein',254:'Monaco',262:'Montenegro',264:'Romania',267:'Slovacchia',270:'Rep. Ceca',274:'Macedonia del Nord',
    278:'Slovenia',279:'Serbia',207:'Bulgaria',208:'Vaticano',203:'Austria',204:'Azzorre',206:'Bielorussia',213:'Georgia',214:'Moldavia',
    216:'Armenia',243:'Ungheria',
    312:'Belize',314:'Barbados',323:'Cuba',325:'Dominica',327:'Rep. Dominicana',330:'Grenada',332:'Guatemala',334:'Honduras',
    336:'Haiti',339:'Giamaica',341:'St. Kitts e Nevis',343:'St. Lucia',345:'Messico',350:'Nicaragua',362:'Trinidad e Tobago',
    401:'Afghanistan',403:'Arabia Saudita',405:'Bangladesh',408:'Bahrein',410:'Bhutan',416:'Taiwan',417:'Sri Lanka',419:'India',
    422:'Iran',423:'Azerbaigian',425:'Iraq',428:'Israele',436:'Kazakistan',438:'Giordania',445:'Corea del Nord',447:'Kuwait',
    450:'Libano',455:'Maldive',457:'Mongolia',459:'Nepal',461:'Oman',463:'Pakistan',466:'Qatar',468:'Siria',470:'Emirati Arabi',
    471:'Emirati Arabi',472:'Tagikistan',473:'Yemen',475:'Yemen',503:'Australia',506:'Myanmar',508:'Brunei',510:'Micronesia',
    511:'Palau',512:'Nuova Zelanda',514:'Cambogia',515:'Cambogia',520:'Figi',523:'Isole Cocos',525:'Indonesia',529:'Kiribati',
    533:'Malesia',536:'Isole Marianne',544:'Nauru',546:'Polinesia Francese',548:'Filippine',553:'Papua Nuova Guinea',557:'Isole Salomone',
    559:'Samoa Americane',561:'Samoa',567:'Thailandia',570:'Tonga',572:'Tuvalu',574:'Vietnam',576:'Vanuatu',577:'Vanuatu',
    601:'Sudafrica',603:'Angola',605:'Algeria',609:'Burundi',610:'Benin',613:'Camerun',616:'Comore',618:'Crozet',619:'Costa d\'Avorio',
    620:'Comore',621:'Gibuti',622:'Egitto',624:'Etiopia',625:'Eritrea',626:'Gabon',627:'Ghana',629:'Gambia',630:'Guinea-Bissau',
    631:'Guinea Equatoriale',632:'Guinea',634:'Kenya',642:'Libia',644:'Lesotho',645:'Mauritius',647:'Madagascar',649:'Mali',
    650:'Mozambico',654:'Mauritania',655:'Malawi',656:'Niger',657:'Nigeria',659:'Namibia',660:'Riunione',661:'Ruanda',662:'Sudan',
    663:'Senegal',664:'Seychelles',666:'Somalia',667:'Sierra Leone',668:'São Tomé',669:'Eswatini',671:'Togo',672:'Tunisia',
    674:'Tanzania',675:'Uganda',676:'Congo (RD)',677:'Tanzania',678:'Zambia',679:'Zimbabwe',
    701:'Argentina',710:'Brasile',720:'Bolivia',725:'Cile',730:'Colombia',735:'Ecuador',740:'Falkland',745:'Guyana francese',
    750:'Guyana',755:'Paraguay',760:'Perù',765:'Suriname',770:'Uruguay',775:'Venezuela'});

  // Tipo di MMSI: { kind, mid } (mid numero, o null per i dispositivi di soccorso). Non intero da 1 a 999999999 =
  // invalid; si completa a 9 cifre con zeri davanti; MID fuori da 201-775 = invalid.
  const MMSI_KIND_LABEL = Object.freeze({ ship: 'Nave', coast: 'Stazione costiera', group: 'Gruppo di navi',
    sar: 'Aeromobile SAR', aton: 'Aiuto alla navigazione (AtoN)', auxiliary: 'Imbarcazione ausiliaria',
    handheld: 'Radio VHF portatile', sart: 'Trasponditore di soccorso (AIS-SART)', mob: 'Dispositivo uomo a mare (MOB)',
    epirb: 'Radiofaro di emergenza (EPIRB)', invalid: 'MMSI non valido' });
  const MMSI_PREFIX = [['970', 'sart', null], ['972', 'mob', null], ['974', 'epirb', null], ['111', 'sar', 3], ['99', 'aton', 2],
    ['98', 'auxiliary', 2], ['00', 'coast', 2], ['0', 'group', 1], ['8', 'handheld', 1]];
  function mmsiKind(mmsi) {
    const invalid = { kind: 'invalid', mid: null };
    if (!Number.isInteger(mmsi) || mmsi < 1 || mmsi > 999999999) return invalid;
    const s = String(mmsi).padStart(9, '0');
    let kind = null, at = 0;
    for (const [prefix, k, pos] of MMSI_PREFIX) if (s.startsWith(prefix)) { kind = k; at = pos; break; }
    if (!kind) { if (s[0] < '2' || s[0] > '7') return invalid; kind = 'ship'; }
    if (at === null) return { kind, mid: null };
    const mid = Number(s.slice(at, at + 3));
    return mid >= 201 && mid <= 775 ? { kind, mid } : invalid;
  }
  // Bandiera: solo per navi e loro imbarcazioni ausiliarie (le stazioni non battono bandiera); null se il MID non è in tabella
  function flagOf(mmsi) {
    const { kind, mid } = mmsiKind(mmsi);
    return (kind === 'ship' || kind === 'auxiliary') && Object.hasOwn(MID_NAMES, mid) ? MID_NAMES[mid] : null;
  }
  const countryOf = mid => mid != null && Object.hasOwn(MID_NAMES, mid) ? MID_NAMES[mid] : null;
  // Il server riceve solo messaggi di navi (posizione e dati statici): un MMSI con la forma di una stazione costiera, di un
  // gruppo, di un aeromobile SAR o di un AtoN su una nave è programmato male a bordo (MMSI anomalo). Forma in minuscolo.
  const STATION_FORMS = Object.freeze({ coast: 'stazione costiera', group: 'gruppo di navi', sar: 'aeromobile SAR',
    aton: 'AtoN, aiuto alla navigazione' });
  const anomalousMmsi = mmsi => Object.hasOwn(STATION_FORMS, mmsiKind(mmsi).kind);
  // Riga «Tipo di MMSI»: null per le navi; «MMSI anomalo per una nave (forma di stazione costiera · Italia)» per le forme
  // di stazione; altrimenti il tipo e, se noto, il paese («Radio VHF portatile · Italia»)
  function mmsiWords(mmsi) {
    const { kind, mid } = mmsiKind(mmsi);
    if (kind === 'ship') return null;
    const country = countryOf(mid);
    if (Object.hasOwn(STATION_FORMS, kind))
      return `MMSI anomalo per una nave (forma di ${[STATION_FORMS[kind], country].filter(Boolean).join(' · ')})`;
    return [MMSI_KIND_LABEL[kind], country].filter(Boolean).join(' · ');
  }
  // Riga «Bandiera»: flagOf per navi e ausiliari; per gli MMSI anomali il paese del MID con l'avviso
  // («Italia (dal MID, MMSI anomalo)»); null per il resto o se il MID non è in tabella
  function flagWords(mmsi) {
    if (!anomalousMmsi(mmsi)) return flagOf(mmsi);
    const country = countryOf(mmsiKind(mmsi).mid);
    return country ? `${country} (dal MID, MMSI anomalo)` : null;
  }
  // Registri italiani (Barca italiana…) in scheda: MID 247 per navi, ausiliari e MMSI anomali
  function italianRegistries(mmsi) {
    const { kind, mid } = mmsiKind(mmsi);
    return mid === 247 && (kind === 'ship' || kind === 'auxiliary' || Object.hasOwn(STATION_FORMS, kind));
  }

  // Punto 44: stato di navigazione dichiarato (impostato a mano dall'equipaggio, spesso non aggiornato) e cosa fa la nave.
  const NAV_STATUS_LABEL = Object.freeze(['In navigazione a motore', 'All\'ancora', 'Non governabile', 'Manovrabilità limitata',
    'Limitata dal pescaggio', 'Ormeggiata', 'Incagliata', 'In pesca', 'In navigazione a vela']);
  // { declared: etichetta o null, still: isStill (punto 8), mismatch }: 'moving' se dichiara all'ancora, ormeggiata o
  // incagliata (1, 5, 6) ma per isStill non è ferma (velocità nota da 3 kn); 'still' se dichiara in navigazione (0, 8) con
  // velocità nota fino a 0,5 kn; altrimenti null. Il filtro «Stato di navigazione» resta sul dichiarato.
  function effectiveStatus(navStat, sog) {
    const declared = Number.isInteger(navStat) && navStat >= 0 && navStat < NAV_STATUS_LABEL.length ? NAV_STATUS_LABEL[navStat] : null;
    const still = isStill({ navStat, sog });
    const mismatch = STILL_STATUS.includes(navStat) && !still ? 'moving'
      : (navStat === 0 || navStat === 8) && validSog(sog) && sog <= 0.5 ? 'still' : null;
    return { declared, still, mismatch };
  }
  // una cifra decimale con la virgola, come in tutta la scheda («7,4 m», «90,0°», «8,0 kn»)
  const oneDecimal = n => n.toFixed(1).replace('.', ',');
  const knots = n => oneDecimal(n) + ' kn';
  const lowerFirst = t => t.charAt(0).toLowerCase() + t.slice(1);
  // Riga «Stato»: il dichiarato; se contrasta «Dichiara: ormeggiata · in realtà in moto a 8,0 kn» (o «ferma (0,0 kn)»)
  // gruppo 5, lotto B, punto 59 (emendamento del coordinatore): units in coda, la velocità nell'unità scelta (fmtSpeed);
  // senza, come prima (nodi)
  function statusWords(navStat, sog, units) {
    const { declared, mismatch } = effectiveStatus(navStat, sog);
    if (!declared) return null;
    if (!mismatch) return declared;
    const v = units ? fmtSpeed(sog, units) : knots(sog);
    return `Dichiara: ${lowerFirst(declared)} · in realtà ${mismatch === 'moving' ? 'in moto a ' + v : `ferma (${v})`}`;
  }

  // Punto 46: categoria del carico pericoloso o inquinante dal tipo di nave AIS (IMO: X, Y, Z, OS = unità 1-4 delle decine
  // 2 WIG, 4 unità veloci, 6 passeggeri, 7 cargo, 8 petroliere, 9 altro); altrimenti null. Usata anche dal filtro hazard.
  const HAZARD = ['X', 'Y', 'Z', 'OS'];
  function hazardCategory(t) {
    if (!Number.isInteger(t) || t < 0 || t > 99) return null;
    const tens = Math.floor(t / 10), unit = t % 10;
    return [2, 4, 6, 7, 8, 9].includes(tens) && unit >= 1 && unit <= 4 ? HAZARD[unit - 1] : null;
  }

  // Punto 23: ETA con l'anno. L'AIS manda mese, giorno, ora e minuto UTC senza anno (decodeEta, etaOf di server.js):
  // fra gli anni y−1, y e y+1 (y = anno UTC di now) vale la prima data esistente (niente 29/2 negli anni non bisestili
  // né 31/4) da now − 300 giorni in poi, se è prima di now + 65 giorni: un'ETA vecchia (non aggiornata dall'equipaggio)
  // resta passata invece di diventare un viaggio di 11 mesi. Fra due ricorrenze che scavalcano un 29 febbraio ci sono
  // 366 giorni: allora vale fino a now + 66 giorni, così ogni data che non sia il 29/2 ha sempre un anno. Ora mancante
  // = inizio del giorno, minuto mancante = 0. → ms UTC, o null.
  const DAY_MS = 24 * HOUR_MS, ETA_PAST_DAYS = 300, ETA_AHEAD_DAYS = 65;
  function etaTime(eta, now) {
    if (!eta || !finite(now)) return null;
    const { month, day } = eta;
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > 31) return null;
    const hour = Number.isInteger(eta.hour) && eta.hour >= 0 && eta.hour <= 23 ? eta.hour : 0;
    const minute = Number.isInteger(eta.hour) && Number.isInteger(eta.minute) && eta.minute >= 0 && eta.minute <= 59 ? eta.minute : 0;
    const y = new Date(now).getUTCFullYear(), from = now - ETA_PAST_DAYS * DAY_MS;
    for (const year of [y - 1, y, y + 1]) {
      const t = Date.UTC(year, month - 1, day, hour, minute), d = new Date(t);
      if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day || t < from) continue;
      // la prima da now − 300 giorni: entro 65 giorni avanti, o 66 se l'anno prima esiste ed è a 366 giorni
      const prev = Date.UTC(year - 1, month - 1, day, hour, minute), leapGap = new Date(prev).getUTCDate() === day && t - prev > 365 * DAY_MS;
      return t < now + (ETA_AHEAD_DAYS + (leapGap ? 1 : 0)) * DAY_MS ? t : null;
    }
    return null;
  }
  const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  const two = n => String(n).padStart(2, '0');
  // Riga «ETA»: { date: '2 gen 2027, 08:00 UTC', rel } con rel «tra 5 h 20 min» sotto le 48 h, poi «tra N giorni»; passata
  // «già passata» sotto un giorno, poi «già passata (N giorni fa): forse non aggiornata»; senza ora solo la data e i giorni
  // di calendario («oggi», «domani», «tra N giorni», «già passata (1 giorno fa)…»). null se etaTime è null.
  const pastWords = days => days < 1 ? 'già passata'
    : `già passata (${days === 1 ? '1 giorno' : days + ' giorni'} fa): forse non aggiornata`;
  function etaWords(eta, now) {
    const t = etaTime(eta, now);
    if (t == null) return null;
    const d = new Date(t), hasHour = Number.isInteger(eta.hour) && eta.hour >= 0 && eta.hour <= 23;
    const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
      + (hasHour ? `, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC` : '');
    let rel;
    if (!hasHour) {
      const today = new Date(now), days = Math.round((t - Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) / DAY_MS);
      rel = days < 0 ? pastWords(-days) : days === 0 ? 'oggi' : days === 1 ? 'domani' : `tra ${days} giorni`;
    } else {
      const diff = t - now;
      if (diff < 0) rel = pastWords(Math.floor(-diff / DAY_MS));
      else if (diff < MIN_MS) rel = 'tra meno di 1 min';
      else if (diff < 48 * HOUR_MS) {
        const min = Math.floor(diff / MIN_MS), h = Math.floor(min / 60), m = min % 60;
        rel = 'tra ' + [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
      } else rel = `tra ${Math.floor(diff / DAY_MS)} giorni`;
    }
    return { date, rel };
  }
  // Titolo del gruppo «Viaggio» della scheda: dati dichiarati dalla nave (messaggio statico), con la loro età se nota
  function voyageTitle(staticTs, now) {
    const age = formatAge(ageMs(staticTs, now));
    return `Viaggio (dichiarato dalla nave${age ? ', ' + age : ''})`;
  }

  // Punto 86: server della pagina da config.js (cfg = window). BOATRADAR_APIS = [{url, name, sleeps}] o stringhe, nell'ordine
  // di preferenza (prima la VM, poi Render che si addormenta); se non dà nessun indirizzo valido BOATRADAR_API, poi '/api'
  // (server.js della pagina stessa). Indirizzi senza / finale, doppioni e voci non valide (né http(s):// né /percorso,
  // spazi o virgolette) scartati; name null se manca, sleeps solo se true.
  const API_URL_RE = /^(https?:\/\/[^\s"'<>\\`]+|\/[^\s"'<>\\`]+)$/i;
  function apiList(cfg) {
    const read = raw => {
      const out = [];
      for (const x of Array.isArray(raw) ? raw : []) {
        const o = typeof x === 'string' ? { url: x } : x && typeof x === 'object' ? x : null;
        const url = typeof o?.url === 'string' ? o.url.trim().replace(/\/+$/, '') : '';
        if (!API_URL_RE.test(url) || out.some(b => b.url.toLowerCase() === url.toLowerCase())) continue;
        out.push({ url, name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : null, sleeps: o.sleeps === true });
      }
      return out;
    };
    const list = read(cfg?.BOATRADAR_APIS);
    if (list.length) return list;
    const one = read([cfg?.BOATRADAR_API]);
    return one.length ? one : [{ url: '/api', name: null, sleeps: false }];
  }

  // Prove del primo server (ritorno alla VM, quota di Render), usate da createFailover. due(t, force) dice true una volta
  // ogni intervallo e segna la prova in corso; finché non arriva end(t), failed(t) o returned(t) non ne dice altre.
  // Intervallo: recheckMs (5 min); se il primo ricade (primaryLeft) entro flapMs (10 min) da un ritorno con la prova
  // (returned) raddoppia (10, 20, al massimo recheckMaxMs, 40 min), e torna recheckMs se il primo è restato stabile per
  // stableMs (30 min, da returned o da primaryBack, il ritorno per errore dell'altro server). force (scheda riaperta) non
  // aspetta l'intervallo, ma solo se l'ultima prova è finita da almeno forceGapMs (60 s) e l'intervallo non è raddoppiato;
  // startNow (si parte da un server salvato, ricaricando la scheda): la prima prova è subito. failed(t): la prossima da
  // t + intervallo; end(t): prova finita senza ritorno, l'ora resta quella fissata all'inizio della prova.
  // backupChanged(t): passaggio fra due server di riserva, l'ora fissata resta (se non c'è, da t + intervallo).
  function createRecheck({ startNow = false, recheckMs = 300000, recheckMaxMs = 2400000, flapMs = 600000,
    stableMs = 1800000, forceGapMs = 60000 } = {}) {
    // prossima prova (null: da fissare; -Infinity: subito), prova in corso, fine dell'ultima prova
    let at = startNow ? -Infinity : null, running = false, endedAt = null;
    let level = 0, returnedAt = null, primarySince = null;   // raddoppi dell'intervallo, ultimo ritorno con la prova
    const interval = () => Math.min(recheckMaxMs, recheckMs * 2 ** level);
    const end = t => { running = false; endedAt = t ?? null; };
    return {
      due(t, force = false) {
        if (running) return false;
        const forced = force && level === 0 && (endedAt == null || t - endedAt >= forceGapMs);
        if (!forced) {
          if (at == null) { at = t + interval(); return false; }
          if (t < at) return false;
        }
        running = true; at = t + interval();   // se la prova non finisce bene, la prossima fra un intervallo
        return true;
      },
      end,
      failed(t) { end(t); at = t + interval(); },
      returned(t) { end(t); at = null; returnedAt = t ?? null; primarySince = t ?? null; },
      primaryLeft(t) {   // il primo ricade: oscillazione se è appena tornato con la prova, stabile dopo stableMs
        if (returnedAt != null && t - returnedAt < flapMs) level = Math.min(level + 1, 16);
        else if (primarySince == null || t - primarySince >= stableMs) level = 0;
        returnedAt = null;
        at = t + interval();
      },
      primaryBack(t) { at = null; primarySince = t; },
      backupChanged(t) { if (at == null) at = t + interval(); },
      level: () => level,
    };
  }

  // Passaggio automatico fra i server di list (apiList). Lo decide solo la richiesta della vista: fail(url, t) dopo un
  // errore (t = ora in ms), ok(url, t) dopo una risposta. Un server che non dorme (la VM) si lascia solo dopo due errori
  // di fila: il primo lo fa riprovare da t + confirmMs (3 s), un errore isolato non fa passare a Render (quota). Poi il
  // server si riprova solo da t + baseMs·2^(n−1), al massimo maxMs (canTry, retryIn). fail(url, t, {counts: false})
  // (rete dell'utente assente, networkDown) non avvicina al passaggio: fa solo riprovare dopo un'attesa crescente a parte
  // (downWaitsMs: 3, 5, 10, 20, 40, poi sempre 60 s), azzerata da una risposta o da un errore che conta; networkBack(t)
  // (evento online) dopo errori di questo tipo fa riprovare subito e dice true.
  // Avvio di un server che dorme (sleeps, Render): lastSeenAt è il suo ultimo contatto (errore o risposta), wakeSince
  // l'inizio dell'avvio. L'avvio parte al suo primo errore se non lo si sente da rewakeMs (15 min, dopo i quali Render si
  // addormenta; o mai sentito) e finisce con una risposta o dopo wakeGraceMs (90 s): intanto si resta su di lui (waking:
  // «in avvio»). Se ha sbagliato o risposto da poco è sveglio e un suo errore fa passare subito. Vale anche con un solo
  // server. Altrimenti si passa al successivo, in giro, che si possa già riprovare, e se nessuno si può riprovare si
  // resta su quello pronto per primo. Una risposta (anche tardiva) di un altro server non sposta l'attivo. Errori di un
  // server non più attivo, o arrivati durante l'attesa (richieste partite prima dell'errore precedente), sono ignorati:
  // due richieste fallite insieme contano una volta. onChange(server) ai cambi.
  // Ritorno al primo (quota di Render, createRecheck): su un server diverso dal primo shouldRecheck(t) dice true una volta
  // ogni intervallo e segna la prova in corso; finché non arriva recheckOk(url, t) o recheckFailed(t) non ne dice altre.
  // shouldRecheck(t, true) (scheda tornata visibile) non aspetta l'intervallo se l'ultima prova è finita da almeno
  // forceGapMs (60 s) e l'intervallo non è raddoppiato. Partendo da un server salvato diverso dal primo la prima prova è
  // subito (ricaricando la scheda). recheckOk(url del primo, t) torna al primo; recheckFailed(t) riprova da
  // t + intervallo (recheckOk di un altro indirizzo: dall'inizio della prova). La prova non conta come errore né come
  // risposta del server attivo. Intervallo: recheckMs (5 min), raddoppiato se il primo oscilla (createRecheck).
  function createFailover(list, { saved = null, onChange = () => {}, baseMs = 5000, maxMs = 60000, confirmMs = 3000,
    downWaitsMs = [3000, 5000, 10000, 20000, 40000, 60000], wakeGraceMs = 90000, rewakeMs = 15 * 60000,
    recheckMs = 300000, recheckMaxMs = 2400000, flapMs = 600000, stableMs = 1800000, forceGapMs = 60000 } = {}) {
    const st = list.map(() => ({ failures: 0, strikes: 0, retryAt: 0, down: 0, lastSeenAt: null, wakeSince: null }));
    let idx = Math.max(0, list.findIndex(b => b.url === saved));
    let wakingNow = false;
    const recheck = createRecheck({ startNow: idx !== 0, recheckMs, recheckMaxMs, flapMs, stableMs, forceGapMs });
    const indexOf = url => list.findIndex(b => b.url === url);
    const answered = (s, t) => Object.assign(s, { failures: 0, strikes: 0, retryAt: 0, down: 0, wakeSince: null },
      t != null && { lastSeenAt: t });
    function fail(url, t, { counts = true } = {}) {
      if (indexOf(url) !== idx || t < st[idx].retryAt) return;
      const s = st[idx];
      if (!counts) { s.retryAt = t + downWaitsMs[Math.min(s.down++, downWaitsMs.length - 1)]; return; }
      s.down = 0;
      if (list[idx].sleeps) {   // avvio: scaduto dopo wakeGraceMs; riparte solo se non lo si sente da rewakeMs
        if (s.wakeSince != null && t - s.wakeSince >= wakeGraceMs) s.wakeSince = null;
        if (s.wakeSince == null && (s.lastSeenAt == null || t - s.lastSeenAt >= rewakeMs)) s.wakeSince = t;
      }
      s.lastSeenAt = t;
      s.strikes++;
      if (!list[idx].sleeps && s.strikes === 1) { s.retryAt = t + confirmMs; wakingNow = false; return; }
      s.failures++;
      s.retryAt = t + Math.min(maxMs, baseMs * 2 ** (s.failures - 1));
      wakingNow = s.wakeSince != null;
      if (wakingNow) return;
      let next = -1;
      for (let k = 1; k < list.length && next < 0; k++) { const j = (idx + k) % list.length; if (st[j].retryAt <= t) next = j; }
      if (next < 0) for (let k = 0; k < list.length; k++) {
        const j = (idx + k) % list.length;
        if (next < 0 || st[j].retryAt < st[next].retryAt) next = j;
      }
      if (next === idx) return;
      if (idx === 0) recheck.primaryLeft(t);
      else if (next === 0) recheck.primaryBack(t);
      else recheck.backupChanged(t);
      idx = next;
      st[idx].strikes = 0;
      onChange(list[idx]);
    }
    function ok(url, t) {
      const i = indexOf(url);
      if (i < 0) return;
      answered(st[i], t);
      if (i === idx) wakingNow = false;
    }
    function networkBack(t) {
      const s = st[idx];
      if (!s.down) return false;
      s.down = 0;
      s.retryAt = Math.min(s.retryAt, t);
      return true;
    }
    function recheckOk(url, t) {
      if (url !== list[0].url || idx === 0) { recheck.end(t); return; }
      answered(st[0], t);
      idx = 0; wakingNow = false;
      recheck.returned(t);
      onChange(list[0]);
    }
    return {
      current: () => list[idx],
      canTry: t => t >= st[idx].retryAt,
      retryIn: t => Math.max(0, st[idx].retryAt - t),
      waking: () => wakingNow,
      shouldRecheck: (t, force = false) => idx !== 0 && recheck.due(t, force),
      recheckFailed: t => recheck.failed(t),
      ok, fail, networkBack, recheckOk,
    };
  }

  // Punto 86 (correzioni da revisione): l'errore della vista viene dalla rete dell'utente, non dal server, e non deve far
  // cambiare server (fail(..., {counts: false})) quando la vista non ha avuto risposta (viewNetwork: errore di rete o
  // nessuna risposta; una risposta di errore, per esempio 503, dice che la rete c'è e conta sempre) e il browser dice di
  // essere offline (onLine === false), oppure nello stesso giro anche il Baltico (Digitraffic, un altro sito) è fallito
  // con un errore di rete. Il Baltico vale come prova solo se è riuscito negli ultimi graceMs (2 min, balticOkAt): se è
  // bloccato (rete aziendale, filtri) o la rete manca da più tempo, l'errore conta e la pagina può passare all'altro server.
  function networkDown({ onLine, viewNetwork = false, balticNetwork = false, balticOkAt = null, t, graceMs = 120000 } = {}) {
    if (viewNetwork !== true) return false;
    if (onLine === false) return true;
    return balticNetwork === true && balticOkAt != null && Number.isFinite(t) && t - balticOkAt <= graceMs;
  }

  // Lotto C (punti 21, 66, 56): formato compatto di /api/locations (fmt=2) e richieste della vista.
  // Test in test/formato-logica.test.js (server: test/formato.test.js, pagina: test/pagina-traffico.test.js).
  // Una riga per nave, colonne LOC_COLS prese dalle properties di shipFeature di server.js: lon e lat a 5 decimali (~1 m),
  // ago = millisecondi fra time (ora del server della risposta) e timestampExternal, così la riga non dipende dall'orologio
  // del telefono; null per i campi mancanti, quelli in coda tolti. Il GeoJSON resta il formato di base (pagine vecchie).
  const LOC_COLS = Object.freeze(['mmsi', 'lon', 'lat', 'sog', 'cog', 'heading', 'rot', 'navStat', 'ago', 'name', 'shipType',
    'length', 'cls', 'dim', 'rep', 'approx', 'src']);   // gruppo 5, lotto A: rep (punto 33) e approx (punto 32) in coda, mai in mezzo;
  // src ('ow' = Open Waters AIS, Piano 88 e 90; assente = aisstream) in coda dopo approx
  const DIM_ZOOM = 13;   // da questo zoom la pagina chiede anche le dimensioni A-D (dim=1, lotto A: sagome)
  const round5 = x => Math.round(x * 1e5) / 1e5 + 0;
  const validMmsi = n => Number.isInteger(n) && n > 0 && n <= 999999999;

  // Corpo fmt=2 dalla FeatureCollection fc ({ filter, total, features }) di /api/locations. time: ora del server della
  // risposta (ms); boot: identità del processo del server (un since di un altro avvio non vale); status: stato del server
  // (hasKey, connected, error, vessels, compression, limits; mai serverTime, che viaggia nell'intestazione X-Server-Time);
  // full false = delta (punto 66) con removed (MMSI tolti, mai uno delle righe) e since (l'ora chiesta).
  // Lotto A (media-4): alarms = righe dei radiofari attivi nel riquadro ([mmsi, lon, lat, ago, sub, state, name], al più 20;
  // campo assente se non ce ne sono); cov = { h, n } messaggi di posizione nel riquadro (punto 19; assente senza copertura).
  function encodeLocations(fc, { time, boot = null, status, full = true, removed, since, alarms, cov } = {}) {
    const features = Array.isArray(fc?.features) ? fc.features : [];
    const rows = [], ids = new Set();
    for (const f of features) {
      const p = f?.properties || {}, mmsi = Number(p.mmsi ?? f?.mmsi), c = f?.geometry?.coordinates || [];
      if (!validMmsi(mmsi) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
      const ts = toMs(p.timestampExternal);
      const row = LOC_COLS.map(k => k === 'mmsi' ? mmsi : k === 'lon' ? round5(c[0]) : k === 'lat' ? round5(c[1])
        : k === 'ago' ? (Number.isFinite(ts) ? time - ts : null) : p[k] ?? null);
      while (row.length && row[row.length - 1] === null) row.pop();
      rows.push(row);
      ids.add(mmsi);
    }
    const total = Number.isFinite(fc?.total) ? fc.total : rows.length;
    const body = { fmt: 2, full: full !== false, time, boot, filter: typeof fc?.filter === 'string' ? fc.filter : '', total,
      sampled: full !== false && total > rows.length, cols: LOC_COLS, rows };
    if (removed) body.removed = [...new Set(removed)].filter(m => !ids.has(m));
    if (since != null) body.since = since;
    if (status) body.status = status;
    if (Array.isArray(alarms) && alarms.length) body.alarms = alarms.slice(0, ALARMS_MAX);
    if (cov && typeof cov === 'object') body.cov = cov;
    return body;
  }

  // Risposta di /api/locations in una forma sola, GeoJSON (format 1, sempre completo) o fmt=2 (format 2, completa o delta):
  // { format, full, time, boot, filter, total, sampled, features, removed, status }. features come il GeoJSON del server
  // (properties senza i campi null), così tutto quello che viene dopo mergeFeatures non cambia. filter null = non detto
  // dal server (prima del punto 9). Righe o MMSI non validi scartati; corpo non valido = null. Mai eccezioni.
  function decodeLocations(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const filterOf = b => (typeof b.filter === 'string' ? b.filter : null);
    if (body.fmt == null && Array.isArray(body.features)) {
      const total = Number.isFinite(body.total) ? body.total : body.features.length;
      return { format: 1, full: true, time: null, boot: null, filter: filterOf(body), total, sampled: total > body.features.length,
        features: body.features, removed: [], status: null, alarms: [], cov: null };
    }
    if (body.fmt !== 2 || !Array.isArray(body.rows) || !Number.isFinite(body.time)) return null;
    const cols = Array.isArray(body.cols) && body.cols.every(k => typeof k === 'string') ? body.cols : LOC_COLS;
    const features = [], ids = new Set();
    for (const row of body.rows) {
      if (!Array.isArray(row)) continue;
      const v = {};
      cols.forEach((k, i) => { if (row[i] != null) v[k] = row[i]; });
      if (!validMmsi(v.mmsi) || !Number.isFinite(v.lon) || !Number.isFinite(v.lat) || ids.has(v.mmsi)) continue;
      const properties = {};
      for (const k of Object.keys(v)) if (k !== 'lon' && k !== 'lat' && k !== 'ago') properties[k] = v[k];
      if (Number.isFinite(v.ago)) properties.timestampExternal = body.time - v.ago;
      features.push({ type: 'Feature', mmsi: v.mmsi, geometry: { type: 'Point', coordinates: [v.lon, v.lat] }, properties });
      ids.add(v.mmsi);
    }
    const removed = Array.isArray(body.removed) ? [...new Set(body.removed.filter(m => validMmsi(m) && !ids.has(m)))] : [];
    return { format: 2, full: body.full !== false, time: body.time, boot: typeof body.boot === 'string' ? body.boot : null,
      filter: filterOf(body), total: Number.isFinite(body.total) ? body.total : features.length, sampled: body.sampled === true,
      features, removed, status: body.status && typeof body.status === 'object' ? body.status : null,
      alarms: decodeAlarms(body.alarms, body.time), cov: covOf(body.cov) };
  }

  // Fase C2 (punti 21, 66): aggiornamenti incrementali della vista nella pagina. world = { server, query, format, boot, time,
  // sampled, fullAt, store } dell'ultima risposta presa (fullAt: ora corretta della pagina dell'ultima completa). Parametri
  // in più della vista: '&since=<time>&boot=<boot>' solo se server e query (riquadro, filtro, dim) sono gli stessi,
  // l'ultima risposta era fmt=2 senza campione e l'ultima completa è di meno di maxFullMs (1 h); altrimenti ''. since è
  // sempre il time del server della risposta precedente, mai l'orologio del telefono.
  function deltaQuery(world, { server, query, now, maxFullMs = 3600000 } = {}) {
    if (!world || world.server !== server || world.query !== query || world.format !== 2 || world.sampled
      || !Number.isFinite(world.time) || typeof world.boot !== 'string' || !world.boot
      || !Number.isFinite(world.fullAt) || !(now - world.fullAt < maxFullMs)) return '';
    return `&since=${world.time}&boot=${encodeURIComponent(world.boot)}`;
  }
  // Applica una risposta decodificata (decodeLocations) allo store (Map mmsi → feature): completa = sostituisce tutto,
  // delta = toglie removed e scrive le righe. Restituisce lo stesso store.
  function applyLocations(store, d) {
    if (d.full) store.clear();
    for (const m of d.removed || []) store.delete(m);
    for (const f of d.features || []) store.set(f.mmsi, f);
    return store;
  }

  // Punto 56: uno spostamento della mappa vuole una vista nuova (una richiesta) solo se la vista view = {w, s, e, n} esce dal
  // riquadro chiesto l'ultima volta (asked, già allargato del 20 % come viewBox; longitudini continue di Leaflet, anche oltre
  // ±180: si prova anche un giro prima e dopo), se cambia dim (dimWanted: da DIM_ZOOM), se ci si avvicina su una risposta con
  // campione (sampled: al nuovo zoom ci sono più navi) o di due livelli o più (vista 16 volte più piccola: meno dati a ogni
  // giro). Riquadro mancante o numeri non validi = true.
  function needsNewView({ asked, view, zoom, askedZoom, sampled = false, dimWanted = false, askedDim = false } = {}) {
    const ok = b => b && ['w', 's', 'e', 'n'].every(k => Number.isFinite(b[k]));
    if (!ok(asked) || !ok(view)) return true;
    if (!!dimWanted !== !!askedDim) return true;
    if (Number.isFinite(zoom) && Number.isFinite(askedZoom) && (zoom >= askedZoom + 2 || (sampled && zoom > askedZoom))) return true;
    if (view.s < asked.s || view.n > asked.n) return true;
    if (asked.e - asked.w >= 360) return false;
    return ![0, 360, -360].some(k => view.w + k >= asked.w && view.e + k <= asked.e);
  }

  // Punto 10: area toccabile. pickRadius: distanza in px dal punto toccato entro cui una nave si può scegliere (il dito è
  // meno preciso del mouse); canvasTolerance: tolleranza del renderer canvas di Leaflet (area di hover e tooltip).
  const pickRadius = touch => (touch ? 20 : 8);
  const canvasTolerance = touch => (touch ? 12 : 4);
  // Marker entro radius px da point ({x, y}, punto del contenitore della mappa): items = [{mmsi, x, y, r}] già proiettati,
  // r facoltativo = raggio del singolo marker (la nave selezionata è più grande: la punta della sua freccia è a 2 × 8 px),
  // mai sotto radius; → [{mmsi, d}] dal più vicino, a parità di distanza per MMSI crescente (ordine stabile). Bordo
  // incluso; coordinate non numeriche scartate.
  // Revisione del lotto A, 1: un elemento con poly (sagoma, punti in px da x, y) si sceglie se point è dentro il poligono
  // o a non più di radius dal bordo (il raggio del dito o del mouse; r non conta), d = distToPolygon (0 dentro).
  function nearbyMarkers(point, items, radius) {
    const out = [];
    for (const it of items || []) {
      if (Array.isArray(it.poly) && it.poly.length) {
        const d = point ? distToPolygon({ x: point.x - it.x, y: point.y - it.y }, it.poly) : Infinity;
        if (Number.isFinite(d) && d <= radius) out.push({ mmsi: it.mmsi, d });
        continue;
      }
      const d = Math.hypot(it.x - point.x, it.y - point.y);
      const r = Number.isFinite(it.r) ? Math.max(radius, it.r) : radius;
      if (Number.isFinite(d) && d <= r) out.push({ mmsi: it.mmsi, d });
    }
    return out.sort((a, b) => (a.d !== b.d ? a.d - b.d : a.mmsi < b.mmsi ? -1 : a.mmsi > b.mmsi ? 1 : 0));
  }
  // Distanza in px di pt ({x, y}) dal poligono poly ([{x, y}], chiuso fra l'ultimo e il primo punto): 0 dentro o sul
  // bordo (regola pari-dispari), altrimenti la distanza dal lato più vicino (un punto o un segmento: da lì). Punto o
  // poligono non validi (vuoto, coordinate non finite) = Infinity.
  function distToPolygon(pt, poly) {
    if (!pt || !finite(pt.x) || !finite(pt.y) || !Array.isArray(poly) || !poly.length) return Infinity;
    if (!poly.every(q => q && finite(q.x) && finite(q.y))) return Infinity;
    const { x, y } = pt, n = poly.length;
    let inside = false, best = Infinity;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = poly[j], b = poly[i], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
      if ((b.y > y) !== (a.y > y) && x < (a.x - b.x) * (y - b.y) / (a.y - b.y) + b.x) inside = !inside;
    }
    return n >= 3 && (inside || best === 0) ? 0 : best;
  }
  // Tocco o mouse per questo clic: pointerType dell'evento (PointerEvent di Chrome, Firefox, Safari recente) se c'è,
  // altrimenti fallback, il tipo di schermo (pointer: coarse). La penna è precisa come il mouse.
  const pickTouch = (ev, fallback) => (ev && typeof ev.pointerType === 'string' && ev.pointerType
    ? ev.pointerType === 'touch' : !!fallback);
  // Tetto all'elenco del popup: le prime max (già dalla più vicina) e quante ne restano fuori
  const PICK_MAX_ROWS = 15;
  const pickLimit = (list, max = PICK_MAX_ROWS) => ({ shown: (list || []).slice(0, max), more: Math.max(0, (list || []).length - max) });
  // Altezza massima in px del contenuto del popup (.leaflet-popup-content): lo spazio libero fra top (fondo dell'header)
  // e bottom (cima della scheda aperta o fondo della mappa), in px del contenitore della mappa, meno i margini dell'autoPan
  // sopra e sotto, la punta (tip: punta di Leaflet 20 px + margine sotto il popup 20 px) e chrome (margini del contenuto
  // 2 × 8, bordo e padding del riquadro 2 × 2); almeno min (titolo e tre righe da 48 px: oltre si scorre). Per difetto.
  const PICK_MIN_HEIGHT = 168;
  function pickMaxHeight({ top, bottom, margin = 10, tip = 40, chrome = 20, min = PICK_MIN_HEIGHT } = {}) {
    const h = Math.floor(bottom - top - 2 * margin - tip - chrome);
    return Number.isFinite(h) ? Math.max(min, h) : min;
  }

  // Dati statici AIS (server.js all'arrivo e snapshot.js al ripristino, punto 22: stesse regole, test in test/snapshot.test.js).
  // Testo AIS: senza il riempimento (@) e i caratteri di controllo, spazi (anche interni) compattati e tolti ai lati; non
  // stringa = ''. I nomi AIS sono già maiuscoli: così di solito coincidono con norm() della ricerca (punto 12).
  const cleanText = s => typeof s === 'string' ? s.replace(/@/g, '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  // IMO: 7 cifre, l'ultima è la cifra di controllo (somma delle prime sei per 7, 6, 5, 4, 3, 2, modulo 10)
  function isIMO(n) {
    if (!Number.isInteger(n) || n < 1000000 || n > 9999999) return false;
    const d = String(n).split('').map(Number);
    let sum = 0;
    for (let i = 0; i < 6; i++) sum += d[i] * (7 - i);
    return sum % 10 === d[6];
  }

  // Punto 12: ricerca ordinata e riconoscibile (test in test/ricerca-logica.test.js). La usano server.js (/api/search) e la
  // pagina (unione con le navi in mappa), così l'ordine è lo stesso.
  // Testo confrontabile: senza accenti (NFD e segni combinanti tolti), maiuscolo, trattino, punto, barra e spazi (anche a
  // capo, tab) come un solo spazio, tolti ai lati; mancante = ''. «Città di» = «CITTA DI», «ANNA-MARIA» = «ANNA MARIA».
  function norm(s) {
    return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[\s\-./]+/g, ' ').trim();
  }
  // Testo della ricerca: norm e senza il prefisso «IMO » davanti alle cifre («IMO 9074729» = «9074729»)
  function normQuery(s) {
    return norm(s).replace(/^(IMO )+(?=\d)/, '');
  }
  // Punteggio con i campi già normalizzati (name e call con norm, q con normQuery e non vuota; id e imo stringhe, '' se
  // mancano: chi chiama può passare '' anche quando q non è fatta di cifre, perché allora non possono corrispondere).
  // Il criterio migliore fra MMSI o IMO esatto 100, nome esatto 90, nominativo esatto 80, inizio del nome 70, inizio di
  // MMSI o IMO 60, inizio di una parola del nome 50 (dopo uno spazio: norm ha già trasformato - . / in spazi), inizio del
  // nominativo 40, nome che contiene q 30; nessuno = 0. Un solo indexOf sul nome per i casi senza corrispondenza.
  function scoreFields(name, call, id, imo, q) {
    if (id === q || (imo && imo === q)) return 100;
    const i = name.indexOf(q);
    if (i === 0 && name.length === q.length) return 90;
    if (call === q) return 80;
    if (i === 0) return 70;
    if ((id && id.startsWith(q)) || (imo && imo.startsWith(q))) return 60;
    if (i > 0) for (let j = i; j > 0; j = name.indexOf(q, j + 1)) if (name.charCodeAt(j - 1) === 32) return 50;
    if (call && call.startsWith(q)) return 40;
    return i > 0 ? 30 : 0;
  }
  // Punteggio di una nave per q (normalizzata con normQuery). v = dati statici (name, imo, callSign), anche mancanti.
  function searchScore(v, mmsi, q) {
    q = normQuery(q);
    if (!q) return 0;
    v = v || {};
    return scoreFields(norm(v.name), norm(v.callSign), String(mmsi ?? ''), v.imo ? String(v.imo) : '', q);
  }
  // Ordine dei risultati { score, ts, mmsi }: punteggio decrescente, poi posizione più recente (toMs: orario mancante o
  // illeggibile = il più vecchio; confronto senza sottrazioni, quindi mai NaN), poi MMSI crescente: ordine stabile
  function compareSearch(a, b) {
    if (a.score !== b.score) return b.score - a.score;
    const ta = toMs(a.ts), tb = toMs(b.ts);
    if (ta !== tb) return ta > tb ? -1 : 1;
    return a.mmsi < b.mmsi ? -1 : a.mmsi > b.mmsi ? 1 : 0;
  }
  // Inserisce hit in top (al massimo max, nell'ordine di compareSearch) senza ordinare tutte le corrispondenze: con top
  // pieno basta un confronto con l'ultima per scartare. Stesso risultato di sort(compareSearch).slice(0, max).
  function insertTop(top, hit, max) {
    let k = top.length;
    if (k >= max) {
      if (compareSearch(hit, top[max - 1]) >= 0) return;
      k = max - 1;
    }
    while (k > 0 && compareSearch(hit, top[k - 1]) < 0) { top[k] = top[k - 1]; k--; }
    top[k] = hit;
  }
  // Testo degli omonimi fra i risultati: '' sotto 2; «almeno N» se il conteggio può essere incompleto (tetto dei
  // risultati raggiunto, o nave trovata per MMSI, IMO o nominativo: le omonime possono non corrispondere)
  function twinsText(n, complete) {
    return n > 1 ? `${complete ? '' : 'almeno '}${n} navi con questo nome` : '';
  }
  // Quante navi per nome (norm) fra items = [{ name }]; nomi vuoti esclusi
  function homonymCounts(items) {
    const out = new Map();
    for (const it of items || []) {
      const n = norm(it?.name);
      if (n) out.set(n, (out.get(n) || 0) + 1);
    }
    return out;
  }
  // Seconda riga di un risultato: «tipo · bandiera · 180 m · 5 min fa · → DESTINAZIONE», senza le parti mancanti
  function resultLine({ typeName: type, flag, length, age, destination } = {}) {
    const text = x => (typeof x === 'string' && x.trim() ? x.trim() : null);
    const dest = text(destination);
    return [text(type), text(flag), finite(length) && length > 0 ? `${Math.round(length)} m` : null, text(age), dest && '→ ' + dest]
      .filter(Boolean).join(' · ');
  }

  // Lotto B, punto 75 (test in test/messaggi-logica.test.js): avviso sotto l'header. s = { online (navigator.onLine),
  // worldFailed e balticFailed (vista e Baltico dell'ultimo giro), retrying (riprova in corso dopo la rete tornata o
  // [Riprova], fino alla fine del giro), waking (server attivo in avvio), canTry (il server attivo si prova subito: dopo un
  // errore la pagina sta passando a un altro), primary (il server attivo è il primo dell'elenco), backupName, inView (navi
  // nella vista), filtersOn, nothingOn (nessun tipo o nessuno stato acceso: allargare non serve), loaded (giro finito che
  // copre la vista, senza campione), zoom, lastDataAt (ora corretta dell'ultimo dato arrivato) }. Priorità: offline (solo
  // con una fonte fallita), riprova in corso, nessun dato, server in avvio, provo il prossimo server, solo Baltico, vuota con
  // i filtri, vuota (mai sotto zoom 4). Testi senza secondi: non cambiano a ogni giro (si annunciano solo quando cambiano).
  // → { kind, text, actions: [{ key, label }] } o null; mai eccezioni.
  // Lotto A (media-4, punto 17): s.alarms = { n, ago, sub, state } dei radiofari di emergenza attivi nella vista → tipo
  // 'alarm' per primo, anche prima di offline (alarmText), con [Mostra] e [Ho capito] (revisione 9: la pagina toglie dai suoi
  // alarms i radiofari visti, per MMSI e per la sessione; la X rossa resta sulla mappa).
  // Punto 19: s.lowSignal (lowSignal) → tipo 'low-signal' ultimo, dopo le mappe vuote, con [Mostra la copertura] [Ho capito].
  const NOTICE_ACTIONS = { retry: 'Riprova', 'clear-filters': 'Togli filtri', 'zoom-out': 'Allarga la vista', 'show-alarm': 'Mostra',
    'dismiss-alarm': 'Ho capito', coverage: 'Mostra la copertura', 'dismiss-signal': 'Ho capito',
    'refresh-area': 'Aggiorna quest\'area' };   // gruppo 5, lotto B, punto 79: risparmio dati
  // ora locale HH:MM (come l'ora della riga di stato, del browser); null se t non è una data valida
  function clockText(t) {
    const d = new Date(t);
    if (!finite(t) || !finite(d.getTime())) return null;
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function noticeState(s) {
    try {
      if (!s || typeof s !== 'object') return null;
      const out = (kind, text, keys = []) => ({ kind, text, actions: keys.map(key => ({ key, label: NOTICE_ACTIONS[key] })) });
      const failed = !!(s.worldFailed || s.balticFailed), primary = s.primary !== false;
      const alarm = alarmText(s.alarms);
      if (alarm) return out('alarm', alarm, ['show-alarm', 'dismiss-alarm']);
      if (s.online === false) {
        if (!failed) return null;   // la rete è appena andata via: si aspetta l'esito del giro
        const at = clockText(s.lastDataAt);
        return out('offline', at ? `Sei offline: mostro i dati delle ${at}.` : 'Sei offline: nessun dato è ancora arrivato.', ['retry']);
      }
      if (s.retrying && failed) return out('retrying', 'Riprovo a scaricare i dati…', ['retry']);
      if (s.worldFailed && s.balticFailed)
        return out('all-down', 'Nessun dato: né il server né il Baltico rispondono. Riprovo da solo tra poco.', ['retry']);
      if (s.waking) return out('waking', `${primary ? 'Server' : 'Server di riserva'} in avvio, circa un minuto…`);
      if (s.worldFailed && s.canTry) {
        const name = typeof s.backupName === 'string' && s.backupName ? s.backupName : 'server di riserva';
        return out('switching', `Provo il ${primary ? 'server principale' : name}…`);
      }
      if (s.worldFailed) return out('world-down', 'Il server dei dati mondiali non risponde: vedi solo il Baltico.');
      if (s.loaded && s.inView === 0 && finite(s.zoom)) {
        const wider = s.zoom >= 4 && !s.nothingOn ? ['zoom-out'] : [];
        if (s.filtersOn) return out('empty-filters', 'Nessuna nave in quest\'area con questi filtri.', ['clear-filters', ...wider]);
        if (wider.length) return out('empty', 'Nessuna nave in quest\'area.', wider);
      }
      // gruppo 5, lotto B, punto 79: s.saver = { on, stale, at } (risparmio dati acceso: nessun giro senza un tocco); il
      // pulsante quando la vista esce dall'area chiesta o i dati hanno più di 2 min (stale)
      if (s.saver?.on) {
        const at = clockText(s.saver.at);
        return out('saver', at ? `Risparmio dati: navi delle ${at}.` : 'Risparmio dati: nessuna nave scaricata ancora.', s.saver.stale ? ['refresh-area'] : []);
      }
      if (s.lowSignal) return out('low-signal', 'Qui BoatRadar riceve pochi segnali: navi assenti o posizioni vecchie.', ['coverage', 'dismiss-signal']);
      return null;
    } catch { return null; }
  }
  // Parte della riga di stato dopo «N in mappa · agg. HH:MM:SS» (stessi testi di prima del punto 75). viewFailed: vista
  // del giro non riuscita (allora waking, primary, canTry, retryInS, backupName del server attivo); altrimenti st
  // (/api/status), worldTotal e inMap, e fromBackup (nome del server di riserva da cui vengono i dati, o null).
  // Gruppo 5, lotto A: live (diretta attiva, punto 54) → « · in diretta»; saver (risparmio dati del lotto B, punto 79) →
  // « · risparmio dati: aggiorna a mano», tutti e due solo con la vista riuscita.
  function statusNote(opts) {
    const { viewFailed = false, waking = false, primary = true, canTry = false, retryInS = 0, backupName = 'server di riserva',
      st = null, worldTotal = 0, inMap = 0, fromBackup = null, live = false, saver = false } = opts && typeof opts === 'object' ? opts : {};
    if (viewFailed) {
      return waking ? ` · Mondo: ${primary ? 'server' : 'server di riserva'} in avvio, circa un minuto…`
        : canTry ? ` · Mondo: provo il ${primary ? 'server principale' : backupName}…`
        : ` · Mondo: server non raggiungibile, riprovo tra ${retryInS} s (ora solo Baltico)`;
    }
    const c = st && typeof st === 'object' ? st.compression : null;
    return (!st || typeof st !== 'object' ? ' · Mondo: server non raggiungibile (ora solo Baltico)'
      // gruppo 6 (revisione 5): il server dice le sue fonti, nessuna è attiva e nessuna è in connessione, collegata o in attesa
      // (sourcesIdle: es. aisstream chiuso e nessun'altra fonte, o AIS_SOURCES vuota); prima della chiave mancante, dopo un errore
      : Array.isArray(st.sources) && !st.sources.length && !st.connected && st.sourcesIdle === true && !st.error
        ? ` · Mondo: nessuna fonte attiva sul server (${st.aisKeyMissing === true ? 'manca la chiave di aisstream; ' : ''}ora solo Baltico)`
      : !st.hasKey ? ' · Mondo: manca la chiave gratuita di aisstream.io in aisstream-key.txt (ora solo Baltico)'
      : st.error ? ' · Mondo: ' + st.error
      : !st.connected ? ' · Mondo: connessione…'
      : ` · ${st.vessels} nel mondo` + (worldTotal > inMap ? ' (zoom per vederle tutte)' : '')
        + (c?.confirmed === false || (c?.confirmed == null && c?.negotiated === false)
          ? ' · Mondo: connessione non compressa, alcuni messaggi possono essere scartati' : ''))
      + (fromBackup ? ' · ' + fromBackup : '') + (live ? ' · in diretta' : '') + (saver ? ' · risparmio dati: aggiorna a mano' : '');
  }

  // Lotto B, punto 72 (test in test/recenti-logica.test.js): ricerche recenti e navi aperte di recente, solo nel browser
  // (localStorage['boatradar:recenti'] = { v: 1, q: [testi], ships: [{ mmsi, name }] }). parseRecent(raw) → { q, ships }:
  // JSON non valido, versione diversa o forma sbagliata = vuoto; testi ripuliti (cleanText) da 2 a 64 caratteri, senza
  // doppioni per norm; MMSI interi 1–999999999 senza doppioni, nome ripulito e tagliato a 64 (o null); al massimo
  // RECENT_MAX per tipo; mai eccezioni. pushRecent(list, item, { max, same }) → nuova lista con item in cima, senza le voci
  // uguali (same, di default ===), al massimo max.
  const RECENT_MAX = 8;
  const validMmsiNum = m => Number.isInteger(m) && m > 0 && m <= 999999999;
  function parseRecent(raw) {
    const out = { q: [], ships: [] };
    try {
      const d = typeof raw === 'string' ? JSON.parse(raw) : null;
      if (!d || typeof d !== 'object' || d.v !== 1) return out;
      const seenQ = new Set(), seenS = new Set();
      for (const x of Array.isArray(d.q) ? d.q : []) {
        const t = cleanText(x), k = norm(t);
        if (t.length < 2 || t.length > 64 || seenQ.has(k) || out.q.length >= RECENT_MAX) continue;
        seenQ.add(k); out.q.push(t);
      }
      for (const x of Array.isArray(d.ships) ? d.ships : []) {
        if (!x || typeof x !== 'object' || !validMmsiNum(x.mmsi) || seenS.has(x.mmsi) || out.ships.length >= RECENT_MAX) continue;
        seenS.add(x.mmsi);
        out.ships.push({ mmsi: x.mmsi, name: cleanText(x.name).slice(0, 64) || null });
      }
      return out;
    } catch { return { q: [], ships: [] }; }
  }
  function pushRecent(list, item, { max = RECENT_MAX, same = (a, b) => a === b } = {}) {
    const rest = Array.isArray(list) ? list.filter(x => { try { return !same(x, item); } catch { return true; } }) : [];
    return [item, ...rest].slice(0, Math.max(1, finite(max) ? max : RECENT_MAX));
  }

  // Lotto B (media-3, punti 26, 28, 48): le mie navi e avvisi, solo nella pagina (test in test/preferiti-logica.test.js e
  // test/avvisi-logica.test.js; la pagina in test/pagina-preferiti.test.js e test/pagina-avvisi.test.js).
  // Punto 26: preferite in localStorage['boatradar:preferite'] = { v: 1, ships: [{ mmsi, alias, emoji, added }] }, una sola
  // chiave (una lettura, ordine stabile, tetto controllabile). FAV_MAX 49: preferite + selezionata ≤ 50, il tetto di
  // include=. parseFavs(raw) → elenco: JSON non valido, versione diversa o forma sbagliata = vuoto; MMSI interi 1–999999999
  // senza doppioni; alias ripulito (cleanText) e tagliato a FAV_ALIAS_MAX caratteri (per caratteri, mai a metà di
  // un'emoji), vuoto = null; emoji solo da FAV_EMOJI, altrimenti null (sulla mappa niente testo libero); added ms o null; al
  // massimo FAV_MAX; mai eccezioni.
  const FAV_MAX = 49, FAV_ALIAS_MAX = 32;
  const FAV_EMOJI = Object.freeze(['⭐', '🚢', '⛴️', '⛵', '🛥️', '🚤', '⚓', '🛟', '🐟', '❤️', '🏠', '📍']);
  // nome di ogni emoji per i lettori di schermo (le etichette delle scelte nella scheda)
  const FAV_EMOJI_NAMES = Object.freeze({ '⭐': 'stella', '🚢': 'nave', '⛴️': 'traghetto', '⛵': 'barca a vela', '🛥️': 'motoscafo',
    '🚤': 'motoscafo veloce', '⚓': 'ancora', '🛟': 'salvagente', '🐟': 'pesce', '❤️': 'cuore', '🏠': 'casa', '📍': 'segnaposto' });
  const favAlias = s => [...cleanText(s)].slice(0, FAV_ALIAS_MAX).join('').trim() || null;
  const favItem = x => (x && typeof x === 'object' && validMmsiNum(x.mmsi)
    ? { mmsi: x.mmsi, alias: favAlias(x.alias), emoji: FAV_EMOJI.includes(x.emoji) ? x.emoji : null, added: finite(x.added) ? x.added : null }
    : null);
  function parseFavs(raw) {
    try {
      const d = typeof raw === 'string' ? JSON.parse(raw) : null;
      if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.ships)) return [];
      const out = [], seen = new Set();
      for (const x of d.ships) {
        const it = favItem(x);
        if (!it || seen.has(it.mmsi) || out.length >= FAV_MAX) continue;
        seen.add(it.mmsi); out.push(it);
      }
      return out;
    } catch { return []; }
  }
  // setFav(list, item) → elenco nuovo con item ripulito come in parseFavs: già presente al suo posto (added di prima), nuova
  // in fondo; null se è nuova e l'elenco ha già FAV_MAX navi; item non valido = elenco uguale. removeFav(list, mmsi).
  function setFav(list, item, { max = FAV_MAX } = {}) {
    const cur = Array.isArray(list) ? list.filter(x => x && validMmsiNum(x.mmsi)) : [], it = favItem(item);
    if (!it) return cur;
    const i = cur.findIndex(x => x.mmsi === it.mmsi);
    if (i >= 0) return cur.map((x, j) => (j === i ? { ...it, added: x.added ?? it.added } : x));
    return cur.length >= max ? null : [...cur, it];
  }
  const removeFav = (list, mmsi) => (Array.isArray(list) ? list.filter(x => x && x.mmsi !== mmsi) : []);
  // Titolo della scheda e tooltip: «⛵ Barca di Marco», «⛵ LAGUNA PRIMA», «Barca di Marco» o il nome (null senza niente)
  const favLabel = (fav, name) => [fav?.emoji, fav?.alias || name].filter(Boolean).join(' ') || null;
  // Riga di «Le mie navi»: { age (ms dall'ultima posizione), gone (oltre la conservazione), navStat, destination } →
  // «12 min fa · ⚓ Ormeggiata · → GENOVA», «non si vede da 7 h · → GENOVA», «nessuna posizione recente»
  function favLine(s) {
    const age = formatAge(s?.age), dest = cleanText(s?.destination);
    if (!age) return 'nessuna posizione recente';
    const st = !s.gone && Number.isInteger(s.navStat) ? NAV_STATUS_LABEL[s.navStat] : null;
    return [s.gone ? 'non si vede da ' + age.replace(/ fa$/, '') : age, st && ([1, 5].includes(s.navStat) ? '⚓ ' : '') + st,
      dest && '→ ' + dest].filter(Boolean).join(' · ');
  }
  // Punto 28: avvisi, solo nella pagina e solo per le navi osservate a ogni giro (le mie navi, con include=). alertStep è
  // la macchina a stati di DB.cpp di AIS-catcher, per nave e regola: st (stato di prima, mai modificato: ne torna uno
  // nuovo), r = { mmsi, ts, lat, lon, sog, navStat, destination } (il report più recente), rule = { types }, now (ms)
  // → { st, events }. Ferma = velocità nota fino a stillKn, o fino a stillDeclaredKn se dichiara ancora (1) o ormeggio
  // (5); velocità non nota = né ferma né in moto. La sosta inizia al secondo report fermo di fila ed è annunciata
  // (arrival) arriveMs dopo il primo; finisce (departure, solo se era annunciata) con un report in moto o con una
  // deriva oltre driftM dal punto di sosta (anchorDriftM se dichiara l'ancora: una nave grande ruota attorno all'ancora
  // anche di qualche centinaio di metri), confermata da due report di fila. Dopo un avviso settleMs di silenzio per quel tipo: un valore che oscilla non
  // dà avvisi, e gli avvisi soppressi aggiornano lo stato in silenzio (come i tipi spenti nella regola). Il primo report
  // e la prima destinazione inizializzano senza avviso; i report con un orario non più nuovo dell'ultimo non contano per
  // la posizione (la destinazione sì: arriva dai dati statici); destinazioni che non indicano un luogo (placeLike)
  // ignorate. Evento: { id: 'mmsi:tipo:t', mmsi, type, ts: now, … } (dest, from, to) con t = l'ora del report, non del giro:
  // due schede aperte danno lo stesso id e lo storico ne tiene uno.
  // Punto 48, tipi in più (r anche con draught in m ed eta { month, day, hour, minute }; rule con speedKn, silentH, ports):
  // pescaggio cambiato di almeno draughtM dal valore di riferimento (il primo, poi quello di ogni cambio), stato di
  // navigazione cambiato di gruppo (NAV_GROUPS) e confermato dal secondo report, ETA (etaTime) spostata di almeno etaMs dal
  // riferimento, posizione ricevuta (al più una ogni positionMs, la prima inizializza), ricomparsa dopo silentH ore senza
  // report (SILENT_HOURS; posizione ricevuta e ricomparsa solo se la pagina osservava di continuo da prima dell'ultimo
  // report: rule.watchFrom = inizio dell'osservazione continua di quella regola, scritto dalla pagina; un PC in
  // sospensione o un'area non caricata non sono silenzio della nave: si riparte senza avviso), velocità oltre speedKn (anche al primo report, è una condizione e non un cambio, salvo con
  // rule.quiet: la pagina lo mette alle regole rilette dopo un riavvio, che ripartono in silenzio; si riarma sotto
  // speedKn − speedHystKn). Con ports (nomi o LOCODE scritti dall'utente) gli avvisi valgono solo se la destinazione
  // dichiarata (per il cambio di destinazione quella di prima o la nuova) è uno dei porti (portMatch): niente banca dati.
  const ALERT = Object.freeze({ stillKn: 0.5, stillDeclaredKn: 1.5, arriveMs: MIN_MS, driftM: 200, anchorDriftM: 600, settleMs: 10 * MIN_MS,
    maxRules: 20, draughtM: 0.2, etaMs: 30 * MIN_MS, positionMs: 30 * MIN_MS, speedHystKn: 1, maxShips: 200,
    historyMax: 500, historyMs: 30 * 24 * HOUR_MS });
  const ALERT_TYPES = Object.freeze(['departure', 'arrival', 'destination', 'draught', 'status', 'eta', 'position', 'reappear', 'speed',
    'enter', 'exit', 'cross']);   // lotto B (media-4, punto 47): tipi di zona, solo con rule.zone (zoneStep)
  const SILENT_HOURS = Object.freeze([1, 3, 6, 12, 24]);
  const validSpeedKn = x => finite(x) && x > 0 && x <= 100;
  // destinazione dichiarata dentro uno dei porti (testo «ITGOA, GENOVA» o elenco), con norm e anche senza spazi (LOCODE);
  // nessun porto = tutte
  function portMatch(dest, ports) {
    const list = (typeof ports === 'string' ? ports.split(',') : Array.isArray(ports) ? ports : []).map(p => norm(p)).filter(p => p.length >= 2);
    if (!list.length) return true;
    const d = norm(dest), flat = d.replace(/ /g, '');
    return !!d && list.some(p => d.includes(p) || flat.includes(p.replace(/ /g, '')));
  }
  const NOT_PLACES = new Set(['UNKNOWN', 'NONE', 'N/A', 'NA', 'TBA', 'TBN', 'FOR ORDERS', 'ORDERS', 'NIL', 'NULL', 'TEST']);
  // destinazione che indica un luogo: almeno 3 lettere e non una delle parole di NOT_PLACES
  function placeLike(text) {
    const t = cleanText(text).toUpperCase();
    return (t.match(/\p{L}/gu) || []).length >= 3 && !NOT_PLACES.has(t) && !NOT_PLACES.has(norm(t));
  }
  const reportStill = r => (!validSog(r.sog) ? null : r.sog <= ALERT.stillKn || ([1, 5].includes(r.navStat) && r.sog <= ALERT.stillDeclaredKn));
  const metersBetween = (a, b) => { const o = offsetM(a, b); return Math.hypot(o.x, o.y); };
  function alertStep(st, r, rule, now) {
    if (!r || !validMmsiNum(r.mmsi)) return { st: st || null, events: [] };
    const on = new Set(Array.isArray(rule?.types) ? rule.types : []), events = [];
    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    const s = st ? { ...st, last: { ...st.last } } : { ts: null, dest: null, last: {} };
    const t = toMs(r.ts), repTs = finite(t) ? t : finite(s.ts) ? s.ts : now;   // ora del report: l'id dell'avviso
    const watchFrom = finite(rule?.watchFrom) ? rule.watchFrom : -Infinity;
    const emit = (type, extra) => {
      if (!on.has(type) || (finite(s.last[type]) && now - s.last[type] < ALERT.settleMs)) return;
      if (ports.length && !(type === 'destination' ? portMatch(extra.from, ports) || portMatch(extra.to, ports) : portMatch(s.dest, ports))) return;
      s.last[type] = now;
      events.push({ id: `${r.mmsi}:${type}:${repTs}`, mmsi: r.mmsi, type, ts: now, ...extra });
    };
    const d = cleanText(r.destination);
    if (placeLike(d)) {
      if (s.dest == null) s.dest = d;
      else if (norm(d) !== norm(s.dest)) { const from = s.dest; s.dest = d; emit('destination', { from, to: d }); }
    }
    // dati statici (anche senza una posizione nuova): pescaggio ed ETA dal loro riferimento
    if (finite(r.draught) && r.draught > 0) {
      if (s.draught == null) s.draught = r.draught;
      else if (Math.abs(r.draught - s.draught) >= ALERT.draughtM - 1e-9) { const from = s.draught; s.draught = r.draught; emit('draught', { from, to: r.draught }); }
    }
    const eta = etaTime(r.eta, now);
    if (eta != null) {
      if (s.eta == null) s.eta = eta;
      else if (Math.abs(eta - s.eta) >= ALERT.etaMs) { const from = s.eta; s.eta = eta; emit('eta', { from, to: eta }); }
    }
    if (finite(t) && !(s.ts != null && t <= s.ts)) {
      const first = s.ts == null, still = reportStill(r), pos = finite(r.lat) && finite(r.lon) ? { lat: r.lat, lon: r.lon } : null;
      const prevTs = s.ts, group = navGroup(r.navStat);
      s.ts = t;
      if (first) { s.group = group; s.pendGroup = null; s.posAt = now; }
      else {
        if (group === s.group) s.pendGroup = null;
        else if (s.pendGroup === group) { const from = s.group; s.group = group; s.pendGroup = null; emit('status', { from, to: group }); }
        else s.pendGroup = group;
        if (s.posAt < watchFrom) s.posAt = now;   // la pagina non osservava: si riparte da adesso
        if (!(now - s.posAt < ALERT.positionMs)) { s.posAt = now; emit('position', {}); }
        if (SILENT_HOURS.includes(rule?.silentH) && prevTs >= watchFrom && t - prevTs >= rule.silentH * HOUR_MS)
          emit('reappear', { hours: Math.floor((t - prevTs) / HOUR_MS) });
      }
      if (validSpeedKn(rule?.speedKn) && validSog(r.sog)) {
        if (r.sog > rule.speedKn && !s.over) { s.over = true; if (!(first && rule.quiet)) emit('speed', { sog: r.sog, limit: rule.speedKn }); }
        else if (r.sog < rule.speedKn - ALERT.speedHystKn) s.over = false;
      }
      const reset = () => { s.stopped = s.arrived = false; s.stillN = 0; s.stillAt = null; s.stillPos = null; s.driftN = 0; };
      if (first) {
        reset();
        if (still) Object.assign(s, { stopped: true, arrived: true, stillN: 1, stillAt: t, stillPos: pos });
      } else if (still === true) {
        const far = s.stillN > 0 && pos && s.stillPos && metersBetween(s.stillPos, pos) > (r.navStat === 1 ? ALERT.anchorDriftM : ALERT.driftM);
        s.driftN = far ? (s.driftN || 0) + 1 : 0;
        if (s.driftN === 1) return { st: s, events };   // deriva da confermare con il report dopo
        if (s.driftN >= 2) {   // deriva confermata: la sosta finisce, una nuova comincia qui
          if (s.arrived) emit('departure', { dest: s.dest });
          reset();
        }
        s.stillN = (s.stillN || 0) + 1;
        if (s.stillN === 1) { s.stillAt = t; s.stillPos = pos; }
        if (s.stillN >= 2) s.stopped = true;
        if (s.stopped && !s.arrived && t - s.stillAt >= ALERT.arriveMs) { s.arrived = true; emit('arrival', { dest: s.dest }); }
      } else if (still === false) {
        if (s.arrived) emit('departure', { dest: s.dest });
        reset();
      }
    }
    return { st: s, events };
  }
  // Testo di un avviso (pagina e notifica di sistema); name: alias o nome della nave (senza: «MMSI …»)
  function alertText(ev, name) {
    if (!ev) return '';
    const n = cleanText(name) || `MMSI ${ev.mmsi}`;
    switch (ev.type) {
      case 'departure': return `${n} è partita${ev.dest ? ` (destinazione ${ev.dest})` : ''}`;
      case 'arrival': return `${n} è arrivata${ev.dest ? ` (${ev.dest})` : ''}`;
      case 'destination': return `${n} · Destinazione cambiata: ${ev.from} → ${ev.to}`;
      case 'draught': return `${n} · Pescaggio cambiato: ${oneDecimal(ev.from)} → ${oneDecimal(ev.to)} m`;
      case 'status': return `${n} · Stato: ${groupLabel(ev.from)} → ${groupLabel(ev.to)}`;
      case 'eta': { const d = new Date(ev.to);
        return `${n} · ETA cambiata: ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`; }
      case 'position': return `${n} · Posizione ricevuta`;
      case 'reappear': return `${n} è ricomparsa dopo ${ev.hours} h senza segnale`;
      case 'speed': return `${n} va oltre ${ev.limit} kn (${knots(ev.sog)})`;
      case 'enter': return `${n} è entrata in ${zoneQuote(ev)}`;
      case 'exit': return `${n} è uscita da ${zoneQuote(ev)}`;
      case 'cross': return `${n} ha attraversato ${zoneQuote(ev)} fra due segnali`;
      default: return n;
    }
  }
  const groupLabel = k => (NAV_GROUPS.find(g => g.key === k) || NAV_GROUPS[NAV_GROUPS.length - 1]).label;
  // Regole in localStorage['boatradar:avvisi'] = { v: 1, rules: [{ id, scope, mmsi, box, fkey, types, speedKn, silentH,
  // ports, created }] } (al più ALERT.maxRules): scope 'ship' (una delle mie navi, mmsi), 'favs' (tutte le mie navi) o
  // 'area' (navi in quel riquadro box [w, s, e, n] con i filtri di quando è nata, fkey = activeFilterKey della pagina).
  // parseAlerts(raw) → regole valide senza doppioni di id (mai eccezioni; velocità e ricomparsa senza la loro soglia
  // tolte, porti ripuliti, al più 10 di 2–32 caratteri); saveAlerts(rules) → il testo da salvare.
  // Lotto B (media-4, punto 47): scope 'zone' (navi nella zona con i filtri di quando è nata, fkey come l'area) e rule.zone
  // (id di una zona di parseZones) per i tipi enter, exit e cross, che senza una zona valida si tolgono.
  const RULE_ID = /^[a-z0-9]{1,24}$/i, SCOPES = ['ship', 'favs', 'area', 'zone'];
  const validBox = b => Array.isArray(b) && b.length === 4 && b.every(finite) && b[1] < b[3] && b[1] >= -90 && b[3] <= 90
    && b[0] >= -180 && b[0] <= 180 && b[2] >= -180 && b[2] <= 180;
  function normRule(x) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !RULE_ID.test(x.id) || !SCOPES.includes(x.scope)) return null;
    const speedKn = validSpeedKn(x.speedKn) ? x.speedKn : null, silentH = SILENT_HOURS.includes(x.silentH) ? x.silentH : null;
    // la zona resta solo con lo scope 'zone' o con un tipo di zona (revisione 4: una zona scelta con solo «arriva» non conta)
    const zone = typeof x.zone === 'string' && ZONE_ID.test(x.zone)
      && (x.scope === 'zone' || (Array.isArray(x.types) && x.types.some(t => ZONE_TYPES.includes(t)))) ? x.zone : null;
    const types = Array.isArray(x.types) ? [...new Set(x.types.filter(t => ALERT_TYPES.includes(t)
      && !(t === 'speed' && speedKn == null) && !(t === 'reappear' && silentH == null) && !(ZONE_TYPES.includes(t) && !zone)))] : [];
    if (!types.length || (x.scope === 'ship' && !validMmsiNum(x.mmsi)) || (x.scope === 'area' && !validBox(x.box))
      || (x.scope === 'zone' && !zone)) return null;
    const ports = (Array.isArray(x.ports) ? x.ports : []).map(p => cleanText(p)).filter(p => p.length >= 2 && p.length <= 32).slice(0, 10);
    return { id: x.id, scope: x.scope, mmsi: x.scope === 'ship' ? x.mmsi : null, types, speedKn, silentH, ports,
      ...(x.scope === 'area' && { box: [...x.box] }),
      ...((x.scope === 'area' || x.scope === 'zone') && { fkey: typeof x.fkey === 'string' && x.fkey.length <= 300 ? x.fkey : '' }),
      ...(zone && { zone }),
      created: finite(x.created) ? x.created : null };
  }
  function parseAlerts(raw) {
    try {
      const d = typeof raw === 'string' ? JSON.parse(raw) : null;
      if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.rules)) return [];
      const out = [], ids = new Set();
      for (const x of d.rules) {
        const r = normRule(x);
        if (!r || ids.has(r.id) || out.length >= ALERT.maxRules) continue;
        ids.add(r.id); out.push(r);
      }
      return out;
    } catch { return []; }
  }
  const saveAlerts = rules => JSON.stringify({ v: 1, rules: (Array.isArray(rules) ? rules : []).map(normRule).filter(Boolean).slice(0, ALERT.maxRules) });
  // Regola dal dialog prima di salvarla, con count = navi a cui varrebbe (regola d'area: quelle in mappa nel riquadro)
  // → { ok, reason, text } (text: il motivo per l'utente; troppo ampia con il numero delle navi, punto delle migliaia)
  const ALERT_REASONS = Object.freeze({ 'no-types': 'Scegli almeno un tipo di avviso.',
    'no-target': 'Scegli per quali navi vale l\'avviso.', 'bad-speed': 'Scegli la velocità oltre la quale avvisare.',
    'bad-silent': 'Scegli dopo quante ore di silenzio avvisare.', 'no-zone': 'Scegli la zona.',
    'too-broad': 'Regola troppo ampia: N navi. Avvicina la mappa o usa i filtri.' });
  // numero con il punto delle migliaia («1.240»), anche per la pagina (nome del lotto B: niente conflitti con il lotto C)
  const dotThousands = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  function validateRule(rule, { count = 0 } = {}) {
    const no = reason => ({ ok: false, reason, text: reason === 'too-broad' ? ALERT_REASONS[reason].replace('N', dotThousands(count)) : ALERT_REASONS[reason] });
    if (!rule || !SCOPES.includes(rule.scope) || (rule.scope === 'ship' && !validMmsiNum(rule.mmsi)) || (rule.scope === 'area' && !validBox(rule.box))) return no('no-target');
    const zoneOk = typeof rule.zone === 'string' && ZONE_ID.test(rule.zone);
    if (rule.scope === 'zone' && !zoneOk) return no('no-zone');
    const types = Array.isArray(rule.types) ? rule.types.filter(t => ALERT_TYPES.includes(t)) : [];
    if (!types.length) return no('no-types');
    if (types.some(t => ZONE_TYPES.includes(t)) && !zoneOk) return no('no-zone');
    if (types.includes('speed') && !validSpeedKn(rule.speedKn)) return no('bad-speed');
    if (types.includes('reappear') && !SILENT_HOURS.includes(rule.silentH)) return no('bad-silent');
    if ((rule.scope === 'area' || rule.scope === 'zone') && !(count <= ALERT.maxShips)) return no('too-broad');
    return { ok: true, reason: null, text: null };
  }
  // Storico in localStorage['boatradar:storico-avvisi'] = { v: 1, events: [{ id, mmsi, type, ts, name, text, from, to, dest
  // }] }: dal più recente, al più historyMax e historyMs, senza doppioni di id (due schede aperte scrivono lo stesso
  // avviso una volta: si rilegge prima di salvare). parseHistory(raw) mai eccezioni; pushHistory(list, ev, { max, maxAgeMs,
  // now }) → elenco nuovo.
  // id con il pezzo :z… della zona in coda per gli avvisi di zona (lotto B media-4: due zone dallo stesso report)
  const HIST_ID = /^\d{1,9}:[a-z]+:-?\d+(:z[a-z0-9]{1,24})?$/;
  const histText = (x, max) => (x == null ? undefined : typeof x === 'number' && finite(x) ? x : cleanText(String(x)).slice(0, max) || undefined);
  function histItem(x) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !HIST_ID.test(x.id) || !validMmsiNum(x.mmsi)
      || !ALERT_TYPES.includes(x.type) || !finite(x.ts)) return null;
    const out = { id: x.id, mmsi: x.mmsi, type: x.type, ts: x.ts, name: histText(x.name, 64) ?? null, text: histText(x.text, 200) ?? '' };
    for (const k of ['from', 'to', 'dest']) { const v = histText(x[k], 64); if (v !== undefined) out[k] = v; }
    const zone = typeof x.zone === 'string' ? histText(x.zone, ZONE.nameMax) : undefined;   // nome della zona (punto 47)
    if (zone !== undefined) out.zone = zone;
    return out;
  }
  function pushHistory(list, ev, { max = ALERT.historyMax, maxAgeMs = ALERT.historyMs, now = Date.now() } = {}) {
    const it = histItem(ev), seen = new Set(), out = [];
    for (const x of [...(it ? [it] : []), ...(Array.isArray(list) ? list : [])]) {
      if (!x || seen.has(x.id) || !(now - x.ts <= maxAgeMs)) continue;
      seen.add(x.id); out.push(x);
    }
    return out.sort((a, b) => b.ts - a.ts).slice(0, max);
  }
  function parseHistory(raw, opts = {}) {
    try {
      const d = typeof raw === 'string' ? JSON.parse(raw) : null;
      if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.events)) return [];
      const list = d.events.map(histItem).filter(Boolean);
      return pushHistory(list, null, opts);   // anche in lettura al più historyMax e historyMs dall'ora now
    } catch { return []; }
  }
  // Storico per la pagina: giorni (fuso del browser) dal più recente con label «Oggi», «Ieri», «27 nov» (o «27 nov 2025»
  // in un altro anno); in ogni giorno le navi dall'avviso più recente, con name (names: Map o oggetto mmsi → nome, o il
  // nome salvato con l'avviso) e summary, i luoghi del giorno in ordine senza ripetizioni («GENOVA → LIVORNO», null senza).
  function historyGroups(events, now, names = new Map()) {
    const nameOf = (mmsi, ev) => (names instanceof Map ? names.get(mmsi) : names?.[mmsi]) || ev.name || null;
    const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
    const today = new Date(now), yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const days = new Map();
    for (const ev of [...(Array.isArray(events) ? events : [])].filter(e => e && finite(e.ts)).sort((a, b) => b.ts - a.ts)) {
      const k = dayKey(ev.ts);
      if (!days.has(k)) {
        const d = new Date(ev.ts);
        const label = k === dayKey(now) ? 'Oggi' : k === dayKey(yesterday.getTime()) ? 'Ieri'
          : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== today.getFullYear() ? ' ' + d.getFullYear() : ''}`;
        days.set(k, { day: k, label, ships: new Map() });
      }
      const ships = days.get(k).ships;
      if (!ships.has(ev.mmsi)) ships.set(ev.mmsi, { mmsi: ev.mmsi, name: nameOf(ev.mmsi, ev), summary: null, events: [] });
      ships.get(ev.mmsi).events.push(ev);
    }
    return [...days.values()].map(d => ({ day: d.day, label: d.label, ships: [...d.ships.values()].map(s => {
      const places = [];
      for (const ev of [...s.events].reverse())
        for (const p of ev.type === 'destination' ? [ev.from, ev.to] : ['arrival', 'departure'].includes(ev.type) ? [ev.dest] : [])
          if (p && norm(p) !== norm(places[places.length - 1])) places.push(p);
      return { ...s, summary: places.length ? places.join(' → ') : null };
    }) }));
  }

  // Lotto B (media-4, punto 47): zone disegnate dall'utente (poligono o cerchio) e avvisi di entrata, uscita e
  // attraversamento, solo nella pagina (test in test/zone-logica.test.js; la pagina in test/pagina-zone.test.js).
  // Zone in localStorage['boatradar:zone'] = { v: 1, zones: [{ id, name, kind: 'poly', pts: [[lon, lat], …] | kind:
  // 'circle', c: [lon, lat], r (m), created }] } (GeoJSON [lon, lat]): al più ZONE.max, nome cleanText ≤ nameMax (vuoto =
  // «Zona»), poligono minPts–maxPts vertici, semplice (lati che non si incrociano) e non più largo né alto di maxSpanDeg,
  // cerchio minR–maxR; latitudini entro ±85, longitudini riportate in [-180, 180), coordinate a 7 decimali (~1 cm).
  // Geometria nel piano di Mercatore (lo stesso delle linee che Leaflet disegna) con le longitudini «srotolate» rispetto al
  // primo vertice: un poligono a cavallo dell'antimeridiano resta continuo; il punto da provare si sposta di ±360° verso il
  // centro della zona. Distanze in metri locali (offsetM dal punto). Cerchio: distanza sulla sfera dal centro.
  const ZONE = Object.freeze({ max: 20, nameMax: 32, minPts: 3, maxPts: 40, maxSpanDeg: 15, minR: 50, maxR: 200000, hystM: 25,
    crossMaxMs: 2 * HOUR_MS, crossMaxKn: 60, maxLat: 85,
    radii: Object.freeze([100, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000]) });
  const ZONE_ID = /^z[a-z0-9]{1,24}$/, ZONE_TYPES = ['enter', 'exit', 'cross'];
  const ZONE_REASONS = Object.freeze({ 'few-points': 'Servono almeno 3 punti.', 'many-points': 'Al massimo 40 punti.',
    'bad-point': 'Punto non valido: la zona sta fra 85° nord e 85° sud.', 'too-big': 'Zona troppo grande: al massimo 15° per lato.',
    'self-cross': 'I lati della zona si incrociano.', 'no-center': 'Scegli il centro del cerchio.', 'bad-radius': 'Raggio fra 50 m e 200 km.' });
  const r7 = v => Math.round(v * 1e7) / 1e7;
  // longitudine lon portata a meno di 180° da ref (ref ± 180)
  const unwrapLon = (lon, ref) => ref + ((((lon - ref) % 360) + 540) % 360) - 180;
  const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2));
  const validLL = p => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]) && Math.abs(p[1]) <= ZONE.maxLat;
  // longitudini srotolate dei vertici (rispetto al primo) e centro in longitudine
  function polyLons(pts) {
    const lons = pts.map(p => unwrapLon(p[0], pts[0][0]));
    const w = Math.min(...lons), e = Math.max(...lons);
    return { lons, w, e, c: (w + e) / 2 };
  }
  const planeOf = (pts, lons) => pts.map((p, i) => ({ x: lons[i] * RAD, y: mercY(p[1]) }));
  function insidePlane(q, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i];
      if ((b.y > q.y) !== (a.y > q.y) && q.x < (a.x - b.x) * (q.y - b.y) / (a.y - b.y) + b.x) inside = !inside;
    }
    return inside;
  }
  const orient = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const onSeg = (a, b, c) => Math.min(a.x, b.x) <= c.x && c.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= c.y && c.y <= Math.max(a.y, b.y);
  // i segmenti ab e cd si toccano o si incrociano
  function segsMeet(a, b, c, d) {
    const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
    if (o1 !== o2 && o3 !== o4) return true;
    return (o1 === 0 && onSeg(a, b, c)) || (o2 === 0 && onSeg(a, b, d)) || (o3 === 0 && onSeg(c, d, a)) || (o4 === 0 && onSeg(c, d, b));
  }
  // distanza di o (0, 0) dal segmento ab (punti in metri)
  function segDist(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2)) : 0;
    return Math.hypot(a.x + t * dx, a.y + t * dy);
  }
  // Poligono semplice: almeno 3 vertici validi, area non nulla, nessun lato di lunghezza zero e nessun incrocio fra lati non
  // vicini (piano di Mercatore srotolato)
  function simplePolygon(pts) {
    if (!Array.isArray(pts) || pts.length < 3 || !pts.every(p => Array.isArray(p) && finite(p[0]) && finite(p[1]) && Math.abs(p[1]) < 90)) return false;
    const poly = planeOf(pts, polyLons(pts).lons), n = poly.length;
    let area = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      area += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
      if (poly[j].x === poly[i].x && poly[j].y === poly[i].y) return false;
    }
    if (!(Math.abs(area) > 1e-14)) return false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;   // lati vicini: si toccano nel vertice comune
      if (segsMeet(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return false;
    }
    return true;
  }
  // Zona da salvare (draft: { kind, pts } o { kind: 'circle', c, r }) → { ok, reason, text } (text: il motivo per l'utente)
  function zoneCheck(d) {
    const no = reason => ({ ok: false, reason, text: ZONE_REASONS[reason] });
    if (!d || typeof d !== 'object') return no('few-points');
    if (d.kind === 'circle') {
      if (!validLL(d.c)) return no('no-center');
      if (!(finite(d.r) && d.r >= ZONE.minR && d.r <= ZONE.maxR)) return no('bad-radius');
      return { ok: true, reason: null, text: null };
    }
    const pts = Array.isArray(d.pts) ? d.pts : [];
    if (pts.length < ZONE.minPts) return no('few-points');
    if (pts.length > ZONE.maxPts) return no('many-points');
    if (!pts.every(validLL)) return no('bad-point');
    const { w, e } = polyLons(pts), lats = pts.map(p => p[1]);
    if (e - w > ZONE.maxSpanDeg || Math.max(...lats) - Math.min(...lats) > ZONE.maxSpanDeg) return no('too-big');
    if (!simplePolygon(pts)) return no('self-cross');
    return { ok: true, reason: null, text: null };
  }
  function normZone(x) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !ZONE_ID.test(x.id)) return null;
    const name = [...cleanText(x.name)].slice(0, ZONE.nameMax).join('').trim() || 'Zona';
    const ll = p => (Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]) ? [r7(normLon(p[0])), r7(p[1])] : null);
    const base = { id: x.id, name };
    let z;
    if (x.kind === 'circle') z = { ...base, kind: 'circle', c: ll(x.c), r: finite(x.r) ? Math.round(x.r) : null };
    else if (x.kind === 'poly' && Array.isArray(x.pts) && x.pts.length <= ZONE.maxPts) {
      const pts = x.pts.map(ll);
      if (pts.some(p => !p)) return null;
      z = { ...base, kind: 'poly', pts };
    } else return null;
    z.created = finite(x.created) ? x.created : null;
    return zoneCheck(z).ok ? z : null;
  }
  // parseZones(raw) → zone valide senza doppioni di id, al più ZONE.max (mai eccezioni); saveZones(list) → il testo da salvare
  function parseZones(raw) {
    try {
      const d = typeof raw === 'string' ? JSON.parse(raw) : null;
      if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.zones)) return [];
      const out = [], ids = new Set();
      for (const x of d.zones) {
        const z = normZone(x);
        if (!z || ids.has(z.id) || out.length >= ZONE.max) continue;
        ids.add(z.id); out.push(z);
      }
      return out;
    } catch { return []; }
  }
  const saveZones = list => JSON.stringify({ v: 1, zones: (Array.isArray(list) ? list : []).map(normZone).filter(Boolean).slice(0, ZONE.max) });
  const havM = (lat1, lon1, lat2, lon2) => {
    const a = Math.sin((lat2 - lat1) * RAD / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin((lon2 - lon1) * RAD / 2) ** 2;
    return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
  };
  // Riquadro della zona, lati srotolati (e può superare 180) e [w, s, e, n] con le longitudini in [-180, 180) (w > e attraverso
  // l'antimeridiano, come il bbox)
  function zoneExtent(z) {
    if (z.kind === 'circle') {
      const dLat = z.r / R_EARTH / RAD, cos = Math.cos(z.c[1] * RAD), dLon = cos > 1e-6 ? Math.min(180, dLat / cos) : 180;
      return { w: z.c[0] - dLon, e: z.c[0] + dLon, s: Math.max(-90, z.c[1] - dLat), n: Math.min(90, z.c[1] + dLat) };
    }
    const { w, e } = polyLons(z.pts), lats = z.pts.map(p => p[1]);
    return { w, e, s: Math.min(...lats), n: Math.max(...lats) };
  }
  function zoneBox(z) {
    const x = zoneExtent(z);
    return x.e - x.w >= 360 ? [-180, x.s, 180, x.n] : [r7(normLon(x.w)), r7(x.s), r7(normLon(x.e)), r7(x.n)];
  }
  // per Leaflet: vertici [lat, lon] srotolati (un poligono continuo anche attraverso l'antimeridiano) e [[s, w], [n, e]]
  const zoneLatLngs = z => (z.kind === 'circle' ? [z.c[1], z.c[0]] : (lons => z.pts.map((p, i) => [p[1], lons[i]]))(polyLons(z.pts).lons));
  const zoneLatLngBounds = z => { const x = zoneExtent(z); return [[x.s, x.w], [x.n, x.e]]; };
  function pointInZone(lat, lon, z) {
    if (!z || !finite(lat) || !finite(lon)) return false;
    if (z.kind === 'circle') return havM(lat, lon, z.c[1], z.c[0]) <= z.r;
    const { lons, c } = polyLons(z.pts);
    return insidePlane({ x: unwrapLon(lon, c) * RAD, y: mercY(lat) }, planeOf(z.pts, lons));
  }
  // Distanza in metri dal bordo: negativa dentro, positiva fuori (poligono: dal lato più vicino in metri locali attorno al
  // punto; cerchio: dal centro meno il raggio). Infinity con un punto o una zona non validi.
  function zoneDistance(lat, lon, z) {
    if (!z || !finite(lat) || !finite(lon)) return Infinity;
    if (z.kind === 'circle') return havM(lat, lon, z.c[1], z.c[0]) - z.r;
    const at = { lat, lon }, off = z.pts.map(p => offsetM(at, { lat: p[1], lon: p[0] }));
    let best = Infinity;
    for (let i = 0, j = off.length - 1; i < off.length; j = i++) best = Math.min(best, segDist(off[j], off[i]));
    return pointInZone(lat, lon, z) ? -best : best;
  }
  // Il tratto fra due report a e b ({ lat, lon }) tocca la zona: poligono, un estremo dentro o un lato tagliato (piano di
  // Mercatore srotolato); cerchio, il centro a non più di r dal tratto (metri locali attorno al centro)
  function segmentCrossesZone(a, b, z) {
    if (!z || !a || !b || ![a.lat, a.lon, b.lat, b.lon].every(finite)) return false;
    if (z.kind === 'circle') {
      const c = { lat: z.c[1], lon: z.c[0] };
      return segDist(offsetM(c, a), offsetM(c, b)) <= z.r;
    }
    const { lons, c } = polyLons(z.pts), poly = planeOf(z.pts, lons);
    const pa = { x: unwrapLon(a.lon, c) * RAD, y: mercY(a.lat) }, pb = { x: unwrapLon(b.lon, c) * RAD, y: mercY(b.lat) };
    if (insidePlane(pa, poly) || insidePlane(pb, poly)) return true;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (segsMeet(pa, pb, poly[j], poly[i])) return true;
    return false;
  }
  // Macchina a stati per regola, zona e nave (stato nuovo a ogni chiamata, come alertStep): st = { ts, lat, lon, inside,
  // last } (null = nessun report prima), r = { mmsi, ts, lat, lon }, rule = { types } → { st, events }. Dentro con la
  // distanza dal bordo < 0, fuori solo oltre ZONE.hystM (il rumore del GPS sul bordo non dà avvisi); fuori → dentro =
  // enter, dentro → fuori = exit, fuori → fuori con il tratto fra i due report che tocca la zona = cross, solo se fra i due
  // passano al più crossMaxMs (oltre la linea dritta non è la rotta). Primo report mai un avviso; report non più nuovi
  // ignorati; dopo un avviso ALERT.settleMs di silenzio per tipo (i soppressi aggiornano lo stato). Evento { id:
  // 'mmsi:tipo:<ora del report>:<id zona>', mmsi, type, ts: now, zone, zoneName }: due schede danno lo stesso id, due zone
  // toccate dallo stesso report due eventi.
  function zoneStep(st, r, zone, rule, now) {
    const none = { st: st || null, events: [] };
    if (!r || !validMmsiNum(r.mmsi) || !zone || !finite(r.lat) || !finite(r.lon)) return none;
    const t = toMs(r.ts);
    if (!finite(t) || (st && finite(st.ts) && t <= st.ts)) return none;
    const d = zoneDistance(r.lat, r.lon, zone);
    if (!finite(d)) return none;
    if (!st) return { st: { ts: t, lat: r.lat, lon: r.lon, d, inside: d < 0, last: {} }, events: [] };
    const on = new Set(Array.isArray(rule?.types) ? rule.types : []), events = [], s = { ...st, last: { ...st.last } };
    const emit = type => {
      if (!on.has(type) || (finite(s.last[type]) && now - s.last[type] < ALERT.settleMs)) return;
      s.last[type] = now;
      events.push({ id: `${r.mmsi}:${type}:${t}:${zone.id}`, mmsi: r.mmsi, type, ts: now, zone: zone.id, zoneName: zone.name });
    };
    const inside = st.inside ? !(d > ZONE.hystM) : d < 0;
    if (!st.inside && inside) emit('enter');
    else if (st.inside && !inside) emit('exit');
    else if (!inside && crossed(st, r, d, t, zone)) emit('cross');
    Object.assign(s, { ts: t, lat: r.lat, lon: r.lon, d, inside });
    return { st: s, events };
  }
  // Stato di partenza da un fix precedente ({ ts, lat, lon }), senza avvisi (scope 'zone': la nave appena vista nella zona
  // ha già un fix di prima in m.track); null con un fix non valido
  function zoneSeed(fix, zone) {
    const t = toMs(fix?.ts), d = fix ? zoneDistance(fix.lat, fix.lon, zone) : Infinity;
    return finite(t) && finite(d) ? { ts: t, lat: fix.lat, lon: fix.lon, d, inside: d < 0, last: {} } : null;
  }
  // Attraversamento fra due report fuori (revisione 1 e 7 del lotto B): entrambi oltre ZONE.hystM dal bordo (una nave
  // ormeggiata a pochi metri da un angolo, col rumore del GPS, non attraversa niente), il tratto entra nella zona per più di
  // hystM (segmentDepth), fra i due passano al più crossMaxMs e la velocità implicita non supera crossMaxKn (un salto di
  // posizione non è una rotta)
  function crossed(st, r, d, t, zone) {
    if (!(finite(st.d) && Math.min(st.d, d) > ZONE.hystM) || !(t - st.ts <= ZONE.crossMaxMs)) return false;
    if (havM(st.lat, st.lon, r.lat, r.lon) / Math.max(1, (t - st.ts) / 1000) > ZONE.crossMaxKn * KN) return false;
    return segmentCrossesZone(st, r, zone) && segmentDepth(st, r, zone) < -ZONE.hystM;
  }
  // Punto più interno del tratto a → b (m, negativo dentro: come zoneDistance). Cerchio: esatto (distanza del centro dal
  // tratto meno il raggio); poligono: il minimo di zoneDistance su punti del tratto ogni ~10 m (da 8 a 256 punti)
  function segmentDepth(a, b, zone) {
    if (!zone || !a || !b || ![a.lat, a.lon, b.lat, b.lon].every(finite)) return Infinity;
    if (zone.kind === 'circle') {
      const c = { lat: zone.c[1], lon: zone.c[0] };
      return segDist(offsetM(c, a), offsetM(c, b)) - zone.r;
    }
    const n = Math.max(8, Math.min(256, Math.ceil(havM(a.lat, a.lon, b.lat, b.lon) / 10)));
    const dLon = unwrapLon(b.lon, a.lon) - a.lon;
    let best = Infinity;
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      best = Math.min(best, zoneDistance(a.lat + (b.lat - a.lat) * f, normLon(a.lon + dLon * f), zone));
    }
    return best;
  }
  // Regola senza la zona (eliminata): tipi di zona e zone tolti; null se non resta nessun tipo o se lo scope è 'zone'
  function withoutZone(rule) {
    if (!rule || rule.scope === 'zone') return null;
    const types = (rule.types || []).filter(t => !ZONE_TYPES.includes(t));
    return types.length ? { ...rule, types, zone: undefined } : null;
  }
  const zoneQuote = ev => (cleanText(ev?.zoneName) ? `«${cleanText(ev.zoneName)}»` : 'una zona');

  // Lotto B (gruppo 5, punti 81, 59, 39, 79, 80, 78): funzioni pure della pagina «Mappa e uso».
  // Punto 81 (togliere senza conferma, con «Annulla»): restoreAt rimette item all'indice di prima in una copia della lista,
  // mai oltre la fine (la lista può essere cambiata nel frattempo; indice non intero o negativo = in fondo); se c'è già
  // (same, default ===) la lista resta com'è.
  function restoreAt(list, item, index, same = (a, b) => a === b) {
    const out = Array.isArray(list) ? list.slice() : [];
    if (out.some(x => same(x, item))) return out;
    const i = Number.isInteger(index) && index >= 0 ? Math.min(index, out.length) : out.length;
    out.splice(i, 0, item);
    return out;
  }

  // Punto 59: unità di misura e coordinate, una sola formattazione per scheda, elenco, popup, etichette, annunci e zone
  // (e per il lotto C: vicine, «Dove», vento). u = { speed, dist, coord } di parseUnits; mancante o sconosciuta = nodi,
  // miglia nautiche, gradi decimali. Soglie di filtri e avvisi restano in nodi; pescaggio e dimensioni in metri.
  const UNITS = Object.freeze({
    speed: Object.freeze([{ key: 'kn', label: 'nodi (kn)', unit: 'kn', per: 1 }, { key: 'kmh', label: 'km/h', unit: 'km/h', per: 1.852 },
      { key: 'mph', label: 'mph', unit: 'mph', per: 1.852 / 1.609344 }]),
    dist: Object.freeze([{ key: 'nm', label: 'miglia nautiche (NM)', unit: 'NM', m: 1852, small: 'm', smallM: 1 },
      { key: 'km', label: 'chilometri (km)', unit: 'km', m: 1000, small: 'm', smallM: 1 },
      { key: 'mi', label: 'miglia terrestri (mi)', unit: 'mi', m: 1609.344, small: 'ft', smallM: 0.3048 }]),
    coord: Object.freeze([{ key: 'dec', label: 'gradi decimali (45,43120°)' }, { key: 'dm', label: 'gradi e primi (45° 25,872′)' }]),
  });
  const unitOf = (kind, key) => UNITS[kind].find(x => x.key === key) || UNITS[kind][0];
  // localStorage['boatradar:unita'] → { v: 1, speed, dist, coord }: ogni campo una chiave di UNITS, altrimenti il default
  function parseUnits(raw) {
    let v = null;
    try { v = JSON.parse(raw); } catch { v = null; }
    const ok = v && typeof v === 'object' && !Array.isArray(v) && v.v === 1;
    const pick = kind => (ok && typeof v[kind] === 'string' && UNITS[kind].some(x => x.key === v[kind]) ? v[kind] : UNITS[kind][0].key);
    return { v: 1, speed: pick('speed'), dist: pick('dist'), coord: pick('coord') };
  }
  // velocità in nodi → «12,3 kn», «22,8 km/h», «14,2 mph» (un decimale); non valida → null
  function fmtSpeed(kn, u) {
    if (!finite(kn) || kn < 0) return null;
    const s = unitOf('speed', u?.speed);
    return oneDecimal(kn * s.per) + ' ' + s.unit;
  }
  // distanza in metri → sotto 0,1 unità metri (o piedi con le miglia terrestri) interi, sotto 10 un decimale, poi intero
  function fmtDist(m, u) {
    if (!finite(m) || m < 0) return null;
    const d = unitOf('dist', u?.dist), v = m / d.m;
    if (v < 0.1 - 1e-9) return dotThousands(m / d.smallM) + ' ' + d.small;
    const r1 = Math.round(v * 10) / 10;
    return (r1 < 10 ? oneDecimal(r1) : dotThousands(v)) + ' ' + d.unit;
  }
  // parti di una coordinata: [assoluto, emisfero] con lo zero (dopo l'arrotondamento) a N/E e −180 = 180 E
  function coordParts(lat, lon, u) {
    if (!finite(lat) || !finite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const dm = unitOf('coord', u?.coord).key === 'dm';
    const one = (x, pos, neg) => {
      if (dm) {
        const t = Math.round(Math.abs(x) * 60000), deg = Math.floor(t / 60000), min = (t % 60000) / 1000;
        return { deg, min: min.toFixed(3).replace('.', ','), hemi: t === 0 || x > 0 ? pos : neg };
      }
      const t = Math.round(Math.abs(x) * 1e5);
      return { dec: (t / 1e5).toFixed(5).replace('.', ','), hemi: t === 0 || x > 0 ? pos : neg };
    };
    const a = one(lat, 'N', 'S'), b = one(lon, 'E', 'O');
    if (b.deg === 180 || b.dec === '180,00000') b.hemi = 'E';
    return { dm, a, b };
  }
  // «45,43120° N 12,33550° E» o «45° 25,872′ N 12° 20,130′ E»; non valida → null
  function fmtCoord(lat, lon, u) {
    const c = coordParts(lat, lon, u);
    if (!c) return null;
    const one = p => (c.dm ? `${p.deg}° ${p.min}′ ${p.hemi}` : `${p.dec}° ${p.hemi}`);
    return one(c.a) + ' ' + one(c.b);
  }
  // la stessa coordinata per esteso, per i lettori di schermo: «45 gradi 25,872 primi nord, 12 gradi 20,130 primi est»
  const HEMI_WORDS = { N: 'nord', S: 'sud', E: 'est', O: 'ovest' };
  function coordWords(lat, lon, u) {
    const c = coordParts(lat, lon, u);
    if (!c) return null;
    const one = p => (c.dm ? `${p.deg} gradi ${p.min} primi ${HEMI_WORDS[p.hemi]}` : `${p.dec} gradi ${HEMI_WORDS[p.hemi]}`);
    return one(c.a) + ', ' + one(c.b);
  }
  // direzione in gradi → { word: 'nord-est', abbr: 'NE' } (8 settori da 45° centrati sulle direzioni); non valida → null
  const COMPASS8 = Object.freeze([['nord', 'N'], ['nord-est', 'NE'], ['est', 'E'], ['sud-est', 'SE'], ['sud', 'S'], ['sud-ovest', 'SO'],
    ['ovest', 'O'], ['nord-ovest', 'NO']]);
  function compass8(deg) {
    if (!finite(deg)) return null;
    const [word, abbr] = COMPASS8[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
    return { word, abbr };
  }

  // Punto 80: annunci della mappa per chi usa tastiera e lettore di schermo. moveWords: dal centro di prima a quello di
  // adesso, distanza (fmtDist) e direzione (compass8 della rotta iniziale sul cerchio massimo, longitudini dal lato corto);
  // sotto 1/20 della larghezza della vista (viewWidthM) solo «Mappa spostata». zoomWords: «Zoom 11 di 18».
  function moveWords(from, to, units, viewWidthM) {
    if (!from || !to || ![from.lat, from.lon, to.lat, to.lon].every(finite)) return null;
    const p1 = from.lat * RAD, p2 = to.lat * RAD, dl = ((((to.lon - from.lon) % 360) + 540) % 360 - 180) * RAD;
    const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    const d = 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
    if (!(d >= (finite(viewWidthM) ? viewWidthM / 20 : 0)) || d === 0) return 'Mappa spostata';
    const brg = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / RAD;
    return `Mappa spostata di ${fmtDist(d, units)} a ${compass8(brg).word}`;
  }
  const zoomWords = (z, max = 18) => (finite(z) && finite(max) ? `Zoom ${Math.round(z)} di ${Math.round(max)}` : null);

  // Punto 78: pile di navi sovrapposte. points = [{ x, y, mmsi }] in px. Niente catene (revisione 1: a catena una vista
  // mondo diventava pile da centinaia di navi su 100 px): una pila è un seme e le navi ancora libere entro nearPx da lui,
  // cioè sta in un cerchio di raggio nearPx; semi dalla nave con più vicine (a pari numero l'ordine d'ingresso), ogni nave
  // in una pila sola, pile di almeno min. Vicine cercate in una griglia di celle da cellPx (≥ nearPx: le 9 celle attorno),
  // con lo stesso risultato del calcolo a coppie. → [{ x, y, n, mmsi }] con x, y la media dei punti.
  function stackGroups(points, { cellPx = 12, nearPx = 6, min = 3 } = {}) {
    const pts = (Array.isArray(points) ? points : []).filter(p => p && finite(p.x) && finite(p.y)), n = pts.length;
    const cell = Math.max(cellPx, nearPx), near2 = nearPx * nearPx;
    // celle come liste concatenate in array tipizzati (head: chiave della cella → primo punto; next: punto seguente)
    const cx = new Int32Array(n), cy = new Int32Array(n), next = new Int32Array(n).fill(-1), head = new Map();
    const xs = new Float64Array(n), ys = new Float64Array(n), key = (x, y) => x * 65536 + y;
    for (let i = 0; i < n; i++) {
      xs[i] = pts[i].x; ys[i] = pts[i].y;
      cx[i] = Math.floor(xs[i] / cell); cy[i] = Math.floor(ys[i] / cell);
      const k = key(cx[i], cy[i]), h = head.get(k);
      next[i] = h === undefined ? -1 : h;
      head.set(k, i);
    }
    // ogni vicino entro nearPx (escluso il punto stesso) → visit(j)
    const around = (i, visit) => {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const h = head.get(key(cx[i] + dx, cy[i] + dy));
        for (let j = h === undefined ? -1 : h; j >= 0; j = next[j]) {
          if (j === i) continue;
          const ex = xs[i] - xs[j], ey = ys[i] - ys[j];
          if (ex * ex + ey * ey <= near2) visit(j);
        }
      }
    };
    const nb = new Int32Array(n);
    for (let i = 0; i < n; i++) around(i, () => { nb[i]++; });
    const order = [];
    for (let i = 0; i < n; i++) if (nb[i] + 1 >= min) order.push(i);
    order.sort((a, b) => nb[b] - nb[a] || a - b);
    const used = new Uint8Array(n), out = [];
    for (const s of order) {
      if (used[s]) continue;
      const g = [s];
      around(s, j => { if (!used[j]) g.push(j); });
      if (g.length < min) continue;
      let sx = 0, sy = 0;
      for (const j of g) { used[j] = 1; sx += xs[j]; sy += ys[j]; }
      out.push({ x: sx / g.length, y: sy / g.length, n: g.length, mmsi: g.map(j => pts[j].mmsi) });
    }
    return out;
  }
  // Revisione 1: pastiglie che non si toccano. Riquadri di w × h px attorno al centro di ogni pila, tenuti dalla pila più
  // grande (a pari numero l'ordine d'ingresso) se non toccano uno già tenuto; le pile tolte non finiscono in altre (niente
  // catene) e le loro navi restano senza pastiglia. Griglia di celle w × h: un riquadro tocca solo quelli delle 9 attorno.
  // → le pile tenute nell'ordine d'ingresso.
  function stackSpread(items, { w = 28, h = 20 } = {}) {
    const list = (Array.isArray(items) ? items : []).filter(s => s && finite(s.x) && finite(s.y));
    const order = list.map((s, i) => i).sort((a, b) => (list[b].n || 0) - (list[a].n || 0) || a - b);
    const cells = new Map(), keep = new Uint8Array(list.length), key = (x, y) => x * 65536 + y;
    for (const i of order) {
      const s = list[i], cx = Math.floor(s.x / w), cy = Math.floor(s.y / h);
      let free = true;
      for (let dx = -1; dx <= 1 && free; dx++) for (let dy = -1; dy <= 1 && free; dy++) {
        for (const k of cells.get(key(cx + dx, cy + dy)) || []) {
          if (Math.abs(k.x - s.x) < w && Math.abs(k.y - s.y) < h) { free = false; break; }
        }
      }
      if (!free) continue;
      keep[i] = 1;
      const c = key(cx, cy);
      if (cells.has(c)) cells.get(c).push(s); else cells.set(c, [s]);
    }
    return list.filter((s, i) => keep[i]);
  }

  // Punto 79: risparmio dati proposto (una volta per sessione) con navigator.connection: saveData o rete 2G (solo Chrome e
  // Android lo danno; altrove niente)
  const saverSuggested = c => !!c && typeof c === 'object' && (c.saveData === true || c.effectiveType === '2g' || c.effectiveType === 'slow-2g');

  // Punto 39: viste salvate, localStorage['boatradar:viste'] = { v: 1, views: [{ id, name, h, created }] }; h = viewHash del
  // punto 25 (validato con parseLink e riscritto normalizzato), nome cleanText ≤ 32 (vuoto «Vista N», N = posizione), id
  // /^v[a-z0-9]{1,24}$/ senza doppioni, al più VIEW_MAX. Mai eccezioni. parseLink e viewHash sono più avanti nel modulo:
  // queste funzioni li chiamano solo dopo il caricamento.
  const VIEW_MAX = 20, VIEW_NAME_MAX = 32, VIEW_ID = /^v[a-z0-9]{1,24}$/;
  function normView(x, i) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !VIEW_ID.test(x.id) || typeof x.h !== 'string') return null;
    const view = parseLink('', x.h).view;
    if (!view) return null;
    const name = [...cleanText(x.name)].slice(0, VIEW_NAME_MAX).join('').trim() || `Vista ${i + 1}`;
    return { id: x.id, name, h: viewHash(view), created: finite(x.created) ? x.created : null };
  }
  function normViews(list) {
    const out = [], ids = new Set();
    for (const x of Array.isArray(list) ? list : []) {
      if (out.length >= VIEW_MAX) break;
      const v = normView(x, out.length);
      if (!v || ids.has(v.id)) continue;
      ids.add(v.id); out.push(v);
    }
    return out;
  }
  function parseViews(raw) {
    try {
      const d = typeof raw === 'string' ? JSON.parse(raw) : null;
      return d && typeof d === 'object' && d.v === 1 && Array.isArray(d.views) ? normViews(d.views) : [];
    } catch { return []; }
  }
  const saveViews = list => JSON.stringify({ v: 1, views: normViews(list) });

  // Punto 71: pannello trascinabile a tre altezze (telefono) con l'elenco delle navi in quest'area (test in
  // test/pannello-logica.test.js). Altezze in px del pannello: [chiuso, metà, aperto], sempre crescenti e intere; chiuso
  // = peek ma mai sotto 56 (maniglia da 44 px più il bordo), metà = metà dello schermo, aperto = fino a 8 px sotto
  // l'header (headerBottom: fondo dell'header dalla cima dello schermo). Su schermi molto bassi metà e aperto restano
  // almeno 1 e 2 px sopra il chiuso.
  function sheetStops(viewportH, headerBottom, { peek = 72 } = {}) {
    const vh = finite(viewportH) ? viewportH : 0, top = finite(headerBottom) ? headerBottom : 0;
    const closed = Math.max(56, Math.round(finite(peek) ? peek : 72));
    const open = Math.max(closed + 2, Math.round(vh - top - 8));
    const half = Math.min(open - 1, Math.max(closed + 1, Math.round(vh * 0.5)));
    return [closed, half, open];
  }
  // Indice dell'altezza a cui si ferma il pannello lasciato a h px con velocità v (px/ms, positiva = cresce): la più vicina
  // a h (a parità la più bassa), o quella più vicina a dove arriverebbe in 200 ms, ma al massimo una più in là
  function snapStop(h, v, stops) {
    const nearest = x => stops.reduce((best, s, i) => (Math.abs(s - x) < Math.abs(stops[best] - x) ? i : best), 0);
    const base = nearest(h), target = nearest(h + (finite(v) ? v : 0) * 200);
    return Math.max(base - 1, Math.min(base + 1, target));
  }
  // Righe dell'elenco: items = [{ mmsi, name, sog, ts, type }] (type = etichetta del tipo), sort 'name' (alfabetico
  // italiano, maiuscole e accenti come le lettere, numeri in ordine numerico; senza nome in fondo), 'speed' (decrescente,
  // sconosciuta o non valida in fondo), 'age' (ultimo segnale più recente prima, orario mancante in fondo: toMs) o 'type'
  // (etichetta, poi nome; senza tipo in fondo); a parità MMSI crescente. Al massimo limit righe, senza ordinare tutto:
  // con l'elenco pieno basta un confronto con l'ultima (come insertTop). more = quante restano fuori.
  const collator = typeof Intl === 'object' && Intl.Collator ? new Intl.Collator('it', { sensitivity: 'base', numeric: true }) : null;
  const textCmp = (a, b) => {
    const ea = typeof a !== 'string' || !a.trim(), eb = typeof b !== 'string' || !b.trim();
    if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
    return collator ? collator.compare(a, b) : a < b ? -1 : a > b ? 1 : 0;
  };
  const LIST_CMP = {
    name: (a, b) => textCmp(a.name, b.name),
    speed: (a, b) => { const va = validSog(a.sog), vb = validSog(b.sog); return va && vb ? b.sog - a.sog : va === vb ? 0 : va ? -1 : 1; },
    age: (a, b) => { const ta = toMs(a.ts), tb = toMs(b.ts); return ta === tb ? 0 : ta > tb ? -1 : 1; },
    type: (a, b) => textCmp(a.type, b.type) || textCmp(a.name, b.name),
  };
  function listRows(items, sort, limit = 100) {
    // Object.hasOwn: un nome di Object.prototype ('constructor', 'hasOwnProperty'…) è un ordinamento sconosciuto
    const by = Object.hasOwn(LIST_CMP, sort) ? LIST_CMP[sort] : LIST_CMP.name, max = Math.max(0, limit);
    const cmp = (a, b) => by(a, b) || (a.mmsi < b.mmsi ? -1 : a.mmsi > b.mmsi ? 1 : 0);
    const list = Array.isArray(items) ? items : [], rows = [];
    for (const x of list) {
      let k = rows.length;
      if (k >= max) {
        if (!max || cmp(x, rows[max - 1]) >= 0) continue;
        k = max - 1;
      }
      while (k > 0 && cmp(x, rows[k - 1]) < 0) { rows[k] = rows[k - 1]; k--; }
      rows[k] = x;
    }
    return { rows, more: list.length - rows.length };
  }
  // Spostamento minimo { dx, dy } (px interi, per map.panBy: il punto finisce in pt − d) perché pt (punto del contenitore
  // della mappa) resti a margin px dai bordi, sotto l'header (headerBottom), sopra il pannello alto sheetH (telefono: la
  // cima più alta fra pannello, legenda e attribuzione) e a sinistra di quello che copre la destra della mappa per
  // rightInset px (computer: scheda o elenco). Se non c'è spazio, la nave va a metà di quello che resta. Dati non validi:
  // nessuno spostamento.
  function panToKeepVisible(pt, size, sheetH, headerBottom, margin = 24, rightInset = 0) {
    if (!pt || !size || ![pt.x, pt.y, size.x, size.y].every(finite)) return { dx: 0, dy: 0 };
    const sh = finite(sheetH) ? sheetH : 0, top = finite(headerBottom) ? headerBottom : 0, right = finite(rightInset) ? rightInset : 0;
    const axis = (v, lo, hi) => (lo > hi ? v - (lo + hi) / 2 : v < lo ? v - lo : v > hi ? v - hi : 0);
    const dx = Math.round(axis(pt.x, margin, size.x - right - margin)), dy = Math.round(axis(pt.y, top + margin, size.y - sh - margin));
    return { dx: dx || 0, dy: dy || 0 };
  }

  // Punto 25: link condivisibili, ?mmsi=…&segui=1#lat,lon,zoom (test in test/link-logica.test.js). Vista: tre numeri
  // decimali senza esponente (zoom senza segno); latitudine oltre ±90 = vista non valida, altrimenti portata entro
  // ±LINK_MAX_LAT (il limite della proiezione di Leaflet); longitudine normalizzata in [−180, 180); zoom arrotondato fra
  // 1 e 18. MMSI da 1 a 9 cifre, maggiore di 0 (il primo, se ripetuto); segui=1 vale solo con un MMSI valido.
  const LINK_MAX_LAT = 85.0511;
  // al più 4 cifre intere e 10 decimali (zoom 2 intere): un numero lungo (es. 400 cifre → Infinity) non arriva a Number()
  const LINK_NUM = /^-?\d{1,4}(\.\d{1,10})?$/, LINK_ZOOM = /^\d{1,2}(\.\d{1,10})?$/;
  const linkView = (lat, lon, zoom) => ({ lat: Math.max(-LINK_MAX_LAT, Math.min(LINK_MAX_LAT, lat)), lon: normLon(lon),
    zoom: Math.max(1, Math.min(18, Math.round(zoom))) });
  function queryParam(search, name) {
    for (const part of search.replace(/^\?/, '').split('&')) {
      const i = part.indexOf('='), k = i < 0 ? part : part.slice(0, i);
      if (k !== name) continue;
      try { return decodeURIComponent((i < 0 ? '' : part.slice(i + 1)).replace(/\+/g, ' ')); } catch { return null; }
    }
    return null;
  }
  function parseLink(search, hash) {
    const s = typeof search === 'string' ? search : '', h = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
    const parts = h.split(','), id = queryParam(s, 'mmsi');
    let view = null;
    if (parts.length === 3 && LINK_NUM.test(parts[0]) && LINK_NUM.test(parts[1]) && LINK_ZOOM.test(parts[2])) {
      const [lat, lon, zoom] = parts.map(Number);
      if ([lat, lon, zoom].every(finite) && Math.abs(lat) <= 90) {
        const v = linkView(lat, lon, zoom);
        if ([v.lat, v.lon, v.zoom].every(finite)) view = v;
      }
    }
    const mmsi = id != null && /^\d{1,9}$/.test(id) && Number(id) > 0 ? Number(id) : null;
    const link = { view, mmsi, follow: mmsi != null && queryParam(s, 'segui') === '1' };
    // lotto C (media-3, punto 73): tipi e movimento del filtro, solo se validi (link di prima: lo stesso oggetto)
    const types = linkTypes(queryParam(s, 'tipi')), mv = queryParam(s, 'moto');
    if (types) link.types = types;
    if (mv === '0' || mv === '1') link.moving = mv === '1';
    return link;
  }
  // '#lat,lon,zoom' con le cifre che servono allo zoom (2 fino a 3, 3 fino a 7, 4 fino a 11, poi 5), senza zeri in coda
  // né «-0»; '' se la vista non è valida
  function viewHash(view) {
    if (!view || ![view.lat, view.lon, view.zoom].every(finite)) return '';
    const v = linkView(view.lat, view.lon, view.zoom), d = v.zoom <= 3 ? 2 : v.zoom <= 7 ? 3 : v.zoom <= 11 ? 4 : 5;
    const fmt = x => x.toFixed(d).replace(/\.?0+$/, '').replace(/^-0$/, '0');
    return `#${fmt(v.lat)},${fmt(v.lon)},${v.zoom}`;
  }
  const validLinkMmsi = m => Number.isInteger(m) && m > 0 && m <= 999999999;
  // Link della pagina: base (percorso o indirizzo intero) + ?mmsi=…[&segui=1][&tipi=…][&moto=0|1] + #vista, solo le parti
  // valide, in quest'ordine; '?' solo con almeno un parametro. types: chiavi di TYPES (alias accettati, scritte nell'ordine
  // di TYPES; tutte o nessuna = niente); moving: true/false (lotto C, media-3, punto 73)
  function linkUrl(base, { view = null, mmsi = null, follow = false, types = null, moving = null } = {}) {
    const parts = [];
    if (validLinkMmsi(mmsi)) parts.push(`mmsi=${mmsi}`, ...(follow ? ['segui=1'] : []));
    const t = Array.isArray(types) ? linkTypes(types.join(',')) : null;
    if (t) parts.push('tipi=' + t.join(','));
    if (moving === true || moving === false) parts.push('moto=' + (moving ? 1 : 0));
    return (typeof base === 'string' ? base : '') + (parts.length ? '?' + parts.join('&') : '') + viewHash(view);
  }

  // Punto 24: «Segui». Spostamento { dx, dy } (px interi, per map.panBy) che riporta la nave pt al centro dell'area libera
  // free = { left, top, right, bottom } (punti del contenitore della mappa, senza header, pannello o scheda), solo se è
  // uscita dalla zona centrale: il rettangolo rientrato di margin × larghezza (e altezza) per lato. margin 0,5 = la nave si
  // centra sempre. Area libera più stretta o più bassa di 2 × min px (44: un bersaglio per lato; es. pannello aperto fin
  // sotto l'header, area negativa): nessuno spostamento, che a ogni scelta porterebbe la nave dove non si vede. Dati non
  // validi: 0.
  function followPan(pt, free, { margin = 0.25, min = 44 } = {}) {
    if (!pt || !free || ![pt.x, pt.y, free.left, free.top, free.right, free.bottom].every(finite)) return { dx: 0, dy: 0 };
    const side = finite(min) ? Math.max(0, min) : 44;
    if (free.right - free.left < 2 * side || free.bottom - free.top < 2 * side) return { dx: 0, dy: 0 };
    const k = finite(margin) ? Math.max(0, Math.min(0.5, margin)) : 0.25;
    const inside = (v, a, b) => { const w = b - a, lo = a + w * k, hi = b - w * k; return lo <= hi && v >= lo && v <= hi; };
    if (inside(pt.x, free.left, free.right) && inside(pt.y, free.top, free.bottom)) return { dx: 0, dy: 0 };
    const dx = Math.round(pt.x - (free.left + free.right) / 2), dy = Math.round(pt.y - (free.top + free.bottom) / 2);
    return { dx: dx || 0, dy: dy || 0 };
  }

  // Lotto C (media-3, punti 73, 74): filtri rapidi. Test in test/nastro-logica.test.js, test/link-logica.test.js e
  // test/pannello-filtri-logica.test.js; la pagina in test/pagina-nastro.test.js e test/pagina-filtri-pannello.test.js.
  // Tipi del link (tipi=…): chiavi di TYPES come in parseFilter (alias service, sconosciute scartate); nessuna o tutte = null
  function linkTypes(text) { return text == null ? null : keysOf(legacyTypes(text), TYPES, TYPE_ALIASES); }
  // Filtro → parametri di parseFilter (stringhe), da modificare e rileggere (come queryOf della pagina)
  const filterQuery = f => ({ types: f?.types?.join(',') ?? '', status: f?.status?.join(',') ?? '', minSog: f?.minSog ?? '',
    maxSog: f?.maxSog ?? '', seen: f?.seen ?? '', moving: f?.moving == null ? '' : f.moving ? '1' : '0', hazard: f?.hazard ? '1' : '' });
  // Punto 73: pillole del nastro nell'header. «Tutte» = tipi liberi, una pillola per tipo (chiavi di TYPES), «Ferme» =
  // moving=0. Nomi corti per il nastro (la legenda tiene quelli lunghi di TYPES); icone solo decorative (aria-hidden).
  const RIBBON = Object.freeze([
    { key: 'all', label: 'Tutte', icon: '' }, { key: 'cargo', label: 'Cargo', icon: '🚢' },
    { key: 'tanker', label: 'Cisterne', icon: '🛢️' }, { key: 'passenger', label: 'Passeggeri', icon: '⛴️' },
    { key: 'fishing', label: 'Pesca', icon: '🎣' }, { key: 'pleasure', label: 'Diporto', icon: '⛵' },
    { key: 'tug', label: 'Rimorchiatori', icon: '⚓' }, { key: 'highspeed', label: 'Veloci', icon: '🚤' },
    { key: 'authority', label: 'Soccorso e autorità', icon: '🛟' }, { key: 'other', label: 'Altro', icon: '' },
    { key: 'still', label: 'Ferme', icon: '⏸' },
  ].map(Object.freeze));
  // Pillole premute per il filtro f: «Tutte» senza vincolo sui tipi, la pillola del tipo se ce n'è uno solo, nessuna con
  // più tipi o nessun tipo acceso (noTypes); «Ferme» con moving=0, insieme al tipo
  function ribbonState(f, { noTypes = false } = {}) {
    const out = [];
    if (!noTypes) { if (!f?.types) out.push('all'); else if (f.types.length === 1) out.push(f.types[0]); }
    if (f?.moving === false) out.push('still');
    return out;
  }
  // Pillola key premuta → { q, none } per la pagina: setFilter(parseFilter(q), none). Un tipo: types con solo quella
  // chiave (gli altri criteri restano); di nuovo sulla stessa o «Tutte»: tipi liberi; «Ferme»: moving=0 acceso/spento,
  // tipi come sono. Chiave sconosciuta: filtro com'è.
  function ribbonApply(key, f, { noTypes = false, noStatus = false } = {}) {
    const q = filterQuery(f), none = { types: !!noTypes, status: !!noStatus };
    if (key === 'still') q.moving = f?.moving === false ? '' : '0';
    else if (key === 'all' || (TYPES.some(t => t.key === key) && ribbonState(f, { noTypes }).includes(key))) { q.types = ''; none.types = false; }
    else if (TYPES.some(t => t.key === key)) { q.types = key; none.types = false; }
    return { q, none };
  }

  // Punto 74: pannello dei filtri con il conteggio. filterWithin(a, b): ogni nave che passa a passa anche b (null = nessun
  // vincolo): tipi e stati di a dentro quelli di b, minimo di a ≥ quello di b, massimo ≤, «ricevute negli ultimi» ≤,
  // movimento uguale o libero in b, carichi pericolosi di b ⇒ di a.
  const within = (a, b) => b == null || (a != null && a.every(k => b.includes(k)));
  function filterWithin(a, b) {
    if (!b) return true;
    if (!a) return false;
    return within(a.types, b.types) && within(a.status, b.status)
      && (b.minSog == null || (a.minSog != null && a.minSog >= b.minSog))
      && (b.maxSog == null || (a.maxSog != null && a.maxSog <= b.maxSog))
      && (b.seen == null || (a.seen != null && a.seen <= b.seen))
      && (b.moving == null || a.moving === b.moving) && (!b.hazard || !!a.hazard);
  }
  // Navi che la bozza mostrerebbe fra quelle in mappa: items = [{ p: { sog, navStat, ts }, v: { shipType }, selected }]
  // (la selezionata conta sempre). Le navi in mappa sono già filtrate col filtro applicato (anche dal server): il numero è
  // esatto (exact) se la bozza è uguale o più stretta (filterWithin), o se non mostra niente (nessun tipo o nessuno stato
  // acceso); altrimenti è un minimo. draftNone/appliedNone: { types, status } = nessuno acceso.
  // Integrazione con il lotto B: draftNone.fav / appliedNone.fav = «Solo le mie navi» (solo della pagina); con la bozza
  // accesa contano solo le preferite (it.fav), che arrivano sempre con include=: esatto se la bozza è dentro il filtro
  // applicato, e sempre con favCount === 0 (nessuna preferita: 0); acceso solo nel filtro applicato → almeno.
  function previewCount({ items = [], draft = null, draftNone = {}, applied = null, appliedNone = {}, favCount = null, now = 0 } = {}) {
    const nothing = !!(draftNone?.types || draftNone?.status), favD = !!draftNone?.fav, favA = !!appliedNone?.fav;
    let n = 0;
    for (const it of items || []) if (it?.selected || (!nothing && (!favD || it?.fav) && passesFilter(it?.p || {}, it?.v, draft, now))) n++;
    const exact = nothing || (favD && favCount === 0)
      || (!(appliedNone?.types || appliedNone?.status) && (!favA || favD) && filterWithin(draft, applied));
    return { n, exact };
  }
  // 1240 → '1.240' (punto delle migliaia; senza Intl, uguale ovunque); non valido o negativo → '0'
  const formatCount = n => (Number.isFinite(n) && n > 0 ? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '0');
  // Testo del pulsante che applica la bozza
  function showLabel(n, exact) {
    if (!(n > 0)) return exact ? 'Nessuna nave con questi filtri' : 'Mostra le navi con questi filtri';
    return `Mostra ${exact ? '' : 'almeno '}${formatCount(n)} ${n === 1 ? 'nave' : 'navi'}`;
  }
  // Punto 74: filtri attivi sotto il nastro, un pulsante per criterio [{ key, label }] nell'ordine del filtro; none =
  // { types, status } nessuno acceso
  const kn1 = x => String(x).replace('.', ',');
  const listLabel = (keys, table, plural) => keys.length === 1 ? table.find(t => t.key === keys[0])?.label || keys[0]
    : keys.length === 2 && plural === 'tipi' ? keys.map(k => table.find(t => t.key === k)?.label || k).join(', ') : `${keys.length} ${plural}`;
  function activeChips(f, none = {}) {
    const out = [];
    if (none?.fav) out.push({ key: 'fav', label: 'Solo le mie navi' });   // integrazione con il lotto B
    if (none?.types) out.push({ key: 'types', label: 'Nessun tipo' });
    else if (f?.types) out.push({ key: 'types', label: listLabel(f.types, RIBBON, 'tipi') });   // nomi del nastro
    if (none?.status) out.push({ key: 'status', label: 'Nessuno stato' });
    else if (f?.status) out.push({ key: 'status', label: listLabel(f.status, NAV_GROUPS, 'stati') });
    if (f?.minSog != null || f?.maxSog != null) out.push({ key: 'sog', label: f.minSog != null && f.maxSog != null
      ? `Da ${kn1(f.minSog)} a ${kn1(f.maxSog)} kn` : f.minSog != null ? `Da ${kn1(f.minSog)} kn` : `Fino a ${kn1(f.maxSog)} kn` });
    if (f?.seen != null) out.push({ key: 'seen', label: f.seen < 60 ? `Ultimi ${kn1(f.seen)} min` : f.seen === 60 ? 'Ultima ora'
      : `Ultime ${kn1(roundTo(f.seen / 60, 100))} h` });
    if (f?.moving != null) out.push({ key: 'moving', label: f.moving ? 'In moto' : 'Ferme' });
    if (f?.hazard) out.push({ key: 'hazard', label: 'Carichi pericolosi' });
    return out;
  }
  // Il filtro senza il criterio key di activeChips → { q, none } per setFilter(parseFilter(q), none)
  function withoutChip(f, none = {}, key) {
    const q = filterQuery(f), n = { types: !!none?.types, status: !!none?.status };
    if (key === 'types') { q.types = ''; n.types = false; }
    else if (key === 'status') { q.status = ''; n.status = false; }
    else if (key === 'sog') q.minSog = q.maxSog = '';
    else if (key === 'seen' || key === 'moving' || key === 'hazard') q[key] = '';
    // «Solo le mie navi» (lotto B): none.fav solo se c'era (setFilter senza none.fav la lascia com'è)
    if (none && 'fav' in none) n.fav = key === 'fav' ? false : !!none.fav;
    return { q, none: n };
  }

  // Lotto C (media-4, punti 30, 60, 77): etichette con i nomi delle navi, disegnate da ShipMarker nel canvas delle navi.
  // Qui solo il calcolo (test in test/etichette-logica.test.js): dimensione stimata senza misurare il testo (righe × lineH
  // + 4, caratteri della riga più lunga, al più maxChars, × charW + 2 × pad), rettangolo accanto al simbolo e declutter:
  // le etichette in ordine di importanza, ognuna al primo posto libero da etichette già messe e da simboli di altre navi.
  // Coordinate in px dello schermo (contenitore della mappa). Colori: testo e testo della selezionata ≥ 4,5:1 sull'alone.
  // charW 7,2 (revisione 4: i nomi AIS sono tutti maiuscoli, ≈ 7-7,5 px a 11 px): la pagina la usa solo la prima volta,
  // prima di aver misurato il testo (measureText quando crea l'immagine dell'etichetta), poi la larghezza vera.
  // near: sotto zoomRequired (solo «sempre visibili») gli ostacoli sono le navi entro near px da loro (revisione 6)
  const LABEL = { zoomOptional: 13, zoomRequired: 12, zoomAlways: 8, charW: 7.2, lineH: 13, pad: 3, gap: 3, maxChars: 24,
    cell: { w: 80, h: 20 }, pairwiseMax: 200, maxItems: 1500, margin: 1, font: 11, halo: '#0b1118', haloW: 3,
    text: '#e6edf3', selText: '#ffc83d', near: 300 };
  const chars = s => [...String(s ?? '')].length;
  // una riga al più maxChars caratteri (codepoint): oltre, tagliata con «…»
  const labelLine = s => { const a = [...String(s ?? '')]; return a.length > LABEL.maxChars ? a.slice(0, LABEL.maxChars - 1).join('') + '…' : a.join(''); };
  function estimateLabelSize(lines) {
    if (!Array.isArray(lines) || !lines.length) return { w: 0, h: 0 };
    const n = Math.min(LABEL.maxChars, Math.max(...lines.map(chars)));
    return { w: Math.ceil(n * LABEL.charW + 2 * LABEL.pad), h: lines.length * LABEL.lineH + 4 };
  }
  // Rettangolo { x, y, w, h } dell'etichetta in posizione pos ('tr', 'tl', 'bl', 'br': in alto/basso a destra/sinistra)
  // accanto al simbolo anchor = { x, y, r } (centro e raggio in px): l'angolo vicino al simbolo sulla diagonale, fuori
  // dal cerchio di raggio r più gap
  function labelRect(pos, anchor, size) {
    const d = (finite(anchor?.r) ? anchor.r : 0) * Math.SQRT1_2 + LABEL.gap, w = size?.w || 0, h = size?.h || 0;
    const right = pos === 'tr' || pos === 'br', top = pos === 'tr' || pos === 'tl';
    return { x: right ? anchor.x + d : anchor.x - d - w, y: top ? anchor.y - d - h : anchor.y + d, w, h };
  }
  // due rettangoli si sovrappongono (o stanno a meno di margin px): bordo contro bordo no
  const rectsOverlap = (a, b, margin = 0) =>
    a.x < b.x + b.w + margin && b.x < a.x + a.w + margin && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin;
  // Declutter: items = [{ mmsi, x, y, r, size: { w, h }, score, cls, candidates }] (centro e raggio del simbolo,
  // dimensione dell'etichetta, classe del punto 77, posizioni da provare in ordine; senza, 'tr'); obstacles = [{ x, y, w,
  // h, mmsi }] (simboli: quello della stessa nave non conta per la sua etichetta). Punto 77: prima le «sempre visibili»
  // ('always'), poi le obbligatorie ('required'), poi le facoltative ('optional', anche senza cls); dentro la classe per
  // score decrescente poi MMSI crescente; con zoom solo le classi che a quello zoom si mostrano (LABEL.zoomAlways,
  // zoomRequired, zoomOptional). Ogni etichetta va nella prima posizione che non tocca (margin) etichette già messe né
  // simboli di altre navi; se nessuna è libera resta nascosta, salvo le «sempre visibili» che vanno comunque al primo
  // candidato (e possono sovrapporsi fra loro). Navi una sopra l'altra (il simbolo tocca quello di una nave che ha già
  // il nome): nessun nome, salvo le «sempre visibili» (due nomi uguali attorno allo stesso punto non dicono di chi sono).
  // strategy 'pairs' (ogni rettangolo contro tutti), 'grid' (indice a celle di
  // LABEL.cell) o 'auto' (a coppie fino a pairwiseMax fra etichette e ostacoli): stesso risultato. Al più maxItems
  // etichette candidate. prev = Map mmsi → posizione del calcolo prima (revisione 2): se è fra i candidati e ancora
  // libera si prova per prima, così un vicino spostato di 1 px non fa saltare le etichette a ogni calcolo.
  // → Map mmsi → { pos, rect, z } (z = ordine di disegno, tutti diversi: le «sempre visibili» per ultime, sopra le altre,
  // e fra loro la più importante più in alto, quindi la selezionata in cima). Mai eccezioni.
  const LABEL_RANK = { always: 0, required: 1, optional: 2 };
  const rankOf = it => LABEL_RANK[it.cls] ?? 2;
  const zoomOf = r => [LABEL.zoomAlways, LABEL.zoomRequired, LABEL.zoomOptional][r];
  function declutter(items, { obstacles = [], strategy = 'auto', zoom, prev } = {}) {
    const out = new Map(), before = prev instanceof Map ? prev : null;
    const ok = it => it && Number.isFinite(it.x) && Number.isFinite(it.y) && it.size?.w > 0 && it.size?.h > 0
      && (!Number.isFinite(zoom) || zoom >= zoomOf(rankOf(it)));
    const list = (Array.isArray(items) ? items.filter(ok) : [])
      .sort((a, b) => rankOf(a) - rankOf(b) || (b.score || 0) - (a.score || 0) || a.mmsi - b.mmsi).slice(0, LABEL.maxItems);
    const obs = (Array.isArray(obstacles) ? obstacles : []).filter(o => o && [o.x, o.y, o.w, o.h].every(Number.isFinite));
    const m = LABEL.margin, grid = strategy === 'grid' || (strategy === 'auto' && list.length + obs.length > LABEL.pairwiseMax);
    // indice di rettangoli: un elenco (a coppie) o celle di LABEL.cell (griglia); hits(r, bad) = qualcuno vicino a r per
    // cui bad è vero (la griglia guarda solo le celle che r, allargato del margine, tocca: stesso risultato)
    const CW = LABEL.cell.w, CH = LABEL.cell.h;
    const span = r => [Math.floor((r.x - m) / CW), Math.floor((r.y - m) / CH), Math.floor((r.x + r.w + m) / CW), Math.floor((r.y + r.h + m) / CH)];
    function index() {
      const all = [], cells = new Map();
      return {
        add(r) {
          if (!grid) return void all.push(r);
          const [x0, y0, x1, y1] = span(r);
          for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
            const k = cx * 65536 + cy;   // celle in un numero (schermi ben sotto 65.536 × 80 px)
            const c = cells.get(k);
            if (c) c.push(r); else cells.set(k, [r]);
          }
        },
        hits(r, bad) {
          if (!grid) return all.some(bad);
          const [x0, y0, x1, y1] = span(r);
          for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) if (cells.get(cx * 65536 + cy)?.some(bad)) return true;
          return false;
        },
      };
    }
    const taken = index();   // simboli (con mmsi) ed etichette già messe (senza)
    const named = index();   // simboli delle navi che hanno già il nome
    const symOf = new Map();
    for (const o of obs) {
      const r = { x: o.x, y: o.y, w: o.w, h: o.h, mmsi: o.mmsi, sym: true };
      taken.add(r);
      if (o.mmsi != null && !symOf.has(o.mmsi)) symOf.set(o.mmsi, r);
    }
    const always = list.filter(it => rankOf(it) === 0).length;
    // le altre da always a list.length - 1; le «sempre visibili» (elaborate per prime, dalla più importante) da
    // list.length + always - 1 in giù: la più importante, la selezionata, ha lo z più alto (revisione 1)
    let z = always, za = list.length + always - 1;
    for (const it of list) {
      const cand = Array.isArray(it.candidates) && it.candidates.length ? it.candidates : ['tr'], keep = rankOf(it) === 0;
      const sym = symOf.get(it.mmsi);
      // navi una sopra l'altra (simboli che si toccano): un solo nome, di quella che viene prima; le «sempre» comunque
      if (!keep && sym && named.hits(sym, o => rectsOverlap(sym, o))) continue;
      const p0 = before?.get(it.mmsi), order = p0 != null && p0 !== cand[0] && cand.includes(p0) ? [p0, ...cand.filter(p => p !== p0)] : cand;
      let pos = order.find(p => { const r = labelRect(p, it, it.size); return !taken.hits(r, o => o.mmsi !== it.mmsi && rectsOverlap(r, o, o.sym ? 0 : m)); });
      if (pos == null && keep) pos = cand[0];   // sempre visibile: al primo candidato anche se occupato
      if (pos == null) continue;
      const rect = labelRect(pos, it, it.size);
      taken.add(rect);   // un'etichetta occupa il posto per tutte le navi (mmsi assente)
      if (sym) named.add(sym);
      out.set(it.mmsi, { pos, rect, z: keep ? za-- : z++ });
    }
    return out;
  }
  // Punto 77: classe dell'etichetta. Sempre visibile = selezionata e mie navi (da zoom 8); obbligatoria = navi importanti
  // per il punto 4 (lunghezza ≥ 120 m, o passeggeri 60-69 in moto) da zoom 12; facoltativa = le altre da zoom 13
  function labelClass(s) {
    if (s?.selected || s?.fav) return 'always';
    if ((finite(s?.length) && s.length >= 120) || (s?.shipType >= 60 && s?.shipType <= 69 && s?.moving)) return 'required';
    return 'optional';
  }
  // Punteggio dentro la classe: come animPriority (tipo, lunghezza, età; selezionata + 1000) più 1 se in moto
  const labelScore = (p, v, now, selected = false) => animPriority(p || {}, v, selected, now) + (moving(p || {}) ? 1 : 0);
  // Punto 60 (come ShipXplorer): l'etichetta dalla parte opposta alla rotta, rotta 0-90° in basso a sinistra, 90-180° in
  // alto a sinistra, 180-270° in alto a destra, 270-360° in basso a destra; poi le altre tre a giro nell'ordine
  // bl → tl → tr → br. Rotta non valida (360 = n.d.): la prua (validHeading); senza nemmeno quella da 'tr'.
  // Nave ferma (still, cioè isStill; revisione 2): la rotta di una nave ormeggiata è rumore (85° → 95° → 80°: l'etichetta
  // salterebbe a ogni report), quindi solo la prua, altrimenti 'tr' fisso.
  const LABEL_POS = ['bl', 'tl', 'tr', 'br'];
  function labelCandidates(cog, heading, still = false) {
    const dir = !still && typeof cog === 'number' && cog >= 0 && cog < 360 ? cog : validHeading(heading);
    const first = dir == null ? 2 : Math.floor(dir / 90);
    return LABEL_POS.map((_, i) => LABEL_POS[(first + i) % 4]);
  }
  // Righe a scelta (punto 60), sempre in quest'ordine; il nome c'è sempre
  const LABEL_FIELDS = [{ key: 'name', label: 'Nome' }, { key: 'speed', label: 'Velocità' }, { key: 'dest', label: 'Destinazione' },
    { key: 'age', label: 'Età del segnale' }, { key: 'mmsi', label: 'MMSI' }, { key: 'imo', label: 'IMO' }, { key: 'dims', label: 'Dimensioni' }];
  // Righe dell'etichetta di una nave s = { mmsi, name, fav (favLabel delle mie navi), sog, destination, ts (ms), imo,
  // length, width, always } con i campi fields accesi: nome («⛵ Prova» per le mie navi), «12,3 kn», «→ GENOVA», «5 min
  // fa», «MMSI 247123450», «IMO 9074729», «150 × 22 m»; un campo senza dato è saltato. Senza nome nessuna etichetta ([]),
  // salvo le «sempre visibili» (always): «MMSI …». Ogni riga al più LABEL.maxChars caratteri.
  function labelLines(s, fields, now, units) {
    if (!s || typeof s !== 'object') return [];
    const on = new Set(Array.isArray(fields) ? fields : []), name = cleanText(s.fav) || cleanText(s.name);
    const first = name || (s.always && validMmsiNum(s.mmsi) ? `MMSI ${s.mmsi}` : null);
    if (!first) return [];
    const out = [first], dest = cleanText(s.destination), age = finite(s.ts) && finite(now) ? formatAge(Math.max(0, now - s.ts)) : null;
    const len = finite(s.length) && s.length > 0 ? Math.round(s.length) : null, wid = finite(s.width) && s.width > 0 ? Math.round(s.width) : null;
    for (const { key } of LABEL_FIELDS) {
      if (key === 'name' || !on.has(key)) continue;
      const line = key === 'speed' ? (validSog(s.sog) ? (units ? fmtSpeed(s.sog, units) : knots(s.sog)) : null)
        : key === 'dest' ? (dest ? '→ ' + dest : null)
        : key === 'age' ? age
        : key === 'mmsi' ? (validMmsiNum(s.mmsi) && first !== `MMSI ${s.mmsi}` ? `MMSI ${s.mmsi}` : null)
        : key === 'imo' ? (isIMO(s.imo) ? `IMO ${s.imo}` : null)
        : key === 'dims' ? (len ? (wid ? `${len} × ${wid} m` : `${len} m`) : null) : null;
      if (line) out.push(line);
    }
    return out.map(labelLine);
  }
  // localStorage['boatradar:etichette'] → { v: 1, on, fields } (il nome sempre e per primo, campi di LABEL_FIELDS senza
  // doppioni, nel loro ordine); niente di valido → accese con il solo nome. Mai eccezioni.
  function parseLabelPrefs(raw) {
    const def = { v: 1, on: true, fields: ['name'] };
    let v;
    try { v = JSON.parse(raw); } catch { return def; }
    if (!v || typeof v !== 'object' || Array.isArray(v) || v.v !== 1) return def;
    const want = new Set(Array.isArray(v.fields) ? v.fields.filter(k => typeof k === 'string') : []);
    return { v: 1, on: v.on !== false, fields: LABEL_FIELDS.map(f => f.key).filter(k => k === 'name' || want.has(k)) };
  }

  // Lotto C (gruppo 5, punti 57, 52, 50, 51): «Intorno» nella scheda della nave. Test in test/intorno-logica.test.js,
  // test/mari.test.js e test/pagina-intorno.test.js.
  // Formattatore di ripiego con la forma di unitFmt() del lotto B ({ speed, dist, coord }): nodi e miglia nautiche con la
  // virgola (sotto 0,1 NM metri interi, sotto 10 NM un decimale, poi interi), coordinate decimali.
  const NM = 1852;
  const C_FMT = Object.freeze({
    speed: kn => (finite(kn) ? knots(kn) : null),
    dist: m => (!finite(m) ? null : m < 0.1 * NM ? Math.round(m) + ' m' : m / NM < 9.95 ? oneDecimal(m / NM) + ' NM' : Math.round(m / NM) + ' NM'),
    coord: (lat, lon) => (finite(lat) && finite(lon)
      ? `${Math.abs(lat).toFixed(5).replace('.', ',')}° ${lat < 0 ? 'S' : 'N'} ${Math.abs(lon).toFixed(5).replace('.', ',')}° ${lon < 0 ? 'O' : 'E'}` : null),
  });
  const okLatLon = p => !!p && finite(p.lat) && finite(p.lon) && Math.abs(p.lat) <= 90;
  // Punto 57: distanza sulla sfera (m) e rilevamento vero iniziale da a verso b (0-360; le longitudini fanno la via corta,
  // anche attraverso ±180); null con coordinate non valide
  function distanceM(a, b) {
    if (!okLatLon(a) || !okLatLon(b)) return null;
    return havM(a.lat, a.lon, b.lat, b.lon);
  }
  function bearingDeg(a, b) {
    if (!okLatLon(a) || !okLatLon(b)) return null;
    const p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
    const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return ((Math.atan2(y, x) / RAD) % 360 + 360) % 360;
  }
  // Lato di un rilevamento rispetto al riferimento ref (prua o rotta, 0-360): entro 5° «prua», oltre 175° «poppa»,
  // altrimenti dritta (a destra) o sinistra con l'angolo intero. null se uno dei due non vale.
  function relativeSide(bearing, ref) {
    if (!finite(bearing) || !finite(ref) || ref < 0 || ref >= 360) return null;
    const diff = ((bearing - ref) % 360 + 540) % 360 - 180, deg = Math.round(Math.abs(diff));
    // confronto sull'angolo arrotondato, quello che si legge (revisione 6: 5,4° non diventa «a dritta 5°»)
    if (deg <= 5) return { side: 'prua', deg };
    if (deg > 175) return { side: 'poppa', deg };
    return { side: diff > 0 ? 'dritta' : 'sinistra', deg };
  }
  const sideWords = r => !r ? null : r.side === 'prua' || r.side === 'poppa' ? 'a ' + r.side : `a ${r.side} ${r.deg}°`;
  const COMPASS8_SIGLE = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const compassWords = b => (finite(b) ? COMPASS8_SIGLE[Math.round((((b % 360) + 360) % 360) / 45) % 8] : null);
  const bearingText = b => (finite(b) ? String(Math.round((((b % 360) + 360) % 360)) % 360).padStart(3, '0') + '°' : null);
  // Riga del lato di una vicina r ({ b, rel }): rispetto alla prua («a dritta 40°»), alla rotta (detto) o, senza nessuna
  // delle due, la direzione e il rilevamento vero («a NE, rilevamento 045°»)
  function nearWords(r, refKind) {
    if (r?.rel) return sideWords(r.rel) + (refKind === 'rotta' ? ' della rotta' : '');
    return finite(r?.b) ? `a ${compassWords(r.b)}, rilevamento ${bearingText(r.b)}` : null;
  }
  // Navi entro radiusM (5 NM) dal centro c = { mmsi, lat, lon, ref } fra quelle di list ({ mmsi, lat, lon }): riquadro in
  // gradi prima (longitudini dalla via corta), poi la distanza sulla sfera; la più vicina prima (a pari distanza l'MMSI),
  // al più max righe { mmsi, d, b, rel } (rel = lato rispetto a c.ref, null senza). Mai eccezioni.
  function nearShips(c, list, { radiusM = 5 * NM, max = 10 } = {}) {
    if (!okLatLon(c) || !Array.isArray(list)) return { total: 0, rows: [] };
    const dLat = radiusM / R_EARTH / RAD, cos = Math.cos(c.lat * RAD), dLon = cos > 1e-6 ? Math.min(180, dLat / cos) : 180;
    const found = [];
    for (const s of list) {
      if (!okLatLon(s) || s.mmsi === c.mmsi || Math.abs(s.lat - c.lat) > dLat) continue;
      if (Math.abs(((s.lon - c.lon) % 360 + 540) % 360 - 180) > dLon) continue;
      const d = havM(c.lat, c.lon, s.lat, s.lon);
      if (d <= radiusM) found.push({ s, mmsi: s.mmsi, d });
    }
    found.sort((a, b) => a.d - b.d || a.mmsi - b.mmsi);
    const ref = finite(c.ref) ? c.ref : null;
    const rows = found.slice(0, Math.max(0, max)).map(r => {
      const b = bearingDeg(c, r.s);
      return { mmsi: r.mmsi, d: r.d, b, rel: ref == null ? null : relativeSide(b, ref) };
    });
    return { total: found.length, rows };
  }
  // Il cerchio di raggio radiusM attorno a p sta tutto nel riquadro box { w, s, e, n } (gradi; w > e o lati oltre ±180
  // attraverso l'antimeridiano)? Per dire «solo le navi della zona caricata» quando la nave è sul bordo.
  function circleInBox(p, radiusM, box) {
    if (!okLatLon(p) || !box || ![box.w, box.s, box.e, box.n].every(finite)) return false;
    const dLat = radiusM / R_EARTH / RAD, cos = Math.cos(p.lat * RAD), dLon = cos > 1e-6 ? dLat / cos : 360;
    if (p.lat - dLat < box.s || p.lat + dLat > box.n) return false;
    const e = box.e < box.w ? box.e + 360 : box.e;
    return [p.lon, p.lon + 360, p.lon - 360].some(x => x - dLon >= box.w && x + dLon <= e);
  }

  // Punto 52: ora a bordo nel fuso nautico (dalla longitudine: segno × ⌊(|lon| + 7,5) / 15⌋, da −12 a +12; in porto l'ora
  // legale può essere diversa, per questo si dice sempre «fuso nautico») e ETA nell'ora del porto quando la destinazione è
  // un UN/LOCODE di un paese con un solo fuso (COUNTRY_TZ).
  function nauticalZone(lon) {
    if (!finite(lon) || Math.abs(lon) > 180) return null;
    const z = Math.sign(lon) * Math.floor((Math.abs(lon) + 7.5) / 15);
    return Math.max(-12, Math.min(12, z)) || 0;
  }
  const offsetText = h => (!finite(h) ? null : h === 0 ? 'UTC' : `UTC${h > 0 ? '+' : '−'}${Math.abs(h)}`);
  const hhmmUTC = t => { const d = new Date(t); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
  // «Ora a bordo 14:20 (UTC+1, fuso nautico)»
  function shipTimeWords(t, lon) {
    const z = nauticalZone(lon);
    if (z == null || !finite(t)) return null;
    return `Ora a bordo ${hhmmUTC(t + z * HOUR_MS)} (${offsetText(z)}, fuso nautico)`;
  }
  // 216 paesi con un solo fuso, da zone.tab di tzdata 2026f (pubblico dominio), generata da
  // tools/fusi-paesi.js: non modificare a mano
  const COUNTRY_TZ = Object.freeze({
    AD: 'Europe/Andorra', AE: 'Asia/Dubai', AF: 'Asia/Kabul', AG: 'America/Antigua', AI: 'America/Anguilla',
    AL: 'Europe/Tirane', AM: 'Asia/Yerevan', AO: 'Africa/Luanda', AS: 'Pacific/Pago_Pago', AT: 'Europe/Vienna',
    AW: 'America/Aruba', AX: 'Europe/Mariehamn', AZ: 'Asia/Baku', BA: 'Europe/Sarajevo', BB: 'America/Barbados',
    BD: 'Asia/Dhaka', BE: 'Europe/Brussels', BF: 'Africa/Ouagadougou', BG: 'Europe/Sofia', BH: 'Asia/Bahrain',
    BI: 'Africa/Bujumbura', BJ: 'Africa/Porto-Novo', BL: 'America/St_Barthelemy', BM: 'Atlantic/Bermuda',
    BN: 'Asia/Brunei', BO: 'America/La_Paz', BQ: 'America/Kralendijk', BS: 'America/Nassau', BT: 'Asia/Thimphu',
    BW: 'Africa/Gaborone', BY: 'Europe/Minsk', BZ: 'America/Belize', CC: 'Indian/Cocos', CF: 'Africa/Bangui',
    CG: 'Africa/Brazzaville', CH: 'Europe/Zurich', CI: 'Africa/Abidjan', CK: 'Pacific/Rarotonga', CM: 'Africa/Douala',
    CO: 'America/Bogota', CR: 'America/Costa_Rica', CU: 'America/Havana', CV: 'Atlantic/Cape_Verde',
    CW: 'America/Curacao', CX: 'Indian/Christmas', CZ: 'Europe/Prague', DJ: 'Africa/Djibouti', DK: 'Europe/Copenhagen',
    DM: 'America/Dominica', DO: 'America/Santo_Domingo', DZ: 'Africa/Algiers', EE: 'Europe/Tallinn', EG: 'Africa/Cairo',
    EH: 'Africa/El_Aaiun', ER: 'Africa/Asmara', ET: 'Africa/Addis_Ababa', FI: 'Europe/Helsinki', FJ: 'Pacific/Fiji',
    FK: 'Atlantic/Stanley', FO: 'Atlantic/Faroe', FR: 'Europe/Paris', GA: 'Africa/Libreville', GB: 'Europe/London',
    GD: 'America/Grenada', GE: 'Asia/Tbilisi', GF: 'America/Cayenne', GG: 'Europe/Guernsey', GH: 'Africa/Accra',
    GI: 'Europe/Gibraltar', GM: 'Africa/Banjul', GN: 'Africa/Conakry', GP: 'America/Guadeloupe', GQ: 'Africa/Malabo',
    GR: 'Europe/Athens', GS: 'Atlantic/South_Georgia', GT: 'America/Guatemala', GU: 'Pacific/Guam', GW: 'Africa/Bissau',
    GY: 'America/Guyana', HK: 'Asia/Hong_Kong', HN: 'America/Tegucigalpa', HR: 'Europe/Zagreb',
    HT: 'America/Port-au-Prince', HU: 'Europe/Budapest', IE: 'Europe/Dublin', IL: 'Asia/Jerusalem',
    IM: 'Europe/Isle_of_Man', IN: 'Asia/Kolkata', IO: 'Indian/Chagos', IQ: 'Asia/Baghdad', IR: 'Asia/Tehran',
    IS: 'Atlantic/Reykjavik', IT: 'Europe/Rome', JE: 'Europe/Jersey', JM: 'America/Jamaica', JO: 'Asia/Amman',
    JP: 'Asia/Tokyo', KE: 'Africa/Nairobi', KG: 'Asia/Bishkek', KH: 'Asia/Phnom_Penh', KM: 'Indian/Comoro',
    KN: 'America/St_Kitts', KP: 'Asia/Pyongyang', KR: 'Asia/Seoul', KW: 'Asia/Kuwait', KY: 'America/Cayman',
    LA: 'Asia/Vientiane', LB: 'Asia/Beirut', LC: 'America/St_Lucia', LI: 'Europe/Vaduz', LK: 'Asia/Colombo',
    LR: 'Africa/Monrovia', LS: 'Africa/Maseru', LT: 'Europe/Vilnius', LU: 'Europe/Luxembourg', LV: 'Europe/Riga',
    LY: 'Africa/Tripoli', MA: 'Africa/Casablanca', MC: 'Europe/Monaco', MD: 'Europe/Chisinau', ME: 'Europe/Podgorica',
    MF: 'America/Marigot', MG: 'Indian/Antananarivo', MK: 'Europe/Skopje', ML: 'Africa/Bamako', MM: 'Asia/Yangon',
    MO: 'Asia/Macau', MP: 'Pacific/Saipan', MQ: 'America/Martinique', MR: 'Africa/Nouakchott', MS: 'America/Montserrat',
    MT: 'Europe/Malta', MU: 'Indian/Mauritius', MV: 'Indian/Maldives', MW: 'Africa/Blantyre', MZ: 'Africa/Maputo',
    NA: 'Africa/Windhoek', NC: 'Pacific/Noumea', NE: 'Africa/Niamey', NF: 'Pacific/Norfolk', NG: 'Africa/Lagos',
    NI: 'America/Managua', NL: 'Europe/Amsterdam', NO: 'Europe/Oslo', NP: 'Asia/Kathmandu', NR: 'Pacific/Nauru',
    NU: 'Pacific/Niue', OM: 'Asia/Muscat', PA: 'America/Panama', PE: 'America/Lima', PH: 'Asia/Manila',
    PK: 'Asia/Karachi', PL: 'Europe/Warsaw', PM: 'America/Miquelon', PN: 'Pacific/Pitcairn', PR: 'America/Puerto_Rico',
    PW: 'Pacific/Palau', PY: 'America/Asuncion', QA: 'Asia/Qatar', RE: 'Indian/Reunion', RO: 'Europe/Bucharest',
    RS: 'Europe/Belgrade', RW: 'Africa/Kigali', SA: 'Asia/Riyadh', SB: 'Pacific/Guadalcanal', SC: 'Indian/Mahe',
    SD: 'Africa/Khartoum', SE: 'Europe/Stockholm', SG: 'Asia/Singapore', SH: 'Atlantic/St_Helena',
    SI: 'Europe/Ljubljana', SJ: 'Arctic/Longyearbyen', SK: 'Europe/Bratislava', SL: 'Africa/Freetown',
    SM: 'Europe/San_Marino', SN: 'Africa/Dakar', SO: 'Africa/Mogadishu', SR: 'America/Paramaribo', SS: 'Africa/Juba',
    ST: 'Africa/Sao_Tome', SV: 'America/El_Salvador', SX: 'America/Lower_Princes', SY: 'Asia/Damascus',
    SZ: 'Africa/Mbabane', TC: 'America/Grand_Turk', TD: 'Africa/Ndjamena', TF: 'Indian/Kerguelen', TG: 'Africa/Lome',
    TH: 'Asia/Bangkok', TJ: 'Asia/Dushanbe', TK: 'Pacific/Fakaofo', TL: 'Asia/Dili', TM: 'Asia/Ashgabat',
    TN: 'Africa/Tunis', TO: 'Pacific/Tongatapu', TR: 'Europe/Istanbul', TT: 'America/Port_of_Spain',
    TV: 'Pacific/Funafuti', TW: 'Asia/Taipei', TZ: 'Africa/Dar_es_Salaam', UG: 'Africa/Kampala',
    UY: 'America/Montevideo', VA: 'Europe/Vatican', VC: 'America/St_Vincent', VE: 'America/Caracas',
    VG: 'America/Tortola', VI: 'America/St_Thomas', VN: 'Asia/Ho_Chi_Minh', VU: 'Pacific/Efate', WF: 'Pacific/Wallis',
    WS: 'Pacific/Apia', YE: 'Asia/Aden', YT: 'Indian/Mayotte', ZA: 'Africa/Johannesburg', ZM: 'Africa/Lusaka',
    ZW: 'Africa/Harare',
  });
  // 61 parole di 5 lettere (porti di Natural Earth v5.1.2 e nomi comuni di tools/locode-parole.js) che
  // sembrerebbero un UN/LOCODE compatto: generato da tools/locode-parole.js, non modificare a mano
  const NOT_LOCODE = new Set([
    'ALGER', 'ASSAB', 'ATSEA', 'BAKAR', 'BANES', 'BEIRA', 'BELEM', 'BOWEN', 'CHIOS', 'COLON', 'COMOX', 'CORFU', 'COWES',
    'CRETE', 'DOVER', 'GAETA', 'GALLE', 'GASPE', 'GAVLE', 'GENOA', 'GIJON', 'KERCH', 'LAGOS', 'LAPAZ', 'LULEA', 'MALMO',
    'MALTA', 'MANTA', 'MOLDE', 'NADOR', 'NATAL', 'NAXOS', 'OMURA', 'PALMA', 'PARNU', 'PAROS', 'PEMBA', 'PERTH', 'PEVEK',
    'PLOCE', 'PRAIA', 'RONNE', 'SAMOS', 'SANYA', 'SINES', 'SINOP', 'SITKA', 'SLIGO', 'SOCHI', 'SOHAR', 'SOREL', 'STORD',
    'SYROS', 'TOKYO', 'VAASA', 'VADSO', 'VARDO', 'VARNA', 'VEJLE', 'VISBY', 'ZADAR',
  ]);
  // Destinazione dichiarata come UN/LOCODE di un paese con un solo fuso → { code, cc, zone, compact }, altrimenti null
  // (nomi liberi come «LIVORNO», paesi con più fusi come gli Stati Uniti: il punto 37 non c'è). «IT LIV» e «IT-LIV» si
  // leggono sempre come codici; la forma compatta «ITLIV» (compact: la pagina dice «se ITLIV è un codice UN/LOCODE») solo
  // se non è una parola di NOT_LOCODE (revisione 1: «CORFU» non è Colombia); NOT_LOCODE vale anche per «AT SEA».
  // Testo senza accenti (come tools/locode-parole.js: «corfù» = CORFU).
  function locodeZone(dest) {
    if (typeof dest !== 'string') return null;
    const m = /^([A-Z]{2})([ -]?)([A-Z2-9]{3})$/.exec(dest.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase());
    if (!m || NOT_LOCODE.has(m[1] + m[3])) return null;
    const zone = Object.hasOwn(COUNTRY_TZ, m[1]) ? COUNTRY_TZ[m[1]] : null;
    return zone ? { code: m[1] + m[3], cc: m[1], zone, compact: !m[2] } : null;
  }
  // Nome del paese in italiano (Intl.DisplayNames), o il codice
  function countryName(cc) {
    try { return new Intl.DisplayNames(['it'], { type: 'region' }).of(cc) || cc; } catch { return cc; }
  }
  // «ETA 15 lug 09:00 ora del porto ITLIV, Italia (UTC+2)»: ora del porto con l'ora legale (Intl); null senza ETA, senza
  // porto o se il browser non conosce il fuso
  function portTimeWords(etaMs, z) {
    if (!finite(etaMs) || !z?.zone) return null;
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: z.zone, day: 'numeric', month: 'numeric',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset' }).formatToParts(new Date(etaMs)).map(p => [p.type, p.value]));
      const off = String(parts.timeZoneName || '').replace(/^GMT/, 'UTC').replace('-', '−').replace(/^UTC[+−]?0?$/, 'UTC');
      const when = `ETA ${Number(parts.day)} ${MONTHS[Number(parts.month) - 1]} ${parts.hour}:${parts.minute}`;
      return z.compact ? `${when} ora del porto, se ${z.code} è un codice UN/LOCODE (${countryName(z.cc)}, ${off})`
        : `${when} ora del porto ${z.code}, ${countryName(z.cc)} (${off})`;
    } catch { return null; }
  }

  // Punto 50: in che mare e a parole, dai mari e porti di Natural Earth v5.1.2 (vendor/naturalearth/mari.json, generato
  // da tools/mari-ne.js: coordinate in centesimi di grado, anelli a differenze). decodeSeas → { seas, ports } con i mari
  // dal riquadro più piccolo (il più specifico: «mar Ligure» prima di «mar Mediterraneo») e gli anelli in coordinate
  // assolute (Int32Array); null se il file non è valido. Mai eccezioni.
  const SEA_RING_MAX = 200000;
  function decodeRing(r) {
    if (!Array.isArray(r) || r.length < 6 || r.length % 2 || r.length > SEA_RING_MAX) return null;
    const out = new Int32Array(r.length);
    for (let k = 0; k < r.length; k++) {
      if (!Number.isInteger(r[k]) || Math.abs(r[k]) > 72000) return null;
      out[k] = k < 2 ? r[k] : out[k - 2] + r[k];
    }
    return out;
  }
  function decodeSeas(json) {
    try {
      if (!json || json.v !== 1 || !Array.isArray(json.seas) || !Array.isArray(json.ports)) return null;
      const seas = [];
      for (const s of json.seas) {
        const n = cleanText(s?.n);
        if (!n || !Array.isArray(s.b) || s.b.length !== 4 || !s.b.every(Number.isInteger) || !Array.isArray(s.p)) return null;
        const polys = [];
        for (const poly of s.p) {
          const rings = Array.isArray(poly) ? poly.map(decodeRing) : [];
          if (!rings.length || rings.some(r => !r)) return null;
          let w = Infinity, so = Infinity, e = -Infinity, no = -Infinity;
          for (let k = 0; k < rings[0].length; k += 2) {
            w = Math.min(w, rings[0][k]); e = Math.max(e, rings[0][k]); so = Math.min(so, rings[0][k + 1]); no = Math.max(no, rings[0][k + 1]);
          }
          polys.push({ b: [w, so, e, no], rings });
        }
        const [w, so, e, no] = s.b;
        seas.push({ n, r: Number.isInteger(s.r) ? s.r : null, b: s.b, area: (e - w) * (no - so), polys });
      }
      seas.sort((a, b) => a.area - b.area);
      const ports = [];
      for (const p of json.ports) {
        const n = cleanText(Array.isArray(p) ? p[0] : null);
        if (n && Number.isInteger(p[1]) && Number.isInteger(p[2]) && Math.abs(p[1]) <= 18000 && Math.abs(p[2]) <= 9000)
          ports.push({ n, lon: p[1] / 100, lat: p[2] / 100 });
      }
      return { seas, ports };
    } catch { return null; }
  }
  // punto (x, y) dentro gli anelli (pari-dispari: l'esterno e i buchi)
  function inRings(rings, x, y) {
    let inside = false;
    for (const r of rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const yi = r[i + 1], yj = r[j + 1];
        if ((yi > y) !== (yj > y) && x < (r[j] - r[i]) * (y - yi) / (yj - yi) + r[i]) inside = !inside;
      }
    }
    return inside;
  }
  // Nome del mare del punto (il più specifico fra quelli che lo contengono), o null (a terra, in porto, fuori dai mari)
  function seaAt(lat, lon, data) {
    const seas = data?.seas;
    if (!Array.isArray(seas) || !finite(lat) || !finite(lon) || Math.abs(lat) > 90) return null;
    const x = normLon(lon) * 100, y = lat * 100;
    for (const s of seas) {
      if (x < s.b[0] || x > s.b[2] || y < s.b[1] || y > s.b[3]) continue;
      for (const p of s.polys) if (x >= p.b[0] && x <= p.b[2] && y >= p.b[1] && y <= p.b[3] && inRings(p.rings, x, y)) return s.n;
    }
    return null;
  }
  // Porto più vicino entro maxM: { n, d (m), b (rilevamento dal porto alla nave) }, o null
  function nearestPort(lat, lon, ports, maxM = 60 * NM) {
    if (!Array.isArray(ports) || !finite(lat) || !finite(lon)) return null;
    const dLat = maxM / R_EARTH / RAD;
    let best = null;
    for (const p of ports) {
      if (Math.abs(p.lat - lat) > dLat) continue;
      const d = havM(p.lat, p.lon, lat, lon);
      if (d <= maxM && (!best || d < best.d)) best = { n: p.n, d, lat: p.lat, lon: p.lon };
    }
    return best && { n: best.n, d: best.d, b: bearingDeg(best, { lat, lon }) };
  }
  // «mar Ligure · 8,0 NM a SO di Savona»; senza mare (in porto, in un canale, sotto costa fuori dai poligoni) «vicino a
  // Rotterdam» entro PORT_NEAR_M, oltre «19 NM a NE di Savona» (revisione 4); «oceano Atlantico» senza porti entro 60 NM;
  // null senza dati, senza posizione o lontano da tutto
  const PORT_NEAR_M = 5 * NM;
  function placeWords(lat, lon, data, fmt = C_FMT) {
    if (!data) return null;
    const sea = seaAt(lat, lon, data), port = nearestPort(lat, lon, data.ports);
    const from = port && `${fmt.dist(port.d)} a ${compassWords(port.b)} di ${port.n}`;
    if (sea && port) return `${sea} · ${from}`;
    if (port) return port.d <= PORT_NEAR_M ? `vicino a ${port.n}` : from;
    return sea;
  }

  // Punto 51: meteo e onde di Open-Meteo (API gratuita per uso non commerciale, senza chiave, dati CC BY 4.0), chiesti dal
  // browser per il centro della cella di WX_CELL gradi della nave: nessuna posizione esatta esce dalla pagina e le navi
  // vicine condividono la cache. wxCell → { key, lat, lon } (longitudini riportate in ±180, latitudine entro ±89,875).
  const WX_CELL = 0.25;
  function wxCell(lat, lon) {
    if (!finite(lat) || !finite(lon) || Math.abs(lat) > 90) return null;
    const i = Math.min(Math.floor(lat / WX_CELL), Math.round(90 / WX_CELL) - 1), j = Math.floor(normLon(lon) / WX_CELL);
    return { key: `${i}:${j}`, lat: (i + 0.5) * WX_CELL, lon: (j + 0.5) * WX_CELL };
  }
  // Codici WMO del tempo presente usati da Open-Meteo (weather_code), in italiano
  const WMO_IT = Object.freeze({ 0: 'sereno', 1: 'prevalentemente sereno', 2: 'poco nuvoloso', 3: 'coperto', 45: 'nebbia',
    48: 'nebbia con brina', 51: 'pioviggine debole', 53: 'pioviggine', 55: 'pioviggine intensa', 56: 'pioviggine gelata',
    57: 'pioviggine gelata intensa', 61: 'pioggia debole', 63: 'pioggia', 65: 'pioggia forte', 66: 'pioggia gelata',
    67: 'pioggia gelata forte', 71: 'neve debole', 73: 'neve', 75: 'neve forte', 77: 'granuli di neve', 80: 'rovesci deboli',
    81: 'rovesci', 82: 'rovesci violenti', 85: 'rovesci di neve', 86: 'rovesci di neve forti', 95: 'temporale',
    96: 'temporale con grandine', 99: 'temporale con grandine forte' });
  const objOf = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  // ora GMT di Open-Meteo («2026-12-01T06:42», timezone=GMT) → ms, o null
  const gmtMs = s => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) ? Date.parse(s + ':00Z') : null);
  // Righe del meteo da f (forecast) e m (marine): vento, onde, mare lungo, acqua, cielo e aria, alba e tramonto nell'ora a
  // bordo (fuso nautico di lon; senza, in UTC). Ogni dato mancante o non numerico è saltato; mai eccezioni.
  function weatherWords(f, m, fmt = C_FMT, lon = null) {
    const fc = objOf(objOf(f).current), mc = objOf(objOf(m).current), daily = objOf(objOf(f).daily), out = [];
    const from = d => (finite(d) ? ' da ' + compassWords(d) : '');
    if (finite(fc.wind_speed_10m)) out.push(`Vento ${fmt.speed(fc.wind_speed_10m)}${from(fc.wind_direction_10m)}`
      + (finite(fc.wind_gusts_10m) ? `, raffiche ${fmt.speed(fc.wind_gusts_10m)}` : ''));
    if (finite(mc.wave_height)) out.push(`Onde ${oneDecimal(mc.wave_height)} m${from(mc.wave_direction)}`
      + (finite(mc.wave_period) ? `, periodo ${Math.round(mc.wave_period)} s` : ''));
    if (finite(mc.swell_wave_height)) out.push(`Mare lungo ${oneDecimal(mc.swell_wave_height)} m`);
    if (finite(mc.sea_surface_temperature)) out.push(`Acqua ${Math.round(mc.sea_surface_temperature)} °C`);
    const sky = [Object.hasOwn(WMO_IT, fc.weather_code) ? 'Cielo: ' + WMO_IT[fc.weather_code] : null,
      finite(fc.temperature_2m) ? `aria ${Math.round(fc.temperature_2m)} °C` : null,
      finite(fc.visibility) && fc.visibility >= 0 ? `visibilità ${fmt.dist(fc.visibility)}` : null].filter(Boolean);
    if (sky.length) { const t = sky.join(' · '); out.push(t[0] === 'C' ? t : t[0].toUpperCase() + t.slice(1)); }
    const z = nauticalZone(lon), shift = (z ?? 0) * HOUR_MS, first = a => (Array.isArray(a) ? gmtMs(a[0]) : null);
    const rise = first(daily.sunrise), set = first(daily.sunset);
    const sun = [rise != null ? 'Alba ' + hhmmUTC(rise + shift) : null, set != null ? 'tramonto ' + hhmmUTC(set + shift) : null].filter(Boolean);
    if (sun.length) { const t = sun.join(' · '); out.push((t[0] === 't' ? 'T' + t.slice(1) : t) + (z == null ? ' (UTC)' : ' (ora a bordo)')); }
    return out;
  }

  // --- Piano 37 e 69: porto di destinazione ---------------------------------------------------------------------------
  // Porto dichiarato (testo libero AIS) riconosciuto nell'elenco UN/LOCODE di vendor/unlocode/porti.json (generato da
  // tools/porti-locode.js), distanza in linea d'aria e tempo alla velocità attuale (Piano 37), linea indicativa sulla mappa
  // con un segno ogni 24 h (Piano 69, come predicted.model di VesselFinder, logica riscritta). Test in
  // test/porti-logica.test.js, test/porti.test.js e test/pagina-porto.test.js.
  // Principio: un porto sbagliato mostrato come certo è peggio di «non trovato». Un porto trovato per nome che non torna
  // (PORT_CHECK) si mostra come «Forse …», senza distanza, tempo né linea.
  // gcMinM: oltre 1.500 NM la linea è un arco di cerchio massimo; sotto una lossodromia (retta sulla mappa) se non è più
  // lunga dell'arco di oltre rhumbMax (2 %), altrimenti di nuovo l'arco (alle latitudini alte); stepM: un punto ogni 50 NM,
  // al più maxPts; al più maxMarks segni; minKn: niente segni né tempo da fermi; nearM: «in porto o quasi»; maxMs: oltre 60
  // giorni niente ora d'arrivo
  const ROUTE = Object.freeze({ gcMinM: 1500 * NM, rhumbMax: 1.02, stepM: 50 * NM, maxPts: 400, dayMs: DAY_MS, maxMarks: 60, minKn: 0.5,
    nearM: NM, maxMs: 60 * DAY_MS, color: '#ff8ad8', dash: '10 6', tickPx: 10, labelPx: 64 });
  // Controlli di un porto trovato per nome. farM: oltre 2.000 NM (circa una settimana a 12 kn: un viaggio dentro il
  // Mediterraneo, il Mare del Nord e il Baltico o i Caraibi sta sotto) è «Forse», salvo un'ETA dichiarata che lo conferma
  // (sotto), un porto senza rango (non fra quelli di Natural Earth) e un porto con rango il cui nome è anche di altri luoghi
  // (omonimi di Natural Earth, porti senza posizione, luoghi UN/LOCODE di ogni funzione: campi x, u, s): il rango non misura
  // l'importanza (Albany in Australia 6, Napoli 8) e da lontano la distanza non dice quale dei luoghi con quel nome; nei
  // controlli delle revisioni ogni omonimo sbagliato trovato per nome era a 270-10.200 NM. nearM: entro 100 NM (mezza giornata
  // a 8 kn) il porto più vicino con quel nome è quello: niente «Forse» per un omonimo di posizione ignota né per una scelta fra
  // omonimi. etaMaxKn: oltre 40 kn necessari per arrivare entro l'ETA dichiarata un porto non è scelto fra omonimi (sotto
  // etaMinM, 200 NM, l'ETA non conta: vicino al porto l'ETA è spesso quella della stazione dei piloti o vecchia).
  // Conferma con l'ETA (terza revisione): un omonimo più vicino è compatibile con qualsiasi ETA (si arriva prima e si
  // aspetta), quindi un'ETA qualunque fra 3 e 40 kn non distingue fra i due porti (KINGSTON dal lago Ontario con l'ETA fra
  // 2 giorni dava Kingston della Giamaica, PLYMOUTH dal Massachusetts Montserrat). Ora l'ETA conferma solo se la velocità
  // necessaria in linea d'aria è da nave mercantile (confMinKn-confMaxKn, 6-25 kn) e vicina a quella della nave (entro
  // sogTol, ±35 %, con la velocità nota oltre sogMinKn, 3 kn: senza, nessuna conferma), e mai se un porto dell'elenco del
  // paese o dello stato di un omonimo (campi u e s) è più vicino alla nave del porto trovato: l'omonimo può essere lì
  // (KINGSTON dal lago Ontario, con Kingston del Canada senza posizione; PORTLAND dalla Manica, con Portland del Dorset).
  // Scelta fra le due correzioni proposte dalla revisione: la velocità (b) da sola lascia KINGSTON certo con un'ETA a 6
  // giorni e una nave a 11 kn; l'ETA mai sufficiente per u (a) toglieva BALTIMORE dalla baia di Chesapeake (Baltimore
  // dell'Irlanda); il paese o lo stato vicino tiene i due casi. Vale per ogni conferma con l'ETA di checkFound, anche dei
  // porti senza rango oltre farM, così il campo s serve solo per i porti con rango. Fra omonimi: il più grande (rango più basso) solo se non è più lontano di ratio × il più vicino + sameM
  // e al più majorExtraM più del più vicino (seconda revisione: MANZANILLO dal Pacifico dava Manzanillo di Panamá, 1.500 NM
  // oltre quello del Messico e dall'altra parte del canale), altrimenti il più vicino; «Forse» (choice), con il più vicino
  // oltre nearM, se il grande è a distanza simile (ratio) o se il più vicino non ha rango (ROTTERDAM a 130 NM da New York è
  // quasi sempre Rotterdam dei Paesi Bassi, non il piccolo porto omonimo dello stato di New York). homonymRatio: «Forse» se
  // un omonimo noto che non è nell'elenco (Natural Earth) è più vicino alla nave di metà della distanza del porto scelto
  const PORT_CHECK = Object.freeze({ farM: 2000 * NM, nearM: 100 * NM, etaMaxKn: 40, etaMinM: 200 * NM, confMinKn: 6, confMaxKn: 25,
    sogTol: 0.35, sogMinKn: 3, ratio: 2, sameM: 50 * NM, majorExtraM: 200 * NM, homonymRatio: 0.5 });
  // destinazioni che non sono un porto, nella forma compatta (solo lettere e cifre): ordini, mare aperto, «in rada» da solo
  // (ANCHORAGE da solo è il testo AIS di una nave all'ancora, non Anchorage in Alaska: «US ANC» resta), pesca, prove
  const DEST_NOISE = new Set(['FORORDERS', 'FORORDER', 'ORDERS', 'ORDER', 'AWAITINGORDERS', 'WAITINGORDERS', 'WAITINGFORORDERS',
    'WAITING', 'ATSEA', 'ATSEAFORORDERS', 'TBA', 'TBN', 'TBC', 'TBD', 'UNKNOWN', 'NONE', 'NA', 'NIL', 'NULL', 'TEST', 'NODEST',
    'DRIFTING', 'FISHING', 'FISHINGGROUND', 'TRAINING', 'PATROL', 'SAR', 'OPL', 'ANCHORAGE', 'ANCH', 'ANCHOR', 'ATANCHOR',
    'ANCHORED', 'OUTERANCHORAGE', 'ANCHORAGEAREA', 'ROADS', 'RADA', 'INRADA', 'SAILING', 'CRUISING']);
  // Chiave di un nome di porto confrontabile con la destinazione: norm, senza apostrofi né virgole, SAINT/SAINTE come ST/STE, PT come
  // PORT e PTO come PUERTO («ST. MALO» = «SAINT-MALO», «PT KLANG» = «PORT KLANG», «ST JOHNS» = «SAINT JOHN'S»)
  function nameKey(t) {
    return norm(t).replace(/['’`´]/g, '').replace(/\s*,\s*/g, ' ').replace(/\bSAINTE\b/g, 'STE').replace(/\bSAINT\b/g, 'ST').replace(/\bPT\b/g, 'PORT')
      .replace(/\bPTO\b/g, 'PUERTO').replace(/\s+/g, ' ').trim();
  }
  // chiave senza spazi: «NEWYORK» = «NEW YORK», «PORTSAID» = «PORT SAID», «GEORGE TOWN» = «GEORGETOWN»
  const compactKey = k => k.replace(/ /g, '');
  // Varianti di un nome di porto confrontabili con la destinazione (nameKey, almeno 3 lettere o cifre): il nome, senza le
  // parentesi, quello che c'è fra parentesi, quello prima della virgola e senza « PORT» in fondo. La usa anche
  // tools/porti-locode.js.
  function portNameKeys(name) {
    const s = cleanText(name);
    if (!s) return [];
    const out = new Set();
    const add = t => { const k = nameKey(t); if (k.replace(/[^A-Z0-9]/g, '').length >= 3) out.add(k); };
    add(s);
    add(s.replace(/\([^)]*\)/g, ' '));
    if (s.includes(',')) add(s.slice(0, s.indexOf(',')));   // «Jakarta, Java» → JAKARTA
    for (const m of s.matchAll(/\(([^)]*)\)/g)) add(m[1]);
    for (const k of [...out]) { const t = k.replace(/ PORT$/, ''); if (t !== k) add(t); }
    return [...out];
  }
  // vendor/unlocode/porti.json → { src, byCode, byName, byCompact, alias, aliasC, codeAlias, amb, unk, shared, words, subs,
  // countries, size } (Map e Set), o null se il file non è valido. c: paese → «LOC|Nome|latMin|lonMin[|r[|stato]]» separati da ';' (primi
  // d'arco interi, r = rango del porto di Natural Earth vicino: porto grande, stato = suddivisione dei porti degli Stati
  // Uniti); a: nome → codice (alias, vincono sui nomi); k: codice usato in AIS che nell'elenco non è un porto → codice; x: nome
  // ambiguo → posizioni [latMin, lonMin] dei porti di Natural Earth con quel nome che nell'elenco non ci sono; u: nome → paesi
  // («US-PA» con lo stato) di porti con quel nome scartati perché senza posizione (omonimi di posizione ignota); s: nome di
  // un porto con rango → paesi («US-PA») di altri luoghi UN/LOCODE con coordinate e con quel nome (nomi condivisi); w: parole
  // che sono il nome di un luogo e che lette come codice compatto sono un porto. byCompact, aliasC e le chiavi di amb, unk e
  // shared sono senza spazi (compactKey). Mai eccezioni.
  function decodePorts(json) {
    try {
      if (!json || typeof json !== 'object' || json.v !== 2 || !json.c || typeof json.c !== 'object') return null;
      const byCode = new Map(), byName = new Map(), byCompact = new Map(), alias = new Map(), aliasC = new Map(), codeAlias = new Map(),
        amb = new Map(), unk = new Map(), shared = new Map(), words = new Set(), subs = new Set(), countries = new Set();
      const add = (m, k, v) => { const l = m.get(k); if (l) { if (!l.includes(v)) l.push(v); } else m.set(k, [v]); };
      const isMin = (v, max) => Number.isInteger(v) && Math.abs(v) <= max;
      for (const [cc, list] of Object.entries(json.c)) {
        if (!/^[A-Z]{2}$/.test(cc) || typeof list !== 'string') return null;
        countries.add(cc);
        for (const item of list.split(';')) {
          const f = item.split('|');
          if (f.length < 4 || f.length > 6 || !/^[A-Z2-9]{3}$/.test(f[0])) return null;
          const name = cleanText(f[1]).slice(0, 64), la = Number(f[2]), lo = Number(f[3]);
          const r = f.length >= 5 && !(f.length === 6 && f[4] === '') ? Number(f[4]) : null, sub = f.length === 6 ? f[5] : null;
          if (!name || !isMin(la, 5400) || !isMin(lo, 10800)) return null;
          if (r != null && (f[4] === '' || !Number.isInteger(r) || r < 0 || r > 20)) return null;
          if (sub != null && !/^[A-Z0-9]{1,3}$/.test(sub)) return null;
          const code = cc + f[0];
          if (byCode.has(code)) return null;
          byCode.set(code, { code, cc, name, lat: la / 60, lon: lo / 60, rank: r, sub });
          if (sub) subs.add(sub);
          for (const k of portNameKeys(name)) { add(byName, k, code); add(byCompact, compactKey(k), code); }
        }
      }
      const obj = o => o == null || (typeof o === 'object' && !Array.isArray(o));
      if (!obj(json.a) || !obj(json.k) || !obj(json.x) || !obj(json.u) || !obj(json.s) || (json.w != null && !Array.isArray(json.w))) return null;
      const badC = new Set();
      for (const [k, code] of Object.entries(json.a || {})) {
        if (typeof code !== 'string' || !byCode.has(code) || nameKey(k) !== k || !k) return null;
        alias.set(k, code);
        // due alias con la stessa chiave senza spazi verso porti diversi: nessuno dei due senza spazi
        const c = compactKey(k);
        if (badC.has(c)) continue;
        if (aliasC.has(c) && aliasC.get(c) !== code) { aliasC.delete(c); badC.add(c); } else aliasC.set(c, code);
      }
      for (const [from, code] of Object.entries(json.k || {})) {
        if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(from) || byCode.has(from) || typeof code !== 'string' || !byCode.has(code)) return null;
        codeAlias.set(from, code);
      }
      for (const [k, items] of Object.entries(json.x || {})) {
        if (nameKey(k) !== k || !k || !Array.isArray(items) || !items.length) return null;
        const spots = [];
        for (const it of items) {
          if (!Array.isArray(it) || it.length !== 2 || !isMin(it[0], 5400) || !isMin(it[1], 10800)) return null;
          spots.push({ lat: it[0] / 60, lon: it[1] / 60 });
        }
        const c = compactKey(k);
        amb.set(c, (amb.get(c) || []).concat(spots));
      }
      // u e s: nome → paesi o stati («CA», «US-NY»)
      const tagged = (o, m) => {
        for (const [k, items] of Object.entries(o || {})) {
          if (nameKey(k) !== k || !k || !Array.isArray(items) || !items.length) return false;
          if (!items.every(t => typeof t === 'string' && /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(t))) return false;
          const c = compactKey(k);
          m.set(c, [...new Set((m.get(c) || []).concat(items))]);
        }
        return true;
      };
      if (!tagged(json.u, unk) || !tagged(json.s, shared)) return null;
      for (const w of json.w || []) {
        if (typeof w !== 'string' || !/^[A-Z]{2}[A-Z2-9]{3}$/.test(w)) return null;
        words.add(w);
      }
      return { src: typeof json.src === 'string' ? cleanText(json.src) : '', byCode, byName, byCompact, alias, aliasC, codeAlias, amb, unk,
        shared, words, subs, countries, size: byCode.size };
    } catch { return null; }
  }
  // Destinazione AIS → { text, parts, noise, dash }: maiuscole senza accenti, emoji e simboli tolti, punti fra lettere
  // singole tolti («A.T.SEA» → «ATSEA»), «ETA», date e ore tolte («ETA 12/15 GENOVA», «GENOVA 15.12 0800 LT»), rumore («FOR
  // ORDERS», non placeLike), percorso diviso su > => -> → / e « TO » (l'ultima parte è la destinazione), il trattino solo
  // fra due codici («ITPIO-ITPFE»; «IT-LIV», «PORTO-VECCHIO» e «LIVORNO-OLBIA» restano interi: findPort prova poi l'ultima
  // parte dopo il trattino).
  const LOC_FULL = '[A-Z]{2} ?[A-Z2-9]{3}';
  function destParts(dest) {
    const text = cleanText(dest).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
      .replace(/[^\p{L}\p{N}\s.,;:!?*#()'’&\-/>=→]/gu, ' ')
      .replace(/(?<=(?:^|[^A-Z])[A-Z])\.(?=[A-Z])/g, '')
      .replace(/\bETA\b[\s:.]*/g, ' ')
      .replace(/(?<![A-Z0-9])\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?(?![A-Z0-9])/g, ' ')
      .replace(/(?<![A-Z0-9])\d{1,2}:\d{2}(?![A-Z0-9])/g, ' ')
      .replace(/(?<![A-Z0-9])\d+(?:\s*(?:UTC|LT|LOC|HRS|HR|H|Z))?(?![A-Z0-9])/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!text) return { text, parts: [], noise: false, dash: false };
    const compact = text.replace(/[^A-Z0-9]/g, '');
    const noise = DEST_NOISE.has(compact) || !placeLike(text);
    let dash = false;
    const parts = [];
    for (const raw of text.split(/\s*(?:=>|->|>|→|\/|\bTO\b)\s*/)) {
      const t = raw.replace(/^[\s,.;:!?*#'’&()-]+|[\s,.;:!?*#'’&-]+$/g, '');
      if (!t) continue;
      const m = new RegExp(`^(${LOC_FULL})\\s*-\\s*(${LOC_FULL})$`).exec(t);
      if (m) { parts.push(m[1], m[2]); dash = true; } else parts.push(t);
    }
    return { text, parts, noise, dash };
  }
  const etaUsable = ctx => finite(ctx?.etaMs) && finite(ctx?.now) && ctx.etaMs > ctx.now;
  // velocità (kn) necessaria per fare d metri entro l'ETA dichiarata; null se l'ETA non c'è o è passata
  const neededKn = (d, ctx) => (etaUsable(ctx) ? d / ((ctx.etaMs - ctx.now) / 1000) / KN : null);
  // l'ETA dichiarata conferma un porto a d metri (PORT_CHECK, terza revisione): velocità necessaria da nave mercantile e
  // vicina a quella della nave (ctx.sog, kn)
  function etaConfirms(d, ctx) {
    const kn = neededKn(d, ctx), sog = ctx?.sog;
    return kn != null && kn >= PORT_CHECK.confMinKn && kn <= PORT_CHECK.confMaxKn && validSog(sog) && sog > PORT_CHECK.sogMinKn
      && Math.abs(kn - sog) <= PORT_CHECK.sogTol * sog;
  }
  // porti dell'elenco per paese e per stato USA («CA», «US», «US-NY»), una volta per elenco
  const regionPorts = new WeakMap();
  function portsOfRegion(data, tag) {
    let m = regionPorts.get(data);
    if (!m) {
      m = new Map();
      const put = (t, p) => { const l = m.get(t); if (l) l.push(p); else m.set(t, [p]); };
      for (const p of data.byCode.values()) { put(p.cc, p); if (p.cc === 'US' && p.sub) put(`US-${p.sub}`, p); }
      regionPorts.set(data, m);
    }
    return m.get(tag) || [];
  }
  // Fra più porti con lo stesso nome (codici codes), ship = posizione della nave, ctx = { etaMs, now }: prima solo quelli
  // raggiungibili entro l'ETA dichiarata (rule 'eta' se ne resta uno; nessuno → doubt 'eta'); senza posizione il più grande
  // (rango più basso, rule 'major') o nessuno (ambiguous); con la posizione il più vicino (rule 'nearest') salvo un porto
  // più grande a distanza simile (rule 'major', al più PORT_CHECK.majorExtraM più lontano); oltre PORT_CHECK.nearM dal più
  // vicino, un grande a distanza simile ma oltre majorExtraM, o il più vicino senza rango con uno più grande → doubt 'choice'
  function choosePort(codes, data, ship, ctx = {}) {
    let list = [...new Set(codes)].map(c => data.byCode.get(c)).filter(Boolean);
    if (!list.length) return null;
    const n0 = list.length, has = okLatLon(ship), dist = p => distanceM(ship, p);
    let doubt = null, rule = null;
    if (has && etaUsable(ctx)) {
      const ok = list.filter(p => dist(p) <= PORT_CHECK.etaMinM || neededKn(dist(p), ctx) <= PORT_CHECK.etaMaxKn);
      if (!ok.length) doubt = 'eta';
      else if (ok.length < list.length) { list = ok; if (ok.length === 1) rule = 'eta'; }
    }
    const done = port => ({ port, alts: n0 - 1, rule: n0 > 1 ? rule : null, doubt });
    if (list.length === 1) return done(list[0]);
    const rk = p => (p.rank == null ? 99 : p.rank);
    if (!has) {
      list.sort((a, b) => rk(a) - rk(b) || (a.code < b.code ? -1 : 1));
      if (rk(list[0]) < rk(list[1])) { rule = rule || 'major'; return done(list[0]); }
      return { port: null, why: 'ambiguous', alts: n0 - 1 };
    }
    list.sort((a, b) => dist(a) - dist(b) || (a.code < b.code ? -1 : 1));
    const near = list[0], big = list.reduce((m, p) => (rk(p) < rk(m) ? p : m), near), dn = dist(near), db = dist(big);
    if (rk(big) < rk(near)) {
      const similar = db <= PORT_CHECK.ratio * dn + PORT_CHECK.sameM;
      if (similar && db - dn <= PORT_CHECK.majorExtraM) { rule = rule || 'major'; return done(big); }
      if (dn > PORT_CHECK.nearM && (similar || near.rank == null)) doubt = doubt || 'choice';
    }
    rule = rule || 'nearest';
    return done(near);
  }
  // nomi dei paesi (italiano e inglese, Intl) → codice, per «GENOVA, ITALIA» e «ROTTERDAM NETHERLANDS»; una volta per elenco
  const COUNTRY_WORDS = Object.freeze({ USA: 'US', UK: 'GB', HOLLAND: 'NL', 'UNITED STATES': 'US', 'UNITED KINGDOM': 'GB' });
  const countryNames = new WeakMap();
  function countryOfWords(t, data) {
    if (!countryNames.has(data)) {
      const m = new Map(Object.entries(COUNTRY_WORDS));
      for (const lang of ['it', 'en']) {
        let dn = null;
        try { dn = new Intl.DisplayNames([lang], { type: 'region' }); } catch { /* senza Intl: solo COUNTRY_WORDS */ }
        if (dn) for (const cc of data.countries) { try { const n = dn.of(cc); if (n && n !== cc) m.set(nameKey(n), cc); } catch { /* codice sconosciuto a Intl */ } }
      }
      countryNames.set(data, m);
    }
    return countryNames.get(data).get(nameKey(t)) || null;
  }
  const PORT_HEAD = /^(PORT OF|PORTO DI|PORTO|PORT) /, PORT_TAIL = / (ANCH|ANCHORAGE|ROADS|RADA|OPL|PORT)$/;
  // codici dei porti con il nome t (anche senza «PORT OF», «… ANCHORAGE», e senza spazi: «NEWYORK», «PORTSAID»): l'alias
  // (vince), altrimenti i porti con quel nome; spots = posizioni di omonimi noti: di Natural Earth che nell'elenco non ci sono
  // (amb) e, con l'alias, gli altri porti dell'elenco con quel nome; unk = paesi di omonimi di posizione ignota; shared = paesi
  // di altri luoghi UN/LOCODE con quel nome (solo per i nomi di porti con rango)
  function nameCands(t, data) {
    const k0 = nameKey(t);
    for (const k of new Set([k0, k0.replace(PORT_HEAD, ''), k0.replace(PORT_TAIL, ''), k0.replace(PORT_HEAD, '').replace(PORT_TAIL, '')])) {
      if (k.replace(/[^A-Z0-9]/g, '').length < 3) continue;
      const c = compactKey(k), byC = data.byCompact || data.byName;
      const al = data.alias.get(k) || data.aliasC?.get(c), direct = byC.get(data.byCompact ? c : k) || [];
      const spots = data.amb.get(c) || [], unk = data.unk?.get(c) || [], shared = data.shared?.get(c) || [];
      // l'alias vince, ma i porti dell'elenco con lo stesso nome restano omonimi noti (VENICE della Louisiana per una nave
      // nel golfo del Messico)
      if (al) return { codes: [al], how: 'alias', spots: spots.concat(direct.filter(x => x !== al).map(x => data.byCode.get(x))), unk, shared };
      if (direct.length) return { codes: direct, how: 'name', spots, unk, shared };
    }
    return null;
  }
  // «ROTTERDAM NL», «ROTTERDAM (NL)», «GENOVA, ITALIA», «HOUSTON TX», «NEW YORK, NY» → [{ name, cc | sub }]
  function tailTags(t, data) {
    const out = [];
    const tag = (name, raw) => {
      const w = nameKey(raw);
      if (!name || !w) return;
      if (/^[A-Z]{2}$/.test(w)) {
        if (data.countries.has(w)) out.push({ name, cc: w });
        if (data.subs.has(w)) out.push({ name, sub: w });
      }
      const cc = countryOfWords(w, data);
      if (cc) out.push({ name, cc });
    };
    let m = /^(.+?)\s*\(([^()]+)\)$/.exec(t);
    if (m) tag(m[1], m[2]);
    m = /^(.+?)\s*,\s*([^,]+)$/.exec(t);
    if (m) tag(m[1], m[2]);
    const w = t.split(' ');
    for (let i = 1; i <= 3 && i < w.length; i++) tag(w.slice(0, -i).join(' ').replace(/,$/, ''), w.slice(-i).join(' '));
    return out;
  }
  // controlli di un porto trovato per nome (PORT_CHECK): r = risultato di choosePort, f = nameCands (spots, unk, shared; word:
  // una parola letta come codice compatto, campo w), ctx = { etaMs, now, sog }, scope = paese ({ cc }) o stato USA ({ sub })
  // scritto nella destinazione: allora contano solo gli omonimi di quel paese o stato (le posizioni di Natural Earth non
  // dicono il paese)
  function checkFound(r, ship, f, ctx, scope, data) {
    const inScope = t => !scope || (scope.cc ? t.slice(0, 2) === scope.cc : t === 'US' || t === `US-${scope.sub}`);
    const spots = scope ? [] : f.spots || [], unk = (f.unk || []).filter(inScope), tags = (f.shared || []).filter(inScope);
    const shared = spots.length > 0 || unk.length > 0 || tags.length > 0 || !!f.word;
    if (!okLatLon(ship)) { if ((spots.length || unk.length) && !r.doubt) r.doubt = 'homonym'; return r; }
    const d = distanceM(ship, r.port);
    r.d = d;
    if (!r.doubt && spots.some(s => distanceM(ship, s) < d * PORT_CHECK.homonymRatio)) r.doubt = 'homonym';
    // l'ETA conferma (etaConfirms) se nessun porto del paese o dello stato di un omonimo è più vicino alla nave
    const confirmed = () => etaConfirms(d, ctx) && !unk.concat(tags).some(t => portsOfRegion(data, t).some(p => distanceM(ship, p) < d));
    // omonimo di posizione ignota (un porto dell'elenco senza coordinate): il porto trovato solo se la nave gli è vicina o
    // l'ETA dichiarata lo conferma
    if (!r.doubt && unk.length && d > PORT_CHECK.nearM && !confirmed()) r.doubt = 'homonym';
    if (!r.doubt && d > PORT_CHECK.farM && (r.port.rank == null || shared) && !confirmed()) r.doubt = 'far';
    if (r.doubt === 'eta') r.needKn = neededKn(d, ctx);
    return r;
  }
  function matchPart(t, data, ship, ctx) {
    const tn = norm(t);
    let m = /^([A-Z]{2})[ -]?([A-Z2-9]{3})$/.exec(tn);
    const code = m ? m[1] + m[2] : null, byCode = c => data.byCode.get(c) || data.byCode.get(data.codeAlias.get(c));
    if (m && tn.length === 6 && byCode(code)) return { port: byCode(code), how: 'code', alts: 0, rule: null };
    const found = nameCands(t, data);
    // codice compatto (terza revisione: AQABA era AQ ABA, Aboa in Antartide, ora alias): se la parola è anche il nome di un
    // luogo (campo w: «TRANA», Trana in Italia, è TR ANA, Anamur) il controllo di lontananza come per un nome con omonimi.
    // Dalle sole lettere non si capisce se una parola «non sembra un codice» (DEHAM e PAMIT sembrano parole, AQABA un codice),
    // e il controllo per tutti i porti senza rango darebbe «Forse» a ITGOA da Singapore senza ETA (Genova non ha rango)
    if (m && !found && byCode(code)) {
      const r = { port: byCode(code), how: 'compact', alts: 0, rule: null };
      return data.words?.has(code) ? checkFound(r, ship, { word: true }, ctx, null, data) : r;
    }
    const pick = (codes, how, f, scope) => { const r = choosePort(codes, data, ship, ctx); return r && r.port ? checkFound({ ...r, how }, ship, f, ctx, scope, data) : r; };
    // paese davanti: «IT GENOVA»
    m = /^([A-Z]{2}) (.{3,})$/.exec(tn);
    if (m && data.countries.has(m[1])) {
      const f = nameCands(m[2], data), codes = f ? f.codes.filter(c => c.startsWith(m[1])) : [];
      if (codes.length) { const r = pick(codes, 'name', f, { cc: m[1] }); if (r) return r; }
    }
    if (found) { const r = pick(found.codes, found.how, found); if (r) return r; }
    // paese o stato in coda: «ROTTERDAM NL», «HOUSTON TX», «PORTLAND ME» (ME è anche il Montenegro); se nessun porto del
    // paese o dello stato ha quel nome, il nome da solo
    let plain = null;
    for (const g of tailTags(tn, data)) {
      const f = nameCands(g.name, data);
      if (!f) continue;
      const codes = f.codes.filter(c => { const p = data.byCode.get(c); return g.cc ? p.cc === g.cc : p.cc === 'US' && p.sub === g.sub; });
      if (codes.length) { const r = pick(codes, 'name', f, g.cc ? { cc: g.cc } : { sub: g.sub }); if (r) return r; }
      plain = plain || f;
    }
    return plain ? pick(plain.codes, plain.how, plain) : null;
  }
  // Porto della destinazione dest (testo AIS) in data (decodePorts), ship = posizione della nave per scegliere fra omonimi
  // e per i controlli, ctx = { etaMs (ETA dichiarata, ms), now, sog (velocità della nave, kn) } → { port, how ('code'|
  // 'compact'|'name'|'alias'), alts (altri porti con quel nome), rule ('major'|'nearest'|'eta'|null), doubt (null o 'far'|'homonym'|'eta'|'choice': porto che non
  // torna, da mostrare come «Forse»), d (m dalla nave, con la posizione), needKn (con doubt 'eta'), text } o { port: null,
  // why: 'empty'|'noise'|'nodata'|'unknown'|'ambiguous' }. Si usa solo l'ultima parte del percorso (con un trattino fra due
  // codici non riconosciuti il testo intero; fra due nomi, «LIVORNO-OLBIA», anche l'ultimo nome), mai l'origine. Mai eccezioni.
  function findPort(dest, data, ship = null, ctx = {}) {
    try {
      const d = destParts(dest);
      if (!d.parts.length) return { port: null, why: 'empty' };
      if (d.noise) return { port: null, why: 'noise' };
      if (!data || !data.byCode) return { port: null, why: 'nodata' };
      const last = d.parts[d.parts.length - 1], tries = [last];
      if (d.dash) tries.push(d.text);
      const seg = last.split(/\s*-\s*/).filter(Boolean);
      if (seg.length > 1) tries.push(seg[seg.length - 1]);
      let ambiguous = null, doubtful = null;
      for (const t of tries) {
        const r = matchPart(t, data, ship, ctx || {});
        if (r?.port && !r.doubt) return { ...r, text: t };
        if (r?.port && !doubtful) doubtful = { ...r, text: t };
        if (r?.why === 'ambiguous') ambiguous = r;
      }
      if (doubtful) return doubtful;
      return ambiguous ? { port: null, why: 'ambiguous', alts: ambiguous.alts } : { port: null, why: 'unknown' };
    } catch { return { port: null, why: 'unknown' }; }
  }
  // Lossodromia da a a b (via corta anche attraverso ±180): rotta costante (0-360) e lunghezza (m)
  const POLE_C = x => Math.max(-POLE_LAT, Math.min(POLE_LAT, x));
  function rhumbOf(a, b) {
    const p1 = a.lat * RAD, p2 = b.lat * RAD;
    let dl = (b.lon - a.lon) * RAD;
    if (Math.abs(dl) > Math.PI) dl = dl > 0 ? dl - 2 * Math.PI : dl + 2 * Math.PI;
    const dPsi = Math.log(Math.tan(Math.PI / 4 + POLE_C(p2) / 2) / Math.tan(Math.PI / 4 + POLE_C(p1) / 2));
    const dp = p2 - p1, q = Math.abs(dPsi) > 1e-12 ? dp / dPsi : Math.cos(p1);
    return { d: Math.sqrt(dp * dp + q * q * dl * dl) * R_EARTH, brg: ((Math.atan2(dl, dPsi) / RAD) % 360 + 360) % 360 };
  }
  const rhumbBearing = (a, b) => (okLatLon(a) && okLatLon(b) ? rhumbOf(a, b).brg : null);
  const rhumbDistanceM = (a, b) => (okLatLon(a) && okLatLon(b) ? rhumbOf(a, b).d : null);
  // punto alla frazione f dell'arco di cerchio massimo da a a b (slerp sulla sfera)
  function gcPoint(a, b, f) {
    const p1 = a.lat * RAD, l1 = a.lon * RAD, p2 = b.lat * RAD, l2 = b.lon * RAD;
    const x1 = Math.cos(p1) * Math.cos(l1), y1 = Math.cos(p1) * Math.sin(l1), z1 = Math.sin(p1);
    const x2 = Math.cos(p2) * Math.cos(l2), y2 = Math.cos(p2) * Math.sin(l2), z2 = Math.sin(p2);
    const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2)), w = Math.acos(dot), s = Math.sin(w);
    if (s < 1e-9) return { lat: a.lat, lon: normLon(a.lon) };
    const A = Math.sin((1 - f) * w) / s, B = Math.sin(f * w) / s;
    const x = A * x1 + B * x2, y = A * y1 + B * y2, z = A * z1 + B * z2;
    return { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: normLon(Math.atan2(y, x) / RAD) };
  }
  // Linea indicativa dalla nave from al porto to (Piano 69): d = distanza in linea d'aria (m); oltre ROUTE.gcMinM, o se la
  // lossodromia sarebbe più lunga di ROUTE.rhumbMax volte (latitudini alte), arco di cerchio massimo (gc), altrimenti
  // lossodromia (retta sulla mappa, dPath al più il 2 % più lunga di d). pieces = pezzi [[lat, lon], …] con le longitudini
  // srotolate rispetto alla nave (continue anche oltre ±180: niente righe attraverso la mappa; nuovo pezzo solo passando
  // vicino a un polo); end = porto con la longitudine srotolata come l'ultimo punto; copies = spostamenti (-360, +360) con
  // cui ridisegnare linea, segni e porto per la copia del mondo vicina quando la linea esce da ±180. marks = un segno ogni
  // 24 h alla velocità sogKn (nodi): { k, d, lat, lon (srotolata), b (rotta lì), t (now + k giorni, null senza now) }, lungo la
  // linea in proporzione (l'ultimo giorno cade così all'ora d'arrivo calcolata su d), al più ROUTE.maxMarks, nessuno sotto
  // ROUTE.minKn. Punti antipodali (nessun arco definito): pieces e marks vuoti, antipodal true. null con coordinate non valide.
  function portRoute(from, to, { sogKn = null, now = null } = {}) {
    if (!okLatLon(from) || !okLatLon(to)) return null;
    const d = distanceM(from, to), rh0 = rhumbOf(from, to);
    const gc = d > ROUTE.gcMinM || (d > ROUTE.nearM && rh0.d > d * ROUTE.rhumbMax), rh = gc ? null : rh0;
    if (gc && d > (Math.PI - 1e-3) * R_EARTH) return { d, dPath: d, gc, pieces: [], marks: [], end: null, copies: [], antipodal: true };
    const dPath = gc ? d : rh.d;
    const n = Math.max(1, Math.min(ROUTE.maxPts, Math.ceil(dPath / ROUTE.stepM)));
    const at = s => (gc ? gcPoint(from, to, d > 0 ? s / d : 0) : rhumbDestination(from.lat, from.lon, rh.brg, s));
    const pieces = [], lons = [];
    let cur = [], prev = null;
    for (let i = 0; i <= n; i++) {
      const s = dPath * i / n, p = i === n ? { lat: to.lat, lon: normLon(to.lon) } : at(s);
      let lon = prev == null ? normLon(from.lon) : unwrapLon(p.lon, prev);
      if (prev != null && Math.abs(lon - prev) > 90) { if (cur.length > 1) pieces.push(cur); cur = []; lon = unwrapLon(p.lon, normLon(from.lon)); }
      cur.push([p.lat, lon]);
      lons.push(lon);
      prev = lon;
    }
    if (cur.length > 1) pieces.push(cur);
    const marks = [];
    if (validSog(sogKn) && sogKn > ROUTE.minKn && d > 0) {
      const step = sogKn * KN * 86400, k2s = dPath / d;
      for (let k = 1; k * step < d && marks.length < ROUTE.maxMarks; k++) {
        const s = k * step * k2s, p = at(s), b = gc ? bearingDeg(p, to) : rh.brg;
        const lon = unwrapLon(p.lon, lons[Math.min(n, Math.round(s / dPath * n))]);
        marks.push({ k, d: s, lat: p.lat, lon, b, t: finite(now) ? now + k * ROUTE.dayMs : null });
      }
    }
    const flat = pieces.flat().map(q => q[1]).concat(marks.map(m => m.lon)), copies = [];
    if (flat.some(x => x > 180)) copies.push(-360);
    if (flat.some(x => x < -180)) copies.push(360);
    return { d, dPath, gc, pieces, marks, end: { lat: to.lat, lon: lons[n] }, copies };
  }
  // indici dei segni la cui data si scrive: dal primo, ognuno almeno minPx dall'ultimo scritto e da ogni punto di avoid
  // (nave e porto); px = [[x, y], …] in pixel
  function thinMarks(px, minPx = 64, avoid = []) {
    const out = [];
    let last = null;
    (Array.isArray(px) ? px : []).forEach((p, i) => {
      if (!p || !finite(p[0]) || !finite(p[1])) return;
      if (avoid.some(a => a && Math.hypot(a[0] - p[0], a[1] - p[1]) < minPx)) return;
      if (last && Math.hypot(last[0] - p[0], last[1] - p[1]) < minPx) return;
      out.push(i);
      last = p;
    });
    return out;
  }
  const dayLabel = t => (finite(t) ? `${new Date(t).getUTCDate()} ${MONTHS[new Date(t).getUTCMonth()]}` : '');
  // stima dell'arrivo: p = { lat, lon, sog, navStat, stale } → { d, ms, at, why } con why null o 'near' (meno di 1 NM),
  // 'still' (ferma), 'nospeed' (velocità non nota o fino a 0,5 kn), 'stale' (posizione non recente), 'far' (oltre 60 giorni)
  function portEstimate(p, port, now) {
    const d = distanceM(p, port);
    if (d == null) return null;
    const out = { d, ms: null, at: null, why: null };
    if (d < ROUTE.nearM) out.why = 'near';
    else if (isStill(p)) out.why = 'still';
    else if (!validSog(p.sog) || p.sog <= ROUTE.minKn) out.why = 'nospeed';
    else if (p.stale) out.why = 'stale';
    else {
      out.ms = d / (p.sog * KN) * 1000;
      if (out.ms > ROUTE.maxMs) out.why = 'far';
      else if (finite(now)) out.at = now + out.ms;
    }
    return out;
  }
  // durata a parole: «25 min» (a 5 min, almeno 5), «8 h 25 min» sotto le 48 h, «4 g 6 h» sotto i 10 giorni, poi «13 giorni»;
  // oltre ROUTE.maxMs «oltre 60 giorni»
  function durationWords(ms) {
    if (!finite(ms) || ms < 0) return null;
    if (ms > ROUTE.maxMs) return 'oltre 60 giorni';
    const min = Math.max(5, Math.round(ms / MIN_MS / 5) * 5);
    if (min < 60) return `${min} min`;
    if (min < 48 * 60) return `${Math.floor(min / 60)} h` + (min % 60 ? ` ${min % 60} min` : '');
    const h = Math.round(ms / HOUR_MS);
    if (h < 240) return `${Math.floor(h / 24)} g` + (h % 24 ? ` ${h % 24} h` : '');
    return `${Math.round(ms / DAY_MS)} giorni`;
  }

  // Voce 102 (storico e viaggi dall'archivio SQLite del server principale; test/viaggi-logica.test.js). Testi semplici: la
  // pagina li passa da esc(). Date nel fuso del browser. Mai eccezioni.
  const ymd = t => { const d = new Date(t); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
  const hm = t => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
  const HIST_FIELD = { nome: 'Nome', destinazione: 'Destinazione', pescaggio: 'Pescaggio', bandiera: 'Bandiera' };
  // /api/nave/<mmsi>/storia → { seen, cambi: ['12 dic 2026 · Destinazione: GENOVA → LIVORNO', …] } o null senza prima e ultima volta
  function historyWords(h) {
    if (!h || typeof h !== 'object' || !finite(h.first) || !finite(h.last)) return null;
    const cambi = [];
    for (const c of Array.isArray(h.cambi) ? h.cambi : []) {
      if (!Array.isArray(c) || !finite(c[0]) || !Object.hasOwn(HIST_FIELD, c[1])) continue;
      const draught = c[1] === 'pescaggio', f = x => (draught ? String(x ?? '').replace('.', ',') : String(x ?? ''));
      cambi.push(`${ymd(c[0])} · ${HIST_FIELD[c[1]]}: ${f(c[2])} → ${f(c[3])}${draught ? ' m' : ''}`);
    }
    return { seen: `Vista la prima volta il ${ymd(h.first)}, ultima il ${ymd(h.last)}.`, cambi };
  }
  // «In porto a Genova (ITGOA) da 2 g»: inPort = { code, name, since } da /api/nave/<mmsi>/viaggi
  function inPortWords(p, now) {
    if (!p || typeof p.code !== 'string' || !p.code) return null;
    const since = finite(p.since) && finite(now) && now >= p.since ? durationWords(now - p.since) : null;
    return `In porto a ${p.name || p.code} (${p.code})` + (since ? ` da ${since}` : '');
  }
  const portShort = p => (p && typeof p.code === 'string' && p.code.length >= 5 ? p.code.slice(2) : p && p.code) || null;
  // Un viaggio: «GOA → BCN · partito 10 dic 08:00 · arrivato 11 dic 05:50 · 21 h 50 min · 350 NM · tratto non visto · dichiarata: BARCELONA ✓»
  function voyageWords(v, units) {
    const a = v && portShort(v.from), b = v && portShort(v.to);
    if (!a || !b || !finite(v.dep) || !finite(v.arr)) return null;
    const out = [`${a} → ${b}`, `partito ${ymd(v.dep).replace(/ \d{4}$/, '')} ${hm(v.dep)}`, `arrivato ${ymd(v.arr).replace(/ \d{4}$/, '')} ${hm(v.arr)}`];
    const dur = durationWords(finite(v.durMs) ? v.durMs : v.arr - v.dep);
    if (dur) out.push(dur);
    const dist = fmtDist(v.distM, units);
    if (dist) out.push(dist);
    if (v.unseen) out.push('tratto non visto');
    if (v.dest && typeof v.dest.text === 'string' && v.dest.text) out.push(`dichiarata: ${v.dest.text}` + (v.dest.code && v.dest.code === v.to.code ? ' ✓' : ''));
    return out.join(' · ');
  }
  const flagEmoji = cc => (typeof cc === 'string' && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map(c => 0x1F1E6 + c.charCodeAt(0) - 65)) : '');
  // ora d'arrivo arrotondata ai 10 minuti: «12 dic, 06:20 UTC»
  function arrivalWords(t) {
    const r = Math.round(t / (10 * MIN_MS)) * 10 * MIN_MS, d = new Date(r);
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
  }
  const PORT_NOT_FOUND = Object.freeze({
    nodata: 'Elenco dei porti non disponibile ora.',
    unknown: 'Non trovato nell\'elenco dei porti UN/LOCODE con posizione.',
    ambiguous: 'Nome di più porti: non scelto.',
  });
  // regola davvero usata fra più porti con lo stesso nome (choosePort)
  const PORT_RULE = Object.freeze({ nearest: 'scelto il più vicino alla nave',
    major: 'scelto quello segnato come porto principale (Natural Earth)', eta: 'scelto l\'unico raggiungibile entro l\'ETA dichiarata' });
  // Testi della scheda (testo semplice, la pagina li passa da esc()): found = findPort, est = portEstimate, sog = velocità
  // della nave; { fmt (unitFmt), etaMs (ETA dichiarata, etaTime), marks (segni sulla mappa, [] o null) } → { port, alt,
  // dist, time, note, mapNote } (stringhe vuote = riga non mostrata). Un porto con found.doubt è «Forse …» senza distanza,
  // tempo né linea.
  function portWords(found, est, { fmt = C_FMT, sog = null, etaMs = null, marks = null } = {}) {
    const out = { port: '', alt: '', dist: '', time: '', note: '', mapNote: '' };
    if (!found) return out;
    if (!found.port) { out.port = PORT_NOT_FOUND[found.why] || ''; return out; }
    const p = found.port, label = `${p.name}, ${countryName(p.cc)} (${p.code})`;
    if (found.doubt) {
      out.port = `Forse ${label}` + (finite(found.d) ? `, a ${fmt.dist(found.d)}` : '') + ': '
        + (found.doubt === 'eta' && finite(found.needKn) ? `per arrivare entro l'ETA dichiarata servirebbero ${fmt.speed(found.needKn)}; ` : '')
        + (found.how === 'compact' ? 'la destinazione potrebbe non essere un codice UN/LOCODE.' : 'potrebbe essere un altro porto con lo stesso nome.');
      return out;
    }
    out.port = label;
    if (found.alts > 0) out.alt = `ci sono ${found.alts + 1} porti con questo nome: ${PORT_RULE[found.rule] || PORT_RULE.nearest}`;
    if (!est) return out;
    if (est.why === 'near') { out.dist = `Meno di ${String(fmt.dist(ROUTE.nearM)).replace(/,0(?= )/, '')}: in porto o quasi.`; return out; }
    out.dist = `${fmt.dist(est.d)} in linea d'aria`;
    out.time = est.why === 'still' ? 'Nave ferma: tempo non stimato.'
      : est.why === 'nospeed' ? 'Velocità non nota: tempo non stimato.'
      : est.why === 'stale' ? 'Posizione non recente: tempo non stimato.'
      : est.why === 'far' ? 'Oltre 60 giorni alla velocità attuale.'
      : `Circa ${durationWords(est.ms)} alla velocità attuale (${fmt.speed(sog)})`
        + (finite(est.at) ? `: arrivo verso ${arrivalWords(est.at)}` : '');
    if (!est.why && finite(est.at) && finite(etaMs) && etaMs > est.at - est.ms) {
      const diff = etaMs - est.at;
      out.time += Math.abs(diff) < 30 * MIN_MS ? ' · ETA dichiarata simile' : ` · ETA dichiarata ${durationWords(Math.abs(diff))} ${diff > 0 ? 'dopo' : 'prima'}`;
    }
    if (est.why != null && est.why !== 'far') return out;
    out.note = 'Stima in linea d\'aria, non la rotta reale.';
    if (Array.isArray(marks) && marks.length && finite(marks[0].t))
      out.mapNote = `Sulla mappa: linea indicativa con un segno ogni 24 h (date UTC: ${dayLabel(marks[0].t)}`
        + (marks.length > 1 ? ` … ${dayLabel(marks[marks.length - 1].t)}` : '') + ').';
    return out;
  }

  // --- Gruppo 6, lotto B (Piano 89): Baltico dal server ------------------------------------------------------------------
  // La pagina legge da sé il Baltico (meri.digitraffic.fi) salvo quando il server dichiara la fonte digitraffic attiva
  // (st.sources di statusBody: nomi delle fonti con dati negli ultimi 3 min). st = stato del server (vista fmt=2 o /status);
  // con /api/status, dove sources è un oggetto per fonte, conta .active. Senza stato, o con un server di prima: true.
  function balticFromBrowser(st) {
    const s = st && typeof st === 'object' ? st.sources : null;
    if (Array.isArray(s)) return !s.includes('digitraffic');
    if (s && typeof s === 'object' && !Array.isArray(s)) return !(s.digitraffic && s.digitraffic.active === true);
    return true;
  }

  // --- Voci 29, 67, 40: vicino a me, CPA e bussola (solo pagina) ----------------------------------------------------------
  // CPA/TCPA con una sola funzione (cpa) usata per l'utente fermo (voce 29), con i filtri e il lato di passaggio (voce 67)
  // e per l'incrocio fra due navi nella scheda. La posizione dell'utente non esce mai dalla pagina (nessuna di queste
  // funzioni la manda o la salva). Test in test/vicino-logica.test.js e test/pagina-vicino.test.js.
  // CPA: oltre maxRangeM (10 NM) l'errore di COG di 2° sposta il CPA di ~0,35 NM; maxAccM 500 m (il CPA si mostra al decimo
  // di NM, 185 m); maxAgeMs: un fix più vecchio di 10 min dà un CPA inventato; maxTcpaMs 2 h: oltre la rotta rettilinea
  // non regge. NEARME: raggio dell'elenco, righe, soglia di «fermo» dell'utente (m/s), fix tenuti (al più fixMax, diradati a fixGapMs e non più vecchi di fixAgeMs: con
  // fix al secondo la finestra 10 s-2 min di observerState resta), mezza ampiezza del
  // cono della bussola, intervallo di ridisegno della bussola (~3 Hz), minimo fra due annunci, attesa del sensore.
  const CPA = Object.freeze({ maxRangeM: 10 * NM, maxTcpaMs: 2 * HOUR_MS, maxAccM: 500, maxAgeMs: 10 * MIN_MS, stillKn: 0.5,
    minRelMs: 0.05, sideMinM: 10 });
  const NEARME = Object.freeze({ radiusM: 10 * NM, max: 10, userStillMs: 0.5, fixMax: 30, fixGapMs: 5000, fixAgeMs: 2 * MIN_MS, coneDeg: 15, compassMs: 333,
    announceMs: 3000, noSensorMs: 3000 });
  const CPA_ALERT = Object.freeze({ distNm: [0.2, 0.5, 1, 2], distDefault: 0.5, mins: [5, 15, 30, 60], minsDefault: 15,
    hystFrac: 0.2, hystMinM: 0.1 * NM, hystMs: 5 * MIN_MS, settleMs: ALERT.settleMs });
  // vettore velocità in m/s (est, nord) da sog e cog; mai la prua al posto della rotta; ferma (fino a 0,5 kn) = vettore nullo
  function motionVector(p) {
    if (!p || !validSog(p.sog)) return { ok: false, why: 'no-speed' };
    if (p.sog <= CPA.stillKn) return { ok: true, vx: 0, vy: 0, still: true };
    if (!validCog(p.cog)) return { ok: false, why: 'no-course' };
    const v = p.sog * KN;
    return { ok: true, vx: v * Math.sin(p.cog * RAD), vy: v * Math.cos(p.cog * RAD) };
  }
  // Punto più vicino fra a (riferimento: i lati sono i suoi) e b, nel piano locale attorno ad a, con la stima morta di
  // entrambe fino a now. a e b = { lat, lon, sog, cog, heading?, ts?, acc? }. → { ok: true, dCpaM, tCpaMs, side, dNowM }
  // o { ok: false, why } (data, accuracy, stale, no-speed, no-course, range, still, parallel, diverging, late). Mai eccezioni.
  function cpa(a, b, opts = {}) {
    const o = opts || {};
    const now = finite(o.now) ? o.now : Date.now();
    const maxRangeM = finite(o.maxRangeM) ? o.maxRangeM : CPA.maxRangeM, maxTcpaMs = finite(o.maxTcpaMs) ? o.maxTcpaMs : CPA.maxTcpaMs;
    const maxAccM = finite(o.maxAccM) ? o.maxAccM : CPA.maxAccM, maxAgeMs = finite(o.maxAgeMs) ? o.maxAgeMs : CPA.maxAgeMs;
    if (!okLatLon(a) || !okLatLon(b)) return { ok: false, why: 'data' };
    if ((finite(a.acc) && a.acc > maxAccM) || (finite(b.acc) && b.acc > maxAccM)) return { ok: false, why: 'accuracy' };
    if (maxAgeMs && ((finite(a.ts) && now - a.ts > maxAgeMs) || (finite(b.ts) && now - b.ts > maxAgeMs))) return { ok: false, why: 'stale' };
    const va = motionVector(a), vb = motionVector(b);
    if (!va.ok) return { ok: false, why: va.why };
    if (!vb.ok) return { ok: false, why: vb.why };
    const dNow = distanceM(a, b);
    if (!(dNow <= maxRangeM)) return { ok: false, why: 'range' };
    const off = offsetM(a, b);
    const ta = Math.max(0, now - (finite(a.ts) ? a.ts : now)) / 1000, tb = Math.max(0, now - (finite(b.ts) ? b.ts : now)) / 1000;
    const px = off.x + vb.vx * tb - va.vx * ta, py = off.y + vb.vy * tb - va.vy * ta;
    const wx = vb.vx - va.vx, wy = vb.vy - va.vy, w2 = wx * wx + wy * wy;
    if (w2 < CPA.minRelMs * CPA.minRelMs) return { ok: false, why: va.still && vb.still ? 'still' : 'parallel' };
    const t = -(px * wx + py * wy) / w2;
    if (t <= 0) return { ok: false, why: 'diverging' };
    if (t * 1000 > maxTcpaMs) return { ok: false, why: 'late' };
    const dx = px + wx * t, dy = py + wy * t, dCpa = Math.hypot(dx, dy);
    const ref = va.still ? validHeading(a.heading) : a.cog;
    const side = dCpa < CPA.sideMinM || ref == null ? null : relativeSide((Math.atan2(dx, dy) / RAD + 360) % 360, ref);
    return { ok: true, dCpaM: dCpa, tCpaMs: t * 1000, side, dNowM: dNow };
  }
  // tempo a parole: «meno di 1 min», «12 min» (minuti esatti: durationWords arrotonda a 5), «1 h 20 min»; non valido → null
  function tcpaWords(ms) {
    if (!finite(ms) || ms < 0) return null;
    if (ms < MIN_MS) return 'meno di 1 min';
    const min = Math.round(ms / MIN_MS);
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h` + (min % 60 ? ` ${min % 60} min` : '');
  }
  // «passerà a dritta, a 0,3 NM tra 12 min», senza lato «passerà a 8 m tra 12 min»; fmt = unitFmt() o C_FMT
  function passWords(res, fmt = C_FMT) {
    if (!res || !res.ok) return null;
    const d = (fmt || C_FMT).dist(res.dCpaM), t = tcpaWords(res.tCpaMs);
    if (d == null || t == null) return null;
    return `passerà ${res.side ? `a ${res.side.side}, ` : ''}a ${d} tra ${t}`;
  }
  // riga dell'incrocio fra due navi: «incrocio a dritta 117°, a 1,3 NM tra 10 min»
  function crossWords(res, fmt = C_FMT) {
    if (!res || !res.ok) return null;
    const d = (fmt || C_FMT).dist(res.dCpaM), t = tcpaWords(res.tCpaMs);
    if (d == null || t == null) return null;
    return `incrocio ${res.side ? `${sideWords(res.side)}, ` : ''}a ${d} tra ${t}`;
  }
  // posizione dell'utente da GeolocationCoordinates (accuracy in m, speed in m/s: negativa o non finita → null), mai eccezioni
  function userPos(coords, t) {
    if (!coords || typeof coords !== 'object') return null;
    const p = { lat: coords.latitude, lon: coords.longitude };
    if (!okLatLon(p) || Math.abs(p.lon) > 180) return null;
    return { lat: p.lat, lon: p.lon, acc: finite(coords.accuracy) && coords.accuracy >= 0 ? coords.accuracy : null,
      speed: finite(coords.speed) && coords.speed >= 0 ? coords.speed : null, t };
  }
  // L'utente è fermo? Con la velocità del GPS (fino a 0,5 m/s); senza, dallo spostamento fra l'ultimo fix e il più vecchio
  // fra 10 s e 2 min prima (fermo se entro il massimo della precisione o 20 m, o sotto 0,5 m/s); un solo fix senza velocità
  // = fermo (computer o Wi-Fi). → { still: true|false|null, speedMs, why: 'speed'|'moved'|'single'|'none' }
  function observerState(fixes, now) {
    const f = Array.isArray(fixes) && fixes.length ? fixes[fixes.length - 1] : null;
    if (!f) return { still: null, speedMs: null, why: 'none' };
    if (finite(f.speed)) return { still: f.speed <= NEARME.userStillMs, speedMs: f.speed, why: 'speed' };
    const g = fixes.find(x => x !== f && finite(x.t) && finite(f.t) && f.t - x.t >= 10000 && f.t - x.t <= 2 * MIN_MS);
    if (!g) return { still: true, speedMs: null, why: 'single' };
    const d = distanceM(g, f), v = d / ((f.t - g.t) / 1000);
    return { still: d <= Math.max(finite(g.acc) ? g.acc : 0, finite(f.acc) ? f.acc : 0, 20) || v <= NEARME.userStillMs, speedMs: v, why: 'moved' };
  }
  // Fix dell'utente tenuti per tempo, non per numero: il nuovo sostituisce l'ultimo se dista meno di fixGapMs dal penultimo
  // (così con fix al secondo restano punti ogni ~5 s), via quelli oltre fixAgeMs e al più fixMax. Non modifica l'array dato.
  function keepFixes(fixes, p) {
    const out = Array.isArray(fixes) ? fixes.slice() : [];
    const n = out.length;
    if (n >= 2 && finite(p.t) && finite(out[n - 2].t) && p.t - out[n - 2].t < NEARME.fixGapMs) out[n - 1] = p; else out.push(p);
    while (out.length > 1 && finite(p.t) && finite(out[0].t) && p.t - out[0].t > NEARME.fixAgeMs) out.shift();
    while (out.length > NEARME.fixMax) out.shift();
    return out;
  }
  // Direzione del telefono (0-360, nord magnetico) da un evento di orientamento. iPhone: webkitCompassHeading (lato alto);
  // altrimenti alpha assoluta. In piedi (|beta| ≥ 45) la direzione è quella del retro (fotocamera), in piano quella del lato
  // alto dello schermo, corretta con screenAngle. null senza dati.
  function phoneHeading(ev, screenAngle = 0) {
    if (!ev || typeof ev !== 'object') return null;
    const sa = finite(screenAngle) ? screenAngle : 0, upright = finite(ev.beta) && Math.abs(ev.beta) >= 45;
    const mode = upright ? 'upright' : 'flat';
    if (finite(ev.webkitCompassHeading)) {
      const base = ((ev.webkitCompassHeading % 360) + 360) % 360;
      return { deg: upright ? base : (base + sa) % 360, mode, src: 'ios', accDeg: finite(ev.webkitCompassAccuracy) ? ev.webkitCompassAccuracy : null };
    }
    if (!finite(ev.alpha)) return null;
    let deg;
    if (upright) {
      const A = ev.alpha * RAD, B = ev.beta * RAD, G = (finite(ev.gamma) ? ev.gamma : 0) * RAD;
      const vx = -Math.cos(A) * Math.sin(G) - Math.sin(A) * Math.sin(B) * Math.cos(G);
      const vy = -Math.sin(A) * Math.sin(G) + Math.cos(A) * Math.sin(B) * Math.cos(G);
      deg = (Math.atan2(vx, vy) / RAD + 360) % 360;
    } else deg = (((360 - ev.alpha + sa) % 360) + 360) % 360;
    return { deg, mode, src: 'abs', accDeg: null };
  }
  // media esponenziale sui versori (niente salti attraverso 0/360): prev = null o { x, y, deg }
  function smoothHeading(prev, deg, k = 0.3) {
    const x = Math.sin(deg * RAD), y = Math.cos(deg * RAD);
    const nx = prev ? prev.x * (1 - k) + x * k : x, ny = prev ? prev.y * (1 - k) + y * k : y;
    return { x: nx, y: ny, deg: (Math.atan2(nx, ny) / RAD + 360) % 360 };
  }
  // differenza con segno b − h in [−180, 180)
  const angleOff = (b, h) => ((b - h) % 360 + 540) % 360 - 180;
  // righe { mmsi, d, b } nel cono di ±halfDeg attorno a heading, dalla più vicina (a pari distanza l'MMSI); total = tutte nel cono
  function coneShips(rows, heading, { halfDeg = NEARME.coneDeg, max = NEARME.max } = {}) {
    if (!Array.isArray(rows) || !finite(heading)) return { total: 0, rows: [] };
    const inCone = rows.filter(r => r && finite(r.b) && Math.abs(angleOff(r.b, heading)) <= halfDeg + 1e-9)
      .sort((a, b) => a.d - b.d || a.mmsi - b.mmsi);
    return { total: inCone.length, rows: inCone.slice(0, Math.max(0, max)) };
  }
  // Avviso «una nave passerà entro distM nei prossimi tcpaMs» (solo in memoria): stato nuovo a ogni chiamata, per nave.
  // Un evento a ogni ingresso sotto la soglia, silenzio ALERT.settleMs per nave, riarmo con isteresi o quando la nave è passata
  // (diverging); un risultato non valido per dati (no-speed, stale, range…) non riarma. → { st, event | null }
  function cpaAlertStep(st, res, { distM, tcpaMs } = {}, now, mmsi, fixTs) {
    const s = st ? { ...st } : { armed: true, last: -Infinity };
    const ok = res && res.ok;
    const hit = ok && res.dCpaM <= distM && res.tCpaMs <= tcpaMs;
    let event = null;
    if (hit) {
      if (s.armed && now - s.last >= CPA_ALERT.settleMs) {
        s.armed = false; s.last = now;
        event = { id: `${mmsi}:cpa:${fixTs}`, mmsi, dCpaM: res.dCpaM, tCpaMs: res.tCpaMs, side: res.side };
      }
    } else if ((!ok && res && res.why === 'diverging')
      || (ok && (res.dCpaM > distM + Math.max(CPA_ALERT.hystMinM, distM * CPA_ALERT.hystFrac) || res.tCpaMs > tcpaMs + CPA_ALERT.hystMs))) s.armed = true;
    return { st: s, event };
  }


  return { TYPES, typeOf, typeName, validHeading, heading, symbol, stopped, decodeEta, matchesQuery, SOURCE_LABEL, SRC_SOURCE, sourceKey,
    SOURCE_CREDIT, SOURCE_ORDER, creditNames, creditsHtml, sourcesLine, sourcesWords, toMs, isNewer, STATIC_FIELDS, mergeFeatures,
    clockSample, createClock, includeParam, DEFAULT_LIMITS, normLimits, validSog, isStill, retentionMs, ageMs, fadeOpacity, ageStyle, formatAge, ageClass,
    KN, R_EARTH, ANIM_DELAY_MS, estimateLimitMs, canEstimate, rhumbDestination, project, lerpAngle, interpolate, pushFix, positionAt, playbackTime, metersPerPixel, approach, animPriority, pickAnimated, frameInterval, inViewBox, boundsBox,
    SAMPLER, idleBand, crossTrackM, sampleStep, mergeTrack, SPEED_COLORS, SPEED_ND, speedColor, trailWords, trailExtWords, TRAIL_CREDIT_MAX,
    TRAIL_GAP_MS, arrowIntervalMs, thinTrack, segmentStyle, splitAntimeridian, whyGone,
    OBJECT_KINDS, ATON_TYPES, atonName, atonFloating, beaconKind, beaconState, safetySeverity, OBJ_COLS, encodeObjects, decodeObjects, objectWords, alarmText, decodeAlarms, ALARMS_MAX, OBJ_COLORS,
    COV, cellId, cellOrigin, covStep, covLevel, decodeCoverage, lowSignal,
    healthWords, sparkPath, REPEAT_MS, repeatOk, LONG_RANGE_MAX_MS, LONG_RANGE_LATE_MS, longRangeOk, STREAM_DELAY_MS, delayStep, liveDelayMs,
    TYPE_ALIASES, lengthScale, symbolSpec, turnRate, turnSide, predictorPath, cleanDims, dimFields, packDim, unpackDim, hullPolygon, hullWanted,
    NAV_GROUPS, navGroup, parseFilter, filterKey, acceptedFilterKey, passesFilter, filterCount, FILTER_SAVE_MARK, migrateSavedFilter, savedFilterText,
    MID_NAMES, MMSI_KIND_LABEL, mmsiKind, flagOf, mmsiWords, anomalousMmsi, flagWords, italianRegistries, oneDecimal, knots, NAV_STATUS_LABEL, effectiveStatus, statusWords, hazardCategory,
    etaTime, etaWords, voyageTitle,
    apiList, createRecheck, createFailover, networkDown,
    LOC_COLS, DIM_ZOOM, encodeLocations, decodeLocations, needsNewView, deltaQuery, applyLocations,
    pickRadius, canvasTolerance, nearbyMarkers, distToPolygon, pickTouch, PICK_MAX_ROWS, pickLimit, PICK_MIN_HEIGHT, pickMaxHeight,
    cleanText, isIMO, norm, normQuery, scoreFields, searchScore, compareSearch, insertTop, twinsText, homonymCounts, resultLine,
    noticeState, statusNote, RECENT_MAX, parseRecent, pushRecent,
    FAV_MAX, FAV_ALIAS_MAX, FAV_EMOJI, FAV_EMOJI_NAMES, parseFavs, setFav, removeFav, favLabel, favLine,
    ALERT, ALERT_TYPES, placeLike, alertStep, alertText, parseAlerts, saveAlerts, ALERT_REASONS, validateRule,
    SILENT_HOURS, portMatch, pushHistory, parseHistory, historyGroups, dotThousands,
    ZONE, ZONE_REASONS, parseZones, saveZones, zoneCheck, simplePolygon, zoneBox, zoneLatLngs, zoneLatLngBounds, pointInZone, zoneDistance, segmentCrossesZone, zoneStep, zoneSeed,
    segmentDepth, withoutZone,
    restoreAt, UNITS, parseUnits, fmtSpeed, fmtDist, fmtCoord, coordWords, compass8, VIEW_MAX, parseViews, saveViews, saverSuggested, moveWords, zoomWords, stackGroups, stackSpread,
    sheetStops, snapStop, listRows, panToKeepVisible,
    parseLink, viewHash, linkUrl, followPan,
    filterQuery, RIBBON, ribbonState, ribbonApply, filterWithin, previewCount, formatCount, showLabel, activeChips, withoutChip,
    LABEL, labelLine, estimateLabelSize, labelRect, rectsOverlap, declutter, LABEL_POS, labelCandidates, LABEL_FIELDS, labelLines, parseLabelPrefs, labelClass, labelScore,
    C_FMT, distanceM, bearingDeg, relativeSide, sideWords, compassWords, bearingText, nearWords, nearShips, circleInBox,
    nauticalZone, offsetText, shipTimeWords, COUNTRY_TZ, NOT_LOCODE, locodeZone, portTimeWords,
    decodeSeas, seaAt, nearestPort, placeWords, WX_CELL, wxCell, WMO_IT, weatherWords,
    ROUTE, PORT_CHECK, DEST_NOISE, nameKey, portNameKeys, decodePorts, destParts, choosePort, findPort, rhumbBearing, rhumbDistanceM, gcPoint,
    portRoute, thinMarks, unwrapLon, dayLabel, portEstimate, durationWords, flagEmoji, arrivalWords, PORT_NOT_FOUND, PORT_RULE, portWords,
    historyWords, inPortWords, voyageWords, balticFromBrowser,
    CPA, NEARME, CPA_ALERT, motionVector, cpa, tcpaWords, passWords, crossWords, userPos, observerState, keepFixes, phoneHeading, smoothHeading,
    angleOff, coneShips, cpaAlertStep };
});
