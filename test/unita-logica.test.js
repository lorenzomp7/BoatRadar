// Gruppo 5, lotto B, punto 59: unità di misura e coordinate, una sola formattazione in public/ais-logic.js. UNITS,
// parseUnits (localStorage['boatradar:unita'] = { v: 1, speed, dist, coord }, mai eccezioni; default nodi, miglia nautiche,
// gradi decimali), fmtSpeed, fmtDist, fmtCoord e coordWords (la copia per esteso per i lettori di schermo), compass8;
// labelLines e objectWords con units in coda (senza, come prima). La pagina: test/pagina-unita.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { UNITS, parseUnits, fmtSpeed, fmtDist, fmtCoord, coordWords, compass8, labelLines, objectWords } = AL;

const KN = { speed: 'kn', dist: 'nm', coord: 'dec' }, KMH = { speed: 'kmh', dist: 'km', coord: 'dm' }, MPH = { speed: 'mph', dist: 'mi', coord: 'dec' };

test('UNITS: le tre scelte con le loro chiavi, la prima è quella di default', () => {
  assert.deepEqual(UNITS.speed.map(x => x.key), ['kn', 'kmh', 'mph']);
  assert.deepEqual(UNITS.dist.map(x => x.key), ['nm', 'km', 'mi']);
  assert.deepEqual(UNITS.coord.map(x => x.key), ['dec', 'dm']);
});

test('fmtSpeed: 12,3 kn → «12,3 kn», «22,8 km/h», «14,2 mph»; un decimale con la virgola; n.d. → null', () => {
  assert.equal(fmtSpeed(12.3, KN), '12,3 kn');
  assert.equal(fmtSpeed(12.3, KMH), '22,8 km/h');
  assert.equal(fmtSpeed(12.3, MPH), '14,2 mph');
  assert.equal(fmtSpeed(0, KN), '0,0 kn');
  assert.equal(fmtSpeed(11.2), '11,2 kn', 'senza unità: nodi');
  assert.equal(fmtSpeed(11.2, { speed: 'boh' }), '11,2 kn', 'unità sconosciuta: nodi');
  for (const x of [null, undefined, NaN, -1, Infinity, '12']) assert.equal(fmtSpeed(x, KMH), null, String(x));
});

test('fmtDist: sotto 0,1 unità in metri o piedi interi; sotto 10 un decimale; poi intero (con il punto delle migliaia)', () => {
  assert.equal(fmtDist(50, KN), '50 m');
  assert.equal(fmtDist(50, KMH), '50 m');
  assert.equal(fmtDist(50, MPH), '164 ft');
  assert.equal(fmtDist(9260, KN), '5,0 NM');
  assert.equal(fmtDist(9260, KMH), '9,3 km');
  assert.equal(fmtDist(9260, MPH), '5,8 mi');
  assert.equal(fmtDist(120000, KN), '65 NM');
  assert.equal(fmtDist(120000, KMH), '120 km');
  assert.equal(fmtDist(120000, MPH), '75 mi');
  assert.equal(fmtDist(185.2, KN), '0,1 NM', 'da 0,1 NM in miglia');
  assert.equal(fmtDist(185, KN), '185 m');
  assert.equal(fmtDist(18500, KN), '10 NM', '9,99 → 10, intero');
  assert.equal(fmtDist(3e6, KMH), '3.000 km');
  assert.equal(fmtDist(0, KN), '0 m');
  assert.equal(fmtDist(9260), '5,0 NM', 'senza unità: miglia nautiche');
  for (const x of [null, undefined, NaN, -5, Infinity]) assert.equal(fmtDist(x, KN), null, String(x));
});

test('fmtCoord: gradi decimali e gradi e primi, emisferi, 0°, ±90°, ±180°', () => {
  assert.equal(fmtCoord(45.4312, 12.3355, KN), '45,43120° N 12,33550° E');
  assert.equal(fmtCoord(45.4312, 12.3355, KMH), '45° 25,872′ N 12° 20,130′ E');
  assert.equal(fmtCoord(-33.8568, -151.2153, KN), '33,85680° S 151,21530° O');
  assert.equal(fmtCoord(-33.8568, -151.2153, KMH), '33° 51,408′ S 151° 12,918′ O');
  assert.equal(fmtCoord(0, 0, KN), '0,00000° N 0,00000° E');
  assert.equal(fmtCoord(0, 0, KMH), '0° 0,000′ N 0° 0,000′ E');
  assert.equal(fmtCoord(90, 180, KMH), '90° 0,000′ N 180° 0,000′ E');
  assert.equal(fmtCoord(-90, -180, KN), '90,00000° S 180,00000° E', '−180 e 180 sono lo stesso meridiano');
  assert.equal(fmtCoord(-0.000001, -0.000001, KN), '0,00000° N 0,00000° E', 'arrotondato a zero: N ed E');
  assert.equal(fmtCoord(45.4312, 12.3355), '45,43120° N 12,33550° E', 'senza unità: decimali');
});

