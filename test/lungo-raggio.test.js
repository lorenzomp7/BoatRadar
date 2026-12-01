// Gruppo 5, lotto A, punti 33 e 32: messaggi ritrasmessi da un ripetitore (RepeatIndicator > 0) e posizioni approssimate
// del tipo 27 (LongRangeAisBroadcastMessage). Logica pura (repeatOk, longRangeOk di public/ais-logic.js) e vero server.js
// contro un finto aisstream (REPEAT_MS e LONG_RANGE_MS corti solo qui). Esegui con: npm test
const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { startServer, waitFor } = require('./helpers');
const AL = require('../public/ais-logic');

// --- Punto 33: logica ---------------------------------------------------------------------------------------------------
test('punto 33: repeatOk → no se c\'è un fix diretto da meno di REPEAT_MS (60 s), sì altrimenti', () => {
  const T = 1_800_000_000_000;
  assert.equal(AL.REPEAT_MS, 60000);
  assert.equal(AL.repeatOk(undefined, T), true, 'nave mai vista');
  assert.equal(AL.repeatOk({ ts: T - 1000 }, T), true, 'nessun fix diretto noto (solo ritrasmessi)');
  assert.equal(AL.repeatOk({ ts: T - 1000, dts: T - 1000 }, T), false);
  assert.equal(AL.repeatOk({ ts: T - 1000, dts: T - 59999 }, T), false);
  assert.equal(AL.repeatOk({ ts: T - 1000, dts: T - 60000 }, T), true);
  assert.equal(AL.repeatOk({ dts: T - 1000 }, T, 500), true, 'finestra data');
  assert.equal(AL.repeatOk({ dts: NaN }, T), true);
});

// --- Server -------------------------------------------------------------------------------------------------------------
const GZ = { 'Accept-Encoding': 'gzip' };
let srv;
before(async () => { srv = await startServer({ REPEAT_MS: '400', LOCATIONS_CACHE_MS: '0', LOCATIONS_CACHE_STABLE_MS: '0' }); });
after(async () => { await srv?.stop(); });

async function sendAll(msgs) {
  const start = (await srv.getJson('/api/status')).messages;
  for (const m of msgs) srv.socket.send(JSON.stringify(m));
  await waitFor(async () => (await srv.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
}
const pr = (mmsi, lat, lon, sog, repeat = 0, extra = {}) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: sog, Cog: 90, NavigationalStatus: 0, RepeatIndicator: repeat, ...extra } } });
const ship = async mmsi => (await srv.getJson(`/api/locations?include=${mmsi}`)).features[0];
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('punto 33: RepeatIndicator 0 poi 1 entro la finestra → la nave non si sposta (caso del Piano), repeatIgnored 1', async () => {
  const M = 247300001;
  const before0 = (await srv.getJson('/api/status')).repeatIgnored;
  await sendAll([pr(M, 44.1, 9.1, 10, 0)]);
  await sendAll([pr(M, 44.101, 9.101, 11, 1)]);
  const f = await ship(M);
  assert.deepEqual(f.geometry.coordinates, [9.1, 44.1], 'posizione del diretto');
  assert.equal(f.properties.sog, 10);
  assert.equal(f.properties.rep, undefined);
  assert.equal((await srv.getJson('/api/status')).repeatIgnored, before0 + 1);
});

test('punto 33: ritrasmesso dopo la finestra dal diretto → accettato con rep: 1; un diretto dopo → rep assente', async () => {
  const M = 247300002;
  await sendAll([pr(M, 44.2, 9.2, 10, 0)]);
  await sleep(450);
  await sendAll([pr(M, 44.201, 9.201, 11, 2)]);
  let f = await ship(M);
  assert.deepEqual(f.geometry.coordinates, [9.201, 44.201]);
  assert.equal(f.properties.rep, 1);
  // un altro ritrasmesso subito dopo: il diretto resta vecchio (dts), quindi accettato anche lui
  await sendAll([pr(M, 44.202, 9.202, 11, 1)]);
  assert.deepEqual((await ship(M)).geometry.coordinates, [9.202, 44.202]);
  await sendAll([pr(M, 44.203, 9.203, 12, 0)]);
  f = await ship(M);
  assert.equal(f.properties.rep, undefined, 'il diretto toglie il segno');
  assert.equal(f.properties.sog, 12);
  // e da qui un ritrasmesso entro la finestra è di nuovo ignorato
  await sendAll([pr(M, 44.204, 9.204, 13, 1)]);
  assert.equal((await ship(M)).properties.sog, 12);
});

