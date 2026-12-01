// Gruppo 5, lotto B, punto 78: pila di navi sovrapposte nella pagina (boatradar.html) senza browser (test/pagina-helpers.js:
// la mappa finta proietta 1e5 px per grado attorno a 44 N 11 E). stacks.items (stackGroups delle navi della vista, senza la
// selezionata) ricalcolate a fine giro e a moveend, mai con la mappa in movimento; pastiglia col numero nel pane «stacks»
// (620, non interattivo); un tocco sulla pastiglia apre il popup «N navi qui» con tutte le navi della pila, ogni riga col
// simbolo della nave. Logica in test/pila-logica.test.js; nel browser stack_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// 30 navi nello stesso punto (500, 400 px) e una lontana
const BASE = 247200000;
const world = now => [
  ...Array.from({ length: 30 }, (_, i) => ship(BASE + i, 44, 11, { name: 'PILA ' + i, shipType: 70, sog: 0, heading: 90, timestampExternal: now() - 1000 })),
  ship(247299999, 44.01, 11.01, { name: 'SOLA', shipType: 80, sog: 5, cog: 45, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 31, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 31, features: world(now) }) };
};
const settled = page => until(() => !page.get('stacks.timer'), 'calcolo delle pile');
async function ready(opts = {}) {
  const page = startPage({ routes, zoom: 10, ...opts });
  await until(() => page.markers().size === 31, 'navi');
  await settled(page);
  return page;
}

test('pila disegnata a fine giro con il numero, nel pane «stacks» non interattivo; moveend → ricalcolata una volta', async () => {
  const page = await ready();
  const items = page.get('stacks.items');
  assert.equal(items.length, 1);
  assert.equal(items[0].n, 30);
  assert.equal(page.map.panes.get('stacks').style.zIndex, '620');
  assert.equal(page.map.panes.get('stacks').style.pointerEvents, 'none');
  const pills = page.get('stacks.layer.getLayers().map(l => l.options.n)');
  assert.deepEqual([...pills], [30]);
  const runs = page.get('stacks.stats.runs');
  page.map.fire('movestart');
  page.map.fire('moveend');
  await settled(page);
  assert.equal(page.get('stacks.stats.runs'), runs + 1);
  // con la mappa in movimento niente calcolo (lo rifà il moveend)
  page.map.fire('movestart');
  page.get('computeStacks()');
  assert.equal(page.get('stacks.stats.runs'), runs + 1);
});

test('tocco sulla pastiglia → popup «30 navi qui» con 15 righe e «e altre 15»; righe col simbolo; riga scelta → scheda e la pila scende a 29', async () => {
  const page = await ready();
  page.map.fire('click', { containerPoint: { x: 513, y: 400 } });   // dentro la pastiglia (14 px), fuori dal raggio del mouse
  const popup = page.map._popup;
  assert.ok(popup, 'popup');
  assert.match(popup.content, /30 navi qui/);
  assert.equal(popup.rows().length, 15);
  assert.match(popup.content, /e altre 15: avvicina la mappa/);
  assert.match(popup.content, /<button type="button" class="pickrow" data-pick="247200000"><svg class="psym" aria-hidden="true" focusable="false" width="16" height="16" viewBox="-8 -8 16 16"><path d="[^"]+" fill="#[0-9a-f]{6}" stroke="#0b1118" transform="rotate\(90\)"\/><\/svg><b>PILA 0<\/b>/);
  popup.clickRow(BASE + 3);
  assert.equal(page.get('selected'), BASE + 3);
  await settled(page);
  assert.deepEqual([...page.get('stacks.items').map(s => s.n)], [29], 'la selezionata esce dalla pila');
});

test('la nave sola resta fuori dalle pile; senza pile nessun pane creato', async () => {
  const page = startPage({ routes: (url, now) => (url.startsWith('/api/locations?') ? { body: { type: 'FeatureCollection', total: 1, features: [world(now).at(-1)] } } : routes(url, now)) });
  await until(() => page.markers().size === 1, 'nave');
  await settled(page);
  await sleep(20);
  assert.deepEqual([...page.get('stacks.items')], []);
  assert.equal(page.map.panes.has('stacks'), false);
});

test('revisione 11: la pastiglia non copre la selezionata: spostata di clearPx da lei (in su se coincidono)', async () => {
  const page = await ready({ unproject: p => ({ lat: 44 - (p.y - 400) / 1e5, lng: 11 + (p.x - 500) / 1e5 }) });
  page.get(`select(${BASE + 3})`);
  await settled(page);
  const [s] = page.get('stacks.items');
  assert.equal(s.n, 29);
  assert.equal(s.shifted, true);
  const clear = page.get('STACK.clearPx');
  assert.ok(Math.abs(Math.hypot(s.x - 500, s.y - 400) - clear) < 0.01, `a ${clear} px dalla selezionata: ${s.x},${s.y}`);
  assert.ok(s.y < 400, 'in su');
  // la pastiglia disegnata sta lì, e toccandola si apre ancora la pila
  const ll = page.get('stacks.layer.getLayers()[0].getLatLng()');
  const pt = page.map.latLngToContainerPoint(ll);
  assert.ok(Math.hypot(pt.x - 500, pt.y - 400) >= clear - 0.5);
  page.map.fire('click', { containerPoint: { x: s.x, y: s.y } });
  assert.match(page.map._popup.content, /navi qui/);
});

test('revisione 1 e 9: niente pile sotto zoom 8 (vista del mondo); un cambio di filtro le ricalcola', async () => {
  const far = startPage({ routes, zoom: 7 });
  await until(() => far.markers().size === 31, 'navi');
  await settled(far);
  await sleep(20);
  assert.deepEqual([...far.get('stacks.items')], [], 'zoom 7: nessuna pila');
  const page = await ready();
  const runs = page.get('stacks.stats.runs');
  page.get('setFilter(parseFilter("types=tanker"))');
  assert.ok(page.get('stacks.timer'), 'ricalcolo chiesto subito da setFilter');
  await settled(page);
  assert.ok(page.get('stacks.stats.runs') > runs);
  page.get('setFavOnly(true)');
  assert.ok(page.get('stacks.timer'), 'anche da setFavOnly');
});

test('revisione 1: due pile a 10 px → una sola pastiglia (la più grande): le pastiglie non si sovrappongono', async () => {
  const two = now => [
    ...[0, 1, 2].map(i => ship(247210000 + i, 44, 11, { name: 'TRE ' + i, shipType: 70, sog: 0, timestampExternal: now() - 1000 })),
    ...[0, 1, 2, 3, 4].map(i => ship(247220000 + i, 44, 11.0001, { name: 'CINQUE ' + i, shipType: 70, sog: 0, timestampExternal: now() - 1000 })),
  ];
  const page = startPage({ zoom: 10, routes: (url, now) => (url.startsWith('/api/locations?')
    ? { body: () => ({ type: 'FeatureCollection', total: 8, features: two(now) }) } : routes(url, now)) });
  await until(() => page.markers().size === 8, 'navi');
  await settled(page);
  assert.deepEqual([...page.get('stacks.items').map(s => s.n)], [5]);
});
