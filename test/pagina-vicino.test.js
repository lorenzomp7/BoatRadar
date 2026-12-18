// Voci 29, 67, 40: scheda «Vicino a me» (elenco entro 10 NM con distanza e rilevamento, CPA per chi è fermo, avviso, bussola)
// nella pagina senza browser (test/pagina-helpers.js: mappa finta 1e5 px per grado attorno a 44 N 11 E, vista 10-12 E 43-45 N;
// page.geo = navigator.geolocation finto, page.orient e page.fire per i sensori). La posizione dell'utente resta in memoria:
// i test sul link, sulle richieste e su localStorage lo controllano. Nel browser vero: near_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { mmsi, ...props } });
const NM_DEG = 1 / 60, COS = Math.cos(44 * Math.PI / 180);
const E = nm => 11 + nm * NM_DEG / COS;   // longitudine a nm miglia a est di 11 E (a 44 N)
const N = nm => 44 + nm * NM_DEG;
// attorno all'utente (44 N, 11 E): TRANSITO (0,8 NM a nord e 2,4 a ovest, va a est a 12 kn → passerà a dritta a 0,8 NM tra 12 min),
// FERMA (1 NM a sud, ormeggiata), ALLONTANA (6 NM a est, si allontana), LONTANA (12 NM a nord, fuori dal raggio)
const T = 247300001, F = 247300002, A = 247300003, LONT = 247300004;
let tNorth = 0.8, extra = false;   // quanto a nord dell'utente passa TRANSITO; extra = due navi a ~5° e ~355° per la bussola
const world = now => {
  const ts = now() - 1000;
  return [
    ...(extra ? [ship(247300005, N(3), E(0.26), { name: 'NORD UNO', shipType: 70, sog: 5, cog: 0, navStat: 0, timestampExternal: ts }),
      ship(247300006, N(4), E(-0.35), { name: 'NORD DUE', shipType: 70, sog: 5, cog: 0, navStat: 0, timestampExternal: ts })] : []),
    ship(T, N(tNorth), E(-2.4), { name: 'TRANSITO', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: ts }),
    ship(F, N(-1), E(0), { name: 'FERMA', shipType: 80, sog: 0, navStat: 5, timestampExternal: ts }),
    ship(A, N(0), E(6), { name: 'ALLONTANA', shipType: 70, sog: 8, cog: 90, navStat: 0, timestampExternal: ts }),
    ship(LONT, N(12), E(0), { name: 'LONTANA', shipType: 70, sog: 8, cog: 0, navStat: 0, timestampExternal: ts }),
  ];
};
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 6, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 6, features: world(now) }) };
};
const rows = page => [...page.el('near-me-list').innerHTML.matchAll(/data-nearme data-mmsi="(\d+)"/g)].map(m => Number(m[1]));
const ready = async (opts = {}) => {
  const page = startPage({ routes, geo: {}, ...opts });
  await until(() => page.markers().size === (extra ? 6 : 4), 'le navi');
  return page;
};
const go = async (page, fix = { latitude: 44, longitude: 11, accuracy: 15, speed: 0 }) => {
  page.get('setSheetTab("near")');
  page.fireEl('near-go', 'click');
  if (fix) page.geo.fix(fix);
};

test('niente posizione all\'avvio né aprendo la scheda; la scheda è nel markup con aria-controls', async () => {
  const page = await ready();
  assert.equal(page.geo.watches.length, 0);
  page.get('setSheetTab("near")');
  page.dispatch('sheet-tabs', 'keydown', { key: 'ArrowRight' });
  page.dispatch('sheet-tabs', 'keydown', { key: 'ArrowLeft' });
  await sleep(20);
  assert.equal(page.geo.watches.length, 0, 'mai una richiesta di posizione senza un clic su «Vicino a me»');
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  assert.match(html, /<button type="button" role="tab" id="tab-near" aria-selected="false" aria-controls="sheet-near" tabindex="-1">Vicino a me<\/button>/);
  assert.match(html, /<div id="sheet-near" role="tabpanel" aria-labelledby="tab-near" hidden>/);
});

