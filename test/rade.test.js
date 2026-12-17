// Rade e ormeggi dai dati (punto 98, rade.js): funzioni pure, nessun I/O. Celle da ~500 m, contatori orari con decadimento,
// zone dalle celle sopra soglia. L'archivio è in test/archivio-rade.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../rade');
const { distanceM } = require('../public/ais-logic');

const HOUR = 3600e3, DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 17, 12);
const fixAt = (t, lat, lon, extra = {}) => ({ t, lat, lon, sog: 0, cog: 0, navStat: 0, ...extra });

test('celle da circa 500 m a 0°, 45° e 60° (±15 %), id interi sotto 3,2e9, centro dentro la cella', () => {
  for (const lat of [0, 45, 60, -33, 80]) {
    const id = R.cell500(lat, 10.123);
    assert.ok(Number.isInteger(id) && id >= 0 && id < 3.2e9, `id ${id}`);
    const c = R.cellCenter(id);
    assert.equal(R.cell500(c.lat, c.lon), id, 'il centro sta nella sua cella');
    const east = R.cellCenter(id + 1), north = R.cell500(c.lat + 0.0045, c.lon);
    const w = distanceM(c, { lat: c.lat, lon: east.lon });
    const h = distanceM(c, R.cellCenter(north));
    if (lat < 70) assert.ok(Math.abs(w - 500) < 75, `larghezza ${w} a ${lat}°`);
    assert.ok(Math.abs(h - 500) < 75 || lat >= 70, `altezza ${h} a ${lat}°`);
  }
});

test('cell500: coordinate non valide → null; ±180 e i poli non lanciano', () => {
  for (const [la, lo] of [[NaN, 0], [0, NaN], [91, 0], [-91, 0], [0, 181], ['a', 1], [null, null]]) assert.equal(R.cell500(la, lo), null);
  for (const [la, lo] of [[90, 180], [-90, -180], [0, 180], [0, -180], [89.9999, 0]]) {
    const id = R.cell500(la, lo);
    assert.ok(Number.isInteger(id) && id >= 0 && id < 3.2e9, `${la},${lo}`);
  }
  assert.equal(R.cellCenter(-1), null);
  assert.equal(R.cellCenter(3.3e9), null);
});

test('neighbors8: otto celle diverse dalla propria, tutte vicine (anche attraverso l\'antimeridiano)', () => {
  for (const [lat, lon] of [[43, 8], [0, 0], [60, 179.999], [45, -179.999]]) {
    const id = R.cell500(lat, lon), c = R.cellCenter(id), n = R.neighbors8(id);
    assert.equal(n.length, 8, `${lat},${lon}`);
    assert.equal(new Set(n).size, 8);
    assert.ok(!n.includes(id));
    for (const x of n) assert.ok(distanceM(c, R.cellCenter(x)) < 900, 'vicina entro 900 m');
  }
});

test('stillKind: navStat 1 = ancora, 5 = ormeggiata, sog < 0,5 = ferma; in moto e velocità non disponibile no (regola della 98 alla lettera)', () => {
  assert.equal(R.stillKind({ sog: 8, navStat: 1 }), 'a');
  assert.equal(R.stillKind({ sog: 0, navStat: 5 }), 'm');
  assert.equal(R.stillKind({ sog: 0.3, navStat: 0 }), 'o');
  assert.equal(R.stillKind({ sog: 0.3, navStat: 15 }), 'o');
  assert.equal(R.stillKind({ sog: 0.5, navStat: 0 }), null);
  assert.equal(R.stillKind({ sog: 8, navStat: 0 }), null);
  assert.equal(R.stillKind({ sog: 102.3, navStat: 15 }), null);
  assert.equal(R.stillKind({ sog: 2.9, navStat: 0 }), null, 'niente «sog < 3»');
  assert.equal(R.stillKind(null), null);
  assert.equal(R.stillKind({ sog: -1, navStat: 0 }), null);
});

test('StillCounter: una nave in moto non conta, sog 0,3 conta come «o», ancora e ormeggio nei loro contatori', () => {
  const c = new R.StillCounter();
  assert.equal(c.add(1, fixAt(NOW, 43, 8, { sog: 9 })), false);
  assert.equal(c.add(2, fixAt(NOW, 43, 8, { sog: 0.3 })), true);
  assert.equal(c.add(3, fixAt(NOW, 43, 8, { navStat: 1, sog: 0 })), true);
  assert.equal(c.add(4, fixAt(NOW, 43, 8, { navStat: 5, sog: 0 })), true);
  const [[cell, e]] = c.take(10);
  assert.equal(cell, R.cell500(43, 8));
  const w = R.decayScore(e.w, NOW), a = R.decayScore(e.a, NOW), m = R.decayScore(e.m, NOW);
  assert.ok(Math.abs(w - 3) < 1e-9 && Math.abs(a - 1) < 1e-9 && Math.abs(m - 1) < 1e-9, `${w} ${a} ${m}`);
  assert.equal(c.size, 0, 'take() svuota');
});

