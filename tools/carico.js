#!/usr/bin/env node
// Carico di lavoro ripetibile per misurare memoria e tempi di server.js (Piano: punti 21, 22, 4).
// Carica server.js NELLO STESSO processo, gli fa arrivare N navi sintetiche da un finto aisstream locale,
// misura memoria e risposte di /api/locations a zoom mondo e zoom porto, poi termina: così
// `node --cpu-prof` / `--heap-prof` (e flameox, che li usa) profilano proprio server.js.
//
//   node tools/carico.js [--navi 30000] [--richieste 100] [--json risultato.json] [--registra "etichetta"]
//                        [--filtro "types=tanker"] [--cerca "NAVE 1"] [--snapshot] [--formato 2 [--dim]] [--delta [--spostate 5]]
//                        [--scia R] [--fantasmi] [--oltre] [--copertura C] [--stream C [--durata S] [--viste V]] [--salute]
//                        [--barentswatch N [--durata S]] [--digitraffic N [--durata S]] [--archivio [--ore N]]
//                        [--rade [--giorni N] [--rade-navi N] [--rade-oscilla F]] [--replay [--ore N]]
//
// --barentswatch N (gruppo 6, lotto C, Piano 91): dopo le viste un finto BarentsWatch locale (test/finto-barentswatch.js,
// token e flusso NDJSON) manda N oggetti «Full» al secondo per --durata S secondi (default 60) di navi sintetiche in Norvegia
// (seme fisso, al più 5.000: ognuna ogni ~5.000 / N s, che si sposta di ~55 m); il server le legge da sources/barentswatch.js
// come in produzione (fetch e lettura a stream). Stampa CPU per messaggio del server (CPU del processo meno il tempo del
// generatore, misurato, e meno la CPU di fondo di una finestra senza messaggi lunga min(S, 10) s subito prima: limite
// superiore, client HTTP e server nello stesso processo), % di un core, accettati/doppioni, RSS e heap in più.
// --digitraffic N (gruppo 6, lotto B, Piano 89): server.js con AIS_SOURCES=aisstream,digitraffic contro un broker MQTT finto
// (test/finto-mqtt.js) nello stesso processo, senza semina REST. Dopo le viste due finestre di --durata S secondi: la prima
// con il solo aisstream a 95 messaggi/s (posizioni delle navi caricate), la seconda con in più N messaggi/s di Digitraffic
// (80 % location, 20 % metadata, N × 20 navi del Baltico: ognuna circa ogni 20 s). Stampa CPU del processo (% di un core) e
// RSS di ciascuna finestra e la CPU in più per messaggio di Digitraffic (µs); generatore e broker sono nello stesso
// processo: un limite superiore.
//
// --stream C (gruppo 5, lotto A, punto 54): diretta SSE contro polling dei delta, a tempo compresso 10 volte (STREAM_PUSH_MS
// di STREAM_DEFAULTS / 10, 1 s = 10 s veri dalla revisione 1, e ping 2,5 s = 25 s veri; polling ogni 1,5 s = 15 s veri). C client SSE sulla vista porto e C/5 sulla regione
// (Europa), più un client in polling per vista con lo stesso generatore: le navi della regione trasmettono come ITU-R M.1371
// con metà dei messaggi ricevuti (in moto un report ogni ~20 s, ferme ogni 180 s, tempo vero) per --durata S secondi (60 =
// 10 min veri). Stampa KB per client all'ora (vera) della diretta e del polling (corpi gzip più intestazioni) e il rapporto,
// tempo di un push per gruppo (p50 / p95, computeMs di /api/status), RSS e heap in più con le connessioni aperte (server e
// client nello stesso processo: un limite superiore), CPU del processo e del solo calcolo dei push.
// --viste V (revisione 1, con --stream): V viste in più da un client ciascuna (riquadri di 2° × 2° nella regione), quindi
// 2 + V gruppi: per il tetto STREAM_GROUPS_MAX (20) e il budget di STREAM_BUDGET_MS per giro (gruppi rimandati, giro più lungo).
// --salute (punto 34): costo di FlowHealth.add per messaggio (ns) e della scansione delle navi uniche delle 24 h con 30.000
// posizioni e 100.000 navi sparite (Map sintetiche come quelle di server.js), /api/status ms mediana / p95.
//
// --scia R (lotto A, media-3, punto 20): dopo la prima ricezione R giri di posizioni per nave (tutte in moto, rotte che
// cambiano a ogni giro) con TRACK_MIN_GAP_MS=0 e TRACK_MOVING_MS=0, così ogni report è un fix: con R = 61 scia piena (60
// fix per nave). Le viste si misurano dopo; stampa la memoria in più per la scia (heap + arrayBuffers, dove stanno gli
// Int32Array: MB ogni 1000 navi, misurata anche ogni 1000 navi con scia nel primo giro), track di /api/status e /api/track
// ms mediana / p95 su navi a caso. RSS comprende anche il generatore (1,8 M messaggi nello stesso processo).
// --fantasmi (punto 45): STALE_MOVING_MS e STALE_STILL_MS di 20 s, pulizia ogni secondo: dopo le viste tutte le navi
// diventano navi sparite; heap con i fantasmi, /api/ghosts del porto e del mondo (ms mediana / p95, KB gzip).
// --oltre (lotto A, media-4, punti 17 e 19): dopo le viste 10.000 boe e fari, 2.000 stazioni base, 50 aerei SAR e 20
// radiofari (metà attivi) dal finto aisstream; heap e RSS in più, /api/objects del porto e del mondo con la cache (la stessa
// richiesta ripetuta) e senza (limit diverso a ogni richiesta: ogni chiave è nuova), /api/coverage del porto a 0,25°,
// dell'Europa a 1° e del mondo a 4° senza cache (ms mediana / p95, KB gzip).
// --copertura C (punto 19): dopo le viste C posizioni di un radiofaro in prova in C celle da 0,25° diverse (per il tetto
// della copertura, 200.000 sulla VM): heap in più, coverage di /api/status e la vista mondo fmt=2 (con cov) dopo;
// /api/coverage del mondo a 4° e chiesto a 0,25° senza cache (limit diverso a ogni richiesta) e del quasi mondo con un bbox
// diverso a ogni richiesta (utenti diversi: revisione 5, con il passo 4 la cache si trova).
//
// --delta (lotto C, punti 21 e 66): dopo le viste prende la risposta completa fmt=2 di porto, regione (Europa, senza
// campione) e mondo, sposta il 5 % delle navi (un nuovo PositionReport ciascuna) e misura N richieste since= della stessa
// vista: KB gzip del delta contro la completa, righe e rimozioni, ms mediana e p95 (il mondo è un campione: completa).
// --spostate P (revisione 7, con --delta): percentuale di navi spostate, da 1 a 100 (default 5). «Tolte inutili»
// (revisione 9) = MMSI in removed che la risposta completa di prima non aveva (la pagina non li ha: costo del riquadro
// esterno e del registro). La vista «stretto» (dentro Rotterdam, zoom 14 circa) misura il riquadro esterno nei porti affollati.
// --formato 2 (lotto C, punto 21) chiede le viste nel formato compatto (fmt=2) invece del GeoJSON: stesse colonne della
// tabella, così le due righe si confrontano (soglia: mondo gzip ≤ 70 % del GeoJSON, docs/prestazioni.md).
// --dim (unione dei lotti A e C, con --formato 2 o --delta): viste e delta con dim=1, come la pagina da zoom 13 (dimensioni
// A-D nelle righe; le navi sintetiche le hanno tutte).
// --archivio (punti 100 e 102, archive.js): (a) prima, un Archive su file temporaneo con ora finta (non aspetta niente: 120 flush da
// 30 s simulati = 1 h): --navi navi sintetiche (70 % in moto con una posizione al minuto, 30 % ferme in 50 porti finti con
// una posizione ogni 3 min), dati statici di ognuna ogni 6 min simulati e il 2 % con la destinazione cambiata; stampa byte di
// file + WAL ogni 10 min simulati, righe per tabella, ms di ogni flush (p50, p95, massimo), CPU per flush e la stima al
// giorno; (b) poi il server vero con ARCHIVE_FILE in una cartella temporanea, con le stesse misure delle viste (la riga di
// --registra si confronta con quella senza --archivio: l'archivio non tocca la vista dalla cache).
// --rade [--giorni N] (punto 98, rade.js; decisione Q5: i «7 giorni di flusso registrato» non esistono, quindi una simulazione,
// nessuna registrazione né chiave, nessun server): un Archive su file temporaneo con ora finta e N giorni (default 7) simulati
// a passi di un'ora, --navi navi sintetiche (60 % in moto; 25 % ferme nei porti finti; 10 % all'ancora per tutto il periodo in
// 20 punti di rada; 5 % di passaggio: ferme 8 ore in un punto a caso e poi altrove). Stampa celle in tabella e byte, ms di
// ogni flush (p50, p95, massimo), CPU e heap, il ricalcolo delle zone (ms) e quante zone: le 20 rade attese e quelle in più
// (le navi di passaggio ferme 5 ore pesano 5: sono zone, la regola della voce 98 alla lettera; decadono in un mese).
// --rade-navi N (default 3 = ARCHIVE_RADE_NAVI; 1 = come prima della colonna n) e, nel risultato, `zone.bloccoMaxMs` (il tratto più
// lungo senza cessioni al ciclo degli eventi durante il ricalcolo, con un giro di setImmediate in parallelo) e `zone.fettaMaxMs`.
// --replay [--ore N] (voce 61, replay.js; nessun server, nessuna rete): un ReplayStore su cartella temporanea con ora finta,
// --navi navi sintetiche (70 % in moto a 6-20 kn, che avanzano a ogni giro con una posizione ogni 5-60 s; 30 % ferme, per metà
// in 200 porti con una posizione ogni 3 min e per metà all'ancora; coordinate raggruppate su 400 centri come le rotte vere) e un
// giro ogni 2 minuti per N ore (default 2; 60 giri = 2 h). Stampa byte per giro (media e massimo), MB al giorno (× 720 giri;
// soglia dell'Architect 280 MB/giorno, sopra si passa al formato 2), GB in 7 giorni, ms di ogni giro (CPU sul ciclo principale
// + compressione nel thread pool) e le letture di /api/replay (`at` + `replayAt` con il riquadro del mondo, campione a 6.000,
// e con un riquadro da porto): ms p50 / p95.
// --filtro aggiunge una terza misura: la vista mondo con quei parametri di filtro (punto 9), solo stampata e nel JSON
// (la riga di --registra resta quella delle viste senza filtro). --cerca misura allo stesso modo /api/search con quel testo
// (punto 12: punteggio di tutte le navi e ordinamento delle corrispondenze; i nomi sintetici sono «NAVE <n>»).
// --snapshot (punto 22) avvia server.js con SNAPSHOT_FILE in una cartella temporanea e, dopo le viste, misura un
// salvataggio dei dati statici (saveSnapshot di server.js) e il ripristino dello stesso file (restoreBuffer e
// mergeBatched di snapshot.js, come all'avvio): ms, blocco massimo del ciclo degli eventi (monitorEventLoopDelay) e KB gzip.
// --registra aggiunge una riga alla tabella di docs/prestazioni.md. Le navi sono generate con un seme
// fisso: due misure con gli stessi parametri usano gli stessi dati. Procedura in docs/prestazioni.md.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { WebSocketServer } = require('ws');