test('clic su «Vicino a me» → watchPosition ad alta precisione; fix → righe dalla più vicina con distanza, rilevamento e passaggio', async () => {
  const page = await ready();
  await go(page, null);
  assert.equal(page.geo.watches.length, 1);
  assert.equal(page.geo.watches[0].opts.enableHighAccuracy, true);
  assert.equal(page.el('near-go').attributes['aria-pressed'], 'true');
  page.geo.fix({ latitude: 44, longitude: 11, accuracy: 15, speed: 0 });
  assert.deepEqual(rows(page), [F, T, A], 'dalla più vicina; LONTANA (12 NM) assente');
  const html = page.el('near-me-list').innerHTML;
  assert.match(html, /1,0 NM/);
  assert.match(html, /rilevamento 180°/);
  assert.match(html, /a S, rilevamento/);
  assert.doesNotMatch(html, /<b>LONTANA<\/b>/);
  assert.match(html, /passerà a dritta, a 0,8 NM tra 12 min/);
  assert.equal((html.match(/passerà/g) || []).length, 1, 'solo TRANSITO: ferma e in allontanamento senza previsione');
  assert.match(page.el('nm-state').textContent, /non va al server né nel link/);
});

test('privacy: la posizione non finisce in localStorage, nel link, né in nessuna richiesta', async () => {
  const page = startPage({ routes, geo: {}, href: 'https://example.org/boatradar.html' });
  await until(() => page.markers().size === 4, 'quattro navi');
  const before = Object.fromEntries(page.local);
  const keysBefore = new Set(page.local.keys());
  await go(page, null);
  const reqs = page.requests.length;
  page.geo.fix({ latitude: 44.12345, longitude: 11.54321, accuracy: 15, speed: 0 });
  page.geo.fix({ latitude: 44.12349, longitude: 11.54329, accuracy: 15, speed: 0 });
  await sleep(30);
  const dump = [...page.local.values(), ...page.urls, ...page.requests.map(r => r.url), page.location.href, JSON.stringify([...page.storage])].join('\n');
  assert.doesNotMatch(dump, /12345|54321|12349|54329/);
  assert.deepEqual(new Set(page.local.keys()), keysBefore, 'nessuna chiave nuova in localStorage');
  assert.deepEqual(Object.fromEntries(page.local), before);
  assert.equal(page.requests.length, reqs, 'nessuna richiesta in più per la posizione');
  assert.equal(page.get('nearMe.fixes.length'), 2);
  const c = page.get('(() => { const c = map.getCenter(); return viewHash({ lat: c.lat, lon: c.lng, zoom: map.getZoom() }); })()');
  assert.doesNotMatch(c, /12345|54321|12349|54329/, 'la posizione dell\'utente non è nel link');
});

test('voce 67: precisione 800 m → elenco senza «passerà» e nota «poco precisa (±800 m)»', async () => {
  const page = await ready();
  await go(page, { latitude: 44, longitude: 11, accuracy: 800, speed: 0 });
  assert.deepEqual(rows(page), [F, T, A]);
  assert.doesNotMatch(page.el('near-me-list').innerHTML, /passerà/);
  assert.match(page.el('nm-state').textContent, /Posizione poco precisa \(±800 m\)/);
});

test('utente in moto (1,3 m/s) → «Ti stai spostando», nessun «passerà»', async () => {
  const page = await ready();
  await go(page, { latitude: 44, longitude: 11, accuracy: 10, speed: 1.3 });
  assert.match(page.el('nm-state').textContent, /Ti stai spostando/);
  assert.doesNotMatch(page.el('near-me-list').innerHTML, /passerà/);
  assert.equal(rows(page).length, 3);
});

