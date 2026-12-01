// Gruppo 5, lotto A, punti 33 e 32 nella pagina (boatradar.html senza browser, test/pagina-helpers.js): «Fonte: aisstream.io
// · via ripetitore» per le posizioni ritrasmesse (rep), contorno a puntini, tooltip e riga «Posizione» per quelle
// approssimate del tipo 27 (approx). Le due colonne arrivano in coda alla vista fmt=2.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 1, 12, 0);
const DIRECT = 247000301, REP = 247000302, APPROX = 247000303;
const ship = (mmsi, lon, lat, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, name: 'NAVE ' + mmsi, shipType: 70, sog: 8, cog: 90, navStat: 0, timestampExternal: T0 - 1000, ...props } });
const routes = (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) {
    return { body: () => AL.encodeLocations({ filter: '', total: 3, features: [ship(DIRECT, 11, 44), ship(REP, 11.01, 44.01, { rep: 1 }),
      ship(APPROX, 11.02, 44.02, { approx: 1, heading: undefined })] }, { time: now(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 3 } }) };
  }
};
const visible = h => h.replace(/<span class="sr-only">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '');
const cell = (html, key) => { const m = new RegExp(`<td>${key}</td><td[^>]*>(.*?)</td>`).exec(html); return m ? visible(m[1]) : undefined; };
const card = (page, mmsi) => { page.get(`select(${mmsi})`); return page.get('fillLive(facts(selected), liveParts(selected))'); };

test('punto 33: «Fonte» dice «via ripetitore» solo per le posizioni ritrasmesse', async () => {
  const page = startPage({ routes, manualTime: T0, raf: false });
  await until(() => page.markers().size === 3, 'tre navi');
  assert.equal(page.markers().get(REP).props.rep, 1);
  assert.equal(cell(card(page, REP), 'Fonte'), 'aisstream.io · via ripetitore');
  assert.equal(cell(card(page, DIRECT), 'Fonte'), 'aisstream.io');
});

test('punto 32: posizione approssimata → contorno a puntini (anche selezionata), tooltip e riga «Posizione»; le altre come prima', async () => {
  const page = startPage({ routes, manualTime: T0, raf: false });
  await until(() => page.markers().size === 3, 'tre navi');
  const m = page.markers().get(APPROX);
  assert.equal(m.props.approx, 1);
  assert.equal(m.marker.options.dashArray, '1 3', 'a puntini');
  assert.notEqual(page.markers().get(DIRECT).marker.options.dashArray, '1 3');
  assert.match(page.get(`tooltipText(${APPROX})`), / · approssimata$/);
  assert.doesNotMatch(page.get(`tooltipText(${DIRECT})`), /approssimata/);
  const html = card(page, APPROX);
  assert.equal(cell(html, 'Posizione'), 'approssimata (AIS a lungo raggio, circa 200 m)');
  assert.equal(page.markers().get(APPROX).marker.options.dashArray, '1 3', 'anche selezionata');
  assert.equal(page.markers().get(APPROX).marker.options.selected, true);
  assert.notEqual(cell(card(page, DIRECT), 'Posizione'), 'approssimata (AIS a lungo raggio, circa 200 m)');
});
