// Lotto A (media-3, punti 20, 65): scia della nave scelta nella pagina (boatradar.html senza browser, test/pagina-helpers.js).
// Una sola richiesta /api/track all'apertura della scheda, mai a ogni giro; tratti nel pane «trail» (zIndex 380, sotto le
// navi), via alla chiusura; 404 = nessuna scia, nessun errore; navi solo del Baltico campionate nella pagina.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.now() - 60000;
const SHIP = 247123450, MIN = 60000;
const pos = { lon: 11.1, lat: 44.1, ts: T0, sog: 8 };
const feature = () => ({ type: 'Feature', mmsi: SHIP, geometry: { type: 'Point', coordinates: [pos.lon, pos.lat] },
  properties: { mmsi: SHIP, name: 'LAGUNA PRIMA', timestampExternal: pos.ts, sog: pos.sog, cog: 90, navStat: 0 } });
const TRACK = { mmsi: SHIP, boot: 'b1', time: T0, full: true, since: null, cols: ['t', 'lon', 'lat', 'sog', 'cog'],
  rows: [[T0 - 30 * MIN, 11.0, 44.1, 0.5, 90], [T0 - 20 * MIN, 11.03, 44.1, 8, 90], [T0 - 10 * MIN, 11.06, 44.1, 12, 90], [T0 - MIN, 11.09, 44.1, 21, 90]] };
const routes = (track = TRACK) => (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/track?')) return track ? { body: track } : undefined;
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature()] }) };
};
const trackReqs = page => page.requests.filter(r => r.url.startsWith('/api/track?'));
const lines = page => page.layers.filter(l => l.kind === 'polyline' && l.inMap);

test('scia: select → una sola /api/track, giri dopo nessuna; tratti nel pane trail sotto le navi', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  assert.equal(trackReqs(page).length, 0, 'senza scheda aperta nessuna scia');
  page.get(`select(${SHIP})`);
  assert.equal(trackReqs(page).length, 1);
  assert.equal(trackReqs(page)[0].url, `/api/track?mmsi=${SHIP}`);
  await until(() => lines(page).length > 0, 'scia disegnata');
  await page.tick();
  await page.tick();
  assert.equal(trackReqs(page).length, 1, 'i giri non la richiedono');
  assert.equal(page.map.panes.get('trail').style.zIndex, '380', 'sotto le navi (overlayPane 400)');
  const ls = lines(page);
  for (const l of ls) assert.equal(l.options.pane, 'trail');
  // colori per velocità: 0,5 kn blu, 8 kn verde acqua, 12 kn verde, l'ultimo a 21 kn (tratto finale) giallo chiaro
  const colors = ls.map(l => l.options.color);
  assert.ok(colors.includes('#6886e0') && colors.includes('#3fbfa6') && colors.includes('#7fd77a'), colors.join());
  // sfumatura: il tratto più vecchio meno opaco del più recente
  const body = ls.filter(l => !l.options.dashArray);
  assert.ok(body[0].options.opacity < body[body.length - 1].options.opacity);
  assert.equal(body[0].options.opacity, 0.35);
  // tratto finale dall'ultimo punto alla nave
  const head = ls.find(l => l.options.dashArray);
  assert.equal(JSON.stringify(head.latlngs), JSON.stringify([[44.1, 11.09], [pos.lat, pos.lon]]));
  // riga «Scia» della scheda
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), /^4 punti negli ultimi 3\d min$/);
  assert.equal(page.canvasOptions.length, 2, 'un renderer in più, solo alla prima scia');
});

test('scia: chiusura della scheda → tratti tolti; altra scelta → richiesta nuova', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => lines(page).length > 0, 'scia disegnata');
  page.get('closePanel()');
  assert.equal(lines(page).length, 0, 'nessun tratto in mappa');
  assert.equal(page.get('trail.mmsi'), null);
  page.get(`select(${SHIP})`);
  assert.equal(trackReqs(page).length, 2);
});

test('scia: 404 (server vecchio) → nessun errore, nessun tratto, riga «non disponibile su questo server»', async () => {
  const errors = [];
  const page = startPage({ routes: routes(null) });
  const orig = page.ctx.console.error;
  page.ctx.console = { ...console, error: (...a) => { errors.push(a); orig(...a); } };
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'none', 'risposta 404');
  await page.tick();
  assert.equal(lines(page).length, 0);
  assert.equal(trackReqs(page).length, 1, 'nessun nuovo tentativo ai giri');
  assert.equal(page.get(`liveParts(${SHIP})['trail-info']`), 'non disponibile su questo server');
  assert.deepEqual(errors, []);
});

test('scia: nave solo del Baltico senza scia dal server → campionamento locale ai giri', async () => {
  const B = 230111222;
  const bal = { lon: 24.9, lat: 60.1, ts: T0 };
  const page = startPage({ manualTime: T0, raf: false, routes: (url, now) => {
    if (url.endsWith('/vessels')) return { body: [] };
    if (url.includes('digitraffic')) return { body: { type: 'FeatureCollection', features: [{ type: 'Feature', mmsi: B,
      geometry: { type: 'Point', coordinates: [bal.lon, bal.lat] },
      properties: { mmsi: B, sog: 10, cog: 90, navStat: 0, timestampExternal: bal.ts } }] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 0, serverTime: now() }) };
    if (url.startsWith('/api/track?')) return { body: { ...TRACK, mmsi: B, rows: [] } };
    if (url.startsWith('/api/locations?')) return { body: { type: 'FeatureCollection', total: 0, features: [] } };
  } });
  await until(() => page.markers().has(B) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${B})`);
  await until(() => page.get('trail.state') === 'done', 'scia vuota dal server');
  for (let i = 1; i <= 3; i++) {
    page.advance(11 * MIN);
    bal.ts += 11 * MIN; bal.lon += 0.03;
    await page.tick();
  }
  assert.ok(page.get('trail.local.length') >= 3, `punti locali: ${page.get('trail.local.length')}`);
  assert.ok(lines(page).length > 0, 'scia disegnata');
  assert.match(page.get(`liveParts(${B})['trail-info']`), /punti/);
});
