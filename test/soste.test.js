// Soste e viaggi (punto 102, archive.js): PortIndex reale (vendor/unlocode/porti.json), macchina delle soste stopStep e
// viaggi fra due soste dall'archivio SQLite, con ora finta. Tracce sintetiche Genova → Barcellona, senza rete.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openArchive, PortIndex, stopStep, newStopState, legStep, newLeg, ARCHIVE_DEFAULTS } = require('../archive');
const { distanceM } = require('../public/ais-logic');

const T0 = Date.UTC(2026, 11, 12, 6, 0, 0);
const MIN = 60000, HOUR = 3600e3, KN = 1852 / 3600;
const GOA = { lat: 44.41, lon: 8.93 }, BCN = { lat: 41.35, lon: 2.17 };   // entro 3 km da ITGOA e da ESBCN
const ports = PortIndex.fromFile(path.join(__dirname, '..', 'vendor', 'unlocode', 'porti.json'));
const O = ARCHIVE_DEFAULTS;
const dirs = [], opened = [];
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
function open(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-soste-'));
  dirs.push(dir);
  const ar = openArchive(path.join(dir, 'a.sqlite'), opts);
  opened.push(ar);
  return ar;
}
const still = (t, p) => ({ t, lat: p.lat, lon: p.lon, sog: 0, cog: 0, navStat: 5 });
const moving = (t, p, sog = 15) => ({ t, lat: p.lat, lon: p.lon, sog, cog: 90, navStat: 0 });

// traccia: GOA ferma 2 h (un fix ogni 3 min), poi 15 kn verso BCN (un fix ogni 10 min), poi BCN ferma 1 h. gapAt = ora (da T0) e
// durata di un buco senza posizioni durante il viaggio. Restituisce i fix e gli estremi per i controlli.
function trackGoaBcn({ gapMs = 0, stillGoaMin = 120, stillBcnMin = 60 } = {}) {
  const fixes = [];
  let t = T0;
  for (let m = 0; m <= stillGoaMin; m += 3) fixes.push(still(T0 + m * MIN, GOA));
  const lastStillGoa = fixes[fixes.length - 1];
  const total = distanceM(GOA, BCN), step = 15 * KN * 600;   // 15 kn per 10 min
  const n = Math.ceil(total / step);
  t = lastStillGoa.t;
  const sail = [];
  for (let i = 1; i < n; i++) {
    t += 10 * MIN;
    if (gapMs && i === Math.floor(n / 2)) t += gapMs;
    const k = i / n;
    sail.push(moving(t, { lat: GOA.lat + (BCN.lat - GOA.lat) * k, lon: GOA.lon + (BCN.lon - GOA.lon) * k }));
  }
  fixes.push(...sail);
  t += 10 * MIN;
  const firstStillBcn = still(t, BCN);
  for (let m = 0; m <= stillBcnMin; m += 3) fixes.push(still(t + m * MIN, BCN));
  return { fixes, lastStillGoa, firstStillBcn, sail };
}
const feed = (ar, mmsi, fixes, extra = {}) => { for (const f of fixes) ar.position(mmsi, f, f.t, extra); };

test('PortIndex: Genova e Barcellona entro 3 km, il mare aperto no', () => {
  assert.ok(ports && ports.size > 12000);
  assert.equal(ports.nearest(GOA.lat, GOA.lon, 3000).code, 'ITGOA');
  assert.equal(ports.nearest(BCN.lat, BCN.lon, 3000).code, 'ESBCN');
  assert.equal(ports.nearest(40.0, 5.0, 3000), null);
  const g = ports.nearest(GOA.lat, GOA.lon, 3000);
  assert.ok(g.d < 3000 && g.name && g.cc === 'IT');
  assert.equal(ports.nearest(44.41, 8.93, 100), null, 'raggio piccolo: nessun porto');
  // attraverso l'antimeridiano e ai poli: mai eccezioni
  assert.equal(ports.nearest(0, 179.99, 3000), null);
  assert.equal(ports.nearest(89.9, 0, 3000), null);
  assert.equal(ports.nearest(NaN, 0, 3000), null);
  assert.deepEqual(ports.byCode('ITGOA') && { code: ports.byCode('ITGOA').code, cc: ports.byCode('ITGOA').cc }, { code: 'ITGOA', cc: 'IT' });
});

