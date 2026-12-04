// Gruppo 6, lotto B (Piano 89 e resto del 90): Digitraffic nel server. Client MQTT 3.1.1 di sources/mqtt.js (codifica
// confrontata con byte scritti a mano, Decoder con pacchetti spezzati e uniti, lunghezze da 1 a 4 byte, QoS 1, tetto),
// conversioni di sources/digitraffic.js (n.d. AIS, ETA a bit, pescaggio in decimi) e il vero server.js contro un broker MQTT
// finto (test/finto-mqtt.js) e un REST finto con gzip: nessuna rete esterna.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const mqtt = require('../sources/mqtt');
const dt = require('../sources/digitraffic');
const { startBroker } = require('./finto-mqtt');
const { startServer, waitFor } = require('./helpers');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = s => Buffer.from(s.replace(/\s+/g, ''), 'hex');

// --- codec ---------------------------------------------------------------------------------------------------------------
test('CONNECT e SUBSCRIBE uguali agli esempi scritti a mano in byte (MQTT 3.1.1, §3.1 e §3.8)', () => {
  // 10 = CONNECT; 1C = 28 byte; 00 04 «MQTT»; 04 = livello; 02 = sessione pulita; 00 1E = keepalive 30 s; 00 10 + clientId
  assert.deepEqual(mqtt.encodeConnect({ clientId: 'boatradar-abc123', keepalive: 30 }),
    Buffer.concat([hex('10 1C 0004 4D515454 04 02 001E 0010'), Buffer.from('boatradar-abc123')]));
  // 82 = SUBSCRIBE con i bit riservati 0010; 08 byte; id 0001; 0003 «a/b»; QoS 0
  assert.deepEqual(mqtt.encodeSubscribe(1, [{ topic: 'a/b', qos: 0 }]), hex('82 08 0001 0003 612F62 00'));
  assert.deepEqual(mqtt.encodePingreq(), hex('C0 00'));
  assert.deepEqual(mqtt.encodeDisconnect(), hex('E0 00'));
  assert.deepEqual(mqtt.encodePuback(258), hex('40 02 0102'));
  assert.throws(() => mqtt.encodeConnect({ clientId: '' }), mqtt.MqttError);
  assert.throws(() => mqtt.encodeSubscribe(0, ['a']), mqtt.MqttError);
});

test('lunghezza variabile: 1, 2, 3 e 4 byte ai confini (§2.2.3)', () => {
  const cases = [[0, '00'], [127, '7F'], [128, '8001'], [16383, 'FF7F'], [16384, '808001'], [2097151, 'FFFF7F'],
    [2097152, '80808001'], [268435455, 'FFFFFF7F']];
  for (const [n, h] of cases) assert.deepEqual(mqtt.encodeLength(n), hex(h), String(n));
  assert.throws(() => mqtt.encodeLength(268435456), mqtt.MqttError);
});

test('Decoder: pacchetti spezzati byte per byte e uniti in un frame, publish con lunghezza di 2 e 3 byte, QoS 1, tetto', () => {
  const small = mqtt.encodePublish('vessels-v2/230000001/location', { a: 'x'.repeat(200) });
  const big = mqtt.encodePublish('vessels-v2/230000001/metadata', 'y'.repeat(20000), { qos: 1, id: 7 });
  assert.equal(small[1] & 0x80, 0x80, 'lunghezza a 2 byte'); assert.equal(small[2] & 0x80, 0);
  assert.equal(big[2] & 0x80, 0x80, 'lunghezza a 3 byte'); assert.equal(big[3] & 0x80, 0);
  const all = Buffer.concat([mqtt.encodeConnack(0), mqtt.encodeSuback(1, [0, 0, 0]), small, big, mqtt.encodePingresp()]);
  // un byte alla volta
  const d1 = new mqtt.Decoder(), got = [];
  for (const b of all) got.push(...d1.push(Buffer.from([b])));
  // tutto insieme
  const got2 = new mqtt.Decoder().push(all);
  for (const list of [got, got2]) {
    assert.deepEqual(list.map(p => p.type), ['connack', 'suback', 'publish', 'publish', 'pingresp']);
    assert.equal(list[0].returnCode, 0);
    assert.deepEqual(list[1].granted, [0, 0, 0]);
    assert.equal(list[2].topic, 'vessels-v2/230000001/location');
    assert.equal(JSON.parse(list[2].payload).a.length, 200);
    assert.equal(list[3].qos, 1); assert.equal(list[3].id, 7); assert.equal(list[3].payload.length, 20000);
  }
  assert.equal(d1.pending, 0);
  // pacchetti del client letti dal broker finto
  const c = new mqtt.Decoder().push(Buffer.concat([mqtt.encodeConnect({ clientId: 'x1', keepalive: 5 }),
    mqtt.encodeSubscribe(3, ['a/+', { topic: 'b', qos: 1 }])]));
  assert.equal(c[0].clientId, 'x1'); assert.equal(c[0].keepalive, 5); assert.equal(c[0].clean, true); assert.equal(c[0].level, 4);
  assert.deepEqual(c[1].topics, [{ topic: 'a/+', qos: 0 }, { topic: 'b', qos: 1 }]);
  // tetto per pacchetto e lunghezza oltre 4 byte
  assert.throws(() => new mqtt.Decoder({ max: 1000 }).push(mqtt.encodePublish('t', 'z'.repeat(2000))), /tetto/);
  assert.throws(() => new mqtt.Decoder().push(hex('30 FF FF FF FF 01')), /4 byte/);
  assert.throws(() => new mqtt.Decoder().push(hex('36 00')), mqtt.MqttError, 'QoS 3');
  assert.throws(() => new mqtt.Decoder().push(hex('30 02 0005')), /corto/);
});

