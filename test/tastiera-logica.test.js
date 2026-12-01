// Gruppo 5, lotto B, punto 80: testi degli annunci della mappa per tastiera e lettore di schermo (public/ais-logic.js).
// moveWords(from, to, units, viewWidthM): «Mappa spostata di 3,0 km a nord» (distanza con fmtDist, direzione con
// compass8 dal centro di prima a quello di adesso); sotto 1/20 della larghezza della vista solo «Mappa spostata».
// zoomWords(z, max): «Zoom 11 di 18». La pagina: test/pagina-tastiera.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { moveWords, zoomWords } = require('../public/ais-logic');

const KM = { speed: 'kn', dist: 'km', coord: 'dec' }, NM = { dist: 'nm' }, MI = { dist: 'mi' };
const from = { lat: 44, lon: 9 };
const dLat = m => m / 111195;   // metri → gradi di latitudine (sfera di R_EARTH)

test('moveWords: le 8 direzioni', () => {
  const step = 0.05, words = [];
  for (const [la, lo] of [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]) {
    words.push(moveWords(from, { lat: from.lat + la * step, lon: from.lon + lo * step / Math.cos(44 * Math.PI / 180) }, KM, 10000));
  }
  assert.deepEqual(words.map(w => w.replace(/^Mappa spostata di [\d,.]+ km a /, '')),
    ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest']);
});

test('moveWords: distanza nelle tre unità', () => {
  const to = { lat: from.lat + dLat(3000), lon: from.lon };
  assert.equal(moveWords(from, to, KM, 20000), 'Mappa spostata di 3,0 km a nord');
  assert.equal(moveWords(from, to, NM, 20000), 'Mappa spostata di 1,6 NM a nord');
  assert.equal(moveWords(from, to, MI, 20000), 'Mappa spostata di 1,9 mi a nord');
  assert.equal(moveWords(from, to, undefined, 20000), 'Mappa spostata di 1,6 NM a nord', 'senza unità: miglia nautiche');
});

test('moveWords: sotto 1/20 della larghezza della vista niente distanza; attraverso l\'antimeridiano il lato corto', () => {
  const to = { lat: from.lat + dLat(400), lon: from.lon };
  assert.equal(moveWords(from, to, KM, 10000), 'Mappa spostata');
  assert.equal(moveWords(from, to, KM, 7000), 'Mappa spostata di 0,4 km a nord');
  assert.match(moveWords({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }, KM, 1000), /^Mappa spostata di 22 km a est$/);
});

test('moveWords e zoomWords: valori non validi → null', () => {
  assert.equal(moveWords(null, from, KM, 1000), null);
  assert.equal(moveWords(from, { lat: NaN, lon: 0 }, KM, 1000), null);
  assert.equal(zoomWords(11, 18), 'Zoom 11 di 18');
  assert.equal(zoomWords(7.4, 18), 'Zoom 7 di 18');
  assert.equal(zoomWords(NaN, 18), null);
  assert.equal(zoomWords(5), 'Zoom 5 di 18', 'massimo di default 18');
});