test('PortIndex: file assente o non valido → null, mai eccezioni', () => {
  assert.equal(PortIndex.fromFile(path.join(os.tmpdir(), 'non-esiste-boatradar.json')), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-soste-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'x.json'), '{"v":1}');
  assert.equal(PortIndex.fromFile(path.join(dir, 'x.json')), null);
});

test('traccia Genova → ferma 2 h → mare → Barcellona → ferma: 2 soste e 1 viaggio GOA → BCN con durata e distanza giuste', () => {
  const ar = open();
  const { fixes, lastStillGoa, firstStillBcn } = trackGoaBcn();
  const vessels = new Map([[247333333, { mmsi: 247333333, name: 'TRAGHETTO', destination: 'BARCELONA', staticTs: T0 }]]);
  ar.touch(247333333, T0);
  feed(ar, 247333333, fixes, { destination: 'BARCELONA' });
  ar.flush(fixes[fixes.length - 1].t, vessels);
  const so = ar.db.prepare('SELECT * FROM soste ORDER BY arrivo').all();
  assert.equal(so.length, 2);
  assert.deepEqual(so.map(r => r.porto), ['ITGOA', 'ESBCN']);
  assert.equal(so[0].arrivo, T0, 'arrivo = inizio della sequenza ferma');
  assert.equal(so[0].partenza, lastStillGoa.t);
  assert.equal(so[1].arrivo, firstStillBcn.t);
  assert.equal(so[1].partenza, null);
  const v = ar.viaggi(247333333, {});
  assert.equal(v.viaggi.length, 1);
  const x = v.viaggi[0];
  assert.equal(x.from.code, 'ITGOA');
  assert.equal(x.to.code, 'ESBCN');
  assert.equal(x.dep, lastStillGoa.t);
  assert.equal(x.arr, firstStillBcn.t);
  assert.equal(x.durMs, firstStillBcn.t - lastStillGoa.t, 'durata esatta');
  // distanza: somma fra i fix dall'ultimo fermo a GOA al primo fermo a BCN
  const path_ = [lastStillGoa, ...fixes.filter(f => f.t > lastStillGoa.t && f.t < firstStillBcn.t), firstStillBcn];
  let want = 0;
  for (let i = 1; i < path_.length; i++) want += distanceM(path_[i - 1], path_[i]);
  assert.ok(Math.abs(x.distM - want) / want < 0.03, `distanza ${x.distM} contro ${want}`);
  assert.equal(x.unseen, false);
  assert.deepEqual(x.dest, { text: 'BARCELONA', code: 'ESBCN' });
  assert.equal(x.from.name, ports.byCode('ITGOA').name);
});

test('buco di 8 h durante il viaggio → «tratto non visto»; con 5 h no', () => {
  for (const [gapMs, unseen] of [[8 * HOUR, true], [5 * HOUR, false]]) {
    const ar = open();
    const { fixes } = trackGoaBcn({ gapMs });
    feed(ar, 247333333, fixes);
    ar.flush(fixes[fixes.length - 1].t, new Map());
    const v = ar.viaggi(247333333, {});
    assert.equal(v.viaggi.length, 1);
    assert.equal(v.viaggi[0].unseen, unseen, `buco di ${gapMs / HOUR} h`);
  }
});

test('nave ferma 3 h in mare aperto → nessuna sosta; 15 min in porto → nessuna', () => {
  const ar = open();
  for (let m = 0; m <= 180; m += 3) ar.position(247000001, still(T0 + m * MIN, { lat: 40.0, lon: 5.0 }), T0 + m * MIN);
  for (let m = 0; m <= 15; m += 3) ar.position(247000002, still(T0 + m * MIN, GOA), T0 + m * MIN);
  ar.flush(T0 + 4 * HOUR, new Map());
  assert.equal(ar.db.prepare('SELECT COUNT(*) AS n FROM soste').get().n, 0);
});

