// Lotto B, punto 76: stati di caricamento della pagina (boatradar.html) senza browser (test/pagina-helpers.js). Scheda con
// /api/vessel lento: barre grigie (.sk, «in caricamento» per i lettori di schermo) in Tipo, Dimensioni, IMO, Nominativo,
// gruppo Viaggio e titolo senza nome, #facts con aria-busy, velocità e stato subito; poi i dati. /api/vessel in errore o
// senza dati: il testo di attesa di prima. Prima del primo giro finito: 5 righe grigie nell'elenco (aria-busy) e «Carico
// le navi…». Nel browser: passo 2 bis di tools/smoke-browser.sh (/api/vessel rallentato).
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 10, 29, 10, 0);
const SHIP = 247123450, NONAME = 247000111;
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, timestampExternal: T0 - 1000, ...props } });
const FEATURES = [ship(SHIP, 44.1, 11.1, { name: 'LAGUNA PRIMA', sog: 8, cog: 90, navStat: 0 }), ship(NONAME, 44.2, 11.2, { sog: 2, cog: 10 })];
const STATIC = { mmsi: SHIP, name: 'LAGUNA PRIMA', shipType: 70, imo: 9074729, callSign: 'IABC1', length: 150, width: 22,
  destination: 'VENEZIA', staticTs: T0 - 60000 };
// vessel: risposta di /api/vessel ({ body, delay, status }); locDelay: ritardo della vista (ms veri)
// features: posizioni della vista (con ora vera e timeScale vanno date rispetto all'ora vera, non a T0)
function routes({ vessel = { body: STATIC, delay: 150 }, locDelay = 0, features = FEATURES } = {}) {
  return (url, now) => {
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?')) return vessel;
    if (url.startsWith('/api/locations?')) return { delay: locDelay, body: () => ({ type: 'FeatureCollection', total: 2, features }) };
  };
}
const SK = '<span class="sk" aria-hidden="true"></span><span class="sr-only">in caricamento</span>';
const cell = (html, key) => new RegExp(`<td>${key}</td><td[^>]*>(.*?)</td>`).exec(html)?.[1];
const ready = async page => { await until(() => page.markers().size === 2 && /in mappa/.test(page.status()), 'primo giro'); return page; };

test('scheda con /api/vessel lento: barre grigie e aria-busy, velocità subito; poi i dati', async () => {
  const page = await ready(startPage({ routes: routes(), manualTime: T0, raf: false }));
  page.get(`select(${SHIP})`);
  let html = page.get(`facts(${SHIP})`);
  for (const k of ['Tipo', 'Dimensioni', 'IMO', 'Nominativo']) assert.equal(cell(html, k), SK, k);
  assert.match(html, /<th colspan="2" scope="rowgroup">Viaggio<\/th>/, 'gruppo Viaggio con le barre');
  assert.equal(cell(html, 'Prossimo porto'), SK);
  assert.equal(cell(html, 'MMSI'), String(SHIP), 'MMSI e bandiera subito');
  assert.equal(cell(html, 'Bandiera'), 'Italia');
  assert.match(cell(html, 'Velocità / Rotta'), /8,0 kn/, 'velocità subito');
  assert.doesNotMatch(html, /non sono ancora arrivati/, 'niente testo di attesa durante il caricamento');
  assert.equal(page.el('facts').attributes['aria-busy'], 'true');
  assert.match(page.el('panel-head').innerHTML, /<h2>LAGUNA PRIMA<\/h2>/, 'il nome della vista c\'è già: niente barra nel titolo');
  assert.match(page.el('panel-head').innerHTML, /<div class="sub" id="sub"><span class="sk"/, 'tipo del sottotitolo in caricamento');
  await until(() => page.get(`detailState.get(${SHIP})`) === 'done', 'dati statici arrivati');
  await sleep(20);
  html = page.get(`facts(${SHIP})`);
  assert.doesNotMatch(html, /class="sk"/);
  assert.equal(cell(html, 'IMO'), '9074729');
  assert.equal(cell(html, 'Prossimo porto'), 'VENEZIA');
  assert.equal(page.el('facts').attributes['aria-busy'], 'false');
  assert.match(page.el('panel-head').innerHTML, /<div class="sub" id="sub">Nave cargo · bandiera Italia/);
});

test('scheda senza nome mentre carica: barra nel titolo con «Nome in caricamento»; poi il nome', async () => {
  const page = await ready(startPage({ routes: routes({ vessel: { body: { ...STATIC, mmsi: NONAME, name: 'SENZA NOME PRIMA' }, delay: 150 } }),
    manualTime: T0, raf: false }));
  page.get(`select(${NONAME})`);
  assert.match(page.el('panel-head').innerHTML, /<h2><span class="sk sk-title" aria-hidden="true"><\/span><span class="sr-only">Nome in caricamento<\/span><\/h2>/);
  await until(() => /<h2>SENZA NOME PRIMA<\/h2>/.test(page.el('panel-head').innerHTML), 'nome nel titolo');
});

