// Open Waters AIS via REST (Piano 88.2 e 90, openwaters.js): celle, conversione, poller con fetch finto e il vero server.js
// contro un finto Open Waters locale (nessuna rete esterna).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { cellsFor, cellBbox, toMessage, creditsOf, OpenWatersPoller, CELL_DEG } = require('../openwaters');
const AL = require('../public/ais-logic');
const { startServer, waitFor } = require('./helpers');

test('cellsFor: celle da 10° della vista, antimeridiano, viste troppo grandi e non valide', () => {
  assert.equal(CELL_DEG, 10);
  // Golfo di Genova: una cella (lat 40-50, lon 0-10)
  const one = cellsFor([8.5, 43.9, 9.5, 44.5]);
  assert.equal(one.length, 1);
  assert.equal(cellBbox(one[0]), '40,0,50,10');
  // Italia intera: lat 36-47 (2 righe) × lon 6-19 (2 colonne)
  assert.equal(cellsFor([6, 36, 19, 47]).length, 4);
  // attraverso l'antimeridiano: lon 175 → -175 = colonne 35 e 0
  const am = cellsFor([175, -20, -175, -15]);
  assert.deepEqual(am.map(cellBbox), ['-20,170,-10,180', '-20,-180,-10,-170']);
  // bordi: 90 e 180 restano nell'ultima cella, mai fuori griglia
  assert.deepEqual(cellsFor([179, 85, 180, 90]).map(cellBbox), ['80,170,90,180']);
  // mondo intero (o vista oltre maxCells): nessuna richiesta
  assert.equal(cellsFor([-180, -90, 180, 90]), null);
  assert.equal(cellsFor([0, 0, 40, 10], 3), null);
  assert.equal(cellsFor(null), null);
  assert.equal(cellsFor([0, 0, NaN, 1]), null);
  assert.deepEqual(cellsFor([0, 10, 1, 5]), [], 'sud oltre nord: niente');
});

test('toMessage: feature di /v1/vessels nel formato di aisstream con l\'ora vera', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const f = { type: 'Feature', id: 247123450, geometry: { type: 'Point', coordinates: [12.3355, 45.4312] },
    properties: { mmsi: 247123450, kind: 'vessel', name: 'LAGUNA PRIMA', type: 70, cog: 91.5, sog: 11.2, heading: 90,
      nav_status: 0, seen: '2026-12-01T11:58:00Z', msg_type: 'PositionReport' } };
  const r = toMessage(f, now);
  assert.equal(r.mmsi, 247123450);
  assert.equal(r.ts, now - 120_000);
  assert.equal(r.shipType, 70);
  assert.equal(r.msg.MetaData.ShipName, 'LAGUNA PRIMA');
  assert.deepEqual(r.msg.Message.PositionReport, { Latitude: 45.4312, Longitude: 12.3355, Sog: 11.2, Cog: 91.5, TrueHeading: 90,
    NavigationalStatus: 0, RateOfTurn: -128, RepeatIndicator: 0 });
  // campi assenti → valori AIS «non disponibile»; classe B dal tipo del messaggio (nome o numero)
  const b = toMessage({ geometry: { type: 'Point', coordinates: [10, 44] },
    properties: { mmsi: 247000001, seen: '2026-12-01T11:59:00Z', msg_type: '18' } }, now);
  assert.deepEqual(b.msg.Message.StandardClassBPositionReport,
    { Latitude: 44, Longitude: 10, Sog: 102.3, Cog: 360, TrueHeading: 511, NavigationalStatus: 15, RateOfTurn: -128, RepeatIndicator: 0 });
  assert.equal(b.shipType, null);
  // tipo 27: velocità e rotta intere con i loro «non disponibile»
  const lr = toMessage({ geometry: { type: 'Point', coordinates: [10, 44] },
    properties: { mmsi: 247000002, seen: '2026-12-01T11:59:00Z', msg_type: 'LongRangeAisBroadcastMessage', sog: 7.6 } }, now);
  assert.deepEqual(lr.msg.Message.LongRangeAisBroadcastMessage,
    { Latitude: 44, Longitude: 10, Sog: 8, Cog: 511, NavigationalStatus: 15, PositionLatency: false, RepeatIndicator: 0 });
  // ora nel futuro → adesso; non navi, MMSI, coordinate o ora non validi → null
  assert.equal(toMessage({ ...f, properties: { ...f.properties, seen: '2026-12-01T12:05:00Z' } }, now).ts, now);
  assert.equal(toMessage({ ...f, properties: { ...f.properties, kind: 'aton' } }, now), null);
  assert.equal(toMessage({ ...f, id: 0, properties: { ...f.properties, mmsi: 0 } }, now), null);
  assert.equal(toMessage({ ...f, geometry: { type: 'Point', coordinates: [null, 45] } }, now), null);
  assert.equal(toMessage({ ...f, properties: { ...f.properties, seen: 'ieri' } }, now), null);
  assert.equal(toMessage(null, now), null);
  // prua 511 o fuori intervallo, velocità ≥ 102,3 → n.d.
  const nd = toMessage({ ...f, properties: { ...f.properties, heading: 511, sog: 102.3, cog: 360 } }, now).msg.Message.PositionReport;
  assert.equal(nd.TrueHeading, 511); assert.equal(nd.Sog, 102.3); assert.equal(nd.Cog, 360);
});

