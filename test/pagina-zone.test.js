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
// meno state.age[mmsi] ms (500 se manca)
function makeRoutes(state) {
  const feats = now => Object.entries(state.pos).map(([mmsi, p]) => ship(Number(mmsi), p.lat, p.lon,
    { name: state.names?.[mmsi] || 'NAVE ' + mmsi, shipType: 70, sog: 11.2, cog: 90, navStat: 0, timestampExternal: now() - (state.age?.[mmsi] ?? 500) }));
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
  // la nave (44.1, 11.1) nel punto (500, 400) del clic; gli altri punti lontani (revisione 8: un punto a pochi px
  // dall'ultimo non si aggiunge)
  const page = startPage({ routes: makeRoutes(state), project: ll => ({ x: 500 + (ll.lng - 11.1) * 1e4, y: 400 - (ll.lat - 44.1) * 1e4 }) });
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
  // 8 km fra due segnali a 20 min di distanza: 13 kn (oltre 60 kn sarebbe un salto, revisione 7)
  const state = { pos: { [A]: { lat: 44.10, lon: 11.05 } }, names: { [A]: 'LAGUNA PRIMA' }, age: { [A]: 20 * 60 * 1000 } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'favs', zone: 'zlag', types: ['enter', 'exit', 'cross'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  await round(page);
  state.pos[A] = { lat: 44.10, lon: 11.15 };
  state.age[A] = 500;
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

// gruppo 5, lotto B, punto 39: dopo «Zone» c'è la quarta scheda «Viste»; voci 29, 67, 40: la quinta è «Vicino a me»
test('schede dell\'elenco: frecce a giro sulle cinque schede, Home e Fine', async () => {
  const page = startPage({ routes: makeRoutes({ pos: {} }) });
  await sleep(20);
  const key = k => page.dispatch('sheet-tabs', 'keydown', { key: k });
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'favs');
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'zones');
  assert.equal(page.document.activeElement, page.el('tab-zones'));
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'views');
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'near');
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'area');
  key('ArrowLeft');
  assert.equal(page.get('sheet.tab'), 'near');
  key('ArrowLeft');
  assert.equal(page.get('sheet.tab'), 'views');
  key('Home');
  assert.equal(page.get('sheet.tab'), 'area');
  key('End');
  assert.equal(page.get('sheet.tab'), 'near');
  key('ArrowLeft');
  key('ArrowLeft');
  assert.equal(page.el('tab-zones').getAttribute('tabindex'), '0');
  assert.equal(page.el('tab-area').getAttribute('tabindex'), '-1');
});

// --- Revisione del lotto B (media-4) --------------------------------------------------------------------------------------
test('revisione 2: scope «zona», nave con stato che va lontano → stato tolto; 250 navi vicino alla zona → «sospesa: 250 navi > 200»', async () => {
  const state = { pos: { [A]: { lat: 44.10, lon: 11.085 }, 247000002: { lat: 44.10, lon: 11.10 } } };
  const rule = { id: 'r1', scope: 'zone', zone: 'zlag', fkey: '', types: ['enter', 'exit'], created: 1 };
  const page = startPage({ routes: makeRoutes(state), local: { [ZONES]: zonesOf(LAGUNA), [RULES]: rulesOf(rule) } });
  await until(() => page.markers().size === 2, 'navi');
  await round(page);
  assert.equal(page.get('zoneState.size'), 2);
  // A va a 50 km: fuori dalla zona e dal riquadro vicino → stato tolto (non resta osservata per 26 h)
  state.pos[A] = { lat: 44.10, lon: 11.7 };
  await round(page);
  assert.equal(page.get(`[...zoneState.keys()].some(k => k.endsWith(':${A}'))`), false);
  assert.equal(page.get('zoneState.size'), 1);
  // 250 navi vicino alla zona: regola sospesa e detto in «Avvisi attivi»
  for (let i = 0; i < 250; i++) state.pos[247200000 + i] = { lat: 44.091 + (i % 15) * 0.001, lon: 11.091 + Math.floor(i / 15) * 0.001 };
  await round(page);
  await until(() => page.markers().size > 250, 'tante navi');
  assert.equal(page.get('ruleTargets(alertRules[0]).length'), 0);
  page.get('openAlerts("favs")');
  assert.match(page.el('alerts-rules').innerHTML, /sospesa: 25\d navi &gt; 200/);
});

