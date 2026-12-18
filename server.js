// BoatRadar: server locale. Riceve l'AIS di tutto il mondo da aisstream.io (WebSocket),
// tiene in memoria l'ultima posizione di ogni nave e serve alla pagina quelle nell'area visibile.
// Richiede Node 22+ e il pacchetto ws (npm install).

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { isValidFix, step, pruneOlder } = require('./position-check');
const { sampleByImportance, staticImportance } = require('./sample');
const { ReplayStore, replayAt } = require('./replay');
const { DEFAULT_LIMITS, retentionMs, parseFilter, filterKey, passesFilter, norm, normQuery, scoreFields, insertTop, cleanText, isIMO,
  dimFields, packDim, unpackDim, encodeLocations, SAMPLER, OBJECT_KINDS, beaconKind, atonFloating, encodeObjects, REPEAT_MS,
  repeatOk, LONG_RANGE_MAX_MS, longRangeOk, isStill } = require('./public/ais-logic');
const snapshot = require('./snapshot');
const { deltaSelect, RemovedLog, anchorMove, outerFor, logBoxFor } = require('./delta');
const { TrackStore, ghostSelect, isShortTrack, joinTrack } = require('./track');
const { ObjectStore, CoverageGrid, alignBox, UptimeLog } = require('./objects');
const { FlowHealth } = require('./health');
const { StreamHub, sseFrame, STREAM_DEFAULTS } = require('./stream');
const { parseSources, createSources } = require('./sources');
const { admit, SourceCounter, staticFields, staticPresent, SOURCE_MARGIN_MS } = require('./sources/merge');
const { Standby } = require('./standby');
const { openArchive } = require('./archive');

const PORT = Number(process.env.PORT) || 8765; // in cloud la porta la assegna l'hosting
const MAX_FEATURES = 6000; // oltre questo numero la pagina riceve un campione delle navi visibili
const MAX_INCLUDE = 50;    // navi chieste con include= (selezionata, preferite) aggiunte sempre alla risposta
// Cache di /api/locations (punto 84): una risposta si riusa per LOCATIONS_CACHE_MS, oppure finché i dati
// non cambiano (al massimo LOCATIONS_CACHE_STABLE_MS, 60 s). LOCATIONS_CACHE_SIZE = numero di viste tenute
// (0 = cache spenta), LOCATIONS_CACHE_BYTES = tetto in byte (JSON + gzip tenuti). Ogni LOCATIONS_CACHE_CLEANUP_MS
// si tolgono le voci che non si possono più riusare. LOCATIONS_CACHE_FILTERED (punto 9) = quante di queste voci possono
// avere un filtro (al massimo LOCATIONS_CACHE_SIZE; 0 = le richieste filtrate non entrano in cache). Valori non validi =
// default (deploy/README.md).
const envNumber = (name, def) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? n : def;
};
const LOCATIONS_CACHE_MS = envNumber('LOCATIONS_CACHE_MS', 3000);
const LOCATIONS_CACHE_SIZE = envNumber('LOCATIONS_CACHE_SIZE', 50);
const LOCATIONS_CACHE_BYTES = envNumber('LOCATIONS_CACHE_BYTES', 32 * 1024 * 1024);
const LOCATIONS_CACHE_STABLE_MS = envNumber('LOCATIONS_CACHE_STABLE_MS', 60000);
const LOCATIONS_CACHE_CLEANUP_MS = envNumber('LOCATIONS_CACHE_CLEANUP_MS', 60000) || 60000;
const LOCATIONS_CACHE_FILTERED = Math.min(Math.floor(envNumber('LOCATIONS_CACHE_FILTERED', 20)), LOCATIONS_CACHE_SIZE);
// Conservazione delle posizioni (punto 8, retentionMs di public/ais-logic.js): navi in moto STALE_MOVING_MS
// (30 min), ferme, all'ancora o ormeggiate STALE_STILL_MS (6 h); 0 o valori non validi = default. I candidati di
// position-check.js restano movingMs, i dati statici 48 h. Ogni POSITIONS_CLEANUP_MS (60 s) la pulizia toglie dalla
// memoria le posizioni scadute; fino ad allora le risposte le escludono già (isLive).
// LIMITS sono i limiti effettivi, gli stessi riportati in /api/status e usati dalla pagina: una nave ferma si conserva
// almeno quanto una in moto (stillMs = max(STALE_STILL_MS, STALE_MOVING_MS), come fa retentionMs).
const envPositive = (name, def) => envNumber(name, def) || def;
const MOVING_MS = envPositive('STALE_MOVING_MS', DEFAULT_LIMITS.movingMs);
const LIMITS = Object.freeze({ movingMs: MOVING_MS, stillMs: Math.max(envPositive('STALE_STILL_MS', DEFAULT_LIMITS.stillMs), MOVING_MS) });
const POSITIONS_CLEANUP_MS = envPositive('POSITIONS_CLEANUP_MS', 60000);
// Ora in cui la posizione p smette di valere (scade quando now > expiresAt) e se vale ancora all'ora now
const expiresAt = p => p.ts + retentionMs(p, LIMITS);
const isLive = (p, now) => now <= expiresAt(p);
// Dati statici fra un riavvio e l'altro (punto 22, snapshot.js): con SNAPSHOT_FILE (sulla VM /data/vessels.json.gz, un
// volume Docker) il server li rilegge all'avvio (al massimo SNAPSHOT_RESTORE_MS, 5 s, prima di collegarsi comunque ad
// aisstream), li salva ogni SNAPSHOT_INTERVAL_MS (10 min) e a SIGTERM/SIGINT, con un tetto di SNAPSHOT_EXIT_MS (8 s)
// prima di uscire comunque. Senza destinazione (Render Free) parte vuoto come prima.
// Archivio SQLite (punti 100 e 102, archive.js): con ARCHIVE_FILE (sulla VM /data/archive.sqlite) navi, cambi di nome,
// bandiera, destinazione e pescaggio, soste in porto e passaggi per cella stanno in un file SQLite, e i dati statici
// tornano da lì all'avvio al posto dello snapshot: con ARCHIVE_FILE SNAPSHOT_FILE si ignora. Senza ARCHIVE_FILE (Render,
// locale) niente di tutto questo, `node:sqlite` non si carica e l'API risponde `archive: false`. ARCHIVE_FLUSH_MS e
// ARCHIVE_SEEN_STEP_MS solo per i test; punto 98 (rade.js): celle di sosta e zone nello stesso file, ARCHIVE_CELLE_MAX; giorni di conservazione, tetto di spazio e ora (UTC) della pulizia: deploy/README.md.
const ARCHIVE_FILE = (process.env.ARCHIVE_FILE || '').trim();
// ora UTC della pulizia: intero da 0 a 23; un valore diverso (negativo, 24 o più, testo) → avviso nel log e le 3
function cleanHourOf(raw) {
  if (raw == null || String(raw).trim() === '') return 3;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 0 && n <= 23) return n;
  console.warn(`archivio: ARCHIVE_CLEAN_HOUR «${String(raw).slice(0, 20)}» non valida (serve un intero da 0 a 23): uso le 3 UTC`);
  return 3;
}
const ARCHIVE_FLUSH_MS = envPositive('ARCHIVE_FLUSH_MS', 30000);
const ARCHIVE_OPTS = {
  seenStepMs: envNumber('ARCHIVE_SEEN_STEP_MS', 600000),
  naviDays: envPositive('ARCHIVE_NAVI_DAYS', 365), cambiDays: envPositive('ARCHIVE_CAMBI_DAYS', 365),
  sosteDays: envPositive('ARCHIVE_SOSTE_DAYS', 365), passaggiDays: envPositive('ARCHIVE_PASSAGGI_DAYS', 30),
  maxMb: envPositive('ARCHIVE_MAX_MB', 2048),
  cleanHour: cleanHourOf(process.env.ARCHIVE_CLEAN_HOUR),
  flushMaxNavi: envPositive('ARCHIVE_FLUSH_MAX_NAVI', 2000),
  // punto 98 (rade e ormeggi): tetto delle celle di sosta; ARCHIVE_STOP_MS, ARCHIVE_RADE_SOGLIA e ARCHIVE_RADE_RECOMPUTE solo per i test
  celleMax: envPositive('ARCHIVE_CELLE_MAX', 500000),
  stopMs: envPositive('ARCHIVE_STOP_MS', 20 * 60000),
  radeSoglia: envPositive('ARCHIVE_RADE_SOGLIA', 5),
  radeNavi: envPositive('ARCHIVE_RADE_NAVI', 3),   // navi distinte che una zona deve avere almeno (n di celle_sosta)
};
const ARCHIVE_RADE_RECOMPUTE = envNumber('ARCHIVE_RADE_RECOMPUTE', 0);   // ms; 0 = solo all'avvio e ogni giorno dopo la pulizia
// Traffico passato (voce 61, replay.js): con REPLAY_DIR (sulla VM `/data/replay`) un giro ogni 2 minuti scrive le posizioni
// delle navi vive in un file per giorno UTC, 7 giorni, tetto REPLAY_MAX_MB (2 GB propri, separati dall'archivio SQLite);
// /api/replay le rilegge a un istante. Senza REPLAY_DIR (Render) niente di tutto questo, la rotta risponde `replay: false`.
// REPLAY_STEP_MS (passo dei giri) solo per i test, lo smoke e le misure.
const REPLAY_DIR = (process.env.REPLAY_DIR || '').trim();
const REPLAY_OPTS = { stepMs: envPositive('REPLAY_STEP_MS', 120000), days: envPositive('REPLAY_DAYS', 7), maxMb: envPositive('REPLAY_MAX_MB', 2048),
  limit: envPositive('REPLAY_LIMIT', 6000), cacheChunks: envPositive('REPLAY_CACHE_CHUNKS', 8) };
// richieste a /api/replay in corso al massimo insieme (ognuna legge e decomprime due blocchi e interpola su tutte le navi); oltre
// 503 con Retry-After 2
const REPLAY_MAX_CONCURRENT = envPositive('REPLAY_MAX_CONCURRENT', 4);
let replayBusy = 0;
let replay = null;           // ReplayStore di replay.js (null senza REPLAY_DIR)
let replayTimer = null;
let archive = null;          // Archive di archive.js, aperto all'avvio (null senza ARCHIVE_FILE)
let archiveRestored = 0;     // navi riprese dall'archivio all'avvio
let SNAPSHOT_STORE = ARCHIVE_FILE ? null : snapshot.storeFromEnv(process.env);   // con un archivio che non si apre torna lo snapshot (startArchive)
const SNAPSHOT_INTERVAL_MS = envPositive('SNAPSHOT_INTERVAL_MS', 600000);
const SNAPSHOT_EXIT_MS = envPositive('SNAPSHOT_EXIT_MS', 8000);
const SNAPSHOT_RESTORE_MS = envPositive('SNAPSHOT_RESTORE_MS', 5000);
// Aggiornamenti incrementali (lotto C, punti 21 e 66, delta.js): un since= vale al massimo DELTA_MAX_MS (10 min); più
// vecchio, la risposta completa. Le posizioni tolte dalla pulizia e le ancore lasciate (salti, revisione 1) restano in
// removedLog per lo stesso tempo.
const DELTA_MAX_MS = envPositive('DELTA_MAX_MS', 600000);
const DELTA_FUTURE_MS = 5000;   // since nel futuro oltre questo margine = risposta completa
const removedLog = new RemovedLog();
// Revisione 2: nome, tipo o dimensioni cambiati senza ts né staticTs nuovi (MetaData.ShipName, ExtendedClassB con la
// posizione scartata): mmsi → ora del cambio, letta da changedAt del delta e potata a DELTA_MAX_MS (nessun campo per nave)
const infoChanged = new Map();
// Storico (lotto A, media-3, punto 20; track.js): scia campionata di ogni nave (fix conservati con sampleStep di
// public/ais-logic.js), al massimo TRACK_MAX_SLOTS slot da 16 byte allocati (2.000.000, 32 MB) e TRACK_MAX_SHIPS navi
// (60.000), per TRACK_MAX_AGE_MS (12 h); oltre i tetti escono le navi aggiornate meno di recente. TRACK_MIN_GAP_MS (30 s) e
// TRACK_MOVING_MS (10 min) cambiano il campionamento solo per test, smoke e misure (0 = ogni report in moto è un fix).
// TRACK_MAX_FIXES (60, al massimo 60) = fix per nave: su Render 32, così 600.000 slot bastano per ~17.000 navi in moto con
// la scia piena e l'uscita delle navi aggiornate meno di recente scatta molto meno (revisione del lotto A, 6).
// Render Free (512 MB): tetti più bassi in render.yaml. Non va nello snapshot (punto 22): dopo un riavvio riparte vuota.
const TRACK_MAX_AGE_MS = envPositive('TRACK_MAX_AGE_MS', 12 * 3600e3);
const tracks = new TrackStore({ maxSlots: envPositive('TRACK_MAX_SLOTS', 2_000_000), maxShips: envPositive('TRACK_MAX_SHIPS', 60_000),
  maxAgeMs: TRACK_MAX_AGE_MS, maxFixes: Math.min(60, envPositive('TRACK_MAX_FIXES', 60)),
  sampler: { ...SAMPLER, minGapMs: envNumber('TRACK_MIN_GAP_MS', SAMPLER.minGapMs), movingMs: envNumber('TRACK_MOVING_MS', SAMPLER.movingMs) } });

// Oltre le navi (lotto A, media-4, punto 17; objects.js): boe e fari (AtoN), stazioni base, aerei SAR e radiofari di
// emergenza (MMSI 970/972/974) arrivano sulla stessa connessione e vanno in objects, mai in positions/vessels: niente
// /api/locations, ricerca, conteggi delle navi né snapshot (dopo un riavvio si riempiono in pochi minuti). Tetti per tipo
// (decisione 3, ~280 byte l'uno): OBJECTS_MAX_ATON 30.000, OBJECTS_MAX_BASE 10.000, OBJECTS_MAX_AIR 1.000,
// OBJECTS_MAX_BEACON 2.000 (Render più bassi, render.yaml); oltre escono i meno recenti (objects.evicted).
// AISSTREAM_EXTRA_TYPES: tipi in più della sottoscrizione, separati da virgola, solo fra EXTRA_TYPES (assente = tutti e
// quattro, vuoto = nessuno): toglie per esempio BaseStationReport, il più frequente, senza un deploy di codice
// (deploy/README.md, «Oltre le navi: memoria e traffico»).
// Gruppo 5, lotto A, punto 32: anche LongRangeAisBroadcastMessage (tipo 27, posizioni approssimate a lungo raggio; canali 75
// e 76: probabilmente pochi o nessuno, lo dice msgTypes), che si toglie allo stesso modo.
const EXTRA_TYPES = Object.freeze(['AidsToNavigationReport', 'BaseStationReport', 'StandardSearchAndRescueAircraftReport',
  'SafetyBroadcastMessage', 'LongRangeAisBroadcastMessage']);
const extraWanted = process.env.AISSTREAM_EXTRA_TYPES == null ? null
  : new Set(process.env.AISSTREAM_EXTRA_TYPES.split(',').map(x => x.trim()));
const SUBSCRIBED_TYPES = Object.freeze(['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport',
  'ShipStaticData', 'StaticDataReport', ...EXTRA_TYPES.filter(t => !extraWanted || extraWanted.has(t))]);
