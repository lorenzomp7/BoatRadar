// Gruppo 6, lotto C (Piano 91): fonte BarentsWatch (sources/barentswatch.js). Unità: lettore tollerante del flusso
// (NDJSON, SSE, oggetti su più righe, array, tetti), conversioni nel formato aisstream (n.d., classe B, eta «MMDDHHmm»,
// pescaggio in decimetri). Server vero contro il finto BarentsWatch di test/finto-barentswatch.js (nessuna rete esterna):
// semina, nave con src 'bw', rinnovo del token, 401 sul flusso, credenziali rifiutate, silenzio, segreti mai in /api/status
// né nei log, unione con aisstream sullo stesso MMSI.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, waitFor } = require('./helpers');
const { fakeBarentsWatch, record, SECRET } = require('./finto-barentswatch');
const { RecordReader, toMessages, etaParts, create, STREAM_PATH, LATEST_PATH } = require('../sources/barentswatch');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = (chunks, opts = {}) => {
  const out = [];
  const r = new RecordReader({ onRecord: x => out.push(x), ...opts });
  for (const c of chunks) r.push(c);
  r.end();
  return { out, r };
};

test('RecordReader: NDJSON a pezzi, righe vuote, \\r\\n, SSE con data:, oggetti su più righe e più oggetti per riga', () => {
  const a = { mmsi: 1, name: 'A{}"\\' }, b = { mmsi: 2 }, c = { mmsi: 3, x: { y: [1, { z: 2 }] } };
  const nd = `${JSON.stringify(a)}\n\n${JSON.stringify(b)}\r\n`;
  // spezzato in ogni punto: sempre gli stessi oggetti
  for (let i = 0; i <= nd.length; i++) assert.deepEqual(read([nd.slice(0, i), nd.slice(i)]).out, [a, b], `taglio ${i}`);
  // SSE: event, id, retry e commenti ignorati, «data:» con e senza spazio
  const sse = `: ping\nevent: message\nid: 7\nretry: 1000\ndata: ${JSON.stringify(a)}\n\ndata:${JSON.stringify(b)}\n\n`;
  assert.deepEqual(read([sse]).out, [a, b]);
  // oggetto su più righe (come negli esempi della documentazione) e due oggetti sulla stessa riga
  const pretty = JSON.stringify(c, null, 2) + '\n' + JSON.stringify(a) + JSON.stringify(b) + '\n';
  assert.deepEqual(read([pretty.slice(0, 13), pretty.slice(13)]).out, [c, a, b]);
  // array (la semina) su una riga e su più righe
  assert.deepEqual(read([JSON.stringify([a, b])]).out, [a, b]);
  assert.deepEqual(read([JSON.stringify([a, c], null, 1)]).out, [a, c]);
  // ultima riga senza ritorno a capo: letta da end()
  assert.deepEqual(read([JSON.stringify(b)]).out, [b]);
});

test('RecordReader: righe oltre il tetto e JSON non valido scartati, il resto continua', () => {
  const big = JSON.stringify({ mmsi: 9, pad: 'x'.repeat(70 * 1024) });
  const ok = JSON.stringify({ mmsi: 5 });
  // una riga lunga arrivata a pezzi, senza ritorno a capo fino alla fine
  const { out, r } = read([big.slice(0, 40000), big.slice(40000), '\n' + ok + '\n', '{"mmsi": 6,\n', ' oops }\n', ok + '\n']);
  assert.deepEqual(out, [{ mmsi: 5 }, { mmsi: 5 }]);
  assert.ok(r.tooLong >= 1);
  assert.equal(r.bad, 1);
  // oggetto su più righe oltre il tetto
  const lines = ['{', ...Array.from({ length: 100 }, (_, i) => `"k${i}": "${'y'.repeat(1000)}",`), '"z": 1}', ok];
  const t = read([lines.join('\n') + '\n'], { objMax: 64 * 1024 });
  assert.deepEqual(t.out, [{ mmsi: 5 }]);
  assert.ok(t.r.tooLong >= 1);
  assert.equal(STREAM_PATH, '/v1/combined?modelType=Full&modelFormat=Json');
  assert.equal(LATEST_PATH, '/v1/latest/combined?modelType=Full&modelFormat=Json');
});

