// Lotto A (media-4, punti 17, 19): oltre le navi nella pagina (boatradar.html senza browser, test/pagina-helpers.js).
// Strati spenti di default (nessuna /api/objects); «Boe e fari» da zoom 9, una richiesta per riquadro chiesto e ogni 3 min
// (60 s con «Aerei»); scheda nascosta e 404 senza richieste; radiofari attivi della vista (alarms) sempre nel pane alarm,
// avviso 'alarm' con [Mostra], popup con «1530»; tocco su un radiofaro attivo prima delle navi; testi AIS come testo.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 10, 30, 12, 0), MIN = 60000;
const SHIP = 247123450, SART = 970247001, BOA = 992471001;
// proiezione della mappa finta: 1° = 100.000 px attorno a (44, 11)
const feature = (mmsi, lon, lat, extra = {}) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, name: 'NAVE ' + mmsi, timestampExternal: T0 - 1000, sog: 8, cog: 90, navStat: 0, shipType: 70, ...extra } });
const OBJ = [
  { kind: 'aton', mmsi: BOA, lon: 11.002, lat: 44.002, ts: T0 - MIN, name: 'BOA <script>alert(1)</script>', sub: 24, virtual: false, off: false },
  { kind: 'air', mmsi: 111247001, lon: 11.01, lat: 44.01, ts: T0 - 5000, alt: 1200, sog: 120, cog: 45 },
  { kind: 'beacon', mmsi: 970247002, lon: 11.02, lat: 44.02, ts: T0 - MIN, sub: 'sart', state: 'test', name: 'SART TEST' },
];
function routes({ objects = true, alarms = [], cov = null, coverage = true } = {}) {
  return (url, now) => {
    if (url.startsWith('/api/coverage?')) {
      if (!coverage) return undefined;
      const step = Number(new URL(url, 'http://x').searchParams.get('step'));
      return { body: () => ({ time: now(), step, hour: 1, cols: ['lon', 'lat', 'n', 'h'],
        rows: [[11, 44, 5, 0], [11 + step, 44, 50000, 900]], stations: [[2470001, 11.003, 44.003, 4000]] }) };
    }
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
    if (url.startsWith('/api/vessel?') || url.startsWith('/api/track?') || url.startsWith('/api/ghosts?')) return undefined;
    if (url.startsWith('/api/objects?')) {
      if (!objects) return undefined;
      const kinds = new URL(url, 'http://x').searchParams.get('kinds').split(',');
      return { body: () => AL.encodeObjects(OBJ.filter(o => kinds.includes(o.kind)), { time: now() }) };
    }
    if (url.startsWith('/api/locations?')) {
      return { body: () => AL.encodeLocations({ filter: '', total: 1, features: [feature(SHIP, 11.0003, 44.0003)] },
        { time: now(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 1 },
          alarms: typeof alarms === 'function' ? alarms(now) : alarms, cov: typeof cov === 'function' ? cov() : cov }) };
    }
  };
}
const objReqs = page => page.requests.filter(r => r.url.startsWith('/api/objects?'));
const turnOn = (page, id) => { page.el(id).checked = true; page.fireEl(id, 'change'); };
// valori della pagina copiati in questo contesto (gli array del contesto vm non sono deepEqual a quelli del test)
const J = (page, expr) => JSON.parse(page.get(`JSON.stringify(${expr})`));
const drawn = page => J(page, '[...objects.layer?.getLayers() || []].map(m => m.options.obj.mmsi)');
const alarmRow = now => [SART, 11.001, 44.001, 3 * MIN, 'sart', 'active', 'SART ACTIVE'];

