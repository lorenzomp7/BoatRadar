// Open Waters AIS via REST (Piano 88.2 e 90, openwaters.js): celle, conversione, poller con fetch finto e il vero server.js
// contro un finto Open Waters locale (nessuna rete esterna).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { cellsFor, cellBbox, toMessage, creditsOf, OpenWatersPoller, CELL_DEG, TRACK_DEFAULTS, trackPath, isoSeconds, trackQuery,
  toTrackRows, parseUtc, create } = require('../sources/openwaters');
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
  // vista oltre maxCells (revisione 1): le celle più vicine al centro, non nessuna
  const world = cellsFor([-180, -90, 180, 90]);
  assert.equal(world.length, 12);
  const med = cellsFor([-10, 25, 40, 50]).map(cellBbox);   // Mediterraneo e Europa: 3 righe × 5 colonne = 15 celle
  assert.equal(med.length, 12);
  assert.ok(med.includes('30,10,40,20') && med.includes('40,10,50,20'), 'le celle centrali restano');
  assert.ok(!med.includes('20,-10,30,0'), 'un angolo resta fuori');
  // attraverso l'antimeridiano il centro è a ±180
  const amWide = cellsFor([150, -30, -150, 30], 4).map(cellBbox);
  assert.deepEqual(amWide.sort(), ['-10,-180,0,-170', '-10,170,0,180', '0,-180,10,-170', '0,170,10,180']);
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
  // ora fino a 60 s nel futuro → adesso, oltre → scartata; non navi, MMSI, coordinate o ora non validi → null
  assert.equal(toMessage({ ...f, properties: { ...f.properties, seen: '2026-12-01T12:00:30Z' } }, now).ts, now);
  assert.equal(toMessage({ ...f, properties: { ...f.properties, seen: '2026-12-01T12:05:00Z' } }, now), null);
  assert.equal(r.sog, 11.2); assert.equal(r.navStat, 0);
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
  // vista troppo grande: contata, le 12 celle centrali
  assert.equal(p.want([-180, -90, 180, 90], t), 12);
  assert.equal(p.stats(t).tooLarge, 1);
  assert.equal(p.want(null, t), null);
});