test('toMessages: classe A → PositionReport e ShipStaticData nel formato aisstream, ROT sempre n.d.', () => {
  const at = Date.parse('2026-12-04T10:00:00Z');
  const r = toMessages(record(257047350, { at, rateOfTurn: -88, name: ' OTTAR ' }));
  assert.equal(r.mmsi, 257047350);
  assert.equal(r.ts, at);
  assert.deepEqual(r.position.msg, { MessageType: 'PositionReport', MetaData: { MMSI: 257047350, ShipName: 'OTTAR' },
    Message: { PositionReport: { Latitude: 69.65, Longitude: 18.95, Sog: 14.2, Cog: 182.3, TrueHeading: 181, RepeatIndicator: 0,
      NavigationalStatus: 0, RateOfTurn: -128 } } });
  assert.equal(r.position.ts, at);
  assert.equal(r.position.shipType, 60);
  assert.deepEqual(r.static.Message.ShipStaticData, { Name: 'OTTAR', CallSign: 'LHCW', ImoNumber: 9247728, Type: 60,
    Destination: 'TROMSO', Eta: { Month: 12, Day: 5, Hour: 14, Minute: 30 }, MaximumStaticDraught: 5.7,
    Dimension: { A: 100, B: 21, C: 10, D: 11 } });
  // msgtime con 7 decimali come negli esempi
  assert.equal(toMessages(record(1, { msgtime: '2023-04-21T01:40:34.8259595+00:00' })).ts, Date.parse('2023-04-21T01:40:34.825Z'));
});

test('toMessages: campi mancanti = «non disponibile» AIS, statici solo presenti, classe B, Feature, MMSI', () => {
  const nul = { mmsi: 257011940, msgtime: '2022-11-02T13:14:25+00:00', latitude: 70, longitude: 20, speedOverGround: null,
    courseOverGround: 360, trueHeading: null, rateOfTurn: null, navigationalStatus: null, name: null, shipType: null };
  const r = toMessages(nul);
  assert.deepEqual(r.position.msg.Message.PositionReport, { Latitude: 70, Longitude: 20, Sog: 102.3, Cog: 360, TrueHeading: 511,
    RepeatIndicator: 0, NavigationalStatus: 15, RateOfTurn: -128 });
  assert.deepEqual(r.position.msg.MetaData, { MMSI: 257011940 });
  assert.equal(r.position.shipType, null);
  assert.equal(r.static, null, 'nessun campo statico: niente messaggio');
  // classe B: posizione di classe B e StaticDataReport
  const b = toMessages(record(257000001, { reportClass: 'B', name: 'VELA', shipType: 36, eta: null, destination: null }));
  assert.equal(b.position.msg.MessageType, 'StandardClassBPositionReport');
  assert.equal('NavigationalStatus' in b.position.msg.Message.StandardClassBPositionReport, false);
  assert.deepEqual(b.static.Message.StaticDataReport, { ReportA: { Valid: true, Name: 'VELA' },
    ReportB: { Valid: true, ShipType: 36, CallSign: 'LHCW', Dimension: { A: 100, B: 21, C: 10, D: 11 } } });
  // senza posizione: solo statici; senza ora: niente posizione
  assert.equal(toMessages({ mmsi: 3, name: 'X', latitude: null }).position, null);
  assert.equal(toMessages({ mmsi: 3, latitude: 1, longitude: 2 }).position, null);
  // dimensioni incomplete o fuori dai limiti AIS: niente Dimension; pescaggio non valido: via
  const d = toMessages(record(4, { dimensionD: null, draught: 0 })).static.Message.ShipStaticData;
  assert.equal(d.Dimension, undefined);
  assert.equal(d.MaximumStaticDraught, undefined);
  // Feature GeoJSON (modelFormat=Geojson) e MMSI testo
  const f = toMessages({ type: 'Feature', geometry: { type: 'Point', coordinates: [5.1, 60.4] },
    properties: { mmsi: '257000002', msgtime: '2026-12-04T10:00:00+00:00', speedOverGround: 1 } });
  assert.equal(f.mmsi, 257000002);
  assert.equal(f.position.msg.Message.PositionReport.Longitude, 5.1);
  assert.equal(f.position.msg.Message.PositionReport.Latitude, 60.4);
  for (const m of [null, 'x', {}, { mmsi: 0 }, { mmsi: 1e9 }, { mmsi: 1.5 }, { mmsi: '12a' }]) assert.equal(toMessages(m), null);
});