// --- conversioni ---------------------------------------------------------------------------------------------------------
test('argomenti, clientId e tetto delle connessioni', () => {
  assert.deepEqual(dt.parseTopic('vessels-v2/230000001/location'), { kind: 'location', mmsi: 230000001 });
  assert.deepEqual(dt.parseTopic('vessels-v2/230000001/locations'), { kind: 'location', mmsi: 230000001 });
  assert.deepEqual(dt.parseTopic('vessels-v2/230000001/metadata'), { kind: 'metadata', mmsi: 230000001 });
  assert.deepEqual(dt.parseTopic('vessels-v2/status'), { kind: 'status', mmsi: null });
  for (const t of ['vessels-v2/0/location', 'vessels-v2/1234567890/location', 'vessels-v2/abc/location', 'vessels/1/location',
    'vessels-v2/230000001/altro']) assert.equal(dt.parseTopic(t), null, t);
  assert.match(dt.newClientId(), /^boatradar-[a-z0-9]{6}$/);
  assert.notEqual(dt.newClientId(), dt.newClientId());
  const opens = [];
  assert.equal(dt.openWait(opens, 1000, 4), 0);
  opens.push(1000, 2000, 3000, 4000);
  assert.equal(dt.openWait(opens, 5000, 4), 57000, 'quinta nello stesso minuto: aspetta che esca la prima (finestra di 61 s)');
  assert.equal(dt.openWait(opens, 61000, 4), 1000, 'al bordo dei 60 s non ancora');
  assert.equal(dt.openWait(opens, 62000, 4), 0);
  assert.deepEqual(opens, [2000, 3000, 4000]);
  // QA: mai 5 aperture in meno di 60 s, anche col timer che scatta al millisecondo
  const o2 = [0, 10, 20, 30];
  for (const t of [59_990, 60_000, 60_999]) assert.ok(dt.openWait(o2, t, 4) > 0, String(t));
  assert.equal(dt.openWait(o2, 61_000, 4), 0);
});

test('toPosition: n.d. AIS così come sono, ts dall\'ora della fonte, null senza ora o coordinate', () => {
  const r = dt.toPosition(230000001, { time: 1764800000, sog: 10.7, cog: 326.6, navStat: 0, rot: 4, posAcc: true, raim: false,
    heading: 325, lon: 20.3458, lat: 60.038 });
  assert.equal(r.ts, 1764800000000);
  assert.deepEqual(r.msg, { MessageType: 'PositionReport', MetaData: { MMSI: 230000001 }, Message: { PositionReport: {
    Latitude: 60.038, Longitude: 20.3458, Sog: 10.7, Cog: 326.6, TrueHeading: 325, NavigationalStatus: 0, RateOfTurn: 4,
    PositionAccuracy: true, Raim: false, RepeatIndicator: 0 } } });
  const nd = dt.toPosition(230000001, { time: 1764800000, lon: 20, lat: 60, sog: 102.3, cog: 360, heading: 511, rot: -128 }).msg.Message.PositionReport;
  assert.deepEqual([nd.Sog, nd.Cog, nd.TrueHeading, nd.NavigationalStatus, nd.RateOfTurn], [102.3, 360, 511, 15, -128]);
  const bad = dt.toPosition(230000001, { time: 1764800000, lon: 20, lat: 60, sog: 'x', cog: -1, heading: 400, navStat: 16, rot: 200 }).msg.Message.PositionReport;
  assert.deepEqual([bad.Sog, bad.Cog, bad.TrueHeading, bad.NavigationalStatus, bad.RateOfTurn], [102.3, 360, 511, 15, -128]);
  assert.equal(dt.toPosition(230000001, { lon: 20, lat: 60 }), null);
  assert.equal(dt.toPosition(230000001, { time: 1, lon: 'x', lat: 60 }), null);
  assert.equal(dt.toPosition(0, { time: 1, lon: 20, lat: 60 }), null);
  assert.equal(dt.toPosition(230000001, null), null);
});