const objects = new ObjectStore({ max: { aton: envPositive('OBJECTS_MAX_ATON', 30000), base: envPositive('OBJECTS_MAX_BASE', 10000),
  air: envPositive('OBJECTS_MAX_AIR', 1000), beacon: envPositive('OBJECTS_MAX_BEACON', 2000) } });
// Copertura (punto 19, decisione 4; CoverageGrid di objects.js): messaggi di posizione di navi e radiofari per cella da
// 0,25° in 24 contatori orari. COVERAGE_MAX_CELLS celle al massimo (200.000, ~18 MB; Render 60.000, ~5,5 MB, render.yaml); 0 =
// spenta: niente cov nella vista e /api/coverage 404. Non va nello snapshot: dopo un riavvio riparte da zero (24 h).
const COVERAGE_MAX_CELLS = envNumber('COVERAGE_MAX_CELLS', 200000);
const coverage = COVERAGE_MAX_CELLS > 0 ? new CoverageGrid({ maxCells: Math.floor(COVERAGE_MAX_CELLS) }) : null;
// Revisione 8: ms di connessione con aisstream per ora. Con la connessione giù più di 5 min nell'ultima ora completa i
// messaggi di quell'ora sono pochi ovunque: cov.h = null (niente «pochi segnali» dove la ricezione è buona).
const uptime = new UptimeLog();
function covSum(box, now) {
  const c = coverage.sum(box, now);
  if (c.h != null && !uptime.lastHourOk(now)) c.h = null;
  return c;
}
// Messaggi per tipo (MessageType) in /api/status: dice quanto pesa ogni tipo del flusso (decisione 1, misura della banda).
// Solo i 25 nomi della documentazione di aisstream; gli altri in other (mai chiavi arbitrarie).
const AIS_TYPES = new Set(['PositionReport', 'UnknownMessage', 'AddressedSafetyMessage', 'AddressedBinaryMessage',
  'AidsToNavigationReport', 'AssignedModeCommand', 'BaseStationReport', 'BinaryAcknowledge', 'BinaryBroadcastMessage',
  'ChannelManagement', 'CoordinatedUTCInquiry', 'DataLinkManagementMessage', 'DataLinkManagementMessageData',
  'ExtendedClassBPositionReport', 'GroupAssignmentCommand', 'GnssBroadcastBinaryMessage', 'Interrogation',
  'LongRangeAisBroadcastMessage', 'MultiSlotBinaryMessage', 'SafetyBroadcastMessage', 'ShipStaticData', 'SingleSlotBinaryMessage',
  'StandardClassBPositionReport', 'StandardSearchAndRescueAircraftReport', 'StaticDataReport']);
const msgTypes = {};
// Salute del flusso (gruppo 5, lotto A, punto 34; health.js): messaggi per minuto e per ora, posizioni accettate e
// scartate, riconnessioni e avvisi in health di /api/status; ogni avviso che inizia o finisce scrive una riga «salute: …»
// (sulla VM docker logs è l'unico posto dei log). HEALTH_SILENT_MS (90 s), HEALTH_CHECK_MS (30 s, controllo che scrive le
// righe) e HEALTH_UNIQUE_MS (60 s, cache del conteggio delle navi uniche delle 24 h) corti solo per i test.
const health = new FlowHealth({ silentMs: envPositive('HEALTH_SILENT_MS', 90000),
  disconnectedMs: envPositive('HEALTH_DISCONNECTED_MS', 90000) });   // HEALTH_DISCONNECTED_MS solo per i test
const HEALTH_CHECK_MS = envPositive('HEALTH_CHECK_MS', 30000);
const HEALTH_UNIQUE_MS = envNumber('HEALTH_UNIQUE_MS', 60000);

const positions = new Map(); // mmsi -> { lat, lon, sog, cog, heading, rot, navStat, ts, classA, staticScore, [alat, alon] (ancora se diversa, delta.js) }
// Navi sparite (lotto A, punto 45): alla pulizia la posizione scaduta passa da positions a ghosts (lo stesso oggetto, con
// gType = tipo della nave in quel momento: i dati statici possono uscire prima) e resta fino a p.ts + GHOST_MS (48 h); una
// posizione nuova accettata la toglie. Ordine della Map = scadenza: oltre GHOSTS_MAX (100.000, circa 20 MB; Render 30.000)
// esce la più vecchia (ghostStats.evicted). Non vanno nello snapshot (punto 22): dopo un riavvio ripartono vuote.
const ghosts = new Map();
const GHOST_MS = envPositive('GHOST_MS', 48 * 3600e3);
const GHOSTS_MAX = envPositive('GHOSTS_MAX', 100_000);
const ghostStats = { evicted: 0 };
const candidates = new Map(); // mmsi -> posizione dopo un salto, in attesa di conferma (position-check.js)
const vessels = new Map();   // mmsi -> { mmsi, name, imo, callSign, shipType, destination, draught, aisClass, … }
const status = { hasKey: false, connected: false, error: null, messages: 0, rejected: 0, repeatIgnored: 0, longRangeIgnored: 0 };
// Punto 33: un messaggio ritrasmesso (RepeatIndicator > 0) non sposta una nave con un fix diretto (p.dts) da meno di
// REPEAT_WINDOW_MS (60 s, REPEAT_MS di public/ais-logic.js; la variabile REPEAT_MS solo per i test): repeatIgnored in
// /api/status. Accettato, la posizione ha rep: true (rep: 1 nelle risposte, «via ripetitore» nella scheda).
const REPEAT_WINDOW_MS = envPositive('REPEAT_MS', REPEAT_MS);
// Punto 32: tipo 27 (LongRangeAisBroadcastMessage, posizione approssimata) ignorato se l'ultimo fix preciso è più recente di
// min(LONG_RANGE_WINDOW_MS, 0,25 NM alla sua velocità) (longRangeOk; 10 min, la variabile LONG_RANGE_MAX_MS solo per i test):
// longRangeIgnored in /api/status. Accettato: approx (approx: 1 nelle risposte), in copertura, mai nella scia.
const LONG_RANGE_WINDOW_MS = envPositive('LONG_RANGE_MAX_MS', LONG_RANGE_MAX_MS);

// Stato del mondo per la pagina (gruppo 6, lotto A, generalizzato da Open Waters a tutte le fonti di sources/):
// hasKey = chiave aisstream oppure una fonte non aisstream accesa (non 'off'); connected = aisstream collegato oppure
// un'altra fonte attiva (dati negli ultimi 3 min); error = nessuno se un'altra fonte è attiva (revisione 2 di Open Waters: con
// la chiave aisstream in uso altrove, 429, la riga di stato mostrava l'errore di aisstream invece delle navi, che arrivavano
// da Open Waters; resta in health e nei log), altrimenti quello di aisstream se ha la chiave e non è in pensione, poi il primo
// errore delle altre fonti col nome davanti («Open Waters: …»). Con la sola aisstream: come prima.
// Revisione 1 e 2 del gruppo 6: solo la pensione per l'ora di fine (aisstream chiuso) toglie l'errore di aisstream, e allora
// passa quello delle altre fonti; D5: in quella pensione «collegato» solo con dati arrivati (il tentativo orario può aprire
// una connessione che non manda niente).
function worldFlags() {
  const now = Date.now(), ais = sources?.get('aisstream'), others = sources ? sources.list.filter(x => x !== ais) : [];
  const ended = !!ais && ais.ended();
  const otherActive = others.some(x => x.active(now));
  let error = null;
  if (!otherActive) {
    const other = others.map(x => [x, x.error?.()]).find(([, e]) => e);
    error = ais && status.hasKey && !ended ? status.error : other ? `${other[0].label || other[0].name}: ${other[1]}` : null;
  }
  return { hasKey: (!!ais && status.hasKey) || others.some(x => x.stats(now).state !== 'off'),
    connected: (!!ais && status.connected && (!ended || ais.active(now))) || otherActive, error };
}
let dataVersion = 0;  // cresce a ogni cambio di navi o posizioni: dice se una risposta in cache è ancora attuale
// (anche agli eventi della connessione con aisstream: lo stato del server viaggia nelle risposte fmt=2 in cache)
// Identità di questo avvio del processo (lotto C): un since= di un altro avvio non vale (punto 66). Ora + caso, in base 36.
const BOOT = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
// compressione con aisstream: negotiated = permessage-deflate accettato all'apertura, confirmed = CompressionEnabled
// della SubscriptionConfirmation (null finché non arriva). aisstream limita la banda delle connessioni non compresse.
status.compression = null;
// snapshot (punto 22): store = tipo di destinazione ('file' o null), restored = navi ripristinate all'avvio,
// restoreError = problema del ripristino (resta fino al riavvio), poi dell'ultimo salvataggio riuscito ora (savedAt),
// byte gzip, navi e durata; error = problema dell'ultimo salvataggio (null dopo uno riuscito). Mai percorsi.
status.snapshot = { store: SNAPSHOT_STORE ? SNAPSHOT_STORE.kind : null, restored: 0, restoreError: null, savedAt: null, bytes: null,
  vessels: null, ms: null, error: null };

// Testo AIS (cleanText) e IMO con la cifra di controllo (isIMO): in public/ais-logic.js, perché snapshot.js applica le
// stesse regole al ripristino (punto 22)
const clean = cleanText;

// Dimensioni AIS: distanze dell'antenna da prua (A), poppa (B), sinistra (C) e dritta (D), interi nei campi AIS (A e B
// 0-511, C e D 0-63). length = A + B se A e B sono validi e la somma > 0, width = C + D se C e D sono validi e la somma
// > 0, ognuna per conto suo; altrimenti resta il valore di prima (revisione del lotto A, 3: prima {A: 512, B: 10} dava
// 522 e {A: -1, B: 10} 9).
// Punto 16: anche le quattro distanze (per la sagoma del punto 15 e il centro dello scafo) se valgono tutte e A + B > 0,
// in memoria come un solo intero (v.dimBits, packDim di public/ais-logic.js: con un array per nave circa 120 byte in più);
// le risposte lo trasformano in [A, B, C, D] solo quando servono (shipFeature con { dim }, vesselJson).
// Regole in dimFields di public/ais-logic.js (le stesse per il Baltico nella pagina).
function setDimensions(v, d) {
  if (!d || typeof d !== 'object') return;
  const { length, width, dim } = dimFields(d.A, d.B, d.C, d.D);
  if (length != null) v.length = length;
  if (width != null) v.width = width;
  if (dim) v.dimBits = packDim(...dim);
}
// dati statici di una nave per /api/vessel: dimBits → dim [A, B, C, D] (assente senza dimensioni)
function vesselJson(v) {
  if (!v) return null;
  if (v.dimBits == null) return v;
  const { dimBits, ...rest } = v;
  return { ...rest, dim: unpackDim(dimBits) };
}

// ETA AIS: mese, giorno, ora e minuto in UTC, senza anno (0 / 24 / 60 = non disponibile).
// Ogni campo deve essere un intero nel suo intervallo: altrimenti null (mese o giorno non validi = ETA null)
const intIn = (x, min, max) => Number.isInteger(x) && x >= min && x <= max ? x : null;
function etaOf(e) {
  const month = intIn(e?.Month, 1, 12), day = intIn(e?.Day, 1, 31);
  if (month === null || day === null) return null;
  return { month, day, hour: intIn(e.Hour, 0, 23), minute: intIn(e.Minute, 0, 59) };
}

// Prua vera AIS (TrueHeading, 9 bit): 0-359 gradi; 511 = non disponibile, gli altri valori (es. 496) non sono una prua
const hdg = h => Number.isInteger(h) && h >= 0 && h <= 359 ? h : null;
// Velocità di accostata AIS (RateOfTurn, da -127 a 127): -128 = non disponibile. La classe B non la trasmette.
const rotOf = r => Number.isInteger(r) && r >= -127 && r <= 127 ? r : null;

// Ricerca (punto 12): nome e nominativo normalizzati (norm) solo delle navi per cui sono diversi da quelli salvati (accenti,
// minuscole, - . /), così search() non li normalizza a ogni richiesta; fuori da vessels, quindi mai nelle risposte
const searchNames = new Map();   // mmsi -> { name, call }
function indexNames(mmsi, v) {
  const name = norm(v.name), call = norm(v.callSign);
  if (name !== (v.name || '') || call !== (v.callSign || '')) searchNames.set(mmsi, { name, call });
  else searchNames.delete(mmsi);
}

function vessel(mmsi) {
  let v = vessels.get(mmsi);
  if (!v) { v = { mmsi }; vessels.set(mmsi, v); }
  return v;
}

