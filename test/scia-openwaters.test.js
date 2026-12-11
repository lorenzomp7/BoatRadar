// Piano 88.4: scia della nave aperta da /v1/vessels/{mmsi}/track di Open Waters quando quella locale è corta. Il vero
// server.js contro un finto aisstream e un finto Open Waters locali (nessuna rete esterna): righe di Open Waters prima di
// quelle locali solo nelle risposte complete, ext, cache, attesa (pending), 429, 404, nave sconosciuta, scia lunga, nave
// ferma, fonte spenta. Esegui con: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');

const H = 3600e3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const OWC = 'Open Waters AIS (https://openwaters.io/ais/)';

// finto Open Waters: /v1/vessels → FeatureCollection vuota; /v1/vessels/<9 cifre>/track → secondo behave[mmsi]:
// { status, delayMs, points: [ore fa…] } (default: 6 punti fra −6 h e −1 h, più uno a −13 h che il server deve togliere)
async function fakeOpenWaters() {
  const reqs = [], behave = new Map();
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const m = /^\/v1\/vessels\/(\d+)\/track$/.exec(u.pathname);
    reqs.push({ url: req.url, path: u.pathname, ua: req.headers['user-agent'], auth: req.headers.authorization, track: !!m });
    if (!m) {
      res.writeHead(m === null && u.pathname === '/v1/vessels' ? 200 : 404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ type: 'FeatureCollection', features: [], attribution: {} }));
    }
    const b = behave.get(Number(m[1])) || {};
    setTimeout(() => {
      if (b.status && b.status !== 200) {
        res.writeHead(b.status, { 'Content-Type': 'application/json' });
        return res.end(b.status === 404 ? JSON.stringify({ error: 'unknown vessel' }) : 'rate limited');
      }
      const ago = b.points || [13, 6, 5, 4, 3, 2, 1];
      const now = Date.now(), coords = ago.map((h, i) => [8 + i * 0.01, 44 + i * 0.01]);
      res.writeHead(200, { 'Content-Type': 'application/geo+json' });
      res.end(JSON.stringify({ type: 'Feature', id: Number(m[1]), attribution: { aishub: `${OWC}. AISHub (https://www.aishub.net)` },
        geometry: { type: 'LineString', coordinates: coords },
        properties: { mmsi: Number(m[1]), interval: 300, points: ago.length, simplified: false, truncated: false,
          times: ago.map(h => new Date(Math.floor((now - h * H) / 1000) * 1000).toISOString().replace('.000Z', 'Z')),
          sog: ago.map(() => 9.5), cog: ago.map(() => 45), heading: ago.map(() => null), nav_status: ago.map(() => 0) } }));
    }, b.delayMs || 0);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, reqs, behave, tracks: () => reqs.filter(r => r.track),
    close: () => new Promise(r => { srv.closeAllConnections?.(); srv.close(r); }) };
}

const report = (mmsi, lon, sog = 10, navStat = 0) => JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'S' + mmsi },
  Message: { PositionReport: { Latitude: 44.3, Longitude: lon, Sog: sog, Cog: 90, TrueHeading: 90, NavigationalStatus: navStat } } });
async function known(s, mmsi) {
  await waitFor(async () => (await s.getJson(`/api/locations?include=${mmsi}`)).features.length === 1, `nave ${mmsi}`);
}

let ow, s;
const A = 247930101, SLOW = 247930102, NF = 247930103, STILL = 247930104, LIMIT = 247930105, SHORT7 = 1234567;
before(async () => {
  ow = await fakeOpenWaters();
  s = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: ow.url, OPENWATERS_TOKEN: '', TRACK_EXT_WAIT_MS: '300' });
  for (const m of [A, SLOW, NF, LIMIT, SHORT7]) s.socket.send(report(m, 9));
  s.socket.send(report(STILL, 9, 0, 5));   // ormeggiata, ferma
  for (const m of [A, SLOW, NF, STILL, LIMIT, SHORT7]) await known(s, m);
});
after(async () => { await s?.stop(); await ow?.close(); });