test('toStatic: solo i campi presenti, pescaggio 52 → 5,2, ETA a bit, dimensioni da refA-D', () => {
  const eta = (5 << 16) | (20 << 11) | (14 << 6) | 30;
  const m = dt.toStatic(230000001, { timestamp: 1, destination: 'FIHEL', name: 'ARUNA', draught: 52, eta, posType: 1,
    refA: 100, refB: 20, refC: 8, refD: 6, callSign: 'OJAB', imo: 9543756, type: 70 });
  assert.deepEqual(m, { MessageType: 'ShipStaticData', MetaData: { MMSI: 230000001 }, Message: { ShipStaticData: {
    Name: 'ARUNA', CallSign: 'OJAB', Destination: 'FIHEL', ImoNumber: 9543756, Type: 70, MaximumStaticDraught: 5.2,
    Dimension: { A: 100, B: 20, C: 8, D: 6 }, Eta: { Month: 5, Day: 20, Hour: 14, Minute: 30 } } } });
  // ora e minuto «non disponibili» (24, 60) restano tali; mese 0 = nessuna ETA
  assert.deepEqual(dt.toStatic(1, { eta: (5 << 16) | (20 << 11) | (24 << 6) | 60 }).Message.ShipStaticData.Eta,
    { Month: 5, Day: 20, Hour: 24, Minute: 60 });
  assert.equal(dt.toStatic(1, { eta: (0 << 16) | (20 << 11) }), null);
  // assenti o non validi: nessun campo (il server non cancella quelli noti)
  assert.equal(dt.toStatic(1, { name: '  ', draught: 0, imo: 0, type: 0, refA: 1, refB: null }), null);
  assert.deepEqual(dt.toStatic(1, { name: 'SOLO' }).Message.ShipStaticData, { Name: 'SOLO' });
  // semina REST: forme della risposta portate a quelle di MQTT
  assert.deepEqual(dt.fromVessel({ mmsi: 2, name: 'N', referencePointA: 1, referencePointB: 2, referencePointC: 3, referencePointD: 4,
    shipType: 80, draught: 30 }).meta, { timestamp: undefined, destination: undefined, name: 'N', draught: 30, eta: undefined,
    posType: undefined, refA: 1, refB: 2, refC: 3, refD: 4, callSign: undefined, imo: undefined, type: 80 });
  const f = dt.fromLocationFeature({ mmsi: 2, geometry: { type: 'Point', coordinates: [21, 60] },
    properties: { mmsi: 2, sog: 1, cog: 2, navStat: 5, rot: 0, posAcc: true, raim: false, heading: 3, timestamp: 33, timestampExternal: 1764800000123 } });
  assert.equal(f.loc.time * 1000, 1764800000123);
  assert.equal(dt.fromLocationFeature({ mmsi: 2, geometry: { coordinates: [1, 2] }, properties: {} }), null);
});