test('oltre: strati spenti → nessuna /objects in 3 giri; «Boe e fari» a zoom 8 nessuna, a zoom 9 una; stesso riquadro nessuna; dopo 3 min una', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 8 });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  for (let i = 0; i < 3; i++) await page.tick();
  assert.equal(objReqs(page).length, 0, 'strati spenti');
  turnOn(page, 'lay-aton');
  assert.equal(page.local.get('boatradar:strati'), 'aton', 'scelta salvata');
  await page.tick();
  assert.equal(objReqs(page).length, 0, 'zoom 8: no');
  page.setZoom(9);
  page.map.fire('moveend');
  await page.tick();
  assert.equal(objReqs(page).length, 1, 'zoom 9: una');
  assert.match(objReqs(page)[0].url, /^\/api\/objects\?bbox=[-\d.,]+&kinds=aton&limit=1000$/);
  await until(() => drawn(page).length === 1, 'boa disegnata');
  assert.deepEqual(drawn(page), [BOA]);
  assert.equal(page.map.panes.get('objects').style.zIndex, '370');
  assert.equal(page.map.panes.get('objects').style.pointerEvents, 'none');
  await page.tick();
  page.map.fire('moveend');
  assert.equal(objReqs(page).length, 1, 'stesso riquadro: nessuna');
  page.advance(3 * MIN + 1000);
  await page.tick();
  assert.equal(objReqs(page).length, 2, 'dopo 3 min: una');
  // spento: via i simboli, nessuna richiesta
  page.el('lay-aton').checked = false; page.fireEl('lay-aton', 'change');
  assert.deepEqual(drawn(page), []);
  page.advance(4 * MIN);
  await page.tick();
  assert.equal(objReqs(page).length, 2);
});

test('oltre: «Aerei di soccorso» ogni 60 s; scheda nascosta nessuna richiesta; radiofaro in prova con il suo strato', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 6, local: { 'boatradar:strati': 'air' } });
  await until(() => objReqs(page).length === 1, 'prima richiesta');
  assert.equal(page.el('lay-air').checked, true, 'stato riletto all\'avvio');
  assert.match(objReqs(page)[0].url, /kinds=air&/);
  page.advance(61000);
  await page.tick();
  assert.equal(objReqs(page).length, 2, 'dopo 60 s');
  page.setHidden(true);
  page.advance(5 * MIN);
  page.get('syncObjects()');
  assert.equal(objReqs(page).length, 2, 'scheda nascosta: nessuna');
  page.setHidden(false);
  turnOn(page, 'lay-beacon');
  await until(() => objReqs(page).length === 3, 'beacon');
  assert.match(objReqs(page)[2].url, /kinds=air,beacon&/);
  await until(() => drawn(page).length === 2, 'aereo e radiofaro in prova');
  const shapes = J(page, '[...objects.layer.getLayers()].map(m => m.options.shape).sort()');
  assert.deepEqual(shapes, ['air', 'beacon-test']);
});

test('oltre: 404 (server vecchio) → nota «Non disponibile su questo server.», nessun\'altra richiesta', async () => {
  const page = startPage({ routes: routes({ objects: false }), manualTime: T0, raf: false, zoom: 10, local: { 'boatradar:strati': 'aton' } });
  await until(() => page.el('layers-note').textContent !== '', 'nota');
  assert.equal(page.el('layers-note').hidden, false);
  assert.equal(page.el('layers-note').textContent, 'Strati non disponibili su questo server.');
  page.advance(10 * MIN);
  await page.tick();
  page.setZoom(12); page.map.fire('moveend');
  await page.tick();
  assert.equal(objReqs(page).length, 1);
});

test('oltre: alarms nella vista → marker nel pane alarm (610), avviso con [Mostra] → setView e popup con «1530»; Esc lo chiude', async () => {
  const page = startPage({ routes: routes({ alarms: n => [alarmRow(n)] }), manualTime: T0, raf: false, zoom: 8, trackView: true });
  await until(() => page.get('alarms.size') === 1, 'allarme');
  assert.equal(page.map.panes.get('alarm').style.zIndex, '610');
  assert.deepEqual(J(page, '[...alarmLayer.getLayers()].map(m => [m.options.obj.mmsi, m.options.shape])'), [[SART, 'alarm']]);
  assert.equal(objReqs(page).length, 0, 'nessuna richiesta in più: arriva con la vista');
  page.get('syncNotice()');
  assert.equal(page.el('notice').hidden, false);
  assert.equal(page.el('notice').dataset.kind, 'alarm');
  assert.match(page.el('notice').innerHTML, /Radiofaro di emergenza attivo \(AIS-SART\) qui vicino: ultimo segnale 3 min fa\./);
  assert.match(page.el('notice').innerHTML, /data-notice="show-alarm">Mostra</);
  assert.match(page.el('alarm-live').textContent, /Radiofaro di emergenza attivo/, 'annuncio una volta per MMSI');
  page.el('alarm-live').textContent = '';
  await page.tick();
  assert.equal(page.el('alarm-live').textContent, '', 'stesso MMSI: nessun nuovo annuncio');
  page.fireEl('notice', 'click', { target: { closest: () => ({ dataset: { notice: 'show-alarm' } }) } });
  const v = page.map.views.at(-1);
  assert.deepEqual([v[0].lat ?? v[0][0], v[0].lng ?? v[0][1], v[1]], [44.001, 11.001, 12]);
  const pop = page.map._popup;
  assert.ok(pop, 'popup aperto');
  assert.match(pop.content, /SART ACTIVE/);
  assert.match(pop.content, /ATTIVO/);
  assert.match(pop.content, /VHF canale 16, numero 1530/);
  assert.match(pop.content, /data-center/);
  page.keydown('Escape', page.map._popup.getElement());
  assert.equal(page.map._popup, null, 'Esc chiude il popup');
});