test('etaParts: «MMDDHHmm» come negli esempi, n.d. AIS lasciati a etaOf, ISO in UTC, intero AIS', () => {
  assert.deepEqual(etaParts('04221400'), { Month: 4, Day: 22, Hour: 14, Minute: 0 });
  assert.deepEqual(etaParts('00000000'), { Month: 0, Day: 0, Hour: 0, Minute: 0 });
  assert.deepEqual(etaParts('00002460'), { Month: 0, Day: 0, Hour: 24, Minute: 60 });
  assert.deepEqual(etaParts('2026-12-24T18:45:00+01:00'), { Month: 12, Day: 24, Hour: 17, Minute: 45 });
  assert.deepEqual(etaParts((4 << 16) | (22 << 11) | (14 << 6) | 30), { Month: 4, Day: 22, Hour: 14, Minute: 30 });
  for (const e of [null, '', '0422', 'domani', '2026-13-99Tx', -1, 1.5]) assert.equal(etaParts(e), null);
});

test('create: senza credenziali «off», nessuna richiesta, nessun errore', async () => {
  const calls = [];
  const realFetch = global.fetch;
  global.fetch = (...a) => { calls.push(a); return realFetch(...a); };
  try {
    const s = create({ env: { BARENTSWATCH_CLIENT_ID: 'solo-id' }, now: Date.now, emit: () => 'ok', changed: () => {}, log: { log() {}, warn() {} } });
    s.start(); s.start();
    await sleep(50);
    const st = s.stats(Date.now());
    assert.equal(st.state, 'off');
    assert.equal(st.error, null);
    assert.equal(st.credentials, false);
    assert.equal(s.active(Date.now()), false);
    assert.equal(s.connected(), false);
    assert.equal(s.error(), null);
    assert.equal(calls.length, 0);
    s.stop(); s.stop();
    assert.equal(s.name, 'barentswatch'); assert.equal(s.code, 'bw'); assert.equal(s.push, true); assert.equal(s.label, 'BarentsWatch');
  } finally { global.fetch = realFetch; }
});

const env = (bw, extra = {}) => ({ AIS_SOURCES: 'barentswatch', AISSTREAM_KEY: '', BARENTSWATCH_RETRY_MS: '100', ...bw.env, ...extra });
const status = s => s.getJson('/api/status');

