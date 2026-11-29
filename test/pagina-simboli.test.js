// Lotto A (punti 18, 16, 14, 15 + 64): simboli della mappa nella pagina (boatradar.html), senza browser
// (test/pagina-helpers.js). La verifica nel browser vero è il passo «simboli» di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:filtri';
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// nella vista finta (10-12 E, 43-45 N): due cargo, un rimorchiatore, una motovedetta, un aliscafo; fuori vista un cargo
const world = now => [
  ship(247000101, 44.1, 11.1, { name: 'CARGO UNO', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000102, 44.2, 11.2, { name: 'CARGO DUE', shipType: 71, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(247000103, 44.3, 11.3, { name: 'RIMORCHIO', shipType: 52, sog: 4, cog: 10, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000104, 44.4, 11.4, { name: 'MOTOVEDETTA', shipType: 55, sog: 20, cog: 10, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000105, 44.5, 11.5, { name: 'ALISCAFO', shipType: 40, sog: 30, cog: 10, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000106, 40.0, 20.0, { name: 'LONTANO', shipType: 70, sog: 10, cog: 10, navStat: 0, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 6, serverTime: now() }) };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 6, features: world(now) }) };
};
const clickType = (page, type) => page.fireEl('legend', 'click',
  { target: { closest: sel => (sel === '[data-type]' ? { dataset: { type } } : null) } });

test('punto 18: legenda con i nove tipi e il conteggio delle navi nella vista per tipo', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 6, 'sei navi');
  const html = page.el('legend-types').innerHTML;
  const ids = [...html.matchAll(/id="lt-([a-z]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids, ['cargo', 'tanker', 'passenger', 'highspeed', 'fishing', 'pleasure', 'tug', 'authority', 'other']);
  assert.match(html, /Rimorchio, pilota e servizi/);
  assert.match(html, /Soccorso, autorità e militari/);
  assert.match(html, /Unità veloce \/ aliscafo/);
  const count = k => page.el('lc-' + k).textContent;
  assert.deepEqual(['cargo', 'tug', 'authority', 'highspeed', 'tanker'].map(count), ['2', '1', '1', '1', '0'],
    'il cargo fuori vista non conta');
  // filtro: il rimorchio spento sparisce dal conteggio subito
  clickType(page, 'tug');
  assert.equal(count('tug'), '0');
  assert.equal(page.local.get(KEY), 'types=cargo,tanker,passenger,highspeed,fishing,pleasure,authority,other');
  // legenda chiusa: il conteggio non si aggiorna (nessun lavoro a ogni giro), all'apertura sì
  page.el('legend').open = false;
  clickType(page, 'tug');
  assert.equal(count('tug'), '0', 'legenda chiusa: fermo');
  page.el('legend').open = true;
  page.fireEl('legend', 'toggle');
  assert.equal(count('tug'), '0', 'il rimorchio torna in mappa solo con il giro dopo il cambio');
  await until(() => page.markers().has(247000103), 'rimorchio di nuovo in mappa');
  assert.equal(count('tug'), '1', 'a fine giro, a legenda aperta');
});

test('punto 18: filtro salvato con la chiave vecchia service → rimorchi e autorità; il salvataggio dopo usa le chiavi nuove', async () => {
  const page = startPage({ routes, local: { [KEY]: 'types=cargo,service' } });
  await until(() => page.markers().size === 5, 'tre cargo, rimorchio e motovedetta');
  assert.deepEqual([...page.markers().keys()].sort(), [247000101, 247000102, 247000103, 247000104, 247000106]);
  assert.equal(page.markers().has(247000105), false, 'l\'aliscafo non era nel filtro');
  assert.deepEqual(JSON.parse(page.get('JSON.stringify(filter.types)')), ['cargo', 'tug', 'authority']);
  assert.equal(page.el('lt-tug').attributes['aria-pressed'], 'true');
  assert.equal(page.el('lt-authority').attributes['aria-pressed'], 'true');
  assert.equal(page.el('lt-highspeed').attributes['aria-pressed'], 'false');
  const views = page.requests.filter(r => r.url.startsWith('/api/locations?bbox='));
  assert.match(views.at(-1).url, /&types=cargo,tug,authority$/, 'al server le chiavi nuove');
  clickType(page, 'authority');
  assert.equal(page.local.get(KEY), 'types=cargo,tug');
});

// Punto 16: simbolo per zoom, lunghezza e classe B. La mappa finta proietta 1 px ogni 0,00001° attorno a 44,42 N 8,9 E.
const project = ll => ({ x: 500 + (ll.lng - 8.9) * 1e5, y: 400 - (ll.lat - 44.42) * 1e5 });
const genova = now => [
  ship(247555101, 44.42, 8.9, { name: 'LUNGA', shipType: 70, sog: 10, cog: 90, heading: 90, navStat: 0, length: 250, timestampExternal: now() - 1000 }),
  ship(247555102, 44.4205, 8.9, { name: 'VELA B', shipType: 37, sog: 5, cog: 0, heading: 0, cls: 'B', timestampExternal: now() - 1000 }),
  ship(247555103, 44.4210, 8.9, { name: 'DAL META', shipType: 70, sog: 5, cog: 0, heading: 0, timestampExternal: now() - 1000 }),
];
const genovaRoutes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.startsWith('/api/vessel?mmsi=')) return { body: { name: 'DAL META', length: 160, staticTs: now() } };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 3, features: genova(now) }) };
};
const click = (page, x, y) => page.map.fire('click', { originalEvent: { clientX: x, clientY: y }, containerPoint: { x: -999, y: -999 } });