test('revisione 3: dopo un buco dell\'osservazione oltre OBSERVE_GAP_MS (PC in sospensione) nessuna entrata con l\'ora di adesso', async () => {
  const state = { pos: { [A]: { lat: 44.10, lon: 11.05 } }, names: { [A]: 'LAGUNA PRIMA' } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'favs', zone: 'zlag', types: ['enter', 'exit'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  await round(page);
  // la pagina non ha osservato per 10 min (scheda sospesa): l'osservazione riparte, lo stato di prima non conta
  page.get('watch.get("r1").last -= 10 * 60 * 1000');
  state.pos[A] = { lat: 44.10, lon: 11.10 };
  await round(page);
  assert.ok(!/entrata/.test(page.el('toast').innerHTML), page.el('toast').innerHTML);
  // osservazione continua da qui: l'uscita si avvisa
  state.pos[A] = { lat: 44.10, lon: 11.15 };
  await round(page);
  assert.match(page.el('toast').innerHTML, /LAGUNA PRIMA è uscita da «Laguna»/);
});

test('revisione 4: zona scelta con solo «arriva» non resta nella regola; eliminando la zona una regola «arriva, entra» perde solo «entra»', async () => {
  const page = startPage({ routes: makeRoutes({ pos: { [A]: { lat: 44.1, lon: 11.1 } } }), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'favs', zone: 'zlag', types: ['arrival', 'enter'] }, { id: 'r2', scope: 'zone', zone: 'zlag', fkey: '', types: ['exit'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('openAlerts("favs")');
  page.el('al-zone').value = 'zlag';
  page.dispatch('al-zone', 'change');
  page.el('al-t-departure').checked = true;
  page.dispatch('al-save', 'click');
  const saved = JSON.parse(page.local.get(RULES)).rules;
  assert.equal(saved.length, 3);
  assert.equal('zone' in saved[2], false, 'solo «parte»: niente zona');
  page.get('deleteZone("zlag")');
  const left = JSON.parse(page.local.get(RULES)).rules;
  assert.deepEqual(left.map(r => [r.id, r.types, r.zone]), [['r1', ['arrival'], undefined], [saved[2].id, ['departure'], undefined]]);
  page.get('undoDeleteZone()');
  const back = JSON.parse(page.local.get(RULES)).rules;
  assert.deepEqual(back.map(r => r.id).sort(), ['r1', 'r2', saved[2].id].sort());
  assert.deepEqual(back.find(r => r.id === 'r1').types, ['arrival', 'enter']);
});

test('revisione 6: dialog aperto da «Avvisi…» di una zona: dopo «Salva» (e dopo «Togli») il focus torna al pulsante della riga ridisegnata', async () => {
  const page = startPage({ routes: makeRoutes({ pos: { [A]: { lat: 44.1, lon: 11.05 } } }), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('setSheetTab("zones")');
  const list = page.el('zone-list');
  // pulsanti finti della riga: uno per innerHTML scritto (il vecchio si scollega)
  const button = () => { const gen = list.gen; return { dataset: { zalerts: 'zlag' }, parentEl: list, get isConnected() { return list.gen === gen; },
    getClientRects: () => [{}], focus() { page.document.activeElement = this; } }; };
  let current = button();
  list.querySelector = sel => (sel.includes('data-zalerts="zlag"') ? (current.isConnected ? current : (current = button())) : null);
  page.document.activeElement = current;
  page.get('openAlerts("zone", "zlag")');
  page.get('$("al-scope-favs").checked = true; $("al-scope-zone").checked = false');
  page.el('al-t-enter').checked = true;
  page.dispatch('al-save', 'click');
  assert.equal(page.get('alertsOpen'), false);
  assert.equal(page.document.activeElement?.dataset?.zalerts, 'zlag', 'focus sul pulsante «Avvisi…» della riga nuova');
  assert.equal(page.document.activeElement.isConnected, true);
  // «Togli» nel dialog: la riga si ridisegna, il focus alla chiusura torna lì
  page.get('openAlerts("zone", "zlag")');
  page.fireEl('alerts-rules', 'click', { target: { closest: sel => (sel.includes('data-rule') ? { dataset: { rule: page.get('alertRules[0].id') } } : null) } });
  page.get('closeAlerts()');
  assert.equal(page.document.activeElement?.dataset?.zalerts, 'zlag');
  assert.equal(page.document.activeElement.isConnected, true);
});

test('revisione 8: un clic doppio non aggiunge un punto uguale; clic sul primo vertice con almeno 3 punti = salva', async () => {
  const page = startPage({ routes: makeRoutes({ pos: {} }) });
  await sleep(20);
  page.get('setSheetTab("zones")');
  page.dispatch('zone-new', 'click');
  click(page, 44.1, 11.1);
  click(page, 44.1, 11.1);
  click(page, 44.1, 11.10002);   // 2 px: ancora lo stesso
  assert.equal(page.get('zoneDraw.pts.length'), 1);
  click(page, 44.1, 11.2);
  click(page, 44.2, 11.2);
  click(page, 44.10003, 11.10003);   // sul primo vertice
  assert.equal(page.get('zoneDrawing()'), false, 'zona chiusa e salvata');
  assert.equal(JSON.parse(page.local.get(ZONES)).zones[0].pts.length, 3);
});

test('revisione 9: due schede: salvare una zona non cancella quelle dell\'altra; all\'avvio via le regole di zone che non ci sono più', async () => {
  const other = { ...LAGUNA, id: 'zaltra', name: 'Altra' };
  const page = startPage({ routes: makeRoutes({ pos: {} }), local: { [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'favs', zone: 'zsparita', types: ['arrival', 'enter'] }, { id: 'r2', scope: 'zone', zone: 'zsparita', fkey: '', types: ['enter'] }) } });
  await sleep(20);
  assert.deepEqual(JSON.parse(page.local.get(RULES)).rules.map(r => [r.id, r.types, r.zone]), [['r1', ['arrival'], undefined]]);
  // l'altra scheda aggiunge «Altra»; questa ne disegna una nuova e poi elimina «Laguna»
  page.local.set(ZONES, zonesOf(LAGUNA, other));
  page.dispatch('zone-new', 'click');
  click(page, 44.1, 11.1); click(page, 44.1, 11.2); click(page, 44.2, 11.2);
  page.dispatch('zone-save', 'click');
  assert.deepEqual(JSON.parse(page.local.get(ZONES)).zones.map(z => z.id).slice(0, 2), ['zlag', 'zaltra']);
  assert.equal(JSON.parse(page.local.get(ZONES)).zones.length, 3);
  page.get('deleteZone("zlag")');
  assert.deepEqual(JSON.parse(page.local.get(ZONES)).zones.map(z => z.id).includes('zaltra'), true);
  assert.equal(page.get('zones.list.length'), 2);
});

test('revisione 11: «Annulla» con 20 avvisi già salvati lo dice; tag della notifica con la zona', async () => {
  const rules = Array.from({ length: 19 }, (_, i) => ({ id: 'q' + i, scope: 'favs', types: ['arrival'] }));
  const page = startPage({ routes: makeRoutes({ pos: { [A]: { lat: 44.1, lon: 11.1 } } }), local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf(...rules, { id: 'rz', scope: 'zone', zone: 'zlag', fkey: '', types: ['enter'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('deleteZone("zlag")');
  page.get('alertRules = parseAlerts(saveAlerts([...alertRules, { id: "q99", scope: "favs", types: ["departure"] }])); saveRules()');
  page.get('undoDeleteZone()');
  assert.match(page.el('toast').innerHTML, /1 avviso non è tornato: al massimo 20/);
  // notifica: tag con l'id della zona
  const notification = { permission: 'granted', log: [] };
  const state = { pos: { [A]: { lat: 44.10, lon: 11.05 } } };
  const p2 = startPage({ routes: makeRoutes(state), notification, local: { [FAV]: favsOf(A), [ZONES]: zonesOf(LAGUNA),
    [RULES]: rulesOf({ id: 'r1', scope: 'favs', zone: 'zlag', types: ['enter'] }) } });
  await until(() => p2.markers().size === 1, 'nave');
  p2.setHidden(true);
  await sleep(5);
  await p2.get('alertTick()');
  state.pos[A] = { lat: 44.10, lon: 11.10 };
  await sleep(5);
  await p2.get('alertTick()');
  assert.equal(notification.log[0]?.tag, `boatradar:${A}:enter:zlag`);
});

test('revisione 13: Esc con il dialog aperto chiude il dialog e il disegno resta; con la legenda aperta annulla il disegno; focus dopo «Salva»', async () => {
  const page = startPage({ routes: makeRoutes({ pos: { [A]: { lat: 44.1, lon: 11.1 } } }), local: { [FAV]: favsOf(A) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('setSheetTab("zones")');
  page.dispatch('zone-new', 'click');
  page.get('openAlerts("favs")');
  page.keydown('Escape', page.el('al-t-arrival'));
  assert.equal(page.get('alertsOpen'), false);
  assert.equal(page.get('zoneDrawing()'), true, 'il primo Esc è del dialog');
  page.el('legend').open = true;
  page.keydown('Escape', page.el('zone-name'));
  assert.equal(page.get('zoneDrawing()'), false);
  assert.equal(page.el('legend').open, true, 'la legenda resta: l\'Esc era del disegno');
  // «Salva»: focus su «Avvisi…» della zona nuova (se la riga c'è), altrimenti su «Nuova zona»
  const list = page.el('zone-list'), btn = { dataset: {}, parentEl: list, isConnected: true, getClientRects: () => [{}], focus() { page.document.activeElement = this; } };
  list.querySelector = sel => (sel.includes('data-zalerts') ? btn : null);
  page.dispatch('zone-new', 'click');
  click(page, 44.1, 11.1); click(page, 44.1, 11.2); click(page, 44.2, 11.2);
  page.dispatch('zone-save', 'click');
  assert.equal(page.document.activeElement, btn);
});
