// Piano 37 e 69: porto di destinazione nella scheda (righe Porto, Distanza, Arrivo stimato sotto «Prossimo porto») e linea
// indicativa sulla mappa verso il porto, nella pagina (boatradar.html) senza browser (test/pagina-helpers.js: la mappa finta
// proietta 1e5 px per grado attorno a 44 N 11 E). Nel browser vero: port_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const PORTI = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vendor/unlocode/porti.json'), 'utf8'));
const SHIP = 247500001, OTHER = 247500002, STILL = 247500003;
// La Spezia nell'elenco (primi d'arco): la nave FERMA è lì
const SPE = PORTI.c.IT.split(';').find(x => x.startsWith('SPE|')).split('|').slice(2, 4).map(x => Number(x) / 60);
const APOS = "(&#39;|')";   // esc() scrive l'apostrofo come &#39;
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
const routes = (opts = {}) => (url, now) => {
  if (url.startsWith('vendor/unlocode/porti.json')) return opts.fail ? { status: 500 } : { delay: opts.delay || 0, body: PORTI };
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 3, features: [
    ship(SHIP, 43.9, 9.0, { name: 'ROSA', shipType: 70, sog: 5, cog: 80, navStat: 0, timestampExternal: now() - 1000 }),
    ship(OTHER, 44.0, 10.0, { name: 'ALTRA', shipType: 70, sog: 12, cog: 270, navStat: 0, timestampExternal: now() - 1000 }),
    ship(STILL, SPE[0], SPE[1], { name: 'FERMA', shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ] }) };
};
const portRequests = page => page.requests.filter(r => r.url.startsWith('vendor/unlocode/porti.json'));
// tabella della scheda come la vede chi guarda: facts() con i segnaposto riempiti da liveParts (la pagina finta non
// analizza l'HTML scritto in #content)
const facts = page => page.get('selected != null ? fillLive(facts(selected), liveParts(selected)) : ""');
const pink = page => page.layers.filter(l => l.inMap && l.options?.color === '#ff8ad8');
const lines = page => pink(page).filter(l => l.kind === 'polyline' && l.options.dashArray === '10 6');
const ticks = page => pink(page).filter(l => l.kind === 'polyline' && !l.options.dashArray);
const days = page => page.layers.filter(l => l.inMap && l.kind === 'marker' && l.options.pane === 'routeDays');
async function card(page, mmsi, v) {
  await until(() => page.markers().size === 3, 'tre navi');
  page.get(`meta.set(${mmsi}, ${JSON.stringify(v)}); select(${mmsi})`);
}

test('«IT SPE»: porti.json chiesto una volta con ?v=, righe Porto, Distanza e Arrivo stimato, linea tratteggiata rosa', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.markers().size === 3, 'tre navi');
  assert.equal(portRequests(page).length, 0, 'niente prima di una scheda con destinazione');
  await card(page, SHIP, { name: 'ROSA', destination: 'IT SPE', staticTs: 1 });
  await until(() => /ITSPE/.test(facts(page)), 'porto');
  assert.match(portRequests(page)[0].url, /^vendor\/unlocode\/porti\.json\?v=1a10dab649d7$/);
  const html = facts(page);
  assert.match(html, /<tr id="port-name"><td>Porto<\/td><td><span aria-hidden="true">🇮🇹 <\/span>La Spezia, Italia \(ITSPE\)/);
  assert.match(html, /<a href="https:\/\/unlocode\.unece\.org\/" target="_blank" rel="noopener">UN\/LOCODE<\/a> \(UNECE\)/);
  assert.match(html, new RegExp(`<tr id="port-dist"><td>Distanza</td><td>\\d+ NM in linea d${APOS}aria</td></tr>`));
  assert.match(html, /<tr id="port-time"><td>Arrivo stimato<\/td><td>Circa \d+ h( \d+ min)? alla velocità attuale \(5,0 kn\): arrivo verso /);
  assert.match(html, new RegExp(`Stima in linea d${APOS}aria, non rotta reale\\.`));
  // righe sotto «Prossimo porto»
  assert.ok(html.indexOf('Prossimo porto') < html.indexOf('id="port-name"'));
  // linea: un pezzo dalla nave al porto, il cerchio del porto, nessun segno (meno di 24 h)
  assert.equal(lines(page).length, 1);
  assert.deepEqual(Array.from(lines(page)[0].latlngs[0], x => +x.toFixed(4)), [43.9, 9]);
  assert.equal(lines(page)[0].options.interactive, false);
  const ring = pink(page).filter(l => l.kind === 'circle');
  assert.equal(ring.length, 1);
  assert.equal(ring[0].options.fill, false);
  assert.equal(ticks(page).length, 0);
  assert.equal(page.map.panes.get('route').style.zIndex, '360');
  // un'altra nave con destinazione: nessuna richiesta in più
  await card(page, OTHER, { name: 'ALTRA', destination: 'GENOVA', staticTs: 1 });
  await until(() => /ITGOA/.test(facts(page)), 'Genova');
  await page.tick();
  assert.equal(portRequests(page).length, 1);
  assert.equal(lines(page).length, 1, 'solo la linea della nave scelta');
});