// opts (fonti esterne: Open Waters, sources/openwaters.js): ts = ora vera della posizione (altrimenti l'ora di arrivo), src = fonte ('ow'), nelle
// risposte come src; shipType = tipo da usare se la nave non ne ha uno. Copertura, salute del flusso, ancore lasciate
// (removedLog) e il «cambiata» dei delta (infoChanged) usano sempre l'ora di arrivo: revisione 1, con l'ora vera, già nel
// passato rispetto al since della pagina, le navi di Open Waters non arrivavano mai negli aggiornamenti incrementali.
// Gruppo 6, lotto A: tutte le fonti passano da qui (ingest, dopo la porta comune admit()). Salute del flusso (health) e
// msgTypes solo per aisstream (!opts.src); opts.counter = contatore della fonte (accettate e scartate per fonte); i dati
// statici di una fonte esterna (opts.src) non cancellano i campi già noti quando mancano.
function handle(msg, opts) {
  if (msg.error) { status.error = msg.error; dataVersion++; return; }
  if (msg.MessageType === 'SubscriptionConfirmation') {
    dataVersion++;
    // non è un messaggio AIS: non lo conto
    if (status.compression) status.compression.confirmed = msg.Message?.CompressionEnabled === true;
    status.error = null;
    return;
  }
  // status.messages, health.add('msg') e msgTypes li conta ingest() prima della porta (revisione 6: anche i doppioni)
  const ext = !!opts?.src, counter = opts?.counter;
  if (!ext) status.error = null;   // revisione 2: solo un messaggio di aisstream dice che aisstream va
  const flow = kind => { if (!ext) health.add(kind, Date.now()); counter?.add(kind); };   // punto 34 e contatore della fonte
  const md = msg.MetaData || {};
  // MMSI: intero da 1 a 9 cifre; altrimenti (stringa, 0, negativo, decimale, mancante) il messaggio non è di una nave
  const mmsi = md.MMSI;
  if (!Number.isInteger(mmsi) || mmsi <= 0 || mmsi > 999999999) return;
  // punto 17: gli oggetti che non sono navi prima di vessel(mmsi); dataVersion cambia solo se cambiano gli allarmi
  if (handleObject(msg.Message || {}, mmsi, md)) return;
  dataVersion++;
  const v = vessel(mmsi), oldName = v.name, oldCall = v.callSign, oldType = v.shipType, oldLen = v.length, oldWid = v.width,
    oldDim = v.dimBits;
  const oldStaticTs = v.staticTs, oldDest = v.destination, oldEta = v.eta, oldDraught = v.draught, tHandle = Date.now();
  archive?.touch(mmsi, tHandle);   // punto 100: la nave si archivia al prossimo flush
  if (opts?.shipType != null && v.shipType == null) v.shipType = opts.shipType;
  let moved = false;   // posizione accettata in questo messaggio: il suo ts copre già i cambi dei dati
  // revisione 1 di 98a303e: il doppione di una fonte esterna (noPosition con src) non riscrive: nome e tipo solo se mancano,
  // classe AIS mai (Open Waters rilegge le stesse navi ogni 60 s: il nome non deve cambiare avanti e indietro)
  const keep = ext && opts?.noPosition;
  if (clean(md.ShipName) && !(keep && v.name)) v.name = clean(md.ShipName);

  const m = msg.Message || {};
  const pos = m.PositionReport || m.StandardClassBPositionReport || m.ExtendedClassBPositionReport;
  // classe AIS dall'ultimo messaggio (in /api/vessel): la scheda spiega che le navi di classe B non mandano i dati di viaggio
  if (keep) { /* classe dall'ultimo messaggio della nave, non dal doppione di un'altra fonte */ }
  else if (m.PositionReport || m.ShipStaticData) v.aisClass = 'A';
  else if (m.StandardClassBPositionReport || m.ExtendedClassBPositionReport || m.StaticDataReport) v.aisClass = 'B';
  // punto 32: posizione approssimata a lungo raggio (tipo 27): stesso percorso delle altre, con approx e senza la scia
  const lr = m.LongRangeAisBroadcastMessage;
  if (m.ExtendedClassBPositionReport && !(keep && v.shipType != null)) { v.shipType = pos.Type; setDimensions(v, pos.Dimension); }
  // revisione 6 del gruppo 6: opts.noPosition (doppione o posizione più vecchia di un'altra fonte, admit()) = nome, tipo,
  // dimensioni e classe sì, la posizione no (niente copertura, scia, accettate né scartate)
  if ((pos || lr) && !opts?.noPosition) {
    const src = pos || lr, recv = Date.now(), ts = opts?.ts ?? recv, from = opts?.src ?? null;
    // heading e rot fanno parte del fix: passano anche per candidato e conferma di position-check.js
    // tipo 27: velocità intera 0-62 (63 = n.d. → 102,3), rotta intera 0-359 (511 = n.d. → 360), niente prua né accostata,
    // precisione 1/10 di primo (~185 m); dalla classe A (ITU-R M.1371)
    const fix = pos ? { lat: pos.Latitude, lon: pos.Longitude, sog: pos.Sog, cog: pos.Cog,
      heading: hdg(pos.TrueHeading), rot: rotOf(pos.RateOfTurn), navStat: pos.NavigationalStatus, ts,
      classA: !!m.PositionReport, staticScore: staticImportance(v),   // per il campione (sample.js), non vanno nella risposta
      dts: null, rep: false, approx: false, src: from }
      : { lat: lr.Latitude, lon: lr.Longitude, sog: intIn(lr.Sog, 0, 62) ?? 102.3, cog: intIn(lr.Cog, 0, 359) ?? 360,
        heading: null, rot: null, navStat: lr.NavigationalStatus, ts, classA: true, staticScore: staticImportance(v),
        dts: null, rep: false, approx: true, src: from };
    // revisione 8: dts, rep e approx sempre nel letterale (stessa forma per tutte le posizioni: V8 non cambia la classe
    // nascosta a ogni nave ritrasmessa o approssimata; misura in docs/prestazioni.md, «Diretta e salute»)
    // scarto posizioni non valide e salti impossibili (un salto confermato due volte è accettato)
    // punto 33: copia ritrasmessa con un fix diretto recente → niente posizione (i dati statici del messaggio sì)
    // (revisione 5: anche il tipo 27 ritrasmesso)
    const repeated = Number.isInteger(src.RepeatIndicator) && src.RepeatIndicator > 0;
    if (repeated && isValidFix(src) && !repeatOk(positions.get(mmsi), ts, REPEAT_WINDOW_MS)) status.repeatIgnored++;
    // punto 32: tipo 27 solo se l'ultimo fix preciso è abbastanza vecchio (longRangeOk) o era già approssimato
    // (revisione 5: con PositionLatency, posizione di oltre 5 s fa, mai al posto di un fix di meno di 3 min)
    else if (lr && isValidFix(src) && !longRangeOk(positions.get(mmsi), ts, LONG_RANGE_WINDOW_MS,
      { latency: lr.PositionLatency === true || lr.PositionLatency === 1 })) status.longRangeIgnored++;
    else if (!isValidFix(src)) { status.rejected++; flow('rejected'); }
    else {
      coverage?.add(src.Latitude, src.Longitude, recv);   // punto 19: ricevuta, anche se poi è un salto scartato
      const r = step(positions.get(mmsi), candidates.get(mmsi), fix);
      if (r.accept) {
        const next = r.moving ? { ...fix, moving: true } : fix, old = positions.get(mmsi);
        // punto 33: dts = ora dell'ultimo fix diretto (resta quella di prima per un ritrasmesso e per un tipo 27), rep solo
        // per i ritrasmessi
        if (repeated || lr) { if (repeated) next.rep = true; if (old?.dts != null) next.dts = old.dts; } else next.dts = fix.ts;
        // revisione 1 (delta.js): ancora lasciata = la pagina che aveva la nave lì la deve togliere, ovunque sia ora
        // (ancora in due numeri sulla posizione, alat e alon, solo se diversa dalla posizione stessa: niente oggetto in più
        // per nave e niente numeri in più per le navi ferme e appena ancorate)
        const a = old ? anchorMove({ lat: old.alat ?? old.lat, lon: old.alon ?? old.lon }, next) : null;
        if (a?.left) removedLog.add(mmsi, recv, a.left.lat, a.left.lon);
        if (a && (a.anchor.lat !== next.lat || a.anchor.lon !== next.lon)) { next.alat = a.anchor.lat; next.alon = a.anchor.lon; }
        positions.set(mmsi, next);
        ghosts.delete(mmsi);   // punto 45: di nuovo viva
        moved = true;
        if (fix.ts < recv) infoChanged.set(mmsi, recv);   // posizione con l'ora vera (Open Waters): cambiata adesso per i delta
        flow('accepted');   // punto 34
        // punto 20: scia campionata (track.js); velocità e rotta come le manda la nave (n.d. = null nel buffer); punto 32:
        // mai una posizione approssimata (~185 m: una scia a zig-zag)
        if (!lr) tracks.add(mmsi, { t: fix.ts, lat: fix.lat, lon: fix.lon, sog: fix.sog, cog: fix.cog, navStat: fix.navStat });
        // punti 100 e 102: passaggi per cella e soste in porto (mai una posizione approssimata)
        if (!lr) archive?.position(mmsi, { t: fix.ts, lat: fix.lat, lon: fix.lon, sog: fix.sog, cog: fix.cog, navStat: fix.navStat }, recv,
          { destination: v.destination });
      } else { status.rejected++; flow('rejected'); }
      if (r.candidate) candidates.set(mmsi, r.candidate); else candidates.delete(mmsi);
    }
  }
  const st = m.ShipStaticData;
  if (st && ext) {
    // fonte esterna: solo i campi presenti e validi (un campo assente non cancella quello già noto da un'altra fonte);
    // D6: staticTs solo se c'era almeno un campo (uno statico vuoto non rende «recenti» i dati di prima)
    // Gruppo 6, lotto B (revisione 5): staticTs = ora della fonte (opts.ts, es. timestamp dei metadati di Digitraffic; mai nel
    // futuro, senza l'ora di arrivo); dati più vecchi di quelli in memoria (aisstream, snapshot) aggiungono solo i campi che
    // mancano, senza cambiare staticTs
    const sts = Number.isFinite(opts.ts) ? Math.min(opts.ts, tHandle) : tHandle, fields = staticFields(st, etaOf);
    if (v.staticTs != null && sts <= v.staticTs) {
      for (const [k, x] of Object.entries(fields)) if (v[k] == null || v[k] === '') v[k] = x;
      if (v.length == null && v.width == null && v.dimBits == null) setDimensions(v, st.Dimension);
    } else {
      Object.assign(v, fields);
      setDimensions(v, st.Dimension);
      if (staticPresent(st, etaOf)) v.staticTs = sts;
    }
  } else if (st) {
    if (clean(st.Name)) v.name = clean(st.Name);
    v.imo = isIMO(st.ImoNumber) ? st.ImoNumber : null;
    v.callSign = clean(st.CallSign);
    v.shipType = st.Type;
    v.destination = clean(st.Destination);
    v.draught = st.MaximumStaticDraught || null;
    setDimensions(v, st.Dimension);
    v.eta = etaOf(st.Eta);
    v.staticTs = Date.now();
  }
  const sd = m.StaticDataReport;
  if (sd) {
    if (clean(sd.ReportA?.Name)) v.name = clean(sd.ReportA.Name);
    if (clean(sd.ReportB?.CallSign)) v.callSign = clean(sd.ReportB.CallSign);
    if (sd.ReportB?.ShipType) v.shipType = sd.ReportB.ShipType;
    setDimensions(v, sd.ReportB?.Dimension);
    v.staticTs = Date.now();
  }
  if (v.name !== oldName || v.callSign !== oldCall) indexNames(mmsi, v);
  // revisione 2: dati della riga del delta (nome, tipo, dimensioni: length, width e dimBits, l'intero di packDim, per la
  // sagoma con dim=1) cambiati senza ts né staticTs nuovi, di una nave in mappa
  // (gruppo 6, lotto B: anche con uno staticTs nuovo ma nel passato, l'ora dei metadati di una fonte esterna)
  if (!moved && !(v.staticTs !== oldStaticTs && v.staticTs >= tHandle) && positions.has(mmsi) && (v.name !== oldName || v.shipType !== oldType || v.length !== oldLen || v.width !== oldWid ||
      v.dimBits !== oldDim))
    infoChanged.set(mmsi, Date.now());
  // parte statica del punteggio del campione (sample.js), ricalcolata qui perché i dati statici cambiano solo qui
  const cur = positions.get(mmsi);
  if (cur) cur.staticScore = staticImportance(v);
  // voce 49: ogni cambio di pescaggio dichiarato, con l'ora del messaggio e la posizione viva (una chiamata solo se il valore cambia)
  if (archive && v.draught > 0 && v.draught !== oldDraught) archive.draught(mmsi, v.draught, tHandle, cur && isLive(cur, tHandle) ? cur : null);
  // punto 70: destinazione e ETA dichiarate per «in arrivo» (indice inverso dell'archivio): solo se cambiano, o alla prima
  // posizione di una nave di cui l'archivio non sa ancora niente; l'archivio non fa niente se testo ed ETA sono quelli di prima
  if (archive && cur && v.destination && (v.destination !== oldDest || v.eta !== oldEta || (moved && !archive.arrivals.has(mmsi)))) {
    archive.destination(mmsi, v.destination, v.eta, cur, tHandle);
  }
}

// Punto 17 (decisione 2): smista i messaggi che non sono di navi in objects. true = messaggio di un oggetto (niente vessels).
// Coordinate con isValidFix di position-check.js (91/181 = n.d.); valori AIS «non disponibili» → null (quota 4095, velocità
// 1023, rotta 360). Un messaggio di sicurezza (testo) di qualunque MMSI va in objects.text; ogni messaggio di un radiofaro
// (MMSI 970/972/974) è del radiofaro.
const intOr = (x, min, max) => Number.isInteger(x) && x >= min && x <= max ? x : null;
const numOr = (x, min, max) => typeof x === 'number' && x >= min && x < max ? x : null;
function handleObject(m, mmsi, md) {
  const now = Date.now();
  const changed = alarm => { if (alarm) dataVersion++; return true; };
  const a = m.AidsToNavigationReport;
  if (a) {
    if (!isValidFix(a)) return true;
    const sub = intOr(a.Type, 0, 31) ?? 0;
    // fuori posizione: valido solo per un AtoN galleggiante e con il secondo del timestamp ≤ 59 (ITU-R M.1371, messaggio 21)
    const off = atonFloating(sub) && a.OffPosition === true && !(a.Timestamp > 59);
    const name = clean(String(a.Name || '') + String(a.NameExtension || '')) || clean(md.ShipName) || undefined;
    return changed(objects.update('aton', mmsi, { lat: a.Latitude, lon: a.Longitude, name, sub, virtual: a.VirtualAtoN === true, off }, now));
  }
  const b = m.BaseStationReport;
  if (b) return changed(isValidFix(b) && objects.update('base', mmsi, { lat: b.Latitude, lon: b.Longitude }, now));
  const air = m.StandardSearchAndRescueAircraftReport;
  if (air) {
    return changed(isValidFix(air) && objects.update('air', mmsi, { lat: air.Latitude, lon: air.Longitude,
      alt: intOr(air.Altitude, 0, 4094), sog: numOr(air.Sog, 0, 1023), cog: numOr(air.Cog, 0, 360) }, now));
  }
  const sb = m.SafetyBroadcastMessage;
  if (sb) {
    const before = objects.alarmsChanged;
    objects.text(mmsi, sb.Text, now);
    return changed(objects.alarmsChanged !== before);
  }
  const sub = beaconKind(mmsi);
  if (!sub) return false;
  const pos = m.PositionReport || m.StandardClassBPositionReport || m.ExtendedClassBPositionReport;
  if (!pos || !isValidFix(pos)) return true;
  coverage?.add(pos.Latitude, pos.Longitude, now);   // punto 19: anche i radiofari sono posizioni ricevute
  return changed(objects.update('beacon', mmsi, { lat: pos.Latitude, lon: pos.Longitude, sub, navStat: pos.NavigationalStatus,
    sog: numOr(pos.Sog, 0, 102.3), cog: numOr(pos.Cog, 0, 360), name: clean(md.ShipName) || undefined }, now));
}

// Staffetta (standby.js): con AISSTREAM_STANDBY_URL (l'/api/status del server principale, la VM) questo server è la
// riserva (Render): si collega ad aisstream solo quando il principale non risponde da STANDBY_DOWN_MS e lascia la chiave
// quando risponde di nuovo da STANDBY_UP_MS. Una sola chiave, una sola connessione alla volta.
const STANDBY_URL = (process.env.AISSTREAM_STANDBY_URL || '').trim();
const standby = STANDBY_URL ? new Standby({ checkMs: process.env.STANDBY_CHECK_MS, downMs: process.env.STANDBY_DOWN_MS,
  upMs: process.env.STANDBY_UP_MS, timeoutMs: process.env.STANDBY_TIMEOUT_MS }) : null;
const standbyWaiting = () => !!standby && !standby.active;

