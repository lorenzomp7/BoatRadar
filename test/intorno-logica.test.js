// Gruppo 5, lotto C «Scheda nave» (punti 57, 52, 51): funzioni pure di public/ais-logic.js per la sezione «Intorno»
// della scheda (navi vicine con il lato, ora a bordo e del porto, meteo e onde). La pagina: test/pagina-intorno.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/ais-logic.js');

// punto a distanza d (m) e rilevamento b (gradi veri) da (lat, lon), sulla sfera
const R = L.R_EARTH, RAD = Math.PI / 180;
function dest(lat, lon, b, d) {
  const p1 = lat * RAD, l1 = lon * RAD, th = b * RAD, dr = d / R;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(dr) + Math.cos(p1) * Math.sin(dr) * Math.cos(th));
  const l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(dr) * Math.cos(p1), Math.cos(dr) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / RAD, lon: ((l2 / RAD + 540) % 360) - 180 };
}

// --- Punto 57: navi vicine con il lato ----------------------------------------------------------------------------------

test('punto 57: nave a 090° con prua 000° → «a dritta 90°»; nave a 300° → «a sinistra 60°» (casi del Piano)', () => {
  assert.equal(L.sideWords(L.relativeSide(90, 0)), 'a dritta 90°');
  assert.equal(L.sideWords(L.relativeSide(300, 0)), 'a sinistra 60°');
  assert.deepEqual(L.relativeSide(90, 0), { side: 'dritta', deg: 90 });
  assert.deepEqual(L.relativeSide(300, 0), { side: 'sinistra', deg: 60 });
});

test('punto 57: prua 350 e nave a 010 → «a dritta 20°»; ±5° a prua, oltre 175° a poppa', () => {
  assert.equal(L.sideWords(L.relativeSide(10, 350)), 'a dritta 20°');
  assert.equal(L.sideWords(L.relativeSide(340, 10)), 'a sinistra 30°');
  for (const b of [355, 0, 5, 3.4]) assert.equal(L.relativeSide(b, 0).side, 'prua', String(b));
  assert.equal(L.sideWords(L.relativeSide(0, 0)), 'a prua');
  assert.equal(L.relativeSide(6, 0).side, 'dritta');
  assert.equal(L.relativeSide(180, 0).side, 'poppa');
  assert.equal(L.relativeSide(176, 0).side, 'poppa');
  assert.equal(L.relativeSide(184, 0).side, 'poppa');
  assert.equal(L.sideWords(L.relativeSide(175, 0)), 'a dritta 175°');
  assert.equal(L.sideWords(L.relativeSide(200, 20)), 'a poppa');
  // riferimento non valido → null, e sideWords(null) → null
  assert.equal(L.relativeSide(90, null), null);
  assert.equal(L.relativeSide(90, 360), null);
  assert.equal(L.relativeSide(NaN, 0), null);
  assert.equal(L.sideWords(null), null);
});

test('punto 57: bearingDeg e distanceM, anche attraverso ±180', () => {
  const a = { lat: 0, lon: 0 };
  assert.ok(Math.abs(L.bearingDeg(a, { lat: 0, lon: 1 }) - 90) < 1e-6);
  assert.ok(Math.abs(L.bearingDeg(a, { lat: 1, lon: 0 }) - 0) < 1e-6);
  assert.ok(Math.abs(L.bearingDeg(a, { lat: 0, lon: -1 }) - 270) < 1e-6);
  // dall'est dell'antimeridiano verso ovest: la via corta va a est (090), non a ovest
  const b = L.bearingDeg({ lat: -40, lon: 179.9 }, { lat: -40, lon: -179.9 });
  assert.ok(Math.abs(b - 90) < 0.1, String(b));
  const d = L.distanceM({ lat: -40, lon: 179.9 }, { lat: -40, lon: -179.9 });
  assert.ok(d > 16000 && d < 18000, String(d));   // 0,2° di longitudine a 40° S ≈ 17 km
  // 1 minuto di latitudine ≈ 1 NM
  assert.ok(Math.abs(L.distanceM({ lat: 44, lon: 9 }, { lat: 44 + 1 / 60, lon: 9 }) - 1853.25) < 1);
  assert.equal(L.distanceM({ lat: NaN, lon: 0 }, a), null);
  assert.equal(L.bearingDeg(a, { lat: 0, lon: Infinity }), null);
});

