// Voce 49: la sosta si divide in «attesa in rada» (stato 1, o ferma fuori dall'area del porto: raggio enterM dal punto del porto,
// sempre per le zone «Z…», decisione P3 di Lorenzo, alla lettera) e «in banchina». Macchina pura stopStep con tracce sintetiche.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PortIndex, stopStep, newStopState, ARCHIVE_DEFAULTS } = require('../archive');
const R = require('../rade');
const L = require('../public/ais-logic');

const T0 = Date.UTC(2026, 11, 12, 6, 0, 0);
const MIN = 60000, HOUR = 3600e3;
const O = ARCHIVE_DEFAULTS;
const ports = PortIndex.fromFile(path.join(__dirname, '..', 'vendor', 'unlocode', 'porti.json'));
const GOA = ports.byCode('ITGOA');
const fx = (t, p, navStat = 5, sog = 0) => ({ t, lat: p.lat, lon: p.lon, sog, cog: 0, navStat });

// una zona «Z…» di tipo rada lontana dai porti (un'unica cella da 500 m)
const ZC = { lat: 40.5, lon: 8.0 };
function zoneArea(kind = 'rada') {
  const cell = R.cell500(ZC.lat, ZC.lon);
  const z = { id: 'Z' + cell, kind, lat: ZC.lat, lon: ZC.lon, w: 20, a: 20, m: 0, n: 5, hot: 1, cells: new Set([cell]), box: [ZC.lat - 0.002, ZC.lon - 0.002, ZC.lat + 0.002, ZC.lon + 0.002] };
  return { area: new R.AreaIndex(ports, new R.ZoneIndex([z])), id: z.id };
}
// passa i fix alla macchina e raccoglie gli eventi
function run(area, fixes, st = newStopState(null)) {
  const ev = [];
  for (const f of fixes) ev.push(...stopStep(st, f, { ports: area, o: O, destination: null }));
  return { st, ev };
}
const every3 = (from, minutes, make) => { const out = []; for (let m = 0; m <= minutes; m += 3) out.push(make(from + m * MIN, m)); return out; };
const near = (a, b, tol = 3 * MIN) => Math.abs(a - b) <= tol;

test('stopClass: stato 1 = rada; ferma in una zona Z o oltre enterM dal porto = rada; altrimenti banchina', () => {
  const port = { code: 'ITGOA', lat: GOA.lat, lon: GOA.lon };
  const zone = { code: 'Z123456789', lat: ZC.lat, lon: ZC.lon };
  assert.equal(L.stopClass({ ...fx(0, GOA, 1, 0) }, port, 3000), 'rada', 'ancora, entro il porto');
  assert.equal(L.stopClass(fx(0, GOA, 5, 0), port, 3000), 'banchina', 'ormeggiata nel porto');
  assert.equal(L.stopClass(fx(0, { lat: GOA.lat + 0.036, lon: GOA.lon }, 0, 0), port, 3000), 'rada', 'ferma a 4 km: fuori dall\'area del porto');
  assert.equal(L.stopClass(fx(0, ZC, 5, 0), zone, 3000), 'rada', 'ferma in una zona Z');
  assert.equal(L.stopClass(fx(0, ZC, 0, 6), zone, 3000), 'rada', 'in moto (6 kn) nella zona Z: mai banchina, il tempo conta come rada');
  assert.equal(L.stopClass(fx(0, ZC, 0, 0.6), zone, 3000), 'rada', 'rotea a 0,6 kn con stato 0 in una zona Z: rada');
  assert.equal(L.stopClass(fx(0, { lat: GOA.lat + 0.036, lon: GOA.lon }, 5, 0), port, 3000), 'banchina', 'ormeggiata (stato 5) a 4 km dal punto del porto: sempre banchina');
  assert.equal(L.stopClass(fx(0, { lat: GOA.lat + 0.045, lon: GOA.lon }, 5, 0.2), port, 3000), 'banchina', 'stato 5 a 5 km, ancora lenta: banchina');
  assert.equal(L.stopClass(fx(0, { lat: GOA.lat + 0.036, lon: GOA.lon }, 0, 8), port, 3000), 'banchina', 'in moto oltre enterM e senza stato 1');
  assert.equal(L.stopClass(null, port, 3000), 'banchina', 'mai eccezioni');
});

test('caso della voce: 3 h all\'ancora in una zona Z di tipo rada → radaMs 3 h, banchinaMs 0', () => {
  const { area } = zoneArea();
  const fixes = every3(T0, 180, t => fx(t, ZC, 1, 0));
  fixes.push(fx(T0 + 183 * MIN, { lat: ZC.lat + 0.1, lon: ZC.lon }, 0, 10));   // via a 10 kn, oltre exitM
  const { ev } = run(area, fixes);
  const open = ev.find(e => e.kind === 'open'), close = ev.find(e => e.kind === 'close');
  assert.ok(open && close, 'sosta aperta e chiusa');
  assert.match(open.row.porto, /^Z\d+$/);
  assert.ok(near(close.stop.rada, 3 * HOUR), `rada ${close.stop.rada}`);
  assert.equal(close.stop.banchina, 0);
  assert.equal(L.stopWords({ code: open.row.porto, kind: 'rada', arr: T0, dep: T0 + 180 * MIN, radaMs: close.stop.rada, banchinaMs: close.stop.banchina })
    .includes('attesa in rada 3 h'), true);
});

