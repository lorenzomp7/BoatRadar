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
  assert.equal(page.local.get(KEY), 'v=2&types=cargo,tanker,passenger,highspeed,fishing,pleasure,authority,other');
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
  assert.match(views.at(-1).url, /&types=cargo,tug,authority(&fmt=2)?$/, 'al server le chiavi nuove (lotto C: &fmt=2 in coda)');
  clickType(page, 'authority');
  assert.equal(page.local.get(KEY), 'v=2&types=cargo,tug');
});

test('revisione 2: filtro salvato prima del punto 18 con other → anche le unità veloci; quello nuovo (v=2) no', async () => {
  const page = startPage({ routes, local: { [KEY]: 'types=cargo,other' } });
  await until(() => page.markers().size === 4, 'tre cargo e l\'aliscafo');
  assert.equal(page.markers().has(247000105), true, 'l\'aliscafo (tipo 40) era «altro»: resta');
  assert.equal(page.el('lt-highspeed').attributes['aria-pressed'], 'true');
  assert.equal(page.el('lt-tug').attributes['aria-pressed'], 'false');
  assert.deepEqual(JSON.parse(page.get('JSON.stringify(filter.types)')), ['cargo', 'highspeed', 'other']);
  clickType(page, 'tanker');
  assert.equal(page.local.get(KEY), 'v=2&types=cargo,tanker,highspeed,other', 'salvato nel formato nuovo');
  // formato nuovo: other è solo «altro»
  const again = startPage({ routes, local: { [KEY]: 'v=2&types=cargo,other' } });
  await until(() => again.markers().size === 3, 'tre cargo');
  assert.equal(again.markers().has(247000105), false);
  assert.equal(again.el('lt-highspeed').attributes['aria-pressed'], 'false');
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
  // LUNGA va a est (prua 90): la punta della freccia è 11 px a destra dell'antenna. Clic 10 px a destra: oltre gli 8 px
  // del mouse, dentro il disegno della freccia
  click(page, 510, 400);
  assert.equal(page.get('selected'), 247555101);
  page.get('closePanel()');
  page.setZoom(8);         // a zoom 8 la stessa nave è più piccola (punta a 8,8 px): 10 px sono fuori
  click(page, 510, 400);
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
test('punti 15 e 64: con dim a zoom 15 la sagoma; un clic dentro la sagoma la sceglie', async () => {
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
  // clic 12 px sopra il centro dello scafo (cioè 23,7 px sopra l'antenna): dentro la sagoma
  const click2 = (x, y) => page.map.fire('click', { originalEvent: { clientX: x, clientY: y }, containerPoint: { x: -999, y: -999 } });
  click2(500, 400 + sp.cy - 12);
  assert.equal(page.get('selected'), 247555201);
  page.get('closePanel()');
  // a zoom 13 la stessa nave (120 m, sotto 20 px) è una freccia
  page.setZoom(13);
  assert.equal(mk.computeSpec().shape, 'arrow');
});

// Revisione del lotto A, 1: con la sagoma l'area toccabile è il poligono più il raggio del mouse (8 px) o del dito (20 px)
const AL = require('../public/ais-logic');
const Z16 = AL.metersPerPixel(44.42, 16);   // m per px della mappa finta a zoom 16
const projectZ16 = ll => ({ x: 500 + (ll.lng - 8.9) * 111319.49 * Math.cos(44.42 * Math.PI / 180) / Z16, y: 400 - (ll.lat - 44.42) * 111319.49 / Z16 });
// m verso nord / est dall'antenna della nave grande (44,42 N 8,9 E) → lat, lon
const offset = (north, east) => [44.42 + north / 111319.49, 8.9 + east / (111319.49 * Math.cos(44.42 * Math.PI / 180))];
function hullRoutes(features) {
  return (url, now) => {
    if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?')) return { body: null };
    if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: features(now) }) };
  };
}
// portacontainer di 300 × 45 m, prua a nord, antenna 50 m da poppa: a zoom 16 (1,7 m/px) 176 × 26 px
const BIG = 247555301, TUG = 247555302;
const big = now => ship(BIG, 44.42, 8.9, { name: 'GRANDE', shipType: 70, sog: 0.2, cog: 0, heading: 0, navStat: 5, length: 300,
  dim: [250, 50, 22, 23], timestampExternal: now() - 1000 });