// --- server vero contro broker e REST finti ------------------------------------------------------------------------------
async function fakeRest(handler = () => null) {
  const reqs = [];
  const srv = http.createServer((req, res) => {
    reqs.push({ url: req.url, headers: req.headers });
    const body = handler(req.url);
    if (body == null) { res.writeHead(404); res.end(); return; }
    if (body.status) { res.writeHead(body.status); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    res.end(zlib.gzipSync(JSON.stringify(body)));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, reqs, close: () => new Promise(r => srv.close(r)) };
}
const dtEnv = (broker, extra = {}) => ({ AIS_SOURCES: 'aisstream,digitraffic', DIGITRAFFIC_MQTT_URL: broker.url,
  DIGITRAFFIC_URL: 'http://127.0.0.1:9', DIGITRAFFIC_SEED: '0', DIGITRAFFIC_RETRY_MS: '100', ...extra });
const loc = (lon, tMs, extra = {}) => ({ time: tMs / 1000, sog: 10, cog: 90, navStat: 0, rot: 0, posAcc: true, raim: false,
  heading: 90, lon, lat: 60.1, ...extra });

test('server: location + metadata → nave con src dt e nome; Digitraffic-User, clientId, sottoscrizione; QoS 1 → PUBACK; scia', async () => {
  const broker = await startBroker();
  const s = await startServer(dtEnv(broker, { TRACK_MIN_GAP_MS: '0', TRACK_MOVING_MS: '0' }));
  try {
    await waitFor(() => broker.ready().length === 1, 'sottoscrizione al broker');
    const c = broker.conns[0];
    assert.equal(c.protocol, 'mqtt');
    assert.match(c.headers['digitraffic-user'], /^BoatRadar\/[\w.]+$/, 'intestazione senza dati personali');
    assert.match(c.connect.clientId, /^boatradar-[a-z0-9]{6}$/);
    assert.equal(c.connect.clean, true);
    assert.equal(c.connect.keepalive, 30);
    assert.deepEqual(c.subscribe.topics.map(t => t.topic), ['vessels-v2/+/location', 'vessels-v2/+/metadata', 'vessels-v2/status']);
    const t = Date.now();
    broker.publish('vessels-v2/230000001/metadata', { timestamp: t, name: 'BALTICA', type: 70, draught: 52, refA: 100, refB: 20, refC: 8, refD: 6,
      destination: 'FIHEL', callSign: 'OJAB', imo: 9543756 });
    broker.publish('vessels-v2/230000001/location', loc(21.0, t - 20_000), { qos: 1 });
    broker.publish('vessels-v2/status', { updated: Math.floor(t / 1000) });
    let f;
    await waitFor(async () => (f = (await s.getJson('/api/locations?include=230000001')).features[0]), 'nave da Digitraffic');
    assert.equal(f.properties.src, 'dt');
    assert.equal(f.properties.name, 'BALTICA');
    assert.equal(f.properties.timestampExternal, t - 20_000, 'ora della fonte, non di arrivo');
    await waitFor(() => c.pubacks.length === 1, 'PUBACK');
    const v = await s.getJson('/api/vessel?mmsi=230000001');
    assert.equal(v.draught, 5.2);
    assert.equal(v.destination, 'FIHEL');
    broker.publish('vessels-v2/230000001/location', loc(21.0005, t - 10_000));
    await waitFor(async () => (await s.getJson('/api/track?mmsi=230000001')).rows.length >= 2, 'scia di due punti');
    const st = await s.getJson('/api/status');
    const d = st.sources.digitraffic;
    assert.equal(d.state, 'connected'); assert.equal(d.connected, true); assert.equal(d.active, true);
    assert.equal(d.subscribed, true);
    assert.equal(d.accepted, 2);
    assert.ok(d.statusUpdated > 0);
    assert.deepEqual(st.health.minutes.reduce((a, b) => a + b, 0) + st.health.thisMin, 0, 'salute solo di aisstream');
    assert.deepEqual((await s.getJson('/api/locations?bbox=20,59,22,61&fmt=2')).status.sources, ['digitraffic']);
    assert.match(s.log(), /digitraffic: connesso \(MQTT, boatradar-[a-z0-9]{6}\)/);
  } finally { await s.stop(); await broker.close(); }
});

test('server: radiofaro recente da Digitraffic → allarme; radiofaro vecchio e payload guasti scartati senza cadere', async () => {
  const broker = await startBroker();
  const s = await startServer(dtEnv(broker));
  try {
    await waitFor(() => broker.ready().length === 1, 'sottoscrizione');
    const t = Date.now();
    broker.publish('vessels-v2/970123456/location', loc(21.5, t - 10_000, { navStat: 14, sog: 0 }));
    broker.publish('vessels-v2/970654321/location', loc(21.6, t - 10 * 60_000, { navStat: 14, sog: 0 }));
    broker.publish('vessels-v2/230000002/location', '{non json');
    broker.publish('vessels-v2/230000002/location', { time: 1 });   // senza coordinate
    broker.sendRaw(hex('30 00'));                                     // publish vuoto: pacchetto guasto
    let b;
    await waitFor(async () => (b = await s.getJson('/api/locations?bbox=20,59,22,61&fmt=2')).alarms?.length === 1, 'allarme');
    assert.equal(b.alarms[0][0], 970123456);
    const st = await s.getJson('/api/status');
    assert.ok(st.sources.digitraffic.badPayloads >= 2);
    assert.equal(st.sources.digitraffic.stale, 1, 'radiofaro di 10 min fa');
    assert.equal(st.vessels, 0, 'i radiofari non sono navi');
  } finally { await s.stop(); await broker.close(); }
});

test('server: broker spento → connected false e reconnects, /api/status risponde; riacceso → di nuovo dati', async () => {
  const broker = await startBroker();
  const s = await startServer(dtEnv(broker, { DIGITRAFFIC_MAX_PER_MIN: '100' }));
  try {
    await waitFor(() => broker.ready().length === 1, 'prima connessione');
    broker.publish('vessels-v2/230000003/location', loc(21, Date.now() - 1000));
    await waitFor(async () => (await s.getJson('/api/status')).sources.digitraffic.accepted === 1, 'primo dato');
    await broker.close();
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.digitraffic.connected === false, 'scollegato');
    assert.equal(st.sources.digitraffic.reconnects, 1);
    await sleep(500);
    st = await s.getJson('/api/status');
    assert.ok(st.sources.digitraffic.connections >= 2, 'ritenta');
    assert.ok(st.sources.digitraffic.error, 'errore della connessione');
    await broker.restart();
    await waitFor(() => broker.ready().length === 1, 'riconnesso', 8000);
    broker.publish('vessels-v2/230000003/location', loc(21.001, Date.now()));
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.digitraffic.accepted === 2, 'dato dopo la riaccensione');
    assert.equal(st.sources.digitraffic.connected, true);
    assert.equal(st.sources.digitraffic.error, null);
    assert.match(s.log(), /digitraffic: connessione chiusa/);
  } finally { await s.stop(); await broker.close(); }
});

test('server: mai più di 4 connessioni al minuto, anche con il broker che rifiuta e attese brevi', async () => {
  const broker = await startBroker({ connack: 3 });   // «servizio non disponibile»: il client chiude e riprova
  const s = await startServer(dtEnv(broker, { DIGITRAFFIC_RETRY_MS: '20' }));
  try {
    await waitFor(() => broker.conns.length >= 4, 'quattro tentativi', 5000);
    await sleep(1500);
    assert.equal(broker.conns.length, 4);
    const d = (await s.getJson('/api/status')).sources.digitraffic;
    assert.match(d.error, /servizio non disponibile/);
    assert.ok(d.nextRetryAt - Date.now() > 50_000, 'prossimo tentativo quando esce la prima dal minuto');
    assert.equal(d.connected, false);
  } finally { await s.stop(); await broker.close(); }
});

