// Gruppo 6, lotto B (Piano 89) nella pagina: con il server che dichiara la fonte digitraffic attiva la pagina non chiede
// niente a meri.digitraffic.fi (posizioni del giro e dati statici); senza, come prima; vista fallita → al giro dopo il Baltico
// di nuovo dal browser; riga «Fonte» e scia del server per le navi src 'dt' (boatradar.html senza browser,
// test/pagina-helpers.js).
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 4, 12, 0);
const DT = 230000777, AIS = 247000777, BALTIC_ONLY = 230000888;
const feat = (mmsi, lon, props, t = T0) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, 44] },
  properties: { mmsi, sog: 8, cog: 90, navStat: 0, timestampExternal: t - 1000, ...props } });
// state.dt: il server dichiara digitraffic; state.fail: la vista fallisce; state.live: posizioni di adesso (pagina senza ora
// manuale), altrimenti di T0
function routes(state) {
  return (url, now) => {
    const t = state.live ? now() : T0;
    if (url.includes('meri.digitraffic.fi')) {
      return { body: url.endsWith('/vessels') ? [{ mmsi: BALTIC_ONLY, name: 'DAL BROWSER', shipType: 70, timestamp: T0 }]
        : { type: 'FeatureCollection', features: [feat(BALTIC_ONLY, 11.05, {}, t)] } };
    }
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now(),
      sources: state.dt ? { aisstream: { active: true }, digitraffic: { active: true } } : { aisstream: { active: true } } }) };
    if (url.startsWith('/api/vessel?')) return { body: null };
    if (url.startsWith('/api/track?')) return { body: { mmsi: DT, boot: 'b1', time: now(), full: true, since: null,
      cols: ['t', 'lon', 'lat', 'sog', 'cog'], rows: [[T0 - 60_000, 11.0, 44, 8, 90], [T0 - 1000, 11.01, 44, 8, 90]] } };
    if (url.startsWith('/api/locations?')) {
      if (state.fail) return { fail: true };
      const feats = [feat(DT, 11.01, { name: 'DAL SERVER', shipType: 80, src: 'dt' }, t), feat(AIS, 11.02, { name: 'AIS', shipType: 70 }, t)];
      return { body: () => AL.encodeLocations({ filter: '', total: feats.length, features: feats }, { time: now(), boot: 'b1',
        status: { hasKey: true, connected: true, vessels: 2, sources: state.dt ? ['aisstream', 'digitraffic'] : ['aisstream'] } }) };
    }
  };
}
const dtReqs = page => page.requests.filter(r => r.url.includes('meri.digitraffic.fi'));
const visible = h => h.replace(/<span class="sr-only">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '');
const cell = (html, key) => { const m = new RegExp(`<td>${key}</td><td[^>]*>(.*?)</td>`).exec(html); return m ? visible(m[1]) : undefined; };

test('logica: balticFromBrowser legge le fonti attive della vista (array) e di /api/status (oggetto)', () => {
  assert.equal(AL.balticFromBrowser({ sources: ['aisstream', 'digitraffic'] }), false);
  assert.equal(AL.balticFromBrowser({ sources: ['aisstream'] }), true);
  assert.equal(AL.balticFromBrowser({ sources: [] }), true);
  assert.equal(AL.balticFromBrowser({ sources: { digitraffic: { active: true } } }), false);
  assert.equal(AL.balticFromBrowser({ sources: { digitraffic: { active: false, state: 'connecting' } } }), true);
  for (const st of [null, undefined, {}, { sources: null }, { sources: 'digitraffic' }, 5]) assert.equal(AL.balticFromBrowser(st), true);
});

test('server con digitraffic: nessuna richiesta a meri.digitraffic.fi (posizioni e dati statici); nave dt con la scia del server', async () => {
  const state = { dt: true };
  const page = startPage({ routes: routes(state), manualTime: T0, raf: false });
  await until(() => page.markers().size === 2, 'navi del server');
  await page.tick();
  await page.tick();
  page.get('balticMetaTick()');
  assert.deepEqual(dtReqs(page).map(r => r.url), [], 'niente Baltico dal browser');
  assert.ok(page.get('balticStats.skipped') >= 3);
  assert.equal(page.get('balticStats.metaSkipped'), 1);
  assert.equal(page.get('balticOkAt'), null, 'il Baltico saltato non conta come risposta');
  assert.equal(page.markers().has(BALTIC_ONLY), false);
  // attribuzione: Fintraffic dalle fonti del server
  assert.deepEqual(page.map.attribution(), ['AIS: aisstream.io, Fintraffic / digitraffic.fi (CC BY 4.0)']);
  // riga «Fonte» e scia dal server
  page.get(`select(${DT})`);
  const html = page.get('fillLive(facts(selected), liveParts(selected))');
  assert.equal(cell(html, 'Fonte'), 'Digitraffic (Fintraffic, Baltico)');
  await until(() => page.requests.some(r => r.url === `/api/track?mmsi=${DT}`), 'scia chiesta al server');
  await until(() => page.get('trail.rows.length') === 2, 'scia del server');
  await page.tick();
  assert.equal(page.get('trail.local.length'), 0, 'nessuna scia locale per una nave del server');
  assert.equal(page.status().includes('Errore'), false);
});

