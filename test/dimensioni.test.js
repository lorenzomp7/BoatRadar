// Punto 16 (lotto A, parte server): dimensioni AIS A-D (dim), lunghezza e classe B nelle risposte di /api/locations.
// length (A + B, se nota) e cls: 'B' (solo per la classe B) in ogni nave della vista; dim [A, B, C, D] in /api/vessel e
// nelle navi di include= (la vista lo riceve solo con dim=1, lotto C). Dimensioni non valide ignorate.
// Esegui con: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, waitFor } = require('./helpers');

let srv;
before(async () => { srv = await startServer({ LOCATIONS_CACHE_MS: '0' }); });
after(async () => { await srv?.stop(); });

async function sendAll(...msgs) {
  const start = (await srv.getJson('/api/status')).messages;
  for (const m of msgs) srv.socket.send(JSON.stringify(m));
  await waitFor(async () => (await srv.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
}
const posA = (mmsi, lat, lon) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: 10, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } });
const staticA = (mmsi, Dimension) => ({ MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi },
  Message: { ShipStaticData: { Name: 'DIM ' + mmsi, Type: 70, Dimension } } });
const ZONE = '/api/locations?bbox=139,-21,141,-19';
const byMmsi = fc => Object.fromEntries(fc.features.map(f => [f.mmsi, f.properties]));

test('Dimension A-D → dim in /api/vessel, length nella vista, dim solo con include=', async () => {
  const S = 247910001;
  await sendAll(posA(S, -20.1, 140.1), staticA(S, { A: 100, B: 20, C: 10, D: 8 }));
  const v = await srv.getJson('/api/vessel?mmsi=' + S);
  assert.deepEqual(v.dim, [100, 20, 10, 8]);
  assert.equal(v.length, 120);
  assert.equal(v.width, 18);
  const p = byMmsi(await srv.getJson(ZONE))[S];
  assert.equal(p.length, 120);
  assert.equal(p.cls, undefined, 'classe A: nessun cls');
  assert.equal(p.dim, undefined, 'la vista senza dim=1 non porta le dimensioni');
  const inc = (await srv.getJson('/api/locations?include=' + S)).features[0].properties;
  assert.deepEqual(inc.dim, [100, 20, 10, 8], 'include=: la nave selezionata ha le dimensioni');
  assert.equal(inc.length, 120);
});

test('ExtendedClassBPositionReport → cls B e dimensioni dalla posizione', async () => {
  const B = 247910002;
  await sendAll({ MessageType: 'ExtendedClassBPositionReport', MetaData: { MMSI: B },
    Message: { ExtendedClassBPositionReport: { Latitude: -20.2, Longitude: 140.2, Sog: 6, Cog: 45, TrueHeading: 511, Type: 37,
      Dimension: { A: 8, B: 4, C: 2, D: 2 } } } });
  const p = byMmsi(await srv.getJson(ZONE))[B];
  assert.equal(p.cls, 'B');
  assert.equal(p.length, 12);
  assert.deepEqual((await srv.getJson('/api/vessel?mmsi=' + B)).dim, [8, 4, 2, 2]);
  // StandardClassB senza dimensioni: cls B, length mancante
  const C = 247910003;
  await sendAll({ MessageType: 'StandardClassBPositionReport', MetaData: { MMSI: C },
    Message: { StandardClassBPositionReport: { Latitude: -20.3, Longitude: 140.3, Sog: 3, Cog: 10, TrueHeading: 511 } } });
  const q = byMmsi(await srv.getJson(ZONE))[C];
  assert.equal(q.cls, 'B');
  assert.equal(q.length, undefined, 'lunghezza non nota: chiave omessa');
});

