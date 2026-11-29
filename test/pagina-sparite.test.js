// Lotto A (media-3, punto 45): navi sparite nella pagina (boatradar.html senza browser, test/pagina-helpers.js). Strato
// spento di default; acceso, /api/ghosts solo da zoom 7, solo quando la vista chiesta cambia o dopo 5 min; vive e tipi
// spenti esclusi; clic su un fantasma → scheda con «Perché non si vede»; la nave selezionata che scade ha la stessa riga.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 10, 29, 12, 0), MIN = 60000, H = 60 * MIN;
const LIVE = 247123450, GONE = 247000999, GONE_TANKER = 247000998;
// proiezione della mappa finta: 1° = 100.000 px attorno a (44, 11)
const feature = (mmsi, lon, lat, extra = {}) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, name: 'NAVE ' + mmsi, timestampExternal: T0 - 1000, sog: 8, cog: 90, navStat: 0, shipType: 70, ...extra } });
function routes({ ghosts = true, live = () => [feature(LIVE, 11.1, 44.1)] } = {}) {
  return (url, now) => {
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
    if (url.startsWith('/api/vessel?') || url.startsWith('/api/track?')) return undefined;
    if (url.startsWith('/api/ghosts?')) return ghosts ? { body: () => ({ time: now(), total: 3, cols: ['mmsi', 'lon', 'lat', 'ago', 'sog', 'navStat', 'shipType'],
      rows: [[GONE, 11.0005, 44.0005, 2 * H, 12.3, 0, 70], [GONE_TANKER, 11.2, 44.2, 3 * H, 0, 5, 80], [LIVE, 11.1, 44.1, H, 8, 0, 70]] }) } : undefined;
    if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: live() }) };
  };
}
const ghostReqs = page => page.requests.filter(r => r.url.startsWith('/api/ghosts?'));
const dots = page => page.layers.filter(l => l.kind === 'circle' && l.inMap);
const turnOn = page => { page.el('ghosts').checked = true; page.fireEl('ghosts', 'change'); };

test('sparite: spento nessuna /ghosts; acceso a zoom 6 nessuna, a zoom 8 una; stesso riquadro nessuna; dopo 5 min una', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 6 });
  await until(() => page.markers().has(LIVE) && /in mappa/.test(page.status()), 'primo giro');
  await page.tick();
  assert.equal(ghostReqs(page).length, 0, 'strato spento');
  turnOn(page);
  await page.tick();
  assert.equal(ghostReqs(page).length, 0, 'zoom 6: no');
  assert.equal(page.local.get('boatradar:fantasmi'), '1', 'scelta salvata');
  page.setZoom(8);
  page.map.fire('moveend');
  await page.tick();
  assert.equal(ghostReqs(page).length, 1, 'zoom 8: una');
  assert.match(ghostReqs(page)[0].url, /^\/api\/ghosts\?bbox=[-\d.,]+&limit=1500$/);
  await until(() => dots(page).length > 0, 'pallini');
  await page.tick();
  page.map.fire('moveend');
  assert.equal(ghostReqs(page).length, 1, 'stesso riquadro chiesto: nessuna');
  page.advance(5 * MIN + 1000);
  await page.tick();
  assert.equal(ghostReqs(page).length, 2, 'dopo 5 min: una');
  // pallini: la viva (LIVE) esclusa; pane ghosts sotto la scia e le navi
  const ds = dots(page);
  assert.deepEqual(ds.map(d => d.options.ghost).sort(), [GONE_TANKER, GONE].sort());
  for (const d of ds) { assert.equal(d.options.radius, 3); assert.equal(d.options.fillOpacity, 0.4); assert.equal(d.options.stroke, false); }
  assert.equal(page.map.panes.get('ghosts').style.zIndex, '350');
  // filtro dei tipi: solo cargo → la petroliera sparita esclusa
  page.get(`setFilter(parseFilter({ types: 'cargo' }))`);
  await page.tick();
  assert.deepEqual(dots(page).map(d => d.options.ghost), [GONE]);
  // spento: via i pallini e nessuna richiesta
  page.el('ghosts').checked = false; page.fireEl('ghosts', 'change');
  assert.equal(dots(page).length, 0);
  page.advance(6 * MIN);
  await page.tick();
  assert.equal(ghostReqs(page).length, 2);
});

test('sparite: clic sul fantasma → scheda con «Probabilmente fuori dalla copertura…» e anello giallo', async () => {
  const page = startPage({ routes: routes({ live: () => [feature(LIVE, 11.0007, 44.0003)] }), manualTime: T0, raf: false, zoom: 9,
    local: { 'boatradar:fantasmi': '1' } });
  await until(() => dots(page).length === 2, 'pallini');
  // GONE è a (44.0005, 11.0005): nella proiezione finta (500 + 50, 400 − 50); nessuna nave viva vicina
  page.get('pick({ x: 551, y: 349 }, false)');
  assert.equal(page.get('selected'), GONE);
  assert.equal(page.get('selectedProps.ghost'), true);
  const shown = page.get(`fillLive(facts(${GONE}), liveParts(${GONE}))`);
  assert.match(shown, /<td>Perché non si vede<\/td><td id="why-gone">Probabilmente fuori dalla copertura delle stazioni \(andava a 12,3 kn\)<\/td>/);
  const ring = dots(page).find(d => d.options.ghost === GONE);
  assert.equal(ring.options.stroke, true);
  assert.equal(ring.options.color, '#ffc83d');
  // una nave viva vicina vince sul fantasma
  page.get('closePanel()');
  page.get('pick({ x: 570, y: 370 }, false)');
  assert.equal(page.get('selected'), LIVE);
  assert.doesNotMatch(page.get(`facts(${LIVE})`), /Perché non si vede/);
});

