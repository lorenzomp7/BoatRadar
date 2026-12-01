// Gruppo 5, lotto B, punto 59: unità di misura e coordinate nella pagina (boatradar.html) senza browser
// (test/pagina-helpers.js). Riquadro «Unità di misura» (#units-box) in legenda con tre gruppi di radio (un-speed-…,
// un-dist-…, un-coord-…): al cambio salvate in localStorage['boatradar:unita'] e ridisegnati scheda (Velocità / Rotta,
// riga «Coordinate» col segnaposto coords), elenco, popup «N navi qui» aperto ed etichette. Filtri e avvisi restano in
// nodi. Logica in test/unita-logica.test.js; nel browser units_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:unita', LABELS = 'boatradar:etichette';
const A = 247100001, B = 247100002;
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
const world = now => [
  ship(A, 44.0, 11.0, { name: 'ALFA', shipType: 70, sog: 11.2, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
  ship(B, 44.002, 11.002, { name: 'BRAVO', shipType: 80, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: world(now) }) };
};
const shown = page => page.get(`fillLive(facts(${A}), liveParts(${A}))`);
const choose = (page, id) => {
  page.el(id).checked = true;
  page.fireEl('units-box', 'change', { target: page.el(id) });
};
const settled = page => until(() => !page.get('labels.timer'), 'coda delle etichette vuota');

test('radio «km/h» → scheda, elenco, popup aperto ed etichetta in km/h; salvato e riletto ricaricando', async () => {
  const page = startPage({ routes, zoom: 14, local: { [LABELS]: JSON.stringify({ v: 1, on: true, fields: ['name', 'speed'] }) } });
  await until(() => page.markers().size === 2, 'navi');
  assert.match(page.el('units-box').innerHTML, /id="un-speed-kmh"/);
  page.get(`setList(true); renderList()`);   // l'elenco si vede a scheda chiusa
  page.get(`openPick({ x: 500, y: 400 }, [${A}, ${B}])`);
  const popup = () => page.map._popup.content;
  assert.match(page.el('list').innerHTML, /11,2 kn/);
  assert.match(popup(), /11,2 kn/);
  page.get(`favList = setFav(favList, { mmsi: ${A} }); favsChanged(${A})`);   // etichetta sempre visibile
  await settled(page);
  assert.deepEqual([...page.get(`markers.get(${A}).marker.options.label.lines`)], ['ALFA', '11,2 kn']);
  choose(page, 'un-speed-kmh');
  assert.deepEqual(JSON.parse(page.local.get(KEY)), { v: 1, speed: 'kmh', dist: 'nm', coord: 'dec' });
  assert.match(page.el('list').innerHTML, /20,7 km\/h/);
  assert.match(popup(), /20,7 km\/h/);
  assert.equal(page.map._popup.isOpen(), true, 'il popup resta aperto');
  await settled(page);
  assert.deepEqual([...page.get(`markers.get(${A}).marker.options.label.lines`)], ['ALFA', '20,7 km/h']);
  page.get(`select(${A})`);
  assert.match(shown(page), /Velocità \/ Rotta<\/td><td>20,7 km\/h \/ 90,0°/);
  // ricaricando: le unità salvate, la radio accesa
  const again = startPage({ routes, local: { [KEY]: page.local.get(KEY) } });
  await until(() => again.markers().size === 2, 'navi');
  assert.equal(again.get('unitPrefs.speed'), 'kmh');
  assert.match(again.el('units-box').innerHTML, /id="un-speed-kmh"[^>]* checked/);
  again.get(`select(${A})`);
  assert.match(again.get(`fillLive(facts(${A}), liveParts(${A}))`), /20,7 km\/h/);
});

test('«gradi e primi» → riga «Coordinate» dell\'ultimo segnale, con la copia per esteso per i lettori di schermo', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 2, 'navi');
  page.get(`select(${A})`);
  assert.match(shown(page), /<td>Coordinate<\/td><td id="coords"><span aria-hidden="true">44,00000° N 11,00000° E<\/span><span class="sr-only">44,00000 gradi nord, 11,00000 gradi est<\/span><\/td>/);
  const n = page.get('factsHtml');
  choose(page, 'un-coord-dm');
  assert.equal(page.get('liveHtml.coords'), '<span aria-hidden="true">44° 0,000′ N 11° 0,000′ E</span><span class="sr-only">44 gradi 0,000 primi nord, 11 gradi 0,000 primi est</span>');
  assert.equal(page.get('factsHtml'), n, 'facts() non cambia: cambia solo il segnaposto coords (syncLive)');
});

test('filtri e avvisi restano in nodi; il raggio delle zone segue le distanze', async () => {
  const page = startPage({ routes, local: { [KEY]: JSON.stringify({ v: 1, speed: 'kmh', dist: 'km', coord: 'dec' }) } });
  await until(() => page.markers().size === 2, 'navi');
  assert.match(page.el('f-min').innerHTML, /5 kn/);
  assert.doesNotMatch(page.el('f-min').innerHTML, /km\/h/);
  assert.match(page.get('ruleWords({ scope: "favs", types: ["speed"], speedKn: 12 })'), /oltre 12 kn/);
  // revisione 8: sotto 1 km (o 1 NM) in metri: «250 m», non «0,3 km»
  assert.match(page.el('zone-radius').innerHTML, /<option value="250">250 m<\/option>.*<option value="1000">1,0 km<\/option>/);
  choose(page, 'un-dist-nm');
  assert.match(page.el('zone-radius').innerHTML, /<option value="1000">1\.000 m<\/option><option value="2000">1,1 NM<\/option>/);
  choose(page, 'un-dist-mi');
  assert.match(page.el('zone-radius').innerHTML, /<option value="250">820 ft<\/option>.*<option value="2000">1,2 mi<\/option>/);
});
