// Gruppo 5, lotto A, punto 54: diretta nella pagina (boatradar.html senza browser, test/pagina-helpers.js con EventSource finto).
// Si apre dopo una vista fmt=2 completa con status.stream; i delta muovono le navi senza richieste; i giri non chiedono la
// vista; errore, silenzio, scheda nascosta, sampled → si torna al polling con since=; mai da Render, senza status.stream o con
// un campione; ritardo della riproduzione da 15 a 7 s senza salti indietro.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start({ eventSource: true, manualTime: T0, raf: false, ...opts }); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 1, 12, 0), SHIP = 247123450, OTHER = 247123451;
const feat = (mmsi, lon, lat, ts) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, name: 'NAVE ' + mmsi, shipType: 70, sog: 10, cog: 90, navStat: 0, timestampExternal: ts } });
function routes({ stream = true, sampled = false } = {}) {
  return (url, now) => {
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?') || url.startsWith('/api/track?')) return undefined;
    if (url.startsWith('/api/locations?')) {
      const q = new URL(url, 'http://x').searchParams, delta = q.has('since');
      const status = { hasKey: true, connected: true, vessels: 2, ...(stream && { stream: true }) };
      return { body: () => AL.encodeLocations({ filter: '', total: sampled ? 9000 : 2,
        features: delta ? [] : [feat(SHIP, 11, 44, now() - 20000), feat(OTHER, 11.01, 44.01, now() - 20000)] },
      { time: now(), boot: 'b1', status, full: !delta, since: delta ? Number(q.get('since')) : undefined, removed: delta ? [] : undefined }) };
    }
  };
}
const viewReqs = page => page.requests.filter(r => r.url.startsWith('/api/locations?bbox'));
const deltaBody = (page, features, extra = {}) => AL.encodeLocations({ filter: '', total: 2, features },
  { time: page.pageNow(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 2, stream: true }, full: false, since: page.pageNow() - 5000, ...extra });
async function ready(opts) {
  const page = startPage(opts);
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  return page;
}

test('diretta: dopo la prima vista con status.stream un EventSource con since e boot; un delta sposta la nave senza nessuna fetch', async () => {
  const page = await ready({ routes: routes() });
  assert.equal(page.sources.length, 1);
  const src = page.sources[0];
  const time = page.get('worldView.time');
  assert.match(src.url, /^\/api\/stream\?bbox=[-\d.,]+.*&since=\d+&boot=b1$/);
  assert.ok(src.url.includes(`&since=${time}&`));
  assert.equal(page.get('live.state'), 'opening');
  const n = page.requests.length;
  page.advance(5000);
  src.emit('delta', deltaBody(page, [feat(SHIP, 11.002, 44, page.pageNow() - 1000)]));
  assert.equal(page.requests.length, n, 'nessuna richiesta');
  assert.equal(page.get('live.state'), 'on');
  assert.deepEqual(JSON.parse(page.get(`JSON.stringify(lastFix(markers.get(${SHIP})))`)).lon, 11.002);
  assert.equal(page.markers().get(SHIP).props.source, 'aisstream');
  assert.equal(page.get('worldView.time'), page.pageNow(), 'since del prossimo giro = ora del delta');
  // delta con una nave tolta
  src.emit('delta', deltaBody(page, [], { removed: [OTHER] }));
  assert.equal(page.markers().has(OTHER), false);
  // giro con la diretta: niente vista (Baltico e il resto sì), « · in diretta»
  const before = viewReqs(page).length;
  await page.tick();
  await page.tick();
  assert.equal(viewReqs(page).length, before, 'nessuna /locations?bbox');
  assert.ok(page.requests.some(r => r.url.includes('digitraffic')), 'il Baltico sì');
  assert.match(page.status(), / · in diretta/);
  assert.equal(page.markers().has(SHIP), true, 'la vista tenuta resta in mappa');
  assert.equal(page.sources.length, 1, 'stessa connessione');
});