test('server: semina REST all\'avvio (gzip, Digitraffic-User) → la nave c\'è prima di ogni PUBLISH; metadati solo delle navi seminate', async () => {
  const broker = await startBroker({ connack: null });   // il broker non risponde: i dati vengono solo dalla semina
  const t = Date.now();
  const rest = await fakeRest(url => {
    if (url.startsWith('/api/ais/v1/locations?from=')) return { type: 'FeatureCollection', features: [
      { mmsi: 230000004, type: 'Feature', geometry: { type: 'Point', coordinates: [22.5, 60.2] },
        properties: { mmsi: 230000004, sog: 0, cog: 360, navStat: 5, rot: -128, posAcc: false, raim: false, heading: 511,
          timestamp: 12, timestampExternal: t - 60_000 } }] };
    if (url === '/api/ais/v1/vessels') return [
      { mmsi: 230000004, timestamp: t, name: 'SEMINATA', shipType: 80, draught: 70, referencePointA: 50, referencePointB: 10,
        referencePointC: 5, referencePointD: 5, destination: 'FITKU', callSign: 'OH1', imo: 9074729, eta: 0, posType: 1 },
      { mmsi: 230000005, timestamp: t, name: 'SENZA POSIZIONE', shipType: 70 }];
    return null;
  });
  const s = await startServer(dtEnv(broker, { DIGITRAFFIC_URL: rest.url, DIGITRAFFIC_SEED: '1' }));
  try {
    let f;
    await waitFor(async () => (f = (await s.getJson('/api/locations?include=230000004')).features[0]), 'nave seminata');
    assert.equal(f.properties.src, 'dt');
    assert.equal(f.properties.name, 'SEMINATA');
    assert.equal(f.properties.timestampExternal, t - 60_000);
    const st = await s.getJson('/api/status');
    assert.equal(st.sources.digitraffic.connected, false, 'nessun CONNACK');
    assert.equal(st.sources.digitraffic.active, false, 'la semina non rende attiva la fonte');
    assert.deepEqual({ ...st.sources.digitraffic.seed, at: 0, ms: 0 }, { at: 0, locations: 1, vessels: 1, ms: 0, error: null });
    assert.equal(st.vessels, 1, 'i metadati di una nave senza posizione restano fuori');
    const from = Number(new URLSearchParams(rest.reqs.find(r => r.url.includes('locations')).url.split('?')[1]).get('from'));
    assert.ok(Math.abs(from - (t - 30 * 60_000)) < 5000, 'posizioni degli ultimi 30 min');
    for (const r of rest.reqs) {
      assert.match(r.headers['digitraffic-user'], /^BoatRadar\//);
      assert.match(r.headers['accept-encoding'], /gzip/);
    }
  } finally { await s.stop(); await broker.close(); await rest.close(); }
});

test('server: semina in errore → seed.error, il server resta su', async () => {
  const broker = await startBroker();
  const rest = await fakeRest(() => ({ status: 503 }));
  const s = await startServer(dtEnv(broker, { DIGITRAFFIC_URL: rest.url, DIGITRAFFIC_SEED: '1' }));
  try {
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.digitraffic.seed?.error, 'errore della semina');
    assert.match(st.sources.digitraffic.seed.error, /503/);
    await waitFor(async () => (await s.getJson('/api/status')).sources.digitraffic.state === 'connected', 'collegata');
  } finally { await s.stop(); await broker.close(); await rest.close(); }
});