test('errori: permesso negato, posizione non disponibile, timeout senza fix, browser senza geolocalizzazione', async () => {
  let page = await ready();
  await go(page, null);
  page.geo.fail(1);
  assert.match(page.el('nm-error').textContent, /Permesso di posizione negato/);
  assert.equal(page.geo.cleared.length, 1);
  assert.equal(page.el('near-go').attributes['aria-pressed'], 'false');
  page.stop();
  page = await ready();
  await go(page, null);
  page.geo.fail(2);
  assert.match(page.el('nm-error').textContent, /Posizione non disponibile ora/);
  assert.equal(page.geo.cleared.length, 0, 'il watch resta aperto: il browser riprova da solo');
  page.geo.fail(3);
  assert.match(page.el('nm-error').textContent, /non è arrivata in 20 s/);
  assert.equal(page.geo.cleared.length, 1);
  page.stop();
  page = startPage({ routes, geo: null });
  await until(() => page.markers().size === 4, 'navi');
  page.fireEl('near-go', 'click');
  assert.match(page.el('nm-error').textContent, /non dà la posizione/);
  assert.equal(page.el('near-go').attributes['aria-pressed'], 'false');
  page.stop();
  page = startPage({ routes, geo: {}, secure: false });
  await until(() => page.markers().size === 4, 'navi');
  page.fireEl('near-go', 'click');
  assert.match(page.el('nm-error').textContent, /serve una pagina https/);
  assert.equal(page.geo.watches.length, 0);
});

test('scheda nascosta → clearWatch; di nuovo visibile → nuova watchPosition senza clic; «Smetti» svuota tutto', async () => {
  const page = await ready();
  await go(page);
  assert.equal(rows(page).length, 3);
  page.setHidden(true);
  assert.equal(page.geo.cleared.length, 1);
  page.setHidden(false);
  assert.equal(page.geo.watches.length, 2);
  page.geo.fix({ latitude: 44, longitude: 11, accuracy: 15, speed: 0 });
  page.fireEl('near-go', 'click');
  assert.equal(page.geo.cleared.length, 2);
  assert.equal(page.get('nearMe.fixes.length'), 0);
  assert.equal(page.get('nearMe.all'), null);
  assert.deepEqual(rows(page), []);
  assert.equal(page.el('near-go').attributes['aria-pressed'], 'false');
});

test('zona caricata che non copre i 10 NM, nessuna zona, filtro attivo → note', async () => {
  let page = startPage({ routes, geo: {}, bounds: { w: 10.95, s: 43, e: 12, n: 45 } });
  await until(() => page.markers().size >= 3, 'navi');
  await go(page);
  assert.match(page.el('nm-note').textContent, /Solo le navi della zona caricata/);
  page.stop();
  page = await ready();
  await go(page);
  page.get('lastAsked = null; nearRound()');
  assert.match(page.el('near-me-list').innerHTML, /Nessuna zona caricata: con «nessun tipo»/);
  page.stop();
  page = await ready();
  await go(page);
  page.get('favOnly = true; nearRound()');
  assert.match(page.el('nm-note').textContent, /Solo le navi con i filtri di adesso\./);
  page.get('favOnly = false');
  page.geo.fix({ latitude: 0.5, longitude: 20.5, accuracy: 15, speed: 0 });
  assert.match(page.el('near-me-list').innerHTML, /Nessuna nave caricata vicino a te: sposta la mappa sulla tua zona\./);
});

test('unità di misura: righe in km al cambio (evento boatradar:unita)', async () => {
  const page = await ready();
  await go(page);
  assert.match(page.el('near-me-list').innerHTML, / NM/);
  page.get('setUnits("dist", "km")');
  assert.match(page.el('near-me-list').innerHTML, /1,9 km/);
  assert.doesNotMatch(page.el('near-me-list').innerHTML, / NM/);
});

test('clic su una riga → scheda di quella nave; focus tenuto sulla stessa nave quando le righe cambiano', async () => {
  const page = await ready();
  await go(page);
  page.fireEl('sheet-near', 'click', { target: { closest: sel => (sel.includes('data-nearme') ? { dataset: { mmsi: String(T) } } : null) } });
  assert.equal(page.get('selected'), T);
  const row = page.child(page.el('near-me-list'), A);
  row.focus();
  page.geo.fix({ latitude: 44, longitude: N(0) && 11.0001, accuracy: 15, speed: 0 });
  assert.equal(page.document.activeElement.dataset.mmsi, String(A));
  assert.ok(page.document.activeElement.isConnected);
});

