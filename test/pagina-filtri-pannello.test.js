// Lotto C (media-3), punto 74: pannello dei filtri <dialog id="fpanel"> con la bozza e «Mostra N navi», e filtri attivi
// (#chips) sotto il nastro, in boatradar.html senza browser (test/pagina-helpers.js: gli elementi finti non hanno
// showModal, quindi il pannello si apre con hidden = false; la pagina tiene il suo stato in fp). Funzioni pure in
// test/pannello-filtri-logica.test.js; nel browser vero la sezione «nastro» di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:filtri';
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// nella vista (10-12 E, 43-45 N): due cargo in moto, una petroliera ormeggiata, un diporto fermo; fuori: un cargo fermo
const world = now => [
  ship(247000001, 44.1, 11.1, { name: 'CARGO A', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000002, 44.2, 11.2, { name: 'CARGO B', shipType: 71, sog: 8, cog: 10, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000003, 44.3, 11.3, { name: 'CISTERNA', shipType: 80, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(247000004, 44.4, 11.4, { name: 'VELA', shipType: 36, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(247000005, 50.0, 20.0, { name: 'LONTANA', shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 5, serverTime: now() }) };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 5, features: world(now) }) };
};
const views = page => page.requests.filter(r => r.url.startsWith('/api/locations?bbox='));
// navi in mappa dentro la vista finta (bounds di pagina-helpers: 10-12 E, 43-45 N)
const inView = page => [...page.markers().values()].filter(m => { const ll = m.marker.getLatLng(); return ll.lat >= 43 && ll.lat <= 45 && ll.lng >= 10 && ll.lng <= 12; }).length;
const button = id => ({ closest: sel => (sel === 'button' ? { id } : null) });
const openPanel = page => page.fireEl('ribbon', 'click', { target: { closest: sel => (sel === '[data-rb]' ? { dataset: { rb: 'panel' } } : null) } });
const panelClick = (page, id) => page.fireEl('fpanel', 'click', { target: button(id) });
const change = (page, target) => page.fireEl('fpanel', 'change', { target });
const apply = page => page.el('fp-apply').textContent;
const chip = (page, key) => page.fireEl('chips', 'click', { target: { closest: sel => (sel === '[data-chip]' ? { dataset: { chip: key } } : null) } });

test('pannello: la pillola «Filtri» lo apre con «Mostra N navi» (N = navi in mappa nella vista), focus sul primo controllo', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 5, 'cinque navi');
  assert.equal(inView(page), 4);
  page.el('fpanel').hidden = true;
  openPanel(page);
  assert.equal(page.get('fp.open'), true);
  assert.equal(page.el('fpanel').hidden, false, 'senza showModal: hidden = false');
  assert.equal(apply(page), 'Mostra 4 navi');
  assert.equal(page.document.activeElement.id, 'fpt-cargo');
  assert.equal(page.el('fpt-cargo').checked, true, 'bozza = filtro di adesso: tutti i tipi accesi');
  assert.equal(page.el('fpm-all').checked, true);
  await sleep(60);   // 400 ms della pagina
  assert.equal(page.el('fpanel-live').textContent, '4 navi');
});

test('pannello: bozza «Ferme» → «Mostra 2 navi»; dopo «Mostra» in mappa nella vista ci sono 2 navi, filtro salvato, chiuso', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 5, 'cinque navi');
  openPanel(page);
  const before = views(page).length;
  change(page, { name: 'fp-moving', value: '0', checked: true });
  assert.equal(apply(page), 'Mostra 2 navi');
  assert.equal(page.get('filterKey(filter)'), '', 'il filtro applicato non cambia con la bozza');
  assert.equal(page.markers().size, 5);
  await sleep(30);
  assert.equal(views(page).length, before, 'nessuna richiesta per la bozza');
  panelClick(page, 'fp-apply');
  assert.equal(page.get('fp.open'), false);
  assert.equal(page.el('fpanel').hidden, true);
  assert.equal(page.document.activeElement.id, 'rb-panel', 'focus sulla pillola «Filtri»');
  assert.equal(inView(page), 2, 'le navi nella vista sono quelle annunciate');
  assert.equal(page.local.get(KEY), 'v=2&moving=0');
  assert.equal(page.el('rb-still').attributes['aria-pressed'], 'true', 'il nastro segue');
  assert.equal(page.el('rb-panel-n').textContent, ' · 1');
});

test('pannello: tipi della bozza, «Cancella tutto» → di nuovo il totale e resta aperto', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 5, 'cinque navi');
  openPanel(page);
  for (const t of ['tanker', 'passenger', 'highspeed', 'fishing', 'pleasure', 'tug', 'authority', 'other'])
    change(page, { name: 'fp-type', value: t, checked: false });
  assert.equal(page.get('filterKey(fp.draft)'), 'types=cargo');
  assert.equal(apply(page), 'Mostra 2 navi');
  change(page, { name: 'fp-type', value: 'cargo', checked: false });
  assert.equal(page.get('fp.none.types'), true, 'nessun tipo acceso nella bozza');
  assert.equal(apply(page), 'Nessuna nave con questi filtri');
  change(page, { id: 'fp-min', value: '10' });
  panelClick(page, 'fp-clear');
  assert.equal(page.get('fp.draft'), null);
  assert.equal(page.get('fp.none.types'), false);
  assert.equal(page.el('fpt-tanker').checked, true);
  assert.equal(page.el('fp-min').value, '0');
  assert.equal(apply(page), 'Mostra 4 navi');
  assert.equal(page.get('fp.open'), true);
});