const ROOT = path.join(__dirname, '..');
// Porti con navi addensate (30% del totale); le altre sono sparse sui mari.
const PORTS = [
  { name: 'Rotterdam', lat: 51.95, lon: 4.05 }, { name: 'Singapore', lat: 1.26, lon: 103.82 },
  { name: 'Shanghai', lat: 31.35, lon: 121.65 }, { name: 'Genova', lat: 44.40, lon: 8.92 },
  { name: 'Houston', lat: 29.60, lon: -94.95 }, { name: 'Pireo', lat: 37.94, lon: 23.62 },
];
const PORT_BBOX = '3.5,51.7,4.6,52.2';                 // vista porto: Rotterdam
const WORLD_BBOX = '-180,-90,180,90';                  // vista mondo, come la pagina a zoom basso
const REGION_BBOX = '-10,30,40,60';                    // Europa (Rotterdam, Genova, Pireo): grande ma senza campione
const NARROW_BBOX = '4.0,51.93,4.1,51.97';             // porto affollato a zoom 14 circa (revisione 9), solo con --delta
// 71 e 84: cargo e petroliera con carico pericoloso (categorie X e OS, punto 46), per --filtro "hazard=1"
const TYPES = [71, 70, 70, 84, 80, 60, 30, 37, 52, 0];

function args(argv) {
  const o = { navi: 30000, richieste: 100, json: null, registra: null, filtro: null, cerca: null, snapshot: false, formato: 1, delta: false, spostate: 5, dim: false,
    scia: 0, fantasmi: false, oltre: false, copertura: 0, stream: 0, durata: 60, viste: 0, salute: false, barentswatch: 0,
    digitraffic: 0, archivio: false, ore: 2, rade: false, replay: false, giorni: 7, 'rade-navi': 3, 'rade-oscilla': 0 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (!(k in o)) throw new Error(`opzione sconosciuta: ${argv[i]}`);
    if (['snapshot', 'delta', 'dim', 'fantasmi', 'oltre', 'salute', 'archivio', 'rade', 'replay'].includes(k)) { o[k] = true; continue; }   // senza valore
    o[k] = ['navi', 'richieste', 'formato', 'spostate', 'scia', 'copertura', 'stream', 'durata', 'viste', 'barentswatch',
      'digitraffic', 'ore', 'giorni', 'rade-navi', 'rade-oscilla'].includes(k) ? Number(argv[++i]) : argv[++i];
  }
  if (o.formato !== 1 && o.formato !== 2) throw new Error('--formato vuole 1 (GeoJSON) o 2 (fmt=2)');
  if (o.dim && o.formato !== 2 && !o.delta) throw new Error('--dim vale con --formato 2 o --delta');
  if (!(o.spostate >= 1 && o.spostate <= 100)) throw new Error('--spostate vuole una percentuale da 1 a 100');
  if (!(o.navi > 0) || !(o.richieste > 0)) throw new Error('--navi e --richieste devono essere numeri positivi');
  if (o.filtro !== null && !o.filtro) throw new Error('--filtro vuole i parametri, es. --filtro "types=tanker"');
  if (o.cerca !== null && !o.cerca) throw new Error('--cerca vuole il testo da cercare, es. --cerca "NAVE 1"');
  if (!(Number.isInteger(o.scia) && o.scia >= 0 && o.scia <= 200)) throw new Error('--scia vuole il numero di giri, da 1 a 200');
  if (!(Number.isInteger(o.copertura) && o.copertura >= 0 && o.copertura <= 1000000)) throw new Error('--copertura vuole il numero di celle, da 1 a 1.000.000');
  if (!(Number.isInteger(o.stream) && o.stream >= 0 && o.stream <= 1000)) throw new Error('--stream vuole il numero di client, da 1 a 1000');
  if (!(Number.isInteger(o.ore) && o.ore >= 2 && o.ore <= 48)) throw new Error(o.replay && !o.archivio ? '--ore con --replay vuole le ore simulate dei giri da 2 minuti, intere, da 2 a 48' : '--ore vuole le ore simulate di --archivio, intere, da 2 a 48 (serve almeno un\'ora chiusa per scrivere i passaggi)');
  if (!(Number.isInteger(o.giorni) && o.giorni >= 1 && o.giorni <= 60)) throw new Error('--giorni vuole i giorni simulati di --rade, interi, da 1 a 60');
  if (!(o['rade-oscilla'] >= 0 && o['rade-oscilla'] <= 1)) throw new Error('--rade-oscilla vuole la frazione (0-1) di navi che oscillano all\'ancora fra celle vicine');
  if (!(Number.isInteger(o['rade-navi']) && o['rade-navi'] >= 1 && o['rade-navi'] <= 100)) throw new Error('--rade-navi vuole le navi distinte minime di una zona (ARCHIVE_RADE_NAVI), intere, da 1 a 100; 1 = il comportamento di prima');
  if (!(o.durata >= 5 && o.durata <= 3600)) throw new Error('--durata vuole i secondi della misura, da 5 a 3600');
  if (!(Number.isInteger(o.viste) && o.viste >= 0 && o.viste <= 100)) throw new Error('--viste vuole il numero di viste in più, da 0 a 100');
  if (o.viste && !o.stream) throw new Error('--viste vale con --stream');
  if (!(Number.isInteger(o.barentswatch) && o.barentswatch >= 0 && o.barentswatch <= 2000)) throw new Error('--barentswatch vuole i messaggi al secondo, da 1 a 2000');
  if (!(Number.isInteger(o.digitraffic) && o.digitraffic >= 0 && o.digitraffic <= 2000)) throw new Error('--digitraffic vuole i messaggi al secondo, da 1 a 2000 (0 o assente = spento)');
  return o;
}

// Generatore pseudo-casuale con seme fisso (mulberry32): stessi dati a ogni misura.
function rng(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function* ships(n) {
  const r = rng(20261124);
  for (let i = 0; i < n; i++) {
    const mmsi = 200000000 + i * 37 + Math.floor(r() * 30);
    let lat, lon;
    if (r() < 0.3) {
      const p = PORTS[Math.floor(r() * PORTS.length)];
      lat = p.lat + (r() - 0.5) * 0.4; lon = p.lon + (r() - 0.5) * 0.8;
    } else {
      lat = -60 + r() * 130; lon = -180 + r() * 360;
    }
    const sog = r() < 0.4 ? 0 : Math.round(r() * 220) / 10;
    yield {
      position: { MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: `NAVE ${i}` },
        Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: sog, Cog: Math.round(r() * 3599) / 10,
          NavigationalStatus: sog ? 0 : 5, TrueHeading: Math.floor(r() * 360), Valid: true } } },
      static: { MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi, ShipName: `NAVE ${i}` },
        Message: { ShipStaticData: { Name: `NAVE ${i}`, ImoNumber: 9000000 + i, CallSign: `C${i}`,
          Type: TYPES[i % TYPES.length], Destination: 'PORTO', MaximumStaticDraught: 8.5,
          Dimension: { A: 100, B: 20, C: 10, D: 10 }, Eta: { Month: 12, Day: 1, Hour: 12, Minute: 0 } } } },
    };
  }
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  s.on('error', reject);
});