test('poller: 403 senza token = limite (1 min), 401 o 403 con il token = token rifiutato (10 min)', async () => {
  const mk = token => new OpenWatersPoller({ userAgent: 'u', token, fetchFn: async () => ({ ok: false, status: 403, json: async () => ({}) }) });
  for (const [token, re, minS, maxS] of [['', /^richiesta rifiutata \(403\)/, 1, 60], ['tok', /^token rifiutato \(403\)/, 61, 600]]) {
    const p = mk(token);
    p.want([8.5, 43.9, 9.5, 44.5], 0); p.tick(0);
    await flush(); await flush();
    const st = p.stats(Date.now());
    assert.match(st.lastError, re);
    assert.ok(st.pausedS >= minS && st.pausedS <= maxS, `pausa ${st.pausedS} s`);
  }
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

// --- Piano 88.4: scia da /v1/vessels/{mmsi}/track ---------------------------------------------------------------------
const OWC = 'Open Waters AIS (https://openwaters.io/ais/)';
const trackFeature = (coords, times, extra = {}) => ({ type: 'Feature', id: 247123450,
  geometry: coords.length === 1 ? { type: 'Point', coordinates: coords[0] } : { type: 'LineString', coordinates: coords },
  properties: { mmsi: 247123450, from: '', to: '', interval: 300, points: coords.length, simplified: false, truncated: false,
    times, sog: coords.map(() => 10), cog: coords.map(() => 90), heading: coords.map(() => null), nav_status: coords.map(() => 0),
    ...extra }, attribution: { aishub: `${OWC}. AISHub (https://www.aishub.net)` } });

test('Piano 88.4: trackPath con 9 cifre, isoSeconds senza millesimi, trackQuery', () => {
  assert.equal(trackPath(247123450), '/v1/vessels/247123450/track');
  assert.equal(trackPath(1234567), '/v1/vessels/001234567/track', '7 cifre = IMO per Open Waters: zeri davanti');
  assert.equal(trackPath(5), '/v1/vessels/000000005/track');
  assert.equal(isoSeconds(Date.parse('2026-12-10T08:00:00.987Z')), '2026-12-10T08:00:00Z');
  assert.equal(trackQuery({ from: Date.parse('2026-12-09T20:00:00.5Z') }), 'from=2026-12-09T20:00:00Z&interval=300&limit=200');
  assert.equal(trackQuery({ from: 0, intervalS: 60, limit: 10 }), 'from=1970-01-01T00:00:00Z&interval=60&limit=10');
  assert.deepEqual({ intervalS: TRACK_DEFAULTS.intervalS, limit: TRACK_DEFAULTS.limit, perMin: TRACK_DEFAULTS.perMin },
    { intervalS: 300, limit: 200, perMin: 20 });
});

test('Piano 88.4: toTrackRows, LineString, Point, null, lunghezze diverse, n.d., ore future, arrotondamenti', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const f = trackFeature([[9.123456, 44.1], [9.2, 44.2], [9.3, 44.3]], ['2026-12-10T08:00:00Z', '2026-12-10T08:05:00Z', '2026-12-10T08:10:00Z'],
    { sog: [10.06, null, 102.3], cog: [359.6, 360, 12.4] });
  const r = toTrackRows(f, now);
  assert.deepEqual(r.rows, [[Date.parse('2026-12-10T08:00:00Z'), 9.12346, 44.1, 10.1, 0], [Date.parse('2026-12-10T08:05:00Z'), 9.2, 44.2, null, null],
    [Date.parse('2026-12-10T08:10:00Z'), 9.3, 44.3, null, 12]]);
  assert.deepEqual(r.credits, [`${OWC}. AISHub (https://www.aishub.net)`]);
  assert.equal(r.truncated, false);
  // Point: una riga
  assert.equal(toTrackRows(trackFeature([[9, 44]], ['2026-12-10T08:00:00Z']), now).rows.length, 1);
  // geometria null: nessuna riga (nessuna posizione), non un errore
  assert.deepEqual(toTrackRows({ ...trackFeature([[9, 44]], []), geometry: null }, now).rows, []);
  // array di lunghezze diverse: solo gli indici che ci sono in tutti
  assert.equal(toTrackRows(trackFeature([[9, 44], [9.1, 44.1], [9.2, 44.2]], ['2026-12-10T08:00:00Z', '2026-12-10T08:05:00Z']), now).rows.length, 2);
  assert.equal(toTrackRows(trackFeature([[9, 44], [9.1, 44.1]], ['2026-12-10T08:00:00Z', '2026-12-10T08:05:00Z'], { sog: [1] }), now).rows.length, 1);
  // ore: oltre 60 s nel futuro scartate, entro 60 s riportate ad adesso; non valide scartate; fuori ordine e doppioni
  const g = toTrackRows(trackFeature([[9, 44], [9.1, 44.1], [9.2, 44.2], [9.3, 44.3], [9.4, 44.4]],
    ['2026-12-10T12:00:30Z', '2026-12-10T12:05:00Z', 'ieri', '2026-12-10T07:00:00Z', '2026-12-10T07:00:00Z']), now);
  assert.deepEqual(g.rows.map(x => [x[0], x[1]]), [[Date.parse('2026-12-10T07:00:00Z'), 9.4], [now, 9]]);
  // coordinate non valide scartate
  assert.equal(toTrackRows(trackFeature([[200, 44], [9, 95], [null, 44], [9, 44]], Array(4).fill('2026-12-10T08:00:00Z')), now).rows.length, 1);
  // non una Feature (FeatureCollection, testo, null) o geometria di altro tipo → null
  assert.equal(toTrackRows({ type: 'FeatureCollection', features: [] }, now), null);
  assert.equal(toTrackRows(null, now), null);
  assert.equal(toTrackRows('x', now), null);
  assert.equal(toTrackRows({ ...trackFeature([[9, 44]], []), geometry: { type: 'Polygon', coordinates: [] } }, now), null);
  assert.equal(toTrackRows(trackFeature([[9, 44]], ['2026-12-10T08:00:00Z'], { truncated: true }), now).truncated, true);
});

const trackRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
function trackPoller(reply, opts = {}) {
  const calls = [];
  const p = new OpenWatersPoller({ base: 'https://x.test', userAgent: 'BoatRadar/1.0 (u)', ...opts,
    fetchFn: async (url, o) => { calls.push({ url, h: o.headers }); return reply(url); } });
  return { p, calls };
}
const okTrack = () => trackRes(200, trackFeature([[9, 44], [9.1, 44.1]], [new Date(Date.now() - 2 * 3600e3).toISOString(),
  new Date(Date.now() - 3600e3).toISOString()]));

test('Piano 88.4: poller, URL, User-Agent e Bearer; cache ok 15 min; 404 → none in cache; una sola richiesta per due insieme', async () => {
  const { p, calls } = trackPoller(okTrack, { token: 'tk' });
  const now = Date.now(), from = now - 12 * 3600e3;
  const [a, b] = await Promise.all([p.trackFor(247123450, now, { from }), p.trackFor(247123450, now, { from })]);
  assert.equal(calls.length, 1, 'due richieste insieme per la stessa nave = una fetch');
  assert.equal(a.state, 'ok'); assert.equal(b.state, 'ok');
  assert.equal(a.rows.length, 2);
  assert.match(a.credits[0], /^Open Waters AIS/);
  assert.equal(calls[0].url, `https://x.test/v1/vessels/247123450/track?from=${isoSeconds(from)}&interval=300&limit=200`);
  assert.equal(calls[0].h['User-Agent'], 'BoatRadar/1.0 (u)');
  assert.equal(calls[0].h.Authorization, 'Bearer tk');
  // in cache per 15 min, poi di nuovo
  assert.equal((await p.trackFor(247123450, now + 14 * 60_000, { from })).state, 'ok');
  assert.equal(calls.length, 1);
  assert.equal(p.stats(now).tracks.cached, 1);
  await p.trackFor(247123450, now + 15 * 60_000, { from });
  assert.equal(calls.length, 2);
  // 404 → none, in cache 30 min
  const nf = trackPoller(() => trackRes(404, { error: 'unknown vessel' }));
  assert.equal((await nf.p.trackFor(1, now)).state, 'none');
  assert.equal((await nf.p.trackFor(1, now + 29 * 60_000)).state, 'none');
  assert.equal(nf.calls.length, 1);
  assert.equal(nf.p.stats(now).tracks.none, 1);
  // senza token nessuna intestazione Authorization
  const anon = trackPoller(okTrack);
  await anon.p.trackFor(2, now);
  assert.equal(anon.calls[0].h.Authorization, undefined);
});

test('Piano 88.4: poller, 20 scie al minuto poi limited senza richiesta; al più 2 in volo', async () => {
  const { p, calls } = trackPoller(okTrack);
  const now = Date.now();
  for (let i = 1; i <= 20; i++) assert.equal((await p.trackFor(i, now)).state, 'ok');
  assert.equal((await p.trackFor(21, now + 1000)).state, 'limited');
  assert.equal(calls.length, 20, 'nessuna richiesta oltre il budget');
  assert.equal(p.stats(now + 1000).tracks.lastMin, 20);
  assert.equal(p.stats(now + 1000).tracks.limited, 1);
  assert.equal((await p.trackFor(21, now + 60_001)).state, 'ok', 'il minuto dopo di nuovo');
  // in volo: la terza nave aspetta
  let release;
  const slow = trackPoller(() => new Promise(r => { release = () => r(okTrack()); }));
  const w1 = slow.p.trackFor(1, now, { waitMs: 20 }), w2 = slow.p.trackFor(2, now, { waitMs: 20 });
  assert.equal((await slow.p.trackFor(3, now, { waitMs: 20 })).state, 'limited');
  assert.equal((await w1).state, 'pending');
  assert.equal((await w2).state, 'pending');
  assert.equal(slow.p.stats(now).tracks.pending, 2);
  release();
});

test('Piano 88.4: poller, pending che poi riempie la cache', async () => {
  let release;
  const { p, calls } = trackPoller(() => new Promise(r => { release = () => r(okTrack()); }));
  const now = Date.now();
  assert.equal((await p.trackFor(7, now, { waitMs: 30 })).state, 'pending');
  release();
  await sleepMs(10);
  const r = await p.trackFor(7, now + 1000, { waitMs: 30 });
  assert.equal(r.state, 'ok');
  assert.equal(r.rows.length, 2);
  assert.equal(calls.length, 1);
});

test('Piano 88.4: poller, 429 → pausa condivisa (celle ferme un minuto), stato della fonte e lastError invariati', async () => {
  const { p, calls } = trackPoller(url => (url.includes('/track') ? trackRes(429, {}) : trackRes(200, { type: 'FeatureCollection', features: [] })));
  const now = Date.now();
  // le celle hanno risposto: fonte attiva
  p.want([8.5, 43.9, 9.5, 44.5], now); p.tick(now); await flush(); await flush();
  assert.equal(p.ok(Date.now()), true);
  const r = await p.trackFor(9, Date.now());
  assert.equal(r.state, 'limited');
  assert.equal(p.st.lastError, null, 'gli errori della scia non toccano st.lastError');
  assert.equal(p.ok(Date.now()), true);
  const st = p.stats(Date.now());
  assert.ok(st.pausedS > 0 && st.pausedS <= 60, `pausa ${st.pausedS} s`);
  assert.equal(st.pausedBy, 'track');
  assert.match(st.tracks.lastError, /429/);
  // celle ferme per il minuto (cella dovuta di nuovo dopo cellMs, ma la pausa la blocca)
  const n = calls.length;
  p.want([8.5, 43.9, 9.5, 44.5], Date.now() + 61_000);
  assert.equal(p.tick(Date.now() + 59_000), 0, 'celle ferme durante la pausa');
  assert.equal(calls.length, n);
  // scie: anche loro in pausa, senza richiesta
  assert.equal((await p.trackFor(10, Date.now())).state, 'limited');
  assert.equal(calls.length, n);
  // l'adattatore: stato della fonte non 'paused' per una pausa delle scie
  const ctx = { env: { OPENWATERS_URL: 'https://x.test' }, now: () => Date.now(), userAgent: 'u', changed() {}, emit() {} };
  const src = create(ctx);
  src.poller.pause(Date.now(), 60_000, 'track');
  assert.notEqual(src.stats(Date.now()).state, 'paused');
  src.poller.pause(Date.now(), 120_000, 'cells');
  assert.equal(src.stats(Date.now()).state, 'paused');
  assert.equal(typeof src.trackFor, 'function');
});

test('Piano 88.4: poller, 503 → off 10 min per tutte; 5xx, JSON non valido, FeatureCollection → error 2 min; 401 con token → 10 min', async () => {
  const now = Date.now();
  const off = trackPoller(() => trackRes(503, null));
  assert.equal((await off.p.trackFor(1, now)).state, 'off');
  assert.equal((await off.p.trackFor(2, now + 1000)).state, 'off', 'off anche per le altre navi');
  assert.equal(off.calls.length, 1);
  assert.equal(off.p.stats(now).tracks.offS, 600);
  assert.equal((await off.p.trackFor(2, now + 10 * 60_000)).state, 'off', 'dopo 10 min di nuovo una richiesta');
  assert.equal(off.calls.length, 2);
  for (const reply of [() => trackRes(500, null), () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } }),
    () => trackRes(200, { type: 'FeatureCollection', features: [] }), () => { throw new TypeError('fetch failed'); }]) {
    const e = trackPoller(reply);
    assert.equal((await e.p.trackFor(1, now)).state, 'error');
    assert.equal((await e.p.trackFor(1, now + 119_000)).state, 'error', 'in cache 2 min');
    assert.equal(e.calls.length, 1);
    await e.p.trackFor(1, now + 120_000);
    assert.equal(e.calls.length, 2);
    assert.equal(e.p.st.lastError, null);
    assert.ok(e.p.stats(now).tracks.errors >= 1);
  }
  const auth = trackPoller(() => trackRes(401, null), { token: 'tk' });
  assert.equal((await auth.p.trackFor(1, now)).state, 'error');
  const st = auth.p.stats(Date.now());
  assert.ok(st.pausedS > 60 && st.pausedS <= 600, `pausa ${st.pausedS} s`);
  assert.match(st.tracks.lastError, /token rifiutato \(401\)/);
});