test('oltre: tocco vicino a una nave e a un radiofaro attivo → popup del radiofaro; senza navi vicine la boa dello strato', async () => {
  const page = startPage({ routes: routes({ alarms: n => [alarmRow(n)] }), manualTime: T0, raf: false, zoom: 10,
    local: { 'boatradar:strati': 'aton' } });
  await until(() => page.get('alarms.size') === 1 && page.markers().has(SHIP) && drawn(page).length === 1, 'giro');
  // SART a (44.001, 11.001) → (600, 300); nave a (44.0003, 11.0003) → (530, 370): entro 8 px dal SART solo lui
  page.get('pick({ x: 602, y: 301 }, false)');
  assert.match(page.map._popup.content, /AIS-SART/);
  assert.equal(page.get('selected'), null, 'nessuna nave scelta');
  page.map.closePopup();
  page.get('pick({ x: 530, y: 370 }, false)');
  assert.equal(page.get('selected'), SHIP, 'la nave vince sulla boa e sui radiofari lontani');
  page.get('closePanel()');
  // BOA a (44.002, 11.002) → (700, 200): nome con <script> mostrato come testo
  page.get('pick({ x: 701, y: 200 }, false)');
  const c = page.map._popup.content;
  assert.match(c, /BOA &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(c, /<script>/);
  assert.match(c, /Boa laterale di sinistra/);
});

test('oltre: una vista senza alarms toglie i radiofari attivi e l\'avviso', async () => {
  let on = true;
  const page = startPage({ routes: routes({ alarms: n => (on ? [alarmRow(n)] : []) }), manualTime: T0, raf: false, zoom: 8 });
  await until(() => page.get('alarms.size') === 1, 'allarme');
  on = false;
  await page.tick();
  assert.equal(page.get('alarms.size'), 0, 'una vista senza alarms: nessun radiofaro');
  page.get('syncNotice()');
  assert.notEqual(page.el('notice').dataset.kind, 'alarm');
});

// --- Punto 19: copertura -----------------------------------------------------------------------------------------------
const covReqs = page => page.requests.filter(r => r.url.startsWith('/api/coverage?'));
const rects = page => page.layers.filter(l => l.kind === 'rectangle' && l.inMap);

test('copertura: spenta nessuna /coverage; accesa una, stesso riquadro nessuna, dopo 10 min una; passo dallo zoom; celle e stazione', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 6 });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  await page.tick();
  assert.equal(covReqs(page).length, 0, 'spenta');
  turnOn(page, 'lay-cov');
  assert.equal(page.local.get('boatradar:strati'), 'cov');
  await until(() => rects(page).length === 2, 'celle');
  assert.equal(covReqs(page).length, 1);
  assert.match(covReqs(page)[0].url, /^\/api\/coverage\?bbox=[-\d.,]+&step=1&limit=4000$/, 'zoom 6 → passo 1');
  assert.equal(page.map.panes.get('coverage').style.zIndex, '300');
  const [a, b] = rects(page);
  assert.deepEqual(JSON.parse(JSON.stringify(a.latlngs)), [[44, 11], [45, 12]]);
  assert.equal(a.options.fillColor, AL.COV.colors[0]);
  assert.equal(b.options.fillColor, AL.COV.colors[3]);
  assert.equal(a.options.fillOpacity, 0.35);
  assert.equal(a.options.stroke, false);
  assert.equal(a.options.interactive, false);
  assert.deepEqual(J(page, '[...coverage.stationLayer.getLayers()].map(m => [m.options.obj.mmsi, m.options.shape])'), [[2470001, 'base']]);
  await page.tick();
  page.map.fire('moveend');
  assert.equal(covReqs(page).length, 1, 'stesso riquadro: nessuna');
  page.advance(10 * MIN + 1000);
  await page.tick();
  assert.equal(covReqs(page).length, 2, 'dopo 10 min');
  page.setZoom(9); page.map.fire('moveend');
  await page.tick();
  assert.match(covReqs(page).at(-1).url, /step=0\.25&/, 'zoom 9 → passo 0,25');
  // tocco sulla stazione base (11.003, 44.003 → 800, 100)
  page.get('pick({ x: 800, y: 100 }, false)');
  assert.match(page.map._popup.content, /Stazione base AIS a terra/);
  page.map.closePopup();
  page.el('lay-cov').checked = false; page.fireEl('lay-cov', 'change');
  assert.equal(rects(page).length, 0);
  assert.equal(J(page, 'coverage.stationLayer.getLayers().length'), 0);
});

