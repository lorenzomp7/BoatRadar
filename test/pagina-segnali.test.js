// Gruppo 5, lotto C, punto 53: segnali nautici di OpenSeaMap (strato di tile sopra la mappa di base, spento di default,
// da zoom 9, mai invertito) nella pagina, senza browser (test/pagina-helpers.js: L.tileLayer finto in page.layers).
// Nel browser vero: seamarks_check di tools/smoke-browser.sh (con le tile di OpenSeaMap bloccate).
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:segnali';
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 0, serverTime: now() }) };
  if (url.startsWith('/api/locations?')) return { body: { type: 'FeatureCollection', total: 0, features: [] } };
};
const seaLayers = page => page.layers.filter(l => l.kind === 'tile' && String(l.latlngs).includes('openseamap'));
const toggle = (page, on) => { page.el('seamarks').checked = on; page.dispatch('seamarks', 'change'); };

test('punto 53: spento di default → nessuno strato di OpenSeaMap (la mappa di base resta invertita)', () => {
  const page = startPage({ routes });
  assert.equal(seaLayers(page).length, 0);
  assert.equal(page.get('$("seamarks").checked'), false);
  const base = page.layers.find(l => l.kind === 'tile');
  assert.match(String(base.latlngs), /tile\.openstreetmap\.org/);
  assert.equal(base.options.className, 'tiles');
});

test('punto 53: acceso → uno strato con l\'URL, minZoom 9, attribuzione OpenSeaMap CC BY-SA, senza la classe .tiles; salvato', () => {
  const page = startPage({ routes, zoom: 10 });
  toggle(page, true);
  const [l, ...more] = seaLayers(page);
  assert.equal(more.length, 0);
  assert.equal(l.latlngs, 'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png');
  assert.equal(l.options.minZoom, 9);
  assert.equal(l.options.maxZoom, 18);
  assert.match(l.options.attribution, /OpenSeaMap/);
  assert.match(l.options.attribution, /CC BY-SA 2\.0/);
  assert.notEqual(l.options.className, 'tiles');
  assert.equal(l.options.className, 'seamarks');
  assert.equal(l.options.zIndex, 2);
  assert.equal(l.inMap, true);
  assert.equal(page.local.get(KEY), '1');
  assert.equal(page.el('seamarks-note').hidden, true, 'a zoom 10 nessuna nota');
  // spento → tolto (lo stesso strato, non uno nuovo) e salvato
  toggle(page, false);
  assert.equal(l.inMap, false);
  assert.equal(page.local.get(KEY), '0');
  toggle(page, true);
  assert.equal(seaLayers(page).length, 1, 'riacceso: lo stesso strato');
  assert.equal(l.inMap, true);
});

test('punto 53: scelta riletta all\'avvio; sotto zoom 9 la nota «Si vedono da zoom 9», che sparisce avvicinandosi', () => {
  const page = startPage({ routes, zoom: 6, local: { [KEY]: '1' } });
  assert.equal(page.get('$("seamarks").checked'), true);
  assert.equal(seaLayers(page)[0].inMap, true);
  assert.equal(page.el('seamarks-note').hidden, false);
  assert.match(page.el('seamarks-note').textContent, /Si vedono da zoom 9/);
  page.setZoom(9);
  page.map.fire('zoomend');
  assert.equal(page.el('seamarks-note').hidden, true);
  // spento: niente nota anche sotto zoom 9
  page.setZoom(5);
  toggle(page, false);
  assert.equal(page.el('seamarks-note').hidden, true);
});

test('punto 53: localStorage che lancia → spento, e l\'interruttore vale lo stesso in memoria', () => {
  const page = startPage({ routes, zoom: 10, local: 'throw' });
  assert.equal(seaLayers(page).length, 0);
  toggle(page, true);
  assert.equal(seaLayers(page)[0].inMap, true);
});