test('Piano 88.4 (QA 7): ore di /track senza fuso lette come UTC, non nel fuso del processo; al più max righe (QA 2)', () => {
  assert.equal(parseUtc('2026-12-10T08:00:00'), Date.parse('2026-12-10T08:00:00Z'));
  assert.equal(parseUtc('2026-12-10T08:00'), Date.parse('2026-12-10T08:00:00Z'));
  assert.equal(parseUtc('2026-12-10 08:00:00.5'), Date.parse('2026-12-10T08:00:00.500Z'));
  assert.equal(parseUtc('2026-12-10T08:00:00+01:00'), Date.parse('2026-12-10T07:00:00Z'), 'con lo scostamento resta il suo');
  assert.equal(parseUtc('2026-12-10T08:00:00Z'), Date.parse('2026-12-10T08:00:00Z'));
  assert.ok(Number.isNaN(parseUtc('ieri')) && Number.isNaN(parseUtc(5)) && Number.isNaN(parseUtc(null)));
  const now = Date.parse('2026-12-10T12:00:00Z');
  const r = toTrackRows(trackFeature([[9, 44], [9.1, 44.1]], ['2026-12-10T08:00:00', '2026-12-10T08:05:00']), now);
  assert.deepEqual(r.rows.map(x => x[0]), [Date.parse('2026-12-10T08:00:00Z'), Date.parse('2026-12-10T08:05:00Z')]);
  const many = toTrackRows(trackFeature([[9, 44], [9.1, 44.1], [9.2, 44.2]],
    ['2026-12-10T08:00:00Z', '2026-12-10T08:05:00Z', '2026-12-10T08:10:00Z']), now, 2);
  assert.deepEqual(many.rows.map(x => x[1]), [9.1, 9.2], 'le più recenti');
});

