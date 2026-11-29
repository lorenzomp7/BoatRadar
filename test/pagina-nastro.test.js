// Lotto C (media-3), punto 73: nastro dei filtri rapidi nell'header di boatradar.html, senza browser
// (test/pagina-helpers.js). Le pillole scrivono solo con setFilter (stesso filtro della legenda, salvato in
// localStorage['boatradar:filtri']); tabindex mobile con frecce, Home e Fine; il link porta tipi e movimento
// (?tipi=…&moto=…) e l'indirizzo segue il filtro. Funzioni pure in test/nastro-logica.test.js; nel browser vero la
// sezione «nastro» di tools/smoke-browser.sh (ribbon_check).
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:filtri';
const BASE = 'https://example.test/boatradar/';
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// un cargo in moto, una petroliera in moto, una petroliera ormeggiata, un diporto fermo; il server finto ignora i filtri
const world = now => [
  ship(247000001, 44.1, 11.1, { name: 'CARGO', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000002, 44.2, 11.2, { name: 'CISTERNA', shipType: 80, sog: 9, cog: 10, navStat: 0, timestampExternal: now() - 1000 }),
  ship(247000003, 44.3, 11.3, { name: 'CISTERNA FERMA', shipType: 80, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(247000004, 44.4, 11.4, { name: 'VELA', shipType: 36, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 4, serverTime: now() }) };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 4, features: world(now) }) };
};
const views = page => page.requests.filter(r => r.url.startsWith('/api/locations?bbox='));
const ids = page => [...page.markers().keys()].sort();
const pressed = page => ['all', 'cargo', 'tanker', 'pleasure', 'still'].filter(k => page.el('rb-' + k).attributes['aria-pressed'] === 'true');
// clic su una pillola (delegato su #ribbon) e tasto con il focus su una pillola
const pill = key => ({ closest: sel => (sel === '[data-rb]' ? { dataset: { rb: key } } : null) });
const click = (page, key) => page.fireEl('ribbon', 'click', { target: pill(key) });
const key = (page, k, on) => page.dispatch('ribbon', 'keydown', { key: k, target: pill(on) });

test('nastro: una pillola per tipo più «Tutte» e «Ferme», nomi visibili, icone nascoste ai lettori di schermo', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 4, 'quattro navi');
  const html = page.el('ribbon').innerHTML;
  for (const k of ['all', 'cargo', 'tanker', 'passenger', 'fishing', 'pleasure', 'tug', 'highspeed', 'authority', 'other', 'still'])
    assert.match(html, new RegExp(`id="rb-${k}" data-rb="${k}"`), k);
  assert.match(html, /<span aria-hidden="true">🛢️<\/span>Cisterne/);
  assert.match(html, /type="button"/);
  assert.deepEqual(pressed(page), ['all'], 'senza filtri: «Tutte»');
});

test('nastro: clic su «Cisterne» → setFilter con types=tanker, salvato, marker non cisterne tolti, aria-pressed', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 4, 'quattro navi');
  const before = views(page).length;
  click(page, 'tanker');
  assert.equal(page.get('filterKey(filter)'), 'types=tanker');
  assert.equal(page.local.get(KEY), 'v=2&types=tanker');
  assert.deepEqual(ids(page), [247000002, 247000003], 'restano le cisterne, subito');
  assert.deepEqual(pressed(page), ['tanker']);
  assert.equal(page.el('lt-cargo').attributes['aria-pressed'], 'false', 'la legenda segue');
  await until(() => views(page).length > before, 'giro col filtro');
  assert.match(views(page).at(-1).url, /&types=tanker&fmt=2$/);
  // di nuovo «Cisterne» → tutte; il giro dopo le riporta
  click(page, 'tanker');
  assert.equal(page.get('filterKey(filter)'), '');
  assert.equal(page.local.has(KEY), false);
  assert.deepEqual(pressed(page), ['all']);
  await until(() => page.markers().size === 4, 'di nuovo quattro navi');
});

