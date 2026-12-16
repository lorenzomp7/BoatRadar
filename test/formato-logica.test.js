// Lotto C, fase C1 (punti 21 e 56): formato compatto fmt=2 di /api/locations (encodeLocations, decodeLocations di
// public/ais-logic.js) e scelta della pagina se uno spostamento della mappa vuole una vista nuova (needsNewView).
// Il server con questo formato è in test/formato.test.js, la pagina in test/pagina-traffico.test.js. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const T = 1_800_000_000_000;
const feat = (mmsi, lon, lat, props = {}) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
const fc = (features, extra = {}) => ({ type: 'FeatureCollection', filter: '', total: features.length, features, ...extra });

test('LOC_COLS e DIM_ZOOM come nel contratto fra i lotti', () => {
  assert.deepEqual(AL.LOC_COLS, ['mmsi', 'lon', 'lat', 'sog', 'cog', 'heading', 'rot', 'navStat', 'ago', 'name', 'shipType',
    'length', 'cls', 'dim', 'rep', 'approx', 'src', 'flg']);   // punto 104: flg in coda; gruppo 5, lotto A: rep (punto 33) e approx (punto 32) in coda;
  // src (Open Waters, Piano 88 e 90) dopo approx
  assert.equal(AL.DIM_ZOOM, 13);
});

test('encodeLocations: righe nell\'ordine delle colonne, ago = time − timestampExternal, null finali tolti', () => {
  const a = feat(247123450, 12.3355, 45.4312, { name: 'LAGUNA PRIMA', shipType: 70, sog: 11.2, cog: 90.5, heading: 91, rot: 0,
    navStat: 0, timestampExternal: T - 4000, length: 150, cls: 'B', dim: [100, 50, 10, 12] });
  const b = feat(538001234, 8.9, 44.4, { sog: 0, cog: 0, navStat: 5, timestampExternal: T - 60000 });
  const body = AL.encodeLocations(fc([a, b], { total: 7, filter: 'types=cargo' }), { time: T, boot: 'b1', status: { hasKey: true } });
  assert.equal(body.fmt, 2);
  assert.equal(body.full, true);
  assert.equal(body.time, T);
  assert.equal(body.boot, 'b1');
  assert.equal(body.filter, 'types=cargo');
  assert.equal(body.total, 7);
  assert.equal(body.sampled, true, '2 righe su 7 = campione');
  assert.deepEqual(body.cols, AL.LOC_COLS);
  assert.deepEqual(body.status, { hasKey: true });
  assert.deepEqual(body.rows[0], [247123450, 12.3355, 45.4312, 11.2, 90.5, 91, 0, 0, 4000, 'LAGUNA PRIMA', 70, 150, 'B', [100, 50, 10, 12]]);
  assert.deepEqual(body.rows[1], [538001234, 8.9, 44.4, 0, 0, null, null, 5, 60000], 'campi mancanti null, quelli in coda tolti');
  assert.equal('removed' in body, false, 'removed solo nei delta');
  assert.equal(JSON.stringify(body).includes('serverTime'), false, 'mai serverTime nel corpo');
});

test('encodeLocations: lon e lat arrotondate a 5 decimali, senza campione se ci sono tutte', () => {
  const body = AL.encodeLocations(fc([feat(1, 12.123456789, -45.000004999, { timestampExternal: T })]), { time: T });
  assert.deepEqual(body.rows[0], [1, 12.12346, -45, null, null, null, null, null, 0]);
  assert.equal(body.sampled, false);
  assert.equal(body.boot, null);
  assert.equal('status' in body, false, 'status solo se dato');
});

test('encodeLocations: delta con removed e since, mai un MMSI in entrambi', () => {
  const body = AL.encodeLocations(fc([feat(5, 1, 2, { timestampExternal: T - 1 })], { total: 40 }),
    { time: T, boot: 'b', full: false, removed: [6, 5, 7], since: T - 15000 });
  assert.equal(body.full, false);
  assert.equal(body.sampled, false, 'un delta non è mai un campione');
  assert.equal(body.since, T - 15000);
  assert.deepEqual(body.removed, [6, 7]);
});

