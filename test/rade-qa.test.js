// QA punto 98: casi limite non coperti da rade.test.js e archivio-rade.test.js (antimeridiano, poli, nave singola, stabilità dell'id).
// Giro di correzioni 1: la nave singola non fa più una zona (n, navi distinte) e l'id della zona resta stabile al ricalcolo.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const R = require('../rade');
const { openArchive } = require('../archive');

const HOUR = 3600e3, DAY = 24 * HOUR, T0 = Date.UTC(2026, 11, 12, 6, 0, 0);
const still = (t, lat, lon, navStat = 1) => ({ t, lat, lon, sog: 0, cog: 0, navStat });
function zonesAt(lat, lon, n = 30) {
  const c = new R.StillCounter();
  for (let i = 0; i < n; i++) c.add(1000 + i, still(T0, lat, lon));
  return R.buildZones(new Map(c.take(1e6).map(([k, e]) => [k, { w: R.decayScore(e.w, T0), a: R.decayScore(e.a, T0), m: R.decayScore(e.m, T0), n: R.decayScore(e.n, T0) }])), { ports: null });
}

test('antimeridiano: zona a cavallo di ±180 → un solo centro valido e riquadro con minLon > maxLon', () => {
  const c = new R.StillCounter();
  for (let i = 0; i < 10; i++) { c.add(1000 + i, still(T0, 10, 179.9999)); c.add(2000 + i, still(T0, 10, -179.9999)); }
  const cells = new Map(c.take(1e6).map(([k, e]) => [k, { w: R.decayScore(e.w, T0), a: R.decayScore(e.a, T0), m: 0, n: R.decayScore(e.n, T0) }]));
  const z = R.buildZones(cells, { ports: null });
  assert.equal(z.length, 1, 'le due metà sono una zona sola');
  assert.ok(Math.abs(z[0].lon) > 179.9 && Math.abs(z[0].lon) <= 180, `lon ${z[0].lon}`);
  assert.ok(z[0].box[1] > z[0].box[3], 'minLon > maxLon');
  for (const x of z[0].box) assert.ok(Number.isFinite(x));
});

test('poli: zone a 89,999° e −89,999° non lanciano e restano nei limiti', () => {
  for (const lat of [89.9999, -89.9999, 90, -90]) {
    const z = zonesAt(lat, 12);
    assert.equal(z.length, 1, `lat ${lat}`);
    assert.ok(z[0].box[0] >= -90 && z[0].box[2] <= 90 && Math.abs(z[0].lat) <= 90);
  }
});

test('una nave sola ferma 6 ore (peso ≥ 5 per ore-nave) NON crea più una zona: serve n ≥ 3 navi distinte', () => {
  const c = new R.StillCounter();
  for (let h = 0; h < 10; h++) c.add(777, still(T0 + h * HOUR, 40, 5));
  const cells = new Map(c.take(10).map(([k, e]) => [k, { w: R.decayScore(e.w, T0 + 10 * HOUR), a: R.decayScore(e.a, T0 + 10 * HOUR), m: 0, n: R.decayScore(e.n, T0 + 10 * HOUR) }]));
  assert.ok([...cells.values()][0].w >= 5, 'precondizione: il peso supera la soglia');
  assert.equal(R.buildZones(cells, { ports: null }).length, 0);
});

test('id della zona senza memoria: dipende dalla cella più pesante; con `known` (id già dati) resta quello vecchio', () => {
  const mk = (a, b) => new Map([[R.cell500(40, 5), { w: a, a, m: 0, n: 6 }], [R.cell500(40.0045, 5), { w: b, a: b, m: 0, n: 6 }]]);
  const z1 = R.buildZones(mk(6, 5), { ports: null })[0], z2 = R.buildZones(mk(5, 6), { ports: null })[0];
  assert.notEqual(z1.id, z2.id, 'senza memoria: stessa zona, id diverso');
  const known = new Map([[z1.id, { cells: z1.cells, rank: [0, 0] }]]);
  assert.equal(R.buildZones(mk(5, 6), { ports: null, known })[0].id, z1.id, 'con memoria: id stabile');
});

const dirs = [], opened = [];
afterEach(() => { while (opened.length) try { opened.pop().close(); } catch { /* */ } while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });
test('zona che prima era più piccola: aggiungendo una cella B più pesante l\'id di A resta e porto(Z<A>) vede la nave ferma dentro', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-qa-')); dirs.push(d);
  const ar = openArchive(path.join(d, 'a.sqlite'), {}); opened.push(ar);
  const A = { lat: 40, lon: 5 }, B = { lat: 40.0045, lon: 5 };
  for (let i = 0; i < 6; i++) ar.position(1000 + i, still(T0, A.lat, A.lon), T0);
  ar.flush(T0 + HOUR, new Map());
  await ar.zones(T0 + HOUR);
  const id1 = ar.areas.zones.list[0].id;
  assert.equal(id1, 'Z' + R.cell500(A.lat, A.lon));
  for (let m = 0; m <= 60; m += 3) ar.position(9001, still(T0 + HOUR + m * 60000, A.lat, A.lon), T0 + HOUR + m * 60000);
  for (let i = 0; i < 9; i++) ar.position(2000 + i, still(T0 + 2 * HOUR, B.lat, B.lon), T0 + 2 * HOUR);
  ar.flush(T0 + 3 * HOUR, new Map());
  await ar.zones(T0 + 3 * HOUR);
  assert.equal(ar.areas.zones.list.length, 1);
  assert.equal(ar.areas.zones.list[0].id, id1, 'l\'id non cambia anche se B ora è la cella più pesante');
  assert.equal(ar.db.prepare('SELECT COUNT(*) n FROM soste WHERE mmsi = 9001').get().n, 1);
  const r = ar.porto(id1, T0 + 3 * HOUR, { posOf: () => ({ lat: A.lat, lon: A.lon, live: true }) });
  assert.equal(r.counts.inPort, 1, 'la nave è nella pagina del suo id');
  // anche dopo un riavvio: l'id arriva dalle soste (àncora = la cella dell'id)
  ar.close();
  const again = openArchive(path.join(d, 'a.sqlite'), {}); opened.push(again);
  await again.zones(T0 + 3 * HOUR);
  assert.equal(again.areas.zones.list[0].id, id1);
});
