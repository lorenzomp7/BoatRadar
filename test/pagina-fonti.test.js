// Gruppo 6, lotto A (Piano 87) nella pagina: riga «Fonte» per le fonti del server (src ow, dt, bw, ky), riga «Fonti» della
// legenda, attribuzione della mappa che segue le fonti attive del server, statusNote senza fonti e «Stato del server» con le
// fonti (boatradar.html senza browser, test/pagina-helpers.js; parti pure da public/ais-logic.js).
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 1, 12, 0);
const SHIPS = { 247000401: undefined, 247000402: 'ow', 247000403: 'dt', 247000404: 'bw', 247000405: 'ky' };
const ship = (mmsi, src, i) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [11 + i / 100, 44] },
  properties: { mmsi, name: 'NAVE ' + mmsi, shipType: 70, sog: 8, cog: 90, navStat: 0, timestampExternal: T0 - 1000, src } });
function routes(state) {
  return (url, now) => {
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 5, serverTime: now(), ...state.status }) };
    if (url.startsWith('/api/vessel?')) return { body: null };
    if (url.startsWith('/api/locations?')) {
      const feats = Object.entries(SHIPS).map(([m, src], i) => ship(Number(m), src, i));
      return { body: () => AL.encodeLocations({ filter: '', total: feats.length, features: feats },
        { time: now(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 5, ...state.view } }) };
    }
  };
}
const visible = h => h.replace(/<span class="sr-only">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '');
const cell = (html, key) => { const m = new RegExp(`<td>${key}</td><td[^>]*>(.*?)</td>`).exec(html); return m ? visible(m[1]) : undefined; };
const card = (page, mmsi) => { page.get(`select(${mmsi})`); return page.get('fillLive(facts(selected), liveParts(selected))'); };

test('logica: sourceKey, etichette, attribuzioni e riga «Fonti»', () => {
  assert.equal(AL.sourceKey({ source: 'aisstream', src: 'ow' }), 'openwaters');
  assert.equal(AL.sourceKey({ source: 'aisstream', src: 'dt' }), 'digitraffic');
  assert.equal(AL.sourceKey({ source: 'aisstream', src: 'bw' }), 'barentswatch');
  assert.equal(AL.sourceKey({ source: 'aisstream', src: 'ky' }), 'kystverket');
  assert.equal(AL.sourceKey({ source: 'aisstream' }), 'aisstream');
  assert.equal(AL.sourceKey({ source: 'aisstream', src: 'constructor' }), 'aisstream', 'solo codici propri');
  assert.equal(AL.sourceKey({ source: 'digitraffic', src: 'ow' }), 'digitraffic', 'il Baltico della pagina resta suo');
  assert.equal(AL.sourceKey(null), undefined);
  assert.equal(AL.SOURCE_LABEL.barentswatch, 'BarentsWatch (Kystverket, NLOD) · Data delivered by BarentsWatch');
  assert.equal(AL.SOURCE_LABEL.kystverket, 'Kystverket (NLOD)');
  assert.equal(AL.SOURCE_LABEL.digitraffic, 'Digitraffic (Fintraffic, Baltico)');
  // server di prima (senza sources): la stringa di sempre
  assert.equal(AL.creditsHtml(null), 'AIS: aisstream.io, <a href="https://openwaters.io/ais/" rel="noopener">Open Waters</a>, Fintraffic / digitraffic.fi (CC BY 4.0)');
  assert.equal(AL.creditsHtml(['openwaters']), 'AIS: <a href="https://openwaters.io/ais/" rel="noopener">Open Waters</a>, Fintraffic / digitraffic.fi (CC BY 4.0)');
  assert.equal(AL.creditsHtml([], { baltic: false }), '');
  assert.match(AL.creditsHtml(['barentswatch', 'aisstream', '<b>x</b>']), /^AIS: aisstream\.io, Fintraffic \/ digitraffic\.fi \(CC BY 4\.0\), <a href="https:\/\/www\.barentswatch\.no\/" rel="noopener">Data delivered by BarentsWatch<\/a>$/);
  const line = AL.sourcesLine(['aisstream', 'barentswatch']);
  assert.match(line, /^Fonti dei dati AIS: <a href="https:\/\/aisstream\.io\/" rel="noopener">aisstream\.io<\/a> · <a href="https:\/\/www\.digitraffic\.fi\/" rel="noopener">Fintraffic \/ digitraffic\.fi<\/a> \(CC BY 4\.0\) · <a href="https:\/\/www\.barentswatch\.no\/" rel="noopener">Data delivered by BarentsWatch<\/a> \(NLOD\)\.$/);
  assert.equal(AL.sourcesLine([], { baltic: false }), 'Fonti dei dati AIS: nessuna attiva ora.');
});

