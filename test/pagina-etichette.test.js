// Lotto C (media-4, punti 30, 60, 77): etichette con i nomi delle navi nella pagina (boatradar.html), senza browser
// (test/pagina-helpers.js: la mappa finta proietta 1e5 px per grado attorno a 44 N 11 E). Il calcolo (computeLabels)
// scrive marker.options.label con setLabel; qui si leggono le etichette, i calcoli fatti (labels.stats.runs) e le
// etichette scritte (labels.stats.sets). Nel browser vero: labels_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:etichette';
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// tre navi a 100-300 px l'una dall'altra (1e5 px per grado), dentro la vista finta (10-12 E, 43-45 N)
const world = now => [
  ship(247100001, 44.000, 11.000, { name: 'ALFA', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247100002, 44.002, 11.002, { name: 'BRAVO', shipType: 80, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(247100003, 43.998, 11.003, { name: 'CHARLIE', shipType: 37, sog: 5, cog: 200, navStat: 0, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 3, features: world(now) }) };
};
const label = (page, mmsi) => page.get(`markers.get(${mmsi})?.marker.options.label || null`);
const labelled = page => [...page.markers()].filter(([, m]) => m.marker.options.label).map(([k]) => k).sort();
const runs = page => page.get('labels.stats.runs');
// un calcolo dopo l'ultima richiesta (50 ms dell'ora della pagina, 5 ms veri): aspetta che la coda si svuoti
const settled = page => until(() => !page.get('labels.timer'), 'coda delle etichette vuota');
const zoomTo = async (page, z) => { page.setZoom(z); page.map.fire('moveend'); await settled(page); };

test('punto 30: a zoom 12 nessuna etichetta, a zoom 13 il nome accanto a ogni nave', async () => {
  const page = startPage({ routes, zoom: 12 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 12);
  assert.deepEqual(labelled(page), []);
  await zoomTo(page, 13);
  assert.deepEqual(labelled(page), [247100001, 247100002, 247100003]);
  const l = label(page, 247100001);
  assert.deepEqual([...l.lines], ['ALFA']);
  assert.ok(l.w > 0 && l.h > 0 && Number.isFinite(l.x) && Number.isFinite(l.y), JSON.stringify(l));
  assert.equal(page.get('$("labels").checked'), true, 'accese di default');
  // di nuovo a zoom 12: via
  await zoomTo(page, 12);
  assert.deepEqual(labelled(page), []);
});

test('punto 30: #labels spento → nessuna etichetta e scelta salvata; riletta all\'avvio', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 14);
  assert.equal(labelled(page).length, 3);
  page.el('labels').checked = false;
  page.dispatch('labels', 'change');
  await settled(page);
  assert.deepEqual(labelled(page), []);
  assert.equal(JSON.parse(page.local.get(KEY)).on, false);
  const again = startPage({ routes, zoom: 14, local: { [KEY]: page.local.get(KEY) } });
  await until(() => again.markers().size === 3, 'tre navi');
  await zoomTo(again, 14);
  assert.equal(again.get('$("labels").checked'), false);
  assert.deepEqual(labelled(again), []);
});

test('punto 30: 50 moveend di fila → un solo calcolo; con la mappa in movimento nessun calcolo', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 14);
  const r0 = runs(page);
  for (let i = 0; i < 50; i++) page.map.fire('moveend');
  await settled(page);
  assert.equal(runs(page), r0 + 1);
  // movimento: movestart senza moveend, richieste (giri) → nessun calcolo
  page.map.fire('movestart');
  page.get('requestLabels()');
  await page.tick();
  await sleep(40);
  assert.equal(runs(page), r0 + 1, 'nessun calcolo con la mappa in movimento');
  page.map.fire('moveend');
  await settled(page);
  assert.equal(runs(page), r0 + 2, 'uno alla fine del movimento');
});

test('punto 30: un giro con le stesse navi → nessun setLabel', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 14);
  const sets = page.get('labels.stats.sets'), r0 = runs(page);
  await page.tick();
  await until(() => runs(page) > r0, 'calcolo dopo il giro');
  await settled(page);
  assert.equal(page.get('labels.stats.sets'), sets, 'nessuna etichetta riscritta');
  assert.equal(labelled(page).length, 3);
});