test('uscita: 2 kn oltre 5 km → resta aperta; 10 kn entro 5 km → resta aperta; 10 kn oltre 5 km → chiusa con partenza = ultimo fix fermo', () => {
  const far = { lat: GOA.lat + 0.06, lon: GOA.lon };   // ~6,7 km a nord
  const near = { lat: GOA.lat + 0.03, lon: GOA.lon };  // ~3,3 km
  const cases = [[far, 2, true], [near, 10, true], [far, 10, false]];
  for (const [pos, sog, stillOpen] of cases) {
    const st = newStopState(null), ctx = { ports, o: O, destination: null };
    let ev = [];
    for (let m = 0; m <= 60; m += 3) ev.push(...stopStep(st, still(T0 + m * MIN, GOA), ctx));
    assert.equal(ev.filter(e => e.kind === 'open').length, 1);
    const out = stopStep(st, moving(T0 + 63 * MIN, pos, sog), ctx);
    assert.equal(!!st.open, stillOpen, `${sog} kn a ${Math.round(distanceM(GOA, pos))} m`);
    if (!stillOpen) {
      assert.equal(out.length, 1);
      assert.equal(out[0].kind, 'close');
      assert.equal(out[0].partenza, T0 + 60 * MIN);
    } else assert.equal(out.length, 0);
  }
});

test('uscita con velocità n.d.: due fix lontani 6 km in 10 min → chiusa', () => {
  const st = newStopState(null), ctx = { ports, o: O, destination: null };
  for (let m = 0; m <= 60; m += 3) stopStep(st, still(T0 + m * MIN, GOA), ctx);
  const nd = (t, p) => ({ t, lat: p.lat, lon: p.lon, sog: 102.3, cog: 360, navStat: 15 });
  stopStep(st, nd(T0 + 66 * MIN, { lat: GOA.lat + 0.02, lon: GOA.lon }), ctx);   // ~2,2 km: ancora dentro
  assert.ok(st.open);
  const out = stopStep(st, nd(T0 + 76 * MIN, { lat: GOA.lat + 0.08, lon: GOA.lon }), ctx);   // 6,7 km più in là in 10 min: ~20 kn
  assert.equal(out[0]?.kind, 'close');
  assert.equal(out[0].partenza, T0 + 60 * MIN);
});

test('sosta in un altro porto: la prima si chiude con la partenza dell\'ultimo fix fermo lì, poi si apre la nuova', () => {
  const st = newStopState(null), ctx = { ports, o: O, destination: null };
  const all = [];
  for (let m = 0; m <= 60; m += 3) all.push(...stopStep(st, still(T0 + m * MIN, GOA), ctx));
  // salto direttamente a Barcellona (nessun fix in mezzo): ferma da 25 min
  const t1 = T0 + 70 * MIN;
  for (let m = 0; m <= 30; m += 3) all.push(...stopStep(st, still(t1 + m * MIN, BCN), ctx));
  const main = all.filter(e => e.kind !== 'leg');   // i 'leg' di una sosta aperta scrivono l'ultimo fermo (B4)
  const kinds = main.map(e => e.kind + ':' + (e.row?.porto || ''));
  assert.deepEqual(kinds, ['open:ITGOA', 'close:', 'open:ESBCN']);
  assert.equal(main[1].partenza, T0 + 60 * MIN);
  assert.equal(main[2].row.arrivo, t1);
});

