#!/usr/bin/env node
// Avvia il vero server.js contro un finto aisstream locale che gli invia i messaggi di una fixture,
// senza chiave e senza rete: serve alla verifica nel browser (tools/smoke-browser.sh) e alla misura della pagina
// (tools/misura-pagina.sh).
//
//   node tools/smoke-server.js [porta] [fixture] [--navi N] [--storico] [--oltre] [--digitraffic] [--openwaters] [--porto] [--replay] [--stream-ms N]
//   (default 8799, test/fixtures/aisstream-esempio.json)
//
// I messaggi si ripetono ogni 20 s; le navi con velocità e rotta valide (punti 13, 42) si spostano coerenti con SOG e
// COG (lossodromia, rhumbDestination di public/ais-logic.js) per il tempo passato dalla prima ripetizione, così la
// pagina riceve fix veri che si susseguono come in mare. Con --navi N, al posto della fixture, le N navi sintetiche di
// tools/carico.js (stesso seme a ogni avvio), anch'esse in movimento.
// --storico (lotto A, media-3, punti 20, 65, 45): in più la nave SPARITA (MMSI 247000999, cargo in moto vicino a Venezia,
// mandata una volta sola: diventa una nave sparita), ripetizioni ogni 5 s e a server.js STALE_MOVING_MS=20000,
// POSITIONS_CLEANUP_MS=2000, TRACK_MOVING_MS=5000, TRACK_MIN_GAP_MS=2000 (scia di LAGUNA PRIMA con un fix ogni 5 s,
// SPARITA fantasma dopo circa 20 s).
// --oltre (lotto A, media-4, punti 17 e 19): in più i messaggi di test/fixtures/aisstream-oltre.json (boe e fari, stazione
// base, aereo SAR, AIS-SART attivo vicino a Venezia e in prova a Genova, messaggio «SART TEST») a ogni ripetizione, ogni
// 5 s; l'aereo avanza lungo la rotta (oltreMessages).
// --stream-ms N (gruppo 5, lotto A, punto 54): push della diretta ogni N ms (STREAM_PUSH_MS di server.js; default 2000 qui,
// 5000 sul server vero); le altre STREAM_* dell'ambiente passano a server.js così come sono.
// --digitraffic (gruppo 6, lotto B): in più un broker MQTT finto (test/finto-mqtt.js) nello stesso processo e server.js con
// AIS_SOURCES=aisstream,digitraffic (senza semina REST): la nave BALTICA (MMSI 230000777, vicino a Helsinki) pubblicata come
// Digitraffic ogni 5 s, così /api/status dichiara la fonte digitraffic attiva e la pagina non legge il Baltico da sola.
// --openwaters (Piano 88.4): in più un finto Open Waters nello stesso processo e server.js con AIS_SOURCES=aisstream,openwaters
// (OPENWATERS_URL): /v1/vessels → FeatureCollection vuota con l'attribuzione; /v1/vessels/<9 cifre di VELA BLU, 247987650>/track
// → LineString di 6 punti fra −6 h e −1 h a nord-est di Genova (scia precedente di VELA BLU, che va a SO); il resto 404
// (anche la scia di LAGUNA PRIMA: il suo controllo nella verifica non cambia). Vedi openWatersReply.
// --replay (voce 61): server.js con REPLAY_DIR in una cartella temporanea e un giro ogni 2 s (REPLAY_STEP_MS): dopo pochi secondi
// /api/replay ha un intervallo da scorrere con le navi della fixture. Cartella tolta all'uscita.
// --porto (punti 38, 70 e 98): server.js con ARCHIVE_FILE in una cartella temporanea, riempita prima dell'avvio (portoSeed):
// GEMELLA (247555001, ferma a Genova) con la sosta aperta a ITGOA, VELA BLU (247987650) partita da 3 h, tre celle di sosta
// pesanti nel mare a sud di Genova (una rada, Z + cella di 43,9 N 9,3 E) con ANCORATA (247000889, all'ancora lì) in rada; e,
// a ogni ripetizione, ARRIVO (247000888, in moto verso GENOVA con l'ETA di domani, portoMessages). Cartella tolta all'uscita.
// Scrive «pronto http://127.0.0.1:<porta>» quando la pagina ha dati; si ferma con Ctrl+C o SIGTERM.
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { WebSocketServer } = require('ws');
const { isAnomalous } = require('./estrai-fixture');
const { rhumbDestination, KN } = require('../public/ais-logic');