test('punto 60: «Velocità» accesa → due righe e rettangolo più alto; scelta riletta ricaricando', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 14);
  const h1 = label(page, 247100001).h;
  assert.equal(page.get('$("lf-name").checked && $("lf-name").disabled'), true, 'il nome sempre');
  page.el('lf-speed').checked = true;
  page.dispatch('label-fields', 'change', { target: page.el('lf-speed') });
  await settled(page);
  const l = label(page, 247100001);
  assert.deepEqual([...l.lines], ['ALFA', '12,0 kn']);
  assert.ok(l.h > h1, `${l.h} > ${h1}`);
  assert.deepEqual([...label(page, 247100002).lines], ['BRAVO', '0,0 kn']);
  assert.deepEqual(JSON.parse(page.local.get(KEY)).fields, ['name', 'speed']);
  const again = startPage({ routes, zoom: 14, local: { [KEY]: page.local.get(KEY) } });
  await until(() => again.markers().size === 3, 'tre navi');
  await zoomTo(again, 14);
  assert.equal(again.get('$("lf-speed").checked'), true);
  assert.deepEqual([...label(again, 247100001).lines], ['ALFA', '12,0 kn']);
});

test('punto 60: rotta verso est (90°) → etichetta in alto a sinistra; rotta 200° → in alto a destra', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 14);
  const a = label(page, 247100001), c = label(page, 247100003);
  assert.ok(a.x + a.w < 0 && a.y + a.h < 0, `ALFA in alto a sinistra: ${JSON.stringify(a)}`);
  assert.ok(c.x > 0 && c.y + c.h < 0, `CHARLIE in alto a destra: ${JSON.stringify(c)}`);
});

// --- punto 77 -----------------------------------------------------------------------------------------------------------
test('punto 77: mia nave con nome e simbolo → «⛵ Prova» anche a zoom 10; le altre no', async () => {
  const favs = JSON.stringify({ v: 1, ships: [{ mmsi: 247100002, alias: 'Prova', emoji: '⛵' }] });
  const page = startPage({ routes, zoom: 10, local: { 'boatradar:preferite': favs } });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 10);
  assert.deepEqual(labelled(page), [247100002]);
  assert.deepEqual([...label(page, 247100002).lines], ['⛵ Prova']);
  await zoomTo(page, 7);
  assert.deepEqual(labelled(page), [], 'sotto zoom 8 nessuna');
});

test('punto 77: la selezionata ha l\'etichetta anche nello stesso punto di un\'altra; scelta e chiusura la aggiornano', async () => {
  const twin = now => [...world(now),
    ship(247100009, 44.000, 11.000, { name: 'GEMELLA', shipType: 70, sog: 12, cog: 90, navStat: 0, length: 300, timestampExternal: now() - 1000 })];
  const r = (url, now) => (url.startsWith('/api/locations?') ? { body: () => ({ type: 'FeatureCollection', total: 4, features: twin(now) }) } : routes(url, now));
  const page = startPage({ routes: r, zoom: 14 });
  await until(() => page.markers().size === 4, 'quattro navi');
  await zoomTo(page, 14);
  // GEMELLA (300 m, obbligatoria) prende il posto; ALFA nello stesso punto resta senza
  assert.ok(label(page, 247100009));
  assert.equal(label(page, 247100001), null);
  page.get('select(247100001)');
  await settled(page);
  assert.deepEqual([...label(page, 247100001).lines], ['ALFA'], 'la selezionata c\'è');
  page.get('closePanel()');
  await settled(page);
  assert.equal(label(page, 247100001), null, 'chiusa la scheda torna senza');
});

test('punto 77: spostando la mappa velocemente con 3000 navi nessun calcolo durante il movimento, uno dopo 50 ms di quiete', async () => {
  const many = now => Array.from({ length: 3000 }, (_, i) => ship(247200000 + i, 44 + ((i * 37) % 300) / 1e5, 11 + ((i * 53) % 400) / 1e5,
    { name: 'N' + i, shipType: 70, sog: i % 15, cog: (i * 7) % 360, navStat: 0, timestampExternal: now() - 1000 }));
  const r = (url, now) => (url.startsWith('/api/locations?') ? { body: () => ({ type: 'FeatureCollection', total: 3000, features: many(now) }) } : routes(url, now));
  const page = startPage({ routes: r, zoom: 15 });
  await until(() => page.markers().size === 3000, '3000 navi', 20000);
  await zoomTo(page, 15);
  const r0 = runs(page);
  for (let i = 0; i < 100; i++) {
    page.map.fire('movestart');
    if (i % 10 === 0) await sleep(10);   // 100 ms dell'ora della pagina con la mappa che si muove
    page.map.fire('moveend');
  }
  await settled(page);
  assert.equal(runs(page) - r0, 1, `un solo calcolo, dopo l'ultimo moveend`);
  // durante il movimento: nessuno
  const r1 = runs(page);
  page.map.fire('movestart');
  for (let i = 0; i < 5; i++) { page.get('requestLabels()'); await sleep(10); }
  assert.equal(runs(page), r1);
  page.map.fire('moveend');
  await settled(page);
  assert.equal(runs(page), r1 + 1);
  const st = page.get('labels.stats');
  assert.ok(st.shown > 0 && st.shown < 3000, `${st.shown} etichette su ${st.items}`);
});