test('nave senza destinazione: nessuna richiesta, nessuna riga, nessuna linea', async () => {
  const page = startPage({ routes: routes() });
  await card(page, SHIP, { name: 'ROSA', staticTs: 1 });
  await page.tick();
  await sleep(20);
  assert.equal(portRequests(page).length, 0);
  assert.doesNotMatch(facts(page), /port-name/);
  assert.equal(lines(page).length, 0);
});

test('porto lontano (USNYC): un segno ogni 24 h con la data, nota «Sulla mappa…»; chiudendo la scheda tutto tolto', async () => {
  const page = startPage({ routes: routes() });
  await card(page, OTHER, { name: 'ALTRA', destination: 'US NYC', staticTs: 1 });
  await until(() => /USNYC/.test(facts(page)), 'New York');
  const n = ticks(page).length;
  assert.ok(n >= 12 && n <= 14, String(n));
  assert.ok(days(page).length >= 1 && days(page).length <= n);
  const html = days(page)[0].options.icon.options.html;
  assert.match(html, /^<span aria-hidden="true">\d{1,2} (gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)<\/span>$/);
  assert.equal(days(page)[0].options.icon.options.className, 'route-day');
  assert.match(facts(page), /Sulla mappa: linea indicativa, non la rotta reale, con un segno ogni 24 h \(\d+ \w+ … \d+ \w+\)\./);
  assert.equal(page.map.panes.get('routeDays').style.zIndex, '385');
  // cambio di zoom: segni rifatti, linea no
  const draws = page.get('route.stats.draws');
  page.setZoom(page.map.getZoom() + 1);
  page.map.fire('zoomend');
  assert.equal(page.get('route.stats.draws'), draws);
  assert.equal(ticks(page).length, n);
  page.get('closePanel()');
  assert.equal(pink(page).length, 0);
  assert.equal(days(page).length, 0);
});

test('interruttore «Linea verso il porto…»: spento toglie linea e nota e si salva; riacceso la rimette; spento all\'avvio', async () => {
  const page = startPage({ routes: routes() });
  await card(page, OTHER, { name: 'ALTRA', destination: 'US NYC', staticTs: 1 });
  await until(() => lines(page).length > 0, 'linea');
  assert.equal(page.el('route-line').checked, true);
  page.el('route-line').checked = false;
  page.dispatch('route-line', 'change');
  assert.equal(pink(page).length, 0);
  assert.equal(days(page).length, 0);
  assert.equal(page.local.get('boatradar:linea-porto'), '0');
  assert.doesNotMatch(facts(page), /Sulla mappa/);
  assert.match(facts(page), /Arrivo stimato/, 'le righe in scheda restano');
  page.el('route-line').checked = true;
  page.dispatch('route-line', 'change');
  assert.ok(lines(page).length > 0);
  assert.match(facts(page), /Sulla mappa/);
  const off = startPage({ routes: routes(), local: { 'boatradar:linea-porto': '0' } });
  await card(off, OTHER, { name: 'ALTRA', destination: 'US NYC', staticTs: 1 });
  await until(() => /USNYC/.test(facts(off)), 'New York');
  assert.equal(off.el('route-line').checked, false);
  assert.equal(lines(off).length, 0);
});