test('logica: statusNote senza fonti attive sul server; con fonti o server di prima come sempre', () => {
  const base = { hasKey: true, connected: false, error: null, vessels: 0 };
  assert.equal(AL.statusNote({ st: { ...base, sources: [], sourcesIdle: true } }), ' · Mondo: nessuna fonte attiva sul server (ora solo Baltico)');
  // revisione 5: fonti in connessione (Render appena sveglio, VM in ripristino) → «connessione…»; server senza sourcesIdle idem
  assert.equal(AL.statusNote({ st: { ...base, sources: [], sourcesIdle: false } }), ' · Mondo: connessione…');
  assert.equal(AL.statusNote({ st: { ...base, sources: [] } }), ' · Mondo: connessione…');
  // AIS_SOURCES vuota: niente «manca la chiave gratuita»
  assert.equal(AL.statusNote({ st: { ...base, hasKey: false, sources: [], sourcesIdle: true } }), ' · Mondo: nessuna fonte attiva sul server (ora solo Baltico)');
  assert.match(AL.statusNote({ st: { ...base, hasKey: false } }), /manca la chiave gratuita/, 'server di prima');
  // revisione 4 di 98a303e: aisstream acceso senza chiave
  assert.equal(AL.statusNote({ st: { ...base, hasKey: false, sources: [], sourcesIdle: true, aisKeyMissing: true } }),
    ' · Mondo: nessuna fonte attiva sul server (manca la chiave di aisstream; ora solo Baltico)');
  assert.equal(AL.statusNote({ st: { ...base, sources: ['aisstream'] } }), ' · Mondo: connessione…');
  assert.equal(AL.statusNote({ st: base }), ' · Mondo: connessione…', 'server di prima');
  assert.equal(AL.statusNote({ st: { ...base, connected: true, sources: [] } }), ' · 0 nel mondo');
  assert.equal(AL.statusNote({ st: { ...base, error: 'Open Waters: x', sources: [], sourcesIdle: true } }), ' · Mondo: Open Waters: x', 'un errore prima');
});

test('logica: sourcesWords per «Stato del server» (attive, in pensione, spente, errori), mai eccezioni', () => {
  const now = Date.UTC(2027, 0, 2, 10, 0), t = ms => `[${(ms - now) / 60000}]`;
  const w = AL.sourcesWords({
    openwaters: { state: 'connected', active: true, lastMin: 1234, lastDataAt: now - 12_000 },
    aisstream: { state: 'retired', connected: false, retired: { reason: 'end-date', since: now - 3600e3, emptyCloses: 0, nextRetryAt: now + 1800e3 },
      endAt: Date.UTC(2027, 0, 1) },
    barentswatch: { state: 'off', active: false, lastMin: 0, lastDataAt: null, error: null },
    pippo: { state: 'error', active: false, lastMin: 0, lastDataAt: now - 7200e3, error: 'HTTP 500' },
  }, now, t);
  assert.deepEqual(w, [
    'aisstream: chiuso (dal 31/12/2026), riprovo ogni ora · prossimo tentativo [30]',
    'Open Waters: attiva · 1.234 msg/min · ultimo dato 12 s fa',
    'BarentsWatch: spenta (mancano le credenziali) · 0 msg/min · nessun dato',
    'pippo: non raggiungibile · 0 msg/min · ultimo dato 2 h fa · HTTP 500',
  ]);
  assert.deepEqual(AL.sourcesWords({ aisstream: { state: 'retired', retired: { reason: 'empty-closes', emptyCloses: 5, nextRetryAt: now - 1 } } }, now, t),
    ['aisstream: nessun dato da 5 connessioni, riprovo ogni ora']);
  assert.deepEqual(AL.sourcesWords({ aisstream: { state: 'connected', connected: true, active: true, lastMin: 5, retired: { reason: 'end-date' } } }, now, t),
    ['aisstream: attiva (chiusa, risponde ancora) · 5 msg/min']);
  for (const bad of [null, undefined, [], 'x', 5, { a: null }]) assert.deepEqual(AL.sourcesWords(bad, now), []);
});

test('pagina: riga «Fonte» per aisstream, Open Waters, Digitraffic, BarentsWatch e Kystverket del server', async () => {
  const page = startPage({ routes: routes({ view: { sources: ['aisstream', 'openwaters'] } }), manualTime: T0, raf: false });
  await until(() => page.markers().size === 5, 'cinque navi');
  const want = { 247000401: 'aisstream.io', 247000402: AL.SOURCE_LABEL.openwaters, 247000403: 'Digitraffic (Fintraffic, Baltico)',
    247000404: 'BarentsWatch (Kystverket, NLOD) · Data delivered by BarentsWatch', 247000405: 'Kystverket (NLOD)' };
  for (const [m, label] of Object.entries(want)) assert.equal(cell(card(page, m), 'Fonte'), label, m);
});