test('fmtCoord: arrotondamento al millesimo di primo (59,9995′ → grado successivo)', () => {
  const lat = 44 + 59.9995 / 60;
  assert.equal(fmtCoord(lat, 9 + 59.9996 / 60, KMH), '45° 0,000′ N 10° 0,000′ E');
  assert.equal(fmtCoord(44 + 59.9994 / 60, 0, KMH), '44° 59,999′ N 0° 0,000′ E');
});

test('fmtCoord: valori non validi → null', () => {
  for (const [a, b] of [[91, 0], [0, 181], [NaN, 0], [0, null], ['45', 12]]) assert.equal(fmtCoord(a, b, KN), null, `${a},${b}`);
});

test('coordWords: per esteso, senza ° né ′ (alcuni lettori di schermo non li leggono)', () => {
  assert.equal(coordWords(45.4312, 12.3355, KMH), '45 gradi 25,872 primi nord, 12 gradi 20,130 primi est');
  assert.equal(coordWords(-33.8568, -151.2153, KN), '33,85680 gradi sud, 151,21530 gradi ovest');
  assert.equal(coordWords(NaN, 0, KN), null);
});

test('compass8: 8 direzioni con la sigla italiana', () => {
  const at = d => compass8(d) && compass8(d).abbr;
  assert.deepEqual([0, 45, 90, 135, 180, 225, 270, 315].map(at), ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO']);
  assert.equal(compass8(22.4).word, 'nord');
  assert.equal(compass8(22.6).word, 'nord-est');
  assert.equal(compass8(-90).word, 'ovest');
  assert.equal(compass8(359).word, 'nord');
  assert.equal(compass8(720 + 225).word, 'sud-ovest');
  for (const x of [NaN, null, undefined, '90']) assert.equal(compass8(x), null);
});

test('parseUnits: default kn, NM, decimali; JSON rotto, versione diversa e valori sconosciuti → default per campo', () => {
  const def = { v: 1, speed: 'kn', dist: 'nm', coord: 'dec' };
  for (const raw of [null, undefined, '', '{', '[]', '"x"', '{"v":2,"speed":"kmh"}', 'null', '5']) assert.deepEqual(parseUnits(raw), def, String(raw));
  assert.deepEqual(parseUnits('{"v":1,"speed":"kmh","dist":"mi","coord":"dm"}'), { v: 1, speed: 'kmh', dist: 'mi', coord: 'dm' });
  assert.deepEqual(parseUnits('{"v":1,"speed":"warp","dist":"km","coord":"toString"}'), { v: 1, speed: 'kn', dist: 'km', coord: 'dec' });
  assert.deepEqual(parseUnits('{"v":1,"speed":"__proto__"}'), def);
});

test('labelLines con units: velocità nell\'unità scelta; senza units come prima; dimensioni sempre in metri', () => {
  const s = { name: 'LAGUNA PRIMA', sog: 11.2, length: 150, width: 22 };
  assert.deepEqual(labelLines(s, ['name', 'speed', 'dims'], 0), ['LAGUNA PRIMA', '11,2 kn', '150 × 22 m']);
  assert.deepEqual(labelLines(s, ['name', 'speed', 'dims'], 0, KMH), ['LAGUNA PRIMA', '20,7 km/h', '150 × 22 m']);
  assert.deepEqual(labelLines(s, ['name', 'speed'], 0, MPH), ['LAGUNA PRIMA', '12,9 mph']);
});

test('objectWords con units: la velocità dell\'aereo nell\'unità scelta; la quota resta in metri; senza units come prima', () => {
  const o = { kind: 'air', mmsi: 111247001, alt: 300, sog: 120, cog: 45, ts: 0 };
  const speed = rows => rows.find(r => r[0] === 'Velocità')[1];
  assert.equal(speed(objectWords(o, 0)), '120 kn · rotta 45°');
  assert.equal(speed(objectWords(o, 0, KMH)), '222,2 km/h · rotta 45°');
  assert.equal(objectWords(o, 0, KMH).find(r => r[0] === 'Quota')[1], '300 m');
});

test('statusWords con units (revisione 7): «in realtà in moto a …» nell\'unità scelta; senza units come prima', () => {
  assert.equal(AL.statusWords(5, 8), 'Dichiara: ormeggiata · in realtà in moto a 8,0 kn');
  assert.equal(AL.statusWords(5, 8, KMH), 'Dichiara: ormeggiata · in realtà in moto a 14,8 km/h');
  assert.equal(AL.statusWords(0, 0.2, MPH), 'Dichiara: in navigazione a motore · in realtà ferma (0,2 mph)');
  assert.equal(AL.statusWords(0, 12, KMH), 'In navigazione a motore');
});