test('Piano 88.4 (QA 2): corpo di /track oltre maxBytes (2 MB di default) → error senza leggerlo tutto; Content-Length oltre → nemmeno una lettura', async () => {
  assert.equal(TRACK_DEFAULTS.maxBytes, 2 * 1024 * 1024);
  const now = Date.now();
  // Content-Length oltre il tetto: rifiutata prima di leggere (stream mai letto, annullato)
  let pulled = 0, cancelled = 0;
  const big = () => new Response(new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(400)); }, cancel() { cancelled++; } }),
    { status: 200, headers: { 'Content-Length': '5000' } });
  const a = trackPoller(big, { track: { maxBytes: 1000 } });
  const ra = await a.p.trackFor(1, now);
  assert.equal(ra.state, 'error');
  assert.equal(cancelled, 1, 'corpo annullato');
  assert.ok(pulled <= 1, `letture ${pulled}`);
  assert.match(a.p.stats(now).tracks.lastError, /oltre/);
  assert.equal(a.p.stats(now).tracks.tooLarge, 1);
  assert.equal((await a.p.trackFor(1, now + 60_000)).state, 'error', 'in cache come gli altri errori');
  assert.equal(a.calls.length, 1);
  // senza Content-Length (gzip, chunked): letto a pezzi, fermo appena supera il tetto
  pulled = 0; cancelled = 0;
  const endless = () => new Response(new ReadableStream({ pull(c) { pulled++; c.enqueue(new TextEncoder().encode('['.repeat(400))); },
    cancel() { cancelled++; } }), { status: 200 });
  const b = trackPoller(endless, { track: { maxBytes: 1000 } });
  assert.equal((await b.p.trackFor(2, now)).state, 'error');
  assert.ok(pulled >= 3 && pulled <= 5, `letture ${pulled}`);
  assert.equal(cancelled, 1);
  // sotto il tetto, con lo stream vero: ok
  const body = JSON.stringify(trackFeature([[9, 44]], [new Date(now - 3600e3).toISOString()]));
  const c = trackPoller(() => new Response(body, { status: 200, headers: { 'Content-Type': 'application/geo+json' } }));
  const rc = await c.p.trackFor(3, now);
  assert.equal(rc.state, 'ok');
  assert.equal(rc.rows.length, 1);
  // fetch finto senza stream né text, sotto e sopra il tetto
  const d = trackPoller(() => trackRes(200, { type: 'Feature', geometry: null, properties: { pad: 'x'.repeat(2000) } }), { track: { maxBytes: 1000 } });
  assert.equal((await d.p.trackFor(4, now)).state, 'error');
});