function request(port, pathname, gzip) {
  return new Promise((resolve, reject) => {
    const t0 = process.hrtime.bigint();
    // agent: false = connessione diretta, anche con NODE_USE_ENV_PROXY e un proxy nell'ambiente
    http.get({ host: '127.0.0.1', port, path: pathname, agent: false, headers: gzip ? { 'Accept-Encoding': 'gzip' } : {} }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

const percentile = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const mb = b => round(b / 1048576);
const signed = x => (x >= 0 ? '+' : '') + x;   // differenza con un segno solo (−31,9, non «+-31.9»)
let DIM = '';   // '&dim=1' con --dim

// fmt: 1 = GeoJSON, 2 = formato compatto (righe in rows)
async function view(port, bbox, n, fmt = 1) {
  const url = `/api/locations?bbox=${bbox}${fmt === 2 ? DIM + '&fmt=2' : ''}`;
  const raw = await request(port, url, false);
  const fc = JSON.parse(raw.body.toString('utf8'));
  const times = [];
  let gz = 0;
  for (let i = 0; i < n; i++) {
    const r = await request(port, url, true);
    times.push(r.ms); gz = r.body.length;
  }
  return { navi: (fc.rows || fc.features).length, totale: fc.total, kb: round(raw.body.length / 1024), kbGzip: round(gz / 1024),
    msMediana: round(percentile(times, 0.5)), msP95: round(percentile(times, 0.95)) };
}

// /api/search?q=testo (punto 12), n richieste con gzip come la pagina
async function searchTimes(port, text, n) {
  const url = '/api/search?q=' + encodeURIComponent(text), times = [];
  const list = JSON.parse((await request(port, url, false)).body.toString('utf8'));
  let gz = 0;
  for (let i = 0; i < n; i++) { const r = await request(port, url, true); times.push(r.ms); gz = r.body.length; }
  return { risultati: list.length, kbGzip: round(gz / 1024), msMediana: round(percentile(times, 0.5)), msP95: round(percentile(times, 0.95)) };
}

// Indici delle navi spostate per --delta: pct % distribuite uniformemente (5 % = una ogni 20, la 0, la 20, …)
const movedIndexes = (n, pct) => Array.from({ length: n }, (_, i) => i)
  .filter(i => Math.floor(i * pct / 100) !== Math.floor((i - 1) * pct / 100));

// Lotto C: delta (since=) di una vista dopo lo spostamento del 5 % (--spostate) delle navi. before: risposte complete fmt=2 prese prima
// dello spostamento ({ nome: { bbox, body } }); dopo lo spostamento: n richieste since=time&boot=boot per vista e una
// completa (gzip) per il confronto.
async function deltaTimes(port, before, n) {
  const out = {};
  for (const [name, { bbox, body }] of Object.entries(before)) {
    const url = `/api/locations?bbox=${bbox}${DIM}&fmt=2&since=${body.time}&boot=${body.boot}`;
    const times = [];
    let gz = 0, d = null;
    for (let i = 0; i < n; i++) {
      const r = await request(port, url, true);
      times.push(r.ms); gz = r.body.length;
      if (!d) d = JSON.parse(require('node:zlib').gunzipSync(r.body).toString('utf8'));
    }
    const fullGz = (await request(port, `/api/locations?bbox=${bbox}${DIM}&fmt=2`, true)).body.length;
    const had = new Set(body.rows.map(r => r[0]));
    out[name] = { delta: d.full === false, righe: d.rows.length, tolte: (d.removed || []).length, totale: d.total,
      tolteInutili: (d.removed || []).filter(m => !had.has(m)).length,
      kbGzip: round(gz / 1024, 2), kbGzipCompleta: round(fullGz / 1024), percento: round(gz / fullGz * 100),
      msMediana: round(percentile(times, 0.5), 2), msP95: round(percentile(times, 0.95), 2) };
  }
  return out;
}

// Blocco massimo del ciclo degli eventi durante fn (ms, risoluzione 10 ms) e durata di fn
async function measureBlocking(fn) {
  global.gc?.();   // con --expose-gc la raccolta dei rifiuti delle misure precedenti non cade dentro questa
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  const t0 = process.hrtime.bigint();
  const value = await fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  await new Promise(r => setTimeout(r, 30));   // l'ultimo campione del monitor
  h.disable();
  return { value, ms: round(ms), maxBlockMs: round(Math.max(0, h.max / 1e6 - 10)) };
}

// Punto 22: un salvataggio dei dati statici di server.js e il ripristino dello stesso file come all'avvio
async function snapshotTimes(server, file) {
  const snap = require(path.join(ROOT, 'snapshot.js'));
  const save = await measureBlocking(() => server.saveSnapshot());
  const buf = fs.readFileSync(file);
  const restore = await measureBlocking(async () => snap.mergeBatched(new Map(), await snap.restoreBuffer(buf), () => {}));
  return { navi: restore.value, kbGzip: round(buf.length / 1024),
    salvataggio: { ms: save.ms, bloccoMaxMs: save.maxBlockMs }, ripristino: { ms: restore.ms, bloccoMaxMs: restore.maxBlockMs } };
}

// Lotto A, --scia: R giri di una posizione per nave, tutte in moto (almeno 5 kn) con la rotta che cambia a ogni giro;
// spostamento di 0,001° di longitudine per giro (al massimo 111 m) (sotto il salto di position-check.js). Memoria (heap dopo gc) misurata
// ogni 1000 navi del primo giro (curva) e alla fine.
async function sciaRounds(port, ws, list, o, base) {
  const waitMessages = async n => {
    for (;;) {
      if (JSON.parse((await request(port, '/api/status', false)).body).messages >= n) return;
      await new Promise(r => setTimeout(r, 20));
    }
  };
  let sent = JSON.parse((await request(port, '/api/status', false)).body).messages;
  const curva = [];
  for (let k = 1; k <= o.scia; k++) {
    for (let i = 0; i < list.length; i++) {
      const m = JSON.parse(JSON.stringify(list[i].position)), p = m.Message.PositionReport;
      p.Longitude = ((p.Longitude + 180 + 0.001 * k) % 360) - 180;
      p.Sog = Math.max(5, p.Sog); p.NavigationalStatus = 0; p.Cog = (p.Cog + k * 7) % 360;
      ws.send(JSON.stringify(m)); sent++;
      if (k === 1 && (i + 1) % 1000 === 0 && (i + 1) <= 10000) {
        await waitMessages(sent); global.gc?.();
        const m = process.memoryUsage();
        curva.push(round((m.heapUsed + m.arrayBuffers - base.heapUsed - base.arrayBuffers) / 1048576 / (i + 1) * 1000, 2));
      }
    }
    await waitMessages(sent);
  }
  global.gc?.();
  const memAfter = process.memoryUsage();
  // i buffer delle scie (Int32Array) stanno fuori dall'heap di V8: contano in arrayBuffers
  return { memAfter, curva, mbOgni1000: round((memAfter.heapUsed + memAfter.arrayBuffers - base.heapUsed - base.arrayBuffers) / 1048576 / list.length * 1000, 2) };
}
// /api/track su n navi a caso (seme fisso): righe, KB gzip, ms mediana e p95
async function trackTimes(port, list, n) {
  const r = rng(7), times = [];
  let righe = 0, gz = 0;
  for (let i = 0; i < n; i++) {
    const mmsi = list[Math.floor(r() * list.length)].position.MetaData.MMSI;
    const res = await request(port, `/api/track?mmsi=${mmsi}`, true);
    times.push(res.ms); gz = res.body.length;
    // sotto 1 KB /api/track risponde senza gzip (revisione del lotto A, 7): gzip solo se il corpo inizia con 1f 8b
    const raw = res.body[0] === 0x1f && res.body[1] === 0x8b ? require('node:zlib').gunzipSync(res.body) : res.body;
    righe = JSON.parse(raw.toString('utf8')).rows.length;
  }
  return { righe, kbGzip: round(gz / 1024, 2), msMediana: round(percentile(times, 0.5), 2), msP95: round(percentile(times, 0.95), 2) };
}
// Lotto A, --fantasmi: aspetta che tutte le navi siano sparite, poi /api/ghosts del porto e del mondo
async function ghostTimes(port, o) {
  const t0 = Date.now();
  for (;;) {
    const st = JSON.parse((await request(port, '/api/status', false)).body);
    if (st.ghosts.size >= o.navi) break;
    if (Date.now() - t0 > 120000) throw new Error(`dopo 2 minuti solo ${st.ghosts.size} navi sparite su ${o.navi}`);
    await new Promise(r => setTimeout(r, 200));
  }
  global.gc?.();
  const mem = process.memoryUsage(), st = JSON.parse((await request(port, '/api/status', false)).body);
  const one = async bbox => {
    const url = `/api/ghosts?bbox=${bbox}&limit=1500`, times = [];
    const body = JSON.parse((await request(port, url, false)).body.toString('utf8'));
    let gz = 0;
    for (let i = 0; i < o.richieste; i++) { const r = await request(port, url, true); times.push(r.ms); gz = r.body.length; }
    return { righe: body.rows.length, totale: body.total, kbGzip: round(gz / 1024), msMediana: round(percentile(times, 0.5), 2),
      msP95: round(percentile(times, 0.95), 2) };
  };
  return { navi: o.navi, size: st.ghosts.size, evicted: st.ghosts.evicted, heapMb: mb(mem.heapUsed), rssMb: mb(mem.rss),
    porto: await one(PORT_BBOX), mondo: await one(WORLD_BBOX) };
}

// Lotto A (media-4), --oltre: oggetti sintetici (seme fisso), metà vicino ai porti e metà sparsi
const OLTRE_COUNTS = Object.freeze({ aton: 10000, base: 2000, air: 50, beacon: 20 });
function* oltreObjects() {
  const r = rng(20261130);
  const where = () => {
    if (r() < 0.5) { const p = PORTS[Math.floor(r() * PORTS.length)]; return [p.lat + (r() - 0.5) * 0.4, p.lon + (r() - 0.5) * 0.8]; }
    return [-60 + r() * 130, -180 + r() * 360];
  };
  for (let i = 0; i < OLTRE_COUNTS.aton; i++) {
    const [lat, lon] = where(), mmsi = 992000000 + i;
    yield { MessageType: 'AidsToNavigationReport', MetaData: { MMSI: mmsi, ShipName: `BOA ${i}` }, Message: { AidsToNavigationReport: {
      UserID: mmsi, Type: 1 + (i % 31), Name: `BOA ${i}`, Latitude: lat, Longitude: lon, VirtualAtoN: i % 10 === 0, OffPosition: false, Valid: true } } };
  }
  for (let i = 0; i < OLTRE_COUNTS.base; i++) {
    const [lat, lon] = where(), mmsi = 2000000 + i;
    yield { MessageType: 'BaseStationReport', MetaData: { MMSI: mmsi }, Message: { BaseStationReport: { UserID: mmsi, Latitude: lat, Longitude: lon, Valid: true } } };
  }
  for (let i = 0; i < OLTRE_COUNTS.air; i++) {
    const [lat, lon] = where(), mmsi = 111000000 + i;
    yield { MessageType: 'StandardSearchAndRescueAircraftReport', MetaData: { MMSI: mmsi }, Message: { StandardSearchAndRescueAircraftReport: {
      UserID: mmsi, Latitude: lat, Longitude: lon, Altitude: 300 + i * 10, Sog: 120, Cog: (i * 37) % 360, Valid: true } } };
  }
  for (let i = 0; i < OLTRE_COUNTS.beacon; i++) {
    const [lat, lon] = where(), mmsi = 970000000 + i;
    yield { MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: i % 2 ? 'SART ACTIVE' : 'SART TEST' }, Message: { PositionReport: {
      UserID: mmsi, Latitude: lat, Longitude: lon, Sog: 0, Cog: 360, NavigationalStatus: i % 2 ? 14 : 15, Valid: true } } };
  }
}
const statusOf = async port => JSON.parse((await request(port, '/api/status', false)).body);
// ms mediana / p95 e KB gzip di n richieste; vary(i) cambia la richiesta i (senza cache) o null (la stessa: con la cache)
async function timesOf(port, url, n, vary = null) {
  const times = [];
  let gz = 0;
  for (let i = 0; i < n; i++) { const r = await request(port, vary ? vary(i) : url, true); times.push(r.ms); gz = r.body.length; }
  const body = JSON.parse((await request(port, url, false)).body.toString('utf8'));
  return { righe: body.rows.length, totale: body.total ?? body.rows.length, passo: body.step, kbGzip: round(gz / 1024, 2),
    msMediana: round(percentile(times, 0.5), 2), msP95: round(percentile(times, 0.95), 2) };
}
async function oltreTimes(port, ws, o) {
  global.gc?.();
  const before = process.memoryUsage(), start = (await statusOf(port)).messages;
  let sent = 0;
  for (const m of oltreObjects()) { ws.send(JSON.stringify(m)); sent++; }
  for (const t0 = Date.now(); (await statusOf(port)).messages < start + sent;) {
    if (Date.now() - t0 > 60000) throw new Error('--oltre: messaggi non elaborati in 60 s');
    await new Promise(r => setTimeout(r, 50));
  }
  global.gc?.();
  const after = process.memoryUsage(), st = await statusOf(port), n = o.richieste;
  const objUrl = bbox => `/api/objects?bbox=${bbox}&kinds=aton,base,air,beacon&limit=1000`;
  const covUrl = (bbox, step) => `/api/coverage?bbox=${bbox}&step=${step}&limit=4000`;
  return { oggetti: st.objects, heapMb: round((after.heapUsed - before.heapUsed) / 1048576, 2),
    rssMb: round((after.rss - before.rss) / 1048576, 1),
    objPorto: await timesOf(port, objUrl(PORT_BBOX), n),
    objPortoSenzaCache: await timesOf(port, objUrl(PORT_BBOX), n, i => objUrl(PORT_BBOX).replace('limit=1000', `limit=${2000 - i}`)),
    objMondo: await timesOf(port, objUrl(WORLD_BBOX), n),
    objMondoSenzaCache: await timesOf(port, objUrl(WORLD_BBOX), n, i => objUrl(WORLD_BBOX).replace('limit=1000', `limit=${2000 - i}`)),
    covPorto: await timesOf(port, covUrl(PORT_BBOX, 0.25), n, i => covUrl(PORT_BBOX, 0.25).replace('limit=4000', `limit=${8000 - i}`)),
    covEuropa: await timesOf(port, covUrl(REGION_BBOX, 1), n, i => covUrl(REGION_BBOX, 1).replace('limit=4000', `limit=${8000 - i}`)),
    covMondo: await timesOf(port, covUrl(WORLD_BBOX, 4), n, i => covUrl(WORLD_BBOX, 4).replace('limit=4000', `limit=${8000 - i}`)) };
}
// --copertura C: C posizioni di un radiofaro in prova (MMSI 970999999) in C celle diverse, riga per riga da -60° di latitudine
async function coperturaTimes(port, ws, o) {
  global.gc?.();
  const before = process.memoryUsage(), start = (await statusOf(port)).messages;
  for (let i = 0; i < o.copertura; i++) {
    const lat = -60 + Math.floor(i / 1440) * 0.25 + 0.1, lon = -180 + (i % 1440) * 0.25 + 0.1;
    ws.send(JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: 970999999 }, Message: { PositionReport: {
      Latitude: lat, Longitude: lon, Sog: 0, Cog: 360, NavigationalStatus: 15, Valid: true } } }));
  }
  for (const t0 = Date.now(); (await statusOf(port)).messages < start + o.copertura;) {
    if (Date.now() - t0 > 120000) throw new Error('--copertura: messaggi non elaborati in 120 s');
    await new Promise(r => setTimeout(r, 100));
  }
  global.gc?.();
  const after = process.memoryUsage(), st = await statusOf(port);
  return { celle: o.copertura, coverage: st.coverage, heapMb: round((after.heapUsed - before.heapUsed) / 1048576, 1),
    arrayBuffersMb: round((after.arrayBuffers - before.arrayBuffers) / 1048576, 1),
    mondo: await view(port, WORLD_BBOX, o.richieste, 2),
    covMondo: await timesOf(port, `/api/coverage?bbox=${WORLD_BBOX}&step=4&limit=4000`, o.richieste,
      i => `/api/coverage?bbox=${WORLD_BBOX}&step=4&limit=${8000 - i}`),
    // revisione 3: il mondo chiesto a 0,25° (la pagina non lo fa, ma chiunque può): il passo scelto subito, niente 200.000 righe
    covMondo025: await timesOf(port, `/api/coverage?bbox=${WORLD_BBOX}&step=0.25&limit=8000`, o.richieste,
      i => `/api/coverage?bbox=${WORLD_BBOX}&step=0.25&limit=${8000 - i}`),
    // revisione 5: vista quasi mondo di utenti diversi (bbox che cambia di 0,3° a ogni richiesta, limit fisso): con il passo 4
    // allineato ai suoi multipli la chiave della cache è la stessa
    covMondoUtenti: await timesOf(port, `/api/coverage?bbox=-170,-80,170,80&step=4&limit=4000`, o.richieste,
      i => `/api/coverage?bbox=${-170 + (i % 10) * 0.3},-80,${170 - (i % 7) * 0.3},80&step=4&limit=4000`) };
}