// --- Avviso facoltativo sotto una soglia (voce 29) ------------------------------------------------------------------------
test('avviso: spento di default e disabilitato senza posizione; acceso → un toast, nessun doppione, nessun salvataggio, nessuna Notification', async () => {
  tNorth = 0.3;
  try {
    const notification = { permission: 'granted', log: [] };
    const page = await ready({ notification });
    const keys = new Set(page.local.keys());
    assert.equal(page.get('nearMe.alert.on'), false);
    page.get('setSheetTab("near")');
    assert.equal(page.el('nm-alert-box').disabled, true, 'niente posizione: avviso non disponibile');
    page.fireEl('near-go', 'click');
    page.geo.fix({ latitude: 44, longitude: 11, accuracy: 15, speed: 0 });
    assert.equal(page.el('nm-alert-box').disabled, false);
    assert.match(page.el('nm-alert-d').innerHTML, /<option value="0.5" selected>0,5 NM<\/option>/);
    assert.match(page.el('nm-alert-t').innerHTML, /<option value="15" selected>15 min<\/option>/);
    page.el('nm-alert-d').value = '0.5'; page.el('nm-alert-t').value = '15';
    page.el('nm-alert').checked = true;
    page.fireEl('nm-alert', 'change');
    assert.match(page.el('toast').innerHTML, /TRANSITO passerà a dritta, a 0,3 NM tra 12 min/);
    await until(() => /TRANSITO passerà/.test(page.el('toast-live').textContent), 'annuncio per i lettori di schermo');
    page.el('toast').innerHTML = '';
    page.geo.fix({ latitude: 44, longitude: 11, accuracy: 15, speed: 0 });
    page.geo.fix({ latitude: 44, longitude: 11, accuracy: 15, speed: 0 });
    assert.equal(page.el('toast').innerHTML, '', 'nessun doppione al giro dopo');
    assert.deepEqual(notification.log, [], 'nessuna Notification: la posizione non c\'è a scheda nascosta');
    assert.deepEqual(new Set(page.local.keys()), keys, 'né boatradar:avvisi né lo storico');
    // spegnendo l'avviso e riaccendendolo non c'è un doppione entro i 10 minuti di silenzio
    page.el('nm-alert').checked = false; page.fireEl('nm-alert', 'change');
    page.el('nm-alert').checked = true; page.fireEl('nm-alert', 'change');
    assert.equal(page.get('nearMe.alert.on'), true);
    assert.equal(page.el('toast').innerHTML, '', 'spento e riacceso: niente avviso ripetuto');
    page.el('nm-alert-d').value = '1'; page.fireEl('nm-alert-d', 'change');
    page.el('nm-alert-t').value = '30'; page.fireEl('nm-alert-t', 'change');
    page.geo.fix({ latitude: 44, longitude: 11, accuracy: 15, speed: 0 });
    assert.equal(page.el('toast').innerHTML, '', 'cambiata la soglia: il silenzio per nave resta');
  } finally { tNorth = 0.8; }
});

test('avviso: soglia più stretta della previsione (0,2 NM contro 0,8 NM) → nessun avviso; utente in moto → sospeso', async () => {
  const page = await ready();
  await go(page);
  page.el('nm-alert-d').value = '0.2'; page.el('nm-alert-t').value = '15';
  page.el('nm-alert').checked = true; page.fireEl('nm-alert', 'change');
  assert.equal(page.el('toast').innerHTML, '');
  page.geo.fix({ latitude: 44, longitude: 11, accuracy: 10, speed: 2 });
  assert.match(page.el('nm-alert-note').textContent, /sospeso finché non ti fermi/);
  page.geo.fix({ latitude: 44, longitude: 11, accuracy: 900, speed: 0 });
  assert.match(page.el('nm-alert-note').textContent, /sospeso/);
});

