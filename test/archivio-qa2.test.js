// Secondo giro QA (voci 100 e 102): casi che le mutazioni sulle correzioni hanno mostrato scoperti. Ora finta, file temporanei, senza rete.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openArchive, PortIndex, stopStep, newStopState, ARCHIVE_DEFAULTS } = require('../archive');
const { distanceM } = require('../public/ais-logic');

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);
const MIN = 60000, HOUR = 3600e3;
const dirs = [], opened = [];
const tmpFile = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-qa2-')); dirs.push(d); return path.join(d, 'archive.sqlite'); };
const open = (file = tmpFile(), opts = {}) => { const ar = openArchive(file, opts); opened.push(ar); return ar; };
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
const rows = (ar, sql, ...a) => ar.db.prepare(sql).all(...a);
const still = (t, p) => ({ t, lat: p.lat, lon: p.lon, sog: 0, cog: 0, navStat: 5 });
const moving = (t, p, sog = 8) => ({ t, lat: p.lat, lon: p.lon, sog, cog: 90, navStat: 0 });

// due porti finti a 7 km l'uno dall'altro (44° N: 1° di longitudine = 80,08 km)
const A = { code: 'XXAAA', cc: 'XX', name: 'Alfa', lat: 44, lon: 9 };
const B = { code: 'XXBBB', cc: 'XX', name: 'Beta', lat: 44, lon: 9 + 7 / 80.08 };
const east = (p, km) => ({ lat: p.lat, lon: p.lon + km / 80.08 });
const north = (p, km) => ({ lat: p.lat + km / 111.32, lon: p.lon });
const fake = (...list) => new PortIndex({ byCode: new Map(list.map(p => [p.code, p])), size: list.length });
const run = (ports, steps, destination = null) => {
  const st = newStopState(null), ev = [];
  for (const [f, dest] of steps) ev.push(...stopStep(st, f, { ports, o: ARCHIVE_DEFAULTS, destination: dest === undefined ? destination : dest }));
  return { st, ev };
};
const stillAt = (p, from, to, step = 3) => { const r = []; for (let m = from; m <= to; m += step) r.push([still(T0 + m * MIN, p)]); return r; };

// ---- 102: partenza mai dopo l'arrivo successivo (porti a 7 km: dentro exitM di A c'è un punto che per «più vicino» è B) ----------
test('102: la nave è ferma fuori da A (vicino a B), rientra nel raggio di A (ancora più vicina a B), poi riesce: partenza mai dopo l\'arrivo a B', () => {
  const ports = fake(A, B);
  const P1 = east(B, 0.5), P2 = east(A, 4.5);   // P1: 7,5 km da A, 0,5 da B; P2: 4,5 km da A (dentro exitM) e 2,5 km da B (il più vicino)
  assert.ok(distanceM(P1, A) > 5000 && distanceM(P1, B) < 3000);
  assert.ok(distanceM(P2, A) < 5000 && distanceM(P2, B) < distanceM(P2, A) && distanceM(P2, B) < 3000);
  const { ev } = run(ports, [
    ...stillAt(A, 0, 30),
    [still(T0 + 33 * MIN, P1)], [still(T0 + 36 * MIN, P2)], [still(T0 + 60 * MIN, P2)],   // dentro il raggio di A: la sosta di B non si apre
    [still(T0 + 63 * MIN, P1)],
  ]);
  const opens = ev.filter(e => e.kind === 'open'), close = ev.find(e => e.kind === 'close');
  assert.equal(opens.length, 2);
  assert.equal(opens[1].row.porto, 'XXBBB');
  assert.equal(opens[1].row.arrivo, T0 + 33 * MIN);
  assert.ok(close);
  assert.ok(close.partenza <= opens[1].row.arrivo, `partenza ${(close.partenza - T0) / MIN} min dopo l'arrivo ${(opens[1].row.arrivo - T0) / MIN} min`);
  assert.equal(close.partenza, T0 + 33 * MIN);
});

// ---- 102: il viaggio provvisorio (st.prov) -------------------------------------------------------------------------------
const maneuver = [[moving(T0 + 33 * MIN, east(A, 1)), 'BARCELONA'], [moving(T0 + 35 * MIN, east(A, 2)), 'BARCELONA'], [moving(T0 + 37 * MIN, east(A, 1)), 'BARCELONA'],
  [moving(T0 + 39 * MIN, A), 'BARCELONA']];
test('102: manovre in moto dentro il raggio del porto: all\'uscita il viaggio parte dall\'ultimo fermo, con la distanza percorsa, la destinazione e l\'ultimo fix', () => {
  const ports = fake(A);
  const exit = moving(T0 + 45 * MIN, north(A, 9), 12);
  const { ev } = run(ports, [...stillAt(A, 0, 30), ...maneuver, [exit, null]]);
  const close = ev.find(e => e.kind === 'close');
  assert.ok(close);
  assert.equal(close.partenza, T0 + 30 * MIN, 'partenza = ultimo fermo');
  assert.equal(close.leg.dest, 'BARCELONA', 'la destinazione dichiarata durante la manovra');
  assert.equal(close.leg.t, exit.t, 'l\'ultimo fix (quello d\'uscita) è nel viaggio');
  assert.ok(close.leg.dist > 11500, `dist ${close.leg.dist}: 2 km fuori e ritorno più 9 km a nord`);
  assert.ok(close.leg.dist < 13500, `dist ${close.leg.dist}`);
});

