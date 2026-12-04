// Gruppo 6, lotto A (Piano 87): il vero server.js con le fonti a moduli contro un finto aisstream e un finto Open Waters
// locali (nessuna rete esterna). Pensione di aisstream (chiusure vuote, ora di fine, 429), AIS_SOURCES vuota, stato per fonte
// in /api/status e unione per MMSI fra aisstream e Open Waters (vince la più recente, doppioni fuori da salute e copertura).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, waitFor, freePort } = require('./helpers');
const AL = require('../public/ais-logic');

const sleep = ms => new Promise(r => setTimeout(r, ms));
// finto aisstream che rifiuta ogni apertura (nessun dato): conta i tentativi
const refusing = (conns, code = 503) => ({ verifyClient: (info, cb) => { conns.push(Date.now()); cb(false, code, 'chiuso'); } });

// finto aisstream che accetta e chiude ogni connessione senza dati (dopo la sottoscrizione, con un {error} se dato)
function acceptAndClose(s, conns, errorText) {
  const end = ws => { if (errorText) ws.send(JSON.stringify({ error: errorText })); setTimeout(() => ws.close(), 10); };
  const handle = ws => ws.once('message', () => end(ws));
  for (const ws of s.fakeAis.clients) end(ws);   // già aperta (la sottoscrizione può essere già arrivata)
  s.fakeAis.on('connection', handle);
}
const countAll = conns => ({ verifyClient: (info, cb) => { conns.push(Date.now()); cb(true); } });
const QUICK = { AISSTREAM_RETRY_MS: '50', HEALTH_CHECK_MS: '100', HEALTH_DISCONNECTED_MS: '300' };

test('revisione 1: chiusure vuote (connessioni aperte e chiuse senza dati) da almeno minSpanMs → pensione, un tentativo all\'ora; errore e avvisi restano', async () => {
  const conns = [];
  const s = await startServer({ ...QUICK, AISSTREAM_RETIRED_RETRY_MS: '1500', AISSTREAM_RETIRE_MIN_SPAN_MS: '300' },
    countAll(conns), { subscribe: false });
  acceptAndClose(s, conns);
  try {
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.aisstream.state === 'retired', 'pensione', 8000);
    const tK = conns.at(-1), n = conns.length;
    const a = st.sources.aisstream;
    assert.equal(a.retired.reason, 'empty-closes');
    assert.ok(a.retired.emptyCloses >= 5);
    assert.ok(a.retired.since - a.retired.firstEmptyAt >= 300, 'almeno minSpanMs di chiusure vuote');
    assert.ok(a.retired.nextRetryAt > Date.now(), 'prossimo tentativo nel futuro');
    assert.equal(a.endAt, Date.parse('2027-01-01T00:00:00Z'));
    assert.match(st.error || '', /aisstream/, 'prima della data di fine l\'errore resta per la pagina');
    await sleep(Math.max(0, tK + 1200 - Date.now()));
    assert.equal(conns.length, n, 'nessuna connessione nuova per 1,2 s');
    await waitFor(() => conns.length === n + 1, 'un tentativo dopo l\'ora (1,5 s)', 4000);
    assert.ok(conns[n] - tK >= 1400, `${conns[n] - tK} ms`);
    await waitFor(async () => (st = await s.getJson('/api/status')).health.alerts.some(x => x.code === 'disconnected'),
      'avviso disconnected anche in pensione per chiusure vuote', 3000);
    assert.match(s.log(), /aisstream\.io: nessun dato da \d+ connessioni in \d+ min, in pensione: riprovo ogni 1\.5s/);
  } finally { await s.stop(); }
});

test('revisione 1: aperture fallite (5xx all\'apertura) non mandano in pensione; arriva l\'avviso disconnected e l\'errore resta', async () => {
  const conns = [];
  const s = await startServer({ ...QUICK, AISSTREAM_RETIRE_MIN_SPAN_MS: '0' }, refusing(conns), { subscribe: false });
  try {
    await waitFor(() => conns.length >= 6, 'sei tentativi rifiutati', 8000);
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).health.alerts.some(x => x.code === 'disconnected'), 'disconnected', 4000);
    assert.equal(st.sources.aisstream.retired, null);
    assert.notEqual(st.sources.aisstream.state, 'retired');
    assert.match(st.error, /503/);
    assert.match(s.log(), /salute: inizia disconnected/);
  } finally { await s.stop(); }
});