test('creditsOf: testi di attribuzione senza HTML', () => {
  assert.deepEqual(creditsOf({ attribution: { a: 'Dati <b>AISHub</b>', b: { text: 'NLOD  Kystverket' }, c: 5 } }),
    ['Dati AISHub', 'NLOD Kystverket']);
  assert.deepEqual(creditsOf({}), []);
});

const okRes = body => ({ ok: true, status: 200, json: async () => body });
const flush = () => new Promise(r => setImmediate(r));

test('poller: una richiesta per cella ogni cellMs, tetto al minuto, User-Agent e token, 429 = pausa', async () => {
  const calls = [];
  let reply = () => okRes({ type: 'FeatureCollection', features: [{ id: 1 }] });
  const got = [];
  const p = new OpenWatersPoller({ base: 'https://x.test/', token: 'tok', userAgent: 'BoatRadar/1.0 (u)', perMin: 3, cellMs: 60_000,
    maxAgeS: 21600, maxAgeMovingS: 1800, fetchFn: async (url, o) => { calls.push({ url, h: o.headers }); return reply(); },
    onFeature: f => got.push(f) });
  let t = 1_000_000;
  assert.equal(p.want([6, 36, 19, 47], t), 4);
  assert.equal(p.tick(t), 3, 'al massimo perMin richieste al minuto');
  await flush();
  assert.equal(calls.length, 3);
  assert.match(calls[0].url, /^https:\/\/x\.test\/v1\/vessels\?bbox=30%2C0%2C40%2C10&kind=vessel&max_age=21600&max_age_moving=1800$/);
  assert.equal(calls[0].h['User-Agent'], 'BoatRadar/1.0 (u)');
  assert.equal(calls[0].h.Authorization, 'Bearer tok');
  assert.equal(got.length, 3);
  assert.equal(p.tick(t + 30_000), 0, 'tetto del minuto raggiunto');
  const first = new Set(calls.map(c => c.url));
  assert.equal(p.tick(t + 60_000), 3, 'dopo un minuto di nuovo 3, prima la cella mai chiesta');
  await flush();
  assert.ok(!first.has(calls[3].url), 'la quarta cella prima delle altre');
  assert.equal(p.tick(t + 61_000), 0);
  p.want([6, 36, 19, 47], t + 120_000);
  assert.equal(p.tick(t + 120_000), 3, 'di nuovo dovute dopo cellMs');
  await flush();
  assert.equal(p.stats(t + 120_000).active, true);
  // celle non più viste da wantMs: niente richieste
  assert.equal(p.tick(t + 120_000 + 6 * 60_000), 0);
  assert.equal(p.stats(t + 120_000 + 6 * 60_000).cells, 0);
  // 429: pausa e errore leggibile
  reply = () => ({ ok: false, status: 429, json: async () => ({}) });
  p.want([8.5, 43.9, 9.5, 44.5], t + 900_000);
  assert.equal(p.tick(t + 900_000), 1);
  await flush(); await flush();
  assert.match(p.stats(Date.now()).lastError, /429/);
  assert.ok(p.stats(Date.now()).pausedS > 0);
  // vista troppo grande: contata, nessuna cella
  assert.equal(p.want([-180, -90, 180, 90], t), null);
  assert.equal(p.stats(t).tooLarge, 1);
});