// --- revisione del lotto C ----------------------------------------------------------------------------------------------
// disegno finto di tutte le etichette (come il ridisegno del canvas: _drawLabel crea l'immagine la prima volta)
const drawLabels = page => page.get(`(() => { const g = { save() {}, restore() {}, drawImage() {} };
  for (const m of markers.values()) if (m.marker.options.label) m.marker._drawLabel(g, { x: 0, y: 0 }); return true; })()`);
// canvas finti con measureText: 7,5 px per carattere, 8 in grassetto (made = canvas creati, measured = testi misurati)
function fakeCanvas(page) {
  const made = [], measured = [];
  page.document.createElement = tag => {
    const g = { font: '', scale(x, y) { c.scaled = [x, y]; }, setLineDash() {}, strokeText() {}, fillText() {},
      measureText(t) { measured.push(t); return { width: [...t].length * (this.font.startsWith('bold') ? 8 : 7.5) }; } };
    const c = { tag, width: 0, height: 0, getContext: () => g };
    made.push(c);
    return c;
  };
  return { made, measured };
}

test('revisione 1: selezionata e mia nave nello stesso punto → la selezionata disegnata per ultima (sopra)', async () => {
  const twin = now => [...world(now),
    ship(247100009, 44.000, 11.000, { name: 'GEMELLA', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: now() - 1000 })];
  const r = (url, now) => (url.startsWith('/api/locations?') ? { body: () => ({ type: 'FeatureCollection', total: 4, features: twin(now) }) } : routes(url, now));
  const favs = JSON.stringify({ v: 1, ships: [{ mmsi: 247100001, alias: 'Prova', emoji: '⛵' }] });
  const page = startPage({ routes: r, zoom: 14, local: { 'boatradar:preferite': favs } });
  await until(() => page.markers().size === 4, 'quattro navi');
  await zoomTo(page, 14);
  page.get('select(247100009)');
  await settled(page);
  assert.ok(label(page, 247100009) && label(page, 247100001), 'tutte e due con il nome');
  const front = m => page.get(`markers.get(${m}).marker.front`);
  assert.ok(front(247100009) > front(247100001), `selezionata ${front(247100009)} sopra la mia nave ${front(247100001)}`);
  // un altro calcolo con qualcosa di cambiato: ancora sopra
  page.setZoom(15); page.map.fire('moveend');
  await settled(page);
  assert.ok(front(247100009) > front(247100001));
});

