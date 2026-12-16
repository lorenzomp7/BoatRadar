// Piano 104: sanzioni e fermi di OpenSanctions sul vero server.js (OPENSANCTIONS_FILE = fixture, nessuna rete): /api/vessel,
// filtro flagged di /api/locations (GeoJSON e fmt=2), colonna flg, stato in /api/status.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');
const AL = require('../public/ais-logic');

const FIX = path.join(__dirname, 'fixtures', 'opensanctions-navi.json');
let srv;
before(async () => {
  srv = await startServer({ OPENSANCTIONS_FILE: FIX });
  const send = async m => {
    const n = (await srv.getJson('/api/status')).messages;
    srv.socket.send(JSON.stringify(m));
    await waitFor(async () => (await srv.getJson('/api/status')).messages > n, 'messaggio');
  };
  const pos = (mmsi, name, lon) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: name },
    Message: { PositionReport: { Latitude: 44.4, Longitude: lon, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } });
  const stat = (mmsi, name, imo, type) => ({ MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi, ShipName: name },
    Message: { ShipStaticData: { Name: name, ImoNumber: imo, Type: type } } });
  await send(pos(247000001, 'PER IMO', 9.0)); await send(stat(247000001, 'PER IMO', 9074729, 84));
  await send(pos(247123450, 'PER MMSI', 9.1)); await send(stat(247123450, 'PER MMSI', 0, 70));
  await send(pos(247000099, 'NORMALE', 9.2)); await send(stat(247000099, 'NORMALE', 8814275, 70));
});
after(async () => { await srv?.stop(); });

test('/api/vessel: sanctions per la nave trovata per IMO e per quella solo per MMSI; una nave senza voce non ha la chiave', async () => {
  const a = await srv.getJson('/api/vessel?mmsi=247000001');
  assert.deepEqual(a.sanctions, [{ why: 'sanction', date: '', companies: ['Acme Shipping Ltd'], url: 'https://www.opensanctions.org/entities/ofac-48411/' }]);
  const b = await srv.getJson('/api/vessel?mmsi=247123450');
  assert.deepEqual(b.sanctions, [{ why: 'detained', date: '2026-12-03', companies: [], url: 'https://www.opensanctions.org/entities/tokyo-mou-7/' }]);
  assert.equal('sanctions' in await srv.getJson('/api/vessel?mmsi=247000099'), false);
});

test('/api/status: navi.opensanctions con stato e numero di voci', async () => {
  const st = (await srv.getJson('/api/status')).navi.opensanctions;
  assert.equal(st.state, 'ok');
  assert.equal(st.ships, 3);
  assert.equal(st.generated, '2026-12-15T15:03:06.000Z');
});

test('/api/locations?flagged=1: solo le segnalate, filter dichiarato; hazard e flagged insieme; chiave senza flagged invariata', async () => {
  const only = await srv.getJson('/api/locations?flagged=1');
  assert.equal(only.filter, 'flagged=1');
  assert.deepEqual(only.features.map(f => f.mmsi).sort(), [247000001, 247123450]);
  assert.equal(only.features[0].properties.flg, 1);
  const both = await srv.getJson('/api/locations?hazard=1&flagged=1');
  assert.equal(both.filter, 'hazard=1&flagged=1');
  assert.deepEqual(both.features.map(f => f.mmsi), [247000001]);
  const none = await srv.getJson('/api/locations?types=cargo');
  assert.equal(none.filter, 'types=cargo');
  const all = await srv.getJson('/api/locations');
  assert.equal(all.features.length, 3);
  assert.equal(all.features.find(f => f.mmsi === 247000099).properties.flg, undefined);
  assert.equal((await srv.getJson('/api/locations?flagged=0')).features.length, 3, 'altri valori = nessun filtro');
});

test('fmt=2: la colonna flg è l\'ultima e vale 1 solo per le segnalate', async () => {
  const b = await srv.getJson('/api/locations?fmt=2');
  assert.equal(b.cols[b.cols.length - 1], 'flg');
  const col = b.cols.indexOf('flg');
  const by = new Map(b.rows.map(r => [r[0], r[col]]));
  assert.equal(by.get(247000001), 1);
  assert.equal(by.get(247123450), 1);
  assert.equal(by.get(247000099) ?? null, null);
  const dec = AL.decodeLocations(b);
  assert.equal(dec.features.find(f => f.mmsi === 247000001).properties.flg, 1);
  const f = await srv.getJson('/api/locations?fmt=2&flagged=1');
  assert.deepEqual(f.rows.map(r => r[0]).sort(), [247000001, 247123450]);
});

test('delta con flagged=1: una nave segnalata cambiata compare, le altre no', async () => {
  const first = await srv.getJson('/api/locations?fmt=2&flagged=1');
  const t = first.time;
  await new Promise(r => setTimeout(r, 30));
  srv.socket.send(JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: 247000099, ShipName: 'NORMALE' },
    Message: { PositionReport: { Latitude: 44.41, Longitude: 9.2, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } }));
  await new Promise(r => setTimeout(r, 300));
  const d = await srv.getJson(`/api/locations?fmt=2&flagged=1&since=${t}&boot=${first.boot}`);
  assert.equal(d.full, false);
  assert.deepEqual(d.rows, []);
});