test('102: una manovra poi di nuovo fermo nel porto: il viaggio provvisorio si butta, la distanza parte dall\'ultimo fermo', () => {
  const ports = fake(A);
  const exit = moving(T0 + 60 * MIN, north(A, 9), 12);
  const { ev } = run(ports, [...stillAt(A, 0, 30), ...maneuver, [still(T0 + 42 * MIN, A)], [still(T0 + 45 * MIN, A)], [exit, null]]);
  const close = ev.find(e => e.kind === 'close');
  assert.ok(close);
  assert.equal(close.partenza, T0 + 45 * MIN);
  assert.equal(close.leg.dest, null, 'la destinazione della manovra di prima non resta');
  assert.ok(close.leg.dist > 8500 && close.leg.dist < 9500, `dist ${close.leg.dist}: solo i 9 km a nord`);
});

// ---- 100: dopo un riavvio la nave ferma conserva il suo avanzamento: scritto anche da ferma, non solo alla chiusura -------------
test('100: una sosta aperta e ferma da più di legWriteMs: un flush normale (non finale) scrive l\'ultimo fermo nelle colonne leg_*', () => {
  const ports = fake(A);
  const ar = open(tmpFile(), { ports });
  for (let m = 0; m <= 45; m += 3) ar.position(5, still(T0 + m * MIN, A), T0 + m * MIN, {});
  ar.flush(T0 + 46 * MIN, new Map());
  const r = rows(ar, 'SELECT porto, leg_t, leg_lat, leg_lon FROM soste')[0];
  assert.equal(r.porto, 'XXAAA');
  assert.ok(r.leg_t != null && r.leg_t > T0 + 25 * MIN, `leg_t ${r.leg_t}: scritto da fermo (ogni legWriteMs), non solo alla chiusura`);
  assert.ok(Math.abs(r.leg_lat - A.lat) < 1e-6);
});

// ---- 100: bandiera, confronto con l'ultimo MMSI visto per quell'IMO -------------------------------------------------------------
test('100: più navi con lo stesso IMO: la bandiera si confronta con l\'ultima vista, non con la prima', () => {
  const imo = 9074729;   // IMO valido (cifra di controllo)
  const ar = open();
  const vessels = new Map([[247000001, { name: 'UNO', imo, staticTs: T0 }], [247000002, { name: 'VELA', imo, staticTs: T0 }], [538000003, { name: 'VELA', imo, staticTs: T0 }]]);
  ar.touch(247000001, T0); ar.flush(T0 + 1000, vessels);
  ar.touch(247000002, T0 + 2 * HOUR); ar.flush(T0 + 2 * HOUR + 1000, vessels);
  ar.touch(538000003, T0 + 4 * HOUR); ar.flush(T0 + 4 * HOUR + 1000, vessels);
  const c = rows(ar, "SELECT mmsi, campo, prima, dopo FROM cambi WHERE campo = 'bandiera'");
  assert.ok(c.some(r => r.mmsi === 538000003), JSON.stringify(c));
});

// ---- 100: file «quasi» valido ---------------------------------------------------------------------------------------------------
test('100: pagina interna rovinata (il file si apre ma non passa quick_check): quarantena .bad e archivio ripartito', () => {
  const file = tmpFile();
  let ar = open(file);
  const vessels = new Map();
  for (let i = 0; i < 400; i++) { const m = 247000000 + i; vessels.set(m, { name: 'NAVE ' + i, callSign: 'C' + i, destination: 'GENOVA'.repeat(5), staticTs: T0 }); ar.touch(m, T0); }
  ar.flush(T0 + 1000, vessels);
  ar.close();
  fs.rmSync(file + '-wal', { force: true }); fs.rmSync(file + '-shm', { force: true });
  const buf = fs.readFileSync(file);
  assert.ok(buf.length > 4096 * 4, 'file abbastanza grande: ' + buf.length);
  const p = buf.length / 4096 - 3;   // una pagina foglia: l'apertura non la legge, solo quick_check
  buf.fill(0xA5, p * 4096 + 8, p * 4096 + 200);
  fs.writeFileSync(file, buf);
  fs.writeFileSync(file + '.open', '');   // come dopo un kill -9: il segnale di apertura è rimasto e quick_check gira
  ar = open(file);
  assert.equal(ar.ok, true);
  assert.ok(fs.readdirSync(path.dirname(file)).some(n => /\.bad-\d+$/.test(n)), 'il file rovinato è in quarantena');
  assert.match(String(ar.stats().quickCheck), /quarantena/);
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM navi')[0].n, 0);
});