test('copertura: 404 → nota e nessun\'altra richiesta', async () => {
  const page = startPage({ routes: routes({ coverage: false }), manualTime: T0, raf: false, zoom: 8, local: { 'boatradar:strati': 'cov' } });
  await until(() => page.el('layers-note').textContent !== '', 'nota');
  page.advance(11 * MIN);
  await page.tick();
  assert.equal(covReqs(page).length, 1);
});

test('copertura: cov.h 3 a zoom 8 senza navi vicine → «pochi segnali»; [Mostra la copertura] accende lo strato, [Ho capito] lo toglie per la sessione', async () => {
  const page = startPage({ routes: routes({ cov: { h: 3, n: 40 } }), manualTime: T0, raf: false, zoom: 8 });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get('syncNotice()');
  assert.equal(page.el('notice').dataset.kind, 'low-signal');
  assert.match(page.el('notice').innerHTML, /Qui BoatRadar riceve pochi segnali: navi assenti o posizioni vecchie\./);
  assert.match(page.el('notice').innerHTML, /data-notice="coverage">Mostra la copertura</);
  assert.match(page.el('notice').innerHTML, /data-notice="dismiss-signal">Ho capito</);
  const click = key => page.fireEl('notice', 'click', { target: { closest: () => ({ dataset: { notice: key } }) } });
  click('coverage');
  assert.equal(page.el('lay-cov').checked, true);
  assert.equal(page.local.get('boatradar:strati'), 'cov');
  await until(() => covReqs(page).length === 1, 'richiesta della copertura');
  click('dismiss-signal');
  assert.notEqual(page.el('notice').dataset.kind, 'low-signal');
  await page.tick();
  page.get('syncNotice()');
  assert.notEqual(page.el('notice').dataset.kind, 'low-signal', 'resta tolto per la sessione');
});

test('copertura: niente «pochi segnali» con cov.h ≥ 20, a zoom 6 o senza cov (server vecchio)', async () => {
  for (const [cov, zoom] of [[{ h: 20, n: 400 }, 8], [{ h: 3, n: 40 }, 6], [null, 8], [{ h: null, n: 3 }, 8]]) {
    const page = startPage({ routes: routes({ cov }), manualTime: T0, raf: false, zoom });
    await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
    page.get('syncNotice()');
    assert.notEqual(page.el('notice').dataset.kind, 'low-signal', JSON.stringify([cov, zoom]));
    page.stop();
  }
});

test('oltre: un radiofaro senza segnale da più di 30 min non tiene l\'avviso (server irraggiungibile)', async () => {
  const page = startPage({ routes: routes({ alarms: n => [alarmRow(n)] }), manualTime: T0, raf: false, zoom: 8 });
  await until(() => page.get('alarms.size') === 1, 'allarme');
  page.get('syncNotice()');
  assert.equal(page.el('notice').dataset.kind, 'alarm');
  page.advance(28 * MIN);   // ultimo segnale 3 min prima di T0: dopo 28 min ne sono passati 31
  page.get('syncNotice()');
  assert.notEqual(page.el('notice').dataset.kind, 'alarm');
});