test('poller senza token: nessuna intestazione Authorization; errori di rete contati senza eccezioni', async () => {
  const seen = [];
  const p = new OpenWatersPoller({ userAgent: 'BoatRadar/1.0 (u)', fetchFn: async (url, o) => { seen.push(o.headers); throw new TypeError('fetch failed'); } });
  p.want([8.5, 43.9, 9.5, 44.5], 0);
  p.tick(0);
  await flush(); await flush();
  assert.equal(seen[0].Authorization, undefined);
  assert.equal(p.stats(0).errors, 1);
  assert.equal(p.stats(0).lastError, 'fetch failed');
});

// finto Open Waters: risponde a /v1/vessels con le navi date, registra le richieste
async function fakeOpenWaters(features) {
  const reqs = [];
  const srv = http.createServer((req, res) => {
    reqs.push({ url: req.url, ua: req.headers['user-agent'], auth: req.headers.authorization });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ type: 'FeatureCollection', features: features(), attribution: { aishub: 'AISHub contributors' } }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, reqs, close: () => new Promise(r => srv.close(r)) };
}

test('server.js con OPENWATERS_REST=1 e senza chiave aisstream: navi di Open Waters nella vista, src, stato e Fonte', async () => {
  const seen = () => new Date(Date.now() - 90_000).toISOString();
  const ow = await fakeOpenWaters(() => [
    { type: 'Feature', id: 247123450, geometry: { type: 'Point', coordinates: [8.9, 44.4] },
      properties: { mmsi: 247123450, kind: 'vessel', name: 'LAGUNA PRIMA', type: 70, sog: 11.2, cog: 91, heading: 90, nav_status: 0,
        seen: seen(), msg_type: 'PositionReport' } },
    { type: 'Feature', id: 247000003, geometry: { type: 'Point', coordinates: [9.1, 44.2] },
      properties: { mmsi: 247000003, kind: 'vessel', sog: 0, seen: seen(), msg_type: 'StandardClassBPositionReport' } },
    // troppo vecchia per la conservazione (7 giorni): scartata
    { type: 'Feature', id: 247000004, geometry: { type: 'Point', coordinates: [9.2, 44.3] },
      properties: { mmsi: 247000004, kind: 'vessel', sog: 0, seen: new Date(Date.now() - 7 * 86400e3).toISOString() } },
  ]);
  const s = await startServer({ AISSTREAM_KEY: '', OPENWATERS_REST: '1', OPENWATERS_URL: ow.url, OPENWATERS_TOKEN: '' },
    {}, { subscribe: false });
  try {
    const box = 'bbox=8.5,43.9,9.5,44.5';
    let fc = await s.getJson(`/api/locations?${box}`);
    await waitFor(async () => (fc = await s.getJson(`/api/locations?${box}`)).features.length === 2, 'navi di Open Waters', 8000);
    const a = fc.features.find(f => f.mmsi === 247123450).properties;
    assert.equal(a.name, 'LAGUNA PRIMA');
    assert.equal(a.shipType, 70);
    assert.equal(a.heading, 90);
    assert.equal(a.src, 'ow');
    assert.ok(Math.abs(Date.now() - a.timestampExternal - 90_000) < 5_000, 'ora vera della posizione, non di arrivo');
    const b = fc.features.find(f => f.mmsi === 247000003).properties;
    assert.equal(b.cls, 'B');
    assert.equal(b.heading, undefined, 'prua n.d. omessa');
    // richiesta: una cella, User-Agent del progetto, niente token
    assert.equal(ow.reqs.length, 1);
    assert.match(ow.reqs[0].url, /^\/v1\/vessels\?bbox=40%2C0%2C50%2C10&kind=vessel&max_age=\d+&max_age_moving=\d+$/);
    assert.match(ow.reqs[0].ua, /^BoatRadar\/[\d.]+ \(https:\/\/github\.com\/lorenzomp7\/BoatRadar\)$/);
    assert.equal(ow.reqs[0].auth, undefined);
    // fmt=2: colonna src in coda e stato per la pagina «con chiave e collegato» anche senza aisstream
    const b2 = await s.getJson(`/api/locations?${box}&fmt=2`);
    const row = b2.rows.find(r => r[0] === 247123450);
    assert.equal(row[AL.LOC_COLS.indexOf('src')], 'ow');
    assert.equal(b2.status.hasKey, true);
    assert.equal(b2.status.connected, true);
    assert.equal(AL.decodeLocations(b2).features.find(f => f.mmsi === 247123450)?.properties.src, 'ow');
    const st = await s.getJson('/api/status');
    assert.equal(st.hasKey, true);
    assert.equal(st.connected, true);
    assert.equal(st.openwaters.ok, 1);
    assert.equal(st.openwaters.active, true);
    assert.deepEqual(st.openwaters.credits, ['AISHub contributors']);
    // una vista del mondo intero non chiede niente a Open Waters
    await s.getJson('/api/locations');
    await new Promise(r => setTimeout(r, 1300));
    assert.equal(ow.reqs.length, 1);
  } finally { await s.stop(); await ow.close(); }
});

