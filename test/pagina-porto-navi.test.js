// Punti 38 e 70: pagina del porto (o della rada) nella pagina senza browser: ingressi dalla scheda («Navi in questo porto» /
// «… in questa rada» in «Viaggi e storico», «Navi in arrivo e in porto» nella riga «Porto»), tre gruppi in arrivo / in porto /
// partite di recente, clic su una riga → scheda della nave, testi AIS sempre con esc(), server senza archivio, Esc.
// Funzioni pure: test/porto-logica.test.js. Nel browser: «porto» di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const PORTI = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vendor/unlocode/porti.json'), 'utf8'));
const MAIN = 247300001, OTHER = 247300002;
const T = (d, h = 12, mi = 0) => Date.UTC(2026, 11, d, h, mi);
const feature = (mmsi, name, now, lat = 44.4, lon = 8.9) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, name, shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 1000 } });
const PORT_RESP = now => ({ code: 'ITGOA', name: 'Genova', kind: null, archive: true, ok: true, time: now(),
  arriving: [[OTHER, 'IN ARRIVO', 70, now() + 26 * 3600e3]],
  inPort: [[MAIN, '<img src=x onerror=alert(1)>', 80, now() - 2 * 86400e3]],
  departed: [[247300003, 'PARTITA', 60, now() - 3 * 3600e3]], counts: { inPort: 1, arriving: 1, departed: 1 } });
const RADA_RESP = now => ({ code: 'Z111', name: 'Rada 40,00° N 5,00° E', kind: 'rada', archive: true, ok: true, time: now(),
  arriving: [], inPort: [[MAIN, 'ALFA', 70, now() - 86400e3]], departed: [], counts: { inPort: 1, arriving: 0, departed: 0 } });
function mk({ inPort = { code: 'ITGOA', name: 'Genova', cc: 'IT', since: Date.now() - 2 * 86400e3 }, port = PORT_RESP, calls = [], archive = true } = {}) {
  return (url, now) => {
    if (url.startsWith('vendor/unlocode/porti.json')) return { body: PORTI };
    if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?')) return { body: null };
    if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: [feature(MAIN, 'ARCHIVIO', now), feature(OTHER, 'IN ARRIVO', now, 44.41, 8.91)] }) };
    if (url === `/api/nave/${MAIN}/storia`) return { body: archive ? { mmsi: MAIN, archive: true, ok: true, first: T(1), last: T(12), cambi: [] } : { mmsi: MAIN, archive: false } };
    if (url === `/api/nave/${MAIN}/viaggi`) return { body: archive ? { mmsi: MAIN, archive: true, ok: true, inPort, viaggi: [] } : { mmsi: MAIN, archive: false } };
    const m = /^\/api\/porto\/([A-Z0-9]+)$/.exec(url);
    if (m) { calls.push(url); return typeof port === 'function' ? { body: () => port(now) } : port; }
  };
}
const body = page => page.el('history-body').innerHTML;
const content = page => page.el('content').innerHTML;
const opened = async page => { await until(() => page.markers().size === 2, 'due navi'); page.get(`select(${MAIN})`); };
const clickOpen = (page, code) => page.fireEl('content', 'click', { target: { closest: sel => (sel.includes('data-port-open') ? { dataset: { portOpen: code } } : null) } });
const clickShip = (page, mmsi) => page.fireEl('content', 'click', { target: { closest: sel => (sel.includes('data-port-ship') ? { dataset: { portShip: String(mmsi) } } : null) } });

test('«Viaggi e storico»: con la nave in porto il pulsante «Navi in questo porto»; in rada «Navi in questa rada»; senza inPort o senza archivio nessuno', async () => {
  let page = startPage({ routes: mk() });
  await opened(page);
  await until(() => /In porto a Genova/.test(body(page)), 'viaggi');
  assert.match(body(page), /<button type="button" class="portbtn" data-port-open="ITGOA">Navi in questo porto<\/button>/);
  page.stop(); open.pop();
  page = startPage({ routes: mk({ inPort: { code: 'Z111', name: 'Rada 40,00° N 5,00° E', cc: null, kind: 'rada', since: Date.now() - 2 * 86400e3 } }) });
  await opened(page);
  await until(() => /In rada da 2 g/.test(body(page)), 'rada');
  assert.match(body(page), /data-port-open="Z111">Navi in questa rada<\/button>/);
  page.stop(); open.pop();
  page = startPage({ routes: mk({ inPort: null }) });
  await opened(page);
  await until(() => /Nessun viaggio registrato/.test(body(page)), 'nessun viaggio');
  assert.doesNotMatch(body(page), /data-port-open/);
  page.stop(); open.pop();
  page = startPage({ routes: mk({ archive: false }) });
  await opened(page);
  await until(() => /Viaggi solo sul server principale/.test(body(page)), 'senza archivio');
  assert.doesNotMatch(body(page), /data-port-open/);
});