test('server: semina prima del flusso, poi navi dal flusso con src «bw», nome, viaggio e dimensioni', async () => {
  const bw = await fakeBarentsWatch({ latest: [record(257000010, { name: 'SEMINATA', at: Date.now() - 20_000 }),
    record(257000011, { at: Date.now() - 3 * 86400e3 })] });   // la seconda è scaduta: niente nave e niente statici
  const s = await startServer(env(bw, { TRACK_MIN_GAP_MS: '0', TRACK_MOVING_MS: '0' }), {}, { subscribe: false });
  try {
    await waitFor(async () => (await s.getJson('/api/locations?include=257000010')).features.length === 1, 'nave della semina');
    assert.equal(bw.st.latestRequests.length, 1);
    assert.equal(bw.st.latestRequests[0].query, '?modelType=Full&modelFormat=Json');
    await waitFor(() => bw.st.streams.size === 1, 'flusso aperto');
    assert.ok(bw.st.latestRequests[0].at <= bw.st.streamRequests[0].at, 'semina prima del flusso');
    assert.equal(bw.st.streamRequests[0].query, '?modelType=Full&modelFormat=Json');
    assert.match(bw.st.streamRequests[0].ua, /^BoatRadar\/\S+ \(https:\/\/github\.com\/lorenzomp7\/BoatRadar\)$/);
    assert.deepEqual(bw.st.forms[0], { client_id: bw.env.BARENTSWATCH_CLIENT_ID, client_secret: SECRET, scope: 'ais',
      grant_type: 'client_credentials' });
    assert.equal(bw.st.tokenRequests[0].type, 'application/x-www-form-urlencoded');
    bw.send(record(257000012, { name: 'DAL FLUSSO', at: Date.now() - 2000 }));
    let f;
    await waitFor(async () => (f = (await s.getJson('/api/locations?include=257000012')).features[0]), 'nave del flusso');
    assert.equal(f.properties.src, 'bw');
    assert.equal(f.properties.name, 'DAL FLUSSO');
    assert.equal(f.properties.shipType, 60);
    assert.equal(f.properties.rot, undefined, 'accostata n.d.');
    assert.deepEqual(f.properties.dim, [100, 21, 10, 11]);
    assert.equal(f.properties.destination, 'TROMSO');
    assert.equal(f.properties.draught, 5.7);
    assert.deepEqual(f.properties.eta, { month: 12, day: 5, hour: 14, minute: 30 });
    assert.ok(Math.abs(f.properties.timestampExternal - (Date.now() - 2000)) < 1500, 'ora della stazione (msgtime)');
    const v = await s.getJson('/api/vessel?mmsi=257000012');
    assert.equal(v.callSign, 'LHCW'); assert.equal(v.imo, 9247728); assert.equal(v.aisClass, 'A');
    const st = await status(s);
    assert.equal((await s.getJson('/api/locations?include=257000011')).features.length, 0);
    assert.equal(st.vessels, 2, 'la nave scaduta della semina non entra in vessels');
    const b = st.sources.barentswatch;
    assert.equal(b.state, 'connected'); assert.equal(b.connected, true); assert.equal(b.active, true); assert.equal(b.error, null);
    assert.equal(b.credentials, true); assert.equal(b.tokens, 1);
    assert.equal(b.seed.records, 2); assert.equal(b.seed.error, null);
    assert.ok(b.accepted >= 2); assert.ok(b.stale >= 1);
    assert.equal(st.connected, true); assert.equal(st.hasKey, true); assert.equal(st.error, null);
    assert.deepEqual((await s.getJson('/api/locations?bbox=0,60,30,75&fmt=2')).status.sources, ['barentswatch']);
    // statici uguali ripetuti: non rimandati (staticTs non cambia a ogni posizione)
    const ts0 = (await s.getJson('/api/vessel?mmsi=257000012')).staticTs;
    bw.send(record(257000012, { name: 'DAL FLUSSO', at: Date.now() - 1000, lat: 69.65005 }));
    await waitFor(async () => (await s.getJson('/api/locations?include=257000012')).features[0].geometry.coordinates[1] === 69.65005, 'seconda posizione');
    assert.equal((await s.getJson('/api/vessel?mmsi=257000012')).staticTs, ts0);
    assert.equal((await s.getJson('/api/track?mmsi=257000012')).rows.length, 2, 'scia dal flusso');
    assert.match(s.log(), /BarentsWatch: semina, 2 navi in \d+ ms/);
    assert.match(s.log(), /BarentsWatch: flusso aperto/);
  } finally { await s.stop(); await bw.close(); }
});

