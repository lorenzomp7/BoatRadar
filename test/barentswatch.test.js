// Gruppo 6, lotto C (Piano 91): fonte BarentsWatch (sources/barentswatch.js). Unità: lettore tollerante del flusso
// (NDJSON, SSE, oggetti su più righe, array, tetti), conversioni nel formato aisstream (n.d., classe B, eta «MMDDHHmm»,
// pescaggio in decimetri). Server vero contro il finto BarentsWatch di test/finto-barentswatch.js (nessuna rete esterna):
// semina, nave con src 'bw', rinnovo del token, 401 sul flusso, credenziali rifiutate, silenzio, segreti mai in /api/status
// né nei log, unione con aisstream sullo stesso MMSI.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, waitFor, freePort } = require('./helpers');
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

test('RecordReader: riga NDJSON troncata (stringa aperta o graffa aperta) scartata, le righe dopo non si perdono', () => {
  const ok = i => JSON.stringify({ mmsi: i, name: 'NAVE' });
  const lines = ['{"mmsi": 9, "name": "TAGL', ...Array.from({ length: 50 }, (_, i) => ok(i + 1)),
    '{"mmsi": 8, "x": {', ...Array.from({ length: 50 }, (_, i) => ok(i + 100))].join('\n') + '\n';
  const { out, r } = read([lines.slice(0, 333), lines.slice(333)]);
  assert.equal(out.length, 100);
  assert.equal(r.bad, 2);
  assert.equal(r.tooLong, 0);
  // un oggetto su più righe con un array di oggetti dentro (righe che iniziano con «{») resta intero
  const nested = { mmsi: 7, list: [{ a: 1 }, { b: [{ c: 2 }] }, {}] };
  assert.deepEqual(read([JSON.stringify(nested, null, 2) + '\n' + ok(1) + '\n']).out, [nested, { mmsi: 1, name: 'NAVE' }]);
  // una riga lunga (la semina in un array) arrivata in molti pezzi senza ritorno a capo: letta una volta
  const arr = JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ mmsi: i + 1, name: 'X'.repeat(50) })));
  const pieces = []; for (let i = 0; i < arr.length; i += 1000) pieces.push(arr.slice(i, i + 1000));
  const big = read(pieces, { lineMax: 64 * 1024 * 1024 });
  assert.equal(big.out.length, 2000);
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
  // msgtime con 7 decimali come negli esempi; senza fuso = UTC
  assert.equal(toMessages(record(1, { msgtime: '2023-04-21T01:40:34.8259595+00:00' })).ts, Date.parse('2023-04-21T01:40:34.825Z'));
  assert.equal(toMessages(record(1, { msgtime: '2023-04-21T01:40:34' })).ts, Date.parse('2023-04-21T01:40:34Z'));
  assert.equal(toMessages(record(1, { msgtime: '2023-04-21T01:40:34.5Z' })).ts, Date.parse('2023-04-21T01:40:34.5Z'));
  // pescaggio: intero in decimi di metro, con decimali già in metri, oltre 25,5 m via
  const dr = x => toMessages(record(1, { draught: x })).static.Message.ShipStaticData.MaximumStaticDraught;
  assert.equal(dr(57), 5.7); assert.equal(dr(5.7), 5.7); assert.equal(dr(255), 25.5);
  assert.equal(dr(300), undefined); assert.equal(dr(30.5), undefined); assert.equal(dr(-3), undefined);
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
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0', BARENTSWATCH_MIN_RENEW_MS: '1000' }), {}, { subscribe: false });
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

test('render.yaml: AIS_SOURCES esplicita (togliere una fonte solo da Render senza toccare il codice), nomi validi', () => {
  const { REGISTRY } = require('../sources');
  const m = /- key: AIS_SOURCES\n\s+value: "([^"]*)"\n/.exec(readRepo('render.yaml'));
  assert.ok(m, 'AIS_SOURCES con un value in render.yaml');
  const names = m[1].split(',');
  assert.ok(names.includes('barentswatch') && names.includes('openwaters'), m[1]);
  for (const n of names) assert.ok(Object.hasOwn(REGISTRY, n) || n === 'digitraffic', `${n}: fonte sconosciuta`);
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

