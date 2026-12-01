// Gruppo 5, lotto B, punto 80: mappa con lettore di schermo e tastiera nella pagina (boatradar.html) senza browser
// (test/pagina-helpers.js). #map con role="region", aria-roledescription «mappa» e la guida #map-help; annunci in #map-live
// solo dopo spostamenti partiti dalla tastiera (frecce, + e − con il focus su #map) o dai pulsanti di zoom, 500 ms dopo
// l'ultimo, con le navi in vista; mai per «Segui», trascinamenti o giri. Invio o Spazio sulla mappa = navi sotto il mirino
// (#map-cross, centro dell'area libera) col raggio del dito. Scheda aperta: focus sul titolo (#panel-head, tabindex -1), Esc la chiude
// e il focus torna a chi l'ha aperta. Frecce, Home e Fine nelle liste dell'elenco. Ogni pulsante con sola icona ha un nome.
// Logica in test/tastiera-logica.test.js; nel browser keys_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const A = 247100001, B = 247100002, C = 247100003;
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// la mappa finta proietta 1e5 px per grado attorno a 44 N 11 E (500, 400 = 44 N 11 E): A e B a 3 px dal centro, C lontana
const world = now => [
  ship(A, 44.00002, 11.00002, { name: 'ALFA', shipType: 70, sog: 5, cog: 90, timestampExternal: now() - 1000 }),
  ship(B, 43.99998, 10.99998, { name: 'BRAVO', shipType: 80, sog: 0, timestampExternal: now() - 1000 }),
  ship(C, 44.002, 11.002, { name: 'CHARLIE', shipType: 70, sog: 5, cog: 90, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 3, features: world(now) }) };
};
const live = page => page.el('map-live').textContent;
async function ready(opts = {}) {
  const page = startPage({ routes, trackView: true, ...opts });
  await until(() => page.markers().size === 3, 'navi');
  await sleep(20);
  return page;
}

test('HTML: #map regione «mappa» con la guida; #map-cross e #map-live; ogni pulsante con sola icona ha un nome', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  assert.match(html, /<div id="map" role="region" aria-roledescription="mappa" aria-label="Mappa delle navi" aria-describedby="map-help"><\/div>/);
  assert.match(html, /<p id="map-help" class="sr-only">Frecce: sposta la mappa\. \+ e −: zoom\. Invio: navi sotto il mirino\.<\/p>/);
  assert.match(html, /<div id="map-cross" aria-hidden="true"><\/div>/);
  assert.match(html, /<div id="map-live" class="sr-only" aria-live="polite"><\/div>/);
  const body = html.split('<body>')[1].split('<script')[0];
  const nameless = [];
  for (const m of body.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    if (/aria-label(ledby)?=/.test(m[1])) continue;
    const text = m[2].replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, 'x').trim();
    if (!/[A-Za-zÀ-ÿ0-9]/.test(text)) nameless.push(m[0].slice(0, 80));
  }
  assert.deepEqual(nameless, []);
});

test('freccia destra sulla mappa → «Mappa spostata di … a est · 3 navi in vista»; «+» → «Zoom 7 di 18»', async () => {
  const page = await ready({ zoom: 6 });
  page.el('map').focus();
  page.setCenter({ lat: 44, lng: 11 });
  page.dispatch('map', 'keydown', { key: 'ArrowRight', target: page.el('map') });
  page.setCenter({ lat: 44, lng: 11.5 });
  page.map.fire('moveend');
  assert.equal(live(page), '', 'non subito: 500 ms di quiete');
  await until(() => live(page) !== '', 'annuncio', 2000);
  assert.match(live(page), /^Mappa spostata di \d+ NM a est · 3 navi in vista$/);
  page.dispatch('map', 'keydown', { key: '+', target: page.el('map') });
  page.setZoom(7);
  page.map.fire('moveend');
  await until(() => /^Zoom 7 di 18/.test(live(page)), 'annuncio dello zoom', 2000);
  assert.equal(live(page), 'Zoom 7 di 18 · 3 navi in vista');
});