// --- Gruppo 5, lotto A (punti 54 e 34) ---------------------------------------------------------------------------------
const STREAM_SCALE = 10;   // tempo compresso: 1 s della misura = 10 s veri
const bboxOf = text => text.split(',').map(Number);
const inBbox = ([w, s, e, n], lat, lon) => lat >= s && lat <= n && lon >= w && lon <= e;
// Client SSE senza decodifica: conta i byte arrivati (gzip) da quando la risposta comincia
function sseClient(port, url) {
  return new Promise((resolve, reject) => {
    const c = { bytes: 0, status: 0, close: () => req.destroy() };
    const req = http.get({ host: '127.0.0.1', port, path: url, agent: false, headers: { 'Accept-Encoding': 'gzip' } }, res => {
      c.status = res.statusCode;
      c.bytes += res.rawHeaders.join(': ').length + 20;
      res.on('data', d => { c.bytes += d.length; });
      res.on('error', () => {});
      resolve(c);
    });
    req.on('error', err => (c.status ? null : reject(err)));
  });
}
async function streamTimes(port, ws, list, o) {
  const zlib = require('node:zlib');
  const region = bboxOf(REGION_BBOX);
  // navi della regione: una per una con la prossima ora di trasmissione (in ms della misura)
  const r = rng(54);
  const fleet = list.map(s => ({ msg: JSON.parse(JSON.stringify(s.position)) }))
    .filter(f => { const p = f.msg.Message.PositionReport; return inBbox(region, p.Latitude, p.Longitude); });
  for (const f of fleet) {
    const p = f.msg.Message.PositionReport;
    f.every = (p.Sog > 0 ? 20000 : 180000) / STREAM_SCALE;
    f.due = r() * f.every;
  }
  const views = [['porto', PORT_BBOX, o.stream], ['regione', REGION_BBOX, Math.max(1, Math.round(o.stream / 5))]];
  // revisione 1: viste in più (2° × 2° in griglia sulla regione, da Rotterdam verso est e sud), un client ciascuna
  for (let i = 0; i < o.viste; i++) {
    const w = 0 + (i % 10) * 2, n = 54 - Math.floor(i / 10) * 2;
    views.push([`v${i + 1}`, `${w},${n - 2},${w + 2},${n}`, 1]);
  }
  const status = async () => JSON.parse((await request(port, '/api/status', false)).body).stream;
  const full = async bbox => JSON.parse((await request(port, `/api/locations?bbox=${bbox}&fmt=2`, false)).body.toString('utf8'));
  global.gc?.();
  const mem0 = process.memoryUsage();
  const clients = {};
  for (const [name, bbox, n] of views) {
    clients[name] = [];
    for (let i = 0; i < n; i++) {
      const b = await full(bbox);
      if (b.sampled) throw new Error(`vista ${name} con campione: niente diretta`);
      clients[name].push(await sseClient(port, `/api/stream?bbox=${bbox}&fmt=2&since=${b.time}&boot=${b.boot}`));
    }
  }
  const total = views.reduce((a, v) => a + v[2], 0);
  for (const t0 = Date.now(); (await status()).conns < total;) {
    if (Date.now() - t0 > 20000) throw new Error('connessioni della diretta non aperte');
    await new Promise(res => setTimeout(res, 50));
  }
  global.gc?.();
  const mem1 = process.memoryUsage(), st0 = await status();
  for (const list2 of Object.values(clients)) for (const c of list2) c.bytes = 0;   // da qui conta il regime (intestazioni a parte)
  // polling dei delta con lo stesso generatore, un client per vista
  const poll = {};
  let stop = false;
  for (const [name, bbox] of views) {
    const p = poll[name] = { bytes: 0, requests: 0 };
    let b = await full(bbox);
    (async () => {
      while (!stop) {
        await new Promise(res => setTimeout(res, 15000 / STREAM_SCALE));
        if (stop) break;
        const x = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, agent: false,
          path: `/api/locations?bbox=${bbox}&fmt=2&since=${b.time}&boot=${b.boot}`, headers: { 'Accept-Encoding': 'gzip' } }, res => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => resolve({ body: Buffer.concat(chunks), head: res.rawHeaders.join(': ').length + 20, gz: res.headers['content-encoding'] === 'gzip' }));
        }).on('error', reject));
        p.bytes += x.body.length + x.head; p.requests++;
        b = JSON.parse((x.gz ? zlib.gunzipSync(x.body) : x.body).toString('utf8'));
      }
    })();
  }
  const cpu0 = process.cpuUsage(), t0 = Date.now();
  let sent = 0;
  await new Promise(resolve => {
    const timer = setInterval(() => {
      const now = Date.now() - t0;
      if (now >= o.durata * 1000) { clearInterval(timer); resolve(); return; }
      for (const f of fleet) {
        if (f.due > now) continue;
        f.due += f.every;
        if (r() < 0.5) continue;   // metà dei messaggi ricevuti (decisione 1)
        const p = f.msg.Message.PositionReport;
        if (p.Sog > 0) p.Longitude = Math.min(180, p.Longitude + 0.0002);
        ws.send(JSON.stringify(f.msg)); sent++;
      }
    }, 50);
  });
  stop = true;
  const cpu = process.cpuUsage(cpu0), st1 = await status();
  const hours = o.durata * STREAM_SCALE / 3600;
  const out = { durataS: o.durata, oreVere: round(hours, 3), messaggi: sent, messaggiAlSecondoVeri: round(sent / (o.durata * STREAM_SCALE), 1),
    rssMb: round((mem1.rss - mem0.rss) / 1048576, 1), heapMb: round((mem1.heapUsed - mem0.heapUsed) / 1048576, 1),
    connessioni: st0.conns, gruppi: st0.groups, pushMs: st1.computeMs, rimandati: st1.deferred - st0.deferred, giroMaxMs: st1.tickMs.max,
    budgetMs: st1.budgetMs, pushOgniMs: st1.pushEveryMs,
    cpuMs: round((cpu.user + cpu.system) / 1000), cpuPercento: round((cpu.user + cpu.system) / 1000 / (o.durata * 10), 1),
    pushCpuMs: st1.computeMs.total - st0.computeMs.total, pushes: st1.pushes - st0.pushes, chiuse: st1.closed };
  for (const [name] of views) {
    const cs = clients[name], sse = cs.reduce((a, c) => a + c.bytes, 0) / cs.length;
    out[name] = { client: cs.length, kbOraDiretta: round(sse / 1024 / hours), kbOraPolling: round(poll[name].bytes / 1024 / hours),
      rapporto: round(sse / Math.max(1, poll[name].bytes), 2), richiestePolling: poll[name].requests };
  }
  for (const cs of Object.values(clients)) for (const c of cs) c.close();
  await new Promise(res => setTimeout(res, 300));
  return out;
}
// Gruppo 6, lotto C, --barentswatch N: N oggetti al secondo dal finto BarentsWatch, navi sintetiche in Norvegia (seme fisso)
async function barentswatchTimes(port, bw, o) {
  const { record } = require(path.join(ROOT, 'test', 'finto-barentswatch'));
  const t0w = Date.now();
  while (!bw.st.streams.size) {
    if (Date.now() - t0w > 15000) throw new Error('--barentswatch: flusso non aperto in 15 s');
    await new Promise(r => setTimeout(r, 50));
  }
  const rand = rng(91);
  const K = Math.min(5000, Math.max(100, o.barentswatch * 20));
  const ships = Array.from({ length: K }, (_, i) => ({ mmsi: 257100000 + i, lat: 58 + rand() * 20, lon: 2 + rand() * 30,
    name: `NORGE ${i}`, shipType: TYPES[i % TYPES.length] || 70 }));
  const status = async () => JSON.parse((await request(port, '/api/status', false)).body);
  // CPU di fondo del processo senza messaggi (pulizia, salute, timer delle fonti con le navi già in memoria), sottratta
  const idleS = Math.min(o.durata, 10), ci = process.cpuUsage(), wi = performance.now();
  await new Promise(r => setTimeout(r, idleS * 1000));
  const idleCpu = process.cpuUsage(ci), idlePerMs = (idleCpu.user + idleCpu.system) / 1000 / (performance.now() - wi);
  const st0 = await status();
  global.gc?.();
  const mem0 = process.memoryUsage(), cpu0 = process.cpuUsage(), w0 = performance.now();
  let sent = 0, genMs = 0, i = 0, carry = 0;
  const per = o.barentswatch / 10;
  const timer = setInterval(() => {
    const g0 = performance.now();
    carry += per;
    for (; carry >= 1; carry--) {
      const sh = ships[i++ % K];
      sh.lat = Math.min(80, sh.lat + 0.0005);
      bw.send(record(sh.mmsi, { at: Date.now(), lat: sh.lat, lon: sh.lon, name: sh.name, shipType: sh.shipType, speedOverGround: 10,
        courseOverGround: 0, trueHeading: 0 }));
      sent++;
    }
    genMs += performance.now() - g0;
  }, 100);
  await new Promise(r => setTimeout(r, o.durata * 1000));
  clearInterval(timer);
  const base = st0.sources?.barentswatch?.records || 0;   // oggetti letti dal flusso (messages conta anche gli statici)
  for (const end = Date.now() + 15000; Date.now() < end;) {
    if (((await status()).sources.barentswatch.records - base) >= sent) break;
    await new Promise(r => setTimeout(r, 50));
  }
  const cpu = process.cpuUsage(cpu0), wallMs = performance.now() - w0;
  global.gc?.();
  const mem1 = process.memoryUsage(), st = await status(), b = st.sources.barentswatch;
  const cpuMs = (cpu.user + cpu.system) / 1000, fondoMs = idlePerMs * wallMs, serverMs = Math.max(0, cpuMs - genMs - fondoMs);
  return { msgAlSecondo: o.barentswatch, durataS: o.durata, navi: K, inviati: sent, ricevuti: b.records - base,
    accettati: b.accepted - (st0.sources?.barentswatch?.accepted || 0), doppioni: b.dup, vecchi: b.older, scartati: b.rejected,
    cpuMs: round(cpuMs), generatoreMs: round(genMs), fondoMs: round(fondoMs), usPerMsg: round(serverMs * 1000 / Math.max(1, sent)),
    cpuPercento: round(serverMs / wallMs * 100, 2), rssMb: mb(mem1.rss - mem0.rss), heapMb: mb(mem1.heapUsed - mem0.heapUsed),
    rssTotaleMb: mb(mem1.rss), vessels: st.vessels };
}
// Gruppo 6, lotto B, --digitraffic N: finestra di dur s con aisstream a 95 msg/s e, se dtRate, Digitraffic a dtRate msg/s;
// → CPU (ms e % di un core), RSS e heap a fine finestra, messaggi mandati
const AIS_RATE = 95;
async function sendWindow(ws, list, broker, dtRate, dur, state) {
  const r = rng(20261204), pool = Math.max(1, dtRate * 20);
  // revisione del QA: dopo gc() 3 s di quiete, così lo sweep concorrente del GC (altri thread, contati da cpuUsage) non
  // finisce dentro la finestra (con la sola gc() la seconda finestra prendeva a volte 40-50 MB di RSS liberati e 2-4 volte la CPU)
  global.gc?.();
  await new Promise(res => setTimeout(res, 3000));
  const cpu0 = process.cpuUsage(), t0 = Date.now();
  let ais = 0, dt = 0, tick = 0;
  await new Promise(resolve => {
    const timer = setInterval(() => {
      tick++;
      const wantAis = Math.round(AIS_RATE * tick / 10) - ais, wantDt = Math.round(dtRate * tick / 10) - dt;
      for (let i = 0; i < wantAis; i++, ais++) {
        const sh = list[(state.aisAt++) % list.length], m = JSON.parse(JSON.stringify(sh.position));
        m.Message.PositionReport.Longitude = Math.max(-180, Math.min(180, m.Message.PositionReport.Longitude + (state.step += 1e-6) % 0.001));
        ws.send(JSON.stringify(m));
      }
      for (let i = 0; i < wantDt; i++, dt++) {
        const k = state.dtAt++ % pool, mmsi = 230000000 + k, now = Date.now();
        if (r() < 0.8) {
          broker.publish(`vessels-v2/${mmsi}/location`, { time: now / 1000, sog: Math.round(r() * 150) / 10, cog: Math.round(r() * 3599) / 10,
            navStat: 0, rot: 0, posAcc: true, raim: false, heading: Math.floor(r() * 360), lon: 10 + (k % 200) / 10 + (now % 100000) / 1e7,
            lat: 54 + Math.floor(k / 200) / 10 });
        } else {
          broker.publish(`vessels-v2/${mmsi}/metadata`, { timestamp: now, name: `BALTICO ${k}`, type: 70, draught: 60, refA: 80, refB: 20,
            refC: 8, refD: 8, destination: 'FIHEL', callSign: `OH${k}`, imo: 0, eta: (12 << 16) | (5 << 11) | (8 << 6) });
        }
      }
      if (Date.now() - t0 >= dur * 1000) { clearInterval(timer); resolve(); }
    }, 100);
  });
  await new Promise(res => setTimeout(res, 300));   // gli ultimi messaggi elaborati
  const c = process.cpuUsage(cpu0), ms = Date.now() - t0, cpuMs = (c.user + c.system) / 1000;
  const mem = process.memoryUsage();
  return { s: round(ms / 1000), aisstream: ais, digitraffic: dt, cpuMs: Math.round(cpuMs), cpuPercento: round(cpuMs / ms * 100),
    rssMb: mb(mem.rss), heapMb: mb(mem.heapUsed) };
}
async function digitrafficTimes(port, ws, list, broker, o) {
  const state = { aisAt: 0, dtAt: 0, step: 0 };
  const solo = await sendWindow(ws, list, broker, 0, o.durata, state);
  const con = await sendWindow(ws, list, broker, o.digitraffic, o.durata, state);
  const st = JSON.parse((await request(port, '/api/status', false)).body);
  const d = st.sources?.digitraffic || {};
  const extraCpuUs = con.digitraffic ? round((con.cpuMs - solo.cpuMs * con.s / solo.s) * 1000 / con.digitraffic) : null;
  return { rate: o.digitraffic, durataS: o.durata, soloAisstream: solo, conDigitraffic: con, cpuPerMessaggioUs: extraCpuUs,
    rssInPiuMb: round(con.rssMb - solo.rssMb), fonte: { messages: d.messages, accepted: d.accepted, dup: d.dup, older: d.older,
      rejected: d.rejected, connected: d.connected }, vessels: st.vessels };
}