test('(a) risposta completa con scia locale corta: righe di Open Waters prima delle locali, ext ok, URL e User-Agent', async () => {
  const st0 = await s.getJson('/api/status');
  const b = await s.getJson(`/api/track?mmsi=${A}`);
  assert.equal(b.full, true);
  assert.deepEqual(b.cols, ['t', 'lon', 'lat', 'sog', 'cog']);
  assert.equal(b.rows.length, 7, '6 righe di Open Waters (quella di 13 h fa no) e 1 locale');
  const local = b.rows[6];
  assert.equal(local[1], 9, 'l\'ultima è la riga locale');
  for (let i = 1; i < b.rows.length; i++) assert.ok(b.rows[i][0] > b.rows[i - 1][0], 't crescente, nessun doppio');
  assert.ok(b.rows[0][0] >= b.time - 12 * H, 'righe ≥ adesso − 12 h');
  assert.ok(b.rows[5][0] < local[0] - 30_000, 'nessuna riga di Open Waters dentro l\'intervallo locale');
  assert.deepEqual(b.rows[0].slice(1), [8.01, 44.01, 9.5, 45]);
  assert.deepEqual(b.ext, { src: 'openwaters', state: 'ok', rows: 6, until: b.rows[5][0], local: 1,
    credits: [`${OWC}. AISHub (https://www.aishub.net)`] });
  const reqs = ow.tracks();
  assert.equal(reqs.length, 1);
  assert.match(reqs[0].url, new RegExp(`^/v1/vessels/${A}/track\\?from=\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ&interval=300&limit=200$`));
  const from = Date.parse(new URL(reqs[0].url, 'http://x').searchParams.get('from'));
  assert.ok(Math.abs(from - (b.time - 12 * H)) < 5000, 'from = adesso − 12 h');
  assert.match(reqs[0].ua, /^BoatRadar\/[\d.]+ \(https:\/\/github\.com\/lorenzomp7\/BoatRadar\)$/);
  assert.equal(reqs[0].auth, undefined);
  // le righe di Open Waters non entrano nel TrackStore né nelle posizioni
  const st = await s.getJson('/api/status');
  assert.equal(st.track.fixes, st0.track.fixes);
  assert.equal(st.openwaters.tracks.ok, 1);
  assert.equal(st.openwaters.tracks.requests, 1);
  assert.equal((await s.getJson(`/api/locations?include=${A}`)).features[0].geometry.coordinates[0], 9);
});

test('(b) seconda risposta completa entro 15 min: dalla cache, nessuna richiesta nuova', async () => {
  const n = ow.tracks().length;
  const b = await s.getJson(`/api/track?mmsi=${A}`);
  assert.equal(b.ext.state, 'ok');
  assert.equal(b.ext.rows, 6);
  assert.equal(ow.tracks().length, n);
  assert.ok((await s.getJson('/api/status')).openwaters.tracks.cached >= 1);
});

test('(c) con since e boot: niente ext, niente righe esterne, nessuna richiesta', async () => {
  const full = await s.getJson(`/api/track?mmsi=${A}`);
  const n = ow.tracks().length;
  const b = await s.getJson(`/api/track?mmsi=${A}&since=${full.rows[0][0]}&boot=${full.boot}`);
  assert.equal(b.full, false);
  assert.equal(b.ext, undefined);
  assert.equal(b.rows.length, 1, 'solo la riga locale');
  assert.equal(b.rows[0][1], 9);
  assert.equal(ow.tracks().length, n);
});

test('(d) MMSI sconosciuto: nessuna richiesta, nessun ext', async () => {
  const n = ow.tracks().length;
  const b = await s.getJson('/api/track?mmsi=247930199');
  assert.deepEqual(b.rows, []);
  assert.equal(b.ext, undefined);
  assert.equal(ow.tracks().length, n);
});

