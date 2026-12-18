// Voci 29, 67, 40 (Vicino a me, CPA e bussola): funzioni pure di public/ais-logic.js, sezione «Voci 29, 67, 40». Coordinate
// attorno a 44 N 11 E; 1 NM = 1/60 di grado di latitudine, in longitudine diviso per il coseno della latitudine.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/ais-logic.js');
const { CPA, NEARME, CPA_ALERT, motionVector, cpa, tcpaWords, passWords, crossWords, observerState, keepFixes, userPos, phoneHeading,
  smoothHeading, angleOff, coneShips, cpaAlertStep, C_FMT } = L;

const NM = 1852, NOW = 1_800_000_000_000;
const dLat = nm => nm / 60;
const dLon = (nm, lat = 44) => nm / 60 / Math.cos(lat * Math.PI / 180);
// nave a nmE miglia a est e nmN a nord di (44, 11)
const at = (nmE, nmN, extra = {}) => ({ lat: 44 + dLat(nmN), lon: 11 + dLon(nmE, 44 + dLat(nmN) / 2), ts: NOW, ...extra });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (±${tol})`);

test('costanti: CPA, NEARME, CPA_ALERT congelate e coerenti', () => {
  assert.ok(Object.isFrozen(CPA) && Object.isFrozen(NEARME) && Object.isFrozen(CPA_ALERT));
  assert.equal(CPA.maxRangeM, 10 * NM);
  assert.equal(CPA.maxAccM, 500);
  assert.equal(CPA.maxAgeMs, 10 * 60000);
  assert.equal(NEARME.radiusM, 10 * NM);
  assert.equal(NEARME.max, 10);
  assert.equal(CPA_ALERT.settleMs, L.ALERT.settleMs);
});

test('motionVector: velocità e rotta valide, fermo, non disponibili', () => {
  const v = motionVector({ sog: 10, cog: 90 });
  assert.equal(v.ok, true); near(v.vx, 10 * 0.514444, 1e-9); near(v.vy, 0, 1e-9);
  assert.deepEqual(motionVector({ sog: 0, cog: 360 }), { ok: true, vx: 0, vy: 0, still: true });
  assert.equal(motionVector({ sog: 0.3, cog: 360 }).still, true, '0,3 kn: ferma, la rotta non conta');
  for (const sog of [102.3, null, -1, NaN, 'x']) assert.deepEqual(motionVector({ sog, cog: 10 }), { ok: false, why: 'no-speed' });
  assert.deepEqual(motionVector({ sog: 5, cog: 360 }), { ok: false, why: 'no-course' });
  assert.deepEqual(motionVector({ sog: 5, cog: 10, heading: 511 }).ok, true);
  assert.deepEqual(motionVector({ sog: 5, cog: null, heading: 90 }), { ok: false, why: 'no-course' }, 'mai la prua al posto della rotta');
  assert.equal(motionVector(null).ok, false);
});

test('Piano 29: rotta di collisione → CPA 0 dopo 36 minuti', () => {
  const r = cpa({ ...at(0, 0), sog: 10, cog: 0 }, { ...at(6, 6), sog: 10, cog: 270 }, { now: NOW });
  assert.equal(r.ok, true);
  assert.ok(r.dCpaM < 5, 'dCPA ' + r.dCpaM);
  near(r.tCpaMs, 36 * 60000, 2000);
  assert.equal(r.side, null, 'sotto 10 m niente lato');
});

test('Piano 29: rotte divergenti → non valido', () => {
  const r = cpa({ ...at(0, 0), sog: 10, cog: 0 }, { ...at(0, -2), sog: 10, cog: 180 }, { now: NOW });
  assert.deepEqual(r, { ok: false, why: 'diverging' });
});

test('Piano 29: utente fermo, nave a 0,8 NM → «passerà a dritta, a 0,8 NM tra 12 min»', () => {
  const ship = { ...at(-2.4, 0.8), sog: 12, cog: 90 };
  const user = { lat: 44, lon: 11, sog: 0, acc: 15, ts: NOW };
  const r = cpa(ship, user, { now: NOW });
  assert.equal(r.ok, true);
  near(r.dCpaM, 0.8 * NM, 10); near(r.tCpaMs, 12 * 60000, 3000);
  assert.deepEqual(r.side, { side: 'dritta', deg: 90 });
  assert.equal(passWords(r, C_FMT), 'passerà a dritta, a 0,8 NM tra 12 min');
  const south = cpa({ ...at(-2.4, -0.8), sog: 12, cog: 90 }, user, { now: NOW });
  assert.equal(south.side.side, 'sinistra');
});

test('Piano 67: precisione, distanza massima e lato di passaggio', () => {
  const ship = { ...at(-2.4, 0.8), sog: 12, cog: 90 };
  const mk = acc => ({ lat: 44, lon: 11, sog: 0, acc, ts: NOW });
  assert.deepEqual(cpa(ship, mk(800), { now: NOW }), { ok: false, why: 'accuracy' });
  assert.equal(cpa(ship, mk(500), { now: NOW }).ok, true);
  assert.equal(cpa(ship, mk(501), { now: NOW }).why, 'accuracy');
  // distanza: nave a 150 km, 18.000 m (valido) e 18.600 m (range), tutte in avvicinamento
  const far = km => ({ lat: 44, lon: 11 + km / 111.195 / Math.cos(44 * Math.PI / 180), sog: 10, cog: 270, ts: NOW });
  const me = { lat: 44, lon: 11, sog: 0, ts: NOW };
  assert.equal(cpa(far(150), me, { now: NOW }).why, 'range');
  assert.equal(cpa(far(18), me, { now: NOW }).ok, true);
  assert.equal(cpa(far(18.6), me, { now: NOW }).why, 'range');
  // incrocio da destra e da sinistra
  const A = { ...at(0, 0), sog: 10, cog: 0 };
  const right = cpa(A, { ...at(2, 1), sog: 5, cog: 270 }, { now: NOW });
  assert.equal(right.ok, true);
  near(right.dCpaM, 2483, 15); near(right.tCpaMs, 576000, 3000);
  assert.deepEqual(right.side, { side: 'dritta', deg: 117 });
  const left = cpa(A, { ...at(-2, 1), sog: 5, cog: 90 }, { now: NOW });
  assert.equal(left.side.side, 'sinistra');
  assert.equal(crossWords(right, C_FMT), 'incrocio a dritta 117°, a 1,3 NM tra 10 min');
});

test('cpa: casi limite (§2.4)', () => {
  const A = { ...at(0, 0), sog: 10, cog: 0 };
  const B = { ...at(2, 1), sog: 5, cog: 270 };
  // entrambi fermi, paralleli
  assert.equal(cpa({ ...A, sog: 0 }, { ...B, sog: 0 }, { now: NOW }).why, 'still');
  assert.equal(cpa(A, { ...at(1, 0), sog: 10, cog: 0 }, { now: NOW }).why, 'parallel');
  assert.equal(cpa({ ...A, sog: null }, B, { now: NOW }).why, 'no-speed');
  assert.equal(cpa(A, { ...B, cog: 360 }, { now: NOW }).why, 'no-course');
  // 0,3 kn con rotta 360: ferma, valido se l'altra si muove
  assert.equal(cpa({ ...A, sog: 0.3, cog: 360 }, B, { now: NOW }).ok, true);
  // dati non validi: mai eccezioni
  for (const bad of [null, undefined, {}, 'x', { lat: 91, lon: 0 }, { lat: 'a', lon: 1 }]) {
    assert.equal(cpa(A, bad, { now: NOW }).why, 'data');
    assert.equal(cpa(bad, A, { now: NOW }).why, 'data');
  }
  // ts nel futuro = età 0
  assert.equal(cpa({ ...A, ts: NOW + 1e6 }, B, { now: NOW }).ok, true);
  // dati vecchi
  assert.equal(cpa({ ...A, ts: NOW - 10 * 60000 - 1000 }, B, { now: NOW }).why, 'stale');
  assert.equal(cpa({ ...A, ts: NOW - 10 * 60000 }, B, { now: NOW }).ok, true);
  // antimeridiano
  const e = cpa({ lat: 0, lon: 179.99, sog: 10, cog: 90, ts: NOW }, { lat: 0.05, lon: -179.9, sog: 10, cog: 270, ts: NOW }, { now: NOW });
  assert.equal(e.ok, true); near(e.tCpaMs, (0.11 * 111195 + 0) / (20 * 0.514444) * 1000, 60000);
});

test('cpa: tetto del TCPA (2 h esatte valido, +1 s «late»)', () => {
  // A ferma (sog 0) e B che arriva a 4 kn da distanza tale da dare t = 2 h (con maxRangeM alzato)
  const v = 4 * 0.514444, d = v * 7200;
  const mk = extra => cpa({ lat: 0, lon: 0, sog: 0, ts: NOW }, { lat: 0, lon: d / 111194.9 , sog: 4, cog: 270, ts: NOW }, { now: NOW, maxRangeM: 1e7, maxTcpaMs: 7201000, ...extra });
  const r = mk();
  assert.equal(r.ok, true); near(r.tCpaMs, 7200000, 200);
  assert.equal(mk({ maxTcpaMs: 7199000 }).why, 'late');
});

test('cpa: stima morta fino a adesso (fix di 120 s fa)', () => {
  const A = { ...at(0, 0), sog: 10, cog: 0 };
  const old = cpa(A, { ...at(2, 1), sog: 10, cog: 270, ts: NOW - 120000 }, { now: NOW });
  const moved = cpa(A, { ...at(2, 1), lon: at(2, 1).lon - 10 * 0.514444 * 120 / (111194.9 * Math.cos(44.0083 * Math.PI / 180)), sog: 10, cog: 270, ts: NOW }, { now: NOW });
  assert.equal(old.ok, true);
  near(old.dCpaM, moved.dCpaM, 5); near(old.tCpaMs, moved.tCpaMs, 1500);
});

test('tcpaWords, passWords, crossWords', () => {
  assert.equal(tcpaWords(30000), 'meno di 1 min');
  assert.equal(tcpaWords(12 * 60000), '12 min');
  assert.equal(tcpaWords(59.6 * 60000), '1 h');
  assert.equal(tcpaWords(80 * 60000), '1 h 20 min');
  for (const x of [null, -1, NaN, undefined, 'x']) assert.equal(tcpaWords(x), null);
  const res = { ok: true, dCpaM: 8, tCpaMs: 12 * 60000, side: null };
  assert.equal(passWords(res, C_FMT), 'passerà a 8 m tra 12 min');
  assert.equal(passWords({ ...res, dCpaM: 1482, side: { side: 'sinistra', deg: 90 } }, L.C_FMT), 'passerà a sinistra, a 0,8 NM tra 12 min');
  const km = { dist: m => L.fmtDist(m, { dist: 'km' }) };
  assert.equal(passWords({ ...res, dCpaM: 1482, side: { side: 'dritta', deg: 90 } }, km), 'passerà a dritta, a 1,5 km tra 12 min');
  const mi = { dist: m => L.fmtDist(m, { dist: 'mi' }) };
  assert.match(passWords({ ...res, dCpaM: 1482, side: { side: 'dritta', deg: 90 } }, mi), /^passerà a dritta, a 0,9 mi tra 12 min$/);
  assert.equal(passWords({ ok: false, why: 'late' }, C_FMT), null);
  assert.equal(passWords(null, C_FMT), null);
  assert.equal(crossWords({ ok: false }, C_FMT), null);
  assert.equal(crossWords({ ...res, side: null, dCpaM: 100 }, C_FMT), 'incrocio a 100 m tra 12 min');
});

test('userPos e observerState', () => {
  assert.deepEqual(userPos({ latitude: 44, longitude: 11, accuracy: 15, speed: 0.2 }, 5), { lat: 44, lon: 11, acc: 15, speed: 0.2, t: 5 });
  assert.equal(userPos({ latitude: 44, longitude: 11, accuracy: 15, speed: -1 }, 5).speed, null);
  assert.equal(userPos({ latitude: 44, longitude: 11, accuracy: 15, speed: NaN }, 5).speed, null);
  assert.equal(userPos({ latitude: 44, longitude: 11, accuracy: 15, speed: null }, 5).speed, null);
  for (const bad of [null, {}, { latitude: 99, longitude: 1 }, { latitude: 'a', longitude: 1 }]) assert.equal(userPos(bad, 1), null);
  const f = (t, o = {}) => ({ lat: 44, lon: 11, acc: 15, speed: null, t, ...o });
  assert.equal(observerState([f(0, { speed: 0.3 })], 0).still, true);
  assert.equal(observerState([f(0, { speed: 1.3 })], 0).still, false);
  assert.equal(observerState([f(0), f(30000, { lat: 44 + 5 / 111195 })], 30000).still, true);
  assert.equal(observerState([f(0), f(30000, { lat: 44 + 60 / 111195 })], 30000).still, false);
  const one = observerState([f(0)], 0);
  assert.equal(one.still, true); assert.equal(one.why, 'single');
  assert.deepEqual(observerState([], 0), { still: null, speedMs: null, why: 'none' });
});

test('phoneHeading', () => {
  const ios = (h, beta = 10) => ({ webkitCompassHeading: h, beta, gamma: 0 });
  assert.equal(phoneHeading(ios(250), 0).deg, 250);
  assert.equal(phoneHeading(ios(250), 90).deg, 340);
  assert.equal(phoneHeading(ios(250), 0).src, 'ios');
  assert.equal(phoneHeading({ alpha: 90, beta: 10, gamma: 0 }, 0).deg, 270);
  assert.equal(phoneHeading({ alpha: 90, beta: 10, gamma: 0 }, 270).deg, 180);
  near(phoneHeading({ alpha: 0, beta: 90, gamma: 0 }, 0).deg % 360, 0, 1e-6);
  near(phoneHeading({ alpha: 90, beta: 90, gamma: 0 }, 0).deg, 270, 1e-6);
  assert.equal(phoneHeading({ alpha: 0, beta: 90, gamma: 0 }, 0).mode, 'upright');
  assert.equal(phoneHeading({ beta: 10, gamma: 0 }, 0), null);
  assert.equal(phoneHeading({ alpha: NaN }, 0), null);
  assert.equal(phoneHeading(null, 0), null);
  assert.equal(phoneHeading({ webkitCompassHeading: 250, webkitCompassAccuracy: 30, beta: 10 }, 0).accDeg, 30);
});

test('angleOff, coneShips, smoothHeading', () => {
  assert.equal(angleOff(5, 355), 10); assert.equal(angleOff(345, 355), -10); assert.equal(angleOff(180, 0), -180);
  const rows = [{ mmsi: 1, d: 3000, b: 5 }, { mmsi: 2, d: 1000, b: 345 }, { mmsi: 3, d: 500, b: 20 }, { mmsi: 4, d: 2000, b: 10 }];
  const c = coneShips(rows, 355, { halfDeg: 15 });
  assert.deepEqual(c.rows.map(r => r.mmsi), [2, 4, 1]);
  assert.equal(c.total, 3);
  assert.deepEqual(coneShips(rows, 355, { halfDeg: 15, max: 2 }).rows.map(r => r.mmsi), [2, 4]);
  assert.equal(coneShips(rows, 355, { halfDeg: 15, max: 2 }).total, 3);
  assert.equal(coneShips([{ mmsi: 1, d: 1, b: 15 }], 0).rows.length, 1, '±15° esatti dentro');
  assert.equal(coneShips([{ mmsi: 1, d: 1, b: 15.1 }], 0).rows.length, 0);
  assert.deepEqual(coneShips(null, 0), { total: 0, rows: [] });
  let s = smoothHeading(null, 350);
  near(s.deg, 350, 1e-9);
  s = smoothHeading(s, 10);
  assert.ok(s.deg > 350 || s.deg < 10, 'passa per 0, mai per 180: ' + s.deg);
  assert.ok(Math.min(Math.abs(angleOff(s.deg, 0)), 20) < 10);
});

test('cpaAlertStep: evento una volta, isteresi, settle, riarmo', () => {
  const opts = { distM: 0.5 * NM, tcpaMs: 15 * 60000 };
  const hit = { ok: true, dCpaM: 0.3 * NM, tCpaMs: 12 * 60000, side: { side: 'dritta', deg: 90 } };
  let r = cpaAlertStep(null, hit, opts, NOW, 247, 1000);
  assert.equal(r.event.id, '247:cpa:1000');
  assert.equal(r.event.dCpaM, hit.dCpaM);
  const again = cpaAlertStep(r.st, hit, opts, NOW + 15000, 247, 1015);
  assert.equal(again.event, null);
  // sul bordo (poco oltre la soglia, dentro l'isteresi) non riarma
  const edge = { ...hit, dCpaM: 0.52 * NM };
  let s = cpaAlertStep(again.st, edge, opts, NOW + 30000, 247, 1030).st;
  assert.equal(cpaAlertStep(s, hit, opts, NOW + 45000, 247, 1045).event, null);
  // esce oltre l'isteresi e rientra prima di 10 min → niente (settle)
  s = cpaAlertStep(s, { ...hit, dCpaM: 1 * NM }, opts, NOW + 60000, 247, 1060).st;
  assert.equal(cpaAlertStep(s, hit, opts, NOW + 120000, 247, 1120).event, null);
  // dopo 10 min → evento
  s = cpaAlertStep(s, { ...hit, dCpaM: 1 * NM }, opts, NOW + 11 * 60000, 247, 1700).st;
  assert.ok(cpaAlertStep(s, hit, opts, NOW + 12 * 60000, 247, 1800).event);
  // diverging riarma, no-speed no
  let d = cpaAlertStep(null, hit, opts, NOW, 1, 1).st;
  assert.equal(cpaAlertStep(d, { ok: false, why: 'no-speed' }, opts, NOW + 11 * 60000, 1, 2).st.armed, false);
  assert.equal(cpaAlertStep(d, { ok: false, why: 'diverging' }, opts, NOW + 11 * 60000, 1, 2).st.armed, true);
  // sotto soglia ma TCPA oltre il tempo: nessun evento
  assert.equal(cpaAlertStep(null, { ...hit, tCpaMs: 20 * 60000 }, opts, NOW, 1, 1).event, null);
});

test('keepFixes + observerState: fix a 1 s per 30 s senza velocità del GPS: in moto → in moto, fermo → fermo', () => {
  const run = move => {
    let fixes = [];
    for (let i = 0; i <= 30; i++) fixes = keepFixes(fixes, { lat: 44 + (move ? i * 3 / 111195 : 0), lon: 11, acc: 10, speed: null, t: i * 1000 });
    return fixes;
  };
  const moving = run(true), still = run(false);
  assert.ok(moving.length <= NEARME.fixMax, 'tetto: ' + moving.length);
  assert.ok(moving.length >= 3 && moving.length <= 10, 'fix diradati: ' + moving.length);
  assert.equal(moving[moving.length - 1].t, 30000, 'l\'ultimo è sempre il più recente');
  assert.equal(observerState(moving, 30000).still, false, '3 m/s: in moto');
  assert.equal(observerState(moving, 30000).why, 'moved');
  assert.equal(observerState(still, 30000).still, true);
  assert.equal(observerState(still, 30000).why, 'moved');
  // più vecchi di 2 min via; tetto sul numero
  let f = [];
  for (let t = 0; t <= 400000; t += 5000) f = keepFixes(f, { lat: 44, lon: 11, acc: 10, speed: null, t });
  assert.ok(f.length <= NEARME.fixMax);
  assert.ok(f[0].t >= 400000 - 2 * 60000);
  assert.deepEqual(keepFixes([], { lat: 1, lon: 2, t: 5 }), [{ lat: 1, lon: 2, t: 5 }]);
});
