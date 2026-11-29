// Lotto C, fase C2 (punti 21 e 66): /api/locations?fmt=2&since=…&boot=… restituisce solo le navi cambiate da since nella
// vista (rows) e quelle da togliere (removed: uscite, scadute, tolte dalla pulizia), fuori dalla cache; una risposta
// completa (in cache) se boot è di un altro avvio, since è troppo vecchio (DELTA_MAX_MS), nel futuro o non valido, o se la
// vista sarebbe un campione. Avvia un server.js tutto suo con limiti corti (STALE_MOVING_MS 1500 ms, pulizia ogni 200 ms,
// DELTA_MAX_MS 3000 ms). Esegui con: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { startServer, waitFor } = require('./helpers');
const AL = require('../public/ais-logic');

let srv;
after(async () => { await srv?.stop(); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GZ = { 'Accept-Encoding': 'gzip' };
async function sendAll(...msgs) {
  const start = (await srv.getJson('/api/status')).messages;
  for (const m of msgs) srv.socket.send(JSON.stringify(m));
  await waitFor(async () => (await srv.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
}
const get = async url => {
  const res = await srv.get(url, GZ);
  const b = JSON.parse((res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(res.body) : res.body).toString('utf8'));
  return { res, b, d: AL.decodeLocations(b) };
};
// navi ferme (conservate 6 h) e una in moto (1,5 s)
const still = (mmsi, lat, lon) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'DELTA ' + mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: 0, Cog: 0, TrueHeading: 10, NavigationalStatus: 5 } } });
const moving = (mmsi, lat, lon) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'DELTA ' + mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } });
const ids = d => d.features.map(f => f.mmsi).sort((a, b) => a - b);

// zona: 150..150.2, -20..-19.8 (il server la arrotonda verso l'esterno a passi di 1/32°: fino a 150,21875)
const BOX = 'bbox=150,-20,150.2,-19.8';
const S1 = 247920001, S2 = 247920002, S3 = 247920003, M = 247920009, M2 = 247920010;
before(async () => {
  srv = await startServer({ STALE_MOVING_MS: '1500', POSITIONS_CLEANUP_MS: '200', DELTA_MAX_MS: '3000', LOCATIONS_CACHE_MS: '0' });
  await sendAll(still(S1, -19.9, 150.05), still(S2, -19.9, 150.1), still(S3, -19.9, 150.15));
});
async function full() {
  const r = await get(`/api/locations?${BOX}&fmt=2`);
  assert.equal(r.d.full, true);
  return r.b;
}
const deltaUrl = (b, extra = '') => `/api/locations?${BOX}&fmt=2&since=${b.time}&boot=${b.boot}${extra}`;

test('delta: solo la nave cambiata, time = adesso, fuori dalla cache', async () => {
  const f = await full();
  assert.deepEqual(f.rows.map(r => r[0]).sort(), [S1, S2, S3]);
  await sleep(5);
  await sendAll(still(S2, -19.9, 150.1));   // nuovo messaggio della stessa nave
  const t0 = Date.now();
  const { res, b, d } = await get(deltaUrl(f));
  assert.equal(res.headers['x-cache'], 'delta');
  assert.ok(Number.isFinite(Number(res.headers['x-server-time'])));
  assert.equal(b.fmt, 2);
  assert.equal(d.full, false);
  assert.equal(b.since, f.time);
  assert.ok(d.time >= t0, 'time del delta = ora della risposta, per il since successivo');
  assert.equal(d.boot, f.boot);
  assert.deepEqual(ids(d), [S2]);
  assert.deepEqual(d.removed, []);
  assert.equal(d.total, 3, 'total = navi nella vista');
  assert.equal(d.sampled, false);
  assert.equal(b.status.connected, true, 'anche il delta porta lo stato');
  // niente di nuovo: delta vuoto
  const again = await get(deltaUrl(b));
  assert.deepEqual(ids(again.d), []);
  assert.deepEqual(again.d.removed, []);
});

test('delta: nave uscita dalla vista (nel riquadro esterno) → removed; nave nuova → rows', async () => {
  await sendAll(moving(M, -19.9, 150.215));
  const f = await full();
  assert.ok(f.rows.some(r => r[0] === M));
  await sendAll(moving(M, -19.9, 150.222));   // 730 m più a est: fuori dal riquadro, dentro quello esterno
  const { d, b } = await get(deltaUrl(f));
  assert.deepEqual(ids(d), []);
  assert.deepEqual(d.removed, [M]);
  for (const id of ids(d)) assert.equal(d.removed.includes(id), false, 'mai in entrambi');
  // rientra
  await sendAll(moving(M, -19.9, 150.215));
  const back = await get(deltaUrl(b));
  assert.deepEqual(ids(back.d), [M]);
  assert.deepEqual(back.d.removed, []);
});