async function saluteTimes(port) {
  const { FlowHealth } = require(path.join(ROOT, 'health'));
  const h = new FlowHealth({ now: Date.now() }), N = 5e6, t = Date.now();
  let t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i++) h.add('msg', t + (i >> 10));
  const addNs = Number(process.hrtime.bigint() - t0) / N;
  // la scansione di unique24h di server.js su Map grandi come sulla VM
  const positions = new Map(), ghosts = new Map(), now = Date.now();
  for (let i = 0; i < 30000; i++) positions.set(i, { ts: now - (i % 360) * 60000 });
  for (let i = 0; i < 100000; i++) ghosts.set(1e6 + i, { ts: now - (i % 2880) * 60000 });
  const scans = [];
  for (let k = 0; k < 20; k++) {
    t0 = process.hrtime.bigint();
    let n = 0;
    const from = now - 24 * 3600e3;
    for (const p of positions.values()) if (p.ts > from) n++;
    for (const p of ghosts.values()) if (p.ts > from) n++;
    scans.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (!n) throw new Error('scansione vuota');
  }
  const times = [];
  let gz = 0;
  for (let i = 0; i < 50; i++) { const x = await request(port, '/api/status', true); times.push(x.ms); gz = x.body.length; }
  const st = { kbGzip: round(gz / 1024, 2), msMediana: round(percentile(times, 0.5), 2), msP95: round(percentile(times, 0.95), 2) };
  return { addNs: round(addNs, 3), uniqueMsMediana: round(percentile(scans, 0.5), 2), uniqueMsP95: round(percentile(scans, 0.95), 2),
    status: st };
}

// --archivio, parte (a): simulazione di un'ora dell'archivio con ora finta (nessun timer, nessuna rete)
async function archivioSim(o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-archivio-'));
  const { openArchive, PortIndex } = require(path.join(ROOT, 'archive.js'));
  const r = rng(20261212), MIN = 60000, T0 = Date.UTC(2026, 11, 12, 0, 0, 0);
  // 50 porti finti sulla griglia: nessuno a meno di 3 km da un altro, codici fittizi
  const byCode = new Map(), fake = [];
  for (let i = 0; i < 50; i++) {
    const p = { code: 'XX' + String.fromCharCode(65 + Math.floor(i / 8)) + String.fromCharCode(65 + (i % 8)) + 'A'.slice(0, 0), cc: 'XX', name: 'Porto ' + i,
      lat: -50 + r() * 100, lon: -170 + r() * 340 };
    byCode.set(p.code, p); fake.push(p);
  }
  const ports = new PortIndex({ byCode, size: byCode.size });
  const ar = openArchive(path.join(dir, 'archive.sqlite'), { ports });
  if (!ar.ok) throw new Error('archivio non aperto: ' + ar.error);
  const n = o.navi, ships = [], vessels = new Map();
  for (let i = 0; i < n; i++) {
    const mmsi = 200000000 + i * 37, moving = r() < 0.7, port = fake[Math.floor(r() * fake.length)];
    const s = { mmsi, moving, lat: moving ? -60 + r() * 130 : port.lat + (r() - 0.5) * 0.02, lon: moving ? -170 + r() * 340 : port.lon + (r() - 0.5) * 0.02,
      cog: r() * 360, every: moving ? 1 : 6, phase: i % (moving ? 1 : 6) };
    ships.push(s);
    vessels.set(mmsi, { mmsi, name: 'NAVE ' + i, imo: 9000000 + i, callSign: 'C' + i, shipType: TYPES[i % TYPES.length], destination: 'PORTO A', draught: 8.5, length: 120, width: 20, staticTs: T0 });
  }
  const sizeOf = () => { let b = 0; for (const f of [ar.file, ar.file + '-wal']) try { b += fs.statSync(f).size; } catch { /* manca */ } return b; };
  const ms = [], cpu = [], rows = [];
  const steps = o.ore * 120;
  for (let step = 0; step < steps; step++) {
    const now = T0 + step * 30000;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (step % s.every !== s.phase % s.every && s.every !== 1) continue;
      if (s.every === 1 && step % 2 !== i % 2) continue;   // in moto una posizione al minuto (ogni due passi da 30 s)
      if (s.moving) { const d = 10 * 1852 / 3600 * 60 / 111320; s.lat = Math.max(-80, Math.min(80, s.lat + d * Math.cos(s.cog * Math.PI / 180))); s.lon += d * Math.sin(s.cog * Math.PI / 180); }
      ar.touch(s.mmsi, now);
      ar.position(s.mmsi, { t: now, lat: s.lat, lon: s.lon, sog: s.moving ? 10 : 0, cog: s.cog, navStat: s.moving ? 0 : 5 }, now, { destination: 'PORTO A' });
    }
    if (step % 12 === 0) for (let i = step * 100; i < Math.min(n, step * 100 + n / 10); i++) {   // statici ogni 6 min simulati
      const v = vessels.get(ships[i % n].mmsi);
      if (r() < 0.02) v.destination = v.destination === 'PORTO A' ? 'PORTO B' : 'PORTO A';
      v.staticTs = now; ar.touch(v.mmsi, now);
    }
    const c0 = process.cpuUsage(), t0 = process.hrtime.bigint();
    ar.flush(now + 30000, vessels);
    ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
    const c = process.cpuUsage(c0); cpu.push((c.user + c.system) / 1000);
    if ((step + 1) % 20 === 0 && (step + 1) <= 120 * 2) { const st = ar.stats(); rows.push({ min: (step + 1) / 2, kb: Math.round(sizeOf() / 1024), ...st.rows }); }
  }
  ar.flush(T0 + o.ore * 3600e3 + 30000, vessels, { final: true });
  const st = ar.stats(), end = sizeOf();
  const out = { navi: n, primoFlush: round(ms[0], 2), flush: { p50: round(percentile(ms, 0.5), 2), p95: round(percentile(ms, 0.95), 2), max: round(Math.max(...ms), 2) },
    cpuMs: { p50: round(percentile(cpu, 0.5), 2), p95: round(percentile(cpu, 0.95), 2), max: round(Math.max(...cpu), 2) },
    righe: st.rows, byteFinali: end, kbOgni10min: rows.map(x => [x.min, x.kb]), dropped: st.dropped, evicted: st.evicted,
    ore: o.ore, stimaMbAlGiorno: round(end * 24 / o.ore / 1048576, 0) };
  // crescita giornaliera dei passaggi dalle righe scritte: ore chiuse = ore simulate - 1 (l'ultima è in corso e non si scrive)
  const chiuse = o.ore - 1, righePass = st.rows.passaggi;
  let bytesRiga = null;
  try { const q = ar.db.prepare("SELECT SUM(pgsize) AS b FROM dbstat WHERE name = 'passaggi'").get(); if (q && q.b) bytesRiga = q.b / Math.max(1, righePass); } catch { /* dbstat non c'è */ }
  if (bytesRiga == null) bytesRiga = 30;   // senza dbstat: ~30 byte per riga (ora, cella, navi più la chiave)
  out.passaggi = { oreChiuse: chiuse, righe: righePass, righeAllOra: round(righePass / chiuse, 0), bytesPerRiga: round(bytesRiga, 1),
    stimaMbAlGiorno: round(righePass / chiuse * 24 * bytesRiga / 1048576, 2) };
  ar.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`archivio, ${o.ore} h simulate:`, JSON.stringify(out));
  return out;
}

