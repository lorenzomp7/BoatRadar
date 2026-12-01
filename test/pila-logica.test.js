// Gruppo 5, lotto B, punto 78: pile di navi sovrapposte, stackGroups di public/ais-logic.js. Navi della vista (punti in px
// { x, y, mmsi }) i cui simboli cadono entro nearPx (6) l'uno dall'altro, a catena, in gruppi di almeno min (3); griglia di
// celle da cellPx (12) per non confrontare ogni coppia, con lo stesso risultato del confronto a coppie.
// La pagina: test/pagina-pila.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stackGroups } = require('../public/ais-logic');

const pt = (x, y, mmsi) => ({ x, y, mmsi });
// confronto a coppie (riferimento): componenti connesse con distanza ≤ near, ordinate come stackGroups
function pairs(points, near = 6, min = 3) {
  const parent = points.map((_, i) => i), find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) <= near) parent[find(i)] = find(j);
  }
  const groups = new Map();
  points.forEach((p, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p.mmsi); });
  return [...groups.values()].filter(g => g.length >= min).map(g => g.sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
}
const norm = groups => groups.map(g => [...g.mmsi].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
// generatore con seme fisso (mulberry32)
function rand(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('30 navi nello stesso punto → una pila da 30, al centro', () => {
  const points = Array.from({ length: 30 }, (_, i) => pt(100, 200, 1000 + i));
  const g = stackGroups(points);
  assert.equal(g.length, 1);
  assert.equal(g[0].n, 30);
  assert.deepEqual([g[0].x, g[0].y], [100, 200]);
  assert.equal(g[0].mmsi.length, 30);
});

test('due gruppi a 20 px → due pile; 2 navi → nessuna pila; a catena entro 6 px → una sola', () => {
  const a = [pt(0, 0, 1), pt(1, 1, 2), pt(2, 0, 3)], b = [pt(20, 0, 4), pt(21, 1, 5), pt(22, 0, 6)];
  assert.deepEqual(norm(stackGroups([...a, ...b])), [[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(stackGroups([pt(0, 0, 1), pt(1, 0, 2)]), []);
  assert.deepEqual(norm(stackGroups([pt(0, 0, 1), pt(5, 0, 2), pt(10, 0, 3), pt(15, 0, 4)])), [[1, 2, 3, 4]]);
  assert.deepEqual(stackGroups([pt(0, 0, 1), pt(7, 0, 2), pt(14, 0, 3)]), [], '7 px: separate');
});

test('griglia e coppie danno lo stesso risultato su 500 punti a caso (seme fisso), anche con coordinate negative', () => {
  for (const seed of [1, 7, 42]) {
    const r = rand(seed);
    const points = Array.from({ length: 500 }, (_, i) => pt(r() * 200 - 50, r() * 200 - 50, i + 1));
    assert.deepEqual(norm(stackGroups(points)), pairs(points), 'seme ' + seed);
  }
});

test('punti non validi ignorati; opzioni min e nearPx', () => {
  assert.deepEqual(stackGroups([pt(NaN, 0, 1), pt(0, 0, 2), pt(0, 0, 3), pt(0, 0, 4)]).map(g => g.n), [3]);
  assert.deepEqual(stackGroups(null), []);
  assert.deepEqual(stackGroups([pt(0, 0, 1), pt(0, 0, 2)], { min: 2 }).map(g => g.n), [2]);
  assert.deepEqual(stackGroups([pt(0, 0, 1), pt(9, 0, 2), pt(18, 0, 3)], { nearPx: 10, cellPx: 20 }).map(g => g.n), [3]);
});

test('6.000 punti in ≤ 5 ms (3 giri di riscaldamento, poi il migliore di 10)', () => {
  const r = rand(3);
  const points = Array.from({ length: 6000 }, (_, i) => pt(r() * 1280, r() * 800, i + 1));
  for (let k = 0; k < 3; k++) stackGroups(points);
  let best = Infinity;
  for (let k = 0; k < 10; k++) { const t = performance.now(); stackGroups(points); best = Math.min(best, performance.now() - t); }
  assert.ok(best <= 5, `${best.toFixed(2)} ms`);
});