test('zona di tipo ormeggio o sosta: ferma = attesa in rada alla lettera (P3)', () => {
  for (const kind of ['ormeggio', 'sosta']) {
    const { area } = zoneArea(kind);
    const fixes = every3(T0, 60, t => fx(t, ZC, 5, 0));
    fixes.push(fx(T0 + 63 * MIN, { lat: ZC.lat + 0.1, lon: ZC.lon }, 0, 10));
    const close = run(area, fixes).ev.find(e => e.kind === 'close');
    assert.ok(near(close.stop.rada, HOUR), kind);
    assert.equal(close.stop.banchina, 0, kind);
  }
});

test('Genova: 2 h all\'ancora (stato 1) poi 10 h ormeggiata → rada 2 h, banchina 10 h', () => {
  const fixes = every3(T0, 120, t => fx(t, GOA, 1, 0));
  fixes.push(...every3(T0 + 123 * MIN, 600, t => fx(t, GOA, 5, 0)));
  fixes.push(fx(T0 + 730 * MIN, { lat: GOA.lat + 0.2, lon: GOA.lon }, 0, 10));
  const { ev } = run(ports, fixes);
  const close = ev.find(e => e.kind === 'close');
  assert.ok(close, 'chiusa');
  assert.ok(near(close.stop.rada, 2 * HOUR), `rada ${close.stop.rada / MIN} min`);
  assert.ok(near(close.stop.banchina, 10 * HOUR), `banchina ${close.stop.banchina / MIN} min`);
});

test('ferma a 4 km dal punto del porto (fuori da enterM, dentro exitM), senza stato 1 → rada', () => {
  const fixes = every3(T0, 30, t => fx(t, GOA, 5, 0));                                   // entra e apre la sosta
  const t1 = T0 + 33 * MIN;
  fixes.push(...every3(t1, 60, t => fx(t, { lat: GOA.lat + 0.036, lon: GOA.lon }, 0, 0)));   // 4 km a nord
  fixes.push(fx(t1 + 63 * MIN, { lat: GOA.lat + 0.2, lon: GOA.lon }, 0, 10));
  const { ev } = run(ports, fixes);
  const close = ev.find(e => e.kind === 'close');
  assert.ok(close, 'chiusa');
  assert.ok(near(close.stop.rada, 63 * MIN, 4 * MIN), `rada ${close.stop.rada / MIN} min`);
  assert.ok(near(close.stop.banchina, 33 * MIN, 4 * MIN), `banchina ${close.stop.banchina / MIN} min`);
});

test('buco oltre gapMs (7 h) non contato, buco di 1 h contato nella classe del fix prima', () => {
  const fixes = every3(T0, 30, t => fx(t, GOA, 5, 0));            // banchina: 30 min con i 20 prima dell'apertura
  fixes.push(fx(T0 + 30 * MIN + 7 * HOUR, GOA, 5, 0));            // buco di 7 h: non contato
  fixes.push(fx(T0 + 30 * MIN + 8 * HOUR, GOA, 5, 0));            // buco di 1 h: contato
  const { st } = run(ports, fixes);
  assert.equal(st.open.rada, 0);
  assert.equal(st.open.banchina, 90 * MIN);
});

test('i 20 minuti prima dell\'apertura (stopMs) si contano dalla classe del primo fix fermo', () => {
  let { ev } = run(ports, every3(T0, 30, t => fx(t, GOA, 1, 0)));
  let open = ev.find(e => e.kind === 'open');
  assert.equal(open.row.rada_ms, 21 * MIN, 'apre al fix dei 21 min: tutti in rada');
  assert.equal(open.row.banchina_ms, 0);
  ({ ev } = run(ports, every3(T0, 30, t => fx(t, GOA, 5, 0))));
  open = ev.find(e => e.kind === 'open');
  assert.equal(open.row.rada_ms, 0);
  assert.equal(open.row.banchina_ms, 21 * MIN);
});

test('i totali viaggiano negli eventi leg della sosta aperta (ogni legWriteMs)', () => {
  const { ev } = run(ports, every3(T0, 60, t => fx(t, GOA, 5, 0)));
  const legs = ev.filter(e => e.kind === 'leg' && e.stop);
  assert.ok(legs.length >= 1);
  assert.ok(legs.at(-1).stop.banchina > 20 * MIN && legs.at(-1).stop.rada === 0);
});

