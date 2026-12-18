// QA giro 2 dei punti 31 (listRows, shortQuery) e 41 (embed: clearOfBox con misure estreme, valid() con coordinate strane).
// Casi non coperti dagli altri file: dati strani in ingresso, query con surrogati, scheda o mappa di dimensioni assurde.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { startEmbed } = require('../public/embed');

// ---- listRows e shortQuery
test('listRows: ingressi non array, limite strano, ordinamenti con nomi di Object.prototype', () => {
  for (const bad of [null, undefined, 5, 'abc', {}, { length: 3 }]) assert.deepEqual(AL.listRows(bad, 'name', 5, 'x'), { rows: [], more: 0 });
  const items = [{ mmsi: 2, name: 'B' }, { mmsi: 1, name: 'A' }];
  for (const lim of [0, -1, NaN]) assert.equal(AL.listRows(items, 'name', lim, '').rows.length, 0, String(lim));
  assert.equal(AL.listRows(items, 'name', NaN, '').more, 2);
  assert.equal(AL.listRows(items, 'name', Infinity, '').rows.length, 2);
  for (const s of ['constructor', '__proto__', 'toString', 'hasOwnProperty', undefined, null, 7]) {
    assert.deepEqual(AL.listRows(items, s, 5).rows.map(x => x.mmsi), [1, 2], `ordinamento ${String(s)} = per nome`);
  }
});

test('listRows: dati statici o orari strani non lanciano e l\'ordine per ultimo segnale resta totale e stabile', () => {
  const items = [
    { mmsi: 4, ts: 1e12 }, { mmsi: 3, ts: null }, { mmsi: 2, ts: NaN }, { mmsi: 1, ts: '2020-01-01T00:00:00Z' },
    { mmsi: 5, ts: 'non una data' }, { mmsi: 6, ts: Infinity }, { mmsi: 7 }, { mmsi: 8, ts: '1000000000000' },
  ];
  const r = AL.listRows(items, 'age', 100, '');
  // più recente prima; senza orario valido in fondo, fra loro per MMSI crescente
  assert.deepEqual(r.rows.map(x => x.mmsi), [1, 4, 8, 2, 3, 5, 6, 7]);
  assert.deepEqual(AL.listRows(items.slice().reverse(), 'age', 100, '').rows.map(x => x.mmsi), r.rows.map(x => x.mmsi));
  assert.doesNotThrow(() => AL.listRows([{ mmsi: 1, name: 5, call: {}, imo: {}, type: 3, sog: 'x', ts: {} }], 'type', 10, 'a'));
});

test('listRows: query non stringa (oggetto, numero) non lancia', () => {
  const items = [{ mmsi: 123456789, name: 'A' }];
  assert.doesNotThrow(() => AL.listRows(items, 'name', 9, {}));
  assert.equal(AL.listRows(items, 'name', 9, 123456789).rows.length, 1, 'numero = MMSI');
});

test('shortQuery: mai a metà di una coppia surrogata, mai eccezioni, tetto per punti di codice', () => {
  const emoji = '\u{1F600}';
  const s = AL.shortQuery(emoji.repeat(61));
  assert.equal(Array.from(s).length, 61);
  assert.ok(s.endsWith('…'));
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s), 'nessun surrogato spaiato');
  assert.equal(AL.shortQuery(emoji.repeat(60)), emoji.repeat(60), 'esattamente 60: intero');
  assert.equal(AL.shortQuery(null), '');
  assert.equal(AL.shortQuery(undefined), '');
  assert.equal(AL.shortQuery('abc', 0), '…');
  assert.equal(AL.shortQuery('abc', -3), '…');
  assert.equal(AL.shortQuery('', 0), '');
  assert.equal(AL.shortQuery('x'.repeat(1e6), 3), 'xxx…');
  // un surrogato spaiato in ingresso passa com'è (ma il risultato resta una stringa)
  assert.equal(typeof AL.shortQuery('\ud83d'.repeat(70)), 'string');
  // il testo passa poi da esc(): nessun HTML
  assert.ok(!AL.esc(AL.shortQuery('<img src=x onerror=1>'.repeat(10))).includes('<'));
});

// ---- embed
const MMSI = 247123450;
const T0 = Date.UTC(2026, 11, 18, 12, 0, 0);
const flush = () => new Promise(r => setImmediate(r));
const feat = (coordinates, extra = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { mmsi: MMSI, name: 'X', shipType: 70, sog: 5, cog: 10, heading: 10, timestampExternal: T0 - 1000, ...extra } });