test('revisione 1: 5 ECONNREFUSED (porta chiusa) non mandano in pensione; disconnected ed errore restano', async () => {
  const port = await freePort();
  const s = await startServer({ ...QUICK, AISSTREAM_RETIRE_MIN_SPAN_MS: '0', AISSTREAM_URL: `ws://127.0.0.1:${port}` }, {}, { subscribe: false });
  try {
    await waitFor(() => (s.log().match(/connessione chiusa/g) || []).length >= 5, 'cinque chiusure', 8000);
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).health.alerts.some(x => x.code === 'disconnected'), 'disconnected', 4000);
    assert.equal(st.sources.aisstream.retired, null);
    assert.match(st.error, /ECONNREFUSED/);
    const b = await s.getJson('/api/locations?fmt=2');
    assert.match(AL.statusNote({ st: b.status }), /^ · Mondo: aisstream\.io: .*ECONNREFUSED/, 'la pagina mostra l\'errore, non «nessuna fonte attiva»');
  } finally { await s.stop(); }
});

test('revisione 1: {error} ripetuto (chiave non valida) tiene l\'avviso e l\'errore, anche in pensione per chiusure vuote', async () => {
  const conns = [];
  const s = await startServer({ ...QUICK, AISSTREAM_RETIRE_MIN_SPAN_MS: '200' }, countAll(conns), { subscribe: false });
  acceptAndClose(s, conns, 'Api Key Is Not Valid');
  try {
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.aisstream.state === 'retired', 'pensione', 8000);
    assert.equal(st.sources.aisstream.retired.reason, 'empty-closes');
    await waitFor(async () => (st = await s.getJson('/api/status')).health.alerts.some(x => x.code === 'disconnected'), 'disconnected', 4000);
    assert.match(st.error, /Api Key Is Not Valid/);
    const b = await s.getJson('/api/locations?fmt=2');
    assert.match(b.status.error, /Api Key Is Not Valid/, 'anche nella vista della pagina');
  } finally { await s.stop(); }
});

