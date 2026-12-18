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

// --- Punto 51: meteo e onde (Open-Meteo, dal browser, solo a scheda aperta e visibile) ------------------------------------
// vento = 10 + latitudine del centro della cella chiesta: risposte di celle diverse si riconoscono
const WX_SHIPS = [[247400001, 44.1, 8.35], [247400002, 43.6, 9.6], [247400003, 43.2, 9.9], [247400004, 42.7, 10.6], [247400005, 42.2, 11.1]];
const wxRoutes = (opts = {}) => (url, now) => {
  const lat = Number(/latitude=([-\d.]+)/.exec(url)?.[1]);
  if (url.startsWith('https://api.open-meteo.com/v1/forecast?')) return opts.fail ? { fail: true } : { delay: opts.delay?.(lat) || 0,
    body: { current: { temperature_2m: 14.6, weather_code: 2, wind_speed_10m: 10 + lat, wind_direction_10m: 315, wind_gusts_10m: 30, visibility: 24140 },
      daily: { time: ['2026-12-01'], sunrise: ['2026-12-01T06:42'], sunset: ['2026-12-01T16:05'] } } };
  if (url.startsWith('https://marine-api.open-meteo.com/v1/marine?')) return opts.fail ? { status: 400 } : { delay: opts.delay?.(lat) || 0,
    body: { current: { wave_height: 1.24, wave_direction: 272, wave_period: 6.1, swell_wave_height: 0.8, sea_surface_temperature: 17.6 } } };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: WX_SHIPS.length, features: WX_SHIPS.map(([mmsi, lat, lon]) =>
    ship(mmsi, lat, lon, { name: 'N' + mmsi, shipType: 70, sog: 10, cog: 90, navStat: 0, timestampExternal: now() - 1000 })) }) };
  return seaRoutes()(url, now);
};
const wxRequests = page => page.requests.filter(r => r.url.includes('open-meteo.com'));
const withShips = async page => { await until(() => page.markers().size === WX_SHIPS.length, 'navi'); return page; };

test('punto 51: la scheda di una nave in mare mostra onde e vento, chiesti per il centro della cella dopo 600 ms', async () => {
  const page = await withShips(startPage({ routes: wxRoutes() }));
  await page.tick();
  assert.equal(wxRequests(page).length, 0, 'nessuna richiesta senza scheda aperta');
  page.get('select(247400001)');
  assert.match(page.el('wx').innerHTML, /class="sk"/, 'barre grigie mentre arriva');
  await until(() => /Onde/.test(page.el('wx').innerHTML), 'meteo');
  const html = page.el('wx').innerHTML;
  assert.match(html, /Vento 54,1 kn da NO, raffiche 30,0 kn/);
  assert.match(html, /Onde 1,2 m da O, periodo 6 s/);
  assert.match(html, /Alba 07:42 · tramonto 17:05 \(ora a bordo\)/);
  assert.match(html, /<a href="https:\/\/open-meteo\.com\/" target="_blank" rel="noopener">Open-Meteo\.com<\/a> \(CC BY 4\.0\)/);
  const reqs = wxRequests(page);
  assert.equal(reqs.length, 2);
  for (const r of reqs) assert.match(r.url, /latitude=44\.125&longitude=8\.375&/, 'centro della cella, non la posizione');
  assert.ok(reqs.every(r => r.at - page.get('around.wxAt') >= 550), 'dopo 600 ms di quiete (clock della pagina corretto: qualche ms di scarto)');
  assert.match(reqs.find(r => r.url.includes('/forecast?')).url, /wind_speed_unit=kn/);
  assert.match(reqs.find(r => r.url.includes('/marine?')).url, /cell_selection=sea/);
});