// Revisione del lotto C (punti 1, 5, 6, 10, 11; QA Q1, Q3, Q6, Q7)
const quiet = { log() {}, warn() {} };
const ctxFor = (bw, extra = {}, emitted = []) => ({ env: { BARENTSWATCH_SEED: '0', ...bw.env, ...extra }, now: Date.now,
  emit: (m, meta) => { emitted.push(m); return 'ok'; }, changed: () => {}, log: quiet, userAgent: 'BoatRadar/test' });

test('rinnovo fra 60 s e 12 h: expires_in enorme o brevissimo non diventa una raffica di token', async () => {
  for (const expiresIn of [3e6, 1e12, 0.5]) {
    const bw = await fakeBarentsWatch({ expiresIn });
    const s = create(ctxFor(bw));
    try {
      s.start();
      await waitFor(() => bw.st.streams.size === 1, 'flusso aperto');
      await sleep(1200);
      assert.equal(bw.st.tokens.length, 1, `expires_in ${expiresIn}: un token solo`);
    } finally { s.stop(); await bw.close(); }
  }
});

test('stop(): annulla la richiesta di token in corso, niente flusso né emit dopo; stop col flusso aperto: niente emit', async () => {
  const bw = await fakeBarentsWatch({ tokenDelayMs: 300 });
  const emitted = [];
  const s = create(ctxFor(bw, {}, emitted));
  try {
    s.start();
    await waitFor(() => bw.st.tokenRequests.length === 1, 'richiesta di token');
    s.stop();
    await sleep(600);
    assert.equal(bw.st.streamRequests.length, 0);
    assert.equal(s.stats(Date.now()).tokens, 0, 'il token arrivato dopo lo stop non conta');
  } finally { await bw.close(); }
  const bw2 = await fakeBarentsWatch();
  const s2 = create(ctxFor(bw2, {}, emitted));
  try {
    s2.start();
    await waitFor(() => bw2.st.streams.size === 1, 'flusso aperto');
    bw2.send(record(257000050));
    await waitFor(() => emitted.length >= 1, 'un dato');
    const n = emitted.length;
    s2.stop();
    await sleep(50);
    bw2.send(record(257000051));
    await sleep(300);
    assert.equal(emitted.length, n, 'nessun emit dopo stop()');
    assert.equal(bw2.st.streamRequests.length, 1, 'nessuna riconnessione dopo stop()');
    assert.equal(s2.connected(), false);
  } finally { s2.stop(); await bw2.close(); }
});

test('server: 429 dal server dei token → almeno 60 s o Retry-After, una richiesta sola', async () => {
  for (const [headers, wait] of [[{ 'Retry-After': '120' }, 120], [{}, 60], [{ 'Retry-After': '5' }, 60]]) {
    const bw = await fakeBarentsWatch({ tokenReply: () => ({ status: 429, headers }) });
    const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0' }), {}, { subscribe: false });
    try {
      await waitFor(async () => (await status(s)).sources.barentswatch.state === 'error', 'errore');
      await sleep(700);
      assert.equal(bw.st.tokenRequests.length, 1);
      assert.equal((await status(s)).sources.barentswatch.error, 'token: troppe richieste (HTTP 429)');
      assert.match(s.log(), new RegExp(`BarentsWatch: token: troppe richieste \\(HTTP 429\\), riprovo tra ${wait}s`));
    } finally { await s.stop(); await bw.close(); }
  }
});