test('revisione 10: l\'annuncio che aspetta il giro arriva anche se il giro fallisce (vista e Baltico in errore)', async () => {
  let down = false;
  const page = await ready({ zoom: 6, routes: (url, now) => (down && (url.startsWith('/api/locations?') || url.includes('digitraffic'))
    ? { status: 500, body: { error: 'giù' } } : routes(url, now)) });
  down = true;
  // annuncio pronto che aspetta il giro (la vista nuova non era ancora stata chiesta quando la mappa si è fermata)
  page.get('mapKeys.words = "Mappa spostata di 10 NM a est"; mapKeys.waitRound = true');
  await page.tick();
  assert.match(page.el('status').textContent, /^Errore dati AIS/, 'il giro è fallito');
  await until(() => live(page) !== '', 'annuncio dopo il giro fallito', 2000);
  assert.equal(live(page), 'Mappa spostata di 10 NM a est · 3 navi in vista');
  assert.equal(page.get('mapKeys.waitRound'), false);
});

test('pulsanti di zoom → annuncio; moveend da «Segui», trascinamenti o giri → nessun annuncio', async () => {
  const page = await ready({ zoom: 6 });
  page.map.fire('moveend');
  page.get(`select(${A}); setFollow(true)`);
  page.map.fire('moveend');
  await page.tick();
  await sleep(80);
  assert.equal(live(page), '');
  // clic su «Ingrandisci»/«Riduci» (delegato sul contenitore dei pulsanti di zoom di Leaflet)
  page.fireEl('.leaflet-control-zoom', 'click', { target: { closest: sel => (/leaflet-control-zoom-(in|out)/.test(sel) ? {} : null) } });
  page.setZoom(5);
  page.map.fire('moveend');
  await until(() => /^Zoom 5 di 18/.test(live(page)), 'annuncio', 2000);
});

test('Invio sulla mappa con due navi sotto il mirino → popup con il focus sulla prima riga; con una → scheda e focus sul titolo; Esc → focus sulla mappa', async () => {
  const page = await ready({ zoom: 14 });
  page.el('map').focus();
  const e = page.dispatch('map', 'keydown', { key: 'Enter', target: page.el('map') });
  assert.equal(e.defaultPrevented, true);
  assert.ok(page.map._popup, 'popup «N navi qui»');
  assert.deepEqual(page.map._popup.rows().map(Number).sort(), [A, B]);
  page.map.closePopup();
  // una nave sola sotto il mirino (C al centro)
  const far = await ready({ zoom: 14, project: ll => ({ x: 500 + (ll.lng - 11.002) * 1e5, y: 400 - (ll.lat - 44.002) * 1e5 }) });
  far.el('map').focus();
  far.dispatch('map', 'keydown', { key: ' ', target: far.el('map') });
  assert.equal(far.get('selected'), C);
  assert.equal(far.document.activeElement, far.el('panel-head'), 'focus sul titolo della scheda (#panel-head, tabindex -1)');
  far.keydown('Escape');
  assert.equal(far.el('panel').style.display, 'none');
  assert.equal(far.document.activeElement, far.el('map'), 'il focus torna alla mappa');
});

test('Invio senza navi sotto il mirino → «Nessuna nave sotto il mirino»', async () => {
  const page = await ready({ zoom: 14, project: ll => ({ x: 5000 + ll.lng, y: 5000 + ll.lat }) });
  page.el('map').focus();
  page.dispatch('map', 'keydown', { key: 'Enter', target: page.el('map') });
  assert.equal(page.get('selected'), null);
  await until(() => live(page) === 'Nessuna nave sotto il mirino', 'annuncio');
});

test('revisione 5 e 6: Invio sulla nave già aperta → «Scheda di …», mai «Nessuna nave»; Invio sulla mappa non vibra', async () => {
  const vib = [];
  const far = await ready({ zoom: 14, nav: { vibrate: ms => { vib.push(ms); return true; } },
    project: ll => ({ x: 500 + (ll.lng - 11.002) * 1e5, y: 400 - (ll.lat - 44.002) * 1e5 }) });
  far.el('map').focus();
  far.dispatch('map', 'keydown', { key: 'Enter', target: far.el('map') });
  assert.equal(far.get('selected'), C);
  far.el('map').focus();
  far.dispatch('map', 'keydown', { key: 'Enter', target: far.el('map') });   // la stessa nave, scheda già aperta
  assert.equal(far.get('selected'), C);
  await until(() => live(far) !== '', 'annuncio');
  assert.equal(live(far), 'Scheda di CHARLIE');
  assert.deepEqual(vib, [], 'Invio non è un dito: nessuna vibrazione (il raggio del dito sì)');
  assert.equal(far.get('pick({ x: 500, y: 400 }, true, false)'), 'select', 'pick dice com\'è andata');
  assert.equal(far.get('pick({ x: 4000, y: 4000 }, true, false)'), null);
});