test('MMSI a 7 cifre: chiesto a 9 cifre (mai letto come IMO)', async () => {
  const b = await s.getJson(`/api/track?mmsi=${SHORT7}`);
  assert.equal(b.ext.state, 'ok');
  assert.ok(ow.tracks().some(r => r.path === '/v1/vessels/001234567/track'));
});

test('(e) Open Waters lento (oltre TRACK_EXT_WAIT_MS): pending con la sola scia locale, poi una completa → ok', async () => {
  ow.behave.set(SLOW, { delayMs: 800 });
  const n = ow.tracks().length;
  const t0 = Date.now();
  const b = await s.getJson(`/api/track?mmsi=${SLOW}`);
  assert.ok(Date.now() - t0 < 750, 'il server non aspetta oltre TRACK_EXT_WAIT_MS');
  assert.equal(b.ext.state, 'pending');
  assert.equal(b.ext.rows, 0);
  assert.equal(b.ext.until, null);
  assert.equal(b.rows.length, 1, 'solo la scia locale');
  // una seconda completa mentre la prima è in volo: stessa richiesta
  await s.getJson(`/api/track?mmsi=${SLOW}`);
  assert.equal(ow.tracks().length, n + 1);
  await sleep(700);
  const c = await s.getJson(`/api/track?mmsi=${SLOW}`);
  assert.equal(c.ext.state, 'ok');
  assert.equal(c.ext.rows, 6);
  assert.equal(c.rows.length, 7);
  assert.equal(ow.tracks().length, n + 1, 'la risposta arrivata dopo ha riempito la cache');
  assert.ok((await s.getJson('/api/status')).openwaters.tracks.pending >= 1);
});

test('(g) 404: none, scia locale come prima', async () => {
  ow.behave.set(NF, { status: 404 });
  const b = await s.getJson(`/api/track?mmsi=${NF}`);
  assert.equal(b.ext.state, 'none');
  assert.equal(b.ext.rows, 0);
  assert.deepEqual(b.ext.credits, []);
  assert.equal(b.rows.length, 1);
});

test('(j) nave ferma con una riga locale: mai corta, nessuna richiesta', async () => {
  const n = ow.tracks().length;
  const b = await s.getJson(`/api/track?mmsi=${STILL}`);
  assert.equal(b.rows.length, 1);
  assert.equal(b.ext, undefined);
  assert.equal(ow.tracks().length, n);
});

test('(f) 429: limited, pausa condivisa in /api/status, stato della fonte invariato', async () => {
  ow.behave.set(LIMIT, { status: 429 });
  const before = (await s.getJson('/api/status')).sources.openwaters;
  const b = await s.getJson(`/api/track?mmsi=${LIMIT}`);
  assert.ok(['limited', 'error'].includes(b.ext.state), b.ext.state);
  assert.equal(b.rows.length, 1);
  const st = await s.getJson('/api/status');
  assert.ok(st.openwaters.pausedS > 0, `pausedS ${st.openwaters.pausedS}`);
  assert.match(st.openwaters.tracks.lastError, /429/);
  assert.equal(st.openwaters.lastError, null);
  assert.equal(st.sources.openwaters.state, before.state, 'gli errori della scia non cambiano lo stato della fonte');
  assert.equal(st.sources.openwaters.error, before.error);
  // in pausa: nessuna richiesta, limited subito
  const n = ow.tracks().length;
  ow.behave.delete(LIMIT);
  const c = await s.getJson(`/api/track?mmsi=${LIMIT}`);
  assert.equal(c.ext.state, 'limited');
  assert.equal(ow.tracks().length, n);
});

