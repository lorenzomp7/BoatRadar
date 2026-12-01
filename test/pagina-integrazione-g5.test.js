// Gruppo 5, integrazione dei lotti (boatradar.html senza browser, test/pagina-helpers.js con EventSource finto): punti di
// contatto rimandati dai lotti. A + B: niente diretta col risparmio dati (streamWanted), accendendolo si chiude e la riga di
// stato lo dice, spegnendolo si riapre solo a fine del primo giro, «Aggiorna quest'area» non la riapre; un evento della
// diretta ricalcola le pile (requestStacks) e chiude l'annuncio della mappa in attesa (mapLiveRound). B + C: «Intorno» con
// le unità scelte (unitFmt), riscritto all'evento boatradar:unita, distanze delle vicine sotto 1 unità in metri. A + C: un
// evento della diretta aggiorna le vicine della scheda aperta.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start({ eventSource: true, ...opts }); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const SAVER = 'boatradar:risparmio', UNITS = 'boatradar:unita';
const SHIP = 247123450, OTHER = 247123451;
const feat = (mmsi, lon, lat, ts, props = {}) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, name: 'NAVE ' + mmsi, shipType: 70, sog: 10, cog: 90, heading: 90, navStat: 0, timestampExternal: ts, ...props } });
// vista fmt=2 con status.stream: la prima completa, poi delta (since=) vuoti
function routes(world = now => [feat(SHIP, 11, 44, now() - 20000), feat(OTHER, 11.01, 44.01, now() - 20000)]) {
  return (url, now) => {
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?') || url.startsWith('/api/track?')) return undefined;
    if (url.startsWith('/api/locations?')) {
      const q = new URL(url, 'http://x').searchParams, delta = q.has('since');
      const status = { hasKey: true, connected: true, vessels: 2, stream: true };
      return { body: () => AL.encodeLocations({ filter: '', total: 2, features: delta ? [] : world(now) },
        { time: now(), boot: 'b1', status, full: !delta, since: delta ? Number(q.get('since')) : undefined, removed: delta ? [] : undefined }) };
    }
  };
}
const deltaBody = (page, features, extra = {}) => AL.encodeLocations({ filter: '', total: 2, features },
  { time: page.pageNow(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 2, stream: true }, full: false, since: page.pageNow() - 5000, ...extra });
const toggleSaver = (page, on) => { page.el('saver').checked = on; page.dispatch('saver', 'change'); };
const views = page => page.requests.filter(r => r.url.startsWith('/api/locations?bbox'));

test('A + B: nessun EventSource col risparmio dati, neanche dopo «Aggiorna quest\'area»; la riga di stato lo dice', async () => {
  const page = startPage({ routes: routes(), local: { [SAVER]: '1' } });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  assert.equal(page.get('worldView.format'), 2);
  assert.equal(page.get('liveOffer.get(worldView.server)'), true, 'il server offre la diretta');
  assert.equal(page.get('streamWanted()'), false);
  assert.equal(page.sources.length, 0, 'nessun EventSource');
  assert.match(page.status(), / · risparmio dati: aggiorna a mano$/);
  assert.doesNotMatch(page.status(), /in diretta/);
  // «Aggiorna quest'area»: un giro, ancora nessuna diretta
  const n = views(page).length;
  page.fireEl('notice', 'click', { target: { closest: () => ({ dataset: { notice: 'refresh-area' } }) } });
  await until(() => views(page).length > n && views(page).at(-1).outcome === 200, 'giro di «Aggiorna quest\'area»');
  await sleep(30);
  assert.equal(page.sources.length, 0, 'nessun EventSource dopo il tocco');
  assert.equal(page.get('live.state'), 'off');
});

test('A + B: accendendo il risparmio la diretta si chiude e la riga di stato cambia; spegnendolo si riapre solo a fine del primo giro', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.sources.length === 1, 'diretta aperta');
  const src = page.sources[0];
  src.emit('ping', { time: page.pageNow(), status: { stream: true } });
  assert.equal(page.get('live.state'), 'on');
  await page.tick();
  assert.match(page.status(), / · in diretta$/);
  toggleSaver(page, true);
  assert.equal(src.closed, true, 'EventSource chiuso');
  assert.equal(page.get('live.state'), 'off');
  assert.equal(page.get('live.es'), null);
  assert.doesNotMatch(page.status(), /in diretta/, 'riga di stato senza un giro: ' + page.status());
  assert.match(page.status(), / · risparmio dati: aggiorna a mano$/);
  // spento: niente diretta prima della fine del giro che parte subito
  const n = views(page).length;
  toggleSaver(page, false);
  assert.equal(page.sources.length, 1, 'non riaperta subito');
  assert.doesNotMatch(page.status(), /risparmio dati/);
  await until(() => page.sources.length === 2, 'riaperta a fine giro');
  const r = views(page).slice(n);
  assert.equal(r.length, 1, 'un giro');
  assert.match(r[0].url, /&since=\d+/);
  assert.ok(page.sources[1].url.includes(`&since=${page.get('worldView.time')}&`), 'since della vista appena chiesta');
});