test('delta: nave scaduta fra since e now (già tolta dalla pulizia) → removed', async () => {
  await sendAll(moving(M2, -19.9, 150.12));
  const f = await full();
  assert.ok(f.rows.some(r => r[0] === M2));
  // scade dopo 1,5 s; la pulizia (ogni 200 ms) la toglie dalla memoria e la scrive nel registro delle tolte
  await waitFor(async () => !(await srv.getJson(`/api/locations?${BOX}`)).features.some(x => x.mmsi === M2), 'scaduta', 3000);
  await sleep(300);
  const { d } = await get(deltaUrl(f));
  assert.ok(d.removed.includes(M2), `removed: ${d.removed}`);   // (anche M del test di prima, scaduta nel frattempo)
  assert.deepEqual(ids(d), []);
});

test('since di un altro avvio, troppo vecchio, nel futuro o non valido → risposta completa (in cache)', async () => {
  const f = await full();
  for (const [why, url] of [
    ['boot diverso', `/api/locations?${BOX}&fmt=2&since=${f.time}&boot=altro-avvio`],
    ['senza boot', `/api/locations?${BOX}&fmt=2&since=${f.time}`],
    ['nel futuro', `/api/locations?${BOX}&fmt=2&since=${Date.now() + 60000}&boot=${f.boot}`],
    ['non numerico', `/api/locations?${BOX}&fmt=2&since=ieri&boot=${f.boot}`],
    ['GeoJSON', `/api/locations?${BOX}&since=${f.time}&boot=${f.boot}`],
  ]) {
    const { res, b, d } = await get(url);
    assert.notEqual(res.headers['x-cache'], 'delta', why);
    assert.equal(d.full, true, why);
    if (why !== 'GeoJSON') assert.equal(b.time, f.time, `${why}: la voce in cache`);
  }
  await sleep(3100);   // oltre DELTA_MAX_MS
  const old = await get(deltaUrl(f));
  assert.equal(old.d.full, true, 'since troppo vecchio');
});

test('vista che sarebbe un campione (oltre limit) → risposta completa', async () => {
  const f = (await get(`/api/locations?${BOX}&fmt=2&limit=2`)).b;
  assert.equal(f.sampled, true);
  await sendAll(still(S1, -19.9, 150.05));
  const { d, res } = await get(`/api/locations?${BOX}&fmt=2&limit=2&since=${f.time}&boot=${f.boot}`);
  assert.notEqual(res.headers['x-cache'], 'delta');
  assert.equal(d.full, true);
  assert.equal(d.sampled, true);
});

test('delta con filtro: nave che non passa più → removed', async () => {
  const q = `/api/locations?${BOX}&fmt=2&moving=0`;
  const f = (await get(q)).b;
  assert.ok(f.rows.some(r => r[0] === S3));
  await sendAll(moving(S3, -19.9, 150.151));   // ora è in moto: non passa moving=0
  const { d } = await get(`${q}&since=${f.time}&boot=${f.boot}`);
  assert.equal(d.filter, 'moving=0');
  assert.deepEqual(d.removed, [S3]);
  assert.deepEqual(ids(d), []);
});

// Correzioni dalla revisione del lotto C
const J1 = 247920021, J2 = 247920022, N1 = 247920031, E1 = 247920032;
const confirmJump = async (mmsi, lon) => {   // salto: il primo resta candidato, il secondo coerente lo conferma
  await sendAll(moving(mmsi, -19.9, lon));
  await sendAll(moving(mmsi, -19.9, lon + 0.0005));
};

test('revisione 1: salto confermato oltre il riquadro esterno → removed (niente nave fantasma)', async () => {
  await sendAll(moving(J1, -19.9, 150.1));
  const f = await full();
  assert.ok(f.rows.some(r => r[0] === J1));
  await confirmJump(J1, 152);
  const { d } = await get(deltaUrl(f));
  assert.ok(d.removed.includes(J1), `removed: ${d.removed}`);
  assert.equal(ids(d).includes(J1), false);
});

test('revisione 1: due salti di fila (il secondo parte da fuori) → removed resta, dalla prima posizione registrata', async () => {
  await sendAll(moving(J2, -19.9, 150.11));
  const f = await full();
  await confirmJump(J2, 152);
  await confirmJump(J2, 154);
  const { d } = await get(deltaUrl(f));
  assert.ok(d.removed.includes(J2), `removed: ${d.removed}`);
});