test('punto 16: classe B → simbolo vuoto; lunghezza dalle properties o dai dati statici; _spec per zoom', async () => {
  const page = startPage({ routes: genovaRoutes, project, zoom: 12 });
  await until(() => page.markers().size === 3, 'tre navi');
  const mk = mmsi => page.markers().get(mmsi).marker;
  assert.equal(mk(247555102).options.hollow, true, 'classe B');
  assert.equal(mk(247555101).options.hollow, false);
  assert.equal(mk(247555101).options.length, 250, 'lunghezza dalla vista');
  assert.deepEqual([mk(247555101)._spec.shape, mk(247555101)._spec.r], ['arrow', 5.5], 'zoom 12, 250 m: 4 × 1,25 × 1,1');
  // lunghezza dai dati statici (/api/vessel) quando la vista non la porta: al giro dopo l'apertura della scheda
  page.get('select(247555103)');
  await until(() => page.get('meta').get(247555103)?.length === 160, 'dati statici');
  await page.tick();
  assert.equal(mk(247555103).options.length, 160);
  assert.equal(mk(247555103).options.selected, true, 'markerStyle dice al marker che è la selezionata');
  // zoom lontano: punto piccolo
  page.setZoom(4);
  assert.equal(mk(247555101).hitRadius(), 4);
  assert.equal(page.get('ShipMarker.prototype.computeSpec.call(markers.get(247555101).marker).shape'), 'dot');
});

test('punto 16: la scelta usa hitRadius del simbolo (nave lunga a zoom 12: punta a 11 px)', async () => {
  const page = startPage({ routes: genovaRoutes, project, zoom: 12 });
  await until(() => page.markers().size === 3, 'tre navi');
  assert.equal(page.markers().get(247555101).marker.hitRadius(), 11);
  click(page, 500, 410);   // 10 px sotto LUNGA: oltre gli 8 px del mouse, dentro la punta della freccia
  assert.equal(page.get('selected'), 247555101);
  page.get('closePanel()');
  page.setZoom(8);         // a zoom 8 la stessa nave è più piccola: 10 px sono fuori
  click(page, 500, 410);
  assert.equal(page.get('selected'), null);
});

