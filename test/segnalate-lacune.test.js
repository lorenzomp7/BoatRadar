// QA voci 104/107 (lacune): filtro flagged sul vero server.js con file temporanei — IMO AIS diverso (MMSI riusato), IMO che arriva
// dopo (cache e delta), delta di una nave segnalata che si muove, file oltre il tetto. Nessuna rete esterna.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'br-segn-'));
const FILE = path.join(dir, 'navi.json');
fs.writeFileSync(FILE, JSON.stringify({ v: 1, generated: '2026-12-15T00:00:00.000Z', version: 'x', c: [], n: [
  [247777001, 0, 'd', '2026-12-01', 0, 'a-1'],          // solo MMSI
  [247777002, 9074729, 's', '', 0, 'a-2'],              // MMSI e IMO: un'altra nave con quell'MMSI ha un IMO diverso
  [0, 9321483, 's', '', 0, 'a-3'],                      // solo IMO
] }));
let srv;
const send = async m => {
  const n = (await srv.getJson('/api/status')).messages;
  srv.socket.send(JSON.stringify(m));
  await waitFor(async () => (await srv.getJson('/api/status')).messages > n, 'messaggio');
};
const pos = (mmsi, lat = 44.4) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'N' + mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: 9.0, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } });
const stat = (mmsi, imo) => ({ MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi, ShipName: 'N' + mmsi },
  Message: { ShipStaticData: { Name: 'N' + mmsi, ImoNumber: imo, Type: 70 } } });
const wait3 = () => new Promise(r => setTimeout(r, 3200));   // una risposta in cache vale al più 3 s (LOCATIONS_CACHE_MS) anche con dati nuovi
const ids = r => r.features.map(f => f.mmsi).sort();

before(async () => { srv = await startServer({ OPENSANCTIONS_FILE: FILE }); });
after(async () => { await srv?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('MMSI riusato: voce con MMSI e IMO ma la nave AIS dichiara un altro IMO → non segnalata; senza IMO AIS sì', async () => {
  await send(pos(247777002)); await send(pos(247777001)); await send(pos(247777004));
  assert.deepEqual(ids(await srv.getJson('/api/locations?flagged=1')), [247777001, 247777002], 'senza IMO AIS la voce per MMSI vale');
  await send(stat(247777002, 8814275));
  await wait3();
  assert.deepEqual(ids(await srv.getJson('/api/locations?flagged=1')), [247777001], 'IMO AIS diverso: non è la stessa nave');
  assert.equal('sanctions' in await srv.getJson('/api/vessel?mmsi=247777002'), false);
});

test('un IMO che arriva dopo rende segnalata la nave: la risposta in cache e il delta lo vedono', async () => {
  const before = await srv.getJson('/api/locations?fmt=2&flagged=1');
  assert.equal(before.rows.some(r => r[0] === 247777004), false);
  await new Promise(r => setTimeout(r, 30));
  await send(stat(247777004, 9321483));
  await wait3();
  const full = await srv.getJson('/api/locations?flagged=1');
  assert.ok(ids(full).includes(247777004), 'cache invalidata dal dato statico');
  const d = await srv.getJson(`/api/locations?fmt=2&flagged=1&since=${before.time}&boot=${before.boot}`);
  assert.equal(d.full, false);
  assert.ok(d.rows.some(r => r[0] === 247777004), 'delta con la nave diventata segnalata');
});

test('delta con flagged=1: una nave segnalata che si muove compare, una non segnalata no', async () => {
  await send(pos(247777009));
  const first = await srv.getJson('/api/locations?fmt=2&flagged=1');
  await new Promise(r => setTimeout(r, 30));
  await send(pos(247777001, 44.41)); await send(pos(247777009, 44.41));
  await wait3();
  const d = await srv.getJson(`/api/locations?fmt=2&flagged=1&since=${first.time}&boot=${first.boot}`);
  assert.equal(d.full, false);
  const got = d.rows.map(r => r[0]);
  assert.ok(got.includes(247777001));
  assert.equal(got.includes(247777009), false);
});

test('flagged ripetuto due volte = nessun filtro (come gli altri parametri), la chiave senza flagged non cambia', async () => {
  const r = await srv.getJson('/api/locations?flagged=1&flagged=1');
  assert.equal(r.filter, '');
  assert.equal((await srv.getJson('/api/locations?hazard=1')).filter, 'hazard=1');
});

test('file oltre il tetto di 4 MB: il server parte, stato non valido, flagged=1 non mostra niente e il resto funziona', async () => {
  const big = path.join(dir, 'grande.json');
  fs.writeFileSync(big, JSON.stringify({ v: 1, generated: null, version: 'x', c: [], n: [], pad: 'x'.repeat(4 * 1024 * 1024 + 10) }));
  const s2 = await startServer({ OPENSANCTIONS_FILE: big });
  try {
    const n = (await s2.getJson('/api/status')).messages;
    s2.socket.send(JSON.stringify(pos(247777001)));
    await waitFor(async () => (await s2.getJson('/api/status')).messages > n, 'messaggio');
    const st = (await s2.getJson('/api/status')).navi.opensanctions;
    assert.equal(st.state, 'non valido');
    assert.equal((await s2.getJson('/api/locations?flagged=1')).features.length, 0);
    assert.equal((await s2.getJson('/api/locations')).features.length, 1);
    assert.equal('sanctions' in await s2.getJson('/api/vessel?mmsi=247777001'), false);
  } finally { await s2.stop(); }
});