test('server: 429 sul flusso → almeno 60 s o Retry-After', async () => {
  for (const [headers, wait] of [[{ 'Retry-After': '90' }, 90], [{}, 60]]) {
    const bw = await fakeBarentsWatch({ streamReply: () => ({ status: 429, headers }) });
    const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0' }), {}, { subscribe: false });
    try {
      await waitFor(() => /troppe richieste \(HTTP 429\), riprovo tra/.test(s.log()), '429');
      await sleep(700);
      assert.equal(bw.st.streamRequests.length, 1);
      assert.match(s.log(), new RegExp(`BarentsWatch: troppe richieste \\(HTTP 429\\), riprovo tra ${wait}s`));
    } finally { await s.stop(); await bw.close(); }
  }
});

test('server: server dei token in errore (503) o irraggiungibile → backoff che cresce, nessun ciclo', async () => {
  const bw = await fakeBarentsWatch({ tokenReply: () => ({ status: 503 }) });
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0', BARENTSWATCH_RETRY_MS: '100' }), {}, { subscribe: false });
  try {
    await sleep(1300);
    const n = bw.st.tokenRequests.length;
    assert.ok(n >= 3 && n <= 5, `${n} richieste in 1,3 s (100, 200, 400, 800 ms)`);
    assert.match(s.log(), /BarentsWatch: token non ottenuto \(HTTP 503\), riprovo tra 0\.1s[\s\S]*riprovo tra 0\.2s[\s\S]*riprovo tra 0\.4s/);
    assert.equal((await status(s)).sources.barentswatch.state, 'error');
  } finally { await s.stop(); await bw.close(); }
  const closed = await freePort();   // nessuno in ascolto
  const s2 = await startServer({ AIS_SOURCES: 'barentswatch', AISSTREAM_KEY: '', BARENTSWATCH_CLIENT_ID: 'a', BARENTSWATCH_CLIENT_SECRET: 'b',
    BARENTSWATCH_TOKEN_URL: `http://127.0.0.1:${closed}/connect/token`, BARENTSWATCH_URL: `http://127.0.0.1:${closed}`,
    BARENTSWATCH_RETRY_MS: '100' }, {}, { subscribe: false });
  try {
    await waitFor(async () => /token non ottenuto \(ECONNREFUSED\)/.test((await status(s2)).sources.barentswatch.error || ''), 'errore di rete');
    await sleep(800);
    assert.ok((s2.log().match(/token non ottenuto/g) || []).length <= 5);
  } finally { await s2.stop(); }
});

test('server: flusso che manda un dato e chiude → il backoff cresce lo stesso (minimo solo dopo 60 s con dati)', async () => {
  const bw = await fakeBarentsWatch();
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0', BARENTSWATCH_RETRY_MS: '100' }), {}, { subscribe: false });
  try {
    for (let i = 0; i < 3; i++) {
      await waitFor(() => bw.st.streams.size === 1, 'flusso aperto', 3000);
      bw.send(record(257000060 + i));
      await waitFor(async () => (await s.getJson(`/api/locations?include=${257000060 + i}`)).features.length === 1, 'dato');
      bw.endStreams();
    }
    await waitFor(() => (s.log().match(/flusso chiuso dal server, riprovo tra/g) || []).length >= 3, 'tre chiusure');
    assert.match(s.log(), /flusso chiuso dal server, riprovo tra 0\.1s[\s\S]*flusso chiuso dal server, riprovo tra 0\.2s[\s\S]*flusso chiuso dal server, riprovo tra 0\.4s/);
  } finally { await s.stop(); await bw.close(); }
});