// --- Revisione del lotto A (media-4) ----------------------------------------------------------------------------------------
test('revisione 2: due giri con vista e Baltico in errore tolgono i radiofari; dopo 30 min senza segnale né X né popup', async () => {
  let down = false;
  const base = routes({ alarms: n => [alarmRow(n)] });
  const page = startPage({ routes: (url, now) => (down && (url.startsWith('/api/locations?') || url.includes('digitraffic')) ? { fail: true } : base(url, now)),
    manualTime: T0, raf: false, zoom: 8 });
  await until(() => page.get('alarms.size') === 1, 'allarme');
  down = true;
  page.ctx.navigator.onLine = false;
  await page.tick();
  assert.equal(page.get('alarms.size'), 1, 'un giro in errore: restano');
  await page.tick();
  assert.equal(page.get('alarms.size'), 0, 'due giri in errore: via');
  page.get('syncNotice()');
  assert.equal(page.el('notice').dataset.kind, 'offline', '«Sei offline» non è più coperto dall\'avviso del radiofaro');
  assert.equal(J(page, '[...alarmLayer.getLayers()].length'), 0, 'X tolta');
});

test('revisione 2: un radiofaro senza segnale da più di 30 min non si disegna né si tocca, anche senza giri nuovi', async () => {
  const page = startPage({ routes: routes({ alarms: n => [alarmRow(n)] }), manualTime: T0, raf: false, zoom: 10 });
  await until(() => page.get('alarms.size') === 1, 'allarme');
  assert.equal(page.get('pickAlarm({ x: 602, y: 301 }, 8)'), true);
  page.map.closePopup();
  page.advance(28 * MIN);   // ultimo segnale 3 min prima di T0: ora 31 min fa
  page.get('drawAlarms()');
  assert.equal(J(page, '[...alarmLayer.getLayers()].length'), 0, 'nessuna X oltre ALARM_KEEP_MS');
  assert.equal(page.get('pickAlarm({ x: 602, y: 301 }, 8)'), false, 'nessun popup «ATTIVO»');
  assert.equal(page.map._popup, null);
});

test('revisione 7: due errori di rete di fila su /api/objects (404 senza CORS di un server vecchio) → non disponibile', async () => {
  let objFail = () => true;
  const base = routes();
  const page = startPage({ routes: (url, now) => (url.startsWith('/api/objects?') && objFail() ? { fail: true } : base(url, now)),
    manualTime: T0, raf: false, zoom: 10, local: { 'boatradar:strati': 'aton' } });
  await until(() => objReqs(page).length === 1 && page.requests.find(r => r.url.startsWith('/api/objects?')).outcome === 'rete', 'primo errore');
  assert.equal(page.get('objects.unavailable'), null, 'un errore solo: riprova al prossimo turno');
  page.advance(3 * MIN + 1000);
  await page.tick();
  await until(() => page.get('objects.unavailable') !== null, 'secondo errore');
  assert.equal(page.el('layers-note').textContent, 'Strati non disponibili su questo server.');
  page.advance(10 * MIN);
  await page.tick();
  page.setZoom(12); page.map.fire('moveend');
  await page.tick();
  assert.equal(objReqs(page).length, 2, 'nessun\'altra richiesta a quel server');
  // una risposta buona fra due errori azzera il conto
  let n = 0;
  objFail = () => n++ !== 1;   // errore, risposta, errore
  const p2 = startPage({ routes: (url, now) => (url.startsWith('/api/objects?') && objFail() ? { fail: true } : base(url, now)),
    manualTime: T0, raf: false, zoom: 10, local: { 'boatradar:strati': 'aton' } });
  for (let i = 0; i < 3; i++) {
    await until(() => objReqs(p2).length === i + 1 && objReqs(p2)[i].outcome !== 'in corso', 'richiesta ' + (i + 1));
    p2.advance(3 * MIN + 1000);
    await p2.tick();
  }
  assert.equal(p2.get('objects.unavailable'), null, 'errore, risposta, errore: ancora disponibile');
});

