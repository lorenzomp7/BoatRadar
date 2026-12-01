// Gruppo 5, lotto C «Scheda nave» (punti 57, 52, 50, 51): sezione «Intorno» (#around) della scheda nella pagina
// (boatradar.html), senza browser (test/pagina-helpers.js: la mappa finta proietta 1e5 px per grado attorno a 44 N 11 E,
// vista 10-12 E, 43-45 N). renderAround scrive le parti #around-where, #around-time, #wx e #near-list; qui si legge il loro
// innerHTML. Nel browser vero: around_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// la nave scelta (prua 000) e tre vicine: a est 1 NM (dritta 90°), a nord-ovest 0,5 NM (sinistra 45°), a sud 2 NM (poppa);
// una quarta a 8 NM, fuori dai 5 NM. shift sposta la seconda (per il giro con le distanze cambiate)
const MAIN = 247200001;
const NM_DEG = 1 / 60;
let shift = 0;
const world = now => [
  ship(MAIN, 44, 11, { name: 'CENTRO', shipType: 70, sog: 10, cog: 5, heading: 0, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247200002, 44, 11 + NM_DEG / Math.cos(44 * Math.PI / 180), { name: 'EST', shipType: 80, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(247200003, 44 + 0.5 * NM_DEG * Math.SQRT1_2 + shift, 11 - 0.5 * NM_DEG * Math.SQRT1_2 / Math.cos(44 * Math.PI / 180),
    { name: 'NORDOVEST', shipType: 37, sog: 4, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247200004, 44 - 2 * NM_DEG, 11, { name: 'SUD', shipType: 30, sog: 6, cog: 180, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247200005, 44 + 8 * NM_DEG, 11, { name: 'LONTANA', shipType: 70, sog: 6, cog: 180, navStat: 0, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 5, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 5, features: world(now) }) };
};
const nearRows = page => [...page.el('near-list').innerHTML.matchAll(/data-near="(\d+)"/g)].map(m => Number(m[1]));
const opened = async (page, mmsi = MAIN) => {
  await until(() => page.markers().size === 5, 'cinque navi');
  page.get(`select(${mmsi})`);
  await until(() => nearRows(page).length > 0 || /Nessuna/.test(page.el('near-list').innerHTML), 'vicine');
};

test('punto 57: scheda di una nave con 3 vicine in mappa → 3 righe dalla più vicina, con il lato rispetto alla prua', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  assert.equal(page.get('selected'), MAIN);
  assert.deepEqual(nearRows(page), [247200003, 247200002, 247200004]);
  const html = page.el('near-list').innerHTML;
  assert.match(html, /NORDOVEST/);
  assert.match(html, /a sinistra 45°/);
  assert.match(html, /a dritta 90°/);
  assert.match(html, /a poppa/);
  assert.match(html, /1,0 NM/);
  assert.match(html, /<button type="button"/);
  assert.doesNotMatch(html, /LONTANA/);
  // struttura scritta una volta, con il titolo «Intorno»
  assert.match(page.el('around').innerHTML, /<h3 id="around-title">Intorno<\/h3>/);
  assert.match(page.el('content').innerHTML, /<section id="around" aria-labelledby="around-title"><\/section>/);
});

test('punto 57: giro con le distanze cambiate e il focus sulla seconda riga → il focus resta sulla stessa nave', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  assert.deepEqual(nearRows(page), [247200003, 247200002, 247200004]);
  // focus sulla seconda riga (EST), poi NORDOVEST si allontana oltre EST: l'ordine cambia, il focus segue EST
  const row = page.child(page.el('near-list'), 247200002);
  row.focus();
  shift = 1.5 * NM_DEG;
  await page.tick();
  await until(() => nearRows(page)[0] === 247200002, 'ordine nuovo');
  assert.equal(page.document.activeElement.dataset.mmsi, '247200002');
  assert.ok(page.document.activeElement.isConnected, 'riga nuova, non quella vecchia scollegata');
  shift = 0;
});

test('punto 57: clic su una riga → scheda della vicina; chiusa la scheda la sezione si svuota', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  const target = { closest: sel => (sel.includes('data-near') ? { dataset: { near: '247200004' } } : null) };
  page.fireEl('content', 'click', { target });
  assert.equal(page.get('selected'), 247200004);
  await until(() => /CENTRO/.test(page.el('near-list').innerHTML), 'vicine della nuova nave');
  page.get('closePanel()');
  assert.equal(page.get('around.mmsi'), null);
});

test('punto 57: nave sul bordo della zona caricata → «solo le navi della zona caricata»', async () => {
  shift = 0;
  const page = startPage({ routes, bounds: { w: 10.95, s: 43, e: 12, n: 45 } });
  await opened(page);
  assert.match(page.el('near-list').innerHTML + page.el('near-note').innerHTML, /solo le navi della zona caricata/i);
});

test('punto 52: «Ora a bordo» nel fuso nautico e, con un UN/LOCODE di destinazione, l\'ETA nell\'ora del porto', async () => {
  shift = 0;
  const page = startPage({ routes, manualTime: Date.UTC(2026, 11, 1, 13, 20) });
  await opened(page);
  assert.match(page.el('around-time').innerHTML, /Ora a bordo 14:20 \(UTC\+1, fuso nautico\)/);
  assert.doesNotMatch(page.el('around-time').innerHTML, /ora del porto/);
  page.get(`meta.set(${MAIN}, { ...meta.get(${MAIN}), destination: 'IT LIV', eta: { month: 12, day: 2, hour: 8, minute: 0 }, staticTs: 1 })`);
  page.get('render(selected)');
  assert.match(page.el('around-time').innerHTML, /ETA 2 dic 09:00 ora del porto ITLIV, Italia \(UTC\+1\)/);
  // destinazione scritta per nome: nessuna ora del porto
  page.get(`meta.set(${MAIN}, { ...meta.get(${MAIN}), destination: 'LIVORNO' })`);
  page.get('render(selected)');
  assert.doesNotMatch(page.el('around-time').innerHTML, /ora del porto/);
  // il testo esterno passa da esc(): nessun tag dalla destinazione
  assert.doesNotMatch(page.el('around-time').innerHTML, /<script/);
});

// --- Punto 50: «Dove si trova» con vendor/naturalearth/mari.json ---------------------------------------------------------
const MARI = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vendor/naturalearth/mari.json'), 'utf8'));
const SEA = 247300001;
const seaRoutes = (opts = {}) => (url, now) => {
  if (url.startsWith('vendor/naturalearth/mari.json')) return opts.mariFail ? { status: 500 } : { body: MARI };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: [
    ship(SEA, 44.1, 8.35, { name: 'LIGURE', shipType: 70, sog: 10, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
    ship(247300002, 51.9, 4.3, { name: 'PORTO', shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ] }) };
  return routes(url, now);
};
const mariRequests = page => page.requests.filter(r => r.url.startsWith('vendor/naturalearth/mari.json'));

test('punto 50: «Dove si trova» a parole, con mari.json chiesto una volta con ?v= alla prima scheda', async () => {
  const page = startPage({ routes: seaRoutes() });
  await until(() => page.markers().size === 2, 'due navi');
  assert.equal(mariRequests(page).length, 0, 'niente prima della prima scheda');
  page.get(`select(${SEA})`);
  await until(() => /mar Ligure/.test(page.el('around-where').innerHTML), 'mare');
  assert.equal(page.el('around-where').innerHTML, 'mar Ligure · 14 NM a SO di Savona');
  assert.match(page.el('around').innerHTML, /Natural Earth/);
  assert.match(mariRequests(page)[0].url, /^vendor\/naturalearth\/mari\.json\?v=[0-9a-f]{12}$/);
  page.get('select(247300002)');
  await until(() => /vicino a Rotterdam/.test(page.el('around-where').innerHTML), 'porto');
  await page.tick();
  assert.equal(mariRequests(page).length, 1, 'una sola richiesta');
});

test('punto 50: mari.json in errore → «non disponibile» e nessun nuovo tentativo prima di 5 min', async () => {
  const page = startPage({ routes: seaRoutes({ mariFail: true }) });
  await until(() => page.markers().size === 2, 'due navi');
  page.get(`select(${SEA})`);
  await until(() => /non disponibil/i.test(page.el('around-where').innerHTML), 'errore');
  await page.tick();
  page.get('select(247300002)');
  await sleep(20);
  assert.equal(mariRequests(page).length, 1);
});
