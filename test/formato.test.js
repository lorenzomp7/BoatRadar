// Lotto C, fase C1 (punto 21): /api/locations con fmt=2 (corpo compatto di encodeLocations, chiave della cache separata,
// time = ora della voce in cache, stato del server nella risposta) e intestazione X-Server-Time su ogni risposta di
// /api/locations, leggibile da Pages (Access-Control-Expose-Headers). Senza fmt il GeoJSON resta com'era.
// Avvia un server.js tutto suo con LOCATIONS_CACHE_MS=0 (una voce si riusa solo a dati fermi). Esegui con: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { startServer, waitFor } = require('./helpers');
const AL = require('../public/ais-logic');

let srv;
after(async () => { await srv?.stop(); });

const GZ = { 'Accept-Encoding': 'gzip' };
async function sendAll(...msgs) {
  const start = (await srv.getJson('/api/status')).messages;
  for (const m of msgs) srv.socket.send(JSON.stringify(m));
  await waitFor(async () => (await srv.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
}
const body = res => JSON.parse((res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(res.body) : res.body).toString('utf8'));
const pos = (mmsi, lat, lon, extra = {}) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'FORMATO ' + mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: 7.5, Cog: 45.2, TrueHeading: 44, RateOfTurn: 3,
    NavigationalStatus: 0, ...extra } } });
const stat = (mmsi, dim) => ({ MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi },
  Message: { ShipStaticData: { Name: 'FORMATO ' + mmsi, Type: 70, Dimension: dim } } });

const A = 247910001, B = 247910002;
const ZONE = '/api/locations?bbox=139,-41,141,-39';

before(async () => {
  srv = await startServer({ LOCATIONS_CACHE_MS: '0' });
  await sendAll(pos(A, -40.123456789, 140.987654321), stat(A, { A: 100, B: 20, C: 10, D: 8 }),
    pos(B, -40.5, 140.5, { TrueHeading: 511, RateOfTurn: -128 }));
});

test('fmt=2: corpo compatto con le stesse navi del GeoJSON, time, boot, status', async () => {
  const t0 = Date.now();
  const res = await srv.get(ZONE + '&fmt=2', GZ);
  const t1 = Date.now();
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-encoding'], 'gzip');
  const b = body(res);
  assert.equal(b.fmt, 2);
  assert.equal(b.full, true);
  assert.ok(b.time >= t0 - 5 && b.time <= t1 + 5, 'time = ora del server della risposta');
  assert.match(b.boot, /^[0-9a-z]+-[0-9a-z]+$/, 'boot: identità del processo');
  assert.equal(b.filter, '');
  assert.equal(b.total, 2);
  assert.equal(b.sampled, false);
  assert.deepEqual(b.cols, AL.LOC_COLS);
  const st = await srv.getJson('/api/status');
  assert.deepEqual(Object.keys(b.status).sort(), ['compression', 'connected', 'credits', 'error', 'hasKey', 'limits', 'sources', 'sourcesIdle', 'stream', 'streamEveryMs', 'vessels']);
  assert.equal(b.status.hasKey, true);
  assert.deepEqual(b.status.sources, ['aisstream'], 'gruppo 6: fonti attive');
  assert.deepEqual([b.status.credits, b.status.sourcesIdle], [['aisstream'], false]);
  assert.equal(b.status.connected, true);
  assert.equal(b.status.vessels, st.vessels);
  assert.deepEqual(b.status.limits, st.limits);
  assert.equal('serverTime' in b.status, false, 'mai serverTime nel corpo (può venire dalla cache)');
  // stesse navi e stesse properties del GeoJSON, a parte l'arrotondamento a 5 decimali
  const geo = await srv.getJson(ZONE);
  const d = AL.decodeLocations(b);
  const byId = list => Object.fromEntries(list.map(f => [f.mmsi, f]));
  const g = byId(geo.features), c = byId(d.features);
  assert.deepEqual(Object.keys(c).sort(), Object.keys(g).sort());
  for (const id of Object.keys(g)) {
    assert.deepEqual(c[id].properties, Object.fromEntries(Object.entries(g[id].properties).filter(([, v]) => v != null)), id);
    assert.deepEqual(c[id].geometry.coordinates, g[id].geometry.coordinates.map(x => Math.round(x * 1e5) / 1e5), id);
  }
  assert.deepEqual(c[A].geometry.coordinates, [140.98765, -40.12346]);
  assert.equal(c[B].properties.heading, undefined, 'prua non disponibile omessa');
  // gruppo 5, lotto A: con due navi la parte fissa (cols con rep e approx, status) pesa quanto le navi; quello che fmt=2
  // promette è la riga di una nave più piccola della sua feature (vista mondo: docs/prestazioni.md, soglia del 70 %)
  const raw = await srv.get(ZONE + '&fmt=2');
  assert.ok(Buffer.byteLength(JSON.stringify(body(raw).rows)) < Buffer.byteLength(JSON.stringify(geo.features)) / 2, 'righe più piccole delle feature');
});