test('revisione 7: errori di rete con la rete dell\'utente assente non contano; /api/coverage e /api/ghosts con la stessa regola', async () => {
  const base = routes();
  const page = startPage({ routes: (url, now) => (/^\/api\/(objects|coverage|ghosts)\?/.test(url) ? { fail: true } : base(url, now)),
    manualTime: T0, raf: false, zoom: 10, local: { 'boatradar:strati': 'aton,cov', 'boatradar:fantasmi': '1' } });
  const reqs = re => page.requests.filter(r => re.test(r.url));
  await until(() => reqs(/^\/api\/(objects|coverage|ghosts)\?/).length === 3 && reqs(/^\/api\/(objects|coverage|ghosts)\?/).every(r => r.outcome === 'rete'), 'primi errori');
  page.ctx.navigator.onLine = false;
  page.advance(11 * MIN);
  await page.tick();
  await until(() => reqs(/^\/api\/coverage\?/).length === 2 && reqs(/^\/api\/coverage\?/)[1].outcome === 'rete', 'secondo errore della copertura');
  await until(() => reqs(/^\/api\/ghosts\?/).length === 2 && reqs(/^\/api\/ghosts\?/)[1].outcome === 'rete', 'secondo errore dei fantasmi');
  assert.deepEqual([page.get('objects.unavailable'), page.get('coverage.unavailable'), page.get('ghost.unavailable')], [null, null, null], 'offline: non contano');
  page.ctx.navigator.onLine = true;
  page.advance(11 * MIN);
  await page.tick();
  await until(() => page.get('coverage.unavailable') !== null && page.get('ghost.unavailable') !== null && page.get('objects.unavailable') !== null, 'non disponibili');
  assert.equal(page.el('ghosts-note').textContent, 'Navi sparite non disponibili su questo server.');
});

test('revisione 9: [Ho capito] toglie l\'avviso del radiofaro per la sessione (per MMSI); la X resta; un altro radiofaro lo riporta', async () => {
  let rows = n => [alarmRow(n)];
  const page = startPage({ routes: routes({ alarms: n => rows(n) }), manualTime: T0, raf: false, zoom: 8 });
  await until(() => page.get('alarms.size') === 1, 'allarme');
  page.get('syncNotice()');
  assert.match(page.el('notice').innerHTML, /data-notice="dismiss-alarm">Ho capito</);
  page.fireEl('notice', 'click', { target: { closest: () => ({ dataset: { notice: 'dismiss-alarm' } }) } });
  assert.notEqual(page.el('notice').dataset.kind, 'alarm');
  assert.equal(page.storage.get('boatradar:radiofari-visti'), `${SART}:active`);
  assert.deepEqual(J(page, '[...alarmLayer.getLayers()].map(m => m.options.obj.mmsi)'), [SART], 'la X resta sulla mappa');
  await page.tick();
  page.get('syncNotice()');
  assert.notEqual(page.el('notice').dataset.kind, 'alarm', 'resta tolto ai giri dopo');
  // un altro radiofaro: l'avviso torna, solo per lui
  rows = n => [alarmRow(n), [974000001, 11.002, 44.002, MIN, 'epirb', 'unknown', null]];
  await page.tick();
  page.get('syncNotice()');
  assert.equal(page.el('notice').dataset.kind, 'alarm');
  assert.match(page.el('notice').innerHTML, /EPIRB/);
  page.stop();
  // stessa sessione della scheda: ricaricando resta tolto; uno «stato non dichiarato» tolto torna se diventa attivo
  const p2 = startPage({ routes: routes({ alarms: n => [alarmRow(n)] }), manualTime: T0, raf: false, zoom: 8,
    session: { 'boatradar:radiofari-visti': `${SART}:active,974000001:unknown,boh,123:active` } });
  await until(() => p2.get('alarms.size') === 1, 'allarme');
  p2.get('syncNotice()');
  assert.notEqual(p2.el('notice').dataset.kind, 'alarm');
  const p3 = startPage({ routes: routes({ alarms: n => [[974000001, 11.002, 44.002, MIN, 'epirb', 'active', null]] }), manualTime: T0,
    raf: false, zoom: 8, session: { 'boatradar:radiofari-visti': '974000001:unknown' } });
  await until(() => p3.get('alarms.size') === 1, 'allarme');
  p3.get('syncNotice()');
  assert.equal(p3.el('notice').dataset.kind, 'alarm', 'da «non dichiarato» ad attivo: di nuovo');
});
