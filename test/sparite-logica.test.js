// Lotto A (media-3, punto 45): navi sparite. whyGone di public/ais-logic.js (perché una nave non si vede più, come Boat
// Watch) e ghostSelect di track.js (fantasmi in un riquadro, i più recenti prima). Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { ghostSelect } = require('../track');

const H = 3600e3, MIN = 60000, NOW = Date.UTC(2026, 10, 29, 12, 0);

test('punto 45: whyGone, oltre 48 h → «48 h» (ferma o in moto)', () => {
  for (const p of [{ ts: NOW - 50 * H, sog: 10, navStat: 0 }, { ts: NOW - 50 * H, sog: 0, navStat: 5 }]) {
    const w = AL.whyGone(p, NOW);
    assert.equal(w.kind, 'coverage-48h');
    assert.equal(w.text, 'Nessun segnale da più di 48 h: probabilmente fuori dalla copertura delle stazioni');
  }
});

test('punto 45: whyGone, 2 h a 10 kn → fuori copertura con la velocità', () => {
  assert.deepEqual(AL.whyGone({ ts: NOW - 2 * H, sog: 12.3, navStat: 0 }, NOW),
    { kind: 'coverage', text: 'Probabilmente fuori dalla copertura delle stazioni (andava a 12,3 kn)' });
  // 0,3 m/s = 0,583 kn: appena sopra vale come in moto, ma isStill (fino a 0,5 kn) direbbe ferma
  assert.equal(AL.whyGone({ ts: NOW - 2 * H, sog: 0.6, navStat: 0 }, NOW).kind, 'coverage');
  assert.equal(AL.whyGone({ ts: NOW - 2 * H, sog: 0.55, navStat: 0 }, NOW).kind, 'unknown');
});

test('punto 45: whyGone, ormeggiata da 8 h → AIS spento in porto', () => {
  assert.deepEqual(AL.whyGone({ timestampExternal: NOW - 8 * H, sog: 0, navStat: 5 }, NOW),
    { kind: 'off', text: 'Ultima posizione nota: probabilmente AIS spento in porto o all\'ancora' });
  assert.equal(AL.whyGone({ ts: NOW - 3 * H, sog: null, navStat: 1 }, NOW).kind, 'off', 'all\'ancora senza velocità');
});

test('punto 45: whyGone, 40 min a 10 kn → «nessun segnale da N min»; dati non validi → null', () => {
  assert.deepEqual(AL.whyGone({ ts: NOW - 40 * MIN, sog: 10, navStat: 0 }, NOW),
    { kind: 'unknown', text: 'Nessun segnale da 40 min: fuori copertura o AIS spento' });
  assert.equal(AL.whyGone({ ts: NOW - 3 * H, sog: 102.3, navStat: 0 }, NOW).text, 'Nessun segnale da 3 h: fuori copertura o AIS spento');
  for (const p of [null, {}, { ts: 'x' }, { ts: NaN }, 'x']) assert.equal(AL.whyGone(p, NOW), null, JSON.stringify(p));
  assert.equal(AL.whyGone({ ts: NOW }, NaN), null);
});

// inBox come quello di server.js (bbox minLon,minLat,maxLon,maxLat, anche attraverso l'antimeridiano)
const inBox = (box, p) => {
  if (!box) return true;
  const [w, s, e, n] = box;
  if (p.lat < s || p.lat > n) return false;
  return w <= e ? p.lon >= w && p.lon <= e : p.lon >= w || p.lon <= e;
};
const ghostMap = list => new Map(list.map(([mmsi, lon, lat, age]) => [mmsi, { lon, lat, ts: NOW - age, sog: 5, navStat: 0 }]));

test('punto 45: ghostSelect, bbox attraverso l\'antimeridiano, limit, i più recenti prima, scaduti esclusi', () => {
  const g = ghostMap([[1, 179.5, 10, 3 * H], [2, -179.5, 10, H], [3, 0, 10, 2 * H], [4, 179.9, 10, 49 * H], [5, -179.9, 11, 5 * H], [6, 179, 30, H]]);
  const r = ghostSelect(g, { box: [179, 0, -179, 20], limit: 10, now: NOW, maxAgeMs: 48 * H, inBox });
  assert.equal(r.total, 3, '1, 2, 5 (la 4 è di 49 h fa, la 6 fuori dal riquadro)');
  assert.deepEqual(r.rows.map(([m]) => m), [2, 1, 5], 'dalla più recente');
  const l = ghostSelect(g, { box: [179, 0, -179, 20], limit: 2, now: NOW, maxAgeMs: 48 * H, inBox });
  assert.equal(l.total, 3);
  assert.deepEqual(l.rows.map(([m]) => m), [2, 1]);
  assert.equal(ghostSelect(g, { box: null, limit: 100, now: NOW, maxAgeMs: 48 * H, inBox }).total, 5, 'senza bbox tutto il mondo');
  assert.deepEqual(ghostSelect(new Map(), { box: null, limit: 5, now: NOW, maxAgeMs: 48 * H, inBox }), { total: 0, rows: [] });
});