test('Piano 88.4 (revisione 5): 403 senza token su /track → limited e pausa di 1 min condivisa, nessuna richiesta durante', async () => {
  const { p, calls } = trackPoller(() => trackRes(403, null));
  const now = Date.now();
  assert.equal((await p.trackFor(1, now)).state, 'limited');
  const st = p.stats(Date.now());
  assert.ok(st.pausedS > 55 && st.pausedS <= 60, `pausa ${st.pausedS} s`);
  assert.equal(st.pausedBy, 'track');
  assert.equal(st.pauseReason, null, 'un limite non è un motivo da mostrare');
  assert.match(st.tracks.lastError, /403/);
  assert.equal((await p.trackFor(2, Date.now())).state, 'limited');
  assert.equal(calls.length, 1, 'in pausa nessuna richiesta');
  assert.equal(p.tick(Date.now()), 0);
  assert.equal(p.trackCached(1, Date.now()), null, 'un limite non va in cache');
});

test('Piano 88.4 (QA 6): 401 o 403 con il token su /track → fonte in pausa (\'paused\') con il motivo, anche dopo un 429', async () => {
  for (const status of [401, 403]) {
    const ctx = { env: { OPENWATERS_URL: 'https://x.test', OPENWATERS_TOKEN: 'tk' }, now: () => Date.now(), userAgent: 'u', changed() {}, emit() {} };
    const src = create(ctx);
    src.poller.fetchFn = async () => trackRes(status, null);
    assert.equal(src.stats(Date.now()).state, 'connecting');
    assert.equal((await src.trackFor(1, Date.now())).state, 'error');
    const st = src.stats(Date.now());
    assert.equal(st.state, 'paused');
    assert.equal(st.error, `token rifiutato (${status}): controlla OPENWATERS_TOKEN`);
    assert.equal(src.error(), st.error, 'error() per la riga di stato');
    assert.equal(src.poller.st.lastError, null, 'st.lastError resta delle celle');
    // un 429 dopo (pausa più corta: niente) e una pausa 'track' più lunga non tolgono il motivo
    src.poller.pause(Date.now(), 60_000, 'track');
    src.poller.pause(Date.now(), 11 * 60_000, 'track');
    assert.equal(src.stats(Date.now()).state, 'paused');
    assert.match(src.stats(Date.now()).error, /token rifiutato/);
    // finita la pausa: nessun motivo
    assert.equal(src.poller.pauseText(Date.now() + 12 * 60_000), null);
  }
});