test('sparite: 404 (server vecchio) → nota nella legenda, nessun errore, nessun nuovo tentativo', async () => {
  const page = startPage({ routes: routes({ ghosts: false }), manualTime: T0, raf: false, zoom: 9, local: { 'boatradar:fantasmi': '1' } });
  await until(() => ghostReqs(page).length === 1 && page.el('ghosts-note').hidden === false, 'risposta 404');
  assert.equal(page.el('ghosts-note').textContent, 'Navi sparite non disponibili su questo server.');
  page.advance(10 * MIN);
  await page.tick();
  await page.tick();
  assert.equal(ghostReqs(page).length, 1);
});

test('sparite: nave selezionata la cui posizione scade → «Perché non si vede» e fantasma locale subito', async () => {
  let live = [feature(LIVE, 11.1, 44.1), feature(GONE, 11.0005, 44.0005, { sog: 0, navStat: 5 })];
  const page = startPage({ routes: routes({ ghosts: false, live: () => live }), manualTime: T0, raf: false, zoom: 9,
    local: { 'boatradar:fantasmi': '1' } });
  await until(() => page.markers().has(GONE) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${GONE})`);
  live = [feature(LIVE, 11.1, 44.1, { timestampExternal: T0 + 7 * H })];
  page.advance(7 * H);   // ormeggiata: scade dopo 6 h
  await page.tick();
  assert.equal(page.markers().has(GONE), false);
  assert.equal(page.get(`ghost.local.has(${GONE})`), true, 'fantasma locale senza aspettare il server');
  assert.ok(dots(page).some(d => d.options.ghost === GONE), 'disegnato');
  const shown = page.get(`fillLive(facts(${GONE}), liveParts(${GONE}))`);
  assert.match(shown, /<td id="why-gone">Ultima posizione nota: probabilmente AIS spento in porto o all&#39;ancora<\/td>/);
});

// --- Revisione del lotto A (3, 4, 5) ------------------------------------------------------------------------------------
test('revisione 3: una nave sparita che torna viva ma nascosta dal filtro «Ferme» non resta fra le sparite', async () => {
  let live = [feature(LIVE, 11.1, 44.1)];
  const page = startPage({ routes: routes({ live: () => live }), manualTime: T0, raf: false, zoom: 9, local: { 'boatradar:fantasmi': '1' } });
  await until(() => dots(page).length === 2, 'pallini');
  page.get(`setFilter(parseFilter({ moving: '0' }))`);   // solo ferme: GONE in moto a 12 kn non entra in mappa
  live = [feature(LIVE, 11.1, 44.1), feature(GONE, 11.001, 44.001, { sog: 12, timestampExternal: T0 + 500 })];
  page.advance(1000);
  await page.tick();
  assert.equal(page.markers().has(GONE), false, 'nascosta dal filtro');
  assert.equal(page.get(`ghost.rows.has(${GONE})`), false, 'tolta dalle sparite del server');
  assert.ok(!dots(page).some(d => d.options.ghost === GONE), 'nessun pallino');
});

test('revisione 4: i pallini si ricreano solo quando cambia qualcosa (giri, moveend e scelta di una nave viva no)', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 9, local: { 'boatradar:fantasmi': '1' } });
  await until(() => dots(page).length === 2, 'pallini');
  const made = () => page.layers.filter(l => l.kind === 'circle').length, draws = () => page.get('ghost.stats.draws');
  const n = made(), d = draws();
  await page.tick();
  await page.tick();
  page.map.fire('moveend');
  page.get(`select(${LIVE})`);
  page.get('closePanel()');
  assert.equal(made(), n, 'nessun circleMarker nuovo');
  assert.equal(draws(), d);
  page.get(`setFilter(parseFilter({ types: 'cargo' }))`);
  await page.tick();
  assert.equal(draws(), d + 1, 'filtro dei tipi cambiato: un ridisegno');
  assert.equal(dots(page).length, 1);
});

test('revisione 5: il fantasma locale sta sull\'ultimo segnale, non sulla posizione stimata dall\'animatore', async () => {
  let live = [feature(LIVE, 11.1, 44.1), feature(GONE, 11.0005, 44.0005)];
  const page = startPage({ routes: routes({ ghosts: false, live: () => live }), manualTime: T0, raf: false, zoom: 9,
    local: { 'boatradar:fantasmi': '1' } });
  await until(() => page.markers().has(GONE) && /in mappa/.test(page.status()), 'primo giro');
  page.markers().get(GONE).marker.setLatLng([44.01, 11.01]);   // come se l'animatore l'avesse portata avanti
  live = [feature(LIVE, 11.1, 44.1, { timestampExternal: T0 + H })];
  page.advance(H);
  await page.tick();
  const g = page.get(`JSON.stringify(ghost.local.get(${GONE}))`);
  assert.equal(JSON.parse(g).lat, 44.0005);
  assert.equal(JSON.parse(g).lon, 11.0005);
});