// --rade (punto 98): simulazione di N giorni di rade e ormeggi con ora finta (nessun timer, nessuna rete, nessuna chiave)
async function radeSim(o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-rade-'));
  const { openArchive, PortIndex } = require(path.join(ROOT, 'archive.js'));
  const R = require(path.join(ROOT, 'rade.js'));
  const r = rng(20261217), HOUR = 3600e3, T0 = Date.UTC(2026, 11, 1, 0, 0, 0);
  const byCode = new Map(), fake = [];
  for (let i = 0; i < 50; i++) {   // 50 porti finti a terra della griglia, lontani dalle rade
    const p = { code: 'XX' + String.fromCharCode(65 + Math.floor(i / 8)) + String.fromCharCode(65 + (i % 8)) + 'A'.slice(0, 0), cc: 'XX', name: 'Porto ' + i,
      lat: 20 + r() * 40, lon: -170 + r() * 100 };
    byCode.set(p.code, p); fake.push(p);
  }
  const spots = Array.from({ length: 20 }, () => ({ lat: -40 + r() * 40, lon: 20 + r() * 150 }));   // 20 rade lontane dai porti
  const ports = new PortIndex({ byCode, size: byCode.size });
  const ar = openArchive(path.join(dir, 'archive.sqlite'), { ports, radeNavi: o['rade-navi'] });
  if (!ar.ok) throw new Error('archivio non aperto: ' + ar.error);
  const ships = [];
  for (let i = 0; i < o.navi; i++) {
    const x = r(), mmsi = 200000000 + i * 37;
    if (x < 0.6) ships.push({ mmsi, kind: 'moto', lat: -50 + r() * 100, lon: -170 + r() * 340, cog: r() * 360 });
    else if (x < 0.85) { const p = fake[Math.floor(r() * fake.length)]; ships.push({ mmsi, kind: 'porto', lat: p.lat + (r() - 0.5) * 0.02, lon: p.lon + (r() - 0.5) * 0.02 }); }
    else if (x < 0.95) { const sp = spots[Math.floor(r() * spots.length)]; ships.push({ mmsi, kind: 'rada', lat: sp.lat + (r() - 0.5) * 0.01, lon: sp.lon + (r() - 0.5) * 0.01 }); }
    else ships.push({ mmsi, kind: 'passaggio', lat: -40 + r() * 80, lon: -160 + r() * 340, since: 0 });
  }
  // --rade-oscilla F: una frazione F delle navi sta sola all'ancora in un punto a caso (lontano dai porti) e a ogni ora si sposta
  // di una cella (rotazione o GPS al confine): non dovrebbe creare nessuna zona
  const osc = Math.round(o.navi * o['rade-oscilla']);
  for (let i = 0; i < osc; i++) { const s = ships[Math.floor(r() * ships.length)]; s.kind = 'oscilla'; s.lat = -45 + r() * 20; s.lon = -170 + r() * 100; s.base = s.lat; }
  const ms = [], cpu = [];
  const hours = o.giorni * 24;
  const flushAll = now => {
    for (let i = 0; i < 100; i++) {
      const c0 = process.cpuUsage(), t0 = process.hrtime.bigint();
      ar.flush(now, new Map());
      ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
      const c = process.cpuUsage(c0); cpu.push((c.user + c.system) / 1000);
      if (!ar.counter.size && !ar.ops.length && !ar.pending.size && !ar.ready.length) return;
    }
  };
  const t00 = Date.now();
  for (let h = 0; h < hours; h++) {
    const now = T0 + h * HOUR;
    for (const s of ships) {
      let sog = 0, navStat = 5;
      if (s.kind === 'moto') { const d = 10 * 1852 / 3600 * 3600 / 111320; s.lat = Math.max(-80, Math.min(80, s.lat + d * Math.cos(s.cog * Math.PI / 180))); s.lon += d * Math.sin(s.cog * Math.PI / 180); sog = 10; navStat = 0; }
      else if (s.kind === 'rada') navStat = 1;
      else if (s.kind === 'oscilla') { navStat = 1; s.lat = s.base + (h % 2 ? 0.0045 : 0); }
      else if (s.kind === 'passaggio') {
        if (s.since >= 8) { s.lat = -40 + r() * 80; s.lon = -160 + r() * 340; s.since = 0; }   // dopo 8 ore ferma altrove
        s.since++;
      }
      ar.position(s.mmsi, { t: now, lat: s.lat, lon: s.lon, sog, cog: 90, navStat }, now);
    }
    flushAll(now + 30000);
  }
  const fine = T0 + hours * HOUR;
  // il blocco più lungo del ciclo degli eventi durante il ricalcolo: un giro di setImmediate in parallelo, il tempo massimo fra due giri
  let gap = 0, lastTick = process.hrtime.bigint(), running = true;
  const watch = () => { const n = process.hrtime.bigint(); gap = Math.max(gap, Number(n - lastTick) / 1e6); lastTick = n; if (running) setImmediate(watch); };
  setImmediate(watch);
  const tz = process.hrtime.bigint();
  const z = await ar.zones(fine);
  const zonesMs = Number(process.hrtime.bigint() - tz) / 1e6;
  running = false;
  await new Promise(resolve => setImmediate(resolve));
  const tc = process.hrtime.bigint();
  await ar.clean(fine);
  const cleanMs = Number(process.hrtime.bigint() - tc) / 1e6;
  const st = ar.stats();
  const near = (a, b) => Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lon - b.lon) < 0.05;
  const list = ar.areas.zones.list;
  const found = spots.filter(sp => list.some(zn => near(sp, zn))).length;
  let bytesCella = null;
  try { const q = ar.db.prepare("SELECT SUM(pgsize) AS b FROM dbstat WHERE name = 'celle_sosta'").get(); if (q && q.b) bytesCella = q.b / Math.max(1, st.rows.celle); } catch { /* dbstat non c'è */ }
  if (bytesCella == null) bytesCella = 40;
  let bytes = 0; for (const f of [ar.file, ar.file + '-wal']) try { bytes += fs.statSync(f).size; } catch { /* manca */ }
  const out = { navi: o.navi, giorni: o.giorni, oscillano: o['rade-oscilla'], secondiSimulazione: round((Date.now() - t00) / 1000, 1),
    celle: st.rows.celle, bytesPerCella: round(bytesCella, 1), mbCelle: round(st.rows.celle * bytesCella / 1048576, 2), byteFile: bytes,
    flush: { n: ms.length, p50: round(percentile(ms, 0.5), 2), p95: round(percentile(ms, 0.95), 2), max: round(Math.max(...ms), 2) },
    cpuMs: { p50: round(percentile(cpu, 0.5), 2), p95: round(percentile(cpu, 0.95), 2), max: round(Math.max(...cpu), 2) },
    zone: { ricalcoloMs: round(zonesMs, 1), bloccoMaxMs: round(gap, 1), fettaMaxMs: st.rade.zonesMaxSliceMs, tagliate: st.rade.zonesCut, celleTagliate: st.rade.hotCut, radeNavi: o['rade-navi'], oscillanti: osc, totali: z.zones, radeAttese: spots.length, radeTrovate: found, inPiu: z.zones - found },
    pulizieMs: round(cleanMs, 1), coda: { celle: ar.counter.size, scartate: ar.counter.dropped, navi: ar.counter.ships }, heapMb: round(process.memoryUsage().heapUsed / 1048576, 1),
    rssMb: round(process.memoryUsage().rss / 1048576, 1) };
  ar.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`rade, ${o.giorni} giorni simulati:`, JSON.stringify(out));
  return out;
}

// --replay (voce 61): N ore di giri da 2 minuti con ora finta, poi qualche lettura. Nessun timer, nessuna rete.
async function replaySim(o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-replay-'));
  const { ReplayStore, replayAt } = require(path.join(ROOT, 'replay.js'));
  const L = require(path.join(ROOT, 'public', 'ais-logic.js'));
  const r = rng(20261218), STEP = 120000, T0 = Date.UTC(2026, 11, 18, 0, 0, 0), KNMS = 1852 / 3600000;
  const centers = Array.from({ length: 400 }, () => ({ lat: -55 + r() * 120, lon: -175 + r() * 350 }));
  const gauss = () => (r() + r() + r() - 1.5) * 2;
  const ports = Array.from({ length: 200 }, () => centers[Math.floor(r() * centers.length)]);
  const map = new Map();
  const ships = [];
  for (let i = 0; i < o.navi; i++) {
    const x = r(), c = centers[Math.floor(r() * centers.length)], mmsi = 200000000 + i * 31 + Math.floor(r() * 30);
    const base = { mmsi, lat: c.lat + gauss() * 3, lon: c.lon + gauss() * 4, classA: r() < 0.8 };
    if (x < 0.7) ships.push({ ...base, kind: 'moto', sog: 6 + r() * 14, cog: Math.floor(r() * 360), every: 5000 + r() * 55000 });
    else if (x < 0.85) { const p = ports[Math.floor(r() * ports.length)]; ships.push({ ...base, kind: 'porto', lat: p.lat + (r() - 0.5) * 0.03, lon: p.lon + (r() - 0.5) * 0.03, every: 180000 }); }
    else ships.push({ ...base, kind: 'ancora', every: 180000 });
  }
  const live = (p, now) => now <= p.ts + L.retentionMs(p);
  const store = new ReplayStore(dir);
  await store.init(T0);
  const rounds = o.ore * 30, sizes = [], ms = [];
  const heap0 = process.memoryUsage().heapUsed;
  for (let k = 0; k < rounds; k++) {
    const now = T0 + k * STEP;
    for (const s of ships) {
      if (s.kind === 'moto') {   // avanza di 2 minuti lungo la rotta (con una piccola accostata)
        const m = s.sog * KNMS * STEP, th = (s.cog + (r() - 0.5) * 6) * Math.PI / 180;
        s.lat = Math.max(-80, Math.min(80, s.lat + m * Math.cos(th) / 111320));
        s.lon = s.lon + m * Math.sin(th) / (111320 * Math.max(0.2, Math.cos(s.lat * Math.PI / 180)));
        if (s.lon > 180) s.lon -= 360; else if (s.lon < -180) s.lon += 360;
      }
      const age = Math.floor(r() * s.every);
      map.set(s.mmsi, { lat: s.lat, lon: s.lon, sog: s.kind === 'moto' ? Math.round(s.sog * 10) / 10 : 0, cog: s.kind === 'moto' ? s.cog : 0,
        navStat: s.kind === 'moto' ? 0 : s.kind === 'porto' ? 5 : 1, ts: now - age, approx: false, classA: s.classA });
    }
    const t0 = performance.now();
    const res = await store.round(map, now + 1000, live);
    ms.push(performance.now() - t0);
    if (!res.ok) throw new Error('giro non scritto: ' + JSON.stringify(res));
    sizes.push(res.bytes);
  }
  const heapMb = Math.round((process.memoryUsage().heapUsed - heap0) / 1048576);
  const reads = { mondo: [], porto: [] }, times = [];
  for (let i = 0; i < 40; i++) times.push(T0 + STEP + Math.floor(r() * (rounds - 2) * STEP));
  for (const [name, box] of [['mondo', null], ['porto', [3.5, 51.7, 4.6, 52.2]]]) {
    for (const t of times) {
      const t0 = performance.now();
      const at = await store.at(t);
      if (!at.a) throw new Error('lettura senza dati');
      replayAt(at.a, at.b, t, box, { limit: 6000 });
      reads[name].push(performance.now() - t0);
    }
  }
  const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length, MiB = 1048576;
  const out = { navi: o.navi, giri: rounds, byteGiroMedio: Math.round(avg), byteGiroMax: Math.max(...sizes), byteGrezziGiro: 21 * map.size,
    mbAlGiorno: Math.round(avg * 720 / MiB * 10) / 10, gbIn7Giorni: Math.round(avg * 720 * 7 / MiB / 1024 * 100) / 100,
    soglia280: avg * 720 / MiB <= 280, giroMs: { p50: Math.round(percentile(ms, 0.5) * 10) / 10, p95: Math.round(percentile(ms, 0.95) * 10) / 10, max: Math.round(Math.max(...ms) * 10) / 10 },
    letturaMondoMs: { p50: Math.round(percentile(reads.mondo, 0.5) * 10) / 10, p95: Math.round(percentile(reads.mondo, 0.95) * 10) / 10 },
    letturaPortoMs: { p50: Math.round(percentile(reads.porto, 0.5) * 10) / 10, p95: Math.round(percentile(reads.porto, 0.95) * 10) / 10 },
    heapMb, rssMb: Math.round(process.memoryUsage().rss / MiB), node: process.version };
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`replay, ${o.ore} h simulate (${rounds} giri, ${o.navi} navi):`, JSON.stringify(out));
  return out;
}