test('pagina: attribuzione e riga «Fonti» seguono le fonti attive del server; senza sources la stringa di sempre', async () => {
  const state = { view: {} };
  const page = startPage({ routes: routes(state), manualTime: T0, raf: false });
  const tile = page.layers.find(l => l.kind === 'tile');
  assert.equal(tile.options.attribution, '© OpenStreetMap', 'le tile citano solo OpenStreetMap');
  await until(() => page.markers().size === 5, 'primo giro');
  assert.deepEqual(page.map.attribution(), [AL.creditsHtml(null)], 'server senza sources: come prima');
  assert.match(page.el('sources-line').innerHTML, /aisstream\.io.*Open Waters AIS.*Fintraffic/);
  state.view = { sources: ['aisstream'] };
  await page.tick();
  await until(() => page.map.attribution()[0] === 'AIS: aisstream.io, Fintraffic / digitraffic.fi (CC BY 4.0)', 'solo aisstream e il Baltico');
  assert.equal(page.map.attribution().length, 1, 'la vecchia tolta');
  assert.doesNotMatch(page.el('sources-line').innerHTML, /Open Waters/);
  state.view = { sources: ['barentswatch', 'openwaters'] };
  await page.tick();
  await until(() => /Data delivered by BarentsWatch/.test(page.map.attribution()[0] || ''), 'BarentsWatch visibile sulla mappa');
  assert.match(page.map.attribution()[0], /Open Waters.*Fintraffic.*BarentsWatch/);
  assert.match(page.el('sources-line').innerHTML, /BarentsWatch<\/a> \(NLOD\)/);
  state.view = { sources: [], credits: [], sourcesIdle: true, connected: false };
  await page.tick();
  await until(() => /nessuna fonte attiva sul server/.test(page.status()), 'riga di stato senza fonti');
  assert.deepEqual(page.map.attribution(), ['AIS: Fintraffic / digitraffic.fi (CC BY 4.0)'], 'resta il Baltico letto dalla pagina');
});

test('pagina: «Stato del server» con una riga per fonte, testi con esc()', async () => {
  const now0 = T0;
  const state = { status: { sources: {
    aisstream: { state: 'retired', connected: false, active: false, retired: { reason: 'empty-closes', emptyCloses: 5, nextRetryAt: now0 + 3600e3 } },
    openwaters: { state: 'error', active: false, lastMin: 0, lastDataAt: null, error: 'HTTP <b>500</b>' } } } };
  const page = startPage({ routes: routes(state), manualTime: T0, raf: false, timeScale: 200 });
  await until(() => page.markers().size === 5, 'primo giro');
  page.el('health-box').open = true; page.fireEl('health-box', 'toggle');
  await until(() => /health-sources/.test(page.el('health-body').innerHTML), 'righe delle fonti');
  const html = page.el('health-body').innerHTML;
  assert.match(html, /<li>aisstream: nessun dato da 5 connessioni, riprovo ogni ora · prossimo tentativo \d\d:\d\d<\/li>/);
  assert.match(html, /<li>Open Waters: non raggiungibile · 0 msg\/min · nessun dato · HTTP &lt;b&gt;500&lt;\/b&gt;<\/li>/);
  assert.doesNotMatch(html, /<b>/);
  // server di prima senza sources: nessuna riga
  state.status = {};
  await sleep(500);
  await until(() => !/health-sources/.test(page.el('health-body').innerHTML), 'senza fonti', 3000);
});

test('pagina (revisioni 3 e 4): l\'attribuzione usa credits (navi ancora in mappa) e, da /api/status, i nomi attivi dell\'oggetto sources', async () => {
  const state = { view: { sources: ['aisstream'], credits: ['aisstream', 'openwaters'] } };
  const page = startPage({ routes: routes(state), manualTime: T0, raf: false });
  await until(() => page.markers().size === 5, 'primo giro');
  await until(() => /Open Waters/.test(page.map.attribution()[0] || ''), 'Open Waters citato finché le sue navi possono restare');
  // un server che manda solo l'oggetto di /api/status (nessuna vista fmt=2 con sources): i nomi con active
  assert.deepEqual([...page.get(`creditSources(${JSON.stringify({ sources: { aisstream: { active: true }, openwaters: { active: false } } })})`)], ['aisstream']);
  assert.deepEqual([...page.get(`creditSources(${JSON.stringify({ sources: { aisstream: { active: true } }, credits: ['openwaters'] })})`)], ['openwaters']);
  assert.equal(page.get('creditSources({ hasKey: true })'), null, 'server di prima');
  page.get(`syncCredits(${JSON.stringify({ sources: { openwaters: { active: true } } })})`);
  assert.deepEqual(page.map.attribution(), ['AIS: <a href="https://openwaters.io/ais/" rel="noopener">Open Waters</a>, Fintraffic / digitraffic.fi (CC BY 4.0)']);
});