test('pensione per ora di fine (AISSTREAM_END_AT nel passato): un tentativo all\'avvio e nessun altro', async () => {
  const conns = [];
  const s = await startServer({ ...QUICK, AISSTREAM_END_AT: '1000' }, refusing(conns), { subscribe: false });
  try {
    await waitFor(() => conns.length === 1, 'tentativo all\'avvio', 5000);
    await sleep(1200);   // oltre HEALTH_DISCONNECTED_MS: in pensione per l'ora di fine nessun avviso
    assert.equal(conns.length, 1, 'nessun altro tentativo entro un\'ora');
    const st = await s.getJson('/api/status');
    assert.equal(st.sources.aisstream.state, 'retired');
    assert.equal(st.sources.aisstream.retired.reason, 'end-date');
    assert.equal(st.sources.aisstream.endAt, 1000);
    assert.ok(st.sources.aisstream.retired.nextRetryAt - Date.now() > 3_500_000);
    assert.equal(st.error, null);
    assert.deepEqual(st.health.alerts, []);
    assert.doesNotMatch(s.log(), /salute: inizia/);
    assert.equal(st.sourcesIdle, true, 'nessuna fonte in connessione: la pagina dice «nessuna fonte attiva»');
    const b = await s.getJson('/api/locations?fmt=2');
    assert.deepEqual([b.status.connected, b.status.sourcesIdle, b.status.sources, b.status.credits], [false, true, [], []]);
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
    assert.deepEqual([st.credits, st.sourcesIdle], [[], true]);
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
async function fakeOpenWaters(features, code = 200) {
  const reqs = [];
  const srv = http.createServer((req, res) => {
    reqs.push(req.url);
    res.writeHead(code, { 'Content-Type': 'application/json' });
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

test('revisione 2: aisstream chiuso (ora di fine) e Open Waters in errore: la pagina vede l\'errore di Open Waters', async () => {
  const ow = await fakeOpenWaters(() => [], 429);
  const s = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: ow.url, OPENWATERS_CELL_MS: '300',
    AISSTREAM_END_AT: '1000' }, refusing([]), { subscribe: false });
  try {
    await s.getJson(`/api/locations?${BOX}`);
    let st;
    await waitFor(async () => /^Open Waters: troppe richieste \(429\)/.test((st = await s.getJson('/api/status')).error || ''), 'errore di Open Waters', 6000);
    assert.equal(st.sources.aisstream.retired.reason, 'end-date');
    assert.equal(st.connected, false);
  } finally { await s.stop(); await ow.close(); }
});

test('revisione 6: un doppione porta ancora nome, tipo, dimensioni e conta in msgTypes e salute; la posizione resta', async () => {
  const M2 = 247000031;
  let feats = () => [];
  const ow = await fakeOpenWaters(() => feats());
  const s = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: ow.url, OPENWATERS_CELL_MS: '300' });
  try {
    feats = () => [{ type: 'Feature', id: M2, geometry: { type: 'Point', coordinates: [8.9, 44.35] },
      properties: { mmsi: M2, kind: 'vessel', sog: 10, cog: 90, nav_status: 0, seen: new Date(Date.now() - 1000).toISOString(),
        msg_type: 'PositionReport' } }];
    await s.getJson(`/api/locations?${BOX}`);
    await waitFor(async () => (await s.getJson(`/api/locations?include=${M2}`)).features[0]?.properties.src === 'ow', 'nave da Open Waters', 5000);
    feats = () => [];
    // stessa nave da aisstream entro 5 s: doppione, ma con nome, tipo e dimensioni (ExtendedClassB)
    s.socket.send(JSON.stringify({ MessageType: 'ExtendedClassBPositionReport', MetaData: { MMSI: M2, ShipName: 'NOME AIS' },
      Message: { ExtendedClassBPositionReport: { Latitude: 44.35, Longitude: 8.9001, Sog: 10, Cog: 90, TrueHeading: 90, Type: 37,
        Dimension: { A: 8, B: 4, C: 2, D: 2 } } } }));
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.aisstream.dup === 1, 'doppione', 4000);
    const f = (await s.getJson(`/api/locations?include=${M2}`)).features[0];
    assert.equal(f.properties.src, 'ow', 'la posizione resta quella di Open Waters');
    assert.equal(f.geometry.coordinates[0], 8.9);
    assert.equal(f.properties.name, 'NOME AIS');
    assert.equal(f.properties.shipType, 37);
    assert.equal(f.properties.length, 12);
    assert.equal((await s.getJson(`/api/vessel?mmsi=${M2}`)).aisClass, 'B');
    assert.deepEqual(st.msgTypes, { ExtendedClassBPositionReport: 1 });
    assert.equal(st.health.thisMin + st.health.lastMin, 1);
    assert.equal(st.sources.aisstream.accepted, 0);
    assert.equal(st.rejected, 0);
    const cov = await s.getJson('/api/coverage?bbox=8.5,43.9,9.5,44.5&step=0.25');
    assert.equal(cov.rows.reduce((n, r) => n + r[2], 0), 1, 'solo il fix di Open Waters in copertura');
    assert.deepEqual((await s.getJson(`/api/track?mmsi=${M2}`)).rows.length, 1);
  } finally { await s.stop(); await ow.close(); }
});

test('revisione di 98a303e (1): una posizione più vecchia di Open Waters non riscrive nome né classe e non torna nei delta', async () => {
  const M3 = 247000032;
  let feats = () => [];
  const ow = await fakeOpenWaters(() => feats());
  const s = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: ow.url, OPENWATERS_CELL_MS: '300' });
  try {
    s.socket.send(JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: M3, ShipName: 'NOME AIS' },
      Message: { PositionReport: { Latitude: 44.36, Longitude: 8.9, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } }));
    await waitFor(async () => (await s.getJson(`/api/locations?include=${M3}`)).features.length === 1, 'nave da aisstream');
    const before = await s.getJson('/api/status');
    // Open Waters la rilegge più volte: posizione di 60 s prima, un altro nome, classe B
    feats = () => [{ type: 'Feature', id: M3, geometry: { type: 'Point', coordinates: [8.89, 44.36] },
      properties: { mmsi: M3, kind: 'vessel', name: 'NOME OW', sog: 10, cog: 90, nav_status: 0, msg_type: '18',
        seen: new Date(Date.now() - 60_000).toISOString() } }];
    await s.getJson(`/api/locations?${BOX}`);
    let st;
    await waitFor(async () => (st = await s.getJson('/api/status')).sources.openwaters.older >= 2, 'due letture più vecchie', 6000);
    const f = (await s.getJson(`/api/locations?include=${M3}`)).features[0];
    assert.equal(f.properties.name, 'NOME AIS');
    assert.equal(f.properties.src, undefined);
    assert.equal((await s.getJson(`/api/vessel?mmsi=${M3}`)).aisClass, 'A', 'classe invariata');
    assert.equal(st.delta.changed, before.delta.changed, 'nessun infoChanged');
  } finally { await s.stop(); await ow.close(); }
});

