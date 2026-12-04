// Gruppo 6, lotto A (Piano 87): il vero server.js con le fonti a moduli contro un finto aisstream e un finto Open Waters
// locali (nessuna rete esterna). Pensione di aisstream (chiusure vuote, ora di fine, 429), AIS_SOURCES vuota, stato per fonte
// in /api/status e unione per MMSI fra aisstream e Open Waters (vince la più recente, doppioni fuori da salute e copertura).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, waitFor } = require('./helpers');

const sleep = ms => new Promise(r => setTimeout(r, ms));
// finto aisstream che rifiuta ogni apertura (nessun dato): conta i tentativi
const refusing = (conns, code = 503) => ({ verifyClient: (info, cb) => { conns.push(Date.now()); cb(false, code, 'chiuso'); } });

test('pensione per chiusure vuote: dopo 5 connessioni senza dati «retired», nessuna per 1,2 s, poi una; nessun avviso né errore', async () => {
  const conns = [];
  const s = await startServer({ AISSTREAM_RETRY_MS: '50', AISSTREAM_RETIRED_RETRY_MS: '1500', HEALTH_CHECK_MS: '100' },
    refusing(conns), { subscribe: false });
  try {
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.aisstream.state === 'retired', 'pensione', 8000);
    assert.equal(conns.length, 5);
    const a = st.sources.aisstream;
    assert.equal(a.retired.reason, 'empty-closes');
    assert.equal(a.retired.emptyCloses, 5);
    assert.ok(a.retired.nextRetryAt > Date.now(), 'prossimo tentativo nel futuro');
    assert.equal(a.endAt, Date.parse('2027-01-01T00:00:00Z'));
    assert.equal(st.error, null, 'la pagina non mostra l\'errore di aisstream in pensione');
    assert.match(st.aisstreamError || '', /aisstream/, 'resta leggibile per la sentinella');
    assert.deepEqual(st.health.alerts, []);
    assert.ok(st.health.reconnects1h <= 5);
    const t5 = conns[4];
    await sleep(Math.max(0, t5 + 1200 - Date.now()));
    assert.equal(conns.length, 5, 'nessuna connessione nuova per 1,2 s');
    await waitFor(() => conns.length === 6, 'un tentativo dopo l\'ora (1,5 s)', 4000);
    assert.ok(conns[5] - t5 >= 1400, `${conns[5] - t5} ms`);
    st = await s.getJson('/api/status');
    assert.equal(st.sources.aisstream.state, 'retired');
    assert.deepEqual(st.health.alerts, []);
    assert.match(s.log(), /aisstream\.io: nessun dato da 5 tentativi, in pensione: riprovo ogni 1\.5s/);
    assert.doesNotMatch(s.log(), /salute: inizia/);
  } finally { await s.stop(); }
});

test('pensione per ora di fine (AISSTREAM_END_AT nel passato): un tentativo all\'avvio e nessun altro', async () => {
  const conns = [];
  const s = await startServer({ AISSTREAM_RETRY_MS: '50', AISSTREAM_END_AT: '1000' }, refusing(conns), { subscribe: false });
  try {
    await waitFor(() => conns.length === 1, 'tentativo all\'avvio', 5000);
    await sleep(1200);
    assert.equal(conns.length, 1, 'nessun altro tentativo entro un\'ora');
    const st = await s.getJson('/api/status');
    assert.equal(st.sources.aisstream.state, 'retired');
    assert.equal(st.sources.aisstream.retired.reason, 'end-date');
    assert.equal(st.sources.aisstream.endAt, 1000);
    assert.ok(st.sources.aisstream.retired.nextRetryAt - Date.now() > 3_500_000);
    assert.equal(st.error, null);
    assert.deepEqual(st.health.alerts, []);
  } finally { await s.stop(); }
});