test('punto 33: nave mai vista solo ritrasmessa → accettata con rep; nella vista GeoJSON e fmt=2 (colonna rep in coda)', async () => {
  const M = 247300003;
  await sendAll([pr(M, 44.3, 9.3, 9, 3)]);
  const fc = await srv.getJson('/api/locations?bbox=9.25,44.25,9.35,44.35');
  assert.equal(fc.features.find(f => f.mmsi === M).properties.rep, 1);
  const res = await srv.get('/api/locations?bbox=9.25,44.25,9.35,44.35&fmt=2', GZ);
  const body = JSON.parse(zlib.gunzipSync(res.body).toString('utf8'));
  assert.ok(body.cols.indexOf('rep') > body.cols.indexOf('dim'), 'rep in coda a LOC_COLS, dopo le colonne di prima');
  const row = body.rows.find(r => r[0] === M);
  assert.equal(row[body.cols.indexOf('rep')], 1);
  assert.equal(AL.decodeLocations(body).features.find(f => f.mmsi === M).properties.rep, 1);
  // pagina vecchia: decodifica con le colonne di prima (le righe hanno la colonna rep in più, ignorata)
  const oldCols = body.cols.slice(0, body.cols.indexOf('rep'));
  const old = AL.decodeLocations({ ...body, cols: oldCols }).features.find(f => f.mmsi === M);
  assert.equal(old.properties.rep, undefined);
  assert.deepEqual(old.geometry.coordinates, [9.3, 44.3]);
});

test('punto 33: righe senza rep né approx lunghe come prima (null in coda tolti)', () => {
  const f = { type: 'Feature', mmsi: 247000001, geometry: { type: 'Point', coordinates: [9, 44] },
    properties: { mmsi: 247000001, sog: 1, cog: 2, timestampExternal: 1000, name: 'X', shipType: 70, length: 100 } };
  const b = AL.encodeLocations({ features: [f] }, { time: 2000 });
  assert.equal(b.rows[0].length, AL.LOC_COLS.indexOf('length') + 1);
});

test('punto 33: i dati statici di un messaggio ritrasmesso aggiornano la nave', async () => {
  const M = 247300004;
  await sendAll([pr(M, 44.4, 9.4, 5, 0)]);
  await sendAll([{ MessageType: 'ShipStaticData', MetaData: { MMSI: M },
    Message: { ShipStaticData: { Name: 'RIPETUTA@@@@', Type: 70, RepeatIndicator: 1, Dimension: { A: 50, B: 10, C: 5, D: 5 } } } }]);
  const v = await srv.getJson(`/api/vessel?mmsi=${M}`);
  assert.equal(v.name, 'RIPETUTA');
  assert.equal(v.length, 60);
  // ExtendedClassB ritrasmesso entro la finestra: posizione ignorata, tipo e dimensioni sì
  const B = 247300005;
  const ext = (lat, repeat, type) => ({ MessageType: 'ExtendedClassBPositionReport', MetaData: { MMSI: B },
    Message: { ExtendedClassBPositionReport: { Latitude: lat, Longitude: 9.5, Sog: 4, Cog: 10, RepeatIndicator: repeat, Type: type,
      Dimension: { A: 8, B: 4, C: 2, D: 2 } } } });
  await sendAll([ext(44.5, 0, 36), ext(44.501, 1, 37)]);
  assert.equal((await ship(B)).geometry.coordinates[1], 44.5);
  assert.equal((await srv.getJson(`/api/vessel?mmsi=${B}`)).shipType, 37);
});