// Fonti AIS (gruppo 6, lotto A, sources/): AIS_SOURCES sceglie quali (default sources/index.js, OPENWATERS_REST=1/0 come
// prima). Ogni messaggio passa da ingest(): conteggio per fonte, porta comune admit() di sources/merge.js per le posizioni
// (fonte più recente per MMSI, doppioni entro SOURCE_MARGIN_MS fra fonti diverse, conservazione, radiofari), poi handle().
// aisstream (sources/aisstream.js) con src null e l'ora di arrivo: da sola si comporta come prima.
const SOURCE_NAMES = parseSources(process.env);
const SOURCE_MARGIN = envNumber('SOURCE_MARGIN_MS', SOURCE_MARGIN_MS);
const PKG_VERSION = (() => { try { return require('./package.json').version; } catch { return null; } })();
const USER_AGENT = `BoatRadar/${PKG_VERSION || '1.0'} (https://github.com/lorenzomp7/BoatRadar)`;
const POS_KINDS = ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'LongRangeAisBroadcastMessage'];
const counters = new Map();   // nome della fonte → SourceCounter
// Messaggi ricevuti (non {error} né la conferma della sottoscrizione): status.messages per tutte le fonti, salute del flusso e
// msgTypes solo per aisstream; prima della porta, così contano anche i doppioni (revisione 6)
function countMessage(msg, ext) {
  if (!msg || typeof msg !== 'object' || msg.error || msg.MessageType === 'SubscriptionConfirmation') return;
  status.messages++;
  if (ext) return;
  health.add('msg', Date.now());   // punto 34
  const type = msg.MessageType ?? Object.keys(msg.Message || {})[0];
  const tk = AIS_TYPES.has(type) ? type : 'other';
  msgTypes[tk] = (msgTypes[tk] || 0) + 1;
}
function ingest(name, msg, meta = {}) {
  const now = Date.now(), counter = counters.get(name), src = sources?.get(name);
  const code = src ? src.code ?? null : null;
  counter?.message(now);
  countMessage(msg, code != null);
  const m = msg && typeof msg === 'object' && msg.Message && typeof msg.Message === 'object' ? msg.Message : {};
  const kind = POS_KINDS.find(k => m[k]), mmsi = msg?.MetaData?.MMSI;
  const opts = code == null ? { counter } : { ts: meta.ts, src: code, shipType: meta.shipType, counter };
  // non posizioni (statici, oggetti, conferma, {error}) e MMSI non validi: dritti a handle()
  if (!kind || !Number.isInteger(mmsi) || mmsi <= 0 || mmsi > 999999999) { handle(msg, opts); return 'ok'; }
  const p = m[kind], lr = kind === 'LongRangeAisBroadcastMessage';
  const ts = code == null ? now : meta.ts;
  const r = admit({ cur: positions.get(mmsi), cand: candidates.get(mmsi), ghost: ghosts.get(mmsi), now, margin: SOURCE_MARGIN,
    limits: LIMITS, fix: { ts, src: code, beacon: !!beaconKind(mmsi), push: !!src?.push,
      sog: lr ? intIn(p.Sog, 0, 62) ?? 102.3 : p.Sog, navStat: p.NavigationalStatus } });
  if (code != null && Number.isFinite(ts)) opts.ts = Math.min(ts, now);   // fino a 60 s nel futuro: adesso
  if (r !== 'ok') {
    counter?.add(r);
    // revisione 6: un doppione porta ancora nome, tipo, dimensioni e classe; una posizione più vecchia solo da aisstream (una
    // fonte esterna più vecchia è un dato già superato: Open Waters rilegge le stesse navi); stale e future no
    if (r === 'dup' || (r === 'older' && code == null)) handle(msg, { ...opts, noPosition: true });
    return r;
  }
  handle(msg, opts);
  return r;
}
// Eventi delle fonti (collegata, scollegata, pensione, attiva o no): dataVersion++ (lo stato viaggia nelle risposte fmt=2 in
// cache) e UptimeLog = almeno una fonte a flusso collegata (revisione 8; con la sola aisstream come prima)
let activeKey = '';
function sourcesChanged() {
  dataVersion++;
  if (!sources) return;
  const now = Date.now();
  if (sources.pushConnected()) uptime.up(now); else uptime.down(now);
  activeKey = sources.active(now).join(',');
}
const sources = createSources(SOURCE_NAMES, name => {
  const counter = new SourceCounter();
  counters.set(name, counter);
  return { counter, now: () => Date.now(), env: process.env, limits: LIMITS, userAgent: USER_AGENT, log: console,
    changed: sourcesChanged, emit: (msg, meta) => ingest(name, msg, meta),
    // solo per aisstream: stato di /api/status, salute del flusso, tipi della sottoscrizione, staffetta
    status, health, subscribedTypes: SUBSCRIBED_TYPES, standbyWaiting };
});
const ais = sources.get('aisstream');
// fonti attive cambiate senza un evento (es. aisstream da più di 3 min senza dati): lo stato in cache si aggiorna
setInterval(() => { if (sources.active(Date.now()).join(',') !== activeKey) sourcesChanged(); }, 5000).unref();

async function standbyCheck() {
  let ok = false;
  try {
    const r = await fetch(STANDBY_URL, { signal: AbortSignal.timeout(standby.o.timeoutMs),
      headers: { 'User-Agent': 'BoatRadar (server di riserva)' } });
    ok = r.ok;
    await r.arrayBuffer().catch(() => {});
  } catch { ok = false; }
  const act = standby.check(ok, Date.now());
  if (act === 'take') {
    console.log(`staffetta: il server principale non risponde da ${Math.round(standby.o.downMs / 1000)} s, mi collego ad aisstream`);
    ais?.take();
  } else if (act === 'release') {
    console.log('staffetta: il server principale risponde di nuovo, lascio la chiave di aisstream');
    ais?.release();
    dataVersion++;
  }
}
if (standby) {
  console.log('staffetta: server di riserva, aisstream solo se il principale non risponde');
  standbyCheck();
  setInterval(standbyCheck, standby.o.checkMs).unref();
}

// Punto 34: stato della connessione per gli avvisi di health.js; navi uniche delle 24 h = posizioni e navi sparite con una
// posizione delle ultime 24 h (scansione di positions e ghosts, ~130.000 voci, al più ogni HEALTH_UNIQUE_MS: nessuna memoria
// in più); partial = alcune navi sparite sono uscite per il tetto GHOSTS_MAX (allora «almeno»).
// Gruppo 6: retired = aisstream in pensione (o non fra le fonti): nessun avviso, come la riserva in attesa.
// Revisione 1: solo la pensione per l'ora di fine (o aisstream non fra le fonti) zittisce gli avvisi; con le chiusure vuote
// restano «disconnected» e gli altri.
const healthCtx = () => ({ hasKey: status.hasKey, connected: status.connected, compression: status.compression,
  lastMessage: ais ? ais.lastMessage() : 0, standby: standbyWaiting(), retired: !ais || ais.ended() });
let uniqueCache = null;
function unique24h(now) {
  if (uniqueCache && now - uniqueCache.t < HEALTH_UNIQUE_MS) return uniqueCache;
  const from = now - 24 * 3600e3;
  let n = 0;
  for (const p of positions.values()) if (p.ts > from) n++;
  for (const p of ghosts.values()) if (p.ts > from) n++;
  return (uniqueCache = { t: now, n, partial: ghostStats.evicted > 0 });
}
const healthBody = now => health.stats(now, { uptime, unique24h: unique24h(now), status: healthCtx() });
setInterval(() => {
  const { started, ended } = health.check(Date.now(), healthCtx());
  for (const a of started) console.warn(`salute: inizia ${a.code}: ${a.text}`);
  for (const code of ended) console.warn(`salute: finisce ${code}`);
}, HEALTH_CHECK_MS).unref();

setInterval(() => {
  const now = Date.now();
  let removed = false;
  for (const [mmsi, p] of positions) {
    if (isLive(p, now)) continue;
    positions.delete(mmsi); removed = true;
    removedLog.add(mmsi, expiresAt(p), p.lat, p.lon);   // per i delta (since=): la pagina che l'aveva la toglie
    // punto 45: fantasma (prima delete, così l'ordine della Map è quello di scadenza)
    p.gType = vessels.get(mmsi)?.shipType;
    ghosts.delete(mmsi); ghosts.set(mmsi, p);
  }
  for (const [mmsi, p] of ghosts) if (p.ts + GHOST_MS < now) ghosts.delete(mmsi);
  while (ghosts.size > GHOSTS_MAX) { ghosts.delete(ghosts.keys().next().value); ghostStats.evicted++; }
  if (removed) dataVersion++;
  removedLog.prune(now - DELTA_MAX_MS);
  for (const [mmsi, t] of infoChanged) if (t < now - DELTA_MAX_MS) infoChanged.delete(mmsi);
  pruneOlder(candidates, now - LIMITS.movingMs);
  tracks.prune(now);   // punto 20: navi senza fix nelle ultime 12 h
  objects.prune(now);  // punto 17: oggetti scaduti per tipo, testi dopo 6 h
  coverage?.prune(now);   // punto 19: colonne dell'ora; celle a zero da 24 h liberate (scansione solo a ora cambiata)
  // i dati statici arrivano solo ogni 6 minuti: li conservo 48 ore, così una nave che riappare li ha subito
  const staticLimit = Date.now() - 48 * 3600 * 1000;
  for (const [mmsi, v] of vessels) if (!positions.has(mmsi) && !(v.staticTs > staticLimit)) { vessels.delete(mmsi); searchNames.delete(mmsi); }
}, POSITIONS_CLEANUP_MS);

// La pagina può stare su un altro dominio (GitHub Pages): le API sono pubbliche e in sola lettura,
// quindi di base le può leggere qualunque origine; CORS_ORIGIN la restringe (es. https://lorenzomp7.github.io)
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

