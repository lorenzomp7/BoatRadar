// Lotto A (media-3, punti 20, 65, 45): storico sul vero server.js contro un finto aisstream. /api/track (scia campionata
// della nave scelta, TRACK_MIN_GAP_MS=0 e TRACK_MOVING_MS=0: ogni report in moto è un fix), track in /api/status.
// Esegui con: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { startServer, waitFor } = require('./helpers');

let srv;
after(async () => { await srv?.stop(); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GZ = { 'Accept-Encoding': 'gzip' };
async function sendAll(...msgs) {
  const start = (await srv.getJson('/api/status')).messages;
  for (const m of msgs) srv.socket.send(JSON.stringify(m));
  await waitFor(async () => (await srv.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
}
const report = (mmsi, lat, lon, cog, sog = 10, navStat = 0) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'SCIA ' + mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: sog, Cog: cog, TrueHeading: cog, NavigationalStatus: navStat } } });
const getBody = async url => {
  const res = await srv.get(url, GZ);
  const text = (res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(res.body) : res.body).toString('utf8');
  return { res, b: JSON.parse(text) };
};
const A = 247930001;

before(async () => {
  srv = await startServer({ TRACK_MIN_GAP_MS: '0', TRACK_MOVING_MS: '0' });
  // tre report a più di un secondo l'uno dall'altro (t in secondi nel buffer), con rotte diverse
  await sendAll(report(A, 44.0, 9.0, 90));
  await sleep(1100);
  await sendAll(report(A, 44.0, 9.002, 45));
  await sleep(1100);
  await sendAll(report(A, 44.002, 9.004, 0));
});

test('punto 20: /api/track con le righe [t, lon, lat, sog, cog], gzip, fuori dalla cache, X-Server-Time', async () => {
  const { res, b } = await getBody(`/api/track?mmsi=${A}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.ok(Number.isFinite(Number(res.headers['x-server-time'])));
  assert.match(res.headers['access-control-expose-headers'], /X-Server-Time/);
  assert.equal(b.mmsi, A);
  assert.equal(typeof b.boot, 'string');
  assert.ok(Number.isFinite(b.time));
  assert.deepEqual(b.cols, ['t', 'lon', 'lat', 'sog', 'cog']);
  assert.equal(b.rows.length, 3);
  assert.deepEqual(b.rows.map(r => r.slice(1)), [[9, 44, 10, 90], [9.002, 44, 10, 45], [9.004, 44.002, 10, 0]]);
  for (let i = 1; i < 3; i++) assert.ok(b.rows[i][0] > b.rows[i - 1][0], 't crescente (ms)');
  assert.equal(b.full, true);
});

test('punto 20: MMSI non valido → 400 con error; nave sconosciuta → rows vuote', async () => {
  for (const q of ['abc', '', '0', '1234567890', '-5', '12.5']) {
    const res = await srv.get(`/api/track?mmsi=${q}`);
    assert.equal(res.status, 400, q);
    assert.equal(typeof JSON.parse(res.body.toString('utf8')).error, 'string');
  }
  assert.equal((await srv.get('/api/track')).status, 400);
  const { b } = await getBody('/api/track?mmsi=247000123');
  assert.deepEqual(b.rows, []);
});

test('punto 20: track in /api/status, solo numeri', async () => {
  const st = await srv.getJson('/api/status');
  assert.deepEqual(Object.keys(st.track).sort(), ['bytes', 'evicted', 'fixes', 'ships', 'slots']);
  for (const v of Object.values(st.track)) assert.equal(typeof v, 'number');
  assert.equal(st.track.ships, 1);
  assert.equal(st.track.fixes, 3);
});

test('punto 65: since = t della seconda riga e boot di questo avvio → solo la terza (full: false)', async () => {
  const all = (await getBody(`/api/track?mmsi=${A}`)).b;
  const { b } = await getBody(`/api/track?mmsi=${A}&since=${all.rows[1][0]}&boot=${all.boot}`);
  assert.equal(b.full, false);
  assert.equal(b.since, all.rows[1][0]);
  assert.deepEqual(b.rows, [all.rows[2]]);
  const none = (await getBody(`/api/track?mmsi=${A}&since=${all.rows[2][0]}&boot=${all.boot}`)).b;
  assert.deepEqual(none.rows, [], 'niente di nuovo');
});

test('punto 65: boot di un altro avvio, since non valido o senza boot → tutte le righe (full: true)', async () => {
  const all = (await getBody(`/api/track?mmsi=${A}`)).b;
  for (const q of [`since=${all.rows[1][0]}&boot=altro`, `since=${all.rows[1][0]}`, `since=abc&boot=${all.boot}`, `since=-5&boot=${all.boot}`]) {
    const { b } = await getBody(`/api/track?mmsi=${A}&${q}`);
    assert.equal(b.full, true, q);
    assert.equal(b.since, null, q);
    assert.equal(b.rows.length, 3, q);
  }
});