test('Piano 88.4: poller, cache di al più maxEntries scie (la meno usata esce)', async () => {
  const { p } = trackPoller(okTrack, { track: { maxEntries: 3, perMin: 100 } });
  const now = Date.now();
  for (const m of [1, 2, 3]) await p.trackFor(m, now);
  await p.trackFor(1, now);   // la 1 torna la più usata
  await p.trackFor(4, now);
  assert.deepEqual([...p.tracks.keys()], [3, 1, 4]);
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
  // gruppo 6: fonte della riga «Fonte» da sourceKey (src 'ow' → openwaters) e attribuzione da creditsHtml (test/pagina-fonti.test.js)
  assert.match(html, /row\('Fonte', [^\n]*\(sourceKey\(p\)\)\)/);
  assert.equal(AL.sourceKey({ source: 'aisstream', src: 'ow' }), 'openwaters');
  assert.match(AL.creditsHtml(['openwaters']), /<a href="https:\/\/openwaters\.io\/ais\/" rel="noopener">Open Waters<\/a>, Fintraffic/);
  assert.match(html, /ctl\.addAttribution\(html\)/);
});

// gruppo 6: openwaters.js è in sources/; gli elenchi (Dockerfile, paths, buildFilter, node --check) li controlla il test
// generico di test/fonti.test.js
test('render.yaml: Open Waters acceso su Render, token mai nel file', () => {
  const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
  const r = read('render.yaml');
  assert.match(r, /key: OPENWATERS_REST\n\s+value: "1"/);
  assert.match(r, /key: OPENWATERS_TOKEN\n\s+sync: false/);
  assert.doesNotMatch(r, /OPENWATERS_TOKEN\n\s+value:/, 'il token non va mai scritto nel file');
});