const ROOT = path.join(__dirname, '..');
const POSITION = /PositionReport$/;
// Posizione del messaggio m dopo ms millisecondi: spostato lungo la COG alla SOG (solo con entrambe valide e SOG > 0),
// in un messaggio nuovo (l'originale resta com'era)
function moved(m, ms) {
  const type = Object.keys(m.Message || {})[0] || '', body = m.Message[type];
  if (!POSITION.test(type) || !body) return m;
  const { Sog: sog, Cog: cog, Latitude: lat, Longitude: lon } = body;
  if (!(sog > 0 && sog < 102.3 && cog >= 0 && cog < 360 && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || ms <= 0) return m;
  const to = rhumbDestination(lat, lon, cog, sog * KN * ms / 1000);
  const meta = m.MetaData && { ...m.MetaData, ...(m.MetaData.latitude != null && { latitude: to.lat }),
    ...(m.MetaData.longitude != null && { longitude: to.lon }) };
  return { ...m, ...(meta && { MetaData: meta }), Message: { [type]: { ...body, Latitude: to.lat, Longitude: to.lon } } };
}
// Lotto A: messaggi della nave SPARITA (--storico), mandati solo alla prima ripetizione
const SPARITA = 247000999;
const BALTICA = 230000777;   // gruppo 6, lotto B: nave di Digitraffic (--digitraffic)
const PORTO = Object.freeze({ gemella: 247555001, velaBlu: 247987650, ancorata: 247000889, arrivo: 247000888, rada: { lat: 43.9, lon: 9.3 } });
// --porto: archivio di prova scritto prima dell'avvio (soste e celle di sosta); → { file, zone: id della rada }
function portoSeed(file, now = Date.now()) {
  const { openArchive } = require('../archive');
  const R = require('../rade');
  const ar = openArchive(file);
  if (!ar.ok) throw new Error('archivio di prova non aperto: ' + ar.error);
  const H = 3600e3, cell = R.cell500(PORTO.rada.lat, PORTO.rada.lon), zone = 'Z' + cell, c = R.cellCenter(cell);
  const ins = ar.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run(PORTO.gemella, 'ITGOA', 44.4167, 8.95, now - 5 * H, null);
  ins.run(PORTO.velaBlu, 'ITGOA', 44.4167, 8.95, now - 30 * H, now - 3 * H);
  ins.run(PORTO.ancorata, zone, c.lat, c.lon, now - 20 * H, null);
  ar.db.prepare('INSERT INTO celle_sosta (cella, w, a, m, n, t) VALUES (?, ?, ?, ?, ?, ?)').run(cell, R.scoreAt(now) * 30, R.scoreAt(now) * 30, 0, R.scoreAt(now) * 12, now);   // 12 navi diverse
  ar.close();
  return { file, zone };
}
// --porto: ANCORATA (all'ancora nella rada) e ARRIVO (in moto verso GENOVA, ETA domani alla stessa ora) all'ora now
function portoMessages(now = Date.now()) {
  const d = new Date(now + 86400e3);
  return [{ MessageType: 'PositionReport', MetaData: { MMSI: PORTO.ancorata, ShipName: 'ANCORATA' },
    Message: { PositionReport: { Latitude: PORTO.rada.lat, Longitude: PORTO.rada.lon, Sog: 0, Cog: 0, TrueHeading: 0, NavigationalStatus: 1, Valid: true } } },
  { MessageType: 'PositionReport', MetaData: { MMSI: PORTO.arrivo, ShipName: 'ARRIVO' },
    Message: { PositionReport: { Latitude: 44.2, Longitude: 8.6, Sog: 8, Cog: 90, TrueHeading: 90, NavigationalStatus: 0, Valid: true } } },
  { MessageType: 'ShipStaticData', MetaData: { MMSI: PORTO.arrivo, ShipName: 'ARRIVO' },
    Message: { ShipStaticData: { Name: 'ARRIVO', Type: 70, Destination: 'GENOVA', Dimension: { A: 80, B: 20, C: 8, D: 8 },
      Eta: { Month: d.getUTCMonth() + 1, Day: d.getUTCDate(), Hour: d.getUTCHours(), Minute: 0 } } } }];
}
const STORICO_ENV = Object.freeze({ STALE_MOVING_MS: '20000', POSITIONS_CLEANUP_MS: '2000', TRACK_MOVING_MS: '5000', TRACK_MIN_GAP_MS: '2000' });
function storicoMessages() {
  return [{ MessageType: 'PositionReport', MetaData: { MMSI: SPARITA, ShipName: 'SPARITA' },
    Message: { PositionReport: { Latitude: 45.40, Longitude: 12.40, Sog: 9.5, Cog: 120, TrueHeading: 120, NavigationalStatus: 0, Valid: true } } },
  { MessageType: 'ShipStaticData', MetaData: { MMSI: SPARITA, ShipName: 'SPARITA' },
    Message: { ShipStaticData: { Name: 'SPARITA', Type: 70, Destination: 'TRIESTE', Dimension: { A: 80, B: 20, C: 8, D: 8 } } } }];
}
// Lotto A (media-4): messaggi di aisstream-oltre.json dopo ms millisecondi; l'aereo SAR (velocità e rotta valide) si sposta
// lungo la rotta, gli altri restano com'erano
const OLTRE = path.join(ROOT, 'test', 'fixtures', 'aisstream-oltre.json');
function oltreMessages(ms, list = JSON.parse(fs.readFileSync(OLTRE, 'utf8')).messaggi) {
  return list.map(m => {
    const a = m.Message?.StandardSearchAndRescueAircraftReport;
    if (!a || !(a.Sog > 0 && a.Sog < 1023 && a.Cog >= 0 && a.Cog < 360) || ms <= 0) return m;
    const to = rhumbDestination(a.Latitude, a.Longitude, a.Cog, a.Sog * KN * ms / 1000);
    return { ...m, Message: { StandardSearchAndRescueAircraftReport: { ...a, Latitude: to.lat, Longitude: to.lon } } };
  });
}
// Piano 88.4: risposta del finto Open Waters di --openwaters a un GET (percorso con la query) all'ora now → { status, type,
// body } (body già in testo)
const OW_TRACK_MMSI = 247987650;   // VELA BLU della fixture, a Genova
const OW_CREDIT = 'Open Waters AIS (https://openwaters.io/ais/). AISHub (https://www.aishub.net)';
function openWatersReply(url, now = Date.now()) {
  const u = new URL(url, 'http://x');
  if (u.pathname === '/v1/vessels') return { status: 200, type: 'application/geo+json',
    body: JSON.stringify({ type: 'FeatureCollection', features: [], attribution: { aishub: OW_CREDIT } }) };
  if (u.pathname !== `/v1/vessels/${String(OW_TRACK_MMSI).padStart(9, '0')}/track`)
    return { status: 404, type: 'application/json', body: JSON.stringify({ error: 'unknown vessel' }) };
  const hours = [6, 5, 4, 3, 2, 1];
  const iso = ms => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return { status: 200, type: 'application/geo+json', body: JSON.stringify({ type: 'Feature', id: OW_TRACK_MMSI,
    attribution: { aishub: OW_CREDIT },
    geometry: { type: 'LineString', coordinates: hours.map(h => [8.9201 + h * 0.012, 44.4056 + h * 0.018]) },
    properties: { mmsi: OW_TRACK_MMSI, name: 'VELA BLU', interval: 300, points: hours.length, simplified: false, truncated: false,
      times: hours.map(h => iso(now - h * 3600e3)), sog: hours.map(h => 4 + h), cog: hours.map(() => 210),
      heading: hours.map(() => null), nav_status: hours.map(() => null) } }) };
}

function main() {
  const argv = process.argv.slice(2), st = argv.indexOf('--storico'), storico = st >= 0;
  if (storico) argv.splice(st, 1);
  const ol = argv.indexOf('--oltre'), oltre = ol >= 0;
  if (oltre) argv.splice(ol, 1);
  const dg = argv.indexOf('--digitraffic'), digitraffic = dg >= 0;
  if (digitraffic) argv.splice(dg, 1);
  const owi = argv.indexOf('--openwaters'), openwaters = owi >= 0;
  if (openwaters) argv.splice(owi, 1);
  const pi = argv.indexOf('--porto'), porto = pi >= 0;
  if (porto) argv.splice(pi, 1);
  const ri = argv.indexOf('--replay'), replay = ri >= 0;
  if (replay) argv.splice(ri, 1);
  const oltreList = oltre ? JSON.parse(fs.readFileSync(OLTRE, 'utf8')).messaggi : [];
  const sm = argv.indexOf('--stream-ms');
  const streamMs = sm >= 0 ? Number(argv.splice(sm, 2)[1]) : 2000;
  if (!(streamMs > 0)) { console.error('--stream-ms vuole un numero positivo'); process.exit(2); }
  const at = argv.indexOf('--navi');
  const navi = at >= 0 ? Number(argv.splice(at, 2)[1]) : 0;
  if (at >= 0 && !(navi > 0)) { console.error('--navi vuole un numero positivo'); process.exit(2); }
  const port = Number(argv[0]) || 8799;
  const fixture = path.resolve(argv[1] || path.join(ROOT, 'test', 'fixtures', 'aisstream-esempio.json'));
  const messaggi = navi ? [...require('./carico').ships(navi)].flatMap(s => [s.position, s.static])
    : JSON.parse(fs.readFileSync(fixture, 'utf8')).messaggi;
  let firstSend = null;
  const send = ws => {
    const now = Date.now();
    if (storico && firstSend == null) for (const m of storicoMessages()) ws.send(JSON.stringify(m));
    firstSend ??= now;
    for (const m of messaggi) ws.send(JSON.stringify(moved(m, now - firstSend)));
    if (oltre) for (const m of oltreMessages(now - firstSend, oltreList)) ws.send(JSON.stringify(m));
    if (porto) for (const m of portoMessages(now)) ws.send(JSON.stringify(m));
  };

  let server = null;
  const fakeAis = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  fakeAis.on('connection', ws => ws.once('message', () => {
    send(ws);
    // ripete i messaggi ogni 20 s, così le navi non scadono e il server non riapre la connessione
    const timer = setInterval(() => send(ws), storico || oltre ? 5000 : 20000);
    ws.on('close', () => clearInterval(timer));
  }));

  // gruppo 6, lotto B: broker MQTT finto con BALTICA ogni 5 s (location e metadata di Digitraffic)
  let broker = null, brokerTimer = null;
  const brokerReady = digitraffic ? require('../test/finto-mqtt').startBroker().then(b => {
    broker = b;
    let lon = 24.95;
    const pub = () => {
      const t = Date.now();
      lon += 0.0004;
      b.publish(`vessels-v2/${BALTICA}/location`, { time: t / 1000, sog: 9.5, cog: 90, navStat: 0, rot: 0, posAcc: true, raim: false,
        heading: 90, lon, lat: 60.15 });
      b.publish(`vessels-v2/${BALTICA}/metadata`, { timestamp: t, name: 'BALTICA', type: 70, draught: 62, refA: 90, refB: 20,
        refC: 8, refD: 8, destination: 'FIHEL', callSign: 'OJBT', imo: 9074729 });
    };
    brokerTimer = setInterval(pub, 5000);
    const t0 = setInterval(() => { if (b.ready().length) { clearInterval(t0); pub(); } }, 100);
    return b;
  }) : Promise.resolve(null);
  // Piano 88.4: finto Open Waters (--openwaters)
  let owServer = null;
  const owReady = openwaters ? new Promise(resolve => {
    owServer = http.createServer((req, res) => {
      const r = openWatersReply(req.url);
      res.writeHead(r.status, { 'Content-Type': r.type });
      res.end(r.body);
    }).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${owServer.address().port}`));
  }) : Promise.resolve(null);
  const portoDir = porto ? fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'boatradar-smoke-porto-')) : null;
  const replayDir = replay ? fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'boatradar-smoke-replay-')) : null;
  const stop = code => { server?.kill(); fakeAis.close(); clearInterval(brokerTimer); broker?.close(); owServer?.close();
    if (portoDir) fs.rmSync(portoDir, { recursive: true, force: true });
    if (replayDir) fs.rmSync(replayDir, { recursive: true, force: true }); process.exit(code); };
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));

  fakeAis.on('listening', async () => {
    await brokerReady;
    const owUrl = await owReady;
    const env = { ...process.env, PORT: String(port), AISSTREAM_KEY: 'chiave-di-prova',
      AISSTREAM_URL: `ws://127.0.0.1:${fakeAis.address().port}`, RENDER_EXTERNAL_URL: '', ...(storico && STORICO_ENV) };
    if (sm >= 0 || !env.STREAM_PUSH_MS) env.STREAM_PUSH_MS = String(streamMs);
    delete env.NODE_USE_ENV_PROXY;
    if (broker) Object.assign(env, { AIS_SOURCES: 'aisstream,digitraffic', DIGITRAFFIC_MQTT_URL: broker.url, DIGITRAFFIC_SEED: '0' });
    if (owUrl) Object.assign(env, { AIS_SOURCES: broker ? 'aisstream,digitraffic,openwaters' : 'aisstream,openwaters', OPENWATERS_URL: owUrl,
      OPENWATERS_TOKEN: '' });
    env.AIS_SOURCES ??= 'aisstream';   // gruppo 6: solo il finto aisstream, le altre fonti userebbero la rete vera
    // nessuno snapshot (punto 22): con SNAPSHOT_FILE dell'ambiente le navi di prova sovrascriverebbero quello vero
    for (const k of Object.keys(env)) if (/^(SNAPSHOT|ARCHIVE|REPLAY)_/i.test(k)) delete env[k];
    if (replay) Object.assign(env, { REPLAY_DIR: replayDir, REPLAY_STEP_MS: '2000' });   // voce 61
    if (porto) env.ARCHIVE_FILE = portoSeed(path.join(portoDir, 'archive.sqlite')).file;   // punti 38, 70 e 98
    server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'inherit', 'inherit'] });
    server.on('exit', code => { console.error(`server.js terminato (codice ${code})`); fakeAis.close(); process.exit(1); });
    waitReady();
  });

  // pronto quando /api/status conta le navi della fixture con una posizione valida (quelle anomale
  // possono essere scartate dal server, punto 1 del Piano); al massimo 15 s in tutto (60 s con --navi)
  const READY_MS = navi ? 60000 : 15000;
  const expected = new Set(messaggi.filter(m => POSITION.test(Object.keys(m.Message || {})[0] || '') && !isAnomalous(m))
    .map(m => m.MetaData?.MMSI)).size;
  function waitReady() {
    const started = Date.now();
    (function poll() {
      if (Date.now() - started > READY_MS) { console.error(`server.js non ha ricevuto le ${expected} navi della fixture in ${READY_MS / 1000} s`); stop(1); }
      http.get({ host: '127.0.0.1', port, path: '/api/status', agent: false }, res => {
        let body = '';
        res.on('data', c => { body += c; });
        res.on('end', () => {
          try {
            const st = JSON.parse(body);
            if (st.vessels >= expected + (digitraffic ? 1 : 0) + (porto ? 2 : 0) && (!digitraffic || st.sources?.digitraffic?.active)) return console.log(`pronto http://127.0.0.1:${port}`);
          } catch { /* riprova */ }
          setTimeout(poll, 100);
        });
      }).on('error', () => setTimeout(poll, 100));
    })();
  }
}

if (require.main === module) main();
module.exports = { portoSeed, portoMessages, PORTO, moved, storicoMessages, SPARITA, STORICO_ENV, oltreMessages, BALTICA, openWatersReply, OW_TRACK_MMSI };