test('diretta: errore → close(), il giro dopo chiede /locations?…&since= (si torna al polling); nuovo tentativo dopo 30 s', async () => {
  const page = await ready({ routes: routes() });
  const src = page.sources[0];
  src.emit('ping', { time: page.pageNow(), status: { stream: true } });
  assert.equal(page.get('live.state'), 'on');
  src.fail();
  assert.equal(src.closed, true);
  assert.equal(page.get('live.state'), 'off');
  const before = viewReqs(page).length;
  await page.tick();
  const r = viewReqs(page).slice(before);
  assert.equal(r.length, 1);
  assert.match(r[0].url, /&since=\d+&boot=b1$/, 'delta come prima della diretta');
  assert.equal(page.sources.length, 1, 'prima di 30 s nessun nuovo tentativo');
  page.advance(31000);
  await page.tick();
  assert.equal(page.sources.length, 2, 'dopo 30 s di nuovo');
  page.sources[1].fail();
  page.advance(31000);
  await page.tick();
  assert.equal(page.sources.length, 2, 'secondo errore: 60 s');
  page.advance(30000);
  await page.tick();
  assert.equal(page.sources.length, 3);
});

test('diretta: 60 s senza eventi → chiusa; scheda nascosta → chiusa e riaperta al giro visibile', async () => {
  const page = await ready({ routes: routes() });
  const src = page.sources[0];
  src.emit('ping', { time: page.pageNow(), status: { stream: true } });
  page.advance(61000);
  await page.tick();
  assert.equal(src.closed, true, 'silenzio');
  page.advance(31000);
  await page.tick();
  assert.equal(page.sources.length, 2);
  const s2 = page.sources[1];
  page.setHidden(true);
  assert.equal(s2.closed, true, 'nascosta: chiusa');
  const before = viewReqs(page).length;
  page.setHidden(false);
  assert.equal(page.sources.length, 2, 'visibilitychange non riapre da solo: prima il giro');
  await until(() => page.sources.length === 3, 'riaperta al giro visibile');
  const s3 = page.sources[2];
  assert.equal(s3.closed, false);
  const asked = viewReqs(page).slice(before);
  assert.equal(asked.length, 1, 'il giro visibile chiede la vista una volta');
  assert.ok(s3.url.includes(`&since=${page.get('worldView.time')}&`), 'since = time della vista del giro visibile');
  assert.ok(asked[0].end <= page.pageNow());
  // con la diretta attiva il giro dopo non chiede la vista: mai le due insieme
  s3.emit('ping', { time: page.pageNow(), status: { stream: true } });
  await page.tick();
  assert.equal(viewReqs(page).length, before + 1, 'nessuna /locations?bbox insieme alla diretta');
});

test('revisione 2: worldView di oltre 10 min (scheda nascosta a lungo) → niente diretta col since vecchio, prima un giro', async () => {
  const page = await ready({ routes: routes() });
  page.sources[0].emit('ping', { time: page.pageNow(), status: { stream: true } });
  page.setHidden(true);
  page.advance(11 * 60000);
  assert.equal(page.get('streamWanted()'), false, 'nascosta');
  page.document.hidden = false;
  assert.equal(page.get('streamWanted()'), false, 'vista di 11 min fa: no');
  await page.tick();
  assert.equal(page.sources.length, 2);
  assert.ok(page.sources[1].url.includes(`&since=${page.get('worldView.time')}&`));
  assert.ok(page.pageNow() - page.get('worldView.time') < 60000);
});

test('diretta: mai da un server che dorme (Render), senza status.stream, con un campione o senza EventSource', async () => {
  const render = await ready({ routes: routes(), config: { BOATRADAR_APIS: [{ url: '/api', name: 'Render', sleeps: true }] } });
  await render.tick();
  assert.equal(render.sources.length, 0, 'sleeps');
  const old = await ready({ routes: routes({ stream: false }) });
  await old.tick();
  assert.equal(old.sources.length, 0, 'server senza diretta');
  const sampled = await ready({ routes: routes({ sampled: true }) });
  await sampled.tick();
  assert.equal(sampled.sources.length, 0, 'campione');
  const noEs = start({ manualTime: T0, raf: false, routes: routes() });
  open.push(noEs);
  await until(() => noEs.markers().has(SHIP), 'primo giro');
  await noEs.tick();
  assert.equal(noEs.get('live.state'), 'off');
});

