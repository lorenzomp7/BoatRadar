// Gruppo 5, lotto B, punto 79: risparmio dati nella pagina (boatradar.html) senza browser (test/pagina-helpers.js).
// #saver «Risparmio dati: aggiorna solo quando lo chiedi» (localStorage['boatradar:risparmio'] '1'/'0', spento di
// default): niente giri periodici (viewStats.saver), niente giro né richieste di navi sparite, oggetti e copertura a
// moveend; avviso «Risparmio dati: navi delle HH:MM.» con [Aggiorna quest'area] quando la vista esce dall'area chiesta o i
// dati hanno più di 2 min; un tocco = un giro. Spegnendolo un giro subito. Proposto una volta per sessione con
// navigator.connection (saveData o 2G). Logica in test/messaggi-logica.test.js.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:risparmio', LAYERS = 'boatradar:strati', GHOSTS = 'boatradar:fantasmi';
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1,
    features: [ship(247000001, 44, 11, { name: 'ALFA', shipType: 70, sog: 5, cog: 90, timestampExternal: now() - 1000 })] }) };
  if (url.startsWith('/api/ghosts') || url.startsWith('/api/objects') || url.startsWith('/api/coverage')) return { body: () => ({ time: now(), total: 0, cols: [], rows: [] }) };
};
const views = page => page.requests.filter(r => r.url.startsWith('/api/locations?bbox='));
const extra = page => page.requests.filter(r => /\/api\/(ghosts|objects|coverage)/.test(r.url));
const move = page => { page.map.fire('movestart'); page.map.fire('moveend'); };
const toggle = (page, on) => { page.el('saver').checked = on; page.dispatch('saver', 'change'); };