test('(h) fonte openwaters spenta (AIS_SOURCES=aisstream): risposta come prima, senza ext né richieste', async () => {
  const o = await fakeOpenWaters();
  const t = await startServer({ AIS_SOURCES: 'aisstream', OPENWATERS_REST: '0', OPENWATERS_URL: o.url });
  try {
    t.socket.send(report(A, 9));
    await known(t, A);
    const b = await t.getJson(`/api/track?mmsi=${A}`);
    assert.deepEqual(Object.keys(b), ['mmsi', 'boot', 'time', 'full', 'since', 'cols', 'rows']);
    assert.equal(b.rows.length, 1);
    assert.equal((await t.getJson('/api/status')).openwaters, null);
    assert.equal(o.reqs.length, 0);
  } finally { await t.stop(); await o.close(); }
});

test('(i) scia locale lunga (più vecchia di TRACK_MAX_AGE_MS / 2): nessuna richiesta', async () => {
  const o = await fakeOpenWaters();
  const t = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: o.url, TRACK_MAX_AGE_MS: '4000',
    TRACK_MIN_GAP_MS: '0', TRACK_MOVING_MS: '0' });
  try {
    t.socket.send(report(A, 9));
    await known(t, A);
    await sleep(1100);
    t.socket.send(report(A, 9.001));
    await sleep(1100);
    t.socket.send(report(A, 9.002));
    // (aspettati da /api/status: una /api/track con la scia ancora corta chiederebbe a Open Waters)
    await waitFor(async () => (await t.getJson('/api/status')).track.fixes >= 3, 'tre fix');
    const b = await t.getJson(`/api/track?mmsi=${A}`);
    assert.equal(b.ext, undefined, JSON.stringify(b));
    assert.equal(o.tracks().length, 0);
  } finally { await t.stop(); await o.close(); }
});

test('(k) revisione 5: client che chiude prima della risposta (Open Waters lento): il server non cade e risponde dopo', async () => {
  // server suo: quello comune è in pausa dopo il 429 di (f)
  const o = await fakeOpenWaters();
  const t = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: o.url, TRACK_EXT_WAIT_MS: '300' });
  try {
    t.socket.send(report(A, 9));
    await known(t, A);
    o.behave.set(A, { delayMs: 600 });
    await new Promise(resolve => {
      const req = http.request({ host: '127.0.0.1', port: t.port, path: `/api/track?mmsi=${A}`, agent: false });
      req.on('error', () => resolve());
      req.end();
      setTimeout(() => { req.destroy(); resolve(); }, 50);
    });
    await sleep(900);   // oltre TRACK_EXT_WAIT_MS e la risposta di Open Waters: sendTrack scrive su una connessione chiusa
    assert.equal(t.child.exitCode, null, 'processo vivo');
    assert.doesNotMatch(t.log(), /Uncaught|ERR_STREAM|track:/);
    const b = await t.getJson(`/api/track?mmsi=${A}`);
    assert.equal(b.ext.state, 'ok', 'la richiesta partita ha riempito la cache');
    assert.equal(o.tracks().length, 1);
    assert.equal((await t.get('/api/status')).status, 200);
  } finally { await t.stop(); await o.close(); }
});

test('(l) revisione 4: un errore dentro sendTrack → 500 con CORS, no-store e { error }, il server resta su', async () => {
  const o = await fakeOpenWaters();
  const t = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: o.url,
    NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'scia-guasta.js'))}` });
  try {
    t.socket.send(report(A, 9));
    await known(t, A);
    const r = await t.get(`/api/track?mmsi=${A}`);
    assert.equal(r.status, 500);
    assert.equal(r.headers['access-control-allow-origin'], '*');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.match(r.headers['content-type'], /application\/json/);
    assert.ok(r.headers['x-server-time']);
    assert.deepEqual(JSON.parse(r.body.toString('utf8')), { error: 'errore interno' });
    assert.match(t.log(), /track: guasto di prova/);
    assert.equal((await t.get('/api/status')).status, 200, 'il server resta su');
    assert.equal((await t.get('/api/track?mmsi=0')).status, 400, 'il 400 dell\'MMSI non valido resta prima');
  } finally { await t.stop(); await o.close(); }
});
