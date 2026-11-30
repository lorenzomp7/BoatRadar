// Lotto A (media-4, punto 17): oltre le navi sul vero server.js contro un finto aisstream. Sottoscrizione con i quattro tipi
// in più (AISSTREAM_EXTRA_TYPES), AtoN, stazioni base, aerei SAR e radiofari in /api/objects e mai fra le navi, radiofari
// attivi nella vista fmt=2 (alarms), contatori objects e msgTypes in /api/status. Messaggi di test/fixtures/aisstream-oltre.json.
// Esegui con: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { startServer, waitFor } = require('./helpers');
const AL = require('../public/ais-logic');

const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'aisstream-oltre.json'), 'utf8')).messaggi;
const EXTRA = ['AidsToNavigationReport', 'BaseStationReport', 'StandardSearchAndRescueAircraftReport', 'SafetyBroadcastMessage'];
const BASE_TYPES = ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData', 'StaticDataReport'];
const GZ = { 'Accept-Encoding': 'gzip' };
let srv;
after(async () => { await srv?.stop(); });

async function sendAll(s, msgs) {
  const start = (await s.getJson('/api/status')).messages;
  for (const m of msgs) s.socket.send(JSON.stringify(m));
  await waitFor(async () => (await s.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
}
const getBody = async (s, url) => {
  const res = await s.get(url, GZ);
  return { res, b: JSON.parse((res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(res.body) : res.body).toString('utf8')) };
};
const objects = async (url) => AL.decodeObjects((await getBody(srv, url)).b).objects;

before(async () => {
  srv = await startServer({ OBJECTS_CACHE_MS: '0', LOCATIONS_CACHE_MS: '0' });
  await sendAll(srv, FIX);
  // una nave vera vicino al SART attivo, per vedere che la vista resta delle navi
  await sendAll(srv, [{ MessageType: 'PositionReport', MetaData: { MMSI: 247123450, ShipName: 'LAGUNA PRIMA' },
    Message: { PositionReport: { Latitude: 45.43, Longitude: 12.33, Sog: 10, Cog: 90, NavigationalStatus: 0 } } }]);
});

test('punto 17: sottoscrizione con i quattro tipi in più, senza AddressedSafetyMessage, una sola connessione', () => {
  assert.deepEqual(srv.subscription.FilterMessageTypes, [...BASE_TYPES, ...EXTRA]);
  assert.ok(!srv.subscription.FilterMessageTypes.includes('AddressedSafetyMessage'));
  assert.equal(srv.fakeAis.clients.size, 1);
});

test('punto 17: AtoN in /api/objects con kind aton, nome, tipo e virtual; mai fra le navi', async () => {
  const list = await objects('/api/objects?bbox=12,45,13,46&kinds=aton');
  const boa = list.find(o => o.mmsi === 992471001), virt = list.find(o => o.mmsi === 992471002);
  assert.equal(boa.kind, 'aton');
  assert.equal(boa.name, 'BOA PROVA');
  assert.equal(boa.sub, 24);
  assert.equal(boa.virtual, false);
  assert.deepEqual([boa.lon, boa.lat], [12.34, 45.42]);
  assert.equal(virt.virtual, true);
  const fc = await srv.getJson('/api/locations');
  const ids = fc.features.map(f => f.mmsi);
  for (const m of [992471001, 992471002, 2470001, 111247001, 970247001, 970247002]) assert.ok(!ids.includes(m), `${m} non è una nave`);
  assert.deepEqual(ids, [247123450]);
  assert.deepEqual((await srv.getJson('/api/search?q=BOA')), []);
  assert.deepEqual((await srv.getJson('/api/search?q=SART')), []);
  assert.equal((await srv.getJson('/api/status')).vessels, 1);
  assert.equal((await srv.getJson('/api/vessel?mmsi=992471001')), null, 'nessuna voce in vessels');
});

test('punto 17: stazione base, aereo con quota e rotta, radiofari con stato; kinds, limit, bbox', async () => {
  const all = await objects('/api/objects?kinds=aton,base,air,beacon');
  const by = m => all.find(o => o.mmsi === m);
  assert.equal(by(2470001).kind, 'base');
  assert.deepEqual([by(111247001).kind, by(111247001).alt, by(111247001).sog, by(111247001).cog], ['air', 1200, 120, 45]);
  assert.deepEqual([by(970247001).kind, by(970247001).sub, by(970247001).state], ['beacon', 'sart', 'active']);
  assert.deepEqual([by(970247002).state, by(970247002).text], ['test', 'SART TEST']);
  assert.equal(all.length, 6);
  assert.equal((await objects('/api/objects?kinds=base')).length, 1);
  assert.equal((await objects('/api/objects')).length, 0, 'senza kinds nessuna riga');
  assert.equal((await objects('/api/objects?kinds=zzz,nave')).length, 0, 'kinds sconosciuti ignorati');
  const lim = (await getBody(srv, '/api/objects?kinds=aton,base,air,beacon&limit=2')).b;
  assert.equal(lim.rows.length, 2);
  assert.equal(lim.total, 6);
  assert.equal((await getBody(srv, '/api/objects?kinds=aton&limit=0')).b.rows.length, 2, 'limit non valido = default');
  assert.equal((await objects('/api/objects?bbox=8,44,10,45&kinds=aton,base,air,beacon')).length, 3, 'Genova e l\'aereo');
});

test('punto 17: /api/objects con gzip, X-Server-Time e X-Cache; con la cache la seconda richiesta è un hit', async () => {
  const { res } = await getBody(srv, '/api/objects?kinds=aton,base,air,beacon');
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.ok(Number.isFinite(Number(res.headers['x-server-time'])));
  assert.match(res.headers['access-control-expose-headers'], /X-Server-Time/);
  assert.equal(res.headers['x-cache'], 'miss');
  const c = await startServer({});
  try {
    await sendAll(c, FIX.slice(0, 1));
    const a = (await c.get('/api/objects?kinds=aton&bbox=12,45,13,46', GZ)).headers['x-cache'];
    const b = (await c.get('/api/objects?bbox=12,45,13,46&kinds=aton', GZ)).headers['x-cache'];
    assert.deepEqual([a, b], ['miss', 'hit']);
    assert.equal((await c.get('/api/objects?kinds=aton,base&bbox=12,45,13,46', GZ)).headers['x-cache'], 'miss', 'kinds nella chiave');
    assert.equal((await c.get('/api/objects?kinds=base,aton&bbox=12,45,13,46', GZ)).headers['x-cache'], 'hit', 'kinds ordinati');
  } finally { await c.stop(); }
});

test('punto 17: radiofaro attivo in alarms della vista fmt=2 che lo contiene, non di un\'altra né del GeoJSON', async () => {
  const venezia = (await getBody(srv, '/api/locations?bbox=12,45,13,46&fmt=2')).b;
  const d = AL.decodeLocations(venezia);
  assert.deepEqual(d.alarms.map(a => [a.mmsi, a.sub, a.state, a.name]), [[970247001, 'sart', 'active', 'SART ACTIVE']]);
  assert.deepEqual(d.features.map(f => f.mmsi), [247123450]);
  const genova = (await getBody(srv, '/api/locations?bbox=8,44,10,45&fmt=2')).b;
  assert.equal('alarms' in genova, false, 'SART in prova: nessun allarme');
  assert.equal('alarms' in (await srv.getJson('/api/locations?bbox=12,45,13,46')), false, 'GeoJSON: mai');
  // delta (fase C2): anche lì
  const delta = (await getBody(srv, `/api/locations?bbox=12,45,13,46&fmt=2&since=${venezia.time}&boot=${venezia.boot}`)).b;
  assert.equal(delta.full, false);
  assert.deepEqual(AL.decodeLocations(delta).alarms.map(a => a.mmsi), [970247001]);
});

test('punto 17: «SART ACTIVE» da un radiofaro in prova → allarme solo quando non dichiara più la prova', async () => {
  const s = await startServer({ LOCATIONS_CACHE_MS: '0' });
  try {
    await sendAll(s, FIX);
    const view = async () => AL.decodeLocations((await getBody(s, '/api/locations?bbox=8,44,10,45&fmt=2')).b).alarms.map(a => a.mmsi);
    assert.deepEqual(await view(), []);
    const msg = { MessageType: 'SafetyBroadcastMessage', MetaData: { MMSI: 970247002 }, Message: { SafetyBroadcastMessage: { Text: 'SART ACTIVE', UserID: 970247002 } } };
    await sendAll(s, [msg]);
    // il radiofaro dichiara ancora 15 (prova): lo stato dichiarato vince sul testo
    assert.deepEqual(await view(), []);
    await sendAll(s, [{ MessageType: 'PositionReport', MetaData: { MMSI: 970247002 }, Message: { PositionReport: { Latitude: 44.4,
      Longitude: 8.93, Sog: 0, Cog: 360, NavigationalStatus: 0 } } }]);
    assert.deepEqual(await view(), [970247002], 'stato 0 e testo «SART ACTIVE» recente → attivo');
    const st = await s.getJson('/api/status');
    assert.equal(st.objects.texts, 1);
  } finally { await s.stop(); }
});

test('punto 17: AISSTREAM_EXTRA_TYPES vuoto → sottoscrizione come prima; solo tipi noti fra i quattro', async () => {
  const none = await startServer({ AISSTREAM_EXTRA_TYPES: '' });
  try { assert.deepEqual(none.subscription.FilterMessageTypes, BASE_TYPES); } finally { await none.stop(); }
  const some = await startServer({ AISSTREAM_EXTRA_TYPES: ' AidsToNavigationReport ,AddressedSafetyMessage,boh,SafetyBroadcastMessage' });
  try {
    assert.deepEqual(some.subscription.FilterMessageTypes, [...BASE_TYPES, 'AidsToNavigationReport', 'SafetyBroadcastMessage']);
  } finally { await some.stop(); }
});

test('punto 17: objects e msgTypes in /api/status, solo numeri; i tipi sconosciuti in other', async () => {
  await sendAll(srv, [{ MessageType: 'Interrogation', MetaData: { MMSI: 247000001 }, Message: { Interrogation: {} } },
    { MessageType: 'NomeInventato', MetaData: { MMSI: 247000001 }, Message: {} }]);
  const st = await srv.getJson('/api/status');
  assert.deepEqual(st.objects, { aton: 2, base: 1, air: 1, beacon: 2, texts: 1, evicted: 0 });
  assert.equal(st.msgTypes.AidsToNavigationReport, 2);
  assert.equal(st.msgTypes.BaseStationReport, 1);
  assert.equal(st.msgTypes.StandardSearchAndRescueAircraftReport, 1);
  assert.equal(st.msgTypes.SafetyBroadcastMessage, 1);
  assert.equal(st.msgTypes.PositionReport, 3);
  assert.equal(st.msgTypes.Interrogation, 1);
  assert.equal(st.msgTypes.other, 1);
  for (const v of Object.values(st.msgTypes)) assert.equal(typeof v, 'number');
  assert.ok(Object.keys(st.msgTypes).length <= 26, 'mai chiavi arbitrarie');
});

// --- Punto 19: copertura -----------------------------------------------------------------------------------------------
test('punto 19: /api/coverage con i messaggi di posizione per cella (navi e radiofari, non AtoN né stazioni) e la stazione base', async () => {
  const { res, b } = await getBody(srv, '/api/coverage?bbox=8,44,13,46&step=0.25');
  assert.equal(res.status, 200);
  assert.ok(Number.isFinite(Number(res.headers['x-server-time'])));
  assert.match(res.headers['x-cache'], /^(hit|miss)$/);
  const d = AL.decodeCoverage(b);
  assert.equal(d.step, 0.25);
  assert.deepEqual(b.cols, ['lon', 'lat', 'n', 'h']);
  const at = (lon, lat) => d.cells.find(c => c.lon === lon && c.lat === lat);
  assert.equal(at(12.25, 45.25).n, 2, 'Venezia: LAGUNA PRIMA e il SART attivo');
  assert.equal(at(8.75, 44.25).n, 1, 'Genova: il SART in prova (la stazione base non conta)');
  assert.equal(d.cells.length, 2);
  assert.deepEqual(d.stations.map(s => [s.mmsi, s.lon, s.lat]), [[2470001, 8.92, 44.41]]);
  const big = AL.decodeCoverage((await getBody(srv, '/api/coverage?bbox=8,44,13,46&step=4')).b);
  assert.equal(big.step, 4);
  assert.deepEqual(big.cells.map(c => [c.lon, c.lat, c.n]).sort((x, y) => x[0] - y[0]), [[8, 42, 1], [12, 42, 2]]);
  const lim = AL.decodeCoverage((await getBody(srv, '/api/coverage?bbox=8,44,13,46&step=0.25&limit=1')).b);
  assert.notEqual(lim.step, 0.25, 'oltre limit il passo più grosso');
  assert.equal((await srv.getJson('/api/status')).coverage.cells, 2);
});

test('punto 19: cov nella vista fmt=2 (messaggi nel riquadro chiesto), mai nel GeoJSON', async () => {
  const b = (await getBody(srv, '/api/locations?bbox=12,45,13,46&fmt=2')).b;
  assert.deepEqual(AL.decodeLocations(b).cov, { h: null, n: 2 }, 'prima ora dopo l\'avvio: h non noto');
  assert.equal('cov' in (await srv.getJson('/api/locations?bbox=12,45,13,46')), false);
  const delta = (await getBody(srv, `/api/locations?bbox=12,45,13,46&fmt=2&since=${b.time}&boot=${b.boot}`)).b;
  assert.deepEqual(delta.cov, { h: null, n: 2 });
});

test('punto 19: COVERAGE_MAX_CELLS=0 → /api/coverage 404 e niente cov', async () => {
  const s = await startServer({ COVERAGE_MAX_CELLS: '0', LOCATIONS_CACHE_MS: '0' });
  try {
    await sendAll(s, FIX);
    assert.equal((await s.get('/api/coverage?bbox=8,44,13,46')).status, 404);
    assert.equal('cov' in (await getBody(s, '/api/locations?bbox=12,45,13,46&fmt=2')).b, false);
    assert.equal((await s.getJson('/api/status')).coverage, null);
  } finally { await s.stop(); }
});