test('server: token rinnovato all\'80 % della durata (expires_in 2 s → due token in 3 s), segreto e token mai in /api/status né nei log', async () => {
  const bw = await fakeBarentsWatch({ expiresIn: 2, sse: true });
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0' }), {}, { subscribe: false });
  try {
    await waitFor(() => bw.st.streams.size === 1, 'flusso aperto');
    bw.send(record(257000020));
    await waitFor(async () => (await s.getJson('/api/locations?include=257000020')).features.length === 1, 'nave (SSE)');
    await waitFor(() => bw.st.tokens.length >= 2, 'secondo token', 3000);
    assert.equal(bw.st.latestRequests.length, 0, 'BARENTSWATCH_SEED=0: niente semina');
    const text = JSON.stringify(await status(s)) + s.log();
    assert.ok(!text.includes(SECRET), 'segreto');
    for (const t of bw.st.tokens) assert.ok(!text.includes(t), 'token');
    assert.ok(!text.includes(bw.env.BARENTSWATCH_CLIENT_ID), 'nemmeno l\'id del client');
  } finally { await s.stop(); await bw.close(); }
});

test('server: 401 sul flusso → un solo rinnovo del token e riconnessione', async () => {
  const bw = await fakeBarentsWatch({ reject401: 1 });
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0' }), {}, { subscribe: false });
  try {
    await waitFor(() => bw.st.streams.size === 1, 'flusso aperto col secondo token');
    assert.equal(bw.st.tokens.length, 2);
    assert.equal(bw.st.streamRequests.length, 2);
    assert.equal(bw.st.streamRequests[1].token, bw.st.tokens[1]);
    bw.send(record(257000030));
    await waitFor(async () => (await s.getJson('/api/locations?include=257000030')).features.length === 1, 'nave');
    assert.match(s.log(), /BarentsWatch: flusso rifiutato \(401\), rinnovo il token/);
  } finally { await s.stop(); await bw.close(); }
  // 401 anche col token nuovo: backoff, mai un ciclo di token
  const bw2 = await fakeBarentsWatch({ reject401: 100 });
  const s2 = await startServer(env(bw2, { BARENTSWATCH_SEED: '0', BARENTSWATCH_RETRY_MS: '300' }), {}, { subscribe: false });
  try {
    await waitFor(async () => (await status(s2)).sources.barentswatch.state === 'error', 'errore', 3000);
    await sleep(700);
    const st = (await status(s2)).sources.barentswatch;
    assert.match(st.error, /401/);
    assert.ok(bw2.st.streamRequests.length <= 5, `${bw2.st.streamRequests.length} richieste in 1 s circa`);
    assert.ok(bw2.st.tokens.length <= bw2.st.streamRequests.length);
  } finally { await s2.stop(); await bw2.close(); }
});

test('server: credenziali rifiutate → «paused» per 10 min, una sola richiesta di token, errore senza valori', async () => {
  const bw = await fakeBarentsWatch();
  const s = await startServer(env(bw, { BARENTSWATCH_CLIENT_SECRET: 'segreto-sbagliato-xyz' }), {}, { subscribe: false });
  try {
    let st;
    await waitFor(async () => (st = await status(s)).sources.barentswatch.state === 'paused', 'pausa');
    await sleep(1000);
    st = await status(s);
    assert.ok(bw.st.tokenRequests.length >= 1 && bw.st.tokenRequests.length <= 2, `${bw.st.tokenRequests.length} richieste di token`);
    assert.equal(bw.st.streamRequests.length + bw.st.latestRequests.length, 0);
    const b = st.sources.barentswatch;
    assert.equal(b.error, 'credenziali rifiutate (HTTP 400): controlla i secret BARENTSWATCH_*');
    assert.ok(b.pausedS > 590 && b.pausedS <= 600);
    assert.equal(st.error, 'BarentsWatch: credenziali rifiutate (HTTP 400): controlla i secret BARENTSWATCH_*', 'detto alla pagina');
    assert.equal(st.hasKey, true);
    const text = JSON.stringify(st) + s.log();
    assert.doesNotMatch(text, /segreto-sbagliato-xyz/);
    assert.match(s.log(), /BarentsWatch: credenziali rifiutate \(HTTP 400\): controlla i secret BARENTSWATCH_\*, riprovo tra 600s/);
  } finally { await s.stop(); await bw.close(); }
});