test('riavvio a sosta aperta: rada e banchina riprese dalla riga; il primo tratto dopo il riavvio non si conta; con NULL resta NULL', () => {
  const row = { id: 7, porto: 'ITGOA', lat: GOA.lat, lon: GOA.lon, arrivo: T0, partenza: null, leg_t: T0 + 3 * HOUR, leg_lat: GOA.lat, leg_lon: GOA.lon,
    rada_ms: 2 * HOUR, banchina_ms: HOUR };
  const st = newStopState(row);
  assert.equal(st.open.rada, 2 * HOUR);
  assert.equal(st.open.banchina, HOUR);
  const t = T0 + 5 * HOUR;
  stopStep(st, fx(t, GOA, 5, 0), { ports, o: O, destination: null });
  assert.equal(st.open.banchina, HOUR, 'primo fix dopo il riavvio: nessun tratto');
  stopStep(st, fx(t + 3 * MIN, GOA, 5, 0), { ports, o: O, destination: null });
  assert.equal(st.open.banchina, HOUR + 3 * MIN);
  const old = newStopState({ ...row, rada_ms: null, banchina_ms: null });
  assert.equal(old.open.rada, null);
  stopStep(old, fx(t, GOA, 5, 0), { ports, o: O, destination: null });
  stopStep(old, fx(t + 3 * MIN, GOA, 5, 0), { ports, o: O, destination: null });
  assert.equal(old.open.rada, null);
  assert.equal(old.open.banchina, null);
  const ev = stopStep(old, fx(t + 30 * MIN, { lat: GOA.lat + 0.2, lon: GOA.lon }, 0, 10), { ports, o: O, destination: null });
  assert.equal(ev.find(e => e.kind === 'close').stop, null, 'sosta di prima: divisione non nota');
});

test('sosta chiusa dall\'apertura di un\'altra: i totali restano quelli accumulati', () => {
  const BCN = ports.byCode('ESBCN');
  const fixes = every3(T0, 60, t => fx(t, GOA, 1, 0));
  fixes.push(...every3(T0 + 12 * HOUR, 30, t => fx(t, BCN, 5, 0)));   // salto a Barcellona senza fix in mezzo
  const { ev } = run(ports, fixes);
  const close = ev.find(e => e.kind === 'close');
  assert.ok(close && close.stop && close.stop.rada >= 57 * MIN && close.stop.banchina === 0);
});

test('decisione (d): 3 h in una rada Z, trasferta, 5 h nel porto vicino → due soste distinte (rada 3 h, banchina 5 h)', () => {
  const zc = { lat: GOA.lat - 0.08, lon: GOA.lon };         // a circa 9 km dal punto del porto, fuori da enterM
  const cell = R.cell500(zc.lat, zc.lon);
  const z = { id: 'Z' + cell, kind: 'rada', lat: zc.lat, lon: zc.lon, w: 20, a: 20, m: 0, n: 5, hot: 1, cells: new Set([cell]), box: [zc.lat - 0.002, zc.lon - 0.002, zc.lat + 0.002, zc.lon + 0.002] };
  const area = new R.AreaIndex(ports, new R.ZoneIndex([z]));
  const fixes = every3(T0, 180, t => fx(t, zc, 1, 0));
  // trasferta a 8 kn verso il porto (oltre exitM dalla rada), poi 5 h ormeggiata a Genova
  for (let i = 1; i <= 6; i++) fixes.push(fx(T0 + 180 * MIN + i * 4 * MIN, { lat: zc.lat + (GOA.lat - zc.lat) * i / 7, lon: zc.lon }, 0, 8));
  const tPort = T0 + 210 * MIN;
  fixes.push(...every3(tPort, 300, t => fx(t, GOA, 5, 0)));
  fixes.push(fx(tPort + 303 * MIN, { lat: GOA.lat + 0.2, lon: GOA.lon }, 0, 10));
  const { ev } = run(area, fixes);
  const opens = ev.filter(e => e.kind === 'open'), closes = ev.filter(e => e.kind === 'close');
  assert.equal(opens.length, 2, 'due aperture');
  assert.equal(closes.length, 2, 'due chiusure');
  assert.match(opens[0].row.porto, /^Z\d+$/);
  assert.equal(opens[1].row.porto, 'ITGOA');
  assert.ok(near(closes[0].stop.rada, 3 * HOUR, 15 * MIN) && closes[0].stop.banchina === 0, `rada Z: ${closes[0].stop.rada / MIN} min rada, ${closes[0].stop.banchina / MIN} banchina`);
  assert.ok(near(closes[1].stop.banchina, 5 * HOUR, 6 * MIN) && closes[1].stop.rada === 0, `porto: ${closes[1].stop.banchina / MIN} min banchina, ${closes[1].stop.rada / MIN} rada`);
});