test('nastro: «Tutte» toglie solo i tipi; «Ferme» accende e spegne moving=0 e resta col tipo', async () => {
  const page = startPage({ routes, local: { [KEY]: 'v=2&types=cargo&seen=15' } });
  await until(() => page.markers().size === 1, 'solo il cargo');
  assert.deepEqual(pressed(page), ['cargo']);
  click(page, 'tanker');
  click(page, 'still');
  assert.equal(page.get('filterKey(filter)'), 'types=tanker&seen=15&moving=0');
  await until(() => page.markers().size === 1, 'il giro col filtro nuovo');
  assert.deepEqual(ids(page), [247000003], 'solo la cisterna ferma');
  assert.deepEqual(pressed(page), ['tanker', 'still']);
  click(page, 'all');
  assert.equal(page.get('filterKey(filter)'), 'seen=15&moving=0');
  assert.deepEqual(pressed(page), ['all', 'still']);
  await until(() => page.markers().size === 2, 'le due ferme');
  assert.deepEqual(ids(page), [247000003, 247000004]);
  click(page, 'still');
  assert.equal(page.get('filterKey(filter)'), 'seen=15');
  assert.deepEqual(pressed(page), ['all']);
});

test('nastro: più tipi accesi dalla legenda → nessuna pillola di tipo premuta; nessun tipo → nemmeno «Tutte»', async () => {
  const page = startPage({ routes, local: { [KEY]: 'v=2&types=cargo,tanker' } });
  await until(() => page.markers().size === 3, 'cargo e cisterne');
  assert.deepEqual(pressed(page), []);
  const none = startPage({ routes, local: { [KEY]: 'v=2&types=' } });
  await sleep(50);
  assert.deepEqual(pressed(none), []);
  click(none, 'pleasure');
  assert.equal(none.get('noTypes'), false);
  assert.equal(none.get('filterKey(filter)'), 'types=pleasure');
  await until(() => none.markers().size === 1, 'la vela');
});

test('nastro: tabindex mobile (un solo Tab), frecce sinistra/destra con il giro, Home e Fine; il focus si porta in vista', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 4, 'quattro navi');
  const tab = k => page.el('rb-' + k).attributes.tabindex;
  assert.equal(tab('all'), '0');
  assert.equal(tab('cargo'), '-1');
  let seen = null;
  page.el('rb-cargo').scrollIntoView = o => { seen = o; };
  const e = key(page, 'ArrowRight', 'all');
  assert.equal(e.defaultPrevented, true);
  assert.equal(page.document.activeElement.id, 'rb-cargo');
  assert.equal(JSON.stringify(seen), '{"inline":"nearest","block":"nearest"}', 'mai animato (behavior di default)');
  assert.equal(tab('cargo'), '0');
  assert.equal(tab('all'), '-1');
  key(page, 'ArrowLeft', 'cargo');
  assert.equal(page.document.activeElement.id, 'rb-all');
  key(page, 'ArrowLeft', 'all');
  const last = page.document.activeElement.id;
  key(page, 'Home', last.slice(3));
  assert.equal(page.document.activeElement.id, 'rb-all');
  key(page, 'End', 'all');
  assert.equal(page.document.activeElement.id, last, 'Fine = la stessa del giro a sinistra');
  assert.equal(key(page, 'a', 'all').defaultPrevented, false, 'altri tasti liberi');
  // un clic sposta anche il tabindex sulla pillola premuta
  click(page, 'tanker');
  assert.equal(tab('tanker'), '0');
});

test('nastro: rotella verticale sopra il nastro → scorre in orizzontale (solo se c\'è da scorrere)', async () => {
  const page = startPage({ routes });
  await until(() => page.markers().size === 4, 'quattro navi');
  const r = page.el('ribbon');
  Object.assign(r, { scrollLeft: 0, scrollWidth: 900, clientWidth: 300 });
  const e = page.dispatch('ribbon', 'wheel', { deltaY: 120, deltaX: 0, deltaMode: 0 });
  assert.equal(r.scrollLeft, 120);
  assert.equal(e.defaultPrevented, true);
  assert.equal(page.dispatch('ribbon', 'wheel', { deltaY: 0, deltaX: 40 }).defaultPrevented, false, 'orizzontale: lo fa il browser');
  Object.assign(r, { scrollWidth: 300 });
  assert.equal(page.dispatch('ribbon', 'wheel', { deltaY: 120, deltaX: 0 }).defaultPrevented, false, 'niente da scorrere: la pagina');
});

test('link: ?tipi=cargo&moto=0 con il filtro salvato minSog=5 → types=cargo, moving=0, minSog=5 (salvato)', async () => {
  const page = startPage({ routes, href: BASE + '?tipi=cargo&moto=0', local: { [KEY]: 'v=2&minSog=5' } });
  await sleep(30);
  assert.equal(page.get('filterKey(filter)'), 'types=cargo&minSog=5&moving=0');
  assert.equal(page.local.get(KEY), 'v=2&types=cargo&minSog=5&moving=0');
  assert.deepEqual(pressed(page), ['cargo', 'still']);
  assert.equal(page.el('lt-tanker').attributes['aria-pressed'], 'false', 'la legenda segue');
  await until(() => views(page).length > 0, 'prima vista');
  assert.match(views(page)[0].url, /&types=cargo&minSog=5&moving=0&fmt=2$/);
  // i tipi del link sostituiscono anche «nessun tipo acceso»
  const none = startPage({ routes, href: BASE + '?tipi=pleasure', local: { [KEY]: 'v=2&types=&seen=30' } });
  await sleep(30);
  assert.equal(none.get('noTypes'), false);
  assert.equal(none.get('filterKey(filter)'), 'types=pleasure&seen=30');
});