test('fmt=2 (revisione 7): con 20 navi tutto il corpo è più piccolo del GeoJSON, anche con cols, status, rep e approx', async () => {
  const Z = '/api/locations?bbox=129,-41,131,-39';
  const msgs = [];
  for (let i = 0; i < 20; i++) msgs.push(pos(247920000 + i, -40.5 + i * 0.01, 130.1 + i * 0.03));
  await sendAll(...msgs);
  const geo = await srv.get(Z);
  const raw = await srv.get(Z + '&fmt=2');
  assert.equal(body(raw).rows.length, 20);
  assert.ok(raw.body.length < geo.body.length, `corpo fmt=2 ${raw.body.length} B < GeoJSON ${geo.body.length} B`);
});

test('fmt=2: voce della cache separata; al secondo giro hit con la stessa time e X-Server-Time di adesso', async () => {
  const url = '/api/locations?bbox=138,-42,142,-38&fmt=2';
  const a = await srv.get(url, GZ);
  await new Promise(r => setTimeout(r, 30));
  const b = await srv.get(url, GZ);
  assert.equal(a.headers['x-cache'], 'miss');
  assert.equal(b.headers['x-cache'], 'hit');
  assert.equal(body(b).time, body(a).time, 'time = ora della voce in cache, non di adesso');
  const xa = Number(a.headers['x-server-time']), xb = Number(b.headers['x-server-time']);
  assert.ok(Number.isFinite(xa) && xb >= xa + 25, `X-Server-Time all\'invio (${xa} → ${xb})`);
  assert.match(b.headers['access-control-expose-headers'], /X-Cache/);
  assert.match(b.headers['access-control-expose-headers'], /X-Server-Time/);
  // GeoJSON della stessa vista: un'altra voce (miss), poi hit; anche lui con X-Server-Time
  const g1 = await srv.get('/api/locations?bbox=138,-42,142,-38', GZ);
  assert.equal(g1.headers['x-cache'], 'miss', 'fmt=2 e GeoJSON non condividono la voce');
  assert.equal(body(g1).type, 'FeatureCollection');
  assert.ok(Number.isFinite(Number(g1.headers['x-server-time'])));
  assert.equal((await srv.get('/api/locations?bbox=138,-42,142,-38', GZ)).headers['x-cache'], 'hit');
  // fmt diverso da 2 = GeoJSON della stessa voce
  assert.equal((await srv.get('/api/locations?bbox=138,-42,142,-38&fmt=3', GZ)).headers['x-cache'], 'hit');
  // senza gzip lo stesso corpo
  assert.deepEqual(body(await srv.get(url)), body(b));
});

test('include= ha X-Server-Time e resta GeoJSON', async () => {
  const r = await srv.get(`/api/locations?include=${A}&fmt=2`);
  assert.ok(Number.isFinite(Number(r.headers['x-server-time'])));
  assert.match(r.headers['access-control-expose-headers'], /X-Server-Time/);
  const fc = body(r);
  assert.equal(fc.type, 'FeatureCollection');
  assert.deepEqual(fc.features.map(f => f.mmsi), [A]);
});

// Revisione 5, unione con il lotto A: shipFeature scrive le dimensioni A-D (dimBits → unpackDim) solo con { dim }: nella riga
// della vista con dim=1 e sempre in include=
test('dim=1: voce separata con le dimensioni A-D nella riga; include= sempre con dim', async () => {
  const url = '/api/locations?bbox=137,-43,143,-37&fmt=2';
  assert.equal((await srv.get(url, GZ)).headers['x-cache'], 'miss');
  assert.equal((await srv.get(url + '&dim=1', GZ)).headers['x-cache'], 'miss', 'dim=1 è un\'altra voce');
  assert.equal((await srv.get(url + '&dim=1', GZ)).headers['x-cache'], 'hit');
  assert.equal((await srv.get(url + '&dim=0', GZ)).headers['x-cache'], 'hit', 'dim diverso da 1 = senza dimensioni');
  const col = AL.LOC_COLS.indexOf('dim');
  const plain = body(await srv.get(url, GZ)), withDim = body(await srv.get(url + '&dim=1', GZ));
  assert.ok(plain.rows.every(r => r[col] == null), 'senza dim=1 nessuna dimensione');
  const rowA = withDim.rows.find(r => r[0] === A);
  assert.deepEqual(rowA[col], [100, 20, 10, 8], 'dim=1: dimensioni nella riga');
  assert.equal(rowA[AL.LOC_COLS.indexOf('length')], 120, 'length = A + B anche in fmt=2');
  const inc = body(await srv.get(`/api/locations?include=${A}`)).features[0].properties;
  assert.deepEqual(inc.dim, [100, 20, 10, 8], 'include=: shipFeature con { dim: true }');
});

test('status di fmt=2 cambia dopo la chiusura della connessione con aisstream (dataVersion++)', async () => {
  const url = '/api/locations?bbox=136,-44,144,-36&fmt=2';
  assert.equal(body(await srv.get(url, GZ)).status.connected, true);
  assert.equal((await srv.get(url, GZ)).headers['x-cache'], 'hit');
  const reconnected = new Promise(resolve => srv.fakeAis.once('connection', ws => ws.once('message', () => resolve(ws))));
  srv.socket.close();
  await waitFor(async () => (await srv.getJson('/api/status')).connected === false, 'connessione chiusa', 2000);
  const after = await srv.get(url, GZ);
  assert.equal(after.headers['x-cache'], 'miss', 'la chiusura rende vecchia la voce');
  assert.equal(body(after).status.connected, false);
  srv.socket = await reconnected;
});
