// Lotto B, punto 75: avviso sotto l'header (#notice) della pagina (boatradar.html) senza browser (test/pagina-helpers.js):
// offline con l'ora dell'ultimo dato (dopo un giro fallito), rete tornata (un giro, «Riprovo…», avviso tolto), server e
// Baltico giù, mappa vuota con i filtri (due pulsanti) e senza, nessun avviso «vuota» fra uno spostamento e la fine del
// giro né con un campione del server, [Riprova], annuncio dalla regione #notice-live, passaggio a Render. Logica pura in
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
// state.world / state.baltic: 'ok' o 'fail' (rete giù); state.features: navi della vista; state.total: total della vista
// (di default quante sono le navi: senza campione); state.delay: ritardo delle risposte (ms veri)
function makeRoutes(state) {
  return (url, now) => {
    const delay = state.delay || 0;
    if (url.includes('digitraffic')) {
      if (url.endsWith('/vessels')) return { body: [] };
      return state.baltic === 'fail' ? { fail: true, delay } : { delay, body: { type: 'FeatureCollection', features: [] } };
    }
    if (url === '/api/status') return state.world === 'fail' ? { fail: true, delay } : { delay, body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?')) return { body: null };
    if (url.startsWith('/api/locations?')) return state.world === 'fail' ? { fail: true, delay }
      : { delay, body: () => ({ type: 'FeatureCollection', total: state.total ?? state.features.length, features: state.features }) };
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

test('pagina: #notice senza role subito dopo l\'header, nascosto all\'avvio; #notice-live sr-only sempre presente', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  const at = html.indexOf('<div id="notice"');
  assert.ok(at > html.indexOf('</header>') && at < html.indexOf('<iframe id="vf"'), '#notice subito dopo l\'header');
  // #notice passa da display:none e ha pulsanti: non è una regione live (annuncerebbe pulsanti e ogni riscrittura)
  assert.match(html, /<div id="notice" hidden><\/div>/);
  assert.match(html, /<div id="notice-live" class="sr-only" role="status" aria-live="polite"><\/div>/);
  const { page } = await ready();
  assert.equal(notice(page), null, 'con le navi in mappa nessun avviso');
  assert.equal(page.el('notice-live').textContent, '');
});

test('pagina: offline → avviso con l\'ora dell\'ultimo dato solo dopo un giro fallito; online → un giro e avviso tolto', async () => {
  const { page, state } = await ready();
  page.ctx.navigator.onLine = false;
  page.fire('offline');
  assert.equal(notice(page), null, 'la rete è appena andata via: nessuna fonte ancora fallita');
  assert.match(page.status(), /in mappa/, 'la riga di stato resta com\'era');
  state.world = 'fail'; state.baltic = 'fail';
  await page.tick();
  state.world = 'ok'; state.baltic = 'ok';
  const n = notice(page);
  assert.ok(n, 'avviso offline');
  assert.match(n, new RegExp(`Sei offline: mostro i dati delle ${hhmm(T0)}\\.`));
  assert.match(n, /<button type="button" class="nbtn" id="notice-retry" data-notice="retry">Riprova<\/button>/);
  const before = views(page);
  assert.equal(page.el('notice-live').textContent, `Sei offline: mostro i dati delle ${hhmm(T0)}.`, 'annunciato da #notice-live');
  page.ctx.navigator.onLine = true;
  page.fire('online');
  await until(() => views(page) > before, 'un giro dopo online');
  await until(() => notice(page) === null, 'avviso tolto');
  assert.equal(page.markers().size, 2);
});

test('pagina: rete tornata dopo vista e Baltico in errore → subito «Riprovo…», mai «Nessun dato» durante il giro', async () => {
  const { page, state } = await ready();
  state.world = 'fail'; state.baltic = 'fail';
  page.ctx.navigator.onLine = false;
  await page.tick();
  assert.match(notice(page) || '', /Sei offline/);
  // la rete torna; le risposte del giro arrivano lente
  state.world = 'ok'; state.baltic = 'ok'; state.delay = 200;
  page.ctx.navigator.onLine = true;
  page.fire('online');
  const n = notice(page) || '';
  assert.doesNotMatch(n, /Nessun dato/, 'subito dopo online: niente all-down del giro offline');
  assert.match(n, /Riprovo a scaricare i dati…/);
  assert.match(n, /data-notice="retry"/);
  assert.equal(page.el('notice').dataset.kind, 'retrying');
  // a metà del giro, uno spostamento della mappa non lo riporta
  page.map.fire('moveend');
  assert.doesNotMatch(notice(page) || '', /Nessun dato/);
  await until(() => notice(page) === null, 'giro riuscito: avviso tolto');
});

test('pagina: [Riprova] con server e Baltico giù → «Riprovo…» col focus sul pulsante, poi l\'esito del giro', async () => {
  const { page, state } = await ready();
  state.world = 'fail'; state.baltic = 'fail';
  await page.tick();
  assert.match(notice(page) || '', /Nessun dato/);
  state.delay = 150;
  page.el('notice-retry').focus();
  press(page, 'retry');
  assert.match(notice(page) || '', /Riprovo a scaricare i dati…/, 'subito «Riprovo…»');
  assert.equal(page.document.activeElement, page.el('notice-retry'), 'focus sullo stesso pulsante');
  await until(() => /Nessun dato/.test(notice(page) || ''), 'giro fallito di nuovo: all-down');
  assert.equal(page.document.activeElement, page.el('notice-retry'));
});

test('pagina: #notice riscritto e annunciato solo quando cambia (secondi esclusi, moveend e giri uguali non lo toccano)', async () => {
  const { page, state } = await ready();
  state.world = 'fail'; state.baltic = 'fail';
  await page.tick();
  const gen = page.el('notice').gen, said = page.el('notice-live').textContent;
  assert.equal(said, 'Nessun dato: né il server né il Baltico rispondono. Riprovo da solo tra poco.');
  page.advance(4000);
  page.map.fire('moveend');
  await page.tick();
  page.map.fire('moveend');
  assert.equal(page.el('notice').gen, gen, 'nessuna riscrittura: il pulsante resta lo stesso');
  page.el('notice-live').textContent = 'segno';
  page.map.fire('moveend');
  assert.equal(page.el('notice-live').textContent, 'segno', 'stesso testo: nessun nuovo annuncio');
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

test('pagina: vista con un campione del server e nessuna nave qui (zoom dentro la vista chiesta) → niente «vuota»', async () => {
  // il server ha 50 navi nei dintorni ma ne ha mandate 2, fuori dalla vista di adesso
  const far = [ship(247123460, 44.1, 20.1, { name: 'LONTANA', shipType: 70 }), ship(247123461, 44.2, 20.2, { name: 'LONTANA 2', shipType: 70 })];
  const { page } = await ready({}, { world: 'ok', baltic: 'ok', features: far, total: 50 });
  page.map.fire('moveend');
  assert.equal(page.get('viewCovered(lastAsked)'), true, 'la vista resta dentro quella chiesta');
  assert.equal(notice(page), null, 'il campione non dice che qui non ci sono navi');
  // senza campione (tutte mandate) l'area è davvero vuota
  const { page: p2 } = await ready({}, { world: 'ok', baltic: 'ok', features: far, total: 2 });
  assert.match(notice(p2) || '', /Nessuna nave in quest'area\./);
});

test('pagina: nessun tipo acceso → «con questi filtri» con [Togli filtri] e senza [Allarga la vista]', async () => {
  const { page } = await ready({ local: { 'boatradar:filtri': 'types=' } });
  const n = notice(page) || '';
  assert.match(n, /Nessuna nave in quest'area con questi filtri\./);
  assert.match(n, /data-notice="clear-filters"/);
  assert.doesNotMatch(n, /zoom-out/, 'allargare non mostra navi se nessun tipo è acceso');
});

test('pagina: cambio di filtro → l\'avviso del filtro di prima va via subito, il giro col filtro nuovo dà il suo', async () => {
  const { page } = await ready();
  page.get("setFilter(parseFilter({ types: 'tanker' }))");
  await until(() => /con questi filtri/.test(notice(page) || ''), 'giro col filtro: «con questi filtri»');
  // filtri tolti: le navi tornano solo col giro; intanto nessun avviso vecchio (né «con questi filtri» né «vuota»)
  page.get('setFilter(null)');
  assert.equal(notice(page), null, 'subito, senza aspettare il giro');
  await until(() => page.markers().size === 2, 'navi di nuovo in mappa');
  assert.equal(notice(page), null);
  // con il filtro cambiato dopo un giro la mappa vuota non è «vuota» finché il giro nuovo non finisce
  page.get("setFilter(parseFilter({ types: 'passenger' }))");
  assert.equal(notice(page), null, 'subito: il giro col filtro nuovo non è ancora finito');
  await until(() => /con questi filtri/.test(notice(page) || ''), 'poi l\'esito del giro');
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

test('pagina: VM giù due volte, Render si prova subito → «Provo il server di riserva (Render)…», non «solo Baltico»', async () => {
  const VM = { url: 'https://vm.example/api', name: 'VM Oracle', sleeps: false };
  const RENDER = { url: 'https://render.example/api', name: 'Render', sleeps: false };
  const routes = (url, now) => {
    if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
    if (url.startsWith(VM.url)) return { status: 503 };
    if (url.startsWith(RENDER.url + '/status')) return { delay: 300, body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    // ora vera (manualTime: null): posizioni di adesso, non di T0, che dopo 30 min sarebbero scadute
    if (url.startsWith(RENDER.url + '/locations?')) return { delay: 300, body: () => ({ type: 'FeatureCollection', total: 2,
      features: CARGO.map(f => ({ ...f, properties: { ...f.properties, timestampExternal: now() - 1000 } })) }) };
  };
  const page = startPage({ config: { BOATRADAR_APIS: [VM, RENDER] }, routes, manualTime: null });
  const vmViews = () => page.requests.filter(r => r.url.startsWith(VM.url + '/locations?bbox='));
  const renderView = () => page.requests.find(r => r.url.startsWith(RENDER.url + '/locations?bbox='));
  await until(() => vmViews().length === 2 && vmViews()[1].outcome === 503 && renderView()?.outcome === 'in corso', 'Render in prova');
  assert.equal(notice(page), '<p class="ntext">Provo il server di riserva (Render)…</p>');
  assert.equal(page.el('notice').dataset.kind, 'switching');
  await until(() => /server di riserva \(Render\)$/.test(page.status()), 'dati da Render');
  assert.equal(notice(page), null);
});