test('punto 51: una seconda apertura (stessa cella entro 30 min) è servita dalla cache; un giro non richiede', async () => {
  const page = await withShips(startPage({ routes: wxRoutes() }));
  page.get('select(247400001)');
  await until(() => /Onde/.test(page.el('wx').innerHTML), 'meteo');
  await page.tick();
  page.get('closePanel()');
  page.get('select(247400001)');
  await sleep(150);   // oltre i 600 ms della pagina
  assert.match(page.el('wx').innerHTML, /Onde/, 'subito, dalla cache');
  assert.equal(wxRequests(page).length, 2);
});

test('punto 51: scelta rapida di 5 navi → al più due richieste, per l\'ultima', async () => {
  const page = await withShips(startPage({ routes: wxRoutes() }));
  for (const [mmsi] of WX_SHIPS) page.get(`select(${mmsi})`);
  await until(() => /Onde/.test(page.el('wx').innerHTML), 'meteo');
  await sleep(150);
  const reqs = wxRequests(page);
  assert.equal(reqs.length, 2);
  assert.ok(reqs.every(r => r.url.includes('latitude=42.125&longitude=11.125')), reqs.map(r => r.url).join(' '));
});

test('punto 51: scheda del browser nascosta → nessuna richiesta; tornando visibile sì', async () => {
  const page = await withShips(startPage({ routes: wxRoutes() }));
  page.setHidden(true);
  page.get('select(247400001)');
  await sleep(150);
  assert.equal(wxRequests(page).length, 0);
  page.setHidden(false);
  await until(() => /Onde/.test(page.el('wx').innerHTML), 'meteo dopo il ritorno');
});

test('punto 51: errore → «Meteo non disponibile ora.» e nessun nuovo tentativo nella stessa cella per 5 min', async () => {
  const page = await withShips(startPage({ routes: wxRoutes({ fail: true }) }));
  page.get('select(247400001)');
  await until(() => /Meteo non disponibile ora\./.test(page.el('wx').innerHTML), 'errore');
  await page.tick();
  await sleep(150);
  assert.equal(wxRequests(page).length, 2);
});

test('punto 51: risposta vecchia ignorata (nave cambiata mentre arrivava)', async () => {
  // la prima cella (44,125) risponde dopo 300 ms veri, le altre subito
  const page = await withShips(startPage({ routes: wxRoutes({ delay: lat => (lat > 44 ? 300 : 0) }) }));
  page.get('select(247400001)');
  await until(() => wxRequests(page).length === 2, 'richieste della prima');
  page.get('select(247400002)');
  await until(() => /Onde/.test(page.el('wx').innerHTML), 'meteo della seconda');
  assert.match(page.el('wx').innerHTML, /Vento 53,6 kn/);
  await sleep(400);
  assert.match(page.el('wx').innerHTML, /Vento 53,6 kn/, 'la risposta della prima non la sostituisce');
  assert.ok(wxRequests(page).slice(0, 2).every(r => r.outcome === 'annullata'));
});

test('punto 57: marker senza scia (track mancante o vuota, come le navi finte dello smoke) → nessuna eccezione', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  page.get(`(markers.set(999000001, { marker: markers.get(${MAIN}).marker, props: { mmsi: 999000001 } }),
    markers.set(999000002, { marker: markers.get(${MAIN}).marker, props: { mmsi: 999000002 }, track: [] }), true)`);
  page.get('render(selected)');
  assert.deepEqual(nearRows(page), [247200003, 247200002, 247200004]);
  page.get(`select(999000001)`);
  assert.match(page.el('near-list').innerHTML, /Posizione della nave non nota/);
});

test('revisione 2: clic su una vicina → scheda della vicina con il focus sul suo titolo (il pulsante premuto non c\'è più)', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  const target = { closest: sel => (sel.includes('data-near') ? { dataset: { near: '247200002' } } : null) };
  page.fireEl('content', 'click', { target });
  assert.equal(page.get('selected'), 247200002);
  const a = page.document.activeElement;
  assert.equal(a?.id, '#panel-head h2');
  assert.equal(a.tabIndex, -1);
});