function appendRow(label, res) {
  const file = path.join(ROOT, 'docs', 'prestazioni.md');
  const text = fs.readFileSync(file, 'utf8');
  const marker = '<!-- nuove righe sopra questa linea -->';
  if (!text.includes(marker)) throw new Error(`manca la riga «${marker}» in docs/prestazioni.md`);
  const w = res.mondo, p = res.porto;
  const row = `| ${res.data.slice(0, 10)} | ${label} | ${res.navi} | ${res.memoria.mbOgni1000} | ${res.memoria.rssMb} | ` +
    `${w.navi} | ${w.kbGzip} (${w.kb}) | ${w.msMediana} / ${w.msP95} | ${p.navi} | ${p.kbGzip} (${p.kb}) | ${p.msMediana} / ${p.msP95} | ${res.node} |`;
  fs.writeFileSync(file, text.replace(marker, row + '\n' + marker));
}

async function main(argv) {
  const o = args(argv);
  if (o.dim) DIM = "&dim=1";
  if (o.rade) {   // punto 98: solo la simulazione, nessun server
    for (const k of Object.keys(process.env)) if (/^ARCHIVE_/i.test(k)) delete process.env[k];
    const out = await radeSim(o);
    if (o.json) fs.writeFileSync(o.json, JSON.stringify({ rade: out }, null, 1) + '\n');
    return { rade: out };
  }
  if (o.replay) {   // voce 61: solo la simulazione, nessun server
    for (const k of Object.keys(process.env)) if (/^REPLAY_/i.test(k)) delete process.env[k];
    const out = await replaySim(o);
    if (o.json) fs.writeFileSync(o.json, JSON.stringify({ replay: out }, null, 1) + '\n');
    return { replay: out };
  }
  // archivio (punti 100 e 102): mai ARCHIVE_* dell'ambiente; con --archivio prima la simulazione, poi il server con un archivio
  for (const k of Object.keys(process.env)) if (/^ARCHIVE_/i.test(k)) delete process.env[k];
  const archivioSimRes = o.archivio ? await archivioSim(o) : null;
  const archDir = o.archivio ? fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-carico-arch-')) : null;
  if (archDir) process.env.ARCHIVE_FILE = path.join(archDir, 'archive.sqlite');
  const list = [...ships(o.navi)];
  const fake = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise(r => fake.on('listening', r));
  const port = await freePort();
  Object.assign(process.env, { PORT: String(port), AISSTREAM_KEY: 'chiave-di-carico',
    AISSTREAM_URL: `ws://127.0.0.1:${fake.address().port}`, RENDER_EXTERNAL_URL: '' });
  delete process.env.NODE_USE_ENV_PROXY;
  // gruppo 6, lotto C: con --barentswatch anche il finto BarentsWatch locale (nessuna rete esterna)
  const bw = o.barentswatch ? await require(path.join(ROOT, 'test', 'finto-barentswatch')).fakeBarentsWatch() : null;
  for (const k of Object.keys(process.env)) if (/^BARENTSWATCH_/.test(k)) delete process.env[k];
  if (bw) Object.assign(process.env, { AIS_SOURCES: 'aisstream,barentswatch', BARENTSWATCH_SEED: '0', ...bw.env });
  // gruppo 6, lotto B (--digitraffic): broker MQTT finto nello stesso processo, nessuna semina REST
  const broker = o.digitraffic ? await require(path.join(ROOT, 'test', 'finto-mqtt')).startBroker() : null;
  if (broker) Object.assign(process.env, { AIS_SOURCES: bw ? 'aisstream,barentswatch,digitraffic' : 'aisstream,digitraffic', DIGITRAFFIC_MQTT_URL: broker.url, DIGITRAFFIC_SEED: '0' });
  process.env.AIS_SOURCES ??= 'aisstream';   // gruppo 6: solo il finto aisstream, le altre fonti userebbero la rete vera
  // senza --snapshot nessuna destinazione, come prima del punto 22 (anche se l'ambiente ha SNAPSHOT_FILE o altre SNAPSHOT_*)
  for (const k of Object.keys(process.env)) if (/^SNAPSHOT_/i.test(k)) delete process.env[k];
  const snapDir = o.snapshot ? fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-carico-')) : null;
  if (snapDir) Object.assign(process.env, { SNAPSHOT_FILE: path.join(snapDir, 'vessels.json.gz'), SNAPSHOT_INTERVAL_MS: '3600000' });
  // lotto A: campionamento che conserva ogni report (scia piena) e posizioni che scadono presto (navi sparite)
  for (const k of ['TRACK_MIN_GAP_MS', 'TRACK_MOVING_MS', 'STALE_MOVING_MS', 'STALE_STILL_MS', 'POSITIONS_CLEANUP_MS']) delete process.env[k];
  if (o.scia) Object.assign(process.env, { TRACK_MIN_GAP_MS: '0', TRACK_MOVING_MS: '0' });
  if (o.fantasmi) Object.assign(process.env, { STALE_MOVING_MS: '20000', STALE_STILL_MS: '20000', POSITIONS_CLEANUP_MS: '1000' });
  // gruppo 5, lotto A (punto 54): diretta a tempo compresso (STREAM_SCALE), abbastanza posti per i client della misura
  for (const k of ['STREAM_MAX', 'STREAM_PUSH_MS', 'STREAM_PING_MS', 'STREAM_MAX_MS']) delete process.env[k];
  if (o.stream) Object.assign(process.env, { STREAM_MAX: String(Math.max(200, o.stream + Math.ceil(o.stream / 5) + o.viste + 5)),
    STREAM_PUSH_MS: String(require(path.join(ROOT, 'stream')).STREAM_DEFAULTS.pushMs / STREAM_SCALE),
    STREAM_PING_MS: String(25000 / STREAM_SCALE) });

  const subscribed = new Promise(resolve => fake.on('connection', ws => ws.once('message', () => resolve(ws))));
  const log = console.log; console.log = () => {};      // i messaggi di server.js non servono qui
  const server = require(path.join(ROOT, 'server.js'));
  const ws = await subscribed;

  global.gc?.();
  const before = process.memoryUsage();
  const t0 = Date.now();
  for (const s of list) { ws.send(JSON.stringify(s.position)); ws.send(JSON.stringify(s.static)); }
  for (;;) {
    const st = JSON.parse((await request(port, '/api/status', false)).body);
    if (st.vessels >= o.navi) break;
    if (Date.now() - t0 > 120000) throw new Error(`dopo 2 minuti il server ha solo ${st.vessels} navi su ${o.navi}`);
    await new Promise(r => setTimeout(r, 50));
  }
  const ingestMs = Date.now() - t0;
  global.gc?.();
  let after = process.memoryUsage();
  const sciaRes = o.scia ? await sciaRounds(port, ws, list, o, after) : null;
  if (sciaRes) after = sciaRes.memAfter;

  const res = {
    data: new Date().toISOString(), node: process.version, navi: o.navi, richieste: o.richieste, formato: o.formato,
    gcEsplicito: typeof global.gc === 'function',
    memoria: { heapMb: mb(after.heapUsed), rssMb: mb(after.rss),
      mbOgni1000: round((after.heapUsed - before.heapUsed) / 1048576 / o.navi * 1000, 2) },
    ricezione: { ms: ingestMs, messaggiAlSecondo: Math.round(o.navi * 2 / (ingestMs / 1000)) },
    mondo: await view(port, WORLD_BBOX, o.richieste, o.formato),
    porto: await view(port, PORT_BBOX, o.richieste, o.formato),
  };
  if (sciaRes) {
    const st = JSON.parse((await request(port, '/api/status', false)).body);
    res.scia = { giri: o.scia, mbOgni1000: sciaRes.mbOgni1000, curva: sciaRes.curva, track: st.track,
      api: await trackTimes(port, list, o.richieste) };
  }
  if (o.filtro) res.mondoFiltrata = { filtro: o.filtro, ...await view(port, `${WORLD_BBOX}&${o.filtro}`, o.richieste, o.formato) };
  if (o.cerca) res.ricerca = { testo: o.cerca, ...await searchTimes(port, o.cerca, o.richieste) };
  if (o.delta) {
    const before = {};
    for (const [name, bbox] of [['porto', PORT_BBOX], ['stretto', NARROW_BBOX], ['regione', REGION_BBOX], ['mondo', WORLD_BBOX]]) {
      before[name] = { bbox, body: JSON.parse((await request(port, `/api/locations?bbox=${bbox}${DIM}&fmt=2`, false)).body.toString('utf8')) };
    }
    await new Promise(r => setTimeout(r, 5));
    // --spostate % delle navi (5 %: una ogni 20) si sposta di 0,001° di longitudine (circa 100 m: posizione accettata)
    const moved = movedIndexes(list.length, o.spostate).map(i => list[i]);
    const start = JSON.parse((await request(port, '/api/status', false)).body).messages;
    for (const sh of moved) {
      const m = JSON.parse(JSON.stringify(sh.position));
      m.Message.PositionReport.Longitude = Math.min(180, m.Message.PositionReport.Longitude + 0.001);
      ws.send(JSON.stringify(m));
    }
    for (;;) {
      if (JSON.parse((await request(port, '/api/status', false)).body).messages >= start + moved.length) break;
      await new Promise(r => setTimeout(r, 20));
    }
    res.delta = { spostate: moved.length, percento: o.spostate, ...await deltaTimes(port, before, o.richieste) };
  }
  if (o.fantasmi) res.fantasmi = await ghostTimes(port, o);
  if (o.oltre) res.oltre = await oltreTimes(port, ws, o);
  if (o.copertura) res.copertura = await coperturaTimes(port, ws, o);
  if (o.stream) res.stream = await streamTimes(port, ws, list, o);
  if (o.salute) res.salute = await saluteTimes(port);
  if (bw) { try { res.barentswatch = await barentswatchTimes(port, bw, o); } finally { await bw.close(); } }
  if (broker) {
    for (let i = 0; i < 100 && !broker.ready().length; i++) await new Promise(r => setTimeout(r, 50));
    if (!broker.ready().length) throw new Error('--digitraffic: server.js non si collega al broker MQTT finto');
    res.digitraffic = await digitrafficTimes(port, ws, list, broker, o);
  }
  if (archDir) {
    res.archivio = { sim: archivioSimRes, server: { mondoMsMediana: res.mondo.msMediana, mondoMsP95: res.mondo.msP95 } };
    try { const st = JSON.parse((await request(port, '/api/status', false)).body).archive; res.archivio.server.stato = st && { ok: st.ok, righe: st.rows, flush: st.flush }; } catch { /* stato non letto */ }
    fs.rmSync(archDir, { recursive: true, force: true });
  }
  if (snapDir) {
    try { res.snapshot = await snapshotTimes(server, process.env.SNAPSHOT_FILE); } finally { fs.rmSync(snapDir, { recursive: true, force: true }); }
  }
  console.log = log;
  const w = res.mondo, p = res.porto;
  console.log([
    `Navi: ${res.navi} (ricevute in ${ingestMs} ms) · Node ${res.node}${res.gcEsplicito ? '' : ' · senza --expose-gc: memoria meno precisa'}`
      + (o.formato === 2 ? ' · formato compatto (fmt=2)' : '') + (o.dim ? ' · dim=1' : ''),
    `Memoria: heap ${res.memoria.heapMb} MB, RSS ${res.memoria.rssMb} MB, ${res.memoria.mbOgni1000} MB ogni 1000 navi`,
    `Vista mondo: ${w.navi} navi su ${w.totale}, ${w.kbGzip} KB gzip (${w.kb} KB), ${w.msMediana} ms mediana, ${w.msP95} ms p95`,
    `Vista porto: ${p.navi} navi su ${p.totale}, ${p.kbGzip} KB gzip (${p.kb} KB), ${p.msMediana} ms mediana, ${p.msP95} ms p95`,
  ].join('\n'));
  if (res.archivio) console.log(`Con archivio SQLite (server vero): vista mondo ${res.archivio.server.mondoMsMediana} ms mediana, ${res.archivio.server.mondoMsP95} ms p95 `
    + '(da confrontare con la stessa misura senza --archivio)');
  const f = res.mondoFiltrata;
  if (f) console.log(`Vista mondo filtrata (${f.filtro}): ${f.navi} navi su ${f.totale}, ${f.kbGzip} KB gzip (${f.kb} KB), ` +
    `${f.msMediana} ms mediana, ${f.msP95} ms p95`);
  const c = res.ricerca;
  if (c) console.log(`Ricerca «${c.testo}»: ${c.risultati} risultati, ${c.kbGzip} KB gzip, ${c.msMediana} ms mediana, ${c.msP95} ms p95`);
  if (res.delta) {
    console.log(`Delta dopo lo spostamento di ${res.delta.spostate} navi (${res.delta.percento} %):`);
    for (const name of ['porto', 'stretto', 'regione', 'mondo']) {
      const x = res.delta[name];
      console.log(`  ${name}: ${x.delta ? `delta ${x.righe} righe e ${x.tolte} tolte su ${x.totale}` : `completa (campione, ${x.totale} navi)`}, `
        + `${x.kbGzip} KB gzip contro ${x.kbGzipCompleta} della completa (${x.percento} %), ${x.msMediana} ms mediana, ${x.msP95} ms p95`
        + (x.delta ? `, ${x.tolteInutili} tolte inutili` : ''));
    }
  }
  const sc = res.scia;
  if (sc) console.log(`Scia (${sc.giri} giri): ${sc.mbOgni1000} MB ogni 1000 navi in più (ogni 1000 navi con scia: ${sc.curva.join(', ')}) · `
    + `${sc.track.fixes} fix, ${sc.track.slots} slot, ${round(sc.track.bytes / 1048576)} MB stimati, ${sc.track.evicted} uscite · `
    + `/api/track ${sc.api.righe} righe, ${sc.api.kbGzip} KB trasferiti (gzip solo da 1 KB), ${sc.api.msMediana} ms mediana, ${sc.api.msP95} ms p95`);
  const fa = res.fantasmi;
  if (fa) console.log(`Navi sparite: ${fa.size} (uscite ${fa.evicted}) · heap ${fa.heapMb} MB, RSS ${fa.rssMb} MB · `
    + `/api/ghosts porto ${fa.porto.righe} di ${fa.porto.totale}, ${fa.porto.kbGzip} KB gzip, ${fa.porto.msMediana} / ${fa.porto.msP95} ms · `
    + `mondo ${fa.mondo.righe} di ${fa.mondo.totale}, ${fa.mondo.kbGzip} KB gzip, ${fa.mondo.msMediana} / ${fa.mondo.msP95} ms`);
  const ol = res.oltre, t = x => `${x.righe} righe di ${x.totale}${x.passo ? ` (passo ${x.passo})` : ''}, ${x.kbGzip} KB gzip, ${x.msMediana} / ${x.msP95} ms`;
  if (ol) console.log(`Oltre le navi: ${JSON.stringify(ol.oggetti)} · heap +${ol.heapMb} MB, RSS +${ol.rssMb} MB\n`
    + `  /api/objects porto ${t(ol.objPorto)} · senza cache ${t(ol.objPortoSenzaCache)}\n`
    + `  /api/objects mondo ${t(ol.objMondo)} · senza cache ${t(ol.objMondoSenzaCache)}\n`
    + `  /api/coverage senza cache: porto ${t(ol.covPorto)} · Europa ${t(ol.covEuropa)} · mondo ${t(ol.covMondo)}`);
  const cp = res.copertura;
  if (cp) console.log(`Copertura con ${cp.celle} celle in più: ${JSON.stringify(cp.coverage)} · heap +${cp.heapMb} MB, arrayBuffers +${cp.arrayBuffersMb} MB · `
    + `vista mondo fmt=2 ${cp.mondo.kbGzip} KB gzip, ${cp.mondo.msMediana} / ${cp.mondo.msP95} ms · /api/coverage mondo senza cache ${t(cp.covMondo)}`
    + ` · mondo chiesto a 0,25° senza cache ${t(cp.covMondo025)} · quasi mondo di utenti diversi ${t(cp.covMondoUtenti)}`);
  const sr = res.stream;
  if (sr) {
    const v = x => `${x.client} client: diretta ${x.kbOraDiretta} KB/h, polling ${x.kbOraPolling} KB/h (${x.richiestePolling} richieste), rapporto ${x.rapporto}`;
    console.log(`Diretta (${sr.durataS} s = ${sr.oreVere} h vere, ${sr.messaggiAlSecondoVeri} messaggi/s veri, ${sr.connessioni} connessioni in ${sr.gruppi} gruppi):\n`
      + `  porto ${v(sr.porto)}\n  regione ${v(sr.regione)}\n`
      + `  push ogni ${sr.pushOgniMs} ms della misura (× ${STREAM_SCALE} veri), budget ${sr.budgetMs} ms per giro: ${sr.rimandati} gruppi rimandati, giro più lungo ${sr.giroMaxMs} ms\n`
      + `  push per gruppo ${sr.pushMs.p50} / ${sr.pushMs.p95} ms (p50 / p95 di ${sr.pushMs.n}), ${sr.pushes} push, CPU dei push ${sr.pushCpuMs} ms · `
      + `CPU del processo ${sr.cpuMs} ms (${sr.cpuPercento} % di un core, generatore e client compresi) · RSS +${sr.rssMb} MB, heap +${sr.heapMb} MB`);
  }
  const sa = res.salute;
  if (sa) console.log(`Salute: FlowHealth.add ${sa.addNs} ns per messaggio · navi uniche (30.000 + 100.000) ${sa.uniqueMsMediana} / ${sa.uniqueMsP95} ms · `
    + `/api/status ${sa.status.kbGzip} KB gzip, ${sa.status.msMediana} / ${sa.status.msP95} ms`);
  const bwr = res.barentswatch;
  if (bwr) console.log(`BarentsWatch (${bwr.msgAlSecondo} msg/s per ${bwr.durataS} s, ${bwr.navi} navi): ${bwr.inviati} inviati, `
    + `${bwr.ricevuti} ricevuti, ${bwr.accettati} accettati, ${bwr.doppioni} doppioni, ${bwr.vecchi} vecchi, ${bwr.scartati} scartati · `
    + `server ${bwr.usPerMsg} µs per messaggio, ${bwr.cpuPercento} % di un core (CPU del processo ${bwr.cpuMs} ms meno il `
    + `generatore ${bwr.generatoreMs} ms e il fondo senza messaggi ${bwr.fondoMs} ms) · RSS ${signed(bwr.rssMb)} MB (totale ${bwr.rssTotaleMb} MB), `
    + `heap ${signed(bwr.heapMb)} MB`);
  const dg = res.digitraffic;
  if (dg) {
    const w = x => `CPU ${x.cpuPercento} % di un core (${x.cpuMs} ms), RSS ${x.rssMb} MB, heap ${x.heapMb} MB`;
    console.log(`Digitraffic a ${dg.rate} msg/s (finestre di ${dg.durataS} s, aisstream a ${AIS_RATE} msg/s in tutte e due):\n`
      + `  solo aisstream: ${w(dg.soloAisstream)}\n  con Digitraffic (${dg.conDigitraffic.digitraffic} messaggi): ${w(dg.conDigitraffic)}\n`
      + `  CPU in più per messaggio di Digitraffic ${dg.cpuPerMessaggioUs} µs · RSS +${dg.rssInPiuMb} MB · fonte ${JSON.stringify(dg.fonte)} · navi ${dg.vessels}`);
  }
  const sn = res.snapshot;
  if (sn) console.log(`Snapshot: ${sn.navi} navi, ${sn.kbGzip} KB gzip · salvataggio ${sn.salvataggio.ms} ms ` +
    `(blocco massimo ${sn.salvataggio.bloccoMaxMs} ms) · ripristino ${sn.ripristino.ms} ms (blocco massimo ${sn.ripristino.bloccoMaxMs} ms)`);
  if (o.json) fs.writeFileSync(o.json, JSON.stringify(res, null, 1) + '\n');
  if (o.registra) { appendRow(o.registra, res); console.log('Riga aggiunta a docs/prestazioni.md'); }
  return res;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(() => process.exit(0), err => { console.error(err.message); process.exit(1); });
}
module.exports = { ships, args, percentile, movedIndexes, oltreObjects, OLTRE_COUNTS };