test('dimensioni non valide (512, -1, decimali, tutte zero) ignorate: resta il valore di prima', async () => {
  const S = 247910004;
  await sendAll(posA(S, -20.4, 140.4), staticA(S, { A: 50, B: 10, C: 5, D: 5 }));
  for (const bad of [{ A: 512, B: 10, C: 5, D: 5 }, { A: -1, B: 10, C: 5, D: 5 }, { A: 50.5, B: 10, C: 5, D: 5 },
    { A: 50, B: 10, C: 64, D: 5 }, { A: 0, B: 0, C: 5, D: 5 }, null, 'x']) {
    await sendAll(staticA(S, bad));
    const v = await srv.getJson('/api/vessel?mmsi=' + S);
    assert.deepEqual(v.dim, [50, 10, 5, 5], JSON.stringify(bad));
    // revisione 3: lunghezza e larghezza con le stesse regole (prima {A: 512, B: 10} dava 522, {A: -1, B: 10} 9)
    assert.deepEqual([v.length, v.width], [60, 10], 'length e width: ' + JSON.stringify(bad));
  }
  assert.equal(byMmsi(await srv.getJson(ZONE))[S].length, 60, 'anche nella vista');
  // solo una coppia valida: si aggiorna quella (larghezza senza lunghezza valida e viceversa), dim resta
  await sendAll(staticA(S, { A: 600, B: 10, C: 6, D: 6 }));
  let v = await srv.getJson('/api/vessel?mmsi=' + S);
  assert.deepEqual([v.length, v.width, v.dim], [60, 12, [50, 10, 5, 5]]);
  await sendAll(staticA(S, { A: 40, B: 20, C: 6, D: 70 }));
  v = await srv.getJson('/api/vessel?mmsi=' + S);
  assert.deepEqual([v.length, v.width, v.dim], [60, 12, [50, 10, 5, 5]], 'A + B = 60 come prima, D fuori campo');
  await sendAll(staticA(S, { A: 40, B: 30, C: 6, D: 70 }));
  assert.deepEqual((await srv.getJson('/api/vessel?mmsi=' + S)).length, 70);
  await sendAll(staticA(S, { A: 50, B: 10, C: 5, D: 5 }));
  // una sola delle due distanze longitudinali a zero è valida (antenna non indicata con precisione)
  await sendAll(staticA(S, { A: 70, B: 0, C: 0, D: 0 }));
  assert.deepEqual((await srv.getJson('/api/vessel?mmsi=' + S)).dim, [70, 0, 0, 0]);
});

test('revisione 3: in memoria un solo intero per le dimensioni; /api/vessel e include= mandano [A, B, C, D] e nessun campo interno', async () => {
  const S = 247910005;
  // valori ai limiti dei campi (511, 511, 63, 63): l'intero impacchettato resta esatto
  await sendAll(posA(S, -20.5, 140.5), staticA(S, { A: 511, B: 511, C: 63, D: 63 }));
  const v = await srv.getJson('/api/vessel?mmsi=' + S);
  assert.deepEqual(v.dim, [511, 511, 63, 63]);
  assert.deepEqual(Object.keys(v).filter(k => /^dim./i.test(k)), [], 'nessun campo interno delle dimensioni');
  assert.deepEqual((await srv.getJson('/api/locations?include=' + S)).features[0].properties.dim, [511, 511, 63, 63]);
  // nave senza dimensioni: dim mancante, non 0 né []
  const N = 247910006;
  await sendAll(posA(N, -20.6, 140.6), staticA(N, undefined));
  assert.equal('dim' in (await srv.getJson('/api/vessel?mmsi=' + N)), false);
  assert.equal((await srv.getJson('/api/locations?include=' + N)).features[0].properties.dim, undefined);
});

test('revisione 3: packDim / unpackDim (A | B << 9 | C << 18 | D << 24)', () => {
  const { packDim, unpackDim } = require('../public/ais-logic');
  for (const d of [[100, 20, 10, 8], [511, 511, 63, 63], [70, 0, 0, 0], [0, 1, 0, 0]]) {
    const n = packDim(...d);
    assert.ok(Number.isInteger(n) && n >= 0 && n < 2 ** 30, `${d}: intero piccolo (${n})`);
    assert.deepEqual(unpackDim(n), d);
  }
  assert.equal(packDim(100, 20, 10, 8), 100 | 20 << 9 | 10 << 18 | 8 << 24);
  for (const n of [undefined, null, -1, 1.5, 2 ** 30, 'x']) assert.equal(unpackDim(n), undefined, String(n));
});
