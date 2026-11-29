// Lotto C, fase C1 (punti 21 e 56): traffico della pagina (boatradar.html) senza browser (test/pagina-helpers.js).
// Vista con fmt=2; con un server nuovo (stato nella risposta, X-Server-Time) /status solo al primo giro, con un server
// vecchio (GeoJSON) a ogni giro; uno spostamento dentro il riquadro chiesto non fa richieste, uno fuori sì, come
// l'avvicinarsi su una risposta con campione; un giro periodico durante un giro in corso salta; la vista di un giro
// superato si annulla senza contare come errore del server (punto 86); a scheda nascosta nessuna richiesta, tornata
// visibile un giro subito; un filtro che il server non applica non si manda più. Verifica nel browser vero:
// tools/smoke-browser.sh, sezione «traffico».
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const A = 247123450;
const feature = (mmsi, now) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [11, 44] },
  properties: { mmsi, name: 'NAVE ' + mmsi, shipType: 80, sog: 5, cog: 90, navStat: 0, timestampExternal: now() - 1000 } });
const STATUS = { hasKey: true, connected: true, error: null, vessels: 3, compression: { negotiated: true, confirmed: true },
  limits: { movingMs: 1800000, stillMs: 21600000 } };
// server nuovo: fmt=2 con lo stato e X-Server-Time; total, filter e ritardo regolabili da state
function newServer(state = {}) {
  return (path, now) => {
    if (path === '/status') return { body: () => ({ ...STATUS, serverTime: now() }) };
    if (path.startsWith('/locations?bbox=')) {
      const fmt2 = /[?&]fmt=2(&|$)/.test(path);
      const fc = () => ({ type: 'FeatureCollection', filter: typeof state.filter === 'function' ? state.filter(path) : state.filter ?? (new URLSearchParams(path.split('?')[1]).get('types') ? 'types=' + new URLSearchParams(path.split('?')[1]).get('types') : ''),
        total: state.total ?? 1, features: [feature(A, now)] });
      return { delay: state.delay?.() || 0, headers: { 'X-Server-Time': n => n() + (state.shift || 0) },
        body: () => (fmt2 ? AL.encodeLocations(fc(), { time: now(), boot: state.boot ?? 'b', status: STATUS }) : fc()) };
    }
    if (path.startsWith('/locations?include=')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature(A, now)] }) };
    if (path.startsWith('/vessel?')) return { body: null };
  };
}
// server vecchio: GeoJSON senza stato né intestazioni
const oldServer = () => (path, now) => {
  if (path === '/status') return { body: () => ({ ...STATUS, serverTime: now() }) };
  if (path.startsWith('/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature(A, now)] }) };
};
const routesOf = servers => (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  for (const [base, route] of Object.entries(servers)) if (url.startsWith(base)) return route(url.slice(base.length), now);
};
const views = (page, base = '/api') => page.requests.filter(r => r.url.startsWith(base + '/locations?bbox='));
const statuses = (page, base = '/api') => page.requests.filter(r => r.url === base + '/status');
async function ready(opts) {
  const page = startPage(opts);
  await until(() => page.markers().has(A) && /in mappa/.test(page.status()), 'nave in mappa');
  return page;
}
const move = page => { page.map.fire('movestart'); page.map.fire('moveend'); };

test('server nuovo: vista con fmt=2, /status solo al primo giro, orologio da X-Server-Time, stato della risposta', async () => {
  const SHIFT = 10 * 60000;   // X-Server-Time 10 min avanti (/status no): l'orologio della pagina lo segue
  const page = await ready({ routes: routesOf({ '/api': newServer({ shift: SHIFT }) }) });
  assert.match(views(page)[0].url, /^\/api\/locations\?bbox=[-\d.,]+&fmt=2$/);
  assert.equal(statuses(page).length, 1, 'primo giro: /status (orologio pronto, server non ancora noto)');
  for (let i = 0; i < 3; i++) await page.tick();
  assert.equal(views(page).length, 4);
  assert.equal(statuses(page).length, 1, 'giri dopo: lo stato arriva con la vista');
  assert.equal(page.get('viewStats.statusSkipped'), 3);
  const off = page.get('clock.now()') - page.pageNow();
  assert.ok(Math.abs(off - SHIFT) < 2000, `orologio da X-Server-Time: ${off} ms invece di ${SHIFT}`);
  assert.match(page.status(), / · 3 nel mondo$/, 'riga di stato dallo stato della risposta');
  assert.deepEqual(JSON.parse(page.get('JSON.stringify(serverLimits)')), STATUS.limits);
});

test('server vecchio (GeoJSON senza stato): /status a ogni giro, navi come prima', async () => {
  const page = await ready({ routes: routesOf({ '/api': oldServer() }) });
  await page.tick(); await page.tick();
  assert.equal(views(page).length, 3);
  assert.equal(statuses(page).length, 3);
  assert.match(page.status(), / · 3 nel mondo$/);
});

test('punto 56: spostamento dentro il riquadro chiesto → nessuna richiesta; fuori → una; il giro periodico chiede lo stesso riquadro', async () => {
  const bounds = { w: 10, s: 43, e: 12, n: 45 };
  const page = await ready({ bounds, routes: routesOf({ '/api': newServer() }) });
  const first = views(page)[0].url;
  page.setBounds({ w: 10.5, s: 43.5, e: 11.5, n: 44.5 });
  move(page);
  await sleep(60);   // 600 ms della pagina, oltre i 300 ms del giro dopo uno spostamento
  assert.equal(views(page).length, 1, 'dentro: nessuna richiesta');
  assert.equal(page.get('viewStats.skipped'), 1);
  await page.tick();
  assert.equal(views(page).at(-1).url.split('&since=')[0], first, 'giro periodico: stesso riquadro (stessa voce della cache)');
  assert.match(views(page).at(-1).url, /&fmt=2&since=\d+&boot=b$/, 'e dalla fase C2 solo i cambi');
  page.setBounds({ w: 11, s: 43.5, e: 12.5, n: 44.5 });
  move(page);
  await until(() => views(page).length === 3, 'fuori: una richiesta');
  assert.match(views(page).at(-1).url, /bbox=11\.000,43\.500,12\.500,44\.500&fmt=2$/);
  await sleep(60);
  assert.equal(views(page).length, 3, 'una sola');
});

test('punto 56: avvicinarsi su una risposta con campione → una richiesta; senza campione no; zoom 13 → dim=1', async () => {
  const state = { total: 50 };   // 1 nave su 50: campione
  const page = await ready({ zoom: 8, routes: routesOf({ '/api': newServer(state) }) });
  page.setZoom(9);
  page.setBounds({ w: 10.5, s: 43.5, e: 11.5, n: 44.5 });
  move(page);
  await until(() => views(page).length === 2, 'campione: una richiesta');
  state.total = 1;
  await page.tick();
  page.setZoom(10);
  page.setBounds({ w: 10.6, s: 43.6, e: 11.4, n: 44.4 });
  move(page);
  await sleep(60);
  assert.equal(views(page).length, 3, 'un livello più vicino su una risposta completa: nessuna richiesta');
  page.setZoom(13);
  move(page);
  await until(() => views(page).length === 4, 'zoom 13: dim=1');
  assert.match(views(page).at(-1).url, /&dim=1&fmt=2$/);
});

test('giro periodico durante un giro in corso → saltato', async () => {
  let slow = false;
  const page = await ready({ routes: routesOf({ '/api': newServer({ delay: () => (slow ? 150 : 0) }) }) });
  slow = true;
  const running = page.tick();
  await sleep(10);
  page.get('periodicTick()');
  page.get('periodicTick()');
  await running;
  assert.equal(page.get('viewStats.busy'), 2);
  assert.equal(views(page).length, 2, 'una vista sola per il giro in corso');
  page.get('periodicTick()');
  await until(() => views(page).length === 3, 'a giro finito il periodico parte');
});

test('vista di un giro superato annullata: non conta come errore della VM (punto 86), nessun passaggio a Render', async () => {
  const VM = 'https://vm.example/api', RENDER = 'https://render.example/api';
  let slow = false;
  const page = await ready({ config: { BOATRADAR_APIS: [{ url: VM, name: 'VM Oracle' }, { url: RENDER, name: 'Render', sleeps: true }] },
    routes: routesOf({ [VM]: newServer({ delay: () => (slow ? 400 : 0) }), [RENDER]: newServer() }) });
  const n0 = views(page, VM).length;   // la vista del primo giro
  slow = true;
  const rounds = [page.tick()];
  for (let i = 0; i < 3; i++) { await sleep(20); rounds.push(page.tick()); }
  slow = false;
  rounds.push(page.tick());
  await Promise.all(rounds);
  const vm = views(page, VM).slice(n0);
  // giri 1-3: vista partita e annullata dal giro dopo; giro 4 superato dal 5 prima di partire: nessuna richiesta
  assert.deepEqual(vm.map(r => r.outcome), ['annullata', 'annullata', 'annullata', 200]);
  assert.equal(page.get('viewStats.aborted'), 3);
  assert.equal(views(page, RENDER).length, 0, 'mai a Render');
  assert.equal(page.get('backends.current().url'), VM);
  assert.equal(page.retryTimers.size, 0, 'nessun tentativo programmato come dopo un errore');
  assert.doesNotMatch(page.status(), /riserva|riprovo|Errore/);
});

test('Render in avvio: la vista lunga non si annulla con un giro nuovo', async () => {
  const RENDER = 'https://render.example/api';
  let wakeUp = false;
  const render = newServer({ delay: () => (wakeUp ? 0 : 300) });
  const page = startPage({ config: { BOATRADAR_APIS: [{ url: RENDER, name: 'Render', sleeps: true }] },
    routes: routesOf({ [RENDER]: (path, now) => (!wakeUp && path.startsWith('/locations?bbox=') && !page.get('backends.waking()')
      ? { status: 503 } : render(path, now)) }) });
  await until(() => page.get('backends.waking()') && page.get('wakeView'), 'vista lunga a Render in avvio', 3000);
  const long = views(page, RENDER).at(-1);
  await page.tick();   // un giro nuovo durante l'attesa: non apre un'altra vista e non annulla quella lunga
  assert.notEqual(long.outcome, 'annullata');
  wakeUp = true;
  await until(() => long.outcome === 200, 'la vista lunga arriva', 3000);
  await until(() => page.markers().has(A), 'navi di Render', 3000);
});

test('scheda nascosta: nessuna richiesta (anche sul server principale); tornata visibile: un giro subito', async () => {
  const page = await ready({ routes: routesOf({ '/api': newServer() }) });
  const n = page.requests.length;
  page.setHidden(true);
  await page.tick(); await page.tick();
  page.get('periodicTick()');
  await sleep(20);
  assert.equal(page.requests.length, n, 'nascosta: niente vista, /status, include= né Baltico');
  page.setHidden(false);
  await until(() => views(page).length === 2, 'visibile: un giro subito', 1000);
});

test('filtro non accettato dal server (filter della risposta diverso): le viste seguenti senza filtro, filtro solo nella pagina', async () => {
  const state = { filter: '' };   // un server che non conosce il filtro: nessun filtro applicato
  const page = await ready({ local: { 'boatradar:filtri': 'types=tanker' }, routes: routesOf({ '/api': newServer(state) }) });
  assert.match(views(page)[0].url, /&types=tanker&fmt=2$/);
  await page.tick();
  assert.match(views(page).at(-1).url, /^\/api\/locations\?bbox=[-\d.,]+&fmt=2$/, 'senza types');
  assert.ok(page.markers().has(A), 'la petroliera passa il filtro della pagina');
  // un filtro diverso si prova di nuovo
  page.get("setFilter(parseFilter({ types: 'cargo' }))");
  await until(() => views(page).at(-1).url.endsWith('&types=cargo&fmt=2'), 'filtro nuovo mandato');
  assert.equal(page.markers().has(A), false, 'la petroliera non passa cargo');
});

test('revisione 6: filtro accettato solo in parte → si manda la parte accettata; boot nuovo (server aggiornato) → di nuovo tutto', async () => {
  // server che conosce types ma non seen: applica e rimanda solo types
  const types = path => { const t = new URLSearchParams(path.split('?')[1]).get('types'); return t ? 'types=' + t : ''; };
  const state = { filter: types, boot: 'v1' };
  const page = await ready({ local: { 'boatradar:filtri': 'types=tanker&seen=60' }, routes: routesOf({ '/api': newServer(state) }) });
  assert.match(views(page)[0].url, /&types=tanker&seen=60&fmt=2$/);
  await page.tick();
  assert.match(views(page).at(-1).url, /&types=tanker&fmt=2$/, 'la parte accettata (types) resta nella vista');
  await page.tick();
  assert.match(views(page).at(-1).url, /&types=tanker&fmt=2(&|$)/, 'e ci resta');
  // il server si aggiorna (boot nuovo) e ora conosce anche seen
  state.boot = 'v2';
  state.filter = path => { const q = new URLSearchParams(path.split('?')[1]); return AL.filterKey(AL.parseFilter({ types: q.get('types'), seen: q.get('seen') })); };
  await page.tick();   // risposta con il boot nuovo: filterRejected azzerato
  await page.tick();
  assert.match(views(page).at(-1).url, /&types=tanker&seen=60&fmt=2$/, 'boot nuovo: di nuovo il filtro intero');
});