// Revisione 1: finto Open Waters con navi che cambiano nel tempo e celle richieste ogni 300 ms
async function owServer(env = {}) {
  let feats = [];
  const ow = await fakeOpenWaters(() => feats);
  const s = await startServer({ AISSTREAM_KEY: '', OPENWATERS_REST: '1', OPENWATERS_URL: ow.url, OPENWATERS_TOKEN: '',
    OPENWATERS_CELL_MS: '300', ...env }, {}, { subscribe: false });
  return { s, ow, set: f => { feats = f; }, stop: async () => { await s.stop(); await ow.close(); } };
}
const feat = (mmsi, lon, lat, agoMs, props = {}) => ({ type: 'Feature', id: mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, kind: 'vessel', sog: 10, cog: 90, nav_status: 0, seen: new Date(Date.now() - agoMs).toISOString(),
    msg_type: 'PositionReport', ...props } });
const BOX = 'bbox=8.5,43.9,9.5,44.5';

test('revisione 1: le navi di Open Waters arrivano nei delta (since=) anche con l\'ora vera nel passato', async () => {
  const t = await owServer();
  try {
    const first = await t.s.getJson(`/api/locations?${BOX}&fmt=2`);   // vista vuota: la cella parte adesso
    assert.equal(first.rows.length, 0);
    t.set([feat(247000100, 8.9, 44.3, 60_000)]);
    let d;
    await waitFor(async () => (d = await t.s.getJson(`/api/locations?${BOX}&fmt=2&since=${first.time}&boot=${first.boot}`))
      .rows.some(r => r[0] === 247000100), 'nave nel delta', 8000);
    assert.equal(d.full, false);
    const ago = d.rows.find(r => r[0] === 247000100)[AL.LOC_COLS.indexOf('ago')];
    assert.ok(ago >= 55_000, `età vera della posizione (${ago} ms)`);
    // la nave si sposta (posizione più nuova ma sempre nel passato): il delta dopo ha la longitudine nuova
    t.set([feat(247000100, 8.91, 44.3, 20_000)]);
    let d2;
    await waitFor(async () => (d2 = await t.s.getJson(`/api/locations?${BOX}&fmt=2&since=${d.time}&boot=${d.boot}`))
      .rows.some(r => r[0] === 247000100 && r[1] === 8.91), 'spostamento nel delta', 8000);
  } finally { await t.stop(); }
});