// tre fonti con lo stesso MMSI: una voce, vince la più recente oltre il margine, doppioni contati per fonte, salute solo di
// aisstream, copertura una volta per fix accettato
test('server: aisstream + Open Waters + Digitraffic sullo stesso MMSI', async () => {
  const MMSI = 230000009;
  let feats = [];
  const ow = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ type: 'FeatureCollection', features: feats }));
  });
  await new Promise(r => ow.listen(0, '127.0.0.1', r));
  const broker = await startBroker();
  const s = await startServer(dtEnv(broker, { AIS_SOURCES: 'aisstream,openwaters,digitraffic',
    OPENWATERS_URL: `http://127.0.0.1:${ow.address().port}`, OPENWATERS_CELL_MS: '300', SOURCE_MARGIN_MS: '2000' }));
  try {
    await waitFor(() => broker.ready().length === 1, 'sottoscrizione');
    s.socket.send(JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI, ShipName: 'TRIPLA' },
      Message: { PositionReport: { Latitude: 60.1, Longitude: 21, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } }));
    await waitFor(async () => (await s.getJson(`/api/locations?include=${MMSI}`)).features.length === 1, 'nave da aisstream');
    const tAis = Date.now();
    // Digitraffic e Open Waters con lo stesso rapporto entro il margine: doppioni
    broker.publish(`vessels-v2/${MMSI}/location`, loc(21, tAis + 500));
    feats = [{ type: 'Feature', id: MMSI, geometry: { type: 'Point', coordinates: [21, 60.1] }, properties: { mmsi: MMSI,
      kind: 'vessel', sog: 10, cog: 90, nav_status: 0, seen: new Date(tAis + 800).toISOString(), msg_type: 'PositionReport' } }];
    await s.getJson('/api/locations?bbox=20.5,59.9,21.5,60.3');
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.openwaters.dup >= 1
      && st.sources.digitraffic.dup === 1, 'doppioni', 6000);
    feats = [];
    // Digitraffic oltre il margine: vince
    await sleep(3100);
    broker.publish(`vessels-v2/${MMSI}/location`, loc(21.002, tAis + 3000));
    let f;
    await waitFor(async () => (f = (await s.getJson(`/api/locations?include=${MMSI}`)).features[0]).properties.src === 'dt', 'vince Digitraffic');
    assert.equal(f.geometry.coordinates[0], 21.002);
    st = await s.getJson('/api/status');
    assert.equal(st.vessels, 1, 'una sola voce per MMSI');
    assert.equal(st.sources.digitraffic.accepted, 1);
    assert.equal(st.sources.openwaters.accepted, 0);
    assert.equal(st.health.thisMin + st.health.lastMin, 1, 'salute solo del messaggio di aisstream');
    const cov = await s.getJson('/api/coverage?bbox=20.5,59.9,21.5,60.3&step=0.25');
    assert.equal(cov.rows.reduce((n, r) => n + r[2], 0), 2, 'copertura: il fix di aisstream e quello di Digitraffic, non i doppioni');
  } finally { await s.stop(); await broker.close(); await new Promise(r => ow.close(r)); }
});

test('server: dopo un buco oltre DIGITRAFFIC_GAP_MS una nuova semina, con i metadati cambiati da prima del buco (from)', async () => {
  const broker = await startBroker();
  const rest = await fakeRest(url => (url.includes('locations') ? { type: 'FeatureCollection', features: [] } : []));
  const s = await startServer(dtEnv(broker, { DIGITRAFFIC_URL: rest.url, DIGITRAFFIC_SEED: '1', DIGITRAFFIC_GAP_MS: '300',
    DIGITRAFFIC_MAX_PER_MIN: '100' }));
  try {
    await waitFor(() => broker.ready().length === 1 && rest.reqs.length === 2, 'semina all\'avvio');
    assert.equal(rest.reqs.find(r => r.url.includes('vessels')).url, '/api/ais/v1/vessels', 'la prima senza from');
    broker.publish('vessels-v2/230000006/location', loc(21, Date.now()));
    await waitFor(async () => (await s.getJson('/api/status')).sources.digitraffic.lastDataAt, 'dato');
    const last = (await s.getJson('/api/status')).sources.digitraffic.lastDataAt;
    await broker.close();
    await sleep(600);
    await broker.restart();
    await waitFor(() => rest.reqs.length === 4, 'seconda semina dopo il buco', 8000);
    const v = rest.reqs.slice(2).find(r => r.url.includes('vessels')).url;
    assert.equal(Number(new URLSearchParams(v.split('?')[1]).get('from')), last - 60_000);
  } finally { await s.stop(); await broker.close(); await rest.close(); }
});

// --- revisione: connessione, controlli e arresto (fonte creata da sola, senza server.js) ---------------------------------
const { spawn } = require('node:child_process');
const path = require('node:path');
function source(url, extra = {}, emitted = []) {
  return dt.create({ env: { DIGITRAFFIC_MQTT_URL: url, DIGITRAFFIC_SEED: '0', DIGITRAFFIC_RETRY_MS: '100',
    DIGITRAFFIC_MAX_PER_MIN: '100', ...extra }, emit: (m, meta) => { emitted.push([m, meta]); return 'ok'; }, changed() {},
  userAgent: 'BoatRadar/1.0 (x)' });
}
const st = s => s.stats(Date.now());

test('revisione: SUBACK rifiutato → chiusa e riprovata, mai «collegata»; SUBACK mancante → chiusa dopo DIGITRAFFIC_CONNACK_MS', async () => {
  let b = await startBroker({ suback: [0x80, 0, 0] });
  let s = source(b.url);
  try {
    s.start();
    await waitFor(() => b.conns.length >= 2, 'nuovo tentativo dopo il SUBACK rifiutato');
    assert.equal(st(s).connected, false);
    assert.equal(st(s).subscribed, false);
    assert.match(st(s).error, /sottoscrizione rifiutata/);
    assert.equal(st(s).reconnects, 0, 'mai collegata');
  } finally { s.stop(); await b.close(); }
  b = await startBroker({ suback: false });
  s = source(b.url, { DIGITRAFFIC_CONNACK_MS: '300' });
  try {
    s.start();
    await waitFor(() => b.conns.length >= 2, 'nuovo tentativo senza SUBACK', 4000);
    assert.match(st(s).closeReason, /nessuna risposta alla sottoscrizione/);
    assert.equal(st(s).connected, false);
  } finally { s.stop(); await b.close(); }
});

