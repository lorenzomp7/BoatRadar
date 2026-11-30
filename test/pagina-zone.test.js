// Lotto B (media-4, punto 47): zone disegnate nella pagina (boatradar.html) senza browser (test/pagina-helpers.js, con
// L.polygon e L.circle finti). Scheda «Zone (N)» in #sheet, barra di disegno #zone-bar (clic sulla mappa e «Aggiungi punto
// al centro», Esc annulla), zone in localStorage['boatradar:zone'] disegnate nel pane «zones» (zIndex 320, non
// interattivo); avvisi di zona nel dialog #alerts-dialog (tipi entra, esce, attraversa; scope «navi nella zona»), valutati
// a ogni giro con zoneStep dopo alertStep. Logica in test/zone-logica.test.js.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const FAV = 'boatradar:preferite', RULES = 'boatradar:avvisi', ZONES = 'boatradar:zone', HISTORY = 'boatradar:storico-avvisi';
const A = 247123450;
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { mmsi, ...props } });
// state.pos[mmsi] = { lat, lon }: posizione di adesso di ogni nave (in moto a 11,2 kn verso est), ora = ora della risposta
function makeRoutes(state) {
  const feats = now => Object.entries(state.pos).map(([mmsi, p]) => ship(Number(mmsi), p.lat, p.lon,
    { name: state.names?.[mmsi] || 'NAVE ' + mmsi, shipType: 70, sog: 11.2, cog: 90, navStat: 0, timestampExternal: now() - 500 }));
  return (url, now) => {
    if (url.endsWith('/vessels')) return { body: [] };
    if (url.includes('digitraffic')) return { body: { type: 'FeatureCollection', features: [] } };
    if (url.endsWith('/status')) return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
    if (url.includes('/vessel?')) return { body: null };
    if (url.includes('/locations?include=')) {
      const ids = url.split('include=')[1].split('&')[0].split(',').map(Number);
      return { body: () => ({ type: 'FeatureCollection', total: ids.length, features: feats(now).filter(f => ids.includes(f.mmsi)) }) };
    }
    if (url.includes('/locations?')) return { body: () => ({ type: 'FeatureCollection', total: Object.keys(state.pos).length, features: state.view === false ? [] : feats(now) }) };
  };
}
const favsOf = (...ids) => JSON.stringify({ v: 1, ships: ids.map(mmsi => ({ mmsi })) });
const rulesOf = (...rules) => JSON.stringify({ v: 1, rules });
const zonesOf = (...zones) => JSON.stringify({ v: 1, zones });
// quadrato «Laguna» attorno a (44.10, 11.10), dentro la vista della mappa finta (w 10, s 43, e 12, n 45)
const LAGUNA = { id: 'zlag', name: 'Laguna', kind: 'poly', pts: [[11.09, 44.09], [11.11, 44.09], [11.11, 44.11], [11.09, 44.11]] };
const round = async page => { await sleep(5); await page.tick(); };
const click = (page, lat, lng) => page.map.fire('click', { latlng: { lat, lng } });

