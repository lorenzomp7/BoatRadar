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

// --- Punto 52: ora a bordo e del porto ----------------------------------------------------------------------------------

test('punto 52: longitudine 12° → UTC+1; −7,6° → UTC−1; 172° → UTC+11 (casi del Piano), ±7,5°, ±180°, 0', () => {
  assert.equal(L.nauticalZone(12), 1);
  assert.equal(L.nauticalZone(-7.6), -1);
  assert.equal(L.nauticalZone(172), 11);
  assert.equal(L.nauticalZone(7.5), 1);
  assert.equal(L.nauticalZone(-7.5), -1);
  assert.equal(L.nauticalZone(7.49), 0);
  assert.equal(L.nauticalZone(180), 12);
  assert.equal(L.nauticalZone(-180), -12);
  assert.ok(Object.is(L.nauticalZone(0), 0) && Object.is(L.nauticalZone(-0.1), 0));
  assert.equal(L.nauticalZone(NaN), null);
  assert.equal(L.nauticalZone(200), null);
  assert.equal(L.offsetText(1), 'UTC+1');
  assert.equal(L.offsetText(-1), 'UTC−1');
  assert.equal(L.offsetText(0), 'UTC');
});

test('punto 52: shipTimeWords «Ora a bordo 14:20 (UTC+1, fuso nautico)», anche oltre la mezzanotte', () => {
  assert.equal(L.shipTimeWords(Date.UTC(2026, 11, 1, 13, 20), 12), 'Ora a bordo 14:20 (UTC+1, fuso nautico)');
  assert.equal(L.shipTimeWords(Date.UTC(2026, 11, 1, 23, 5), 172), 'Ora a bordo 10:05 (UTC+11, fuso nautico)');
  assert.equal(L.shipTimeWords(Date.UTC(2026, 11, 1, 2, 0), -70), 'Ora a bordo 21:00 (UTC−5, fuso nautico)');
  assert.equal(L.shipTimeWords(Date.UTC(2026, 11, 1, 2, 0), NaN), null);
  assert.equal(L.shipTimeWords(NaN, 12), null);
});

test('punto 52: COUNTRY_TZ è la tabella di tools/fusi-paesi.js su zone.tab di tzdata 2026f (216 paesi)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const { countryTz } = require('../tools/fusi-paesi.js');
  const want = countryTz(fs.readFileSync(path.join(__dirname, 'fixtures/zone-2026f.tab'), 'utf8'));
  assert.deepEqual({ ...L.COUNTRY_TZ }, want);
  assert.equal(Object.keys(L.COUNTRY_TZ).length, 216);
  assert.equal(L.COUNTRY_TZ.IT, 'Europe/Rome');
  assert.equal(L.COUNTRY_TZ.US, undefined, 'più fusi: niente');
});

test('punto 52: locodeZone («ITLIV», «IT LIV», «it-liv» → Europe/Rome; nomi liberi e paesi con più fusi → null)', () => {
  for (const d of ['IT LIV', 'it-liv', ' IT LIV ']) assert.deepEqual(L.locodeZone(d), { code: 'ITLIV', cc: 'IT', zone: 'Europe/Rome', compact: false }, d);
  assert.deepEqual(L.locodeZone('ITLIV'), { code: 'ITLIV', cc: 'IT', zone: 'Europe/Rome', compact: true });
  assert.deepEqual(L.locodeZone('NLRTM'), { code: 'NLRTM', cc: 'NL', zone: 'Europe/Amsterdam', compact: true });
  for (const d of ['LIVORNO', 'USNYC', 'US NYC', 'XXABC', '', null, 42, 'IT LIVORNO', 'ITLI'])
    assert.equal(L.locodeZone(d), null, String(d));
  // destinazioni comuni che sembrano un codice ma sono parole (AT = Austria, GE = Georgia, MA = Marocco…)
  for (const d of ['AT SEA', 'GENOA', 'MALTA', 'MALMO', 'DOVER', 'PALMA', 'LAGOS', 'SINES', 'BELEM', 'GAETA'])
    assert.equal(L.locodeZone(d), null, d);
});