test('clic su «Navi in questo porto»: pannello senza nave né «Segui»/«Condividi», tre gruppi in ordine, righe con i dati AIS ripuliti', async () => {
  const calls = [];
  const page = startPage({ routes: mk({ calls }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'ITGOA');
  assert.equal(page.get('selected'), null, 'nessuna nave scelta');
  assert.equal(page.el('panel-actions').hidden, true);
  assert.equal(page.el('panel').style.display, 'block');
  await until(() => /In porto \(1\)/.test(content(page)), 'pagina del porto');
  assert.equal(calls.length, 1);
  assert.match(page.el('panel-head').innerHTML, /<h2>Genova \(ITGOA\)<\/h2>/);
  const html = content(page);
  assert.ok(html.indexOf('In arrivo (1)') < html.indexOf('In porto (1)') && html.indexOf('In porto (1)') < html.indexOf('Partite di recente, ultime 24 h (1)'));
  assert.match(html, /<button type="button" class="prow" data-port-ship="247300002">IN ARRIVO · Nave cargo · ETA /);
  assert.match(html, /data-port-ship="247300003">PARTITA · Nave passeggeri · partita 3 h fa/);
  // dato AIS con HTML: mai nel DOM come tag
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('clic su una riga → scheda di quella nave (select), la pagina del porto non resta; una risposta tardiva non la riscrive', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const page = startPage({ routes: mk({ port: { body: () => gate.then(() => PORT_RESP(() => Date.now())) } }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'ITGOA');
  assert.match(content(page), /Carico/);
  release();
  await until(() => /data-port-ship/.test(content(page)), 'righe');
  clickShip(page, OTHER);
  assert.equal(page.get('selected'), OTHER);
  assert.equal(page.get('portPage.code'), null);
  assert.equal(page.el('panel-actions').hidden, false);
  assert.doesNotMatch(content(page), /data-port-ship/);
  // MMSI non valido nel pulsante: niente
  clickShip(page, 'abc');
  assert.equal(page.get('selected'), OTHER);
});

test('chiudere con Esc dalla pagina del porto: pannello chiuso e richiesta annullata; una risposta tardiva non lo riapre', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const page = startPage({ routes: mk({ port: { body: () => gate.then(() => PORT_RESP(() => Date.now())) } }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'ITGOA');
  page.keydown('Escape');
  assert.equal(page.el('panel').style.display, 'none');
  assert.equal(page.get('portPage.code'), null);
  release();
  await new Promise(r => setTimeout(r, 50));
  assert.equal(page.el('panel').style.display, 'none');
  assert.doesNotMatch(content(page), /data-port-ship/);
});

test('rada: titolo con il nome, gruppo «In rada», «in arrivo» vuoto; server senza archivio e errore: testi di ripiego', async () => {
  let page = startPage({ routes: mk({ port: RADA_RESP, inPort: { code: 'Z111', name: 'x', cc: null, kind: 'rada', since: Date.now() - 86400e3 } }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'Z111');
  await until(() => /In rada \(1\)/.test(content(page)), 'rada');
  assert.match(page.el('panel-head').innerHTML, /<h2>Rada 40,00° N 5,00° E<\/h2>/);
  assert.match(content(page), /In arrivo \(0\)<\/h3>\s*<p class="note">Nessuna nave\.<\/p>/);
  page.stop(); open.pop();
  page = startPage({ routes: mk({ port: { body: { code: 'ITGOA', archive: false } } }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'ITGOA');
  await until(() => /solo sul server principale/.test(content(page)), 'archive:false');
  page.stop(); open.pop();
  page = startPage({ routes: mk({ port: { status: 500, body: { error: 'x' } } }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'ITGOA');
  await until(() => /non disponibile ora/.test(content(page)), 'errore');
  // codice non valido nel pulsante: niente richiesta
  const calls = [];
  page.stop(); open.pop();
  page = startPage({ routes: mk({ calls }) });
  await opened(page);
  clickOpen(page, '../../x');
  clickOpen(page, 'itgoa');
  assert.equal(calls.length, 0);
});

test('riga «Porto» della destinazione: «Navi in arrivo e in porto» solo con un porto trovato senza «Forse»', async () => {
  const page = startPage({ routes: mk() });
  await until(() => page.markers().size === 2, 'due navi');
  page.get(`meta.set(${MAIN}, ${JSON.stringify({ name: 'ARCHIVIO', destination: 'GENOVA', staticTs: 1 })}); select(${MAIN})`);
  const facts = () => page.get('selected != null ? fillLive(facts(selected), liveParts(selected)) : ""');
  await until(() => /ITGOA/.test(facts()), 'porto');
  assert.match(facts(), /<button type="button" class="portbtn" data-port-open="ITGOA">Navi in arrivo e in porto<\/button>/);
  page.get(`meta.set(${MAIN}, ${JSON.stringify({ name: 'ARCHIVIO', destination: 'ZZZZZ SCONOSCIUTO', staticTs: 1 })}); render(${MAIN}, true)`);
  await page.tick();
  assert.doesNotMatch(facts(), /data-port-open/);
});

// giro di correzioni 1: il focus non resta sul body quando il pulsante premuto sparisce, e la zona scaduta ha il suo testo
test('focus: aprendo la pagina del porto, a risposta arrivata e dopo il clic su una riga → #panel-head (come «Navi vicine»)', async () => {
  const page = startPage({ routes: mk() });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'ITGOA');
  await until(() => /data-port-ship/.test(content(page)), 'righe');
  assert.equal(page.document.activeElement?.id, 'panel-head');
  assert.equal(page.document.activeElement.tabIndex, -1);
  page.document.activeElement.blur?.();
  clickShip(page, OTHER);
  assert.equal(page.get('selected'), OTHER);
  assert.equal(page.document.activeElement?.id, 'panel-head');
});

// secondo giro: la risposta in ritardo non porta via il focus a chi nel frattempo è passato altrove
test('focus: se durante l\'attesa l\'utente è sulla mappa o sulla legenda resta lì; dal body o da un elemento tolto va a #panel-head', async () => {
  const slow = { body: PORT_RESP(() => Date.now()), delay: 150 };
  for (const id of ['map', 'legend']) {
    const page = startPage({ routes: mk({ port: slow }) });
    await opened(page);
    await until(() => /data-port-open/.test(body(page)), 'pulsante');
    clickOpen(page, 'ITGOA');
    const target = page.el(id);
    target.focus();
    assert.equal(page.document.activeElement, target);
    await until(() => /data-port-ship/.test(content(page)), 'righe');
    assert.equal(page.document.activeElement, target, `il focus resta su #${id}`);
    page.stop(); open.pop();
  }
  for (const make of [() => page => page.document.body, () => () => ({ tagName: 'BUTTON', isConnected: false })]) {
    const page = startPage({ routes: mk({ port: slow }) });
    await opened(page);
    await until(() => /data-port-open/.test(body(page)), 'pulsante');
    clickOpen(page, 'ITGOA');
    page.document.activeElement = make()(page);
    await until(() => /data-port-ship/.test(content(page)), 'righe');
    assert.equal(page.document.activeElement?.id, 'panel-head');
    page.stop(); open.pop();
  }
});

test('zona scaduta: 404 con { gone: true } → «Zona non più disponibile.» (non righe vuote), anche senza il corpo JSON → «non disponibile ora»', async () => {
  let page = startPage({ routes: mk({ port: { status: 404, errorBody: true, body: { code: 'Z111', archive: true, ok: false, gone: true, error: 'zona non trovata' } } }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'Z111');
  await until(() => /Zona non più disponibile/.test(content(page)), 'zona scaduta');
  assert.doesNotMatch(content(page), /data-port-ship|Nessuna nave/);
  page.stop(); open.pop();
  page = startPage({ routes: mk({ port: { status: 404, errorBody: true, body: 'non json' } }) });
  await opened(page);
  await until(() => /data-port-open/.test(body(page)), 'pulsante');
  clickOpen(page, 'ITGOA');
  await until(() => /non disponibile ora/.test(content(page)), 'testo di ripiego');
});