test('revisione di 98a303e (1): un doppione di una fonte esterna dà nome e tipo solo se mancano, mai la classe', async () => {
  const M4 = 247000033;
  let feats = () => [];
  const ow = await fakeOpenWaters(() => feats());
  const s = await startServer({ AIS_SOURCES: 'aisstream,openwaters', OPENWATERS_URL: ow.url, OPENWATERS_CELL_MS: '300' });
  try {
    s.socket.send(JSON.stringify({ MessageType: 'StandardClassBPositionReport', MetaData: { MMSI: M4 },
      Message: { StandardClassBPositionReport: { Latitude: 44.37, Longitude: 8.9, Sog: 10, Cog: 90, TrueHeading: 90 } } }));
    await waitFor(async () => (await s.getJson(`/api/locations?include=${M4}`)).features.length === 1, 'nave da aisstream');
    feats = () => [{ type: 'Feature', id: M4, geometry: { type: 'Point', coordinates: [8.9, 44.37] },
      properties: { mmsi: M4, kind: 'vessel', name: 'NOME OW', type: 37, sog: 10, cog: 90, nav_status: 0, msg_type: 'PositionReport',
        seen: new Date(Date.now() + 1000).toISOString() } }];
    await s.getJson(`/api/locations?${BOX}`);
    await waitFor(async () => (await s.getJson('/api/status')).sources.openwaters.dup >= 1, 'doppione', 6000);
    const f = (await s.getJson(`/api/locations?include=${M4}`)).features[0];
    assert.equal(f.properties.name, 'NOME OW', 'il nome mancava');
    assert.equal(f.properties.shipType, 37, 'il tipo mancava');
    assert.equal((await s.getJson(`/api/vessel?mmsi=${M4}`)).aisClass, 'B', 'la classe resta quella di aisstream');
  } finally { await s.stop(); await ow.close(); }
});

test('revisione di 98a303e (3, 4): durante il ripristino aisstream è «connecting»; senza chiave aisKeyMissing', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-fonti-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'vessels.json.gz'), gate = path.join(dir, 'apri');
  fs.writeFileSync(file, 'non valido');
  const s = await startServer({ SNAPSHOT_FILE: file, SNAPSHOT_TEST_GATE_LOAD: gate,
    NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'snapshot-lento.js'))}` }, {}, { subscribe: false });
  try {
    const st = await s.getJson('/api/status');
    assert.equal(st.sources.aisstream.state, 'connecting', 'prima del primo tentativo');
    assert.equal(st.sourcesIdle, false);
    const b = await s.getJson('/api/locations?fmt=2');
    assert.equal(b.status.sourcesIdle, false);
    assert.equal(AL.statusNote({ st: b.status }), ' · Mondo: connessione…');
    fs.writeFileSync(gate, '');
  } finally { await s.stop(); }
  const k = await startServer({ AISSTREAM_KEY: '' }, {}, { subscribe: false });
  try {
    await waitFor(async () => (await k.getJson('/api/status')).sources.aisstream.state === 'off', 'off');
    const b = await k.getJson('/api/locations?fmt=2');
    assert.deepEqual([b.status.sourcesIdle, b.status.aisKeyMissing], [true, true]);
    assert.equal(AL.statusNote({ st: b.status }), ' · Mondo: nessuna fonte attiva sul server (manca la chiave di aisstream; ora solo Baltico)');
  } finally { await k.stop(); }
});
