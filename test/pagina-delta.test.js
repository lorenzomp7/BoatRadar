// Lotto C, fase C2 (punti 21 e 66): aggiornamenti incrementali nella pagina (boatradar.html) senza browser
// (test/pagina-helpers.js). Il secondo giro chiede since= con il time della risposta precedente (ora del server, mai
// l'orologio del telefono) e boot=; un delta sposta e toglie i marker e tiene le altre navi; una completa con un altro
// boot sostituisce tutto; cambio di server, vista fallita o un'ora dall'ultima completa → completa senza since.
// Verifica nel browser vero: tools/smoke-browser.sh, sezione «traffico».
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const A = 247100001, B = 247100002, C = 247100003;
const OFF = 7 * 24 * 3600 * 1000;   // il time del server è lontano dall'ora della pagina: since non può venire dal telefono
const STATUS = { hasKey: true, connected: true, error: null, vessels: 3, compression: { negotiated: true, confirmed: true },
  limits: { movingMs: 1800000, stillMs: 21600000 } };
const ship = (mmsi, lon, now) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, 44] },
  properties: { mmsi, name: 'NAVE ' + mmsi, shipType: 70, sog: 0, cog: 0, navStat: 5, timestampExternal: now() + OFF - 1000 } });
// risposte della vista in coda (state.next: funzione(now, url) → corpo fmt=2), registrate con l'url in state.asked
function server(state) {
  return (path, now) => {
    if (path === '/status') return { body: () => ({ ...STATUS, serverTime: now() }) };
    if (path.startsWith('/locations?bbox=')) {
      state.asked.push(path);
      const make = state.queue.length > 1 ? state.queue.shift() : state.queue[0];
      return { body: () => make(now, path) };
    }
    if (path.startsWith('/vessel?')) return { body: null };
  };
}
const full = (list, boot = 'b1') => now => AL.encodeLocations({ filter: '', total: list.length, features: list.map(([m, lon]) => ship(m, lon, now)) },
  { time: now() + OFF, boot, status: STATUS });
const delta = (rows, removed, boot = 'b1', total = 3) => now => AL.encodeLocations({ filter: '', total, features: rows.map(([m, lon]) => ship(m, lon, now)) },
  { time: now() + OFF + 15000, boot, status: STATUS, full: false, removed });
const routesOf = servers => (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  for (const [base, route] of Object.entries(servers)) if (url.startsWith(base)) return route(url.slice(base.length), now);
};
const lonOf = (page, m) => page.markers().get(m).marker.latlng[1];
const sinceOf = url => new URLSearchParams(url.split('?')[1]).get('since');
async function ready(state, opts = {}) {
  const page = startPage({ routes: routesOf({ '/api': server(state) }), ...opts });
  await until(() => page.markers().size === 3, 'tre navi');
  return page;
}

test('secondo giro: since = time della risposta precedente (ora del server), boot; il delta sposta e toglie, le altre restano', async () => {
  const state = { asked: [], queue: [full([[A, 11], [B, 11.1], [C, 11.2]]), delta([[A, 11.05]], [B])] };
  const page = await ready(state);
  assert.equal(sinceOf(state.asked[0]), null, 'primo giro: completa');
  const firstTime = page.get('worldView.time');
  assert.ok(Math.abs(firstTime - (page.pageNow() + OFF)) < 5000, 'time del server');
  await page.tick();
  assert.equal(Number(sinceOf(state.asked[1])), firstTime, 'since = time della risposta, non l\'ora del telefono');
  assert.match(state.asked[1], /&fmt=2&since=\d+&boot=b1$/);
  assert.equal(lonOf(page, A), 11.05, 'marker aggiornato');
  assert.equal(page.markers().has(B), false, 'marker tolto (removed)');
  assert.equal(page.markers().has(C), true, 'la nave non cambiata resta (dallo store)');
  assert.equal(page.get('viewStats.deltas'), 1);
  assert.equal(page.get('worldShown'), 2);
  // il giro dopo: since = time del delta
  const t2 = page.get('worldView.time');
  assert.ok(t2 > firstTime, 'time del delta');
  await page.tick();
  assert.equal(Number(sinceOf(state.asked[2])), t2);
  assert.deepEqual([...page.markers().keys()].sort(), [A, C]);
});