test('revisione 3: aprire la scheda non ruba il focus a un campo di testo né senza un gesto (?mmsi= all\'avvio, notifica)', async () => {
  // ?mmsi= all'avvio: la scheda si apre, il focus resta dov'era (nessun gesto)
  const link = await ready({ zoom: 14, href: `http://localhost:8765/?mmsi=${A}` });
  assert.equal(link.get('selected'), A);
  assert.equal(link.el('panel').style.display, 'block');
  assert.notEqual(link.document.activeElement, link.el('panel-head'), 'all\'avvio il focus non si sposta');
  // scelta da codice senza un gesto recente (clic su una notifica, risultato arrivato dopo un await): niente focus
  const page = await ready({ zoom: 14, manualTime: Date.UTC(2026, 11, 1, 10, 0, 0), raf: false });
  page.el('list').focus();
  page.advance(5000);
  page.get(`select(${C})`);
  assert.equal(page.document.activeElement, page.el('list'), 'senza gesto il focus resta');
  page.get('closePanel()');
  // con un gesto appena fatto (tasto) il focus va al titolo
  page.el('list').focus();
  page.keydown('Enter');
  page.get(`select(${C})`);
  assert.equal(page.document.activeElement, page.el('panel-head'));
  page.get('closePanel()');
  // con il focus nel campo di ricerca (o un altro campo di testo) mai, anche dopo un gesto
  const q = page.el('q');
  q.tagName = 'INPUT';
  q.focus();
  page.keydown('Enter');
  page.get(`select(${B})`);
  assert.equal(page.document.activeElement, q, 'il campo di ricerca tiene il focus');
  page.get('closePanel()');
  const alias = page.el('fav-alias');
  alias.tagName = 'INPUT';
  alias.focus();
  page.keydown('a');
  page.get(`select(${A})`);
  assert.equal(page.document.activeElement, alias);
});

test('frecce su e giù, Home e Fine fra le righe dell\'elenco; nelle zone e nelle viste la stessa colonna', async () => {
  const page = await ready();
  const rowsOf = n => Array.from({ length: n }, (_, i) => ({ i, tabIndex: 0, focus() { page.document.activeElement = this; }, contains(x) { return x === this; } }));
  const rows = rowsOf(4);
  page.el('list').querySelectorAll = () => rows;
  const key = (id, k, target) => page.dispatch(id, 'keydown', { key: k, target });
  key('list', 'ArrowDown', rows[0]);
  assert.equal(page.document.activeElement, rows[1]);
  key('list', 'End', rows[1]);
  assert.equal(page.document.activeElement, rows[3]);
  key('list', 'ArrowDown', rows[3]);
  assert.equal(page.document.activeElement, rows[3], 'in fondo resta in fondo');
  key('list', 'Home', rows[3]);
  assert.equal(page.document.activeElement, rows[0]);
  const e = key('list', 'ArrowUp', rows[0]);
  assert.equal(e.defaultPrevented, true);
  // tabindex mobile: solo la riga col focus entra con Tab
  page.dispatch('list', 'focusin', { target: rows[2] });
  assert.deepEqual(rows.map(r => r.tabIndex), [-1, -1, 0, -1]);
  // zone: righe con più pulsanti, la freccia va al pulsante della stessa colonna
  const zrow = () => { const r = { buttons: [], contains(x) { return this.buttons.includes(x); }, querySelectorAll() { return this.buttons; } };
    r.buttons = [0, 1, 2].map(() => ({ focus() { page.document.activeElement = this; } })); return r; };
  const zr = [zrow(), zrow()];
  page.el('zone-list').querySelectorAll = () => zr;
  key('zone-list', 'ArrowDown', zr[0].buttons[2]);
  assert.equal(page.document.activeElement, zr[1].buttons[2]);
});