test('punto 52: portTimeWords con l\'ora legale (ETA di luglio a Roma → UTC+2, di dicembre UTC+1)', () => {
  const z = L.locodeZone('ITLIV');
  const july = L.portTimeWords(Date.UTC(2027, 6, 15, 7, 0), z);
  assert.equal(july, 'ETA 15 lug 09:00 ora del porto, se ITLIV è un codice UN/LOCODE (Italia, UTC+2)');
  assert.equal(L.portTimeWords(Date.UTC(2027, 6, 15, 7, 0), L.locodeZone('IT LIV')), 'ETA 15 lug 09:00 ora del porto ITLIV, Italia (UTC+2)');
  assert.equal(L.portTimeWords(Date.UTC(2026, 11, 2, 8, 0), L.locodeZone('IT-LIV')), 'ETA 2 dic 09:00 ora del porto ITLIV, Italia (UTC+1)');
  assert.equal(L.portTimeWords(Date.UTC(2026, 11, 2, 8, 0), L.locodeZone('IS REY')), 'ETA 2 dic 08:00 ora del porto ISREY, Islanda (UTC)');
  assert.equal(L.portTimeWords(NaN, z), null);
  assert.equal(L.portTimeWords(Date.UTC(2026, 11, 2), null), null);
  assert.equal(L.portTimeWords(Date.UTC(2026, 11, 2), { code: 'XXABC', cc: 'XX', zone: 'Non/Esiste' }), null);
});

// --- Punto 51: meteo e onde (Open-Meteo) ----------------------------------------------------------------------------------
// Risposte ridotte scritte a mano dal formato di forecast.yml e marine.yml di open-meteo/open-meteo-website (commit 33d24ca)
const FORECAST = { latitude: 44.125, longitude: 8.375, current_units: { wind_speed_10m: 'kn' },
  current: { time: '2026-12-01T13:15', interval: 900, temperature_2m: 14.6, weather_code: 2, wind_speed_10m: 13.6,
    wind_direction_10m: 315, wind_gusts_10m: 19.8, visibility: 24140 },
  daily: { time: ['2026-12-01'], sunrise: ['2026-12-01T06:42'], sunset: ['2026-12-01T16:05'] } };
const MARINE = { current: { time: '2026-12-01T13:00', wave_height: 1.24, wave_direction: 272, wave_period: 6.1,
  swell_wave_height: 0.8, sea_surface_temperature: 17.6 } };

test('punto 51: wxCell = centro della cella di 0,25° (bordi, ±180, poli)', () => {
  assert.deepEqual(L.wxCell(44.1, 8.35), { key: '176:33', lat: 44.125, lon: 8.375 });
  assert.deepEqual(L.wxCell(44.0, 8.25), { key: '176:33', lat: 44.125, lon: 8.375 });   // bordo basso e sinistro dentro
  assert.equal(L.wxCell(43.9999, 8.25).key, '175:33');
  assert.deepEqual(L.wxCell(-40, 179.99), { key: '-160:719', lat: -39.875, lon: 179.875 });
  assert.deepEqual(L.wxCell(-40, 180), { key: '-160:-720', lat: -39.875, lon: -179.875 });
  assert.deepEqual(L.wxCell(-40, -180), L.wxCell(-40, 180));
  assert.equal(L.wxCell(90, 0).lat, 89.875);
  assert.equal(L.wxCell(NaN, 0), null);
  assert.equal(L.wxCell(91, 0), null);
});