test('StillCounter: la stessa nave ferma 10 ore con un fix ogni 3 minuti conta al più 10 volte', () => {
  const c = new R.StillCounter();
  let n = 0;
  for (let t = NOW; t < NOW + 10 * HOUR; t += 3 * 60000) if (c.add(7, fixAt(t, 43, 8))) n++;
  assert.ok(n <= 10 && n >= 10, `contate ${n}`);
  const [[, e]] = c.take(10);
  assert.ok(R.decayScore(e.w, NOW + 10 * HOUR) <= 10 + 1e-6);
});

test('StillCounter: tetto delle celle in coda (dropped) e delle navi ricordate; restore() rimette in coda i dati non scritti', () => {
  const c = new R.StillCounter({ bufMax: 3, shipMax: 2 });
  for (let i = 0; i < 6; i++) c.add(100 + i, fixAt(NOW, 40 + i * 0.1, 8));
  assert.equal(c.size, 3);
  assert.ok(c.dropped >= 3);
  assert.ok(c.ships <= 2);
  const list = c.take(10);
  assert.equal(c.size, 0);
  c.restore(list);
  assert.equal(c.size, 3);
  c.restore(list);   // sommati, mai persi
  const again = c.take(10);
  assert.ok(Math.abs(again[0][1].w - 2 * list[0][1].w) < 1e-6 * list[0][1].w);
});

test('decadimento: il peso dimezza ogni 30 giorni, il punteggio non si aggiorna mai', () => {
  const s = R.scoreAt(NOW);
  assert.ok(Math.abs(R.decayScore(s, NOW) - 1) < 1e-12);
  assert.ok(Math.abs(R.decayScore(s, NOW + 30 * DAY) - 0.5) < 1e-9);
  assert.ok(Math.abs(R.decayScore(s, NOW + 60 * DAY) - 0.25) < 1e-9);
  // somma di due conteggi a distanza di 30 giorni: il più vecchio pesa la metà
  const sum = R.scoreAt(NOW) + R.scoreAt(NOW + 30 * DAY);
  assert.ok(Math.abs(R.decayScore(sum, NOW + 30 * DAY) - 1.5) < 1e-9);
  assert.equal(R.decayScore(NaN, NOW), 0);
});

// gruppo di n navi ferme (una volta ciascuna) in una cella
function fill(counter, n, lat, lon, extra, base = 1000) {
  for (let i = 0; i < n; i++) counter.add(base + i, fixAt(NOW, lat, lon, extra));
}
const toMap = (counter, now = NOW) => new Map(counter.take(1e6).map(([id, e]) => [id, { w: R.decayScore(e.w, now), a: R.decayScore(e.a, now), m: R.decayScore(e.m, now), n: R.decayScore(e.n, now) }]));

test('buildZones: 30 navi ferme in due gruppi lontani → 2 zone col tipo giusto, id Z<cella più pesante>, vicine incluse', () => {
  const c = new R.StillCounter();
  fill(c, 30, 43.0, 8.0, { navStat: 1 }, 1000);       // all'ancora → rada
  fill(c, 30, 40.0, 5.0, { navStat: 5 }, 2000);       // ormeggiate → ormeggio
  const cells = toMap(c);
  const zones = R.buildZones(cells, { soglia: 5, ports: null });
  assert.equal(zones.length, 2);
  const rada = zones.find(z => z.kind === 'rada'), orm = zones.find(z => z.kind === 'ormeggio');
  assert.ok(rada && orm);
  assert.equal(rada.id, 'Z' + R.cell500(43.0, 8.0));
  assert.equal(orm.id, 'Z' + R.cell500(40.0, 5.0));
  assert.ok(Math.abs(rada.lat - 43.0) < 0.01 && Math.abs(rada.lon - 8.0) < 0.01);
  // la cella calda più le 8 vicine
  assert.equal(rada.cells.size, 9);
  for (const n of R.neighbors8(R.cell500(43.0, 8.0))) assert.ok(rada.cells.has(n));
  assert.ok(rada.box[0] < 43 && rada.box[2] > 43 && rada.box[1] < 8 && rada.box[3] > 8);
  assert.match(R.zoneName(rada), /^Rada/);
});