test('revisione 1: nave di 300 m a zoom 16, clic 30 px di lato (17 px fuori dalla murata) non la sceglie; dentro sì', async () => {
  const page = startPage({ routes: hullRoutes(now => [big(now)]), zoom: 16, project: projectZ16 });
  await until(() => page.markers().size === 1, 'una nave');
  assert.equal(page.markers().get(BIG).marker._spec.shape, 'hull');
  // a metà scafo (70 m a nord dell'antenna), 30 px a est della chiglia (murata a 23 m = 13,5 px)
  const mid = projectZ16({ lat: offset(70, 0)[0], lng: 8.9 });
  click(page, mid.x + 30, mid.y);
  assert.equal(page.get('selected'), null, 'col mouse 30 px di lato sono acqua');
  assert.equal(page.get('pickPopup'), null);
  click(page, mid.x + 5, mid.y);
  assert.equal(page.get('selected'), BIG, 'dentro la sagoma');
  // tooltip e hover del canvas: stesso poligono (_containsPoint con la tolleranza del renderer, 4 px col mouse)
  const mk = page.markers().get(BIG).marker;
  // nella mappa finta Leaflet non proietta: punto dell'antenna e tolleranza del renderer come il canvas col mouse
  mk._point = projectZ16({ lat: 44.42, lng: 8.9 });
  mk._renderer = { options: { tolerance: page.get('canvasTolerance(false)') } };
  assert.equal(mk._containsPoint({ x: mid.x + 30, y: mid.y }), false);
  assert.equal(mk._containsPoint({ x: mid.x + 16, y: mid.y }), true, '2,5 px fuori dalla murata: entro la tolleranza');
});

test('revisione 1: rimorchiatore affiancato a una nave di 300 m: il clic sul rimorchiatore apre solo il rimorchiatore', async () => {
  // rimorchiatore di 30 m a 40 m dalla chiglia (17 m dalla murata, 10 px) a metà scafo: a zoom 16 è una freccia
  const [tlat, tlon] = offset(70, 40);
  const features = now => [big(now), ship(TUG, tlat, tlon, { name: 'RIMORCHIO', shipType: 52, sog: 0.2, cog: 0, heading: 0,
    navStat: 5, length: 30, dim: [20, 10, 5, 5], timestampExternal: now() - 1000 })];
  const page = startPage({ routes: hullRoutes(features), zoom: 16, project: projectZ16 });
  await until(() => page.markers().size === 2, 'due navi');
  assert.equal(page.markers().get(TUG).marker._spec.shape, 'arrow');
  const t = projectZ16({ lat: tlat, lng: tlon });
  click(page, t.x, t.y);
  assert.equal(page.get('pickPopup'), null, 'niente popup «2 navi qui»');
  assert.equal(page.get('selected'), TUG);
});