test('diretta: sampled → non riapre con la stessa vista, sì con un\'altra', async () => {
  const page = await ready({ routes: routes() });
  page.sources[0].emit('sampled', { time: page.pageNow() });
  assert.equal(page.sources[0].closed, true);
  page.advance(120000);
  await page.tick();
  await page.tick();
  assert.equal(page.sources.length, 1, 'stessa vista: mai');
  page.setBounds({ w: 20, s: 50, e: 22, n: 52 });
  page.map.fire('moveend');
  await until(() => page.sources.length === 2, 'altra vista: sì');
  assert.notEqual(page.sources[1].url.split('&since=')[0], page.sources[0].url.split('&since=')[0]);
});

test('diretta: anim.delay da 15 a 7 s in 16 s di passi e ritorno, senza che anim.T torni indietro; «in differita di 7 s»', async () => {
  const page = await ready({ routes: routes(), raf: true });
  const src = page.sources[0];
  assert.equal(page.get('anim.delay'), 15000);
  page.advance(5000);
  src.emit('delta', deltaBody(page, [feat(SHIP, 11.002, 44, page.pageNow() - 2000)]));
  assert.equal(page.get('anim.delayTarget'), 7000);
  const Ts = [];
  page.get('playNow()');
  for (let i = 0; i < 16; i++) { page.advance(1000); Ts.push(page.get('playNow()')); }
  assert.equal(page.get('anim.delay'), 7000);
  for (let i = 1; i < Ts.length; i++) assert.ok(Ts[i] > Ts[i - 1], 'avanti');
  src.emit('delta', deltaBody(page, [feat(SHIP, 11.004, 44, page.pageNow() - 3000)]));   // fix nuovo: la riproduzione è fra due
  assert.equal(page.get(`positionWords(${SHIP})`), 'fra due segnali (in differita di 7 s)');
  // revisione: il server che manda i cambi ogni 10 s → ritardo 12 s
  src.emit('ping', { time: page.pageNow(), status: { stream: true, streamEveryMs: 10000 } });
  assert.equal(page.get('anim.delayTarget'), 12000);
  page.get('closeStream()');
  assert.equal(page.get('anim.delayTarget'), 15000);
  for (let i = 0; i < 16; i++) { page.advance(1000); Ts.push(page.get('playNow()')); }
  assert.equal(page.get('anim.delay'), 15000);
  for (let i = 1; i < Ts.length; i++) assert.ok(Ts[i] >= Ts[i - 1], 'mai indietro');
});

test('revisione 6: diretta rifiutata (503 con Retry-After: 60, readyState CLOSED) → primo nuovo tentativo dopo 60 s, non 30', async () => {
  const page = await ready({ routes: routes() });
  page.sources[0].fail({ refused: true });
  assert.equal(page.get('live.state'), 'off');
  assert.equal(page.get('live.stats.refused'), 1);
  page.advance(31000);
  await page.tick();
  assert.equal(page.sources.length, 1, 'a 31 s ancora niente (Retry-After: 60)');
  page.advance(30000);
  await page.tick();
  assert.equal(page.sources.length, 2, 'dopo 60 s di nuovo');
  // un errore di rete dopo un evento resta sui 30 s × 2^(n−1)
  page.sources[1].emit('ping', { time: page.pageNow(), status: { stream: true } });
  page.sources[1].fail();
  assert.equal(page.get('live.stats.refused'), 1);
  page.advance(61000);
  await page.tick();
  assert.equal(page.sources.length, 3, 'secondo errore (di rete): 60 s');
});