test('punto 57: nearShips entro 9.260 m (9.259 sì, 9.261 no), dalla più vicina, al più max, senza la nave stessa', () => {
  const c = { mmsi: 1, lat: 44.3, lon: 8.9, ref: 0 };
  const list = [
    { mmsi: 1, lat: 44.3, lon: 8.9 },
    { mmsi: 2, ...dest(44.3, 8.9, 90, 9259) },
    { mmsi: 3, ...dest(44.3, 8.9, 300, 9261) },
    { mmsi: 4, ...dest(44.3, 8.9, 300, 1000) },
    { mmsi: 5, ...dest(44.3, 8.9, 180, 500) },
    { mmsi: 6, lat: NaN, lon: 8.9 },
  ];
  const r = L.nearShips(c, list);
  assert.equal(r.total, 3);
  assert.deepEqual(r.rows.map(x => x.mmsi), [5, 4, 2]);
  assert.ok(Math.abs(r.rows[2].d - 9259) < 0.5);
  assert.ok(Math.abs(r.rows[1].b - 300) < 0.01);
  assert.deepEqual(r.rows[1].rel, { side: 'sinistra', deg: 60 });
  assert.deepEqual(r.rows[0].rel, { side: 'poppa', deg: 180 });
  // max: al più 2 righe, total tutte
  const two = L.nearShips(c, list, { max: 2 });
  assert.equal(two.total, 3);
  assert.deepEqual(two.rows.map(x => x.mmsi), [5, 4]);
  // senza riferimento (né prua né rotta): rel null
  assert.equal(L.nearShips({ ...c, ref: null }, list).rows[0].rel, null);
  // centro non valido → nessuna riga, mai eccezioni
  assert.deepEqual(L.nearShips(null, list), { total: 0, rows: [] });
  assert.deepEqual(L.nearShips({ lat: 44, lon: 'x' }, list), { total: 0, rows: [] });
  assert.deepEqual(L.nearShips(c, null), { total: 0, rows: [] });
});

test('punto 57: nearShips attraverso l\'antimeridiano e vicino al polo', () => {
  const c = { mmsi: 1, lat: -40, lon: 179.99, ref: 90 };
  const r = L.nearShips(c, [{ mmsi: 2, lat: -40, lon: -179.99 }, { mmsi: 3, lat: -40, lon: 179.5 }]);
  assert.deepEqual(r.rows.map(x => x.mmsi), [2]);
  assert.equal(r.rows[0].rel.side, 'prua');
  const pole = L.nearShips({ mmsi: 1, lat: 89.99, lon: 0 }, [{ mmsi: 2, lat: 89.99, lon: 120 }]);
  assert.equal(pole.total, 1);
});

test('punto 57: compassWords, bearingText e nearWords (lato, rotta, rilevamento)', () => {
  assert.equal(L.compassWords(0), 'N');
  assert.equal(L.compassWords(44), 'NE');
  assert.equal(L.compassWords(225), 'SO');
  assert.equal(L.compassWords(292.6), 'NO');
  assert.equal(L.compassWords(337.6), 'N');
  assert.equal(L.bearingText(45), '045°');
  assert.equal(L.bearingText(359.7), '000°');
  assert.equal(L.nearWords({ b: 45, rel: { side: 'dritta', deg: 40 } }, 'prua'), 'a dritta 40°');
  assert.equal(L.nearWords({ b: 45, rel: { side: 'sinistra', deg: 60 } }, 'rotta'), 'a sinistra 60° della rotta');
  assert.equal(L.nearWords({ b: 45, rel: null }, null), 'a NE, rilevamento 045°');
});

test('punto 57: C_FMT (NM e kn con la virgola, come fmtDist e fmtSpeed del lotto B)', () => {
  assert.equal(L.C_FMT.dist(50), '50 m');
  assert.equal(L.C_FMT.dist(1852 * 1.23), '1,2 NM');
  assert.equal(L.C_FMT.dist(1852 * 12.6), '13 NM');
  assert.equal(L.C_FMT.speed(12.34), '12,3 kn');
  assert.equal(L.C_FMT.coord(45.4312, -12.3355), '45,43120° N 12,33550° O');
  assert.equal(L.C_FMT.dist(NaN), null);
});

test('punto 57: circleInBox (vicine «solo nella zona caricata» con la nave sul bordo)', () => {
  const box = { w: 8, s: 44, e: 10, n: 45 };
  assert.equal(L.circleInBox({ lat: 44.5, lon: 9 }, 9260, box), true);
  assert.equal(L.circleInBox({ lat: 44.05, lon: 9 }, 9260, box), false);   // 0,05° ≈ 5,6 km dal bordo sud
  assert.equal(L.circleInBox({ lat: 44.5, lon: 8.05 }, 9260, box), false);
  assert.equal(L.circleInBox({ lat: 44.5, lon: 9 }, 9260, null), false);
  // riquadro attraverso l'antimeridiano (w > e)
  assert.equal(L.circleInBox({ lat: 0, lon: 179.9 }, 9260, { w: 170, s: -5, e: -170, n: 5 }), true);
  assert.equal(L.circleInBox({ lat: 0, lon: -169.95 }, 9260, { w: 170, s: -5, e: -170, n: 5 }), false);
});