test('porti.json in caricamento → barra grigia; in errore → «non disponibile» e nessun nuovo tentativo prima di 5 min', async () => {
  const slow = startPage({ routes: routes({ delay: 400 }) });
  await card(slow, SHIP, { name: 'ROSA', destination: 'IT SPE', staticTs: 1 });
  await until(() => /id="port-name"><td>Porto<\/td><td><span class="sk"/.test(facts(slow)), 'barra grigia');
  await until(() => /ITSPE/.test(facts(slow)), 'porto', 3000);
  const page = startPage({ routes: routes({ fail: true }) });
  await card(page, SHIP, { name: 'ROSA', destination: 'IT SPE', staticTs: 1 });
  await until(() => /Elenco dei porti non disponibile ora\./.test(facts(page)), 'errore');
  assert.equal(lines(page).length, 0);
  await page.tick();
  await card(page, OTHER, { name: 'ALTRA', destination: 'GENOVA', staticTs: 1 });
  await sleep(20);
  assert.equal(portRequests(page).length, 1);
});

test('destinazione non riconosciuta o rumore: testo o niente, nessuna linea; testo AIS con HTML mai interpretato', async () => {
  const page = startPage({ routes: routes() });
  await card(page, SHIP, { name: 'ROSA', destination: 'PIOMBINO', staticTs: 1 });
  await until(() => new RegExp(`Non trovato nell${APOS}elenco dei porti UN/LOCODE con posizione\\.`).test(facts(page)), 'non trovato');
  assert.equal(lines(page).length, 0);
  assert.doesNotMatch(facts(page), /Distanza/);
  await card(page, SHIP, { name: 'ROSA', destination: 'FOR ORDERS', staticTs: 1 });
  await until(() => !/Non trovato/.test(facts(page)), 'rumore');
  assert.match(facts(page), /<tr id="port-name"><\/tr>/);
  await card(page, SHIP, { name: 'ROSA', destination: '<img src=x onerror=alert(1)>', staticTs: 1 });
  await page.tick();
  assert.doesNotMatch(page.el('content').innerHTML + facts(page), /<img src=x/);
  assert.equal(lines(page).length, 0);
});

test('nave ferma in porto: «Meno di 1 NM: in porto o quasi.», niente tempo né linea', async () => {
  const page = startPage({ routes: routes() });
  await card(page, STILL, { name: 'FERMA', destination: 'ITSPE', staticTs: 1 });
  await until(() => /in porto o quasi/.test(facts(page)), 'in porto');
  assert.match(facts(page), /<td>Distanza<\/td><td>Meno di 1 NM: in porto o quasi\.<\/td>/);
  assert.doesNotMatch(facts(page), /Arrivo stimato/);
  assert.equal(lines(page).length, 0);
});

test('legenda: interruttore dopo «Vettori di rotta» e riga del simbolo', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  const v = html.indexOf('id="vectors"'), r = html.indexOf('id="route-line"');
  assert.ok(v > 0 && r > v && r - v < 600);
  assert.match(html, /Linea verso il porto della nave scelta \(indicativa\)<\/label>/);
  assert.match(html, /linea rosa tratteggiata = verso il porto dichiarato, un segno ogni 24 h alla velocità attuale \(indicativa, non la rotta reale\)/);
});