test('scheda: /api/vessel 404 o senza dati → il testo di attesa di prima, nessuna barra', async () => {
  for (const vessel of [{ status: 404 }, { body: null }, { fail: true }]) {
    const page = await ready(startPage({ routes: routes({ vessel }), manualTime: T0, raf: false }));
    page.get(`select(${NONAME})`);
    await until(() => page.get(`detailState.get(${NONAME})`) === 'failed', 'caricamento non riuscito');
    const html = page.get(`facts(${NONAME})`);
    assert.doesNotMatch(html, /class="sk"/, JSON.stringify(vessel));
    assert.match(html, /non sono ancora arrivati: le navi li trasmettono ogni 6 minuti/);
    assert.equal(page.el('facts').attributes['aria-busy'], 'false');
    assert.match(page.el('panel-head').innerHTML, /<h2>Senza nome<\/h2>/);
    // ai giri dopo si riprova, ma senza tornare alle barre (niente lampeggio a ogni giro)
    await page.tick();
    assert.doesNotMatch(page.get(`facts(${NONAME})`), /class="sk"/);
    page.stop();
  }
});

test('prima del primo giro: 5 righe grigie nell\'elenco con aria-busy e «Carico le navi…»; poi le navi', async () => {
  const page = startPage({ routes: routes({ locDelay: 300 }), manualTime: T0, raf: false });
  page.get('setList(true)');
  assert.equal(page.el('sheet-count').textContent, 'Carico le navi…');
  assert.equal(page.el('list').attributes['aria-busy'], 'true');
  assert.equal([...page.el('list').innerHTML.matchAll(/<li class="skrow" aria-hidden="true">/g)].length, 5);
  await ready(page);
  assert.equal(page.el('list').attributes['aria-busy'], 'false');
  assert.doesNotMatch(page.el('list').innerHTML, /skrow/);
  assert.match(page.el('sheet-count').textContent, /^2 navi in quest'area/);
});

test('riga di stato iniziale: una barra e «Carico le navi…» per i lettori di schermo; il pannello dice «Carico le navi…»', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  assert.match(html, /<span id="status"><span class="sk sk-status" aria-hidden="true"><\/span><span class="sr-only">Carico le navi…<\/span><\/span>/);
  assert.match(html, /<span id="sheet-count">Carico le navi…<\/span>/);
  // barre ferme con prefers-reduced-motion
  assert.match(html, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.sk \{ animation:none; \}/);
});

// --- Correzioni da revisione (lotto B) --------------------------------------------------------------------------------
test('primo giro fallito (server e Baltico giù): niente barre né aria-busy nell\'elenco, «Nessun dato: …» al posto di «sposta la mappa»', async () => {
  const down = url => {
    if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { fail: true };
    if (url.startsWith('/api/')) return { fail: true };
  };
  const page = startPage({ routes: down, manualTime: T0, raf: false });
  page.get('setList(true)');
  await until(() => /^Errore dati AIS/.test(page.status()), 'primo giro fallito');
  assert.equal(page.el('list').attributes['aria-busy'], 'false');
  assert.doesNotMatch(page.el('list').innerHTML, /skrow/);
  assert.equal(page.el('list').innerHTML, '<li class="empty">Nessun dato: né il server né il Baltico rispondono.</li>');
  assert.equal(page.el('sheet-count').textContent, 'Nessun dato');
  assert.doesNotMatch(page.el('list').innerHTML, /sposta la mappa/);
});

test('/api/vessel che non risponde: dopo 20 s stato «failed», niente barre né aria-busy per sempre', async () => {
  // ora vera accelerata: le posizioni sono di 1 s prima dell'avvio, altrimenti (con T0 fisso) scadrebbero col passare dei giorni
  const fresh = FEATURES.map(f => ({ ...f, properties: { ...f.properties, timestampExternal: Date.now() - 1000 } }));
  const page = await ready(startPage({ routes: routes({ vessel: { hang: true }, features: fresh }), timeScale: 200 }));
  page.get(`select(${NONAME})`);
  assert.equal(page.el('facts').attributes['aria-busy'], 'true');
  const t0 = page.pageNow();
  await until(() => page.get(`detailState.get(${NONAME})`) === 'failed', 'caricamento non riuscito', 3000);
  assert.ok(page.pageNow() - t0 >= 20000 - 400, `dopo ~20 s (${page.pageNow() - t0} ms)`);
  await until(() => page.el('facts').attributes['aria-busy'] === 'false', 'aria-busy tolto');
  assert.doesNotMatch(page.get(`facts(${NONAME})`), /class="sk"/);
  assert.ok(page.requests.some(r => r.url.startsWith('/api/vessel?') && r.outcome === 'annullata'), 'richiesta annullata');
});