test('ripresa dopo un riavvio dalla riga della sosta: il buco di 7 h conta nel gap → «non visto»', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-soste-')), 'a.sqlite');
  dirs.push(path.dirname(file));
  let ar = openArchive(file);
  const { fixes, lastStillGoa } = trackGoaBcn();
  // prima parte: fino a un'ora di navigazione
  const part1 = fixes.filter(f => f.t <= lastStillGoa.t + 70 * MIN);
  feed(ar, 247333333, part1);
  ar.flush(part1[part1.length - 1].t, new Map(), { final: true });
  ar.close();
  ar = openArchive(file);
  opened.push(ar);
  // il server era giù 7 h: riprende da lì con le posizioni più avanti lungo la stessa rotta
  const resume = trackGoaBcn({ gapMs: 0 }).fixes.filter(f => f.t > lastStillGoa.t + 70 * MIN);
  const shifted = resume.map(f => ({ ...f, t: f.t + 7 * HOUR }));
  feed(ar, 247333333, shifted);
  ar.flush(shifted[shifted.length - 1].t, new Map());
  const v = ar.viaggi(247333333, {});
  assert.equal(v.viaggi.length, 1);
  assert.equal(v.viaggi[0].unseen, true);
  assert.equal(v.viaggi[0].from.code, 'ITGOA');
  assert.equal(v.viaggi[0].to.code, 'ESBCN');
});

test('destinazione dichiarata BARCELONA → codice ESBCN; testo non riconosciuto → codice null', () => {
  for (const [dest, code] of [['BARCELONA', 'ESBCN'], ['PER ORDINI', null]]) {
    const ar = open();
    const { fixes } = trackGoaBcn();
    feed(ar, 247333333, fixes, { destination: dest });
    ar.flush(fixes[fixes.length - 1].t, new Map());
    const x = ar.viaggi(247333333, {}).viaggi[0];
    assert.equal(x.dest.text, dest);
    assert.equal(x.dest.code, code);
  }
});

test('«In porto»: sosta aperta e posizione viva entro 5 km → inPort; senza posizione viva → null', () => {
  const ar = open();
  const { fixes } = trackGoaBcn();
  feed(ar, 247333333, fixes);
  const last = fixes[fixes.length - 1];
  ar.flush(last.t, new Map());
  const alive = ar.viaggi(247333333, { pos: { lat: last.lat, lon: last.lon, live: true } });
  assert.equal(alive.inPort.code, 'ESBCN');
  assert.equal(alive.inPort.since, fixes.find(f => f.lat === BCN.lat).t);
  assert.equal(ar.viaggi(247333333, {}).inPort, null);
  assert.equal(ar.viaggi(247333333, { pos: { lat: last.lat, lon: last.lon, live: false } }).inPort, null);
  assert.equal(ar.viaggi(247333333, { pos: { lat: 40, lon: 5, live: true } }).inPort, null, 'posizione lontana dal porto');
});

test('al più 10 viaggi, i più recenti prima', () => {
  const ar = open();
  const ins = ar.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza, dist_m, gap_ms) VALUES (5, ?, 0, 0, ?, ?, 1000, 0)');
  const list = ['ITGOA', 'ESBCN'];
  for (let i = 0; i < 15; i++) ins.run(list[i % 2], T0 + i * 10 * HOUR, i === 14 ? null : T0 + i * 10 * HOUR + 2 * HOUR);
  const v = ar.viaggi(5, {});
  assert.equal(v.viaggi.length, 10);
  assert.ok(v.viaggi[0].arr > v.viaggi[9].arr);
  assert.equal(v.viaggi[0].arr, T0 + 14 * 10 * HOUR);
});

test('legStep: distanza dai fix conservati, gap massimo e ultima destinazione non vuota mentre in moto', () => {
  const leg = newLeg({ t: T0, lat: 44, lon: 9, sog: 0, navStat: 5 });
  legStep(leg, { t: T0 + 10 * MIN, lat: 44.01, lon: 9, sog: 10, cog: 0, navStat: 0 }, 'GENOVA', O);
  legStep(leg, { t: T0 + 90 * MIN, lat: 44.1, lon: 9, sog: 10, cog: 0, navStat: 0 }, '', O);
  assert.equal(leg.gap, 80 * MIN);
  assert.equal(leg.dest, 'GENOVA');
  assert.ok(Math.abs(leg.dist - 11120) < 200, String(leg.dist));
});