test('«Nuova zona»: tre clic sulla mappa sono tre punti e nessuna scheda; «Aggiungi punto al centro»; Esc annulla senza salvare', async () => {
  const state = { pos: { [A]: { lat: 44.1, lon: 11.1 } } };
  const page = startPage({ routes: makeRoutes(state), project: () => ({ x: 500, y: 400 }) });
  await until(() => page.markers().size === 1, 'nave');
  page.get('setSheetTab("zones")');
  assert.equal(page.el('tab-zones').getAttribute('aria-selected'), 'true');
  assert.equal(page.el('sheet-zones').hidden, false);
  assert.match(page.el('zone-list').innerHTML, /Nessuna zona/);
  page.el('zone-new').focus();
  page.dispatch('zone-new', 'click');
  assert.equal(page.get('zoneDrawing()'), true);
  assert.equal(page.el('zone-bar').hidden, false);
  assert.equal(page.document.activeElement, page.el('zone-k-poly'), 'focus sul primo pulsante della barra');
  // un clic proprio sulla nave non apre la scheda: durante il disegno pick() non sceglie
  click(page, 44.1, 11.1);
  page.map.fire('click', { latlng: { lat: 44.1, lng: 11.2 }, containerPoint: { x: 500, y: 400 } });
  assert.notEqual(page.el('panel').style.display, 'block', 'nessuna scheda');
  click(page, 44.2, 11.2);
  assert.equal(page.get('zoneDraw.pts.length'), 3);
  await until(() => /Punto 3 aggiunto\. Puoi salvare\./.test(page.el('zone-live').textContent), 'annuncio in #zone-live');
  page.dispatch('zone-add', 'click');
  assert.equal(page.get('zoneDraw.pts.length'), 4);
  assert.deepEqual(page.get('JSON.stringify(zoneDraw.pts[3])'), JSON.stringify([11, 44]), 'il centro della mappa');
  page.dispatch('zone-undo', 'click');
  assert.equal(page.get('zoneDraw.pts.length'), 3);
  // vertici e linee nel pane zoneEdit (630)
  assert.equal(page.map.panes.get('zoneEdit').style.zIndex, '630');
  assert.ok(page.layers.some(l => l.kind === 'polyline' && l.inMap && l.options.pane === 'zoneEdit'));
  const e = page.keydown('Escape', page.el('zone-name'));
  assert.equal(e.defaultPrevented, true);
  assert.equal(page.get('zoneDrawing()'), false);
  assert.equal(page.el('zone-bar').hidden, true);
  assert.equal(page.local.has(ZONES), false, 'niente salvato');
  assert.equal(page.document.activeElement, page.el('zone-new'), 'focus su «Nuova zona»');
  assert.ok(!page.layers.some(l => l.inMap && l.options.pane === 'zoneEdit'), 'disegno tolto dalla mappa');
  // dopo il disegno un clic sulla nave torna a scegliere
  page.map.fire('click', { latlng: { lat: 44.1, lng: 11.1 }, containerPoint: { x: 500, y: 400 } });
  assert.equal(page.el('panel').style.display, 'block');
});

test('«Salva»: zona in localStorage e un L.polygon nel pane zones (zIndex 320, non interattivo); errori in #zone-error; nome con <img> come testo', async () => {
  const page = startPage({ routes: makeRoutes({ pos: {} }) });
  await sleep(20);
  page.get('setSheetTab("zones")');
  page.dispatch('zone-new', 'click');
  click(page, 44.1, 11.1);
  click(page, 44.1, 11.2);
  page.dispatch('zone-save', 'click');
  assert.equal(page.el('zone-error').textContent, 'Servono almeno 3 punti.');
  assert.equal(page.get('zoneDrawing()'), true, 'resta aperta');
  click(page, 44.2, 11.2);
  page.el('zone-name').value = '<img src=x onerror=alert(1)>';
  page.dispatch('zone-save', 'click');
  assert.equal(page.get('zoneDrawing()'), false);
  const saved = JSON.parse(page.local.get(ZONES)).zones;
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].pts, [[11.1, 44.1], [11.2, 44.1], [11.2, 44.2]], 'GeoJSON [lon, lat]');
  const poly = page.layers.find(l => l.kind === 'polygon' && l.inMap);
  assert.ok(poly, 'poligono in mappa');
  assert.equal(poly.options.pane, 'zones');
  assert.equal(poly.options.interactive, false);
  assert.equal(poly.options.color, '#7cc4ff');
  assert.equal(page.map.panes.get('zones').style.zIndex, '320');
  assert.equal(page.map.panes.get('zones').style.pointerEvents, 'none');
  assert.ok(!page.el('zone-list').innerHTML.includes('<img'), 'nome della zona sempre con esc()');
  assert.match(page.el('zone-list').innerHTML, /&lt;img/);
  assert.match(page.el('tab-zones').textContent + page.el('zone-count').textContent, /1/);
  // «Mostra le zone sulla mappa» spento: poligono tolto, scelta salvata
  page.el('zone-show').checked = false;
  page.dispatch('zone-show', 'change');
  assert.ok(!page.layers.some(l => l.kind === 'polygon' && l.inMap));
  assert.equal(page.local.get('boatradar:zone-mostra'), '0');
  // un cerchio: centro dal pulsante, raggio dalla tendina
  page.dispatch('zone-new', 'click');
  page.dispatch('zone-k-circle', 'click');
  assert.equal(page.el('zone-k-circle').getAttribute('aria-pressed'), 'true');
  page.dispatch('zone-add', 'click');
  page.el('zone-radius').value = '2000';
  page.dispatch('zone-radius', 'change');
  page.dispatch('zone-save', 'click');
  const two = JSON.parse(page.local.get(ZONES)).zones;
  assert.deepEqual([two[1].kind, two[1].c, two[1].r], ['circle', [11, 44], 2000]);
});