test('buildZones: sotto la soglia (peso 5) nessuna zona; pari ancora/ormeggio = «sosta»; senza a e m = «sosta»', () => {
  const c = new R.StillCounter();
  fill(c, 4, 43.0, 8.0, { navStat: 1 });
  assert.deepEqual(R.buildZones(toMap(c), { soglia: 5 }), []);
  const p = new R.StillCounter();
  fill(p, 3, 43.0, 8.0, { navStat: 1 }, 10); fill(p, 3, 43.0, 8.0, { navStat: 5 }, 20);
  const z = R.buildZones(toMap(p), { soglia: 5 });
  assert.equal(z.length, 1);
  assert.equal(z[0].kind, 'sosta');
  const q = new R.StillCounter();
  fill(q, 6, 43.0, 8.0, { sog: 0.2 });
  assert.equal(R.buildZones(toMap(q), { soglia: 5 })[0].kind, 'sosta');
  assert.match(R.zoneName(z[0]), /^Zona di sosta/);
});

test('buildZones: celle calde adiacenti → una sola zona; separate → due; il decadimento le spegne dopo 60 giorni', () => {
  const c = new R.StillCounter();
  const id = R.cell500(43, 8), n = R.neighbors8(id)[0], far = R.cell500(43.2, 8.2);
  const cc = R.cellCenter(n), fc = R.cellCenter(far);
  fill(c, 6, 43, 8, { navStat: 1 }, 1); fill(c, 6, cc.lat, cc.lon, { navStat: 1 }, 100); fill(c, 6, fc.lat, fc.lon, { navStat: 1 }, 200);
  const cells = toMap(c);
  const zones = R.buildZones(cells, { soglia: 5 });
  assert.equal(zones.length, 2);
  assert.ok(zones.some(z => z.cells.size > 9), "le due celle adiacenti stanno nella stessa zona");
  const old = toMap(c, NOW + 60 * DAY);
  assert.deepEqual(R.buildZones(old, { soglia: 5 }), [], 'a 60 giorni il peso è un quarto: 1,5 < 5');
});

test('buildZones: zona con il centro entro 8 km da un porto → esclusa; oltre → tenuta', () => {
  const c = new R.StillCounter();
  fill(c, 30, 43.0, 8.0, { navStat: 1 });
  const near = { nearest: (lat, lon, maxM) => (maxM >= 8000 ? { code: 'ITXXX', d: 7000 } : null) };
  assert.deepEqual(R.buildZones(toMap(c), { soglia: 5, ports: near }), []);
  const c2 = new R.StillCounter(); fill(c2, 30, 43.0, 8.0, { navStat: 1 });
  const seen = [];
  const far = { nearest: (lat, lon, maxM) => { seen.push(maxM); return null; } };
  assert.equal(R.buildZones(toMap(c2), { soglia: 5, ports: far }).length, 1);
  assert.ok(seen.every(m => m === 8000), 'distanza minima zona-porto 8 km (Q3)');
});

test('ZoneIndex e AreaIndex: la zona risponde per cella e per codice; il porto vince sulla zona', () => {
  const c = new R.StillCounter();
  fill(c, 30, 43.0, 8.0, { navStat: 1 });
  const zi = new R.ZoneIndex(R.buildZones(toMap(c), { soglia: 5 }));
  const z = zi.at(43.0, 8.0);
  assert.ok(z && zi.byCode(z.id) === z);
  assert.equal(zi.at(44.0, 9.0), null);
  assert.equal(zi.size, 1);
  const port = { code: 'ITGOA', name: 'Genova', cc: 'IT', lat: 44.4, lon: 8.9, d: 100 };
  const ports = { data: { byCode: new Map([['ITGOA', port]]) }, size: 1, byCode: code => (code === 'ITGOA' ? port : null),
    nearest: (lat, lon, m) => (Math.abs(lat - 44.4) < 0.05 ? port : null) };
  const area = new R.AreaIndex(ports, zi);
  assert.equal(area.nearest(44.4, 8.9, 3000).code, 'ITGOA');
  const r = area.nearest(43.0, 8.0, 3000);
  assert.equal(r.code, z.id);
  assert.equal(r.cc, null);
  assert.equal(r.zone, true);
  assert.equal(r.lat, z.lat);
  assert.equal(area.nearest(10, 10, 3000), null);
  assert.equal(area.byCode('ITGOA'), port);
  assert.equal(area.byCode(z.id).kind, 'rada');
  assert.equal(area.data, ports.data);
  assert.equal(area.nearest(NaN, 1, 3000), null);
});