test('pensione per ora di fine con aisstream che risponde ancora: i dati si usano, la pensione resta', async () => {
  const s = await startServer({ AISSTREAM_END_AT: '1000' });
  try {
    s.socket.send(JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: 247000020, ShipName: 'ANCORA' },
      Message: { PositionReport: { Latitude: 44, Longitude: 9, Sog: 5, Cog: 10, TrueHeading: 10, NavigationalStatus: 0 } } }));
    await waitFor(async () => (await s.getJson('/api/locations?include=247000020')).features.length === 1, 'nave');
    const st = await s.getJson('/api/status');
    assert.equal(st.sources.aisstream.state, 'connected');
    assert.equal(st.sources.aisstream.active, true);
    assert.equal(st.sources.aisstream.retired.reason, 'end-date');
    assert.equal(st.connected, true);
    const b = await s.getJson('/api/locations?fmt=2');
    assert.deepEqual(b.status.sources, ['aisstream']);
  } finally { await s.stop(); }
});

test('un 429 all\'apertura non manda in pensione: in pausa, nessuna chiusura vuota contata', async () => {
  const conns = [];
  const s = await startServer({ AISSTREAM_RETRY_MS: '50' }, refusing(conns, 429), { subscribe: false });
  try {
    await waitFor(async () => /429/.test((await s.getJson('/api/status')).aisstreamError || ''), '429', 5000);
    await sleep(500);
    const st = await s.getJson('/api/status');
    assert.equal(conns.length, 1, 'dopo un 429 almeno un minuto di attesa');
    assert.equal(st.sources.aisstream.retired, null);
    assert.equal(st.sources.aisstream.state, 'paused');
    assert.match(st.error, /429/, 'senza altre fonti l\'errore resta visibile');
  } finally { await s.stop(); }
});

test('AIS_SOURCES vuota: nessuna connessione, nessuna chiave, nessun errore, nessuna fonte', async () => {
  const conns = [];
  const s = await startServer({ AIS_SOURCES: '' }, refusing(conns), { subscribe: false });
  try {
    await sleep(400);
    assert.equal(conns.length, 0);
    const st = await s.getJson('/api/status');
    assert.equal(st.hasKey, false); assert.equal(st.connected, false); assert.equal(st.error, null);
    assert.deepEqual(st.sources, {});
    assert.equal(st.openwaters, null);
    assert.deepEqual(st.health.alerts, [], 'nessun «manca la chiave» senza aisstream fra le fonti');
    const b = await s.getJson('/api/locations?fmt=2');
    assert.deepEqual(b.status.sources, []);
    assert.equal(b.status.hasKey, false);
  } finally { await s.stop(); }
});

test('AIS_SOURCES con una fonte sconosciuta: un avviso nel log, il server parte', async () => {
  const s = await startServer({ AIS_SOURCES: 'aisstream,pippo' });
  try {
    assert.match(s.log(), /fonti: sconosciuta pippo, ignorata/);
    assert.deepEqual(Object.keys((await s.getJson('/api/status')).sources), ['aisstream']);
  } finally { await s.stop(); }
});

// finto Open Waters: features() a ogni richiesta
async function fakeOpenWaters(features) {
  const reqs = [];
  const srv = http.createServer((req, res) => {
    reqs.push(req.url);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ type: 'FeatureCollection', features: features() }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, reqs, close: () => new Promise(r => srv.close(r)) };
}
const MMSI = 247000030, BOX = 'bbox=8.5,43.9,9.5,44.5';
const owFeat = (lon, seenMs) => ({ type: 'Feature', id: MMSI, geometry: { type: 'Point', coordinates: [lon, 44.3] },
  properties: { mmsi: MMSI, kind: 'vessel', sog: 10, cog: 90, nav_status: 0, seen: new Date(seenMs).toISOString(), msg_type: 'PositionReport' } });
const aisPos = lon => JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI, ShipName: 'DOPPIA' },
  Message: { PositionReport: { Latitude: 44.3, Longitude: lon, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } });

test('unione aisstream + Open Waters: più vecchia → older, entro 5 s → doppione fuori da salute e copertura', async () => {
  let feats = () => [];
  const ow = await fakeOpenWaters(() => feats());
  const s = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: ow.url, OPENWATERS_CELL_MS: '300' });
  try {
    s.socket.send(aisPos(8.9));
    await waitFor(async () => (await s.getJson(`/api/locations?include=${MMSI}`)).features.length === 1, 'nave da aisstream');
    const tAis = Date.now();
    // Open Waters con la stessa nave 10 s prima: older
    feats = () => [owFeat(8.89, tAis - 10_000)];
    await s.getJson(`/api/locations?${BOX}`);
    await waitFor(async () => (await s.getJson('/api/status')).sources.openwaters.older >= 1, 'older', 5000);
    // Open Waters con la stessa posizione entro il margine: doppione
    feats = () => [owFeat(8.9, tAis + 1000)];
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.openwaters.dup >= 1, 'dup', 5000);
    const f = (await s.getJson(`/api/locations?include=${MMSI}`)).features[0];
    assert.equal(f.properties.src, undefined, 'resta la posizione di aisstream');
    assert.equal(f.geometry.coordinates[0], 8.9);
    assert.equal(st.sources.openwaters.accepted, 0);
    assert.ok(st.sources.openwaters.messages >= 2);
    assert.equal(st.sources.aisstream.accepted, 1);
    assert.equal(st.sources.aisstream.messages, 1);
    // salute e msgTypes solo di aisstream; copertura una volta sola per il fix accettato
    assert.equal(st.health.thisMin + st.health.lastMin, 1);
    assert.deepEqual(st.msgTypes, { PositionReport: 1 });
    const cov = await s.getJson('/api/coverage?bbox=8.5,43.9,9.5,44.5&step=0.25');
    assert.equal(cov.rows.reduce((n, r) => n + r[2], 0), 1, 'il doppione non conta nella copertura');
    // stato per fonte: nomi attivi, niente credenziali
    assert.deepEqual((await s.getJson(`/api/locations?${BOX}&fmt=2`)).status.sources, ['aisstream', 'openwaters']);
    const text = JSON.stringify(st.sources);
    assert.doesNotMatch(text, /chiave-di-test/);
    assert.equal(st.sources.openwaters.token, false);
    for (const k of ['state', 'connected', 'active', 'error', 'lastDataAt', 'messages', 'lastMin', 'accepted', 'dup', 'older', 'rejected'])
      assert.ok(k in st.sources.aisstream && k in st.sources.openwaters, k);
  } finally { await s.stop(); await ow.close(); }
});

test('unione aisstream + Open Waters: la più recente oltre il margine vince, anche tornando ad aisstream', async () => {
  let feats = () => [];
  const ow = await fakeOpenWaters(() => feats());
  const s = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: ow.url, OPENWATERS_CELL_MS: '300',
    SOURCE_MARGIN_MS: '200' });
  try {
    s.socket.send(aisPos(8.9));
    await waitFor(async () => (await s.getJson(`/api/locations?include=${MMSI}`)).features.length === 1, 'nave da aisstream');
    await sleep(400);
    feats = () => [owFeat(8.9005, Date.now())];
    await s.getJson(`/api/locations?${BOX}`);
    let f;
    await waitFor(async () => (f = (await s.getJson(`/api/locations?include=${MMSI}`)).features[0]).properties.src === 'ow', 'vince Open Waters', 5000);
    assert.equal(f.geometry.coordinates[0], 8.9005);
    feats = () => [];
    await sleep(400);
    s.socket.send(aisPos(8.901));
    await waitFor(async () => (f = (await s.getJson(`/api/locations?include=${MMSI}`)).features[0]).properties.src === undefined, 'di nuovo aisstream');
    assert.equal(f.geometry.coordinates[0], 8.901);
    const st = await s.getJson('/api/status');
    assert.equal(st.vessels, 1, 'una sola voce per MMSI');
    assert.ok(st.sources.openwaters.accepted >= 1);
  } finally { await s.stop(); await ow.close(); }
});