test('revisione 2: nave ferma con la rotta che oscilla attorno a 90° → l\'etichetta non salta; navi spostate di 1 px → nessun setLabel', async () => {
  let k = 0;
  const cogs = [85, 95, 80, 92];
  const moving = now => {
    const i = k++, w = world(now), d = i * 1e-5;   // 1 px a giro
    w[0].geometry.coordinates[0] += d; w[2].geometry.coordinates[1] += d;
    Object.assign(w[1].properties, { sog: 0, cog: cogs[i % 4] });   // BRAVO ormeggiata, senza prua
    return w;
  };
  const r = (url, now) => (url.startsWith('/api/locations?') ? { body: () => ({ type: 'FeatureCollection', total: 3, features: moving(now) }) } : routes(url, now));
  const page = startPage({ routes: r, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 14);
  const b0 = label(page, 247100002);
  assert.ok(b0.x > 0 && b0.y + b0.h < 0, `BRAVO ferma senza prua: in alto a destra ${JSON.stringify(b0)}`);
  const sets = page.get('labels.stats.sets');
  for (let i = 0; i < 4; i++) {
    const r0 = runs(page);
    await page.tick();
    await until(() => runs(page) > r0, 'calcolo dopo il giro');
    await settled(page);
    const b = label(page, 247100002);
    assert.deepEqual([b.x, b.y], [b0.x, b0.y], `giro ${i}: rotta ${page.get('markers.get(247100002).props.cog')}`);
  }
  assert.equal(page.get('labels.stats.sets'), sets, 'nessuna etichetta riscritta');
});

test('revisione 3: immagine dell\'etichetta alla scala del canvas di Leaflet (retina ? 2 : 1), non a devicePixelRatio', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  await zoomTo(page, 14);
  const { made } = fakeCanvas(page);
  page.get('window.devicePixelRatio = 1.5; L.Browser = { retina: true }');
  drawLabels(page);
  assert.ok(made.length >= 3);
  for (const c of made) {
    assert.deepEqual(c.scaled, [2, 2], 'come il canvas di Leaflet con densità 1,5: 2×');
    assert.equal(c.width, Math.ceil(c.cssW * 2));
  }
  // senza retina (densità ≤ 1 per Leaflet): 1×; e un'immagine fatta a un'altra scala si rifà
  page.get('L.Browser = { retina: false }');
  const n = made.length;
  drawLabels(page);
  assert.ok(made.length >= n + 3, 'immagini rifatte alla scala nuova');
  for (const c of made.slice(n)) assert.deepEqual(c.scaled, [1, 1]);
  drawLabels(page);
  assert.equal(made.length, n + 3, 'stessa scala: nessuna immagine nuova');
});

test('revisione 4: larghezza misurata una volta (measureText), poi usata per il rettangolo; grassetto per la selezionata', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === 3, 'tre navi');
  const { measured } = fakeCanvas(page);
  await zoomTo(page, 14);
  // prima della misura: la stima (charW 7,2)
  assert.equal(label(page, 247100003).w, Math.ceil(7 * 7.2 + 6));
  drawLabels(page);   // il disegno misura e chiede un altro calcolo
  await settled(page);
  assert.equal(label(page, 247100003).w, Math.ceil(7 * 7.5) + 6, 'CHARLIE misurata');
  assert.equal(label(page, 247100001).w, 4 * 7.5 + 6, 'ALFA misurata');
  const n = measured.length;
  drawLabels(page);
  await page.tick();
  await settled(page);
  drawLabels(page);
  assert.equal(measured.length, n, 'testi già misurati: nessun measureText');
  // selezionata: grassetto, misurata col suo carattere
  page.get('select(247100001)');
  await settled(page);
  drawLabels(page);
  await settled(page);
  let a = label(page, 247100001);
  assert.equal(a.bold, true);
  assert.equal(a.w, 4 * 8 + 6, 'ALFA in grassetto');
  page.get('closePanel()');
  await settled(page);
  a = label(page, 247100001);
  assert.equal(a.bold, false);
  assert.equal(a.w, 4 * 7.5 + 6, 'di nuovo normale, dalla misura già fatta');
});

test('revisione 6: sotto zoom 12 solo le navi vicine alla selezionata sono ostacoli', async () => {
  // 200 navi attorno a 44 N 11 E (± 150 px) e 2800 lontane (2000-4000 px)
  const many = now => Array.from({ length: 3000 }, (_, i) => {
    const near = i < 200, a = i * 2.4, d = near ? (i % 15) * 10 : 2000 + (i % 20) * 100;
    return ship(247300000 + i, 44 + Math.sin(a) * d / 1e5, 11 + Math.cos(a) * d / 1e5,
      { name: 'N' + i, shipType: 70, sog: 5, cog: 0, navStat: 0, timestampExternal: now() - 1000 });
  });
  const r = (url, now) => (url.startsWith('/api/locations?') ? { body: () => ({ type: 'FeatureCollection', total: 3000, features: many(now) }) } : routes(url, now));
  const page = startPage({ routes: r, zoom: 10 });
  await until(() => page.markers().size === 3000, '3000 navi', 20000);
  page.get('select(247300000)');
  await zoomTo(page, 10);
  assert.ok(label(page, 247300000), 'la selezionata ha il nome');
  const st = page.get('labels.stats');
  assert.ok(st.obstacles >= 150 && st.obstacles <= 200, `${st.obstacles} ostacoli: solo le vicine`);
  assert.equal(st.shown, 1);
  // da zoom 12 tutte di nuovo
  await zoomTo(page, 12);
  assert.ok(page.get('labels.stats.obstacles') > 2900);
});