test('revisione: CONNACK mancante, PINGRESP mancante e silenzio senza PUBLISH chiudono la connessione', async () => {
  let b = await startBroker({ connack: null });
  let s = source(b.url, { DIGITRAFFIC_CONNACK_MS: '300' });
  try {
    s.start();
    await waitFor(() => b.conns.length >= 2, 'nuovo tentativo senza CONNACK', 4000);
    assert.match(st(s).closeReason, /nessuna risposta alla connessione MQTT/);
  } finally { s.stop(); await b.close(); }
  b = await startBroker();
  s = source(b.url, { DIGITRAFFIC_PING_MS: '300' });
  try {
    s.start();
    await waitFor(() => b.ready().length === 1, 'collegata');
    b.conns[0].mutePing = true;
    await waitFor(() => b.conns.length >= 2, 'nuovo tentativo senza PINGRESP', 4000);
    assert.ok(b.conns[0].pingreqs >= 1);
    assert.match(st(s).closeReason || '', /ping/);
  } finally { s.stop(); await b.close(); }
  // i PINGRESP arrivano ma nessun PUBLISH: chiusa dopo DIGITRAFFIC_SILENCE_MS
  b = await startBroker();
  s = source(b.url, { DIGITRAFFIC_PING_MS: '100', DIGITRAFFIC_SILENCE_MS: '600' });
  try {
    s.start();
    await waitFor(() => b.ready().length === 1, 'collegata');
    await waitFor(() => b.conns.length >= 2, 'nuovo tentativo dopo il silenzio', 4000);
    assert.ok(b.conns[0].pingreqs >= 2, 'i ping hanno risposto');
    assert.match(st(s).closeReason || '', /nessun dato/);
  } finally { s.stop(); await b.close(); }
});

test('revisione: attese 300 → 600 → 1200 ms senza dati, di nuovo 300 dopo un PUBLISH vero', async () => {
  const b = await startBroker();
  const s = source(b.url, { DIGITRAFFIC_RETRY_MS: '300' });
  const delays = [];
  const closeOnce = async () => {
    await waitFor(() => b.ready().length === 1, 'collegata');
    const n = b.conns.length;
    b.ready()[0].ws.terminate();
    await waitFor(() => st(s).nextRetryAt != null && !st(s).connected, 'chiusa');
    delays.push(st(s).nextRetryAt - Date.now());
    await waitFor(() => b.conns.length === n + 1, 'riconnessa', 5000);
  };
  try {
    s.start();
    await closeOnce(); await closeOnce(); await closeOnce();
    await waitFor(() => b.ready().length === 1, 'collegata');
    b.publish('vessels-v2/230000011/location', loc(21, Date.now()));
    await waitFor(() => st(s).lastDataAt != null, 'dato');
    await closeOnce();
    const [d1, d2, d3, d4] = delays;
    assert.ok(d1 <= 300 && d1 > 150, `prima ${d1}`);
    assert.ok(d2 > 450 && d2 <= 600, `seconda ${d2}`);
    assert.ok(d3 > 1050 && d3 <= 1200, `terza ${d3}`);
    assert.ok(d4 <= 300 && d4 > 150, `dopo un PUBLISH ${d4}`);
  } finally { s.stop(); await b.close(); }
});

