// Gruppo 5, lotto B, punto 78: pile di navi sovrapposte, stackGroups di public/ais-logic.js (decisione 8 del piano). Navi
// della vista (punti in px { x, y, mmsi }); niente catene (revisione 1): una pila è un seme e le navi entro nearPx (6) da
// lui, quindi sta in un cerchio di raggio nearPx; semi scelti dalla nave con più vicine (a pari numero l'ordine
// d'ingresso), ogni nave in una pila sola, almeno min (3). Griglia di celle da cellPx (12) per non confrontare ogni coppia,
// con lo stesso risultato del calcolo a coppie. stackSpread: pastiglie che non si toccano. La pagina:
// test/pagina-pila.test.js (pile solo da zoom 8, spostate dalla selezionata).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stackGroups, stackSpread } = require('../public/ais-logic');

const pt = (x, y, mmsi) => ({ x, y, mmsi });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// riferimento a coppie, stessa regola: vicine contate su tutte le coppie, semi in ordine di vicine (poi d'ingresso)
function pairs(points, near = 6, min = 3) {
  const n = points.length, nb = points.map(p => points.filter(q => q !== p && dist(p, q) <= near).length);
  const order = points.map((_, i) => i).sort((a, b) => nb[b] - nb[a] || a - b), used = new Set(), out = [];
  for (const s of order) {
    if (used.has(s) || nb[s] + 1 < min) continue;
    const g = [];
    for (let j = 0; j < n; j++) if (!used.has(j) && dist(points[s], points[j]) <= near) g.push(j);
    if (g.length < min) continue;
    for (const j of g) used.add(j);
    out.push(g.map(j => points[j].mmsi).sort((a, b) => a - b));
  }
  return out.sort((a, b) => a[0] - b[0]);
}
const norm = groups => groups.map(g => [...g.mmsi].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
function rand(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// distribuzione realistica a 1280 × 800: 40 porti (navi in un raggio di 30 px, più dense al centro) e 20 rotte (navi in
// fila lungo un segmento, a ±4 px), 6.000 navi
function realistic(seed = 11) {
  const r = rand(seed), out = [];
  const ports = Array.from({ length: 40 }, () => ({ x: 40 + r() * 1200, y: 40 + r() * 720 }));
  const routes = Array.from({ length: 20 }, () => ({ a: { x: r() * 1280, y: r() * 800 }, b: { x: r() * 1280, y: r() * 800 } }));
  for (let i = 0; i < 6000; i++) {
    if (i % 3) { const p = ports[i % 40], d = 30 * r() * r(), t = r() * 2 * Math.PI; out.push(pt(p.x + d * Math.cos(t), p.y + d * Math.sin(t), i + 1)); }
    else { const q = routes[i % 20], f = r(); out.push(pt(q.a.x + (q.b.x - q.a.x) * f + (r() - 0.5) * 8, q.a.y + (q.b.y - q.a.y) * f + (r() - 0.5) * 8, i + 1)); }
  }
  return out;
}

test('30 navi nello stesso punto → una pila da 30, al centro', () => {
  const g = stackGroups(Array.from({ length: 30 }, (_, i) => pt(100, 200, 1000 + i)));
  assert.equal(g.length, 1);
  assert.equal(g[0].n, 30);
  assert.deepEqual([g[0].x, g[0].y], [100, 200]);
});

test('due gruppi a 20 px → due pile; 2 navi → nessuna; niente catene: una fila di navi a 5 px non diventa una pila lunga', () => {
  const a = [pt(0, 0, 1), pt(1, 1, 2), pt(2, 0, 3)], b = [pt(20, 0, 4), pt(21, 1, 5), pt(22, 0, 6)];
  assert.deepEqual(norm(stackGroups([...a, ...b])), [[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(stackGroups([pt(0, 0, 1), pt(1, 0, 2)]), []);
  const row = Array.from({ length: 20 }, (_, i) => pt(i * 5, 0, i + 1));
  const g = stackGroups(row);
  assert.ok(g.length > 0);
  for (const s of g) assert.ok(s.n <= 3, 'una pila è al più il seme e le due vicine: ' + s.n);
});

test('distribuzione realistica (40 porti, 20 rotte, 6.000 navi): ogni pila entro 6 px dal suo seme, dentro 12 × 12 px, nessuna nave in due pile', () => {
  const pts = realistic(), byId = new Map(pts.map(p => [p.mmsi, p])), g = stackGroups(pts), seen = new Set();
  let big = 0;
  for (const s of g) {
    const ps = s.mmsi.map(m => byId.get(m));
    assert.ok(ps.some(p => ps.every(q => dist(p, q) <= 6)), 'pila senza un seme entro 6 px da tutte');
    for (const m of s.mmsi) { assert.ok(!seen.has(m)); seen.add(m); }
    const w = Math.max(...ps.map(p => p.x)) - Math.min(...ps.map(p => p.x)), h = Math.max(...ps.map(p => p.y)) - Math.min(...ps.map(p => p.y));
    assert.ok(w <= 12 && h <= 12, `pila di ${s.n} navi su ${w.toFixed(0)} × ${h.toFixed(0)} px`);
    big = Math.max(big, s.n);
  }
  assert.ok(g.length > 0 && big < 200, `${g.length} pile, la più grande ${big}`);
});

test('griglia e coppie danno lo stesso risultato (500 punti a caso con semi fissi, anche con coordinate negative; la realistica)', () => {
  for (const seed of [1, 7, 42]) {
    const r = rand(seed);
    const points = Array.from({ length: 500 }, (_, i) => pt(r() * 200 - 50, r() * 200 - 50, i + 1));
    assert.deepEqual(norm(stackGroups(points)), pairs(points), 'seme ' + seed);
  }
  const some = realistic(5).slice(0, 1500);
  assert.deepEqual(norm(stackGroups(some)), pairs(some), 'realistica');
});

test('punti non validi ignorati; opzioni min e nearPx', () => {
  assert.deepEqual(stackGroups([pt(NaN, 0, 1), pt(0, 0, 2), pt(0, 0, 3), pt(0, 0, 4)]).map(g => g.n), [3]);
  assert.deepEqual(stackGroups(null), []);
  assert.deepEqual(stackGroups([pt(0, 0, 1), pt(0, 0, 2)], { min: 2 }).map(g => g.n), [2]);
  assert.deepEqual(stackGroups([pt(0, 0, 1), pt(9, 0, 2), pt(-9, 0, 3)], { nearPx: 10, cellPx: 20 }).map(g => g.n), [3]);
});

test('tempo: 6.000 navi realistiche entro 25 ms (migliore di 10 dopo 3 di riscaldamento: soglia larga per le macchine di CI)', () => {
  const pts = realistic();
  for (let k = 0; k < 3; k++) stackGroups(pts);
  let best = Infinity;
  for (let k = 0; k < 10; k++) { const t = performance.now(); stackGroups(pts); best = Math.min(best, performance.now() - t); }
  assert.ok(best <= 25, `${best.toFixed(2)} ms`);
});

// revisione 1 (dopo la misura di Genova z9 con le 30.000 navi di carico.js: 248 pastiglie sovrapposte su 1.527 navi):
// stackSpread tiene solo pastiglie che non si toccano (riquadri di w × h px attorno al centro), dalla pila più grande (a
// pari numero l'ordine d'ingresso); le navi delle pile tolte restano senza pastiglia, mai aggiunte ad altre pile.
test('stackSpread: pastiglie mai sovrapposte, la più grande vince; ordine d\'ingresso conservato', () => {
  const g = (x, y, n, id) => ({ x, y, n, mmsi: Array.from({ length: n }, (_, i) => id * 100 + i) });
  assert.deepEqual(stackSpread([g(0, 0, 3, 1), g(10, 0, 5, 2), g(40, 0, 3, 3)], { w: 28, h: 20 }).map(s => s.n), [5, 3]);
  assert.deepEqual(stackSpread([g(0, 0, 3, 1), g(0, 25, 4, 2)], { w: 28, h: 20 }).map(s => s.n), [3, 4], 'a 25 px in verticale si toccano no');
  assert.deepEqual(stackSpread([g(0, 0, 4, 1), g(5, 5, 4, 2)]).map(s => s.mmsi[0]), [100], 'a pari numero la prima');
  assert.deepEqual(stackSpread(null), []);
  const pts = realistic(), kept = stackSpread(stackGroups(pts), { w: 28, h: 20 });
  for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length; j++) {
    assert.ok(Math.abs(kept[i].x - kept[j].x) >= 28 || Math.abs(kept[i].y - kept[j].y) >= 20, 'due pastiglie si toccano');
  }
  // area coperta dalle pastiglie sotto il 10 % della vista 1280 × 800 anche con 6.000 navi
  assert.ok(kept.length * 28 * 20 < 0.1 * 1280 * 800, `${kept.length} pastiglie`);
  // stesso risultato del confronto a coppie
  const all = stackGroups(pts), byN = all.map((s, i) => [s, i]).sort((a, b) => b[0].n - a[0].n || a[1] - b[1]), ref = [];
  for (const [s] of byN) if (ref.every(k => Math.abs(k.x - s.x) >= 28 || Math.abs(k.y - s.y) >= 20)) ref.push(s);
  assert.deepEqual(new Set(kept), new Set(ref));
});