test('server senza digitraffic: la pagina legge il Baltico (posizioni e dati statici) come prima', async () => {
  const page = startPage({ routes: routes({ dt: false }), manualTime: T0, raf: false });
  await until(() => page.markers().size === 3, 'navi del server e del Baltico');
  const urls = dtReqs(page).map(r => r.url);
  assert.ok(urls.some(u => /\/api\/ais\/v1\/locations\?from=\d+$/.test(u)), 'posizioni del Baltico');
  assert.ok(urls.includes('https://meri.digitraffic.fi/api/ais/v1/vessels'), 'dati statici del Baltico');
  assert.equal(page.get(`meta.get(${BALTIC_ONLY}).name`), 'DAL BROWSER');
  const html = (page.get(`select(${BALTIC_ONLY})`), page.get('fillLive(facts(selected), liveParts(selected))'));
  assert.equal(cell(html, 'Fonte'), 'Digitraffic (Fintraffic, Baltico)');
  assert.ok(page.get('balticOkAt') > 0);
  assert.equal(page.get('balticStats.skipped'), 0);
  // dati statici una sola volta al giro (non a ogni giro)
  await page.tick();
  assert.equal(dtReqs(page).filter(r => r.url.endsWith('/vessels')).length, 1);
});

test('vista fallita: il giro senza dati lo dice, al giro dopo il Baltico torna dal browser; vista di nuovo con digitraffic → di nuovo niente', async () => {
  const state = { dt: true };
  const page = startPage({ routes: routes(state), manualTime: T0, raf: false });
  await until(() => page.markers().size === 2, 'primo giro');
  assert.equal(dtReqs(page).length, 0);
  state.fail = true;
  await page.tick();
  assert.equal(page.get('balticServer'), null, 'azzerato dalla vista fallita');
  assert.equal(dtReqs(page).length, 0, 'nel giro fallito il Baltico era già saltato');
  assert.equal(page.get('lastRound.balticFailed'), true, 'giro senza dati: come vista e Baltico in errore');
  await page.tick();
  await until(() => dtReqs(page).some(r => r.url.includes('/locations?from=')), 'Baltico dal browser al giro dopo');
  await until(() => page.markers().has(BALTIC_ONLY), 'nave del Baltico in mappa');
  state.fail = false;
  page.advance(120_000);   // passato il tentativo programmato dopo l'errore
  const before = dtReqs(page).length;
  await page.tick();   // vista di nuovo riuscita: il server dichiara digitraffic (il Baltico di questo giro era già partito)
  await until(() => page.get('balticServer') !== null, 'server con il Baltico');
  assert.ok(dtReqs(page).length - before <= 2, 'al più le richieste del giro della ripresa (posizioni)');
  const n = dtReqs(page).length;
  await page.tick();
  await page.tick();
  assert.equal(dtReqs(page).length, n, 'di nuovo niente Baltico dal browser');
});

// revisione 1: con il Baltico dal server non c'è il Baltico del browser a dire se manca la rete dell'utente; un guasto della
// rete dell'utente con navigator.onLine vero non deve far passare la pagina alla riserva (punto 86)
test('rete dell\'utente giù 10 s con onLine vero e il Baltico dal server: nessuna richiesta a Render', async () => {
  const VM = { url: 'https://vm.example/api', name: 'VM Oracle', sleeps: false };
  const RENDER = { url: 'https://render.example/api', name: 'Render', sleeps: true };
  for (const dt of [false, true]) {
    const st = now => ({ hasKey: true, connected: true, vessels: 1, serverTime: now(),
      sources: dt ? { aisstream: { active: true }, digitraffic: { active: true } } : { aisstream: { active: true } } });
    const fc = now => ({ type: 'FeatureCollection', total: 1, features: [{ type: 'Feature', mmsi: 131,
      geometry: { type: 'Point', coordinates: [11, 44] }, properties: { mmsi: 131, sog: 5, cog: 90, timestampExternal: now() - 1000 } }] });
    const ok = (url, now) => {
      if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
      for (const b of [VM.url, RENDER.url]) {
        if (!url.startsWith(b)) continue;
        const path = url.slice(b.length);
        if (path === '/status') return { body: () => st(now) };
        if (path.startsWith('/locations?')) return { body: () => fc(now) };
      }
    };
    let downUntil = 0;
    const page = startPage({ config: { BOATRADAR_APIS: [VM, RENDER], BOATRADAR_API: VM.url },
      routes: (url, now) => (now() < downUntil ? { fail: true } : ok(url, now)) });
    await page.waitStatus(/ · 1 nel mondo$/);
    await page.tick(); await page.tick();
    assert.equal(page.get('balticServer'), dt ? VM.url : null);
    downUntil = page.pageNow() + 10000;
    await page.tick();
    await until(() => page.pageNow() > downUntil + 4000, 'rete giù e un tentativo dopo', 4000);
    assert.equal(page.requests.filter(x => x.url.startsWith(RENDER.url)).length, 0, `Render mai chiamato (digitraffic ${dt})`);
    page.stop(); open.pop();
  }
});

// revisione 6: i dati statici del Baltico ora partono con la prima lettura del Baltico e il giro li aspetta: con /vessels che
// non risponde il giro finisce lo stesso dopo BALTIC_TIMEOUT_MS (15 s della pagina)
test('dati statici del Baltico che non rispondono: il giro finisce dopo il tempo massimo', async () => {
  const base = routes({ dt: false, live: true });   // senza ora manuale: posizioni di adesso
  const page = startPage({ routes: (url, now) => (url.endsWith('/vessels') ? { hang: true } : base(url, now)) });
  await until(() => page.markers().size === 3, 'giro finito nonostante /vessels', 5000);
  assert.equal(page.get('roundBusy'), 0);
  const v = page.requests.find(r => r.url.endsWith('/vessels'));
  await until(() => v.outcome !== 'in corso', 'richiesta dei dati statici chiusa', 3000);
});