test('revisione 2: nome e tipo cambiati con una posizione scartata → la riga arriva nel delta', async () => {
  const named = (mmsi, name, lat) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: name },
    Message: { PositionReport: { Latitude: lat, Longitude: 150.08, Sog: 0, Cog: 0, TrueHeading: 10, NavigationalStatus: 5 } } });
  const extB = (mmsi, type, lat) => ({ MessageType: 'ExtendedClassBPositionReport', MetaData: { MMSI: mmsi, ShipName: 'CLASSE B' },
    Message: { ExtendedClassBPositionReport: { Latitude: lat, Longitude: 150.09, Sog: 0, Cog: 0, TrueHeading: 10, Type: type,
      Dimension: { A: 10, B: 5, C: 2, D: 2 } } } });
  await sendAll(named(N1, 'PRIMA', -19.95), extB(E1, 37, -19.95));
  const f = await full();
  const col = k => AL.LOC_COLS.indexOf(k);
  assert.equal(f.rows.find(r => r[0] === N1)[col('name')], 'PRIMA');
  await sleep(5);
  await sendAll(named(N1, 'DOPO', 91), extB(E1, 70, 91));   // latitudine 91: posizione scartata, dati della nave sì
  const { d } = await get(deltaUrl(f));
  const byId = new Map(d.features.map(x => [x.mmsi, x.properties]));
  assert.equal(byId.get(N1)?.name, 'DOPO', `righe: ${ids(d)}`);
  assert.equal(byId.get(E1)?.shipType, 70);
  // e il giro dopo non la rimanda più
  const again = await get(deltaUrl((await get(deltaUrl(f))).b));
  assert.equal(ids(again.d).includes(N1), false);
});

// Unione dei lotti A e C: con dim=1 la riga porta le dimensioni A-D (dimBits); se cambia solo la posizione dell'antenna
// (stesse length e width) con una posizione scartata, il cambio va comunque in infoChanged e la riga nel delta
test('unione A e C: solo le dimensioni A-D cambiate (stesse length e width) → la riga con dim=1 arriva nel delta', async () => {
  const E2 = 247920033;
  const extB = (lat, dim) => ({ MessageType: 'ExtendedClassBPositionReport', MetaData: { MMSI: E2, ShipName: 'ANTENNA' },
    Message: { ExtendedClassBPositionReport: { Latitude: lat, Longitude: 150.07, Sog: 0, Cog: 0, TrueHeading: 10, Type: 37,
      Dimension: dim } } });
  await sendAll(extB(-19.96, { A: 10, B: 5, C: 2, D: 2 }));
  const r = await get(`/api/locations?${BOX}&fmt=2&dim=1`);
  const col = AL.LOC_COLS.indexOf('dim');
  assert.deepEqual(r.b.rows.find(x => x[0] === E2)[col], [10, 5, 2, 2]);
  await sleep(5);
  await sendAll(extB(91, { A: 5, B: 10, C: 3, D: 1 }));   // latitudine 91: posizione scartata, dimensioni sì
  const { d } = await get(deltaUrl(r.b, '&dim=1'));
  assert.equal(d.full, false, 'risposta incrementale');
  const p = new Map(d.features.map(x => [x.mmsi, x.properties])).get(E2);
  assert.deepEqual(p?.dim, [5, 10, 3, 1], `righe: ${ids(d)}`);
  assert.equal(p.length, 15);
  // un valore non valido (A = 600) non cambia niente: nessuna riga nel delta dopo
  const after = (await get(deltaUrl(r.b, '&dim=1'))).b;
  await sleep(5);
  await sendAll(extB(91, { A: 600, B: 10, C: 3, D: 1 }));
  const again = await get(deltaUrl(after, '&dim=1'));
  assert.equal(again.d.full, false);
  assert.equal(ids(again.d).includes(E2), false);
});

test('revisione 8: /api/status ha la voce delta (solo numeri)', async () => {
  const before = (await srv.getJson('/api/status')).delta;
  assert.ok(before && typeof before === 'object', 'voce delta');
  for (const [k, v] of Object.entries(before)) assert.equal(typeof v, 'number', `delta.${k} è un numero`);
  for (const k of ['served', 'sampled', 'rows', 'removed', 'logEntries', 'logShips', 'changed']) assert.ok(k in before, k);
  const f = await full();
  await sendAll(still(S1, -19.9, 150.05));
  await get(deltaUrl(f));
  const now = (await srv.getJson('/api/status')).delta;
  assert.equal(now.served, before.served + 1);
  assert.ok(now.rows >= before.rows + 1);
});