test('revisione 3: vicine con i filtri di adesso, con il campione del server e senza zona caricata', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  const note = () => page.el('near-note').innerHTML, list = () => page.el('near-list').innerHTML;
  assert.doesNotMatch(note(), /filtri|campione/);
  // filtro: solo petroliere (EST); la nave scelta resta
  page.get("setFilter(parseFilter({ types: 'tanker' }))");
  await until(() => !page.markers().has(247200003) && page.markers().has(247200002), 'solo la petroliera (e la scelta)');
  page.get('render(selected)');
  assert.deepEqual(nearRows(page), [247200002]);
  assert.match(note(), /con i filtri di adesso/);
  page.get('setFilter(null)');
  await until(() => page.markers().has(247200003), 'di nuovo tutte');
  // campione del server per il filtro di adesso
  page.get('(worldTotal = 900, worldShown = 50, worldKey = activeFilterKey(), render(selected))');
  assert.match(note(), /campione.*avvicina la mappa/);
  page.get('(worldTotal = worldShown = 0, render(selected))');
  // nessuna zona caricata (vista non chiesta: nessun tipo acceso, solo le mie navi): niente elenco
  page.get('(lastAsked = null, render(selected))');
  assert.doesNotMatch(list(), /data-near/);
  assert.match(list(), /nessuna zona caricata/i);
});

test('revisione 10: il nome AIS delle vicine passa da esc()', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  page.get(`(meta.set(247200003, { ...meta.get(247200003), name: '<script>x</script><img src=x onerror=1>' }), render(selected))`);
  const html = page.el('near-list').innerHTML;
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
});

test('revisione 5: esito parziale in cache solo 5 min; dopo un 429 nessuna richiesta a Open-Meteo per 10 min', async () => {
  let marine429 = true;
  const base = wxRoutes();
  const page = await withShips(startPage({ routes: (url, now) => (url.startsWith('https://marine-api.open-meteo.com/') && marine429
    ? { status: 429 } : base(url, now)) }));
  page.get('select(247400001)');
  await until(() => /Vento/.test(page.el('wx').innerHTML), 'vento senza onde');
  assert.doesNotMatch(page.el('wx').innerHTML, /Onde/);
  assert.equal(page.get(`wxCache.get(wxCell(44.1, 8.35).key).partial`), true);
  assert.equal(page.get('wxFresh({ at: clock.now() - 6 * 60000, partial: true })'), false, 'parziale: scade dopo 5 min');
  assert.equal(page.get('wxFresh({ at: clock.now() - 6 * 60000 })'), true, 'completo: 30 min');
  assert.ok(page.get('wxPauseUntil') > page.get('clock.now()') + 9 * 60000, 'pausa di 10 min');
  // altra nave, altra cella: nessuna richiesta durante la pausa
  marine429 = false;
  const n = wxRequests(page).length;
  page.get('select(247400002)');
  await sleep(150);
  assert.equal(wxRequests(page).length, n);
  assert.match(page.el('wx').innerHTML, /Meteo non disponibile ora/);
  // finita la pausa si richiede
  page.get('wxPauseUntil = 0');
  page.get('render(selected)');
  await until(() => /Onde/.test(page.el('wx').innerHTML), 'meteo dopo la pausa');
});

// Voce 29: incrocio fra la nave della scheda e una vicina (stessa cpa() di «Vicino a me»)
test('voce 29: la vicina in rotta d\'incrocio ha «incrocio a …» nella riga; quella che si allontana resta invariata', async () => {
  shift = 0;
  const page = startPage({ routes });
  await opened(page);
  const html = page.el('near-list').innerHTML;
  const row = mmsi => html.split('<li>').find(x => x.includes(`data-near="${mmsi}"`)) || '';
  assert.match(row(247200003), /NORDOVEST<\/b><small>[^<]* · a sinistra 45° · incrocio a (dritta|sinistra) \d+°, a [\d,]+ (NM|m) tra \d+ min<\/small>/);
  assert.doesNotMatch(row(247200004), /incrocio/, 'SUD si allontana: riga come prima');
  assert.match(row(247200004), /a poppa<\/small>/);
});