test('pannello: Esc chiude senza applicare (filtro invariato, nessun giro), prima della scheda aperta', async () => {
  const page = startPage({ routes, local: { [KEY]: 'v=2&types=cargo' } });
  await until(() => page.markers().size === 3, 'i tre cargo');
  page.get('select(247000001); document.getElementById("panel").style.display = "block"');
  await sleep(40);
  openPanel(page);
  change(page, { name: 'fp-moving', value: '0', checked: true });
  const before = views(page).length;
  const e = page.keydown('Escape', page.el('fpt-cargo'));
  assert.equal(e.defaultPrevented, true);
  assert.equal(e.stopped, true, 'gli altri Esc (scheda, legenda) non lo vedono');
  assert.equal(page.get('fp.open'), false);
  assert.equal(page.get('filterKey(filter)'), 'types=cargo');
  assert.equal(page.el('panel').style.display, 'block', 'la scheda resta aperta');
  assert.equal(page.document.activeElement.id, 'rb-panel');
  await sleep(60);
  assert.equal(views(page).length, before, 'nessun giro');
  // anche la × e un clic sullo sfondo chiudono senza applicare
  openPanel(page);
  change(page, { name: 'fp-moving', value: '0', checked: true });
  panelClick(page, 'fp-close');
  assert.equal(page.get('fp.open'), false);
  openPanel(page);
  change(page, { name: 'fp-moving', value: '0', checked: true });
  page.fireEl('fpanel', 'click', { target: page.el('fpanel') });
  assert.equal(page.get('fp.open'), false);
  assert.equal(page.get('filterKey(filter)'), 'types=cargo');
});

test('pannello: filtro applicato più stretto e bozza più larga → «Mostra almeno N navi»', async () => {
  const page = startPage({ routes, local: { [KEY]: 'v=2&types=cargo' } });
  await until(() => page.markers().size === 3, 'i tre cargo');
  openPanel(page);
  assert.equal(apply(page), 'Mostra 2 navi', 'bozza = filtro: esatto');
  change(page, { name: 'fp-type', value: 'tanker', checked: true });
  assert.equal(apply(page), 'Mostra almeno 2 navi', 'le petroliere non sono in mappa');
  change(page, { name: 'fp-moving', value: '1', checked: true });
  change(page, { name: 'fp-type', value: 'tanker', checked: false });
  assert.equal(apply(page), 'Mostra 2 navi', 'più stretta: di nuovo esatto');
});

test('pannello: il numero si ricalcola alla fine di ogni giro mentre è aperto', async () => {
  let extra = false;
  const more = (url, now) => {
    if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: extra ? 6 : 5, features: [...world(now),
      ...(extra ? [ship(247000006, 44.5, 11.5, { name: 'NUOVA', shipType: 70, sog: 5, cog: 0, navStat: 0, timestampExternal: now() - 1000 })] : [])] }) };
    return routes(url, now);
  };
  const page = startPage({ routes: more });
  await until(() => page.markers().size === 5, 'cinque navi');
  openPanel(page);
  assert.equal(apply(page), 'Mostra 4 navi');
  extra = true;
  await page.tick();
  assert.equal(apply(page), 'Mostra 5 navi');
});

test('filtri attivi: un pulsante per criterio con «Cancella tutto»; «Ferme ×» toglie solo moving, il focus va al dopo', async () => {
  const page = startPage({ routes, local: { [KEY]: 'v=2&types=tanker&minSog=5&maxSog=20&moving=0' } });
  await sleep(30);
  assert.equal(page.el('chips').hidden, false);
  const html = page.el('chips').innerHTML;
  assert.match(html, /id="chip-types" data-chip="types" aria-label="Togli il filtro: Petroliera">Petroliera<span aria-hidden="true">×<\/span>/);
  assert.match(html, /aria-label="Togli il filtro: Da 5 a 20 kn"/);
  assert.match(html, /aria-label="Togli il filtro: Ferme"/);
  assert.match(html, /id="chip-all"[^>]*>Cancella tutto</);
  chip(page, 'moving');
  assert.equal(page.get('filterKey(filter)'), 'types=tanker&minSog=5&maxSog=20');
  assert.equal(page.document.activeElement.id, 'chip-all', 'focus al pulsante che ha preso il posto');
  assert.doesNotMatch(page.el('chips').innerHTML, /Ferme/);
  chip(page, 'types');
  assert.equal(page.get('filterKey(filter)'), 'minSog=5&maxSog=20');
  assert.equal(page.document.activeElement.id, 'chip-sog', 'il dopo (resta solo lui: niente «Cancella tutto»)');
  assert.doesNotMatch(page.el('chips').innerHTML, /chip-all/);
  chip(page, 'sog');
  assert.equal(page.get('filter'), null);
  assert.equal(page.document.activeElement.id, 'rb-panel', 'nessun pulsante dopo: focus su «Filtri»');
  assert.equal(page.el('chips').hidden, true, 'nessun filtro: riga nascosta');
  assert.equal(page.local.has(KEY), false);
});

test('filtri attivi: «Cancella tutto» toglie tutto (anche nessun tipo acceso); senza filtri la riga è nascosta', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 5, 'cinque navi');
  assert.equal(page.el('chips').hidden, true);
  assert.equal(page.el('chips').innerHTML, '');
  const none = startPage({ routes, local: { [KEY]: 'v=2&types=&seen=15' } });
  await sleep(30);
  assert.match(none.el('chips').innerHTML, /Togli il filtro: Nessun tipo/);
  chip(none, 'all');
  assert.equal(none.get('noTypes'), false);
  assert.equal(none.get('filter'), null);
  assert.equal(none.el('chips').hidden, true);
  assert.equal(none.document.activeElement.id, 'rb-panel');
});