test('server: senza credenziali BarentsWatch resta «off» (anche nel default di AIS_SOURCES), nessuna richiesta', async () => {
  const bw = await fakeBarentsWatch();
  const s = await startServer({ AIS_SOURCES: 'barentswatch', AISSTREAM_KEY: '', BARENTSWATCH_CLIENT_ID: '', BARENTSWATCH_CLIENT_SECRET: '',
    BARENTSWATCH_TOKEN_URL: bw.tokenUrl, BARENTSWATCH_URL: bw.url }, {}, { subscribe: false });
  try {
    await sleep(300);
    const st = await status(s);
    assert.equal(st.sources.barentswatch.state, 'off');
    assert.equal(st.sources.barentswatch.error, null);
    assert.equal(st.hasKey, false); assert.equal(st.error, null);
    assert.equal(bw.st.tokenRequests.length, 0);
    assert.doesNotMatch(s.log(), /BarentsWatch/);
  } finally { await s.stop(); await bw.close(); }
});

test('server: flusso muto oltre BARENTSWATCH_SILENT_MS o chiuso dal server → riconnessione con backoff', async () => {
  const bw = await fakeBarentsWatch();
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0', BARENTSWATCH_SILENT_MS: '400', BARENTSWATCH_RETRY_MS: '100' }), {}, { subscribe: false });
  try {
    await waitFor(() => bw.st.streamRequests.length >= 2, 'riconnessione dopo il silenzio', 4000);
    assert.match(s.log(), /BarentsWatch: nessun dato da 0\.4s, riapro il flusso, riprovo tra 0\.1s/);
    assert.equal(bw.st.tokens.length, 1, 'il token valido si riusa');
    await waitFor(() => bw.st.streams.size === 1, 'di nuovo aperto');
    const n = bw.st.streamRequests.length;
    bw.endStreams();
    await waitFor(() => bw.st.streamRequests.length > n, 'riconnessione dopo la chiusura', 4000);
    assert.match(s.log(), /BarentsWatch: flusso chiuso dal server, riprovo tra/);
    assert.ok((await status(s)).sources.barentswatch.reconnects >= 2);
  } finally { await s.stop(); await bw.close(); }
});

test('server: unione con aisstream sullo stesso MMSI (doppione entro il margine, la più recente vince, una sola nave)', async () => {
  const MMSI = 257000040;
  const bw = await fakeBarentsWatch();
  const s = await startServer({ ...env(bw, { BARENTSWATCH_SEED: '0', SOURCE_MARGIN_MS: '300' }), AIS_SOURCES: 'aisstream,barentswatch',
    AISSTREAM_KEY: 'chiave-di-test' });
  try {
    await waitFor(() => bw.st.streams.size === 1, 'flusso aperto');
    s.socket.send(JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI, ShipName: 'DOPPIA' },
      Message: { PositionReport: { Latitude: 69.65, Longitude: 18.95, Sog: 14, Cog: 180, TrueHeading: 180, NavigationalStatus: 0 } } }));
    await waitFor(async () => (await s.getJson(`/api/locations?include=${MMSI}`)).features.length === 1, 'nave da aisstream');
    bw.send(record(MMSI, { at: Date.now() - 100 }));   // lo stesso rapporto dalla stazione: doppione
    let st;
    await waitFor(async () => (st = await status(s)).sources.barentswatch.dup >= 1, 'doppione');
    let f = (await s.getJson(`/api/locations?include=${MMSI}`)).features[0];
    assert.equal(f.properties.src, undefined, 'resta aisstream');
    await sleep(500);
    bw.send(record(MMSI, { at: Date.now(), lat: 69.65002 }));
    await waitFor(async () => (f = (await s.getJson(`/api/locations?include=${MMSI}`)).features[0]).properties.src === 'bw', 'vince BarentsWatch');
    assert.equal(f.geometry.coordinates[1], 69.65002);
    bw.send(record(MMSI, { at: Date.now() - 60_000, lat: 69.5 }));   // più vecchia della sua ultima: older
    await waitFor(async () => (st = await status(s)).sources.barentswatch.older >= 1, 'older');
    st = await status(s);
    assert.equal(st.vessels, 1);
    assert.equal(st.sources.barentswatch.accepted, 1);
    assert.equal(st.health.thisMin + st.health.lastMin, 1, 'salute solo di aisstream');
    assert.deepEqual(st.msgTypes, { PositionReport: 1 });
    assert.deepEqual((await s.getJson('/api/locations?bbox=0,60,30,75&fmt=2')).status.sources, ['aisstream', 'barentswatch']);
  } finally { await s.stop(); await bw.close(); }
});