test('server.js senza OPENWATERS_REST: Open Waters spento, nessuna colonna src valorizzata', async () => {
  const s = await startServer();
  try {
    const st = await s.getJson('/api/status');
    assert.equal(st.openwaters, null);
    s.socket.send(JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: 247000010, ShipName: 'A' },
      Message: { PositionReport: { Latitude: 44, Longitude: 9, Sog: 5, Cog: 10, TrueHeading: 10, NavigationalStatus: 0 } } }));
    let fc;
    await waitFor(async () => (fc = await s.getJson('/api/locations?include=247000010')).features.length === 1, 'nave');
    assert.equal(fc.features[0].properties.src, undefined);
  } finally { await s.stop(); }
});

test('la pagina scrive «Open Waters AIS» come fonte e lo cita nell\'attribuzione', () => {
  assert.match(AL.SOURCE_LABEL.openwaters, /^Open Waters AIS \(fonti: Kystverket NLOD, AISHub/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  assert.match(html, /p\.src === 'ow' && p\.source === 'aisstream' \? 'openwaters'/);
  assert.match(html, /aisstream\.io, <a href="https:\/\/openwaters\.io\/ais\/" rel="noopener">Open Waters<\/a>, Fintraffic/);
});

test('openwaters.js è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render e controllato da node --check', () => {
  const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
  assert.match(read('Dockerfile'), /COPY [^\n]*\bopenwaters\.js\b/);
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml'])
    assert.match(read(f), /\bopenwaters\.js\b/, f);
  assert.match(read('.github/workflows/test.yml'), /node --check openwaters\.js/);
  const r = read('render.yaml');
  assert.match(r, /key: OPENWATERS_REST\n\s+value: "1"/);
  assert.match(r, /key: OPENWATERS_TOKEN\n\s+sync: false/);
  assert.doesNotMatch(r, /OPENWATERS_TOKEN\n\s+value:/, 'il token non va mai scritto nel file');
});