test('A + B: un evento della diretta ricalcola le pile e chiude l\'annuncio della mappa in attesa', async () => {
  const page = startPage({ routes: routes(), zoom: 10 });
  await until(() => page.sources.length === 1 && !page.get('stacks.timer'), 'diretta aperta');
  assert.equal(page.get('stacks.items.length'), 0);
  const src = page.sources[0], runs = page.get('stacks.stats.runs'), n = page.requests.length;
  // tre navi nuove nello stesso punto di SHIP: una pila di 4
  const ts = page.pageNow() - 1000;
  src.emit('delta', deltaBody(page, [1, 2, 3].map(i => feat(SHIP + 10 + i, 11, 44, ts))));
  await until(() => page.get('stacks.stats.runs') > runs && !page.get('stacks.timer'), 'pile ricalcolate');
  assert.equal(page.requests.length, n, 'nessuna richiesta');
  const items = page.get('stacks.items');
  assert.equal(items.length, 1);
  assert.equal(items[0].n, 4);
  // annuncio della mappa che aspettava le navi: la diretta è della vista di adesso e la copre → detto con il conteggio
  page.get('mapKeys.words = "Mappa spostata di 1 km a nord"; mapKeys.waitRound = true');
  src.emit('delta', deltaBody(page, []));
  assert.equal(page.get('mapKeys.waitRound'), false);
  await until(() => /Mappa spostata di 1 km a nord · \d+ navi in vista/.test(page.el('map-live').textContent), 'annuncio');
  // mappa uscita dalla vista chiesta: l'annuncio aspetta il giro, non l'evento della diretta (navi della vista vecchia)
  page.get('mapKeys.words = "Mappa spostata di 300 km a est"; mapKeys.waitRound = true');
  page.setBounds({ w: 30, s: 30, e: 32, n: 32 });
  src.emit('delta', deltaBody(page, []));
  assert.equal(page.get('mapKeys.waitRound'), true);
});

test('B + C: «Intorno» con le unità scelte; evento boatradar:unita → riscritto; vicine sotto 1 unità in metri o piedi', async () => {
  const NM = 1 / 60, cos = Math.cos(44 * Math.PI / 180);
  const world = now => [feat(SHIP, 11, 44, now() - 1000, { heading: 0 }),
    feat(OTHER, 11 + NM / cos, 44, now() - 1000, { name: 'EST', sog: 0, navStat: 5 }),   // 1 NM a est
    feat(OTHER + 1, 11, 44 + 0.25 * NM, now() - 1000, { name: 'NORD', sog: 0, navStat: 5 })];   // 464 m a nord
  const page = startPage({ routes: routes(world), eventSource: false, local: { [UNITS]: JSON.stringify({ v: 1, speed: 'kmh', dist: 'km', coord: 'dec' }) } });
  await until(() => page.markers().size === 3, 'navi');
  page.get(`select(${SHIP})`);
  await until(() => /EST/.test(page.el('near-list').innerHTML), 'vicine');
  assert.equal(page.get('aroundFmt().dist(1852)'), '1,9 km', 'unitFmt di B');
  assert.match(page.el('near-title').innerHTML, /Navi vicine \(entro 9,3 km\)/);
  assert.match(page.el('near-list').innerHTML, /464 m · /);
  assert.match(page.el('near-list').innerHTML, /1,9 km · /);
  // miglia nautiche senza passare da render(): solo l'evento
  page.get('unitPrefs = parseUnits(JSON.stringify({ v: 1, speed: "kn", dist: "nm", coord: "dec" }))');
  page.get('document.dispatchEvent(new Event("boatradar:unita"))');
  assert.match(page.el('near-title').innerHTML, /Navi vicine \(entro 5 NM\)/);
  assert.match(page.el('near-list').innerHTML, /464 m · /);
  assert.match(page.el('near-list').innerHTML, /1,0 NM · /);
  // miglia terrestri dalla legenda: piedi sotto 1 mi
  page.el('un-dist-mi').checked = true;
  page.fireEl('units-box', 'change', { target: page.el('un-dist-mi') });
  assert.match(page.el('near-title').innerHTML, /Navi vicine \(entro 5,8 mi\)/);
  assert.match(page.el('near-list').innerHTML, /1\.521 ft · /);
  assert.match(page.el('near-list').innerHTML, /1,2 mi · /);
});

test('A + C: un evento della diretta aggiorna le vicine della scheda aperta', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.sources.length === 1, 'diretta aperta');
  page.get(`select(${SHIP})`);
  await until(() => /NAVE 247123451/.test(page.el('near-list').innerHTML), 'vicina');
  const src = page.sources[0], n = page.requests.length;
  // la vicina si allontana oltre 5 NM, una nuova arriva a 1 NM
  src.emit('delta', deltaBody(page, [feat(OTHER, 11.5, 44.5, page.pageNow() - 1000), feat(OTHER + 5, 11, 44 + 1 / 60, page.pageNow() - 1000)]));
  assert.doesNotMatch(page.el('near-list').innerHTML, /NAVE 247123451/);
  assert.match(page.el('near-list').innerHTML, /NAVE 247123456/);
  assert.equal(page.requests.filter((r, i) => i >= n && !/open-meteo|naturalearth/.test(r.url)).length, 0, 'nessuna richiesta di navi');
});
