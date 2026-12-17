// Punto 98: strato «Rade e ormeggi» (#lay-rade, chiave 'rade' di boatradar:strati) nella pagina, senza browser. Spento: nessuna
// richiesta; acceso da zoom 10: una /api/rade per riquadro chiesto (e dopo 30 min); rettangoli non interattivi nel pane suo, rada
// tratteggiata e ormeggio continuo; 404 o archive:false = nota e nessun'altra richiesta a quel server. Nel browser: «porto» di
// tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 12, 12, 0), MIN = 60000;
const SHIP = 247123450;
const feature = (mmsi, lon, lat) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, name: 'NAVE ' + mmsi, timestampExternal: T0 - 1000, sog: 8, cog: 90, navStat: 0, shipType: 70 } });
const ZONES = [['Z111', 44.0, 11.0, 'rada', 12.5, 43.99, 10.99, 44.01, 11.01], ['Z222', 44.05, 11.05, 'ormeggio', 9, 44.04, 11.04, 44.06, 11.06],
  ['Z333', 44.1, 11.1, 'sosta', 6, 44.09, 11.09, 44.11, 11.11]];
function routes({ rade = 'ok', zones = ZONES } = {}) {
  return (url, now) => {
    if (url.startsWith('/api/rade')) {
      if (rade === '404') return { status: 404, body: { error: 'non trovato' } };
      if (rade === 'off') return { body: { archive: false } };
      return { body: () => ({ archive: true, ok: true, time: now(), zones }) };
    }
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
    if (url.startsWith('/api/vessel?') || url.startsWith('/api/track?') || url.startsWith('/api/ghosts?') || url.startsWith('/api/objects?')) return undefined;
    if (url.startsWith('/api/locations?')) {
      return { body: () => AL.encodeLocations({ filter: '', total: 1, features: [feature(SHIP, 11.0003, 44.0003)] },
        { time: now(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 1 } }) };
    }
  };
}
const reqs = page => page.requests.filter(r => r.url.startsWith('/api/rade'));
const turnOn = (page, id) => { page.el(id).checked = true; page.fireEl(id, 'change'); };
const rects = page => page.layers.filter(l => l.kind === 'rectangle' && l.inMap);
const ready = page => until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');

test('rade: spento nessuna /api/rade in 3 giri anche a zoom 12; accendere a zoom 9 non chiede niente, a zoom 10 una sola richiesta con il riquadro', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 12 });
  await ready(page);
  for (let i = 0; i < 3; i++) await page.tick();
  assert.equal(reqs(page).length, 0, 'spento');
  page.setZoom(9); page.map.fire('moveend');
  turnOn(page, 'lay-rade');
  assert.equal(page.local.get('boatradar:strati'), 'rade', 'scelta salvata');
  await page.tick();
  assert.equal(reqs(page).length, 0, 'zoom 9: sotto lo zoom minimo');
  page.setZoom(10); page.map.fire('moveend');
  await until(() => reqs(page).length === 1, 'una richiesta');
  assert.match(reqs(page)[0].url, /^\/api\/rade\?bbox=-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+$/);
  await until(() => rects(page).length === 3, 'rettangoli');
  await page.tick(); page.map.fire('moveend');
  assert.equal(reqs(page).length, 1, 'stesso riquadro: nessuna richiesta nuova');
  page.advance(30 * MIN + 1000);
  await page.tick();
  assert.equal(reqs(page).length, 2, 'dopo 30 minuti');
});

test('rade: rettangoli non interattivi nel pane suo, rada tratteggiata, ormeggio continuo, colori della legenda; spegnendo spariscono', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 11, local: { 'boatradar:strati': 'rade' } });
  await ready(page);
  await until(() => rects(page).length === 3, 'rettangoli');
  const [rada, orm, sosta] = rects(page);
  assert.deepEqual(JSON.parse(JSON.stringify(rada.latlngs)), [[43.99, 10.99], [44.01, 11.01]]);
  assert.equal(rada.options.interactive, false);
  assert.equal(page.map.panes.get('rade').style.zIndex, '305');
  assert.equal(rada.options.color, AL.radeColors.rada);
  assert.ok(rada.options.dashArray, 'rada tratteggiata');
  assert.equal(orm.options.color, AL.radeColors.ormeggio);
  assert.ok(!orm.options.dashArray, 'ormeggio continuo');
  assert.equal(sosta.options.color, AL.radeColors.sosta);
  assert.equal(page.el('lay-rade').checked, true);
  assert.equal(page.el('rade-legend').hidden, false, 'voce in legenda con lo strato acceso');
  assert.equal(page.requests.filter(r => r.url.startsWith('/api/objects')).length, 0, 'mai fra i tipi di /api/objects');
  page.el('lay-rade').checked = false; page.fireEl('lay-rade', 'change');
  assert.equal(rects(page).length, 0);
  assert.equal(page.el('rade-legend').hidden, true);
  assert.equal(page.local.get('boatradar:strati'), '');
});

test('rade: 404 (server senza l\'API) → nota e nessun\'altra richiesta; archive:false (Render) → nota «solo sul server principale»', async () => {
  for (const [rade, note] of [['404', /non disponibil/i], ['off', /solo sul server principale/i]]) {
    const page = startPage({ routes: routes({ rade }), manualTime: T0, raf: false, zoom: 11, local: { 'boatradar:strati': 'rade' } });
    await ready(page);
    await until(() => reqs(page).length === 1, 'prima richiesta');
    await until(() => note.test(page.el('rade-note').textContent), 'nota');
    assert.equal(page.el('rade-note').hidden, false);
    assert.equal(rects(page).length, 0);
    page.map.fire('moveend'); await page.tick();
    page.advance(31 * MIN); await page.tick();
    assert.equal(reqs(page).length, 1, 'nessun\'altra richiesta a quel server');
  }
});

test('rade: scheda del browser nascosta nessuna richiesta; tornata visibile una', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, zoom: 11 });
  await ready(page);
  page.setHidden(true);
  turnOn(page, 'lay-rade');
  await page.tick();
  assert.equal(reqs(page).length, 0);
  page.setHidden(false);
  await until(() => reqs(page).length === 1, 'richiesta al ritorno');
});

test('rade: tipo sconosciuto (anche «constructor» o «__proto__») → colore neutro della sosta, mai un errore', async () => {
  const zones = [['Z1', 44.0, 11.0, 'constructor', 7, 43.99, 10.99, 44.01, 11.01], ['Z2', 44.05, 11.05, '__proto__', 7, 44.04, 11.04, 44.06, 11.06],
    ['Z3', 44.1, 11.1, 'boh', 7, 44.09, 11.09, 44.11, 11.11]];
  const page = startPage({ routes: routes({ zones }), manualTime: T0, raf: false, zoom: 11, local: { 'boatradar:strati': 'rade' } });
  await ready(page);
  await until(() => rects(page).length === 3, 'rettangoli');
  for (const r of rects(page)) { assert.equal(r.options.color, AL.radeColors.sosta); assert.ok(!r.options.dashArray); }
});
