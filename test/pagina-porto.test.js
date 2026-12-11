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
const FAR = 247500004, DRIFT = 247500005;
const routes = (opts = {}) => (url, now) => {
  if (url.startsWith('vendor/unlocode/porti.json')) return opts.fail ? { status: 500 } : { delay: opts.delay || 0, body: PORTI };
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 3, features: [
    ship(SHIP, 43.9, 9.0, { name: 'ROSA', shipType: 70, sog: 5, cog: 80, navStat: 0, timestampExternal: now() - 1000 }),
    ship(OTHER, 44.0, 10.0, { name: 'ALTRA', shipType: 70, sog: 12, cog: 270, navStat: 0, timestampExternal: now() - 1000 }),
    ship(STILL, SPE[0], SPE[1], { name: 'FERMA', shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
    // QA: nave nel Pacifico verso Los Angeles (la linea attraversa l'antimeridiano) e nave all'ancora a 2 kn (navStat 1)
    ...(opts.extra ? [ship(FAR, 33, 164.5, { name: 'PACIFICO', shipType: 70, sog: 11.2, cog: 60, navStat: 0, timestampExternal: now() - 1000 }),
      ship(DRIFT, 43.8, 9.2, { name: 'ANCORA', shipType: 70, sog: 2, cog: 10, navStat: 1, timestampExternal: now() - 1000 })] : []),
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
  await until(() => page.markers().size >= 3, 'tre navi');
  page.get(`meta.set(${mmsi}, ${JSON.stringify(v)}); select(${mmsi})`);
}

test('«IT SPE»: porti.json chiesto una volta con ?v=, righe Porto, Distanza e Arrivo stimato, linea tratteggiata rosa', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.markers().size === 3, 'tre navi');
  assert.equal(portRequests(page).length, 0, 'niente prima di una scheda con destinazione');
  await card(page, SHIP, { name: 'ROSA', destination: 'IT SPE', staticTs: 1 });
  await until(() => /ITSPE/.test(facts(page)), 'porto');
  assert.match(portRequests(page)[0].url, /^vendor\/unlocode\/porti\.json\?v=82e266ca77b4$/);
  const html = facts(page);
  assert.match(html, /<tr id="port-name"><td>Porto<\/td><td><span aria-hidden="true">🇮🇹 <\/span>La Spezia, Italia \(ITSPE\)/);
  assert.match(html, /<a href="https:\/\/unlocode\.unece\.org\/" target="_blank" rel="noopener">UN\/LOCODE<\/a> \(UNECE\)/);
  assert.match(html, new RegExp(`<tr id="port-dist"><td>Distanza</td><td>\\d+ NM in linea d${APOS}aria</td></tr>`));
  assert.match(html, /<tr id="port-time"><td>Arrivo stimato<\/td><td>Circa \d+ h( \d+ min)? alla velocità attuale \(5,0 kn\): arrivo verso /);
  assert.match(html, new RegExp(`Stima in linea d${APOS}aria, non la rotta reale\\.`));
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
  assert.match(facts(page), /Sulla mappa: linea indicativa con un segno ogni 24 h \(date UTC: \d+ \w+ … \d+ \w+\)\./);
  assert.equal((facts(page).match(/rotta reale/g) || []).length, 1, '«non la rotta reale» una volta sola');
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

test('destinazione di solo rumore («FOR ORDERS», «TBA», «AT SEA», «ANCHORAGE»): nessuna richiesta di porti.json, nessuna riga', async () => {
  const page = startPage({ routes: routes() });
  for (const d of ['FOR ORDERS', 'TBA', 'AT SEA', 'A.T.SEA', 'ANCHORAGE', '00000']) {
    await card(page, SHIP, { name: 'ROSA', destination: d, staticTs: 1 });
    await page.tick();
    assert.match(facts(page), /<tr id="port-name"><\/tr>/, d);
  }
  await sleep(20);
  assert.equal(portRequests(page).length, 0);
  assert.equal(lines(page).length, 0);
});

test('nome di un porto lontano senza ETA che lo confermi: «Forse …», niente distanza, tempo né linea', async () => {
  const page = startPage({ routes: routes() });
  await card(page, SHIP, { name: 'ROSA', destination: 'DELTA', staticTs: 1 });
  await until(() => /Forse/.test(facts(page)), 'forse');
  assert.match(facts(page), /<td>Porto<\/td><td>Forse Delta, Stati Uniti \(US[A-Z0-9]{3}\), a [\d.]+ NM: potrebbe essere un altro porto con lo stesso nome\./);
  assert.doesNotMatch(facts(page), /Distanza|Arrivo stimato|🇺🇸/);
  assert.equal(lines(page).length, 0);
  assert.equal(pink(page).length, 0);
});

// terza revisione: la pagina passa a findPort la velocità della nave, che serve all'ETA per confermare un porto lontano
test('porto lontano trovato per nome con un\'ETA coerente con la velocità della nave: certo; con un\'ETA troppo vicina «Forse»', async () => {
  const L = require('../public/ais-logic.js');
  const page = startPage({ routes: routes({ extra: true }) });
  await until(() => page.markers().size >= 5, 'cinque navi');
  const goa = PORTI.c.IT.split(';').find(x => x.startsWith('GOA|')).split('|').slice(2, 4).map(x => Number(x) / 60);
  const d = L.distanceM({ lat: 33, lon: 164.5 }, { lat: goa[0], lon: goa[1] }), now = page.get('clock.now()');
  const eta = t => { const x = new Date(t); return { month: x.getUTCMonth() + 1, day: x.getUTCDate(), hour: x.getUTCHours(), minute: x.getUTCMinutes() }; };
  page.get(`meta.set(${FAR}, ${JSON.stringify({ name: 'PACIFICO', destination: 'GENOVA', staticTs: 1, eta: eta(now + d / 1852 / 11.2 * 3600000) })}); select(${FAR})`);
  await until(() => /Genova/.test(facts(page)), 'Genova');
  assert.match(facts(page), /<td>Porto<\/td><td><span aria-hidden="true">🇮🇹 <\/span>Genova, Italia \(ITGOA\)/);
  page.get(`meta.set(${FAR}, ${JSON.stringify({ name: 'PACIFICO', destination: 'GENOVA', staticTs: 1, eta: eta(now + 3 * 86400000) })}); render()`);
  await until(() => /Forse Genova/.test(facts(page)), 'Forse');
  await until(() => lines(page).length === 0, 'linea tolta');
});

test('nave all\'ancora a 2 kn (navStat 1) verso un porto lontano: «Nave ferma», linea senza segni ogni 24 h', async () => {
  const page = startPage({ routes: routes({ extra: true }) });
  await card(page, DRIFT, { name: 'ANCORA', destination: 'US NYC', staticTs: 1 });
  await until(() => /USNYC/.test(facts(page)), 'New York');
  assert.match(facts(page), /Nave ferma: tempo non stimato\./);
  assert.doesNotMatch(facts(page), /segno ogni 24 h|Stima in linea/);
  assert.equal(lines(page).length, 1);
  assert.equal(ticks(page).length, 0);
  assert.equal(days(page).length, 0);
});

test('antimeridiano (QA: Pacifico → Los Angeles): linea, trattini, date e porto con le longitudini srotolate e la copia a -360', async () => {
  const page = startPage({ routes: routes({ extra: true }) });
  await card(page, FAR, { name: 'PACIFICO', destination: 'US LAX', staticTs: 1 });
  await until(() => /USLAX/.test(facts(page)), 'Los Angeles');
  await until(() => lines(page).length === 2, 'linea e copia');
  const [a, b] = lines(page).map(l => l.latlngs);
  for (const pts of [a, b]) for (let i = 1; i < pts.length; i++) assert.ok(Math.abs(pts[i][1] - pts[i - 1][1]) < 5, 'nessun salto');
  assert.deepEqual(Array.from(a[0], x => +x.toFixed(4)), [33, 164.5]);
  assert.ok(a.at(-1)[1] > 180, String(a.at(-1)[1]));
  assert.ok(Math.abs(b.at(-1)[1] - (a.at(-1)[1] - 360)) < 1e-9);
  const n = ticks(page).length;
  assert.ok(n >= 8 && n % 2 === 0, String(n));
  for (const t of ticks(page)) assert.ok(Math.abs(t.latlngs[0][1] - t.latlngs[1][1]) < 1, 'trattino corto');
  const rings = pink(page).filter(l => l.kind === 'circle').map(l => l.latlngs[1]);
  assert.equal(rings.length, 2);
  assert.ok(rings.some(x => x > 180) && rings.some(x => x < -100 && x > -180));
  assert.ok(days(page).length % 2 === 0);
});

test('la linea parte dalla nave disegnata (posizione dell\'animatore), come la scia', async () => {
  const page = startPage({ routes: routes() });
  await card(page, OTHER, { name: 'ALTRA', destination: 'US NYC', staticTs: 1 });
  await until(() => lines(page).length === 1, 'linea');
  page.get(`draw(markers.get(${OTHER}), { lat: 44.0, lon: 9.98 }, map.getZoom(), true)`);
  assert.deepEqual(Array.from(lines(page)[0].latlngs[0], x => +x.toFixed(4)), [44, 9.98]);
  assert.ok(page.get('route.stats.heads') >= 1);
});