test('revisione 1: la stessa feature riletta non conferma un salto impossibile', async () => {
  const t = await owServer();
  try {
    t.set([feat(247000101, 8.6, 44.3, 60_000)]);
    await t.s.getJson(`/api/locations?${BOX}`);
    await waitFor(async () => (await t.s.getJson('/api/locations?include=247000101')).features.length === 1, 'prima posizione', 8000);
    t.set([feat(247000101, 9.4, 44.3, 30_000)]);   // ~19 NM in 30 s: salto impossibile
    await waitFor(async () => (await t.s.getJson('/api/status')).rejected >= 1, 'salto scartato', 8000);
    await new Promise(r => setTimeout(r, 1500));   // la cella si richiede più volte con la stessa feature
    const fc = await t.s.getJson('/api/locations?include=247000101');
    assert.equal(fc.features[0].geometry.coordinates[0], 8.6, 'il salto non è stato «confermato» dalla stessa feature');
  } finally { await t.stop(); }
});

test('revisione 1: radiofari esclusi, posizioni già scadute scartate, ore non credibili scartate', async () => {
  const t = await owServer();
  try {
    t.set([
      feat(970123456, 8.9, 44.4, 5 * 3600e3, { nav_status: 14 }),      // AIS-SART di 5 h fa: niente allarme
      feat(247000102, 8.8, 44.3, 2 * 3600e3, { sog: 8 }),              // in moto, 2 h fa: oltre i 30 min
      feat(247000103, 8.7, 44.2, 2 * 3600e3, { sog: 0, nav_status: 5 }), // ormeggiata, 2 h fa: dentro le 6 h
      feat(247000104, 8.6, 44.2, -10 * 60_000),                         // 10 min nel futuro
    ]);
    let fc;
    await t.s.getJson(`/api/locations?${BOX}`);
    await waitFor(async () => (fc = await t.s.getJson(`/api/locations?${BOX}`)).features.length >= 1, 'ormeggiata', 8000);
    await new Promise(r => setTimeout(r, 800));
    fc = await t.s.getJson(`/api/locations?${BOX}&fmt=2`);
    assert.deepEqual(fc.rows.map(r => r[0]), [247000103]);
    assert.equal(fc.alarms, undefined, 'nessun allarme dal radiofaro vecchio');
    const st = await t.s.getJson('/api/status');
    assert.equal(st.vessels, 1);
    assert.equal((await t.s.getJson('/api/vessel?mmsi=970123456')), null, 'il radiofaro non crea una voce in vessels');
  } finally { await t.stop(); }
});

test('revisione 2: con Open Waters che risponde, l\'errore di aisstream (es. 429) non copre le navi nella riga di stato', async () => {
  let feats = [];
  const ow = await fakeOpenWaters(() => feats);
  // chiave aisstream presente, ma il finto aisstream rifiuta l'apertura con 429
  const s = await startServer({ OPENWATERS_REST: '1', OPENWATERS_URL: ow.url, OPENWATERS_TOKEN: '', OPENWATERS_CELL_MS: '300' },
    { verifyClient: (info, cb) => cb(false, 429, 'Too Many Requests') }, { subscribe: false });
  try {
    await waitFor(async () => /429/.test((await s.getJson('/api/status')).error || ''), 'errore 429 di aisstream', 8000);
    feats = [feat(247000105, 8.9, 44.3, 30_000)];
    await s.getJson(`/api/locations?${BOX}`);
    let st;
    await waitFor(async () => (st = await s.getJson(`/api/locations?${BOX}&fmt=2`)).rows.length === 1, 'nave di Open Waters', 8000);
    assert.equal(st.status.error, null);
    assert.equal(st.status.connected, true);
    const full = await s.getJson('/api/status');
    assert.equal(full.error, null);
    assert.match(full.aisstreamError, /429/, 'l\'errore di aisstream resta leggibile e le navi di Open Waters non lo cancellano');
  } finally { await s.stop(); await ow.close(); }
});