test('preferita con una regola «entra» in «Laguna»: giri con la nave fuori e poi dentro → avviso e voce nello storico con la zona', async () => {
  const state = { pos: { [A]: { lat: 44.10, lon: 11.05 } }, names: { [A]: 'LAGUNA PRIMA' } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'ship', mmsi: A, zone: 'zlag', types: ['enter'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  await round(page);
  assert.ok(!/entrata/.test(page.el('toast').innerHTML), 'fuori: niente');
  state.pos[A] = { lat: 44.10, lon: 11.10 };
  await round(page);
  assert.match(page.el('toast').innerHTML, /LAGUNA PRIMA è entrata in «Laguna»/);
  const hist = JSON.parse(page.local.get(HISTORY)).events;
  assert.equal(hist.length, 1);
  assert.equal(hist[0].zone, 'Laguna');
  assert.match(hist[0].id, /:enter:\d+:zlag$/);
  // un'altra scheda (stessa voce già scritta): un solo avviso nello storico
  page.get(`addHistory([${JSON.stringify(hist[0])}])`);
  assert.equal(JSON.parse(page.local.get(HISTORY)).events.length, 1);
  // la riga della zona conta le sue regole
  page.get('setSheetTab("zones")');
  assert.match(page.el('zone-list').innerHTML, /1 avviso/);
});

test('tratto da ovest a est della zona senza fix dentro → «ha attraversato «Laguna» fra due segnali»', async () => {
  const state = { pos: { [A]: { lat: 44.10, lon: 11.05 } }, names: { [A]: 'LAGUNA PRIMA' } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'favs', zone: 'zlag', types: ['enter', 'exit', 'cross'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  await round(page);
  state.pos[A] = { lat: 44.10, lon: 11.15 };
  await round(page);
  assert.match(page.el('toast').innerHTML, /LAGUNA PRIMA ha attraversato «Laguna» fra due segnali/);
});

test('scope «navi nella zona»: con 250 navi nel riquadro rifiutata; con 2 salvata e valutata sulle navi della zona', async () => {
  const pos = {};
  for (let i = 0; i < 250; i++) pos[247200000 + i] = { lat: 44.091 + (i % 15) * 0.001, lon: 11.091 + Math.floor(i / 15) * 0.001 };
  const page = startPage({ routes: makeRoutes({ pos }), local: { [ZONES]: zonesOf(LAGUNA) } });
  await until(() => page.markers().size === 250, '250 navi');
  page.get('openAlerts("zone", "zlag")');
  assert.equal(page.el('al-scope-zone').checked, true);
  assert.equal(page.el('al-zone').value, 'zlag');
  assert.equal(page.el('al-zone-n').textContent, '250 navi');
  page.el('al-t-enter').checked = true;
  page.dispatch('al-save', 'click');
  assert.equal(page.el('alerts-error').textContent, 'Regola troppo ampia: 250 navi. Avvicina la mappa o usa i filtri.');
  assert.equal(page.local.has(RULES), false);
  page.get('closeAlerts()');
  // due navi: una fuori che entra → avviso
  const state = { pos: { [A]: { lat: 44.10, lon: 11.085 }, 247000002: { lat: 44.5, lon: 11.5 } } };
  const small = startPage({ routes: makeRoutes(state), local: { [ZONES]: zonesOf(LAGUNA) } });
  await until(() => small.markers().size === 2, 'navi');
  small.get('openAlerts("zone", "zlag")');
  small.el('al-t-enter').checked = true;
  small.dispatch('al-save', 'click');
  const r = JSON.parse(small.local.get(RULES)).rules[0];
  assert.deepEqual([r.scope, r.zone, r.types, r.fkey], ['zone', 'zlag', ['enter'], '']);
  await round(small);
  state.pos[A] = { lat: 44.10, lon: 11.10 };
  await round(small);
  assert.match(small.el('toast').innerHTML, /NAVE 247123450 è entrata in «Laguna»/);
  assert.match(small.el('alerts-rules').innerHTML + small.get('ruleWords(alertRules[0])'), /Laguna/);
});

test('dialog: tipi di zona senza zona → «Scegli la zona.»; nessuna zona → «Disegna una zona…» e caselle disattivate', async () => {
  const page = startPage({ routes: makeRoutes({ pos: { [A]: { lat: 44.1, lon: 11.1 } } }), local: { [FAV]: favsOf(A) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('openAlerts("favs")');
  assert.equal(page.el('al-zone-none').hidden, false);
  assert.equal(page.el('al-t-enter').disabled, true);
  assert.equal(page.el('al-scope-zone-row').hidden, true, 'senza zone niente scope «zona»');
  page.get('closeAlerts()');
  page.local.set(ZONES, zonesOf(LAGUNA));
  page.get('zones.list = parseZones(localStorage.getItem("boatradar:zone")); renderZones()');
  page.get('openAlerts("favs")');
  assert.equal(page.el('al-zone-none').hidden, true);
  assert.equal(page.el('al-t-enter').disabled, true, 'nessuna zona scelta');
  page.el('al-zone').value = 'zlag';
  page.dispatch('al-zone', 'change');
  assert.equal(page.el('al-t-enter').disabled, false);
  page.el('al-t-exit').checked = true;
  page.el('al-zone').value = '';
  page.dispatch('al-zone', 'change');
  page.dispatch('al-save', 'click');
  assert.equal(page.el('alerts-error').textContent, 'Scegli la zona.');
});

test('«Elimina» toglie la zona e le sue regole; «Annulla» le riporta', async () => {
  const page = startPage({ routes: makeRoutes({ pos: { [A]: { lat: 44.1, lon: 11.1 } } }), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'ship', mmsi: A, zone: 'zlag', types: ['enter'] }, { id: 'r2', scope: 'favs', types: ['departure'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('setSheetTab("zones")');
  page.fireEl('zone-list', 'click', { target: { closest: sel => (sel.includes('data-zdel') ? { dataset: { zdel: 'zlag' } } : null) } });
  assert.equal(page.local.has(ZONES), false);
  assert.deepEqual(JSON.parse(page.local.get(RULES)).rules.map(r => r.id), ['r2']);
  assert.match(page.el('toast').innerHTML, /Zona eliminata\./);
  page.get('undoDeleteZone()');
  assert.equal(JSON.parse(page.local.get(ZONES)).zones.length, 1);
  assert.deepEqual(JSON.parse(page.local.get(RULES)).rules.map(r => r.id).sort(), ['r1', 'r2']);
});

test('scheda nascosta: alertTick valuta le regole di zona delle mie navi, non quelle con lo scope «zona»', async () => {
  const state = { pos: { [A]: { lat: 44.10, lon: 11.05 } }, names: { [A]: 'LAGUNA PRIMA' } };
  const notification = { permission: 'granted', log: [] };
  const page = startPage({ routes: makeRoutes(state), notification, local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'favs', zone: 'zlag', types: ['enter'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  page.setHidden(true);
  await sleep(5);
  await page.get('alertTick()');
  state.pos[A] = { lat: 44.10, lon: 11.10 };
  await sleep(5);
  await page.get('alertTick()');
  assert.equal(notification.log.length, 1, JSON.stringify(notification.log));
  assert.equal(notification.log[0].title, 'LAGUNA PRIMA è entrata in «Laguna»');
  // solo regole con lo scope «zona»: alertTick non chiede niente
  const only = startPage({ routes: makeRoutes(state), notification, local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'zone', zone: 'zlag', fkey: '', types: ['enter'] }) } });
  await until(() => only.markers().size === 1, 'nave');
  only.setHidden(true);
  const n = only.requests.length;
  await only.get('alertTick()');
  assert.equal(only.requests.length, n);
});

test('schede dell\'elenco: frecce a giro sulle tre schede, Home e Fine', async () => {
  const page = startPage({ routes: makeRoutes({ pos: {} }) });
  await sleep(20);
  const key = k => page.dispatch('sheet-tabs', 'keydown', { key: k });
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'favs');
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'zones');
  assert.equal(page.document.activeElement, page.el('tab-zones'));
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'area');
  key('ArrowLeft');
  assert.equal(page.get('sheet.tab'), 'zones');
  key('Home');
  assert.equal(page.get('sheet.tab'), 'area');
  key('End');
  assert.equal(page.get('sheet.tab'), 'zones');
  assert.equal(page.el('tab-zones').getAttribute('tabindex'), '0');
  assert.equal(page.el('tab-area').getAttribute('tabindex'), '-1');
});