test('rade.js va in tutti gli elenchi di file: COPY del Dockerfile, paths di deploy-backend.yml e browser.yml (due), buildFilter, node --check, api-pagina', () => {
  const fs = require('node:fs'), path = require('node:path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('rade.js'), 'Dockerfile');
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const lists = [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(s => s.trim()));
    assert.ok(lists.length >= 1, f);
    for (const l of lists) assert.ok(l.includes('rade.js'), `rade.js manca in un elenco di ${f}`);
  }
  assert.match(read('.github/workflows/test.yml'), /node --check rade\.js/);
  assert.match(read('test/api-pagina.test.js'), /'archive\.js', 'rade\.js'/);
});

// ---- Giro di correzioni 1: navi distinte (n), passi, id stabili ----
const H = HOUR;
test('StillCounter: n cresce di 1 solo spostandosi in una cella non adiacente, non a ogni ora nella stessa cella o fra celle vicine; due navi in una cella = n 2', () => {
  const c = new R.StillCounter();
  for (let h = 0; h < 10; h++) c.add(1, fixAt(NOW + h * H, 40, 5, { navStat: 1 }));
  const [[, e]] = c.take(10);
  assert.ok(Math.abs(e.w / R.scoreAt(NOW) - 10) < 0.1, `w ${e.w / R.scoreAt(NOW)}`);
  assert.ok(Math.abs(e.n / R.scoreAt(NOW) - 1) < 0.001, `una nave = n 1, non ${e.n / R.scoreAt(NOW)}`);
  // la stessa nave in una cella lontana (non adiacente) conta di nuovo (e tornando nella prima, ancora)
  const d = new R.StillCounter();
  d.add(1, fixAt(NOW, 40, 5)); d.add(1, fixAt(NOW + H, 41, 5)); d.add(1, fixAt(NOW + 2 * H, 40, 5)); d.add(2, fixAt(NOW, 40, 5));
  const m = new Map(d.take(10));
  assert.ok(Math.abs(m.get(R.cell500(40, 5)).n / R.scoreAt(NOW) - 3) < 0.01, '1 + ritorno + nave 2');
  assert.ok(Math.abs(m.get(R.cell500(41, 5)).n / R.scoreAt(NOW) - 1) < 0.01);
  // celle adiacenti (stessa nave): n non cresce
  const a = new R.StillCounter();
  a.add(1, fixAt(NOW, 40, 5)); a.add(1, fixAt(NOW + H, 40.0045, 5)); a.add(1, fixAt(NOW + 2 * H, 40, 5));
  assert.ok(Math.abs([...a.take(10)].reduce((x, [, e]) => x + e.n, 0) / R.scoreAt(NOW) - 1) < 0.01, 'una nave, celle vicine: n 1 in tutto');
  // con `lookup` (ultima cella dall'archivio) una nave già vista prima del riavvio non conta di nuovo nella stessa cella o nelle vicine
  const k = new R.StillCounter({ lookup: () => R.cell500(40, 5) });
  k.add(1, fixAt(NOW, 40.0045, 5));
  assert.equal(k.take(10)[0][1].n, 0);
  // restore somma anche n; il ricordo mmsi → cella ha lo stesso tetto delle navi ricordate
  const t = new R.StillCounter({ shipMax: 2 });
  for (let i = 1; i <= 5; i++) t.add(i, fixAt(NOW, 40, 5));
  assert.equal(t.lastCell.size, 2);
  const taken = t.take(10); t.add(9, fixAt(NOW, 40, 5)); t.restore(taken);
  assert.ok(Math.abs(t.take(1)[0][1].n / R.scoreAt(NOW) - 6) < 0.01);
});