// Segreti di BarentsWatch nei file di configurazione: mai valori nella repo, mai nei comandi o negli echo
const fs = require('node:fs');
const path = require('node:path');
const readRepo = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const KEYS = ['BARENTSWATCH_CLIENT_ID', 'BARENTSWATCH_CLIENT_SECRET'];

test('render.yaml: BARENTSWATCH_* con sync: false, mai un value', () => {
  const y = readRepo('render.yaml');
  for (const k of KEYS) {
    assert.match(y, new RegExp(`- key: ${k}\\n\\s+sync: false\\n`), k);
    assert.doesNotMatch(y, new RegExp(`key: ${k}\\n\\s+value:`), `${k}: nessun valore nel file`);
  }
});

test('deploy/compose.yml: BARENTSWATCH_* facoltativi con default vuoto (il server parte anche senza)', () => {
  const c = readRepo('deploy/compose.yml');
  for (const k of KEYS) assert.match(c, new RegExp(`\\n {6}${k}: \\$\\{${k}:-\\}\\n`), k);
  assert.doesNotMatch(c, /BARENTSWATCH_[A-Z_]+: \$\{BARENTSWATCH_[A-Z_]+:\?/, 'non obbligatori');
});

test('deploy-backend.yml: .env con i valori fra apici singoli, umask 077, fallisce senza stampare con un apice o un a capo', () => {
  const wf = readRepo('.github/workflows/deploy-backend.yml');
  const step = wf.slice(wf.indexOf("- name: Configurazione dell'app"), wf.indexOf('- name: Copia sulla VM e avvia'));
  const run = step.slice(step.indexOf('run: |'));
  for (const k of KEYS) assert.match(step, new RegExp(`\\n {10}${k}: \\$\\{\\{ secrets\\.${k} \\}\\}\\n`), `${k} dai secret`);
  assert.match(run, /umask 077\n/);
  assert.ok(run.indexOf('umask 077') < run.indexOf('for k in BARENTSWATCH_CLIENT_ID BARENTSWATCH_CLIENT_SECRET'));
  assert.match(run, /v="\$\{!k:-\}"/);
  assert.match(run, /case "\$v" in\n\s+\*"'"\*\|\*\$'\\n'\*\|\*\$'\\r'\*\)\n\s+echo "::error::Il secret \$k contiene un apice o un a capo[^"$]*"\n\s+exit 1 ;;/);
  assert.match(run, /printf "%s='%s'\\n" "\$k" "\$v" >> deploy\/\.env/);
  assert.doesNotMatch(run, /\$\{?BARENTSWATCH_/, 'mai $BARENTSWATCH_* in un comando');
  assert.doesNotMatch(run, /echo[^\n]*\$v\b|echo[^\n]*\$\{!k/, 'mai il valore in un echo');
  assert.doesNotMatch(run, /set -x/);
  assert.doesNotMatch(run, /secrets\./, 'un secret non si interpola nello script');
});