test('decodeLocations: andata e ritorno, stesse properties del GeoJSON', () => {
  const props = { name: 'LAGUNA PRIMA', shipType: 70, sog: 11.2, cog: 90.5, heading: 91, rot: -3, navStat: 0,
    timestampExternal: T - 4000, length: 150, cls: 'B', dim: [100, 50, 10, 12] };
  const a = feat(247123450, 12.3355, 45.4312, props);
  const b = feat(538001234, 8.9, 44.4, { sog: 0, cog: 0, navStat: 5, timestampExternal: T - 60000 });
  const d = AL.decodeLocations(JSON.parse(JSON.stringify(AL.encodeLocations(fc([a, b], { total: 2 }), { time: T, boot: 'x',
    status: { hasKey: true, connected: true } }))));
  assert.equal(d.format, 2);
  assert.equal(d.full, true);
  assert.equal(d.time, T);
  assert.equal(d.boot, 'x');
  assert.equal(d.filter, '');
  assert.equal(d.total, 2);
  assert.equal(d.sampled, false);
  assert.deepEqual(d.removed, []);
  assert.deepEqual(d.status, { hasKey: true, connected: true });
  assert.deepEqual(d.features, [a, b], 'stesse feature del GeoJSON (campi mancanti omessi, come fa il server)');
});

test('decodeLocations: GeoJSON → format 1 completo; total e filter dalla risposta', () => {
  const g = fc([feat(1, 2, 3, { timestampExternal: T })], { total: 5, filter: 'moving=1' });
  const d = AL.decodeLocations(g);
  assert.equal(d.format, 1);
  assert.equal(d.full, true);
  assert.equal(d.time, null);
  assert.equal(d.boot, null);
  assert.equal(d.filter, 'moving=1');
  assert.equal(d.total, 5);
  assert.equal(d.sampled, true);
  assert.equal(d.features, g.features);
  assert.deepEqual(d.removed, []);
  assert.equal(d.status, null);
  const old = AL.decodeLocations({ type: 'FeatureCollection', features: [] });
  assert.equal(old.filter, null, 'server senza filter (prima del punto 9): filtro non noto');
  assert.equal(old.total, 0);
});

test('decodeLocations: corpo non valido = null, righe non valide scartate, mai eccezioni', () => {
  for (const x of [null, undefined, 5, 'x', [], {}, { fmt: 2 }, { fmt: 2, rows: [], time: 'adesso' }, { fmt: 3, rows: [], time: T },
    { features: 'no' }]) assert.equal(AL.decodeLocations(x), null, JSON.stringify(x));
  const d = AL.decodeLocations({ fmt: 2, time: T, rows: [null, 'x', [0, 1, 2], [1.5, 1, 2], [7, 'a', 2], [8, 1, null], [9, 1, 2, 3]],
    removed: [9, 'z', -1, 10] });
  assert.deepEqual(d.features.map(f => f.mmsi), [9]);
  assert.deepEqual(d.removed, [10], 'removed: solo MMSI validi e mai uno delle righe');
  assert.equal(d.features[0].properties.timestampExternal, undefined, 'senza ago nessuna ora');
  assert.equal(d.total, 1, 'senza total = righe');
  // colonne dichiarate dal server (anche in un altro ordine o con una colonna nuova)
  const c = AL.decodeLocations({ fmt: 2, time: T, cols: ['lat', 'lon', 'mmsi', 'ago', 'nuova'], rows: [[3, 2, 1, 10, 'v']] });
  assert.deepEqual(c.features[0], feat(1, 2, 3, { timestampExternal: T - 10, nuova: 'v' }));
});

const box = (w, s, e, n) => ({ w, s, e, n });
const base = { asked: box(0, 40, 10, 50), view: box(2, 42, 8, 48), zoom: 8, askedZoom: 8, sampled: false, dimWanted: false, askedDim: false };

test('needsNewView: piccolo spostamento dentro il riquadro chiesto → no; fuori → sì', () => {
  assert.equal(AL.needsNewView(base), false);
  assert.equal(AL.needsNewView({ ...base, view: box(3, 43, 9.9, 49.9) }), false, 'ancora dentro');
  assert.equal(AL.needsNewView({ ...base, view: box(3, 43, 10.1, 49) }), true, 'esce a est');
  assert.equal(AL.needsNewView({ ...base, view: box(2, 39.9, 8, 48) }), true, 'esce a sud');
  assert.equal(AL.needsNewView({ ...base, asked: null }), true, 'nessuna vista chiesta');
  assert.equal(AL.needsNewView({ ...base, view: box(NaN, 42, 8, 48) }), true, 'numeri non validi');
  assert.equal(AL.needsNewView(), true);
});