test('unità km: la soglia scelta resta segnata come selezionata', async () => {
  const page = await ready();
  await go(page);
  page.el('nm-alert-d').value = '1'; page.fireEl('nm-alert-d', 'change');
  page.get('setUnits("dist", "km")');
  assert.match(page.el('nm-alert-d').innerHTML, /<option value="1" selected>/);
  assert.doesNotMatch(page.el('nm-alert-d').innerHTML, /<option value="0.5" selected>/);
  assert.equal(page.get('nearMe.alert.distM'), 1852);
});

test('unità km: le soglie dell\'avviso si leggono in km', async () => {
  const page = await ready();
  await go(page);
  page.get('setUnits("dist", "km")');
  assert.match(page.el('nm-alert-d').innerHTML, /0,4 km/);
  assert.doesNotMatch(page.el('nm-alert-d').innerHTML, /NM/);
});

// --- Bussola (voce 40) -----------------------------------------------------------------------------------------------------
const compassPage = async (opts = {}) => {
  extra = true;
  const page = await ready({ orientation: { absolute: true }, media: { '(pointer: coarse)': true }, ...opts });
  await go(page);
  return page;
};
const flat = alpha => ({ alpha, beta: 10, gamma: 0, absolute: true });

test('bussola: pulsante solo con DeviceOrientationEvent e schermo touch', async () => {
  let page = startPage({ routes, geo: {}, orientation: { absolute: true }, media: { '(pointer: coarse)': true } });
  await until(() => page.markers().size >= 4, 'navi');
  assert.equal(page.el('near-compass').hidden, false);
  page.stop();
  page = startPage({ routes, geo: {}, media: { '(pointer: coarse)': true } });
  await until(() => page.markers().size >= 4, 'navi');
  assert.equal(page.el('near-compass').hidden, true, 'senza sensori');
  page.stop();
  page = startPage({ routes, geo: {}, orientation: { absolute: true } });
  await until(() => page.markers().size >= 4, 'navi');
  assert.equal(page.el('near-compass').hidden, true, 'computer');
});

test('bussola: solo le navi nel cono di ±15° (anche attraverso lo 0), per distanza; al più un ridisegno per intervallo', async () => {
  try {
    const page = await compassPage();
    assert.equal(rows(page).length, 5);
    page.fireEl('near-compass', 'click');
    assert.equal(page.winListeners('deviceorientationabsolute'), 1);
    const before = page.get('nearMe.stats.rounds');
    for (let i = 0; i < 30; i++) page.fire('deviceorientationabsolute', flat(i % 2 ? 359 : 1));   // ~0°
    assert.ok(page.get('nearMe.stats.rounds') - before <= 1, 'un solo ridisegno subito: ' + (page.get('nearMe.stats.rounds') - before));
    assert.deepEqual(rows(page), [247300005, 247300006], 'NORD UNO (3 NM, 5°) e NORD DUE (4 NM, 355°), la più vicina prima');
    assert.match(page.el('nm-heading').textContent, /Direzione del telefono \d+° \((N)\)/);
    assert.match(page.el('near-me-list').innerHTML, /Davanti a te \(±15°\)/);
    await until(() => page.get('nearMe.stats.rounds') - before >= 2, 'il ridisegno dopo l\'intervallo');
    assert.ok(page.get('nearMe.stats.rounds') - before <= 3);
    // verso sud (alpha 180): solo FERMA
    page.fire('deviceorientationabsolute', flat(180));
    for (let i = 0; i < 20; i++) page.fire('deviceorientationabsolute', flat(180));
    await until(() => rows(page).join() === String(F), 'cono verso sud');
  } finally { extra = false; }
});

