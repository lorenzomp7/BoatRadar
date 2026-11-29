// Lotto B, punto 56 (parte scheda): la tabella della scheda (#facts) si riscrive solo se il suo HTML cambia; l'età
// della posizione (riga «Ultimo segnale», <tr id="last-seen">) si aggiorna a parte a ogni giro, come la riga «Posizione»
// (#pos-mode). facts() non contiene l'età. Pagina senza browser (test/pagina-helpers.js).
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 10, 29, 10, 0);
const SHIP = 247123450, MIN = 60000;
const state = { ts: T0 - 1000, sog: 8 };
const feature = () => ({ type: 'Feature', mmsi: SHIP, geometry: { type: 'Point', coordinates: [11.1, 44.1] },
  properties: { mmsi: SHIP, name: 'LAGUNA PRIMA', timestampExternal: state.ts, sog: state.sog, cog: 90, navStat: 0 } });
const routes = (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature()] }) };
};
const hms = t => new Date(t).toLocaleTimeString('it-IT');

test('scheda: stesso ts → #facts non riscritta e #last-seen aggiornato; posizione nuova → riscritta', async () => {
  state.ts = T0 - 1000; state.sog = 8;
  const page = startPage({ routes, manualTime: T0, raf: false });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => page.get(`detailState.get(${SHIP})`) === 'failed', 'risposta di /api/vessel');
  // nel browser dataset.mmsi è una stringa (nel DOM finto resterebbe il numero e render rifarebbe sempre tutto)
  page.el('content').dataset.mmsi = String(SHIP);
  // facts() senza l'età: la riga «Ultimo segnale» è un segnaposto, riempito a parte
  assert.match(page.get(`facts(${SHIP})`), /<tr id="last-seen"><\/tr>/);
  assert.doesNotMatch(page.get(`facts(${SHIP})`), /adesso|min fa/);
  // la scheda completa ha la riga con l'età (anche per chi legge #content subito dopo l'apertura)
  assert.match(page.el('content').innerHTML, /<tr id="last-seen"><td>Ultimo segnale<\/td><td><span class="age age-verde" aria-hidden="true"><\/span>adesso \(/);
  await page.tick();
  const gen = page.el('facts').gen;
  page.advance(3 * MIN);   // stessa posizione, 3 minuti dopo
  await page.tick();
  await page.tick();
  assert.equal(page.el('facts').gen, gen, '#facts non riscritta');
  assert.equal(page.el('last-seen').innerHTML,
    `<td>Ultimo segnale</td><td><span class="age age-verde" aria-hidden="true"></span>3 min fa (${hms(state.ts)})</td>`, 'età aggiornata a parte');
  // posizione nuova con un'altra velocità: la tabella cambia e si riscrive
  state.ts = T0 + 3 * MIN - 500; state.sog = 12.5;
  await page.tick();
  assert.ok(page.el('facts').gen > gen, '#facts riscritta');
  assert.match(page.el('facts').innerHTML, /<td>Velocità \/ Rotta<\/td><td>12,5 kn/);
  assert.match(page.el('facts').innerHTML, /<tr id="last-seen"><td>Ultimo segnale<\/td><td><span class="age age-verde" aria-hidden="true"><\/span>adesso \(/,
    'la tabella riscritta porta già l\'età di adesso');
});

// --- Correzioni da revisione (lotto B) --------------------------------------------------------------------------------
test('scheda: «Posizione», ETA relativa e «Viaggio (…, N min fa)» fuori dall\'HTML confrontato, aggiornati a parte', async () => {
  state.ts = T0 - 1000; state.sog = 8;
  const page = startPage({ routes, manualTime: T0, raf: false });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`meta.set(${SHIP}, { name: 'LAGUNA PRIMA', shipType: 70, destination: 'VENEZIA', staticTs: ${T0 - 60 * MIN},
    eta: { month: 11, day: 29, hour: 15, minute: 20 } }); select(${SHIP})`);
  page.el('content').dataset.mmsi = String(SHIP);
  // facts() con i segnaposto, senza i testi che cambiano col tempo
  const f = page.get(`facts(${SHIP})`);
  assert.match(f, /<td id="pos-mode"><\/td>/);
  assert.match(f, /<td>ETA<\/td><td id="eta-val"><\/td>/);
  assert.match(f, /<th colspan="2" scope="rowgroup" id="voyage-title"><\/th>/);
  assert.doesNotMatch(f, /tra \d+ h|min fa|ultimo segnale/);
  // la scheda mostrata li ha già
  const shown = page.get(`fillLive(facts(${SHIP}), liveParts(${SHIP}))`);
  assert.match(shown, /<td>ETA<\/td><td id="eta-val">29 nov 2026, 15:20 UTC \(tra 5 h 20 min\)<\/td>/);
  assert.match(shown, /<th colspan="2" scope="rowgroup" id="voyage-title">Viaggio \(dichiarato dalla nave, 1 h fa\)<\/th>/);
  assert.match(shown, /<td id="pos-mode">ultimo segnale<\/td>/);
  await page.tick();
  page.el('eta-val').innerHTML = page.get(`liveParts(${SHIP})['eta-val']`);
  const gen = page.el('facts').gen;
  page.advance(10 * MIN);   // stessa posizione e stessi dati statici, 10 minuti dopo
  await page.tick();
  assert.equal(page.el('facts').gen, gen, '#facts non riscritta per l\'ETA o l\'età del viaggio');
  assert.equal(page.el('eta-val').innerHTML, '29 nov 2026, 15:20 UTC (tra 5 h 10 min)', 'ETA relativa aggiornata a parte');
  assert.equal(page.el('voyage-title').innerHTML, 'Viaggio (dichiarato dalla nave, 1 h 10 min fa)', 'età del viaggio aggiornata a parte');
});

test('scheda: i testi dei segnaposto entrano come testo, mai come modelli di replace ($&, $\')', async () => {
  state.ts = T0 - 1000; state.sog = 8;
  const page = startPage({ routes, manualTime: T0, raf: false });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`positionWords = () => "x $& y $' z"`);
  const shown = page.get(`fillLive(facts(${SHIP}), liveParts(${SHIP}))`);
  assert.match(shown, /<td id="pos-mode">x \$&amp; y \$&#39; z<\/td>/);
});