test('buildZones: una sola nave ferma 10 ore → nessuna zona; tre navi diverse → zona; `navi` regolabile; stessa nave in tre celle di una componente conta 3', () => {
  const one = new R.StillCounter();
  for (let h = 0; h < 10; h++) one.add(1, fixAt(NOW + h * H, 40, 5, { navStat: 1 }));
  const now = NOW + 10 * H;
  const mk = c => new Map(c.take(1e6).map(([id, e]) => [id, { w: R.decayScore(e.w, now), a: R.decayScore(e.a, now), m: R.decayScore(e.m, now), n: R.decayScore(e.n, now) }]));
  const cells = mk(one);
  assert.ok([...cells.values()][0].w >= 5);
  assert.deepEqual(R.buildZones(cells, { soglia: 5 }), []);
  assert.equal(R.buildZones(cells, { soglia: 5, navi: 1 }).length, 1, 'con navi = 1 vale il comportamento di prima');
  const three = new R.StillCounter();
  for (let s = 0; s < 3; s++) for (let h = 0; h < 2; h++) three.add(10 + s, fixAt(NOW + h * H, 40, 5, { navStat: 1 }));
  const z = R.buildZones(mk(three), { soglia: 5 });
  assert.equal(z.length, 1);
  assert.ok(Math.abs(z[0].n - 3) < 0.1);
  const two = new R.StillCounter();
  for (let s = 0; s < 2; s++) for (let h = 0; h < 4; h++) two.add(20 + s, fixAt(NOW + h * H, 40, 5, { navStat: 1 }));
  assert.deepEqual(R.buildZones(mk(two), { soglia: 5 }), [], 'due navi non bastano');
  // celle senza n (ingresso vecchio) valgono 0
  assert.deepEqual(R.buildZones(new Map([[R.cell500(40, 5), { w: 30, a: 30, m: 0 }]]), { soglia: 5 }), []);
});

test('buildZonesAsync: stesso risultato di buildZones (anche con known e tetti), cede più volte e non blocca oltre una fetta', async () => {
  const c = new R.StillCounter();
  let seed = 7; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let g = 0; g < 40; g++) { const lat = -50 + r() * 100, lon = -170 + r() * 340; for (let i = 0; i < 6; i++) c.add(g * 100 + i, fixAt(NOW, lat, lon, { navStat: r() < 0.5 ? 1 : 5 })); }
  const cells = new Map(c.take(1e6).map(([id, e]) => [id, { w: R.decayScore(e.w, NOW), a: R.decayScore(e.a, NOW), m: R.decayScore(e.m, NOW), n: R.decayScore(e.n, NOW) }]));
  const strip = zs => JSON.stringify(zs.map(z => ({ ...z, cells: [...z.cells] })));
  for (const opts of [{ soglia: 5 }, { soglia: 5, hotMax: 20, zonesMax: 10 }]) {
    const sync = R.buildZones(cells, opts);
    let slices = 0;
    const asy = await R.buildZonesAsync(cells, { ...opts, every: 10 }, { onSlice: () => slices++ });
    assert.equal(strip(asy), strip(sync));
    assert.equal(asy.cut, sync.cut); assert.equal(asy.hotCut, sync.hotCut);
    assert.ok(slices > 5, `cessioni ${slices}`);
  }
  const sync = R.buildZones(cells, { soglia: 5 });
  const known = new Map([[sync[0].id, { cells: sync[0].cells, rank: [1, 0] }]]);
  assert.equal(strip(await R.buildZonesAsync(cells, { soglia: 5, known, every: 7 })), strip(R.buildZones(cells, { soglia: 5, known })));
  assert.ok(R.buildZones(cells, { soglia: 5, hotMax: 20 }).hotCut > 0, 'hotCut: celle calde lasciate fuori da hotMax');
});

test('buildZones con known: id vecchi tenuti, due id vecchi nella stessa zona → vince chi ha più soste, poi il più vecchio; id mai doppi', () => {
  const a = R.cell500(40, 5), b = R.cell500(40.0045, 5);
  const cells = new Map([[a, { w: 6, a: 6, m: 0, n: 6 }], [b, { w: 9, a: 9, m: 0, n: 9 }]]);
  const k = (id, cs, soste, born) => [id, { cells: new Set(cs), rank: [soste, -born] }];
  assert.equal(R.buildZones(cells, { known: new Map([k('Z' + a, [a], 0, 5)]) })[0].id, 'Z' + a);
  assert.equal(R.buildZones(cells, { known: new Map([k('Z' + a, [a], 0, 5), k('Z' + b, [b], 3, 9)]) })[0].id, 'Z' + b, 'più soste');
  assert.equal(R.buildZones(cells, { known: new Map([k('Z' + a, [a], 2, 5), k('Z' + b, [b], 2, 9)]) })[0].id, 'Z' + a, 'a parità di soste il più vecchio');
  // una vecchia zona che si divide: l'id va a una sola delle nuove, l'altra prende il suo
  const far = R.cell500(40.5, 5.5), s = new Map([[a, { w: 6, a: 6, m: 0, n: 6 }], [far, { w: 7, a: 7, m: 0, n: 7 }]]);
  const zs = R.buildZones(s, { known: new Map([k('Z' + a, [a, far], 0, 1)]) });
  assert.equal(zs.length, 2);
  assert.equal(new Set(zs.map(z => z.id)).size, 2);
  assert.ok(zs.some(z => z.id === 'Z' + a) && zs.some(z => z.id === 'Z' + far));
});