test('bussola: spenta con Esc (focus nella scheda), uscendo dalla scheda e con «Smetti»; listener sempre tolti', async () => {
  try {
    const page = await compassPage();
    page.fireEl('near-compass', 'click');
    page.fire('deviceorientationabsolute', flat(0));
    assert.equal(page.get('nearMe.compass.on'), true);
    const inSheet = { closest: sel => (sel === '#sheet-near' ? {} : null) };
    const e = page.keydown('Escape', inSheet);
    assert.equal(e.defaultPrevented, true);
    assert.equal(page.get('nearMe.compass.on'), false);
    assert.equal(page.winListeners('deviceorientationabsolute'), 0);
    assert.equal(page.document.activeElement, page.el('near-compass'));
    page.fireEl('near-compass', 'click');
    page.get('setSheetTab("area")');
    assert.equal(page.get('nearMe.compass.on'), false);
    assert.equal(page.winListeners('deviceorientationabsolute'), 0);
    page.get('setSheetTab("near")');
    page.fireEl('near-compass', 'click');
    page.fireEl('near-go', 'click');
    assert.equal(page.get('nearMe.compass.on'), false);
    assert.equal(page.winListeners('deviceorientationabsolute'), 0);
    // senza la bussola Esc non fa niente alla scheda
    assert.equal(page.keydown('Escape', inSheet).defaultPrevented, false);
  } finally { extra = false; }
});

test('bussola: spenta anche chiudendo il pannello su telefono e con la scheda nascosta senza GPS acceso', async () => {
  try {
    const page = await compassPage();
    page.fireEl('near-compass', 'click');
    page.fire('deviceorientationabsolute', flat(0));
    assert.equal(page.get('nearMe.compass.on'), true);
    page.setMedia('(max-width: 640px)', true);
    page.get('setStop(1)');
    page.get('setStop(0)');
    assert.equal(page.get('nearMe.compass.on'), false, 'pannello chiuso');
    assert.equal(page.winListeners('deviceorientationabsolute'), 0);
    // compass accesa con nearMe.on falso (stato incoerente): visibilitychange la spegne comunque
    page.get('setStop(1)');
    page.fireEl('near-compass', 'click');
    page.get('nearMe.on = false');
    page.setHidden(true);
    assert.equal(page.get('nearMe.compass.on'), false);
    assert.equal(page.winListeners('deviceorientationabsolute'), 0);
  } finally { extra = false; }
});

test('bussola: nessun evento in 3 s → «Bussola non disponibile»', async () => {
  try {
    const page = await compassPage();
    page.fireEl('near-compass', 'click');
    await until(() => /Bussola non disponibile/.test(page.el('nm-error').textContent), 'nessun sensore');
    assert.equal(page.get('nearMe.compass.on'), false);
    assert.equal(page.winListeners('deviceorientationabsolute'), 0);
  } finally { extra = false; }
});

test('bussola: iPhone, permesso chiesto nel clic; webkitCompassHeading; permesso negato → testo', async () => {
  try {
    let page = await compassPage({ orientation: { ios: true, perm: 'granted' } });
    page.fireEl('near-compass', 'click');
    assert.deepEqual(page.orient.log, ['request'], 'requestPermission chiamata subito, nel clic');
    await until(() => page.get('nearMe.compass.on'), 'bussola accesa dopo il permesso');
    assert.equal(page.winListeners('deviceorientation'), 1);
    page.fire('deviceorientation', { webkitCompassHeading: 0, beta: 10 });
    assert.deepEqual(rows(page), [247300005, 247300006]);
    page.fire('deviceorientation', { alpha: 10, beta: 10, absolute: false });   // non assoluto: ignorato
    page.stop();
    page = await compassPage({ orientation: { ios: true, perm: 'denied' } });
    page.fireEl('near-compass', 'click');
    await until(() => /Permesso dei sensori negato/.test(page.el('nm-error').textContent), 'permesso negato');
    assert.equal(page.get('nearMe.compass.on'), false);
  } finally { extra = false; }
});

test('bussola: #nm-live annuncia solo quando cambia la nave davanti, non a ogni evento', async () => {
  try {
    const page = await compassPage();
    page.fireEl('near-compass', 'click');
    page.fire('deviceorientationabsolute', flat(0));
    assert.match(page.el('nm-live').textContent, /^Davanti: NORD UNO, /);
    page.el('nm-live').textContent = '';
    for (let i = 0; i < 10; i++) page.fire('deviceorientationabsolute', flat(2));
    await sleep(400);
    assert.equal(page.el('nm-live').textContent, '', 'stessa nave: nessun nuovo annuncio');
  } finally { extra = false; }
});