const apiHeaders = () => ({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': CORS_ORIGIN, ...(CORS_ORIGIN === '*' ? {} : { Vary: 'Origin' }) });
// Accept-Encoding: «gzip» senza distinzione di maiuscole, escluso con q=0 (x-gzip e * non contano)
const acceptsGzip = req => (req.headers['accept-encoding'] || '').split(',').some(part => {
  const [name, ...params] = part.split(';').map(x => x.trim().toLowerCase());
  const q = params.find(p => p.startsWith('q='));
  return name === 'gzip' && !(q && Number(q.slice(2)) === 0);
});

// gzip asincrono (revisione 7, come compress() della cache): i delta e le altre risposte fuori dalla cache non bloccano il
// ciclo degli eventi; se la compressione non riesce, la risposta parte non compressa
// minGzip (revisione del lotto A, 7): sotto questi byte nessuna compressione. Solo /api/track lo usa (1024): applicato a
// tutte le risposte romperebbe il contratto di include= e delle altre API piccole, sempre in gzip (test/api-pagina.test.js).
function json(req, res, body, extra = {}, code = 200, minGzip = 0) {
  const headers = { ...apiHeaders(), ...extra };
  const data = Buffer.from(JSON.stringify(body));
  const send = (buf, more = {}) => { res.writeHead(code, { ...headers, ...more }); res.end(buf); };
  if (!acceptsGzip(req) || data.length < minGzip) return send(data, minGzip ? { Vary: headers.Vary ? headers.Vary + ', Accept-Encoding' : 'Accept-Encoding' } : {});
  gzipAsync(data).then(buf => send(buf, { 'Content-Encoding': 'gzip' }), () => send(data));
}

// bbox = "minLon,minLat,maxLon,maxLat"; con minLon > maxLon l'area attraversa l'antimeridiano
function inBox(box, p) {
  if (!box) return true;
  const [w, s, e, n] = box;
  if (p.lat < s || p.lat > n) return false;
  return w <= e ? p.lon >= w && p.lon <= e : p.lon >= w || p.lon <= e;
}

// Parametri di /api/locations, letti solo qui: gli stessi valori filtrano le navi e formano la chiave della
// cache, quindi due richieste con la stessa chiave hanno la stessa risposta e i parametri sconosciuti non creano
// voci nuove. Ogni nuovo parametro di /api/locations va aggiunto qui; nella chiave entrano bbox, limit e, solo se un
// filtro è attivo, la sua forma canonica (filterKey); non include, perché le richieste con include non passano dalla
// cache (vedi sendLocations) e ignorano i filtri. Senza filtro (o con soli filtri non validi) la chiave resta
// `bbox=…&limit=…` come prima del punto 9.
function locationsParams(query) {
  const box = roundBox(query.get('bbox')?.split(',').map(Number));
  // limit valido: intero da 1 a MAX_FEATURES; negativo, zero o non intero vale come il massimo
  const asked = Number(query.get('limit'));
  const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_FEATURES) : MAX_FEATURES;
  // include=mmsi1,mmsi2 (anche ripetuto, spazi attorno ai valori ignorati): null se assente o vuoto, altrimenti
  // i primi MAX_INCLUDE MMSI validi (1-9 cifre, > 0) nell'ordine dato, senza doppioni ([] se nessuno è valido)
  const parts = query.getAll('include').flatMap(v => v.split(',')).map(x => x.trim()).filter(Boolean);
  const include = parts.length
    ? [...new Set(parts.filter(x => /^\d{1,9}$/.test(x)).map(Number).filter(n => n > 0))].slice(0, MAX_INCLUDE) : null;
  // filtri (punto 9, parseFilter di public/ais-logic.js): types e status anche ripetuti (valori uniti); gli altri
  // valgono solo se compaiono una volta. Non validi = nessun vincolo; nessun vincolo = filter null.
  const one = name => { const all = query.getAll(name); return all.length === 1 ? all[0] : null; };
  const filter = parseFilter({ types: query.getAll('types').join(','), status: query.getAll('status').join(','),
    minSog: one('minSog'), maxSog: one('maxSog'), seen: one('seen'), moving: one('moving'), hazard: one('hazard') });
  // lotto C: fmt=2 = corpo compatto (encodeLocations, punto 21), altrimenti GeoJSON; dim=1 = anche le dimensioni A-D
  // (lotto A, da zoom 13). Nella chiave in coda e solo se presenti: le chiavi di prima non cambiano.
  const fmt = one('fmt') === '2' ? 2 : 1, dim = one('dim') === '1';
  // since (ms, time della risposta precedente) e boot (BOOT di quella risposta): aggiornamento incrementale (fase C2), solo
  // con fmt=2; fuori dalla chiave, perché un delta non passa dalla cache
  const sinceText = one('since'), since = /^\d{1,16}$/.test(sinceText || '') ? Number(sinceText) : null;
  const boot = one('boot');
  return { box, limit, include, filter, fmt, dim, since, boot,
    key: `bbox=${box ? box.join(',') : ''}&limit=${limit}${filter ? '&' + filterKey(filter) : ''}${fmt === 2 ? '&fmt=2' : ''}${dim ? '&dim=1' : ''}` };
}

// bbox arrotondato verso l'esterno, così viste quasi uguali (piccoli spostamenti della mappa) condividono la
// stessa voce. Passo = potenza di 2 di grado ≥ 1/8 del lato maggiore, fra 1/64° e 0,25°: una vista di porto
// si allarga di poco, una vista grande di al massimo 0,25° per lato. bbox non valido = null (tutto il mondo).
function roundBox(box) {
  if (box?.length !== 4 || box.some(isNaN)) return null;
  let [w, s, e, n] = box;
  const crosses = w > e;   // attraversa l'antimeridiano
  const side = Math.max(crosses ? e - w + 360 : e - w, n - s);
  const step = Math.min(0.25, Math.max(1 / 64, 2 ** Math.ceil(Math.log2(side / 8)))) || 0.25; // NaN con ±Infinity
  const clamp = (x, m) => Math.max(-m, Math.min(m, x));
  w = clamp(Math.floor(w / step) * step, 180); e = clamp(Math.ceil(e / step) * step, 180);
  // sud > nord non contiene navi: arrotondare potrebbe farlo diventare una striscia valida
  if (s <= n) { s = clamp(Math.floor(s / step) * step, 90); n = clamp(Math.ceil(n / step) * step, 90); }
  if (crosses && w <= e) { w = -180; e = 180; } // attraversava l'antimeridiano e ora copre tutto
  return [w, s, e, n];
}

// Feature GeoJSON di una nave; heading e rot mancanti (null) non vanno nella risposta: undefined = chiave omessa.
// Punto 16: length (m, se nota) e cls: 'B' (solo per la classe B, dall'ultima posizione) per il simbolo; dim [A, B, C, D]
// (punto 15, sagoma) solo con opts.dim: la nave selezionata (include=) e, dal lotto C, la vista con dim=1
// Lotto A (media-3, contratto con il lotto B): con opts.voyage anche i dati di viaggio (destination, draught, eta come
// /api/vessel, aisClass), solo per include= (mai nella vista, in fmt=2 né in cache)
function shipFeature(mmsi, p, { dim = false, voyage = false } = {}) {
  const v = vessels.get(mmsi) || {};
  return { type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    properties: { mmsi, name: v.name, shipType: v.shipType, sog: p.sog, cog: p.cog, heading: p.heading ?? undefined,
      rot: p.rot ?? undefined, navStat: p.navStat, timestampExternal: p.ts, length: v.length ?? undefined,
      cls: p.classA ? undefined : 'B', dim: dim ? unpackDim(v.dimBits) : undefined, rep: p.rep ? 1 : undefined,
      approx: p.approx ? 1 : undefined, src: p.src ?? undefined,
      ...(voyage && { destination: v.destination || undefined, draught: v.draught ?? undefined, eta: v.eta ?? undefined,
        aisClass: v.aisClass ?? undefined }) } };
}

// Navi nel bbox con una posizione ancora valida (isLive: la pulizia periodica può non averle ancora tolte) che
// passano il filtro (punto 9, prima del campione: con types=tanker a zoom mondo ci sono tutte le petroliere).
// Restituisce la FeatureCollection (fc; total = navi nel bbox che passano) e expires: l'ora in cui la prima di queste
// navi scade o, con seen, smette di essere recente, cioè fino a quando la risposta resta uguale a dati fermi (la usa
// la cache, vedi sendLocations). Gli altri criteri dipendono solo dai dati: cambiano con dataVersion.
function locations({ box, limit, filter, dim = false }, now = Date.now()) {
  const hits = [];
  let expires = Infinity;
  const seenMs = filter?.seen != null ? filter.seen * 60000 : Infinity;
  for (const [mmsi, p] of positions) {
    if (!inBox(box, p)) continue;
    const end = Math.min(expiresAt(p), p.ts + seenMs);
    if (now > end) continue;
    if (filter && !passesFilter(p, vessels.get(mmsi), filter, now)) continue;
    hits.push([mmsi, p]);
    if (end < expires) expires = end;
  }
  // campione per importanza (punto 4, sample.js): oltre limit le navi più importanti, con un massimo per cella
  const shown = sampleByImportance(hits, limit, box, { staticOf: (m, p) => p.staticScore, now });
  // filter: il filtro applicato in forma canonica ('' senza filtro), così chi usa l'API vede cosa è stato accettato
  return { fc: { type: 'FeatureCollection', filter: filterKey(filter), total: hits.length, features: shown.map(([mmsi, p]) => shipFeature(mmsi, p, { dim })) }, expires };
}

// Navi chieste con include= (punto 3: la nave selezionata, più avanti le preferite): solo quelle che hanno una
// posizione, nell'ordine dato, senza bbox né campione; total = navi trovate. Sempre calcolata al momento, così la
// nave selezionata è aggiornata anche quando la vista viene dalla cache.
function included(include) {
  const now = Date.now();
  const features = include.filter(mmsi => positions.has(mmsi) && isLive(positions.get(mmsi), now))
    .map(mmsi => shipFeature(mmsi, positions.get(mmsi), { dim: true, voyage: true }));   // dimensioni e dati di viaggio sempre
  return { type: 'FeatureCollection', total: features.length, features };
}

// Cache di /api/locations. Una voce tiene la risposta compressa (gz); il JSON (raw) resta solo finché serve
// per comprimere, oppure se la voce è nata da una richiesta senza gzip. Ai client senza gzip una voce che ha
// solo gz si serve decomprimendola. Tetti: LOCATIONS_CACHE_SIZE voci e LOCATIONS_CACHE_BYTES byte (raw + gz);
// oltre esce la voce inserita per prima. Le voci con filtro (punto 9) hanno in più una quota loro,
// LOCATIONS_CACHE_FILTERED, e una voce filtrata che supera quota o tetti espelle la filtrata più vecchia: il traffico
// filtrato (combinazioni quasi infinite) non espelle mai le viste senza filtro, quelle della maggior parte delle pagine.
const locationsCache = new Map(); // chiave -> { key, filtered, version, t, expires, raw, keepRaw, gz: Promise<Buffer> | null, gzBuf, bytes }
const filteredKeys = new Set();   // chiavi delle voci con filtro, nell'ordine di inserimento
const cacheStats = { hits: 0, misses: 0, compressions: 0 };
let cacheBytes = 0;
const gzipAsync = require('util').promisify(zlib.gzip);
const gunzipAsync = require('util').promisify(zlib.gunzip);

function cacheRemove(key) {
  const entry = locationsCache.get(key);
  if (!entry) return;
  cacheBytes -= entry.bytes;
  locationsCache.delete(key);
  filteredKeys.delete(key);
}

// ricalcola i byte di una voce ancora in cache (dopo la compressione o dopo aver lasciato il JSON) ed espelle
function cacheResize(entry) {
  if (locationsCache.get(entry.key) === entry) {
    const bytes = (entry.raw?.length || 0) + (entry.gzBuf?.length || 0);
    cacheBytes += bytes - entry.bytes;
    entry.bytes = bytes;
  }
  while (filteredKeys.size > LOCATIONS_CACHE_FILTERED) cacheRemove(filteredKeys.values().next().value);
  while (locationsCache.size && (locationsCache.size > LOCATIONS_CACHE_SIZE || cacheBytes > LOCATIONS_CACHE_BYTES)) {
    // oltre un tetto per colpa di una voce filtrata escono solo voci filtrate (al limite lei stessa)
    const oldest = entry.filtered && filteredKeys.size ? filteredKeys.values() : locationsCache.keys();
    cacheRemove(oldest.next().value);
  }
}

// gzip asincrono; la Promise è salvata subito, così le richieste contemporanee la condividono
function compress(entry) {
  if (!entry.gz) {
    cacheStats.compressions++;
    entry.gz = gzipAsync(entry.raw).then(buf => {
      entry.gzBuf = buf;
      if (!entry.keepRaw) entry.raw = null;
      cacheResize(entry);
      return buf;
    });
  }
  return entry.gz;
}

// le voci con almeno questa età non possono più essere un hit (vedi sendLocations)
setInterval(() => {
  const limit = Date.now() - Math.max(LOCATIONS_CACHE_MS, LOCATIONS_CACHE_STABLE_MS);
  for (const [key, entry] of locationsCache) if (entry.t <= limit) cacheRemove(key);
}, LOCATIONS_CACHE_CLEANUP_MS).unref();

// Ora del server all'invio e intestazioni leggibili da un'altra origine (GitHub Pages), per le risposte fuori dalla cache
// Osservabilità dei delta (revisione 8, voce delta di /api/status, solo numeri): served = delta mandati, sampled = richieste
// di delta servite complete (campione), rows e removed = righe e MMSI tolti mandati in tutto (removed alti rispetto a rows =
// riquadro esterno o registro troppo larghi), logEntries e logShips = voci e navi di removedLog (memoria), changed = navi in
// infoChanged
const deltaStats = { served: 0, sampled: 0, rows: 0, removed: 0 };
const deltaStatus = () => ({ ...deltaStats, logEntries: removedLog.size, logShips: removedLog.ships, changed: infoChanged.size });
const timeHeaders = () => ({ 'X-Server-Time': String(Date.now()), 'Access-Control-Expose-Headers': 'X-Cache, X-Server-Time' });
// Stato del server nelle risposte fmt=2 (lotto C): quello che la pagina legge di /api/status, senza serverTime (la risposta
// può venire dalla cache: l'ora va nell'intestazione X-Server-Time) e senza i contatori interni
// Gruppo 5, lotto A (punto 54): stream = la diretta /api/stream è accesa (STREAM_MAX > 0), streamEveryMs = ogni quanto manda
// i cambi (la pagina ci regola il ritardo della riproduzione: + 2 s); un server vecchio o con la diretta
// spenta non lo dice e la pagina non la apre mai
// Gruppo 6: sources = nomi delle fonti attive (dati negli ultimi 3 min), ordinati; credits (revisione 3) = fonti con dati
// entro la conservazione più lunga (STALE_STILL_MS): le loro navi possono essere ancora in mappa e vanno citate; sourcesIdle
// (revisione 5) = nessuna fonte in connessione, collegata o in attesa della staffetta (la pagina dice «nessuna fonte attiva»
// solo allora, altrimenti «connessione…»)
function sourcesInfo(now = Date.now()) {
  const st = sources.stats(now), names = Object.keys(st);
  return { sources: sources.active(now),
    credits: names.filter(n => st[n].active || (Number.isFinite(st[n].lastDataAt) && now - st[n].lastDataAt <= LIMITS.stillMs)).sort(),
    sourcesIdle: !names.some(n => ['connecting', 'connected', 'waiting'].includes(st[n].state)),
    // revisione 4 di 98a303e: aisstream acceso ma senza chiave (solo se vero, per la riga di stato della pagina)
    ...(st.aisstream?.state === 'off' && { aisKeyMissing: true }) };
}
const statusBody = () => ({ ...worldFlags(), ...sourcesInfo(), vessels: positions.size,
  compression: status.compression, limits: LIMITS, stream: STREAM_MAX > 0, ...(STREAM_MAX > 0 && { streamEveryMs: STREAM_PUSH_MS }) });

// Aggiornamento incrementale (punti 21, 66; delta.js): navi della vista cambiate da since (posizione o dati statici), più
// gli MMSI da togliere (uscite dalla vista o dal filtro, scadute, tolte dalla pulizia: removedLog). null se la vista
// sarebbe un campione (oltre limit): allora la risposta completa.
function deltaLocations({ box, limit, filter, dim, since }, now) {
  const seenMs = filter?.seen != null ? filter.seen * 60000 : Infinity;
  const sel = deltaSelect(positions, { box, outer: outerFor(box), since, now, limit,
    endOf: p => Math.min(expiresAt(p), p.ts + seenMs),
    passes: filter ? (mmsi, p) => passesFilter(p, vessels.get(mmsi), filter, now) : undefined,
    changedAt: (mmsi, p) => Math.max(p.ts, vessels.get(mmsi)?.staticTs || 0, infoChanged.get(mmsi) || 0) });
  if (sel.sampled) return null;
  const fc = { filter: filterKey(filter), total: sel.total, features: sel.rows.map(([mmsi, p]) => shipFeature(mmsi, p, { dim })) };
  const body = encodeLocations(fc, { time: now, boot: BOOT, status: statusBody(), full: false, since,
    removed: sel.removed.concat(removedLog.since(since, logBoxFor(box))), alarms: alarmRows(box, now), cov: coverage ? covSum(box, now) : undefined });
  deltaStats.rows += body.rows.length; deltaStats.removed += body.removed.length;
  return body;
}

// --- Diretta con Server-Sent Events (gruppo 5, lotto A, punto 54; stream.js) -------------------------------------------
// /api/stream?<parametri della vista fmt=2>&since=T&boot=B: primo evento il delta da since (come /api/locations), poi ogni
// STREAM_PUSH_MS (10 s dalla revisione; 5 s nel piano) il delta del gruppo di connessioni con la stessa vista (un calcolo per gruppo), ping ogni
// STREAM_PING_MS (25 s) senza altri eventi, bye dopo STREAM_MAX_MS (30 min), sampled se la vista diventa un campione.
// STREAM_MAX connessioni al massimo (200; 0 = diretta spenta: 503 e status.stream falso; Render: 0 in render.yaml), oltre:
// 503 con Retry-After 60 e la pagina resta al polling. include, fmt diverso da 2, since o boot non validi, vista campionata
// → 409. Gzip a stream per connessione (windowBits 13, memLevel 6: ~64 KB l'una) con un flush a ogni evento; la
// connessione con più di STREAM_SLOW_BYTES in coda (lenta) si chiude. Byte scritti (prima e dopo il gzip) in stream di
// /api/status.
const STREAM_MAX = Math.floor(envNumber('STREAM_MAX', STREAM_DEFAULTS.max));
const STREAM_PUSH_MS = envPositive('STREAM_PUSH_MS', STREAM_DEFAULTS.pushMs);
const STREAM_PING_MS = envPositive('STREAM_PING_MS', STREAM_DEFAULTS.pingMs);
const STREAM_MAX_MS = envPositive('STREAM_MAX_MS', STREAM_DEFAULTS.maxMs);
const STREAM_SLOW_BYTES = envPositive('STREAM_SLOW_BYTES', 256 * 1024);   // la variabile solo per i test
// STREAM_GROUPS_MAX (20): viste diverse aperte insieme, un calcolo ciascuna a ogni push (stream.js); oltre: 503 come piena.
// STREAM_BUDGET_MS (25): calcolo massimo per giro della diretta; i gruppi rimasti al giro dopo (stream.deferred)
const STREAM_GROUPS_MAX = envPositive('STREAM_GROUPS_MAX', STREAM_DEFAULTS.maxGroups);
const STREAM_BUDGET_MS = envPositive('STREAM_BUDGET_MS', STREAM_DEFAULTS.budgetMs);
const hub = new StreamHub({ max: STREAM_MAX, maxGroups: STREAM_GROUPS_MAX, pushMs: STREAM_PUSH_MS, pingMs: STREAM_PING_MS, maxMs: STREAM_MAX_MS,
  budgetMs: STREAM_BUDGET_MS });
// computeMs: durata degli ultimi 200 calcoli di un gruppo (un deltaLocations), per p50/p95 (soglia: p95 ≤ 10 ms con 30.000
// navi, docs/prestazioni.md); computeTotalMs: tempo di CPU del server speso nei push dall'avvio
const streamStats = { opened: 0, wireBytes: 0, rejected: { off: 0, full: 0, invalid: 0, sampled: 0 }, pushMs: { last: 0, max: 0 },
  compute: [], computeTotalMs: 0 };
const pct = (xs, p) => { if (!xs.length) return null; const v = [...xs].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };
const streamStatus = () => ({ ...hub.stats(), max: STREAM_MAX, maxGroups: STREAM_GROUPS_MAX, budgetMs: STREAM_BUDGET_MS, pushEveryMs: STREAM_PUSH_MS, opened: streamStats.opened,
  wireBytes: streamStats.wireBytes, rejected: { ...streamStats.rejected }, tickMs: { ...streamStats.pushMs },
  computeMs: { n: streamStats.compute.length, p50: pct(streamStats.compute, 0.5), p95: pct(streamStats.compute, 0.95),
    total: Math.round(streamStats.computeTotalMs) } });
function streamCompute(params, since, now) {
  const t0 = performance.now(), body = deltaLocations({ ...params, since }, now), ms = Math.round((performance.now() - t0) * 100) / 100;
  streamStats.compute.push(ms);
  if (streamStats.compute.length > 200) streamStats.compute.shift();
  streamStats.computeTotalMs += ms;
  return body;
}
function sendStream(req, res, query) {
  if (STREAM_MAX <= 0) { streamStats.rejected.off++; return json(req, res, { error: 'diretta spenta' }, timeHeaders(), 503); }
  const params = locationsParams(query), t = Date.now();
  if (params.include || params.fmt !== 2 || params.since == null || params.boot !== BOOT || t - params.since > DELTA_MAX_MS
    || params.since > t + DELTA_FUTURE_MS) {
    streamStats.rejected.invalid++;
    return json(req, res, { error: 'parametri della diretta non validi' }, timeHeaders(), 409);
  }
  if (!hub.canAdd(params.key)) {
    streamStats.rejected.full++;
    return json(req, res, { error: 'diretta piena' }, { ...timeHeaders(), 'Retry-After': '60' }, 503);
  }
  const first = deltaLocations(params, t);
  if (!first) { streamStats.rejected.sampled++; return json(req, res, { error: 'campione' }, timeHeaders(), 409); }
  const gzip = acceptsGzip(req);
  const headers = { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': CORS_ORIGIN, Vary: CORS_ORIGIN === '*' ? 'Accept-Encoding' : 'Origin, Accept-Encoding',
    ...timeHeaders(), ...(gzip && { 'Content-Encoding': 'gzip' }) };
  res.writeHead(200, headers);
  const gz = gzip ? zlib.createGzip({ windowBits: 13, memLevel: 6 }) : null;
  if (gz) { gz.on('data', c => { streamStats.wireBytes += c.length; }); gz.pipe(res); gz.on('error', () => res.destroy()); }
  let open = true;
  const conn = {
    write(text) {
      if (!open) return;
      if (gz) { gz.write(text); gz.flush(zlib.constants.Z_SYNC_FLUSH); } else { streamStats.wireBytes += Buffer.byteLength(text); res.write(text); }
    },
    end() { if (!open) return; open = false; if (gz) gz.end(); else res.end(); },
    // revisione 3: lenta o chiusa dal client → gzip e socket distrutti subito (i byte in coda non restano in memoria)
    destroy() { open = false; gz?.destroy(); res.destroy(); },
    slow: () => res.writableLength + (gz ? gz.writableLength : 0) > STREAM_SLOW_BYTES,
  };
  conn.write('retry: 60000\n\n' + sseFrame('delta', first, first.time));
  streamStats.opened++;
  hub.add(params.key, params, conn, t);
  res.on('close', () => { hub.remove(conn); conn.destroy(); });
}
// un giro della diretta: push dei gruppi (deltaLocations, che conta già in deltaStats), ping e bye; tempo in tickMs
setInterval(() => {
  if (!hub.conns.size) return;
  const t0 = performance.now();
  hub.tick(Date.now(), streamCompute, statusBody);
  const ms = performance.now() - t0;
  streamStats.pushMs.last = Math.round(ms * 100) / 100;
  if (ms > streamStats.pushMs.max) streamStats.pushMs.max = Math.round(ms * 100) / 100;
}, Math.min(1000, STREAM_PUSH_MS, STREAM_PING_MS)).unref();

function sendLocations(req, res, query) {
  const params = locationsParams(query);
  // include: risposta piccola e diversa per ogni utente, fuori dalla cache condivisa (non crea voci)
  if (params.include) return json(req, res, included(params.include), timeHeaders());
  sources.want(params.box, Date.now());   // Open Waters (sources/openwaters.js): le celle della vista da aggiornare
  // delta (fase C2): fmt=2, since intero di questo avvio (boot), non più vecchio di DELTA_MAX_MS né nel futuro; fuori dalla
  // cache (since cambia per ogni pagina). Altrimenti, o con una vista campionata, la risposta completa qui sotto.
  const t = Date.now();
  if (params.fmt === 2 && params.since != null && params.boot === BOOT && t - params.since <= DELTA_MAX_MS
    && params.since <= t + DELTA_FUTURE_MS) {
    const body = deltaLocations(params, t);
    if (body) { deltaStats.served++; return json(req, res, body, { ...timeHeaders(), 'X-Cache': 'delta' }); }
    deltaStats.sampled++;
  }
  const key = params.key, now = Date.now(), gzip = acceptsGzip(req), filtered = !!params.filter;
  const cached = (filtered ? LOCATIONS_CACHE_FILTERED : LOCATIONS_CACHE_SIZE) > 0;
  let entry = cached ? locationsCache.get(key) : undefined;
  // a dati fermi la voce vale al massimo 60 s e solo finché nessuna delle sue navi è scaduta (expires): senza
  // messaggi nuovi dataVersion non cambia, ma le navi oltre il loro limite devono comunque sparire. Entro
  // LOCATIONS_CACHE_MS (3 s) invece la voce si riusa comunque, come per i dati nuovi: una nave può restare fino a 3 s
  // oltre il suo limite (legarla anche lì alla prima scadenza spegnerebbe la cache, perché fra decine di migliaia di
  // navi ne scade una di continuo).
  const hit = !!entry && (now - entry.t < LOCATIONS_CACHE_MS
    || (entry.version === dataVersion && now - entry.t < LOCATIONS_CACHE_STABLE_MS && now <= entry.expires));
  if (hit) cacheStats.hits++;
  else {
    cacheStats.misses++;
    const { fc, expires } = locations(params, now);
    // fmt=2: la voce tiene già il corpo compatto, con time = ora della voce e lo stato del server di adesso
    // punto 17: con i radiofari di emergenza attivi nel riquadro (alarms), mai nel GeoJSON
    // punto 19: con i messaggi ricevuti nel riquadro (cov, per l'avviso «pochi segnali»)
    const out = params.fmt === 2 ? encodeLocations(fc, { time: now, boot: BOOT, status: statusBody(), alarms: alarmRows(params.box, now),
      cov: coverage ? covSum(params.box, now) : undefined }) : fc;
    entry = { key, filtered, version: dataVersion, t: now, expires, raw: Buffer.from(JSON.stringify(out)),
      keepRaw: !gzip, gz: null, gzBuf: null, bytes: 0 };
    if (cached) {
      cacheRemove(key);   // ricalcolata: torna in fondo all'ordine di inserimento
      locationsCache.set(key, entry);
      if (filtered) filteredKeys.add(key);
      cacheResize(entry);
    }
  }
  const headers = apiHeaders();
  headers.Vary = headers.Vary ? headers.Vary + ', Accept-Encoding' : 'Accept-Encoding';
  headers['X-Cache'] = hit ? 'hit' : 'miss';
  headers['Access-Control-Expose-Headers'] = 'X-Cache, X-Server-Time';
  // X-Server-Time all'invio (anche dalla cache): l'orologio della pagina (punto 43) senza chiedere /api/status
  const send = (data, extra = {}) => {
    res.writeHead(200, { ...headers, ...extra, 'X-Server-Time': String(Date.now()), 'Content-Length': data.length });
    res.end(data);
  };
  if (!gzip) {
    if (entry.raw) return send(entry.raw);
    // la voce ha solo il gzip: lo decomprimo (se non riesce la tolgo e ricalcolo)
    return gunzipAsync(entry.gzBuf).then(send, () => { cacheRemove(key); sendLocations(req, res, query); });
  }
  compress(entry).then(data => send(data, { 'Content-Encoding': 'gzip' }), () => {
    // gzip non riuscito: la voce non resta in cache e rispondo non compresso
    if (locationsCache.get(key) === entry) cacheRemove(key);
    entry.gz = null;
    send(entry.raw);
  });
}

// Ricerca (punto 12): tutte le navi con una posizione ancora valida (isLive, punto 8) con punteggio > 0 (nome, MMSI, IMO,
// nominativo: scoreFields), le prime SEARCH_MAX nell'ordine di compareSearch (punteggio, posizione più recente, MMSI),
// tenute con insertTop senza ordinare tutte le corrispondenze. Gira sul ciclo degli eventi: per non rallentare le altre
// richieste il lavoro per nave è minimo (nomi già normalizzati in vessels o searchNames, MMSI e IMO in stringa solo per
// q di cifre). q < 2 caratteri (dopo normQuery: anche senza «IMO ») = nessun risultato.
const SEARCH_MAX = 25;
function search(text) {
  const q = normQuery(text);
  if (q.length < 2) return [];
  const now = Date.now(), digits = /^\d+$/.test(q), top = [];
  for (const [mmsi, p] of positions) {
    if (!isLive(p, now)) continue;
    const v = vessels.get(mmsi) || {}, alt = searchNames.get(mmsi);
    const score = scoreFields(alt ? alt.name : v.name || '', alt ? alt.call : v.callSign || '', digits ? String(mmsi) : '',
      digits && v.imo ? String(v.imo) : '', q);
    if (!score || (top.length === SEARCH_MAX && score < top[SEARCH_MAX - 1].score)) continue;
    insertTop(top, { score, ts: p.ts, mmsi, v, p }, SEARCH_MAX);
  }
  // età nei risultati della pagina (punto 62); velocità e stato per decidere, come per /api/locations, se la nave è
  // ferma (conservata più a lungo) o se la posizione è scaduta
  return top.map(({ mmsi, v, p }) => ({ mmsi, ...v, lat: p.lat, lon: p.lon, sog: p.sog, navStat: p.navStat, timestampExternal: p.ts }));
}

// Scia di una nave (lotto A, punti 20 e 65): /api/track?mmsi=N[&since=T&boot=B] → { mmsi, boot, time, full, since, cols,
// rows } con le righe [t (ms), lon, lat (5 decimali), sog (1 decimale), cog (intero)], null per n.d.; nave senza scia = rows
// vuote. Con since intero e boot di questo avvio solo le righe con t > since (full: false: la pagina le unisce con
// mergeTrack), altrimenti tutte (full: true, since null). MMSI non valido (non 1-9 cifre o 0) → 400. Fuori dalla cache (una
// nave per richiesta), gzip asincrono di json() solo da 1 KB (una scia di qualche riga o un aggiornamento vuoto costa
// meno non compresso), X-Server-Time.
// Piano 88.4: scia di Open Waters nelle sole risposte complete (mai con since), se tutte vere: fonte openwaters accesa
// (AIS_SOURCES o OPENWATERS_REST=1), nave nota (posizione o nave sparita) e scia locale corta (isShortTrack di track.js:
// meno di 2 righe o prima riga di meno di TRACK_MAX_AGE_MS / 2; mai per una nave ferma con almeno una riga). Allora
// GET /v1/vessels/<9 cifre>/track?from=<adesso − TRACK_MAX_AGE_MS>&interval=300&limit=200 (sources/openwaters.js, cache,
// budget e pausa condivisa con le celle), atteso al più TRACK_EXT_WAIT_MS (2,5 s; variabile solo per i test), e le sue righe
// prima della scia locale (joinTrack: mai dentro l'intervallo locale), più ext = { src: 'openwaters', state: 'ok' |
// 'pending' | 'none' | 'error' | 'limited' | 'off', rows (righe di Open Waters nella risposta), until (t dell'ultima o
// null), local (righe locali), credits (testi di attribuzione, al più 3) }. Con pending la richiesta continua e riempie la
// cache: la pagina rifà una sola richiesta completa dopo 5 s. Le righe di Open Waters non entrano mai nel TrackStore, nelle
// posizioni, nella copertura, nella salute o nei delta. Limite accettato: senza scia locale la pagina chiede poi since =
// l'ultima riga di Open Waters (le righe locali più vecchie di quella, se arrivassero, non ci sono: non ne arrivano).
const TRACK_COLS = Object.freeze(['t', 'lon', 'lat', 'sog', 'cog']);
const TRACK_EXT_WAIT_MS = envPositive('TRACK_EXT_WAIT_MS', 2500);
const r5 = x => Math.round(x * 1e5) / 1e5 + 0;
async function sendTrack(req, res, query) {
  const text = query.get('mmsi') || '';
  if (!/^\d{1,9}$/.test(text) || Number(text) === 0) return json(req, res, { error: 'mmsi non valido' }, timeHeaders(), 400);
  const mmsi = Number(text), now = Date.now(), sinceText = query.get('since') || '';
  const since = query.get('boot') === BOOT && /^\d{1,16}$/.test(sinceText) ? Number(sinceText) : null;
  const rows = tracks.rows(mmsi, since ?? -Infinity, now);   // già arrotondate (track.js)
  const body = { mmsi, boot: BOOT, time: now, full: since == null, since, cols: TRACK_COLS, rows };
  const ow = since == null ? sources.get('openwaters') : null, p = positions.get(mmsi) || ghosts.get(mmsi);
  if (!ow?.trackFor || !p || !isShortTrack(rows, now, { shortMs: TRACK_MAX_AGE_MS / 2, still: isStill(p) }))
    return json(req, res, body, timeHeaders(), 200, 1024);
  let r;
  try {
    r = await ow.trackFor(mmsi, now, { from: now - TRACK_MAX_AGE_MS, waitMs: TRACK_EXT_WAIT_MS });
  } catch { r = { state: 'error', rows: [], credits: [] }; }   // trackFor non rifiuta mai: per sicurezza
  try {
    const t = Date.now(), local = tracks.rows(mmsi, -Infinity, t);
    const j = joinTrack(local, r.rows, { from: t - TRACK_MAX_AGE_MS });
    Object.assign(body, { time: t, rows: j.rows, ext: { src: 'openwaters', state: r.state, rows: j.remote, until: j.until,
      local: local.length, credits: j.remote ? (r.credits || []).slice(0, 3) : [] } });
  } catch {
    body.ext = { src: 'openwaters', state: 'error', rows: 0, until: null, local: rows.length, credits: [] };
  }
  return json(req, res, body, timeHeaders(), 200, 1024);
}

// Navi sparite (punto 45): /api/ghosts?bbox=…&limit=… (limit 1-2000, default 1500; bbox arrotondato con roundBox come
// /api/locations, anche attraverso l'antimeridiano; non valido = mondo) → { time, total, cols, rows } con le righe
// [mmsi, lon, lat, ago (ms), sog, navStat, shipType], le più recenti prima, gzip asincrono, X-Server-Time.
// Cache di GHOSTS_CACHE_MS (30 s; 0 = spenta) per bbox arrotondato e limit, al massimo GHOSTS_CACHE_SIZE (20) voci: con
// 30.000 fantasmi nella vista una risposta costa circa 8 ms (p95 19 ms, docs/prestazioni.md, «Storico»). Una voce vecchia di
// 30 s può avere ancora una nave tornata viva: la pagina esclude comunque gli MMSI vivi; ago è relativo a time della voce.
const GHOST_COLS = Object.freeze(['mmsi', 'lon', 'lat', 'ago', 'sog', 'navStat', 'shipType']);
const GHOSTS_CACHE_MS = envNumber('GHOSTS_CACHE_MS', 30000), GHOSTS_CACHE_SIZE = 20;
const ghostsCache = new Map();   // chiave → { t, raw, gz: Promise<Buffer> }
function sendGhosts(req, res, query) {
  const box = roundBox(query.get('bbox')?.split(',').map(Number)), asked = Number(query.get('limit'));
  const limit = Number.isInteger(asked) && asked >= 1 && asked <= 2000 ? asked : 1500, now = Date.now();
  const key = `${box ? box.join(',') : ''}&${limit}`;
  let entry = ghostsCache.get(key);
  const hit = !!entry && now - entry.t < GHOSTS_CACHE_MS;
  if (!hit) {
    const { total, rows } = ghostSelect(ghosts, { box, limit, now, maxAgeMs: GHOST_MS, inBox });
    const body = { time: now, total, cols: GHOST_COLS, rows: rows.map(([mmsi, p]) => [mmsi, r5(p.lon), r5(p.lat), now - p.ts,
      p.sog ?? null, p.navStat ?? null, vessels.get(mmsi)?.shipType ?? p.gType ?? null]) };
    if (!GHOSTS_CACHE_MS) return json(req, res, body, { ...timeHeaders(), 'X-Cache': 'miss' });
    const raw = Buffer.from(JSON.stringify(body));
    entry = { t: now, raw, gz: gzipAsync(raw) };
    entry.gz.catch(() => {});
    ghostsCache.delete(key); ghostsCache.set(key, entry);
    for (const [k, e] of ghostsCache) if (ghostsCache.size > GHOSTS_CACHE_SIZE || now - e.t >= GHOSTS_CACHE_MS) ghostsCache.delete(k);
  }
  const headers = { ...apiHeaders(), ...timeHeaders(), 'X-Cache': hit ? 'hit' : 'miss' };
  headers.Vary = headers.Vary ? headers.Vary + ', Accept-Encoding' : 'Accept-Encoding';
  const send = (buf, more = {}) => { res.writeHead(200, { ...headers, ...more, 'Content-Length': buf.length }); res.end(buf); };
  if (!acceptsGzip(req)) return send(entry.raw);
  entry.gz.then(buf => send(buf, { 'Content-Encoding': 'gzip' }), () => send(entry.raw));
}

// Radiofari di emergenza attivi o con stato non dichiarato nel riquadro, per la vista fmt=2 (punto 17): righe [mmsi, lon,
// lat, ago (ms prima di now), sub, state, name], al più 20, le più recenti prima
const alarmRows = (box, now) => objects.alarms(box, now, inBox).map(o => [o.mmsi, r5(o.lon), r5(o.lat), now - o.ts, o.sub, o.state,
  o.name || null]);

// Risposta JSON in una piccola cache per chiave (come quella di sendGhosts): una voce vale ttl ms, al più size voci; ttl 0 =
// spenta. gzip asincrono condiviso dalle richieste contemporanee, X-Cache, X-Server-Time.
function sendCached(req, res, cache, { key, ttl, size = 20, build }) {
  const now = Date.now();
  let entry = cache.get(key);
  const hit = !!entry && now - entry.t < ttl;
  if (!hit) {
    const body = build(now);
    if (!ttl) return json(req, res, body, { ...timeHeaders(), 'X-Cache': 'miss' });
    const raw = Buffer.from(JSON.stringify(body));
    entry = { t: now, raw, gz: gzipAsync(raw) };
    entry.gz.catch(() => {});
    cache.delete(key); cache.set(key, entry);
    for (const [k, e] of cache) if (cache.size > size || now - e.t >= ttl) cache.delete(k);
  }
  const headers = { ...apiHeaders(), ...timeHeaders(), 'X-Cache': hit ? 'hit' : 'miss' };
  headers.Vary = headers.Vary ? headers.Vary + ', Accept-Encoding' : 'Accept-Encoding';
  const send = (buf, more = {}) => { res.writeHead(200, { ...headers, ...more, 'Content-Length': buf.length }); res.end(buf); };
  if (!acceptsGzip(req)) return send(entry.raw);
  entry.gz.then(buf => send(buf, { 'Content-Encoding': 'gzip' }), () => send(entry.raw));
}

// Oltre le navi (punto 17): /api/objects?bbox=…&kinds=aton,base,air,beacon&limit=… (limit 1-2000, default 1000; kinds
// sconosciuti ignorati, nessuno valido = righe vuote; bbox con roundBox come /api/locations, anche attraverso
// l'antimeridiano) → encodeObjects di public/ais-logic.js: { time, total, cols, rows }, i più recenti prima. Cache di
// OBJECTS_CACHE_MS (30 s; 0 = spenta) per riquadro arrotondato, kinds ordinati e limit, 20 voci.
const OBJECTS_CACHE_MS = envNumber('OBJECTS_CACHE_MS', 30000);
const objectsCache = new Map();
function sendObjects(req, res, query) {
  const box = roundBox(query.get('bbox')?.split(',').map(Number)), asked = Number(query.get('limit'));
  const limit = Number.isInteger(asked) && asked >= 1 && asked <= 2000 ? asked : 1000;
  const kinds = [...new Set(query.getAll('kinds').flatMap(v => v.split(',')).map(x => x.trim()))].filter(k => OBJECT_KINDS.includes(k)).sort();
  sendCached(req, res, objectsCache, { key: `${box ? box.join(',') : ''}&${kinds.join(',')}&${limit}`, ttl: OBJECTS_CACHE_MS,
    build: now => { const { total, rows } = objects.select({ box, kinds, limit, now, inBox }); return encodeObjects(rows, { time: now, total }); } });
}

// Copertura (punto 19): /api/coverage?bbox=…&step=0.25|1|4&limit=… (step non valido = 1; limit 1-8000, default 4000; oltre
// limit il passo più grosso, step della risposta = quello vero) → { time, step, hour, cols: ['lon','lat','n','h'], rows,
// stations } con rows = celle (angolo sud-ovest, messaggi in 24 h, nell'ultima ora completa) e stations = stazioni base del
// riquadro [mmsi, lon, lat, ago] (punto 17, al più 2000). Cache di COVERAGE_CACHE_MS (60 s) per riquadro, passo e limit; con
// il passo 1 o 4 il riquadro (chiave e calcolo) è allineato ai multipli del passo (alignBox, revisione 5): viste quasi uguali
// di utenti diversi trovano la stessa voce. Copertura spenta (COVERAGE_MAX_CELLS=0) = 404.
const COV_COLS = Object.freeze(['lon', 'lat', 'n', 'h']);
const COVERAGE_CACHE_MS = envNumber('COVERAGE_CACHE_MS', 60000);
const coverageCache = new Map();
function sendCoverage(req, res, query) {
  if (!coverage) return json(req, res, { error: 'copertura spenta' }, timeHeaders(), 404);
  let box = roundBox(query.get('bbox')?.split(',').map(Number)), asked = Number(query.get('limit'));
  const limit = Number.isInteger(asked) && asked >= 1 && asked <= 8000 ? asked : 4000;
  const step = [0.25, 1, 4].includes(Number(query.get('step'))) ? Number(query.get('step')) : 1;
  box = alignBox(box, step);
  sendCached(req, res, coverageCache, { key: `${box ? box.join(',') : ''}&${step}&${limit}`, ttl: COVERAGE_CACHE_MS,
    build: now => {
      const c = coverage.cells(box, step, now, limit);
      const stations = objects.select({ box, kinds: ['base'], limit: 2000, now, inBox }).rows.map(o => [o.mmsi, r5(o.lon), r5(o.lat), now - o.ts]);
      return { time: now, step: c.step, hour: Math.floor(now / 3600e3), cols: COV_COLS, rows: c.rows, stations };
    } });
}

// File statico della repo: le intestazioni partono solo quando il file è aperto. Se non si può
// leggere (mancante, permessi) risponde 500 e scrive il motivo nel log, senza far cadere il processo.
// cache: 'no-store' per pagina e moduli che cambiano a ogni commit; Leaflet (vendor/, versione fissa) un giorno.
function sendFile(res, file, type, cache = 'no-store') {
  const stream = fs.createReadStream(path.join(__dirname, file));
  stream.on('open', () => {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
    stream.pipe(res);
  });
  stream.on('error', err => {
    console.error(`file statico ${file}: ${err.code || err.message}`);
    if (res.headersSent) return res.destroy();
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Errore del server');
  });
  res.on('close', () => stream.destroy());
}

// File statici serviti: elenco fisso url -> [file, tipo, cache]; nessun altro file della repo è raggiungibile
// (niente percorsi costruiti dall'URL, quindi niente ../). Leaflet 1.9.4 (punto 85) è in vendor/leaflet/.
const VENDOR_CACHE = 'public, max-age=86400';
const ASSETS = {
  '/': ['boatradar.html', 'text/html; charset=utf-8'],
  '/boatradar.html': ['boatradar.html', 'text/html; charset=utf-8'],
  '/vesselfinder.html': ['vesselfinder.html', 'text/html; charset=utf-8'],
  '/public/ais-logic.js': ['public/ais-logic.js', 'text/javascript; charset=utf-8'],
  '/vendor/leaflet/leaflet.js': ['vendor/leaflet/leaflet.js', 'text/javascript; charset=utf-8', VENDOR_CACHE],
  '/vendor/leaflet/leaflet.css': ['vendor/leaflet/leaflet.css', 'text/css; charset=utf-8', VENDOR_CACHE],
};
for (const img of ['layers.png', 'layers-2x.png', 'marker-icon.png', 'marker-icon-2x.png', 'marker-shadow.png']) {
  ASSETS['/vendor/leaflet/images/' + img] = ['vendor/leaflet/images/' + img, 'image/png', VENDOR_CACHE];
}
ASSETS['/vendor/naturalearth/mari.json'] = ['vendor/naturalearth/mari.json', 'application/json; charset=utf-8', VENDOR_CACHE];   // gruppo 5, lotto C (punto 50)
ASSETS['/vendor/unlocode/porti.json'] = ['vendor/unlocode/porti.json', 'application/json; charset=utf-8', VENDOR_CACHE];   // Piano 37 e 69

// --- Dati statici fra un riavvio e l'altro (punto 22) ------------------------------------------------------------
// Nei messaggi solo il codice dell'errore (ENOENT, EIO…) o il motivo di SnapshotFormatError: quelli di fs contengono il
// percorso.
const why = err => snapshot.isFormatError(err) ? err.message : err?.code || err?.name || 'errore';
let restoreDone = false;   // prima della fine del ripristino niente salvataggi: sovrascriverebbero il file con meno navi
// Lettura fallita per I/O (EIO, EACCES, non un file…): il file può essere buono e il disco in difficoltà, quindi non lo si
// tocca e non si salva più fino al riavvio (un salvataggio lo sostituirebbe con le sole navi arrivate da questo avvio).
// Lo dice restoreError in /api/status. Un file non valido (SnapshotFormatError) invece si rinomina .bad e si riparte.
let saveBlocked = false;
async function restoreSnapshot() {
  try {
    const buf = await SNAPSHOT_STORE.load();
    if (!buf) return;
    // a blocchi, come il salvataggio: il ciclo degli eventi resta libero (richieste e, oltre il tetto, aisstream)
    const list = await snapshot.restoreBuffer(buf);
    // indexNames: nomi della ricerca normalizzati; staticScore se nel frattempo è arrivata una posizione
    const n = await snapshot.mergeBatched(vessels, list, (mmsi, v) => {
      indexNames(mmsi, v);
      const cur = positions.get(mmsi);
      if (cur) cur.staticScore = staticImportance(v);
    });
    if (n) dataVersion++;   // risposte in cache di /api/locations (nomi, tipi) non più attuali
    status.snapshot.restored = n;
    console.log(`dati statici: ${n} navi ripristinate`);
  } catch (err) {
    if (snapshot.isFormatError(err)) {
      let moved = true;
      try { await SNAPSHOT_STORE.quarantine(); } catch (e) { moved = false; console.error('dati statici: file non rinominato:', why(e)); }
      status.snapshot.restoreError = `file non valido (${why(err)}), ${moved ? 'rinominato .bad' : 'non rinominato'}: si riparte vuoti`;
    } else {
      saveBlocked = true;
      status.snapshot.restoreError = `lettura non riuscita (${why(err)}): file lasciato com'è, nessun salvataggio fino al riavvio`;
    }
    console.error('dati statici: ' + status.snapshot.restoreError);
  } finally {
    restoreDone = true;
  }
}

// Archivio (punto 100): dati statici delle navi viste nelle ultime 48 h, a blocchi come il ripristino dello snapshot (stesse
// regole di validazione: snapshot.restore, stessa unione con quello che è già arrivato)
async function restoreArchive() {
  try {
    const now = Date.now();
    for (const block of archive.loadStatic(now - snapshot.MAX_AGE_MS)) {
      const list = snapshot.restore({ format: snapshot.FORMAT, version: snapshot.VERSION, vessels: block.map(([m, o]) => [m, o]) }, { now });
      archiveRestored += snapshot.merge(vessels, list, (mmsi, v) => {
        indexNames(mmsi, v);
        const cur = positions.get(mmsi);
        if (cur) cur.staticScore = staticImportance(v);
      });
      await new Promise(resolve => setImmediate(resolve));
    }
    if (archiveRestored) dataVersion++;   // risposte in cache di /api/locations (nomi, tipi) non più attuali
    console.log(`archivio: ${archiveRestored} navi ripristinate`);
  } catch (err) {
    console.error('archivio: ripristino non riuscito:', why(err));
  }
}
// Pulizia e copia di sicurezza una volta al giorno all'ora UTC ARCHIVE_CLEAN_HOUR, una alla volta, mai due insieme
let archiveMaintDay = null, archiveMaint = null;
function archiveDaily() {
  const now = new Date(), day = now.toISOString().slice(0, 10);
  if (!archive?.ok || archiveMaint || archiveMaintDay === day || now.getUTCHours() !== ARCHIVE_OPTS.cleanHour) return;
  archiveMaintDay = day;
  archiveMaint = (async () => {
    const t = Date.now();
    const r = await archive.clean(t);
    await archive.zones(Date.now());   // punto 98: zone dalle celle di sosta dopo la pulizia
    await archive.backup(t);
    console.log(`archivio: pulizia (${r.deleted} righe) e copia di sicurezza`);
  })().catch(err => console.error('archivio: manutenzione non riuscita:', why(err))).finally(() => { archiveMaint = null; });
}
function startArchive() {
  if (process.env.SNAPSHOT_FILE) console.log('archivio: ARCHIVE_FILE impostato, SNAPSHOT_FILE ignorato (i dati statici stanno nell\'archivio)');
  archive = openArchive(ARCHIVE_FILE, ARCHIVE_OPTS);
  restoreDone = true;   // lo snapshot non c'è: nessuna attesa
  if (!archive.ok) {
    console.error(`archivio: non si apre (${archive.error}): il server continua senza archiviare`);
    // con SNAPSHOT_FILE impostato torna lo snapshot dei dati statici (come senza ARCHIVE_FILE)
    SNAPSHOT_STORE = snapshot.storeFromEnv(process.env);
    if (SNAPSHOT_STORE) {
      console.log('archivio: ripiego sullo snapshot dei dati statici (SNAPSHOT_FILE)');
      status.snapshot.store = SNAPSHOT_STORE.kind;
      restoreDone = false;
      return startSnapshot();
    }
    return sources.start();
  }
  console.log('archivio: aperto');
  const cap = new Promise(resolve => setTimeout(resolve, SNAPSHOT_RESTORE_MS, 'tetto').unref());
  Promise.race([restoreArchive(), cap]).then(r => {
    if (r === 'tetto') console.log(`archivio: ripristino oltre ${SNAPSHOT_RESTORE_MS} ms, mi collego ad aisstream intanto`);
    sources.start();
    archive.zones(Date.now());   // punto 98: zone dalla tabella delle celle, a blocchi, senza aspettarle
    if (ARCHIVE_RADE_RECOMPUTE) setInterval(() => archive.zones(Date.now()), ARCHIVE_RADE_RECOMPUTE).unref();
    setInterval(() => { try { archive.flush(Date.now(), vessels); } catch (err) { console.error('archivio: flush:', why(err)); } }, ARCHIVE_FLUSH_MS).unref();
    setInterval(archiveDaily, 60000).unref();
  });
}
// stato per /api/status: solo numeri e codici, mai percorsi (null senza ARCHIVE_FILE)
const archiveStatus = () => (archive ? { ...archive.stats(), restored: archiveRestored } : ARCHIVE_FILE ? { ok: null, restored: 0 } : null);

// Traffico passato: apertura (cartella, indice, taglio della coda del file di oggi) e un giro a ogni multiplo del passo
function startReplay() {
  replay = new ReplayStore(REPLAY_DIR, REPLAY_OPTS);
  replay.init(Date.now()).then(ok => {
    if (!ok) return console.error(`replay: non si apre (${replay.error}): il server continua senza registrare`);
    console.log('replay: aperto');
    const next = () => {
      const step = REPLAY_OPTS.stepMs;
      replayTimer = setTimeout(async () => {
        try { await replay.round(positions, Date.now(), isLive); } catch (err) { console.error('replay: giro:', why(err)); }
        next();
      }, step - (Date.now() % step) + 20);
      replayTimer.unref();
    };
    next();
  });
}
const replayStatus = () => (replay ? replay.stats() : REPLAY_DIR ? { ok: null } : null);

let saving = null;   // salvataggio in corso: mai due insieme
function saveSnapshot() {
  if (!SNAPSHOT_STORE || !restoreDone || saveBlocked) return Promise.resolve();
  if (saving) return saving;
  saving = (async () => {
    const t0 = Date.now(), stats = {};
    try {
      const buf = await snapshot.encode(snapshot.serialize(vessels, { now: t0, stats }));
      await SNAPSHOT_STORE.save(buf);
      Object.assign(status.snapshot, { savedAt: t0, bytes: buf.length, vessels: stats.vessels, ms: Date.now() - t0, error: null });
    } catch (err) {
      status.snapshot.error = `salvataggio non riuscito (${why(err)})`;
      console.error('dati statici: salvataggio non riuscito:', why(err));
    }
  })().finally(() => { saving = null; });
  return saving;
}

// SIGTERM (docker stop, Render) e SIGINT (Ctrl+C): senza destinazione, con il ripristino in corso o con i salvataggi
// bloccati si esce subito; altrimenti un ultimo salvataggio (dopo quello eventualmente in corso), al massimo
// SNAPSHOT_EXIT_MS, poi l'uscita. Un secondo segnale esce subito.
let exiting = false;
function onSignal(sig) {
  clearTimeout(replayTimer);   // voce 61: niente giri nuovi; un blocco scritto a metà si taglia al riavvio
  sources.stop();   // gruppo 6: chiusure nostre (non contano per la pensione di aisstream), niente riconnessioni
  if (archive?.ok && !exiting) {
    // archivio (punto 100): ultimo flush sincrono (anche dei passaggi e dei viaggi in corso), chiusura pulita, uscita
    exiting = true;
    try { console.log(`${sig}: scrivo l'archivio prima di uscire`); archive.flush(Date.now(), vessels, { final: true }); archive.close(); }
    catch (err) { console.error('archivio: ultimo flush non riuscito:', why(err)); }
    process.exit(0);
  }
  if (exiting || !SNAPSHOT_STORE || !restoreDone || saveBlocked) process.exit(0);
  exiting = true;
  console.log(`${sig}: salvo i dati statici prima di uscire`);
  setTimeout(() => { console.error('dati statici: salvataggio troppo lungo, esco senza aspettarlo'); process.exit(0); }, SNAPSHOT_EXIT_MS).unref();
  (saving || Promise.resolve()).then(saveSnapshot).then(() => process.exit(0));
}
process.on('SIGTERM', onSignal);
process.on('SIGINT', onSignal);

// /api/nave/<mmsi>/storia e /viaggi (punti 100 e 102): letture dell'archivio, piccole e senza cache (gzip dove la pagina lo chiede).
// «In porto» solo con la posizione viva (isLive) e vicina al porto della sosta aperta (archive.viaggi).
function sendNave(req, res, text, kind) {
  const extra = timeHeaders();
  if (!/^\d{1,9}$/.test(text) || Number(text) <= 0) return json(req, res, { error: 'MMSI non valido' }, extra, 400);
  const mmsi = Number(text);
  if (!ARCHIVE_FILE) return json(req, res, { mmsi, archive: false }, extra);
  if (!archive?.ok) return json(req, res, { mmsi, archive: true, ok: false }, extra);
  try {
    if (kind === 'storia') {
      const h = archive.storia(mmsi);
      return json(req, res, { mmsi, archive: true, ok: true, first: h ? h.first : null, last: h ? h.last : null, cambi: h ? h.cambi : [] }, extra);
    }
    const p = positions.get(mmsi), now = Date.now();
    const pos = p ? { lat: p.lat, lon: p.lon, live: isLive(p, now) } : undefined;
    return json(req, res, { mmsi, archive: true, ok: true, ...archive.viaggi(mmsi, { pos, now }) }, extra);
  } catch (err) {
    console.error('archivio: lettura:', why(err));
    return json(req, res, { mmsi, archive: true, ok: false }, extra);
  }
}

// /api/porto/<codice> (punti 38 e 70) e /api/rade (punto 98): letture dell'archivio, piccole e senza cache. Il codice è di un
// porto UN/LOCODE (due lettere e tre fra A-Z e 2-9) o di una zona (Z e fino a 10 cifre); altro = 400. Senza ARCHIVE_FILE
// `archive: false`. «In porto» solo con la posizione viva vicino al punto della sosta, «in arrivo» solo con la posizione viva.
const PORTO_CACHE_MS = envNumber('PORTO_CACHE_MS', 5000);   // pagina del porto: una piccola cache per codice (0 = spenta)
const portoCache = new Map();
function sendPorto(req, res, code) {
  const extra = timeHeaders();
  if (!/^(?:[A-Z]{2}[A-Z2-9]{3}|Z\d{1,10})$/.test(code)) return json(req, res, { error: 'codice non valido' }, extra, 400);
  if (!ARCHIVE_FILE) return json(req, res, { code, archive: false }, extra);
  if (!archive?.ok) return json(req, res, { code, archive: true, ok: false }, extra);
  try {
    // una zona («Z…») sconosciuta o scaduta (ricalcolata, mai più in uso) = 404 JSON con CORS: la pagina dice «Zona non più disponibile»
    if (code[0] === 'Z' && !archive.portInfo(code)) return json(req, res, { code, archive: true, ok: false, gone: true, error: 'zona non trovata' }, extra, 404);
    return sendCached(req, res, portoCache, { key: code, ttl: PORTO_CACHE_MS, size: 200, build: now => {
      const info = archive.portInfo(code);
      const posOf = mmsi => { const p = positions.get(mmsi); return p ? { lat: p.lat, lon: p.lon, live: isLive(p, now) } : null; };
      const infoOf = mmsi => { const v = vessels.get(mmsi); return v ? { name: v.name ?? null, shipType: v.shipType ?? null } : null; };
      const r = archive.porto(code, now, { posOf, infoOf });
      return { code, name: info ? info.name : code, kind: info ? info.kind : null, archive: true, ok: true, time: now,
        arriving: r.arriving, inPort: r.inPort, departed: r.departed, counts: r.counts };
    } });
  } catch (err) {
    console.error('archivio: lettura:', why(err));
    return json(req, res, { code, archive: true, ok: false }, extra);
  }
}
// Voce 61: /api/replay?bbox=…&t=<ms> → le navi a quell'istante (replayAt di replay.js, positionAt del punto 42). t assente = ultimo
// giro; non intero → 400. Senza REPLAY_DIR { replay: false }; cartella non aperta o errore di lettura { replay: true, ok: false }.
// Righe [mmsi, lon, lat, sog, cog, navStat, ago, approx, shipType] (sog e cog null se n.d.); il tipo dai dati statici in memoria,
// per le navi che non ci sono più dall'archivio (se aperto). Nessun nome: la pagina non lo usa. Mai in cache.
const REPLAY_COLS = Object.freeze(['mmsi', 'lon', 'lat', 'sog', 'cog', 'navStat', 'ago', 'approx', 'shipType']);
async function sendReplay(req, res, query) {
  const extra = timeHeaders();
  const raw = query.get('t');
  let t = null;
  if (raw != null) {
    t = /^-?\d{1,16}$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(t)) return json(req, res, { error: 't non valido' }, extra, 400);
  }
  if (!REPLAY_DIR) return json(req, res, { replay: false }, extra);
  if (!replay?.ok) return json(req, res, { replay: true, ok: false }, extra);
  if (replayBusy >= REPLAY_MAX_CONCURRENT) return json(req, res, { error: 'troppe richieste, riprova' }, { ...extra, 'Retry-After': '2' }, 503);
  replayBusy++;
  try {
    const at = await replay.at(t);
    if (at.error) return json(req, res, { replay: true, ok: false }, extra);
    const head = { replay: true, ok: true, t: at.t, round: at.round, from: at.from, to: at.to, stepMs: REPLAY_OPTS.stepMs };
    if (!at.a) return json(req, res, { ...head, total: 0, sampled: false, cols: REPLAY_COLS, rows: [] }, extra);
    const box = roundBox(query.get('bbox')?.split(',').map(Number));
    const r = replayAt(at.a, at.b, at.t, box, { limit: REPLAY_OPTS.limit, staticOf: m => staticImportance(vessels.get(m)) });
    const missing = r.items.filter(i => !vessels.has(i.mmsi)).map(i => i.mmsi);
    const old = archive?.ok && missing.length ? archive.shipTypes(missing) : new Map();
    const rows = r.items.map(i => [i.mmsi, i.lon, i.lat, i.sog < 102.3 ? i.sog : null, i.cog < 360 ? i.cog : null, i.navStat, i.ago, i.approx ? 1 : 0,
      vessels.get(i.mmsi)?.shipType ?? old.get(i.mmsi) ?? null]);
    return json(req, res, { ...head, total: r.total, sampled: r.sampled, cols: REPLAY_COLS, rows }, extra);
  } catch (err) {
    console.error('replay: lettura:', why(err));
    return json(req, res, { replay: true, ok: false }, extra);
  } finally { replayBusy--; }
}
function sendRade(req, res, query) {
  const extra = timeHeaders();
  if (!ARCHIVE_FILE) return json(req, res, { archive: false }, extra);
  if (!archive?.ok) return json(req, res, { archive: true, ok: false }, extra);
  try {
    const box = query.get('bbox')?.split(',').map(Number);
    const now = Date.now();
    return json(req, res, { archive: true, ok: true, time: now, zones: archive.rade(box?.length === 4 && !box.some(isNaN) ? box : null, now),
      zonesCut: archive.zoneStat.cut, hotCut: archive.zoneStat.hotCut }, extra);
  } catch (err) {
    console.error('archivio: lettura:', why(err));
    return json(req, res, { archive: true, ok: false }, extra);
  }
}