test('server: rinnovo in sottofondo rifiutato → flusso chiuso e pausa; in errore (503) → renewError, il flusso resta', async () => {
  const bw = await fakeBarentsWatch({ expiresIn: 2, tokenReply: n => (n >= 2 ? { status: 400 } : null) });
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0', BARENTSWATCH_MIN_RENEW_MS: '1000' }), {}, { subscribe: false });
  try {
    let st;
    await waitFor(async () => (st = (await status(s)).sources.barentswatch).state === 'paused', 'pausa', 4000);
    assert.equal(st.connected, false);
    assert.match(st.error, /credenziali rifiutate \(HTTP 400\)/);
    await waitFor(() => bw.st.streams.size === 0, 'flusso chiuso');
    assert.equal(bw.st.streamRequests.length, 1);
  } finally { await s.stop(); await bw.close(); }
  const bw2 = await fakeBarentsWatch({ expiresIn: 2, tokenReply: n => (n >= 2 ? { status: 503 } : null) });
  const s2 = await startServer(env(bw2, { BARENTSWATCH_SEED: '0', BARENTSWATCH_MIN_RENEW_MS: '1000' }), {}, { subscribe: false });
  try {
    let st;
    await waitFor(async () => (st = (await status(s2)).sources.barentswatch).renewError, 'renewError', 4000);
    assert.equal(st.state, 'connected'); assert.equal(st.error, null);
    assert.equal(st.renewError, 'token non ottenuto (HTTP 503)');
    assert.equal(bw2.st.streams.size, 1);
    await sleep(1300);
    assert.ok(bw2.st.tokenRequests.length >= 3 && bw2.st.tokenRequests.length <= 4, 'riprovato con calma');
  } finally { await s2.stop(); await bw2.close(); }
});

test('server: UTF-8 spezzato a metà carattere, classe B e radiofaro dal flusso, contatori bad dal vivo', async () => {
  const bw = await fakeBarentsWatch();
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0' }), {}, { subscribe: false });
  try {
    await waitFor(() => bw.st.streams.size === 1, 'flusso aperto');
    const line = Buffer.from(JSON.stringify(record(257000070, { name: 'ØYVÅG ÆRØ €' })) + '\n');
    for (let i = 0; i < line.length; i++) { bw.send(line.subarray(i, i + 1)); if (i % 50 === 0) await sleep(2); }
    await waitFor(async () => (await s.getJson('/api/vessel?mmsi=257000070'))?.name === 'ØYVÅG ÆRØ €', 'nome con UTF-8 spezzato');
    bw.send(record(257000071, { reportClass: 'B', name: 'SEILBÅT', shipType: 36, destination: null, eta: null, draught: null }));
    let f;
    await waitFor(async () => (f = (await s.getJson('/api/locations?include=257000071')).features[0]), 'classe B');
    assert.equal(f.properties.cls, 'B'); assert.equal(f.properties.name, 'SEILBÅT'); assert.equal(f.properties.src, 'bw');
    assert.equal(f.properties.aisClass, 'B'); assert.equal(f.properties.shipType, 36);
    bw.send(record(970123456, { name: 'SART', navigationalStatus: 14, speedOverGround: 0, lat: 69.7, lon: 19 }));
    await waitFor(async () => (await s.getJson('/api/objects?bbox=18,69,20,70.5&kinds=beacon')).rows?.length === 1, 'radiofaro in objects');
    assert.equal((await s.getJson('/api/locations?include=970123456')).features.length, 0, 'mai fra le navi');
    bw.send('<html>\n{"mmsi": 1, "name": "ROTTO\n');
    await waitFor(async () => (await status(s)).sources.barentswatch.bad >= 1, 'bad dal vivo, col flusso aperto');
    assert.equal((await status(s)).sources.barentswatch.connected, true);
  } finally { await s.stop(); await bw.close(); }
});