// Punto 14: vettore di rotta per la selezionata e, con l'interruttore #vectors, per tutte da zoom 12
test('punto 14: vettore della selezionata a ogni zoom; interruttore #vectors salvato, vettori di tutte da zoom 12', async () => {
  const page = startPage({ routes: genovaRoutes, project, zoom: 12 });
  await until(() => page.markers().size === 3, 'tre navi');
  const spec = mmsi => page.get(`markers.get(${mmsi}).marker.computeSpec()`);
  assert.equal(page.el('vectors').checked, false, 'spento di default');
  assert.equal(spec(247555101).vec, 0, 'non selezionata, interruttore spento: niente vettore');
  page.get('select(247555101)');
  assert.equal(page.markers().get(247555101).marker.options.selected, true);
  // 10 kn per 6 min = 1852 m; a zoom 12 e 44,42 N circa 27,3 m/px → circa 68 px
  const v = spec(247555101);
  assert.ok(v.vec > 60 && v.vec < 75, `vettore ${v.vec} px`);
  assert.deepEqual(JSON.parse(JSON.stringify(v.vecTicks)), [0, 6, 12, 18, 24, 30, 36]);
  assert.ok(v.vecPx.at(-1).x > 60 && Math.abs(v.vecPx.at(-1).y) < 1, 'verso est sullo schermo');
  page.setZoom(6);
  assert.equal(spec(247555101).vec, 0, 'a zoom 6 è sotto 8 px: non disegnato');
  page.setZoom(12);
  // interruttore acceso: salvato, vettori anche delle altre da zoom 12 (non a 11)
  page.el('vectors').checked = true;
  page.fireEl('vectors', 'change');
  assert.equal(page.local.get('boatradar:vettori'), '1');
  assert.ok(spec(247555102).vec > 0, 'VELA B a zoom 12');
  page.setZoom(11);
  assert.equal(spec(247555102).vec, 0, 'sotto zoom 12 solo la selezionata');
  page.el('vectors').checked = false;
  page.fireEl('vectors', 'change');
  assert.equal(page.local.get('boatradar:vettori'), '0');
  // ricaricando con '1' l'interruttore parte acceso
  const again = startPage({ routes: genovaRoutes, project, zoom: 12, local: { 'boatradar:vettori': '1' } });
  await until(() => again.markers().size === 3, 'tre navi');
  assert.equal(again.el('vectors').checked, true);
  assert.ok(again.get('markers.get(247555102).marker.computeSpec().vec') > 0);
});

// Punti 15 e 64: sagoma da vicino e scelta attorno al centro dello scafo
test('punti 15 e 64: con dim a zoom 15 la sagoma; la scelta è attorno al centro dello scafo', async () => {
  const hullWorld = now => [ship(247555201, 44.42, 8.9, { name: 'SAGOMA', shipType: 70, sog: 10, cog: 0, heading: 0, navStat: 0,
    length: 120, dim: [100, 20, 10, 10], timestampExternal: now() - 1000 })];
  const routes2 = (url, now) => {
    if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
    if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: hullWorld(now) }) };
  };
  // proiezione della mappa finta a zoom 15 a questa latitudine: metersPerPixel(44,42, 15) m per px
  const mpp = page => page.get('metersPerPixel(44.42, 15)');
  const page = startPage({ routes: routes2, zoom: 15,
    project: ll => ({ x: 500 + (ll.lng - 8.9) * 111320 * Math.cos(44.42 * Math.PI / 180) / 3.4, y: 400 - (ll.lat - 44.42) * 111320 / 3.4 }) });
  await until(() => page.markers().size === 1, 'una nave');
  const mk = page.markers().get(247555201).marker;
  assert.equal(mk._spec.shape, 'hull');
  assert.deepEqual(JSON.parse(JSON.stringify(page.get('meta').get(247555201).dim)), [100, 20, 10, 10], 'dim nei dati statici');
  const sp = mk.computeSpec();
  assert.ok(Math.abs(sp.cy + 40 / mpp(page)) < 1e-6, 'centro 40 m verso prua (in su)');
  // clic 12 px sopra il centro dello scafo (cioè 23,7 px sopra l'antenna): dentro metà lunghezza
  const click2 = (x, y) => page.map.fire('click', { originalEvent: { clientX: x, clientY: y }, containerPoint: { x: -999, y: -999 } });
  click2(500, 400 + sp.cy - 12);
  assert.equal(page.get('selected'), 247555201);
  page.get('closePanel()');
  // a zoom 13 la stessa nave (120 m, sotto 20 px) è una freccia
  page.setZoom(13);
  assert.equal(mk.computeSpec().shape, 'arrow');
});