test('risposta completa con un altro boot (server ripartito): sostituisce tutte le navi della vista', async () => {
  const state = { asked: [], queue: [full([[A, 11], [B, 11.1], [C, 11.2]]), full([[C, 11.3]], 'b2'), delta([], [], 'b2', 1)] };
  const page = await ready(state);
  await page.tick();
  assert.match(state.asked[1], /&boot=b1$/, 'chiesto con il boot di prima');
  assert.deepEqual([...page.markers().keys()], [C]);
  assert.equal(lonOf(page, C), 11.3);
  await page.tick();
  assert.match(state.asked[2], /&boot=b2$/, 'poi con il boot nuovo');
});

test('dopo un\'ora dall\'ultima completa, con un\'altra vista o con un altro filtro: completa senza since', async () => {
  const state = { asked: [], queue: [full([[A, 11], [B, 11.1], [C, 11.2]])] };
  const page = await ready(state);
  await page.tick();
  assert.ok(sinceOf(state.asked[1]));
  page.get('worldView.fullAt -= 3600000');
  await page.tick();
  assert.equal(sinceOf(state.asked[2]), null, 'un\'ora: completa');
  await page.tick();
  assert.ok(sinceOf(state.asked[3]), 'poi di nuovo i delta');
  page.setBounds({ w: 12, s: 43, e: 14, n: 45 });
  await page.tick();
  assert.equal(sinceOf(state.asked[4]), null, 'vista nuova: completa');
  page.get("setFilter(parseFilter({ types: 'cargo' }))");
  await until(() => state.asked.length === 6, 'giro dopo il filtro');
  assert.equal(sinceOf(state.asked[5]), null, 'filtro nuovo: completa');
});

test('cambio di server (VM giù → Render) e vista fallita: completa senza since', async () => {
  const VM = 'https://vm.example/api', RENDER = 'https://render.example/api';
  const vm = { asked: [], queue: [full([[A, 11], [B, 11.1], [C, 11.2]])] }, render = { asked: [], queue: [full([[A, 11], [B, 11.1], [C, 11.2]], 'r1')] };
  let vmDown = false;
  const vmRoute = server(vm), renderRoute = server(render);
  const page = startPage({ config: { BOATRADAR_APIS: [{ url: VM, name: 'VM Oracle' }, { url: RENDER, name: 'Render', sleeps: true }] },
    routes: routesOf({ [VM]: (p, now) => (vmDown && p.startsWith('/locations?bbox=') ? { fail: true } : vmRoute(p, now)), [RENDER]: renderRoute }) });
  await until(() => page.markers().size === 3, 'tre navi');
  await page.tick();
  assert.ok(sinceOf(vm.asked[1]), 'sulla VM: delta');
  vmDown = true;
  await page.tick();
  assert.equal(page.get('worldView'), null, 'vista fallita: niente store');
  await page.waitStatus(/server di riserva \(Render\)$/);
  assert.equal(sinceOf(render.asked[0]), null, 'primo giro su Render: completa');
  assert.ok(page.markers().has(A));
  await page.tick();
  assert.match(render.asked[1], /&since=\d+&boot=r1$/, 'poi i delta di Render');
  await sleep(10);
});

test('revisione 3: delta che non corrisponde alla vista tenuta (altro boot) = vista non riuscita: nessun marker tolto, completa al giro dopo', async () => {
  const state = { asked: [], queue: [full([[A, 11], [B, 11.1], [C, 11.2]]), delta([[A, 11.05]], [B], 'altro'), full([[A, 11], [B, 11.1], [C, 11.2]])] };
  const page = await ready(state);
  await page.tick();
  assert.match(state.asked[1], /&since=\d+&boot=b1$/);
  assert.deepEqual([...page.markers().keys()].sort(), [A, B, C], 'nessun marker tolto');
  assert.equal(page.get('worldView'), null, 'niente store');
  assert.equal(page.get('viewStats.deltas'), 0, 'delta non applicato');
  await page.tick();
  assert.equal(sinceOf(state.asked[2]), null, 'giro dopo: completa');
  assert.deepEqual([...page.markers().keys()].sort(), [A, B, C]);
});
