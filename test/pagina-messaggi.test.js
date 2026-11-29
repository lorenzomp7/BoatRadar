// Lotto B, punto 75: avviso sotto l'header (#notice) della pagina (boatradar.html) senza browser (test/pagina-helpers.js):
// offline con l'ora dell'ultimo dato, rete tornata (un giro, avviso tolto), server e Baltico giù, mappa vuota con i filtri
// (due pulsanti) e senza, nessun avviso «vuota» fra uno spostamento e la fine del giro, [Riprova]. Logica pura in
// test/messaggi-logica.test.js; nel browser il passo «avviso offline» di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 10, 29, 13, 20, 30);
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, timestampExternal: T0 - 1000, sog: 8, cog: 90, ...props } });
// state.world / state.baltic: 'ok' o 'fail' (rete giù); state.features: navi della vista
function makeRoutes(state) {
  return (url, now) => {
    if (url.includes('digitraffic')) {
      if (url.endsWith('/vessels')) return { body: [] };
      return state.baltic === 'fail' ? { fail: true } : { body: { type: 'FeatureCollection', features: [] } };
    }
    if (url === '/api/status') return state.world === 'fail' ? { fail: true } : { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?')) return { body: null };
    if (url.startsWith('/api/locations?')) return state.world === 'fail' ? { fail: true }
      : { body: () => ({ type: 'FeatureCollection', total: state.features.length, features: state.features }) };
  };
}
const CARGO = [ship(247123450, 44.1, 11.1, { name: 'LAGUNA PRIMA', shipType: 70 }), ship(247123451, 44.2, 11.2, { name: 'LAGUNA SECONDA', shipType: 71 })];
async function ready(opts = {}, state = { world: 'ok', baltic: 'ok', features: CARGO }) {
  const page = startPage({ routes: makeRoutes(state), manualTime: T0, raf: false, ...opts });
  await until(() => /in mappa/.test(page.status()), 'primo giro');
  return { page, state };
}
// testo dell'avviso mostrato (null se nascosto o vuoto), con l'apostrofo come lo legge chi guarda (esc() lo scrive &#39;)
const notice = page => (page.el('notice').hidden || !page.el('notice').innerHTML ? null : page.el('notice').innerHTML.replace(/&#39;/g, "'"));
const views = page => page.requests.filter(r => r.url.startsWith('/api/locations?bbox=')).length;
// clic sul pulsante data-notice="key" dell'avviso (delegato su #notice)
const press = (page, key) => page.fireEl('notice', 'click', { target: { closest: sel => (sel.includes('data-notice') ? { dataset: { notice: key } } : null) } });

test('pagina: #notice con role="status" subito dopo l\'header, nascosto all\'avvio', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  const at = html.indexOf('<div id="notice"');
  assert.ok(at > html.indexOf('</header>') && at < html.indexOf('<iframe id="vf"'), '#notice subito dopo l\'header');
  assert.match(html, /<div id="notice" role="status" hidden><\/div>/);
  const { page } = await ready();
  assert.equal(notice(page), null, 'con le navi in mappa nessun avviso');
});

test('pagina: offline → avviso con l\'ora dell\'ultimo dato; online → un giro e avviso tolto', async () => {
  const { page } = await ready();
  page.ctx.navigator.onLine = false;
  page.fire('offline');
  const n = notice(page);
  assert.ok(n, 'avviso offline');
  assert.match(n, new RegExp(`Sei offline: mostro i dati delle ${hhmm(T0)}\\.`));
  assert.match(n, /<button type="button" class="nbtn" id="notice-retry" data-notice="retry">Riprova<\/button>/);
  assert.match(page.status(), /in mappa/, 'la riga di stato resta com\'era');
  const before = views(page);
  page.ctx.navigator.onLine = true;
  page.fire('online');
  await until(() => views(page) > before, 'un giro dopo online');
  await until(() => notice(page) === null, 'avviso tolto');
  assert.equal(page.markers().size, 2);
});

test('pagina: server e Baltico giù → all-down (la riga di stato tiene l\'errore tecnico); [Riprova] fa un giro', async () => {
  const { page, state } = await ready();
  state.world = 'fail'; state.baltic = 'fail';
  await page.tick();
  assert.match(page.status(), /^Errore dati AIS: /, 'testo tecnico nella riga di stato');
  assert.match(notice(page) || '', /Nessun dato: né il server né il Baltico rispondono\. Riprovo da solo tra (\d+ s|poco)\./);
  assert.match(notice(page), /data-notice="retry"/);
  // [Riprova]: un giro subito, il focus sul pulsante
  state.world = 'ok'; state.baltic = 'ok';
  const before = views(page);
  press(page, 'retry');
  assert.equal(page.document.activeElement, page.el('notice-retry'), 'focus sul pulsante');
  await until(() => views(page) > before && notice(page) === null, 'giro riuscito e avviso tolto');
});

test('pagina: solo il server mondiale giù → «vedi solo il Baltico»', async () => {
  const { page, state } = await ready();
  state.world = 'fail';
  await page.tick();
  assert.match(notice(page) || '', /Il server dei dati mondiali non risponde: vedi solo il Baltico\./);
  assert.doesNotMatch(notice(page), /<button/, 'nessun pulsante');
});

test('pagina: filtri attivi e mappa vuota → [Togli filtri] [Allarga la vista]', async () => {
  const { page } = await ready({ local: { 'boatradar:filtri': 'types=tanker' } });
  assert.equal(page.markers().size, 0);
  const n = notice(page) || '';
  assert.match(n, /Nessuna nave in quest'area con questi filtri\./);
  assert.match(n, /data-notice="clear-filters">Togli filtri</);
  assert.match(n, /data-notice="zoom-out">Allarga la vista</);
  assert.ok(n.indexOf('clear-filters') < n.indexOf('zoom-out'));
  // «Mostra tutte» accanto alla riga di stato resta (decisione 12)
  assert.equal(page.el('status-reset').hidden, false);
  press(page, 'zoom-out');
  assert.deepEqual(page.map.views.at(-1).slice(1), [4], 'zoom − 2');
  press(page, 'clear-filters');
  assert.equal(page.get('filter'), null);
  await until(() => page.markers().size === 2, 'navi di nuovo in mappa');
  await until(() => notice(page) === null, 'avviso tolto');
});

test('pagina: mappa vuota senza filtri → «Nessuna nave in quest\'area.»; mai sotto zoom 4, né fra spostamento e giro', async () => {
  const { page, state } = await ready({}, { world: 'ok', baltic: 'ok', features: [] });
  const n = notice(page) || '';
  assert.match(n, /Nessuna nave in quest'area\./);
  assert.match(n, /data-notice="zoom-out"/);
  assert.doesNotMatch(n, /clear-filters/);
  // spostamento fuori dalla vista chiesta: niente «vuota» finché il giro non finisce
  page.get('lastAsked = { w: 0, s: 0, e: 1, n: 1 }');
  page.map.fire('moveend');
  assert.equal(notice(page), null, 'nessun avviso fra lo spostamento e la fine del giro');
  await page.tick();
  assert.match(notice(page) || '', /Nessuna nave in quest'area\./);
  // giro in corso (avviato, non finito): l'avviso non torna
  page.get('roundSeq++');
  page.map.fire('moveend');
  assert.equal(notice(page), null, 'giro non finito: niente «vuota»');
  await page.tick();
  // zoom 3: niente avviso
  page.setZoom(3);
  page.map.fire('moveend');
  assert.equal(notice(page), null, 'mai sotto zoom 4');
  state.features = [];
});