test('revisione: 429 all\'apertura → «paused» per almeno 1 min; stop() manda DISCONNECT e il processo esce da solo', async () => {
  let hits = 0;
  const srv = http.createServer((q, r) => { r.writeHead(429); r.end(); });
  srv.on('upgrade', (req, sock) => { hits++; sock.end('HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\n\r\n'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const s = source(`ws://127.0.0.1:${srv.address().port}/mqtt`);
  try {
    s.start();
    await waitFor(() => st(s).state === 'paused', 'in pausa');
    await sleep(500);
    assert.equal(hits, 1, 'nessun altro tentativo');
    assert.ok(st(s).nextRetryAt - Date.now() > 55_000);
    assert.match(st(s).error, /429/);
  } finally { s.stop(); await new Promise(r => srv.close(r)); }
  // arresto: un processo che si collega e chiama stop() deve uscire da solo (nessun timer o socket rimasto)
  const b = await startBroker();
  try {
    const code = `const s = require(${JSON.stringify(path.join(__dirname, '..', 'sources', 'digitraffic'))}).create({ env: {
      DIGITRAFFIC_MQTT_URL: ${JSON.stringify(b.url)}, DIGITRAFFIC_SEED: '0' }, emit: () => 'ok', changed() {}, userAgent: 'BoatRadar/1.0' });
      s.start(); const t = setInterval(() => { if (s.stats(Date.now()).connected) { clearInterval(t); s.stop();
      console.log(s.stats(Date.now()).state); } }, 20);`;
    const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    const exit = await Promise.race([new Promise(r => child.once('exit', r)), sleep(5000).then(() => 'appeso')]);
    if (exit === 'appeso') child.kill();
    assert.equal(exit, 0, 'il processo esce da solo dopo stop()');
    assert.equal(out.trim().split('\n').pop(), 'off');
    await waitFor(() => b.conns[0]?.disconnected === true, 'DISCONNECT al broker');
  } finally { await b.close(); }
});

test('revisione: metadati con l\'ora della fonte; più vecchi di quelli in memoria aggiungono solo i campi mancanti; delta', async () => {
  const broker = await startBroker();
  const s = await startServer(dtEnv(broker));
  try {
    await waitFor(() => broker.ready().length === 1, 'sottoscrizione');
    // aisstream: dati statici adesso
    s.socket.send(JSON.stringify({ MessageType: 'ShipStaticData', MetaData: { MMSI: 230000020, ShipName: 'DA AIS' },
      Message: { ShipStaticData: { Name: 'DA AIS', Type: 70, Destination: 'FIHEL', Dimension: { A: 50, B: 10, C: 5, D: 5 } } } }));
    await waitFor(async () => (await s.getJson('/api/vessel?mmsi=230000020'))?.name === 'DA AIS', 'statici di aisstream');
    const t = Date.now();
    // Digitraffic di un'ora fa: niente sovrascritto, solo il nominativo che mancava
    broker.publish('vessels-v2/230000020/metadata', { timestamp: t - 3600e3, name: 'VECCHIO', destination: 'FITKU', callSign: 'OH9', type: 80 });
    await waitFor(async () => (await s.getJson('/api/vessel?mmsi=230000020'))?.callSign === 'OH9', 'campo mancante');
    let v = await s.getJson('/api/vessel?mmsi=230000020');
    assert.equal(v.name, 'DA AIS'); assert.equal(v.destination, 'FIHEL'); assert.equal(v.shipType, 70);
    assert.ok(v.staticTs >= t - 5000, 'staticTs di aisstream');
    // Digitraffic più recente: vince, staticTs = ora della fonte
    await sleep(20);
    const t2 = Date.now() - 5;
    broker.publish('vessels-v2/230000020/metadata', { timestamp: t2, name: 'NUOVO', destination: 'FITKU' });
    await waitFor(async () => (await s.getJson('/api/vessel?mmsi=230000020'))?.name === 'NUOVO', 'metadati più recenti');
    v = await s.getJson('/api/vessel?mmsi=230000020');
    assert.equal(v.destination, 'FITKU');
    assert.equal(v.staticTs, t2);
    // nave in mappa: un metadato con l'ora nel passato (ma più nuovo dei suoi dati) arriva nel delta
    const BOX = 'bbox=20,59,22,61';
    broker.publish('vessels-v2/230000021/location', loc(21, Date.now() - 1000));
    await waitFor(async () => (await s.getJson(`/api/locations?include=230000021`)).features.length === 1, 'nave');
    const full = await s.getJson(`/api/locations?${BOX}&fmt=2`);
    await sleep(20);
    broker.publish('vessels-v2/230000021/metadata', { timestamp: Date.now() - 60_000, name: 'NEL DELTA' });
    await waitFor(async () => (await s.getJson('/api/vessel?mmsi=230000021'))?.name === 'NEL DELTA', 'nome');
    const d = await s.getJson(`/api/locations?${BOX}&fmt=2&since=${full.time}&boot=${full.boot}`);
    assert.equal(d.full, false);
    const row = d.rows.find(r => r[0] === 230000021);
    assert.ok(row, 'la nave nel delta');
    assert.equal(row[d.cols.indexOf('name')], 'NEL DELTA');
  } finally { await s.stop(); await broker.close(); }
});

test('QA: gzip-bomba nella semina → «risposta troppo grande» senza leggere tutto, il server resta su', async () => {
  const broker = await startBroker({ connack: null });
  // gzip di spazi senza fine (fino a 2 GB), senza Content-Length: si ferma solo se il client chiude
  const SPACES = Buffer.alloc(1024 * 1024, 0x20), LIMIT = 2048;
  let raw = 0, closed = false;
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    const gz = zlib.createGzip({ level: 9 });
    gz.pipe(res);
    res.on('close', () => { closed = true; gz.destroy(); });
    const next = () => {
      while (!res.destroyed && raw < LIMIT) { raw++; if (!gz.write(SPACES)) return gz.once('drain', next); }
      if (!res.destroyed) gz.end();
    };
    next();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const s = await startServer(dtEnv(broker, { DIGITRAFFIC_URL: `http://127.0.0.1:${srv.address().port}`, DIGITRAFFIC_SEED: '1',
    DIGITRAFFIC_SEED_MAX_BYTES: String(4 * 1024 * 1024) }));
  try {
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.digitraffic.seed?.error, 'errore della semina', 10000);
    assert.match(st.sources.digitraffic.seed.error, /locations: risposta troppo grande/);
    await waitFor(() => closed, 'connessione chiusa dal server');
    assert.ok(raw < 200, `interrotta presto: ${raw} MB di spazi prodotti (al più 2048)`);
    assert.equal(st.sources.digitraffic.state === undefined, false);
  } finally { await s.stop(); await broker.close(); await new Promise(r => srv.close(r)); }
});