http.createServer((req, res) => {
  const { pathname: url, searchParams: query } = new URL(req.url, 'http://localhost');
  if (url === '/api/locations') return sendLocations(req, res, query);
  if (url === '/api/vessel') return json(req, res, vesselJson(vessels.get(Number(query.get('mmsi')))));
  if (url === '/api/search') return json(req, res, search(query.get('q') || ''));
  // punti 100 e 102: storia (cambi) e viaggi di una nave dall'archivio; MMSI non valido 400, archivio spento archive: false
  const nave = /^\/api\/nave\/([^/]+)\/(storia|viaggi)$/.exec(url);
  if (nave) return sendNave(req, res, nave[1], nave[2]);
  const porto = /^\/api\/porto\/([^/]+)$/.exec(url);   // punti 38, 70 e 98: pagina del porto e rade dall'archivio
  if (porto) return sendPorto(req, res, porto[1]);
  if (url === '/api/rade') return sendRade(req, res, query);
  // voce 61: asincrona, un errore non esce mai dal server (come /api/track)
  if (url === '/api/replay') return void sendReplay(req, res, query).catch(err => {
    console.error('replay:', err?.message || err);
    if (res.headersSent) { res.end(); return; }
    res.writeHead(500, { ...apiHeaders(), ...timeHeaders() });
    res.end(JSON.stringify({ error: 'errore interno' }));
  });
  // lotto A, punto 20; Piano 88.4: asincrona (scia di Open Waters), un errore non esce mai dal server
  // revisione 4: il 500 di ripiego con CORS e { error } (la pagina su Pages lo legge); intestazioni già partite → solo end
  if (url === '/api/track') return void sendTrack(req, res, query).catch(err => {
    console.error('track:', err?.message || err);
    if (res.headersSent) { res.end(); return; }
    res.writeHead(500, { ...apiHeaders(), ...timeHeaders() });
    res.end(JSON.stringify({ error: 'errore interno' }));
  });
  if (url === '/api/ghosts') return sendGhosts(req, res, query); // lotto A, punto 45
  if (url === '/api/objects') return sendObjects(req, res, query); // lotto A media-4, punto 17
  if (url === '/api/coverage') return sendCoverage(req, res, query); // lotto A media-4, punto 19
  if (url === '/api/stream') return sendStream(req, res, query);     // gruppo 5, lotto A, punto 54
  // serverTime: ora del server in ms, con cui la pagina corregge l'orologio del telefono (punto 43).
  // Solo qui e non in /api/locations, che può essere servita dalla cache con un'ora vecchia.
  if (url === '/api/status') return json(req, res, { ...status, ...worldFlags(), aisstreamError: status.error,
    openwaters: sources.get('openwaters')?.poller.stats(Date.now()) ?? null,
    sources: sources.stats(Date.now()),   // gruppo 6: stato e numeri per fonte, mai credenziali
    ...(({ credits, sourcesIdle }) => ({ credits, sourcesIdle }))(sourcesInfo()),   // revisioni 3-5 del gruppo 6
    standby: standby ? standby.stats() : null,
    vessels: positions.size,
    locationsCache: { ...cacheStats, size: locationsCache.size, filtered: filteredKeys.size, bytes: cacheBytes }, limits: LIMITS, delta: deltaStatus(),
    archive: archiveStatus(),
    replay: replayStatus(),   // voce 61
    track: tracks.stats(), ghosts: { size: ghosts.size, evicted: ghostStats.evicted }, objects: objects.stats(), msgTypes,
    // revisione 8: ms di connessione con aisstream nell'ultima ora completa (sotto 55 min cov.h è null)
    coverage: coverage ? { ...coverage.stats(), connectedLastHourMs: uptime.msIn(Math.floor(Date.now() / 3600e3) - 1, Date.now()) } : null,
    health: healthBody(Date.now()),   // punto 34
    stream: streamStatus(),           // punto 54
    serverTime: Date.now() });
  if (url === '/config.js') {
    // su GitHub Pages questo file indica l'indirizzo del server; qui le API sono sullo stesso server
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('// API sullo stesso server della pagina\n');
  }
  // pagine, script e Leaflet: solo l'elenco fisso ASSETS (Object.hasOwn: niente chiavi ereditate come /constructor)
  if (Object.hasOwn(ASSETS, url)) return sendFile(res, ...ASSETS[url]);
  // revisione 7: un'API che questo server non ha (pagina più nuova del server) risponde in JSON con CORS: da GitHub Pages
  // un 404 senza Access-Control-Allow-Origin arriva alla pagina come errore di rete e lei riproverebbe all'infinito
  if (url.startsWith('/api/')) return json(req, res, { error: 'non trovato' }, {}, 404);
  res.writeHead(404); res.end('Not found');
}).listen(PORT, () => {
  console.log(`BoatRadar in ascolto sulla porta ${PORT}`);
  if (REPLAY_DIR) startReplay();   // voce 61: indipendente dall'archivio
  if (ARCHIVE_FILE) return startArchive();
  startSnapshot();
});
function startSnapshot() {
  if (!SNAPSHOT_STORE) { restoreDone = true; return sources.start(); }
  // prima i dati statici salvati (al massimo SNAPSHOT_RESTORE_MS), poi aisstream e i salvataggi periodici
  const cap = new Promise(resolve => setTimeout(resolve, SNAPSHOT_RESTORE_MS, 'tetto').unref());
  Promise.race([restoreSnapshot(), cap]).then(r => {
    if (r === 'tetto') console.log(`dati statici: ripristino oltre ${SNAPSHOT_RESTORE_MS} ms, mi collego ad aisstream intanto`);
    sources.start();
    setInterval(saveSnapshot, SNAPSHOT_INTERVAL_MS).unref();
  });
}

// per tools/carico.js --snapshot, che carica server.js nello stesso processo e misura un salvataggio
module.exports = { saveSnapshot };