async function run({ coords, layout, size, point }) {
  const log = { panBy: [], markers: 0, views: 0 };
  const els = new Map();
  const el = id => {
    if (!els.has(id)) {
      const e = { id, innerHTML: '', textContent: '', hidden: false, style: {} };
      if (layout && id === 'map') e.getBoundingClientRect = () => layout.map;
      if (layout && id === 'box') e.getBoundingClientRect = () => layout.box;
      els.set(id, e);
    }
    return els.get(id);
  };
  const window = { location: { search: `?mmsi=${MMSI}` }, setTimeout: () => 1, clearTimeout() {}, navigator: {} };
  const document = { hidden: false, title: '', getElementById: el, createElement: () => ({ style: {} }), addEventListener() {} };
  const map = {
    setView() { log.views++; return this; }, panTo() { return this; }, panBy(o) { log.panBy.push(o); return this; }, removeLayer() { return this; },
    getSize: () => size || { x: 400, y: 300 }, latLngToContainerPoint: () => point || { x: 200, y: 150 }, getBounds: () => ({ contains: () => true }),
    attributionControl: { addAttribution() {}, removeAttribution() {}, setPrefix() {} },
  };
  const L = { map: () => map, tileLayer: () => ({ addTo() { return this; } }), control: { zoom: () => ({ addTo() { return this; } }) }, divIcon: o => o,
    marker: () => { log.markers++; return { setLatLng() {}, addTo() { return this; } }; } };
  const fetch = url => Promise.resolve({ ok: true, status: 200, json: async () => (url.includes('/status') ? { sources: ['aisstream'] } : { type: 'FeatureCollection', features: [feat(coords || [12.3, 45.4])] }) });
  const e = startEmbed({ window, document, L, AisLogic: AL, fetch, now: () => T0 });
  for (let i = 0; i < 5; i++) await flush();
  e.stop();
  return { log, el };
}
const R = (l, t, r, b) => ({ left: l, top: t, right: r, bottom: b });

test('embed clearOfBox: misure estreme o non finite non lanciano e non producono mai un panBy non finito', async () => {
  const cases = {
    'scheda alta come la mappa': { box: R(0, 0, 400, 300), map: R(0, 0, 400, 300) },
    'scheda a dimensione zero': { box: R(200, 150, 200, 150), map: R(0, 0, 400, 300) },
    'scheda enorme': { box: R(-1e9, -1e9, 1e9, 1e9), map: R(0, 0, 400, 300) },
    'mappa 0x0': { box: R(0, 0, 10, 10), map: R(0, 0, 0, 0), size: { x: 0, y: 0 } },
    'NaN': { box: R(NaN, NaN, NaN, NaN), map: R(0, 0, 400, 300) },
    'Infinity': { box: R(0, -Infinity, Infinity, Infinity), map: R(0, 0, 400, 300) },
    'scheda a rovescio': { box: R(300, 280, 10, 150), map: R(0, 0, 400, 300) },
    'punto non finito': { box: R(12, 193, 272, 276), map: R(0, 0, 400, 300), point: { x: NaN, y: 150 } },
    'mappa enorme': { box: R(12, 193, 272, 276), map: R(0, 0, 1e7, 1e7), size: { x: 1e7, y: 1e7 }, point: { x: 5e6, y: 5e6 } },
  };
  for (const [name, c] of Object.entries(cases)) {
    const r = await run({ layout: c, size: c.size, point: c.point });
    assert.equal(r.log.markers, 1, `${name}: la nave si disegna comunque`);
    for (const o of r.log.panBy) assert.ok(o.every(Number.isFinite), `${name}: panBy ${o}`);
    assert.equal(r.el('card').hidden, false, `${name}: scheda mostrata`);
  }
});

test('embed valid(): coordinate strane = nessuna nave (messaggio assente, nessun marcatore), mai un\'eccezione', async () => {
  for (const coords of [[12], [], ['12', '45'], [NaN, 45], [12, Infinity], [null, null], 'ab', { 0: 1, 1: 2, length: 2 }, [true, false]]) {
    const r = await run({ coords });
    assert.equal(r.log.markers, 0, JSON.stringify(coords));
    assert.equal(r.el('card').hidden, true, JSON.stringify(coords));
  }
  // lunghezza maggiore di 2: si usano le prime due (il terzo valore è la quota di GeoJSON)
  const r = await run({ coords: [12.3, 45.4, 7] });
  assert.equal(r.log.markers, 1);
  // coordinate fuori intervallo ma finite: non devono fermare gli aggiornamenti né lanciare
  const o = await run({ coords: [999, 999] });
  assert.doesNotThrow(() => o.log);
});
