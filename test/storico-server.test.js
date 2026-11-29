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

test('punto 20: /api/track con le righe [t, lon, lat, sog, cog], fuori dalla cache, X-Server-Time; sotto 1 KB non compressa', async () => {
  const { res, b } = await getBody(`/api/track?mmsi=${A}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-encoding'], undefined, 'revisione del lotto A, 7: sotto 1 KB niente gzip');
  assert.match(res.headers.vary, /Accept-Encoding/);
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

// --- Punto 45: navi sparite (fantasmi) -------------------------------------------------------------------------------
// server tutto suo con limiti corti: le navi in moto scadono dopo 1,5 s, pulizia ogni 200 ms, al massimo 2 fantasmi
test('punto 45: /api/ghosts, nave scaduta con ago e tipo; fuori bbox no; posizione nuova → tolta; GHOSTS_MAX → esce la più vecchia', async () => {
  const s2 = await startServer({ STALE_MOVING_MS: '1500', POSITIONS_CLEANUP_MS: '200', GHOSTS_MAX: '2', LOCATIONS_CACHE_MS: '0', GHOSTS_CACHE_MS: '0' });
  try {
    const send = async (...msgs) => {
      const start = (await s2.getJson('/api/status')).messages;
      for (const m of msgs) s2.socket.send(JSON.stringify(m));
      await waitFor(async () => (await s2.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
    };
    const G1 = 247940001, G2 = 247940002, G3 = 247940003;
    await send(report(G1, 44.0, 9.0, 90, 12.3), { MessageType: 'ShipStaticData', MetaData: { MMSI: G1 },
      Message: { ShipStaticData: { Name: 'SPARITA', Type: 70, Destination: 'GENOVA', MaximumStaticDraught: 7.5,
        Eta: { Month: 12, Day: 1, Hour: 8, Minute: 30 }, Dimension: { A: 50, B: 10, C: 5, D: 5 } } } });
    // include= (contratto con il lotto B): dati di viaggio solo lì, mai nella vista
    const inc = await s2.getJson(`/api/locations?include=${G1}`);
    assert.equal(inc.features[0].properties.destination, 'GENOVA');
    assert.equal(inc.features[0].properties.draught, 7.5);
    assert.deepEqual(inc.features[0].properties.eta, { month: 12, day: 1, hour: 8, minute: 30 });
    assert.equal(inc.features[0].properties.aisClass, 'A');
    const view = await s2.getJson('/api/locations?bbox=8,43,10,45');
    assert.equal(view.features[0].properties.destination, undefined, 'la vista non ha i dati di viaggio');
    assert.equal(view.features[0].properties.eta, undefined);
    const fmt2 = await s2.getJson('/api/locations?bbox=8,43,10,45&fmt=2');
    assert.ok(!fmt2.cols.includes('destination'));
    await waitFor(async () => (await s2.getJson('/api/ghosts?bbox=8,43,10,45')).rows.length === 1, 'nave diventata fantasma', 5000);
    const t0 = Date.now();
    const { res, b } = await (async () => { const r = await s2.get('/api/ghosts?bbox=8,43,10,45', GZ);
      return { res: r, b: JSON.parse(zlib.gunzipSync(r.body).toString('utf8')) }; })();
    assert.equal(res.headers['content-encoding'], 'gzip');
    assert.ok(Number.isFinite(Number(res.headers['x-server-time'])));
    assert.deepEqual(b.cols, ['mmsi', 'lon', 'lat', 'ago', 'sog', 'navStat', 'shipType']);
    assert.equal(b.total, 1);
    const [mmsi, lon, lat, ago, sog, navStat, shipType] = b.rows[0];
    assert.deepEqual([mmsi, lon, lat, sog, navStat, shipType], [G1, 9, 44, 12.3, 0, 70]);
    assert.ok(ago >= 1500 && ago < Date.now() - t0 + 10000, `ago ${ago}`);
    assert.ok(Math.abs(b.time - t0) < 5000);
    assert.equal((await s2.getJson('/api/ghosts?bbox=20,43,22,45')).total, 0, 'fuori dal riquadro');
    assert.equal((await s2.getJson('/api/ghosts?bbox=170,-10,-170,10')).total, 0, 'attraverso l\'antimeridiano: niente');
    assert.equal((await s2.getJson('/api/locations?bbox=8,43,10,45')).features.length, 0, 'non è più fra le vive');
    // limit valido 1-2000 (default 1500); non valido = default
    assert.equal((await s2.getJson('/api/ghosts?bbox=8,43,10,45&limit=0')).rows.length, 1);
    const st = await s2.getJson('/api/status');
    assert.deepEqual(st.ghosts, { size: 1, evicted: 0 });
    // posizione nuova → di nuovo viva, via dai fantasmi
    await send(report(G1, 44.001, 9.001, 90, 12));
    assert.equal((await s2.getJson('/api/ghosts?bbox=8,43,10,45')).total, 0);
    // tre navi che scadono una dopo l'altra con GHOSTS_MAX=2: esce la prima scaduta
    await send(report(G2, 44.1, 9.1, 90));
    await sleep(400);
    await send(report(G3, 44.2, 9.2, 90));
    await waitFor(async () => (await s2.getJson('/api/status')).ghosts.evicted >= 1, 'un fantasma uscito per il tetto', 6000);
    const left = (await s2.getJson('/api/ghosts?bbox=8,43,10,45')).rows.map(r => r[0]).sort();
    assert.equal(left.length, 2);
    assert.ok(left.includes(G3), JSON.stringify(left));
  } finally { await s2.stop(); }
});

test('punto 45: /api/ghosts senza fantasmi o con bbox non valido → rows vuote, mai un errore', async () => {
  for (const q of ['', '?bbox=x', '?bbox=1,2,3', '?limit=abc', '?bbox=8,43,10,45&limit=99999']) {
    const res = await srv.get('/api/ghosts' + q);
    assert.equal(res.status, 200, q);
    const b = JSON.parse(res.body.toString('utf8'));
    assert.deepEqual(b.rows, [], q);
  }
});

test('punto 45: /api/ghosts in cache per 30 s per bbox arrotondato e limit (X-Cache), con e senza gzip', async () => {
  const a = await srv.get('/api/ghosts?bbox=1,1,2,2&limit=10', GZ);
  const b = await srv.get('/api/ghosts?bbox=1.001,1,2,2&limit=10', GZ);
  assert.equal(a.headers['x-cache'], 'miss');
  assert.equal(b.headers['x-cache'], 'hit', 'stesso bbox arrotondato');
  assert.equal(JSON.parse(zlib.gunzipSync(b.body)).time, JSON.parse(zlib.gunzipSync(a.body)).time, 'stessa voce: stesso time');
  const c = await srv.get('/api/ghosts?bbox=1,1,2,2&limit=11');
  assert.equal(c.headers['x-cache'], 'miss', 'limit diverso');
  assert.equal(c.headers['content-encoding'], undefined);
  assert.deepEqual(JSON.parse(c.body.toString('utf8')).rows, []);
  assert.match(c.headers.vary, /Accept-Encoding/);
});

test('revisione del lotto A, 7: /api/track da 1 KB in su in gzip', async () => {
  const B = 247930002;
  // TRACK_MIN_GAP_MS=0: anche i report dello stesso secondo sono fix (40 righe, oltre 1 KB)
  await sendAll(...Array.from({ length: 40 }, (_, i) => report(B, 45 + i * 0.001, 9 + i * 0.001, (i * 37) % 360)));
  const res = await srv.get(`/api/track?mmsi=${B}`, GZ);
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.equal(JSON.parse(zlib.gunzipSync(res.body)).rows.length, 40);
});