test('deploy-backend.yml: il blocco della .env eseguito con bash su valori con $, \\, apice e a capo', () => {
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  const wf = readRepo('.github/workflows/deploy-backend.yml');
  const step = wf.slice(wf.indexOf("- name: Configurazione dell'app"), wf.indexOf('- name: Copia sulla VM e avvia'));
  const body = step.slice(step.indexOf('run: |') + 'run: |'.length).split('\n').filter(l => l.trim()).map(l => l.slice(10)).join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-env-'));
  fs.mkdirSync(path.join(dir, 'deploy'));
  const runIt = e => spawnSync('bash', ['-e', '-c', body], { cwd: dir, encoding: 'utf8',
    env: { PATH: process.env.PATH, AISSTREAM_KEY: 'k', CORS_ORIGIN: '', ...e } });
  try {
    let r = runIt({ BARENTSWATCH_CLIENT_ID: 'id-1', BARENTSWATCH_CLIENT_SECRET: 'a$b\\c"d`e` $(x)' });
    assert.equal(r.status, 0, r.stderr);
    const envFile = fs.readFileSync(path.join(dir, 'deploy', '.env'), 'utf8');
    assert.equal(envFile, "AISSTREAM_KEY=k\nCORS_ORIGIN=*\nBARENTSWATCH_CLIENT_ID='id-1'\nBARENTSWATCH_CLIENT_SECRET='a$b\\c\"d`e` $(x)'\n");
    assert.equal(fs.statSync(path.join(dir, 'deploy', '.env')).mode & 0o077, 0, 'umask 077');
    r = runIt({});
    assert.equal(r.status, 0);
    assert.match(fs.readFileSync(path.join(dir, 'deploy', '.env'), 'utf8'), /BARENTSWATCH_CLIENT_ID=''\nBARENTSWATCH_CLIENT_SECRET=''\n$/);
    for (const bad of ["con'apice", 'due\nrighe', 'ritorno\rcarrello']) {
      r = runIt({ BARENTSWATCH_CLIENT_SECRET: bad });
      assert.equal(r.status, 1, JSON.stringify(bad));
      assert.match(r.stdout, /::error::Il secret BARENTSWATCH_CLIENT_SECRET contiene un apice o un a capo/);
      assert.ok(!(r.stdout + r.stderr).includes(bad.slice(0, 4)), 'il valore non si stampa');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Punto 2 della revisione (dopo l'unione del lotto A): l'attribuzione segue credits (fonti con dati entro STALE_STILL_MS),
// non sources (attive negli ultimi 3 min): «Data delivered by BarentsWatch» resta finché le navi bw possono essere in mappa
test('attribuzione: «Data delivered by BarentsWatch» resta finché ci sono navi bw, anche col flusso fermo oltre il tempo di «attiva»', async () => {
  const AL = require('../public/ais-logic');
  const bw = await fakeBarentsWatch();
  // attiva = dati negli ultimi 300 ms (al posto di 3 min), conservazione 2,5 s (al posto di 30 min e 6 h)
  const s = await startServer(env(bw, { BARENTSWATCH_SEED: '0', BARENTSWATCH_ACTIVE_MS: '300', STALE_STILL_MS: '2500', STALE_MOVING_MS: '2500',
    POSITIONS_CLEANUP_MS: '200' }), {}, { subscribe: false });
  try {
    await waitFor(() => bw.st.streams.size === 1, 'flusso aperto');
    bw.send(record(257000080, { speedOverGround: 0, navigationalStatus: 5 }));   // ormeggiata: conservazione «ferma»
    await waitFor(async () => (await s.getJson('/api/locations?include=257000080')).features.length === 1, 'nave bw');
    await sleep(600);   // flusso aperto ma fermo oltre il tempo di «attiva»
    let st = (await s.getJson('/api/locations?bbox=0,60,30,75&fmt=2')).status;
    assert.deepEqual(st.sources, [], 'non più attiva');
    assert.deepEqual(st.credits, ['barentswatch'], 'ancora da citare');
    assert.equal((await s.getJson('/api/locations?include=257000080')).features.length, 1, 'la nave è ancora in mappa');
    assert.match(AL.creditsHtml(st.credits), /<a href="https:\/\/www\.barentswatch\.no\/" rel="noopener">Data delivered by BarentsWatch<\/a>/);
    assert.deepEqual((await status(s)).credits, ['barentswatch'], 'anche in /api/status');
    // oltre la conservazione la nave non c'è più e la citazione nemmeno
    await waitFor(async () => (st = (await s.getJson('/api/locations?bbox=0,60,30,75&fmt=2')).status).credits.length === 0, 'citazione tolta', 5000);
    assert.equal((await s.getJson('/api/locations?include=257000080')).features.length, 0);
    assert.doesNotMatch(AL.creditsHtml(st.credits), /BarentsWatch/);
  } finally { await s.stop(); await bw.close(); }
});