test('punto 51: weatherWords con risposte vere ridotte (vento, onde, mare lungo, acqua, cielo, alba e tramonto)', () => {
  assert.deepEqual(L.weatherWords(FORECAST, MARINE, undefined, 8.35), [
    'Vento 13,6 kn da NO, raffiche 19,8 kn',
    'Onde 1,2 m da O, periodo 6 s',
    'Mare lungo 0,8 m',
    'Acqua 18 °C',
    'Cielo: poco nuvoloso · aria 15 °C · visibilità 13 NM',
    'Alba 07:42 · tramonto 17:05 (ora a bordo)',
  ]);
  // unità del lotto B: vento e visibilità passano da fmt
  const fmt = { speed: kn => `${(kn * 1.852).toFixed(1).replace('.', ',')} km/h`, dist: m => `${Math.round(m / 1000)} km` };
  const w = L.weatherWords(FORECAST, MARINE, fmt, 8.35);
  assert.equal(w[0], 'Vento 25,2 km/h da NO, raffiche 36,7 km/h');
  assert.match(w[4], /visibilità 24 km/);
});

test('punto 51: weatherWords salta i dati mancanti, null, NaN, testi e codici WMO sconosciuti; mai eccezioni', () => {
  const f = { current: { temperature_2m: null, weather_code: 1234, wind_speed_10m: 'x', wind_direction_10m: 90, visibility: NaN },
    daily: { sunrise: ['non è un\'ora'], sunset: [] } };
  assert.deepEqual(L.weatherWords(f, { current: { wave_height: null, sea_surface_temperature: 12.4 } }), ['Acqua 12 °C']);
  assert.deepEqual(L.weatherWords(null, null), []);
  assert.deepEqual(L.weatherWords({ current: 'x', daily: 5 }, { current: [] }), []);
  // vento senza direzione e senza raffiche; onde senza direzione né periodo; senza longitudine alba e tramonto in UTC
  assert.deepEqual(L.weatherWords({ current: { wind_speed_10m: 0, weather_code: 0 }, daily: { sunrise: ['2026-12-01T06:42'] } },
    { current: { wave_height: 0.04 } }), ['Vento 0,0 kn', 'Onde 0,0 m', 'Cielo: sereno', 'Alba 06:42 (UTC)']);
  assert.equal(L.WMO_IT[95], 'temporale');
  assert.equal(L.WMO_IT[45], 'nebbia');
  assert.equal(L.WMO_IT[61], 'pioggia debole');
});

test('revisione 6: relativeSide confronta l\'angolo arrotondato (5,4° → a prua; 5,6° → a dritta 6°; 175,4° → a dritta 175°)', () => {
  assert.equal(L.sideWords(L.relativeSide(5.4, 0)), 'a prua');
  assert.equal(L.sideWords(L.relativeSide(5.6, 0)), 'a dritta 6°');
  assert.equal(L.sideWords(L.relativeSide(-5.4, 0)), 'a prua');
  assert.equal(L.sideWords(L.relativeSide(175.4, 0)), 'a dritta 175°');
  assert.equal(L.sideWords(L.relativeSide(175.6, 0)), 'a poppa');
  assert.equal(L.sideWords(L.relativeSide(184.6, 0)), 'a sinistra 175°');
});

test('revisione 1: una parola di 5 lettere (porti e isole) non è un UN/LOCODE; l\'elenco è quello di tools/locode-parole.js', () => {
  for (const d of ['CORFU', 'ZADAR', 'VARNA', 'PAROS', 'SAMOS', 'COLON', 'SYROS', 'CHIOS', 'NADOR', 'BEIRA', 'GAVLE', 'PLOCE',
    'GENOA', 'MALTA', 'AT SEA', 'Corfu', 'corfù']) assert.equal(L.locodeZone(d), null, d);
  const { notLocode } = require('../tools/locode-parole.js');
  assert.deepEqual([...L.NOT_LOCODE].sort(), notLocode().sort());
  assert.ok(L.NOT_LOCODE.size > 20);
  // solo parole che sembrerebbero un codice: due lettere di un paese a un fuso più tre
  for (const w of L.NOT_LOCODE) assert.ok(/^[A-Z]{5}$/.test(w) && L.COUNTRY_TZ[w.slice(0, 2)], w);
});