test('link: senza tipi né moto (o con valori non validi) il filtro salvato resta com\'è', async () => {
  for (const href of [BASE, BASE + '?mmsi=247000001', BASE + '?tipi=pippo&moto=7']) {
    const page = startPage({ routes, href, local: { [KEY]: 'v=2&types=tanker&minSog=5' } });
    await sleep(20);
    assert.equal(page.get('filterKey(filter)'), 'types=tanker&minSog=5', href);
    assert.equal(page.local.get(KEY), 'v=2&types=tanker&minSog=5', href);
    page.stop();
  }
});

test('link: l\'indirizzo segue il filtro (tipi= e moto= dopo un clic, via quando si tolgono)', async () => {
  const page = startPage({ routes, href: BASE, trackView: true });
  await until(() => page.markers().size === 4, 'quattro navi');
  click(page, 'tanker');
  click(page, 'still');
  await until(() => /tipi=tanker&moto=0/.test(page.urls.at(-1) || ''), 'indirizzo con tipi e moto');
  assert.match(page.location.search, /^\?tipi=tanker&moto=0$/);
  click(page, 'all');
  click(page, 'still');
  await until(() => page.urls.length && !/tipi=|moto=/.test(page.urls.at(-1)), 'indirizzo senza filtro');
  assert.equal(page.location.search, '');
});

// Integrazione con il lotto B: pillola «★ Le mie navi» = setFavOnly (fav=1 solo della pagina: niente vista né Baltico,
// solo include= delle preferite; mai nel link né al server)
const FAVS = 'boatradar:preferite';
const favRoutes = (url, now) => {
  if (url.includes('include=')) {
    const ids = url.split('include=')[1].split('&')[0].split(',').map(Number);
    return { body: () => ({ type: 'FeatureCollection', total: ids.length, features: world(now).filter(f => ids.includes(f.mmsi)) }) };
  }
  return routes(url, now);
};

test('nastro: «★ Le mie navi» accende e spegne «Solo le mie navi», i tipi restano; mai nella vista né nel link', async () => {
  const page = startPage({ routes: favRoutes, href: BASE, trackView: true,
    local: { [FAVS]: JSON.stringify({ v: 1, ships: [{ mmsi: 247000004, alias: '', emoji: '', added: 1 }] }) } });
  await until(() => page.markers().size === 4, 'quattro navi');
  assert.match(page.el('ribbon').innerHTML, /id="rb-fav" data-rb="fav"[^>]*><span aria-hidden="true">★<\/span>Le mie navi</);
  assert.equal(page.el('rb-fav').attributes['aria-pressed'], 'false');
  click(page, 'still');
  click(page, 'fav');
  assert.equal(page.get('favOnly'), true);
  assert.equal(page.el('rb-fav').attributes['aria-pressed'], 'true');
  assert.equal(page.local.get(KEY), 'v=2&moving=0&fav=1');
  assert.deepEqual(ids(page), [247000004], 'solo la preferita');
  assert.equal(page.el('rb-panel').getAttribute('aria-label'), 'Filtri, 2 attivi');
  const v = views(page).length;
  await page.tick();
  assert.equal(views(page).length, v, 'nessuna vista con «Solo le mie navi»');
  assert.ok(page.requests.some(r => r.url.includes('include=247000004')), 'la preferita con include=');
  await until(() => /moto=0/.test(page.urls.at(-1) || ''), 'indirizzo aggiornato');
  assert.doesNotMatch(page.urls.at(-1), /fav/, 'le preferite mai nel link');
  // un tipo dal nastro lascia «Solo le mie navi» com'è; di nuovo «★ Le mie navi» lo spegne
  click(page, 'pleasure');
  assert.equal(page.get('favOnly'), true);
  click(page, 'fav');
  assert.equal(page.get('favOnly'), false);
  assert.equal(page.local.get(KEY), 'v=2&types=pleasure&moving=0');
  assert.equal(page.el('rb-fav').attributes['aria-pressed'], 'false');
});