// Unione dei lotti A e C: la vista in fmt=2 porta length, cls e (con dim=1, da DIM_ZOOM) dim nelle righe: a zoom 16 la sagoma
// c'è per tutte le navi lunghe, non solo per la selezionata (che ha dim da include=)
test('unione A e C: fmt=2 con dim=1 → sagoma per tutte le navi lunghe; classe B vuota', async () => {
  const B2 = 247555303;
  const fc = now => ({ filter: '', total: 2, features: [big(now), ship(B2, ...offset(0, 200), { name: 'SECONDA', shipType: 80, sog: 0.2,
    cog: 0, heading: 0, navStat: 5, length: 200, cls: 'B', dim: [150, 50, 15, 15], timestampExternal: now() - 1000 })] });
  const asked = [];
  const routes = (url, now) => {
    if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.startsWith('/api/vessel?')) return { body: null };
    if (url.startsWith('/api/locations?')) {
      asked.push(url);
      const withDim = /[?&]dim=1(&|$)/.test(url);
      return { headers: { 'X-Server-Time': t => t() }, body: () => {
        const f = fc(now);
        if (!withDim) for (const x of f.features) delete x.properties.dim;   // come shipFeature senza { dim }
        return AL.encodeLocations(f, { time: now(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 2 } });
      } };
    }
  };
  const page = startPage({ routes, zoom: 16, project: projectZ16 });
  await until(() => page.markers().size === 2, 'due navi');
  const view = asked.find(u => u.startsWith('/api/locations?bbox='));
  assert.match(view, /&dim=1&fmt=2/, 'da zoom 13 la vista chiede dim=1');
  assert.equal(page.get('selected'), null, 'nessuna nave selezionata');
  for (const m of [BIG, B2]) assert.equal(page.markers().get(m).marker._spec.shape, 'hull', `sagoma di ${m}`);
  assert.equal(page.markers().get(B2).marker._spec.hollow, true, 'classe B (cls dalla riga) vuota');
  assert.deepEqual(page.markers().get(BIG).props.dim, [250, 50, 22, 23]);
  assert.equal(page.markers().get(BIG).props.length, 300);
});

// Revisione del lotto A, 4: dimensioni del Baltico (Digitraffic /vessels, referencePointA-D) in meta con le regole del
// server: dim [A, B, C, D] solo con quattro interi nei campi AIS e A + B > 0; length e width per conto loro
test('revisione 4: loadBalticMeta, referencePointA-D → meta.dim; null con valori non interi, fuori campo o A + B = 0', async () => {
  const rp = (mmsi, A, B, C, D) => ({ mmsi, name: 'B' + mmsi, shipType: 70, draught: 52, eta: 0, timestamp: 1,
    referencePointA: A, referencePointB: B, referencePointC: C, referencePointD: D });
  const vessels = [rp(230000001, 100, 20, 10, 8), rp(230000002, 70, 0, 0, 0), rp(230000003, 100.5, 20, 10, 8),
    rp(230000004, 0, 0, 5, 5), rp(230000005, 100, 20, null, 8), rp(230000006, 600, 20, 10, 8), rp(230000007, 100, 20, 10, 70),
    rp(230000008, -1, 20, 10, 8), rp(230000009, '100', 20, 10, 8)];
  const r = (url, now) => (url.includes('digitraffic') && url.endsWith('/vessels') ? { body: vessels } : routes(url, now));
  const page = startPage({ routes: r });
  await until(() => page.get('meta').has(230000009), 'dati del Baltico');
  const m = mmsi => JSON.parse(JSON.stringify(page.get('meta').get(mmsi)));
  assert.deepEqual(m(230000001).dim, [100, 20, 10, 8]);
  assert.deepEqual([m(230000001).length, m(230000001).width], [120, 18]);
  assert.deepEqual(m(230000002).dim, [70, 0, 0, 0], 'una distanza a zero è valida');
  assert.deepEqual([m(230000002).length, m(230000002).width], [70, null]);
  for (const mmsi of [230000003, 230000004, 230000005, 230000006, 230000007, 230000008, 230000009])
    assert.equal(m(mmsi).dim, null, String(mmsi));
  assert.deepEqual([m(230000003).length, m(230000003).width], [null, 18], 'A non intero: lunghezza non nota');
  assert.deepEqual([m(230000004).length, m(230000004).width], [null, 10], 'A + B = 0');
  assert.deepEqual([m(230000006).length, m(230000007).width, m(230000008).length], [null, null, null], 'fuori campo');
  assert.equal(m(230000007).length, 120);
});