test('con il risparmio attivo, spostando la mappa fuori dall\'area chiesta non partono richieste finché non si tocca «Aggiorna quest\'area»', async () => {
  const page = startPage({ routes, zoom: 10, local: { [LAYERS]: 'aton,cov', [GHOSTS]: '1' } });
  await until(() => page.markers().size === 1, 'nave');
  await sleep(30);
  toggle(page, true);
  assert.equal(page.local.get(KEY), '1');
  assert.equal(page.el('notice').hidden, false, 'avviso subito');
  assert.match(page.el('notice').innerHTML, /Risparmio dati: navi delle \d\d:\d\d\./);
  assert.doesNotMatch(page.el('notice').innerHTML, /refresh-area/, 'dati freschi e vista coperta: niente pulsante');
  const n = page.requests.length;
  page.setBounds({ w: 30, s: 30, e: 32, n: 32 });   // lontano dall'area chiesta
  move(page);
  await sleep(60);
  page.get('periodicTick()');
  await sleep(30);
  assert.equal(page.requests.length, n, 'nessuna richiesta: ' + page.requests.slice(n).map(r => r.url).join(' '));
  assert.ok(page.get('viewStats.saver') >= 1);
  assert.match(page.el('notice').innerHTML, /<button type="button" class="nbtn" id="notice-refresh-area" data-notice="refresh-area">Aggiorna quest&#39;area<\/button>/);
  // un tocco: una vista con il riquadro nuovo
  page.fireEl('notice', 'click', { target: { closest: () => ({ dataset: { notice: 'refresh-area' } }) } });
  await until(() => views(page).length > 0 && views(page).at(-1).at >= page.requests[n]?.at, 'vista nuova');
  await until(() => views(page).at(-1).outcome === 200, 'risposta');
  const v = views(page).filter(r => r.at >= page.requests[n].at);
  assert.equal(v.length, 1);
  assert.notEqual(v[0].url.split('&')[0], views(page)[0].url.split('&')[0], 'il riquadro nuovo');
  await sleep(30);
  assert.doesNotMatch(page.el('notice').innerHTML, /refresh-area/, 'dati nuovi: il pulsante sparisce');
});

test('dati più vecchi di 2 min → [Aggiorna quest\'area] anche senza spostare la mappa', async () => {
  const page = startPage({ routes, manualTime: Date.UTC(2026, 11, 1, 10, 0, 0), raf: false, local: { [KEY]: '1' } });
  await until(() => page.markers().size === 1, 'nave (il primo giro c\'è sempre)');
  await sleep(20);
  assert.doesNotMatch(page.el('notice').innerHTML, /refresh-area/);
  page.advance(121000);
  page.get('periodicTick()');
  assert.match(page.el('notice').innerHTML, /data-notice="refresh-area"/);
});

test('spegnendolo un giro subito; i giri periodici ripartono', async () => {
  const page = startPage({ routes, local: { [KEY]: '1' } });
  await until(() => page.markers().size === 1, 'nave');
  await sleep(20);
  assert.equal(page.el('saver').checked, true);
  const n = views(page).length;
  toggle(page, false);
  assert.equal(page.local.get(KEY), '0');
  await until(() => views(page).length === n + 1, 'giro subito');
  await sleep(20);
  assert.equal(page.el('notice').hidden, true);
});

test('scheda di nuovo visibile con il risparmio: nessun giro', async () => {
  const page = startPage({ routes, local: { [KEY]: '1' } });
  await until(() => page.markers().size === 1, 'nave');
  await sleep(20);
  const n = page.requests.length;
  page.setHidden(true);
  page.setHidden(false);
  await sleep(40);
  assert.equal(page.requests.filter(r => r.url.includes('/locations')).length, page.requests.slice(0, n).filter(r => r.url.includes('/locations')).length);
});

test('proposta con navigator.connection (saveData o 2G), una volta per sessione; [Attiva] lo accende', async () => {
  const slow = startPage({ routes, nav: { connection: { effectiveType: '2g' } } });
  await until(() => slow.markers().size === 1, 'nave');
  assert.match(slow.el('toast').innerHTML, /^Rete lenta: vuoi il risparmio dati\? <button type="button" class="tbtn" id="saver-yes" data-act="saver-yes">Attiva<\/button>$/);
  assert.equal(slow.storage.get('boatradar:risparmio-proposto'), '1');
  slow.el('toast').onclick({ target: { closest: sel => (/data-act/.test(sel) ? {} : null) } });
  assert.equal(slow.get('saver.on'), true);
  assert.equal(slow.el('saver').checked, true);
  // stessa sessione: non di nuovo
  const again = startPage({ routes, nav: { connection: { saveData: true } }, session: { 'boatradar:risparmio-proposto': '1' } });
  await until(() => again.markers().size === 1, 'nave');
  assert.doesNotMatch(again.el('toast').innerHTML, /Rete lenta/);
  // rete veloce o senza navigator.connection: niente
  const fast = startPage({ routes, nav: { connection: { effectiveType: '4g' } } });
  await until(() => fast.markers().size === 1, 'nave');
  assert.doesNotMatch(fast.el('toast').innerHTML, /Rete lenta/);
});

test('nessuna richiesta di navi sparite, oggetti e copertura a moveend con il risparmio', async () => {
  const page = startPage({ routes, zoom: 10, local: { [LAYERS]: 'aton,cov', [GHOSTS]: '1', [KEY]: '1' } });
  await until(() => page.markers().size === 1, 'nave');
  await sleep(40);
  const n = extra(page).length;
  page.setBounds({ w: 30, s: 30, e: 32, n: 32 });
  move(page);
  await sleep(60);
  assert.equal(extra(page).length, n, extra(page).slice(n).map(r => r.url).join(' '));
});

test('revisione 2: il risparmio ferma tutto: scheda di nuovo visibile, rete tornata e dati del Baltico ogni 10 min', async () => {
  const page = startPage({ routes, zoom: 10, manualTime: Date.UTC(2026, 11, 1, 10, 0, 0), raf: false,
    local: { [LAYERS]: 'aton,cov', [GHOSTS]: '1', [KEY]: '1' } });
  await until(() => page.markers().size === 1, 'nave');
  await sleep(40);
  const n = page.requests.length;
  page.advance(11 * 60 * 1000);   // oggetti e copertura scaduti: senza risparmio tornando visibili li richiederebbe
  page.setHidden(true);
  page.setHidden(false);   // oggetti e copertura non ripartono tornando visibili
  page.fire('offline');
  page.fire('online');     // rete tornata: solo l'avviso, nessun giro
  page.get('balticMetaTick()');   // i dati statici del Baltico (ogni 10 min) neanche
  await sleep(80);
  assert.equal(page.requests.length, n, 'nessuna richiesta: ' + page.requests.slice(n).map(r => r.url).join(' '));
  assert.match(page.el('notice').innerHTML, /Risparmio dati/);
  // senza risparmio i dati del Baltico al loro giro, mai a scheda nascosta
  toggle(page, false);
  await sleep(60);
  const m = page.requests.length;
  page.setHidden(true);
  page.get('balticMetaTick()');
  await sleep(30);
  assert.equal(page.requests.slice(m).filter(r => r.url.endsWith('/vessels')).length, 0, 'scheda nascosta: niente Baltico');
  page.setHidden(false);
  page.get('balticMetaTick()');
  await until(() => page.requests.slice(m).some(r => r.url.endsWith('/vessels')), 'dati statici del Baltico');
});