test('needsNewView: zoom (campione, due livelli), dim', () => {
  assert.equal(AL.needsNewView({ ...base, zoom: 9, sampled: true, view: box(3, 43, 6, 46) }), true, 'avvicinarsi su un campione');
  assert.equal(AL.needsNewView({ ...base, zoom: 9, view: box(3, 43, 6, 46) }), false, 'un livello su una risposta completa: no');
  assert.equal(AL.needsNewView({ ...base, zoom: 10, view: box(3, 43, 4, 44) }), true, 'due livelli più vicino: vista più piccola');
  assert.equal(AL.needsNewView({ ...base, zoom: 7, sampled: true }), false, 'allontanarsi dentro il riquadro: no');
  assert.equal(AL.needsNewView({ ...base, dimWanted: true }), true, 'serve dim=1 (zoom 13)');
  assert.equal(AL.needsNewView({ ...base, askedDim: true }), true, 'dim=1 non serve più');
});

test('needsNewView: antimeridiano e mondo intero', () => {
  // riquadro chiesto oltre 180 (Leaflet con worldCopyJump), vista spostata di un giro
  const asked = box(170, -10, 200, 10);
  assert.equal(AL.needsNewView({ ...base, asked, view: box(175, -5, 195, 5) }), false);
  assert.equal(AL.needsNewView({ ...base, asked, view: box(-185, -5, -165, 5) }), false, 'stessa zona, un giro prima');
  assert.equal(AL.needsNewView({ ...base, asked, view: box(-170, -5, -150, 5) }), true, 'oltre il bordo est');
  // mondo intero chiesto: ogni spostamento in longitudine resta coperto
  const world = box(-400, -95, 400, 95);
  assert.equal(AL.needsNewView({ ...base, asked: world, view: box(500, -80, 700, 80) }), false);
  assert.equal(AL.needsNewView({ ...base, asked, view: box(0, -5, 361, 5) }), true, 'vista più larga del giro');
});

// --- Fase C2 (punti 21, 66): aggiornamenti incrementali nella pagina ---------------------------------------------------
const W = (extra = {}) => ({ server: '/api', query: 'bbox=1,2,3,4&fmt=2', format: 2, boot: 'b-1', time: T, sampled: false,
  fullAt: T, store: new Map(), ...extra });
const ask = { server: '/api', query: 'bbox=1,2,3,4&fmt=2', now: T + 15000 };

test('deltaQuery: since = time della risposta precedente, boot; solo con stesso server, stessa vista, fmt=2, senza campione', () => {
  assert.equal(AL.deltaQuery(W(), ask), `&since=${T}&boot=b-1`);
  assert.equal(AL.deltaQuery(W({ boot: 'a b' }), ask), `&since=${T}&boot=a%20b`);
  assert.equal(AL.deltaQuery(null, ask), '', 'nessuna risposta prima');
  assert.equal(AL.deltaQuery(W({ server: '/altro' }), ask), '', 'cambio di server');
  assert.equal(AL.deltaQuery(W({ query: 'bbox=0,2,3,4&fmt=2' }), ask), '', 'riquadro, filtro o dim diversi');
  assert.equal(AL.deltaQuery(W({ format: 1 }), ask), '', 'server vecchio (GeoJSON)');
  assert.equal(AL.deltaQuery(W({ sampled: true }), ask), '', 'campione');
  assert.equal(AL.deltaQuery(W({ time: null }), ask), '');
  assert.equal(AL.deltaQuery(W({ boot: null }), ask), '');
  assert.equal(AL.deltaQuery(W({ fullAt: T - 3600000 + 15000 }), ask), '', 'ultima completa di un\'ora fa');
  assert.equal(AL.deltaQuery(W({ fullAt: T - 3600000 + 15001 }), ask), `&since=${T}&boot=b-1`);
  assert.equal(AL.deltaQuery(W(), {}), '');
});

test('applyLocations: completa sostituisce, delta toglie removed e scrive le righe', () => {
  const f = (m, lon) => feat(m, lon, 0, { timestampExternal: T });
  const store = new Map([[1, f(1, 1)], [2, f(2, 2)], [3, f(3, 3)]]);
  const out = AL.applyLocations(store, { full: false, removed: [2], features: [f(3, 33), f(4, 4)] });
  assert.equal(out, store);
  assert.deepEqual([...store.keys()].sort(), [1, 3, 4]);
  assert.deepEqual(store.get(3).geometry.coordinates, [33, 0]);
  AL.applyLocations(store, { full: true, removed: [], features: [f(9, 9)] });
  assert.deepEqual([...store.keys()], [9]);
});
