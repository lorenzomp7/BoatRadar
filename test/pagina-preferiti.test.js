// Lotto B (media-3, punto 26): le mie navi nella pagina (boatradar.html) senza browser (test/pagina-helpers.js). Pulsante
// ☆ della scheda → localStorage['boatradar:preferite'], ricarica; include= con la selezionata e le preferite (anche a scheda
// chiusa, al massimo 50 MMSI); «Solo le mie navi» (fav=1, solo della pagina: niente vista né Baltico, mai nella query);
// distintivo sul marker (options.badge); scheda «Le mie navi» con età e destinazione; alias e testi AIS sempre con esc().
// Logica pura in test/preferiti-logica.test.js; nel browser favs_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const FAV = 'boatradar:preferite', FILTERS = 'boatradar:filtri', MIN = 60000;
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// vista: due navi; include= anche di navi fuori dalla vista (LONTANA), con i dati di viaggio come li manda il server del
// lotto A (destination, draught, eta solo in include=)
const VIEW = now => [
  ship(247000001, 44.1, 11.1, { name: 'CARGO MONDO', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: now() - 12 * MIN }),
  ship(247000002, 44.2, 11.2, { name: 'PETROLIERA', shipType: 80, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
];
const FAR = now => ship(636000001, 10, 60, { name: 'LONTANA', shipType: 70, sog: 9, cog: 10, navStat: 0, timestampExternal: now() - 2 * MIN });
const VOYAGE = { 247000001: { destination: 'GENOVA', draught: 8.1 }, 636000001: { destination: 'SINGAPORE' } };
const routes = (url, now) => {
  if (url.endsWith('/vessels')) return { body: [] };
  if (url.includes('digitraffic')) return { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?include=')) {
    const ids = url.split('include=')[1].split('&')[0].split(',').map(Number);
    return { body: () => ({ type: 'FeatureCollection', total: ids.length, features: [...VIEW(now), FAR(now)].filter(f => ids.includes(f.mmsi))
      .map(f => ({ ...f, properties: { ...f.properties, ...VOYAGE[f.mmsi] } })) }) };
  }
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: VIEW(now) }) };
};
const stored = (...ships) => JSON.stringify({ v: 1, ships: ships.map(s => (typeof s === 'number' ? { mmsi: s } : s)) });
const saved = page => JSON.parse(page.local.get(FAV) || 'null');
const includes = page => page.requests.filter(r => r.url.includes('include=')).map(r => r.url.split('include=')[1].split('&')[0]);
const views = page => page.requests.filter(r => r.url.startsWith('/api/locations?bbox='));
const balticReqs = page => page.requests.filter(r => r.url.includes('digitraffic') && r.url.includes('/locations'));
const text = html => html.replace(/<span class="sr-only">[^<]*<\/span>/g, '').replace(/<span[^>]* aria-hidden="true"[^>]*>[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const favRows = page => [...page.el('fav-list').innerHTML.matchAll(/<button type="button" class="row" data-fav="(\d+)">(.*?)<\/button>/g)]
  .map(m => ({ mmsi: Number(m[1]), text: text(m[2]) }));
async function ready(opts = {}, min = 2) {
  const page = startPage({ routes, ...opts });
  await until(() => page.markers().size >= min, 'navi in mappa');
  return page;
}

test('☆ nella scheda → salvata in localStorage (aria-pressed, ★), ricaricando c\'è ancora; di nuovo → tolta', async () => {
  const page = await ready();
  page.get('select(247000001)');
  assert.equal(page.el('fav').attributes['aria-pressed'], 'false');
  assert.equal(page.el('fav-icon').textContent, '☆');
  page.dispatch('fav', 'click');
  assert.equal(page.el('fav').attributes['aria-pressed'], 'true');
  assert.equal(page.el('fav-icon').textContent, '★');
  const s = saved(page);
  assert.equal(s.v, 1);
  assert.deepEqual(s.ships.map(x => x.mmsi), [247000001]);
  assert.ok(Number.isFinite(s.ships[0].added), 'added: ora dell\'aggiunta');
  assert.equal(page.el('fav-edit').hidden, false, 'nome personale e simbolo da scegliere');
  assert.equal(page.el('fav-count').textContent, '1');
  const again = startPage({ routes, local: { [FAV]: page.local.get(FAV) } });
  await until(() => again.markers().size >= 2, 'navi');
  assert.equal(again.get('favs.has(247000001)'), true);
  again.get('select(247000001)');
  assert.equal(again.el('fav').attributes['aria-pressed'], 'true');
  again.dispatch('fav', 'click');
  assert.equal(again.local.has(FAV), false, 'nessuna preferita: chiave tolta');
  assert.equal(again.el('fav').attributes['aria-pressed'], 'false');
  assert.equal(again.el('fav-edit').hidden, true);
});

test('include=: prima la selezionata (scheda aperta), poi le preferite, senza doppioni; a scheda chiusa solo le preferite', async () => {
  const page = await ready({ local: { [FAV]: stored(636000001, 247000002) } });
  assert.equal(includes(page).at(-1), '636000001,247000002', 'preferite anche senza scheda aperta');
  await until(() => page.markers().has(636000001), 'la preferita fuori dalla vista è in mappa (include=)');
  page.get('select(247000002)');
  await page.tick();
  assert.equal(includes(page).at(-1), '247000002,636000001');
  page.get('closePanel()');
  await page.tick();
  assert.equal(includes(page).at(-1), '636000001,247000002');
});

test('include=: 49 preferite + la selezionata → 50 MMSI; la cinquantesima preferita non si aggiunge (avviso)', async () => {
  const many = Array.from({ length: 49 }, (_, i) => 300000000 + i);
  const page = await ready({ local: { [FAV]: stored(...many) } });
  page.get('select(247000001)');
  await page.tick();
  const ids = includes(page).at(-1).split(',').map(Number);
  assert.equal(ids.length, 50);
  assert.equal(ids[0], 247000001);
  page.dispatch('fav', 'click');
  assert.equal(saved(page).ships.length, 49, 'tetto: niente cinquantesima');
  assert.equal(page.el('fav').attributes['aria-pressed'], 'false');
  assert.match(page.el('toast').innerHTML, /Al massimo 49 navi: togline una/);
});

test('«Solo le mie navi»: niente vista né Baltico, solo include=; fav=1 salvato con il filtro ma mai nella query; «Mostra tutte» lo spegne, un tipo della legenda no', async () => {
  const page = await ready({ local: { [FAV]: stored(247000002) } });
  page.get('setFavOnly(true)');
  assert.equal(page.local.get(FILTERS), 'v=2&fav=1');
  assert.equal(page.el('f-fav').checked, true);
  assert.equal(page.el('filter-count').textContent, ' · 1 attivo');
  assert.deepEqual([...page.markers().keys()], [247000002], 'via subito le navi che non sono mie');
  await sleep(60);
  const v = views(page).length, b = balticReqs(page).length, inc = includes(page).length;
  await page.tick();
  assert.equal(views(page).length, v, 'nessuna vista');
  assert.equal(balticReqs(page).length, b, 'nessun Baltico');
  assert.ok(includes(page).length > inc, 'include= delle preferite');
  assert.match(page.status(), /^1 in mappa · solo le mie navi · agg\./);
  assert.ok(page.requests.every(r => !/fav=/.test(r.url)), 'fav=1 mai mandato al server');
  // un tipo spento e riacceso nella legenda: «Solo le mie navi» resta
  const clickType = t => page.fireEl('legend', 'click', { target: { closest: sel => (sel === '[data-type]' ? { dataset: { type: t } } : null) } });
  clickType('cargo'); clickType('cargo');
  assert.equal(page.get('favOnly'), true);
  assert.equal(page.local.get(FILTERS), 'v=2&fav=1');
  // ricaricando resta acceso, poi «Mostra tutte» (accanto alla riga di stato) lo spegne
  const again = startPage({ routes, local: { [FAV]: stored(247000002), [FILTERS]: 'v=2&fav=1' } });
  await again.waitStatus(/solo le mie navi/);
  assert.equal(again.get('favOnly'), true);
  assert.equal(views(again).length, 0);
  assert.equal(balticReqs(again).length, 0);
  again.dispatch('status-reset', 'click');
  assert.equal(again.get('favOnly'), false);
  assert.equal(again.local.has(FILTERS), false);
  await until(() => views(again).length > 0, 'di nuovo la vista');
});

test('casella #f-fav del pannello «Filtri» → setFavOnly; con altri filtri il conteggio dice 2', async () => {
  const page = await ready({ local: { [FAV]: stored(247000002), [FILTERS]: 'v=2&types=tanker' } }, 1);
  page.fireEl('legend', 'change', { target: { id: 'f-fav', checked: true } });
  assert.equal(page.get('favOnly'), true);
  assert.equal(page.local.get(FILTERS), 'v=2&types=tanker&fav=1');
  assert.equal(page.el('filter-count').textContent, ' · 2 attivi');
  page.fireEl('legend', 'change', { target: { id: 'f-fav', checked: false } });
  assert.equal(page.local.get(FILTERS), 'v=2&types=tanker');
});

test('distintivo: il marker di una preferita ha options.badge (emoji scelta o ★), le altre no; cambia subito', async () => {
  const page = await ready({ local: { [FAV]: stored({ mmsi: 247000001, emoji: '⛵' }) } });
  const badge = mmsi => page.get(`markers.get(${mmsi}).marker.options.badge`);
  assert.equal(badge(247000001), '⛵');
  assert.equal(badge(247000002), null);
  page.get('select(247000002)');
  page.dispatch('fav', 'click');
  assert.equal(badge(247000002), '★', 'senza emoji: la stella');
  page.dispatch('fav', 'click');
  assert.equal(badge(247000002), null);
});

test('«Le mie navi»: una riga per preferita con età, stato e destinazione (da include=), «non si vede» e l\'elenco vuoto', async () => {
  const empty = await ready();
  assert.match(empty.el('fav-list').innerHTML, /Tocca ☆ nella scheda di una nave per aggiungerla/);
  const page = await ready({ local: { [FAV]: stored(247000001, { mmsi: 247000002, alias: 'Cisterna di Gino', emoji: '⚓' }, 999000001) } });
  await until(() => favRows(page).length === 3 && /GENOVA/.test(page.el('fav-list').innerHTML), 'righe con la destinazione');
  const rows = favRows(page);
  assert.deepEqual(rows.map(r => r.mmsi), [247000001, 247000002, 999000001], 'nell\'ordine salvato');
  assert.equal(rows[0].text, 'CARGO MONDO12 min fa · In navigazione a motore · → GENOVA');
  assert.equal(rows[1].text, 'Cisterna di GinoPETROLIERA · adesso · ⚓ Ormeggiata');
  assert.equal(rows[2].text, 'Senza nomenessuna posizione recente');
  assert.equal(page.get('meta.get(247000001).destination'), 'GENOVA', 'dati di viaggio di include= in meta');
  assert.equal(page.get('meta.get(247000001).draught'), 8.1);
  assert.equal(page.get('meta.get(247000001).staticTs'), undefined, 'mai staticTs: la scheda chiede ancora /api/vessel');
  assert.equal(page.el('fav-count').textContent, '3');
  // clic su una riga → scheda della nave
  page.fireEl('fav-list', 'click', { target: { closest: sel => (sel === '[data-fav]' ? { dataset: { fav: '247000002' } } : null) } });
  assert.equal(page.get('selected'), 247000002);
});

test('schede dell\'elenco: «In quest\'area» e «Le mie navi (N)» con role="tab", frecce e aria-selected; righe dell\'area solo con la sua scheda', async () => {
  const page = await ready({ local: { [FAV]: stored(247000002) }, viewport: { w: 390, h: 844 }, media: { '(max-width: 640px)': true } });
  assert.equal(page.el('tab-area').attributes['aria-selected'], 'true');
  assert.equal(page.el('tab-favs').attributes['aria-selected'], 'false');
  assert.equal(page.el('tab-favs').attributes.tabindex, '-1');
  page.dispatch('sheet-tabs', 'keydown', { key: 'ArrowRight' });
  assert.equal(page.get('sheet.tab'), 'favs');
  assert.equal(page.el('tab-favs').attributes['aria-selected'], 'true');
  assert.equal(page.el('tab-favs').attributes.tabindex, '0');
  assert.equal(page.el('sheet-area').hidden, true);
  assert.equal(page.el('sheet-favs').hidden, false);
  assert.equal(page.document.activeElement, page.el('tab-favs'), 'focus sulla scheda scelta');
  page.get('setStop(1)');
  page.el('list').innerHTML = '';
  page.get('sheet.html = ""; renderList()');
  assert.equal(page.el('list').innerHTML, '', 'righe dell\'area non disegnate con «Le mie navi» aperta');
  assert.match(page.el('sheet-count').textContent, /2 navi in quest'area/, 'il conteggio della maniglia resta dell\'area');
  page.dispatch('sheet-tabs', 'keydown', { key: 'ArrowLeft' });
  assert.equal(page.get('sheet.tab'), 'area');
  assert.match(page.el('list').innerHTML, /data-mmsi="247000001"/);
});

test('alias: «Nome personale» salvato (a change), titolo e tooltip con l\'alias, nome vero nel sottotitolo; <script> resta testo', async () => {
  const page = await ready({ local: { [FAV]: stored(247000001) } });
  page.get('select(247000001)');
  assert.equal(page.el('fav-edit').hidden, true, '«Nome e simbolo» chiuso');
  page.dispatch('fav-edit-btn', 'click');
  assert.equal(page.el('fav-edit').hidden, false);
  page.el('fav-alias').value = '<script>alert(1)</script>';
  page.dispatch('fav-alias', 'change');
  assert.equal(saved(page).ships[0].alias, '<script>alert(1)</script>');
  const head = page.el('panel-head').innerHTML;
  assert.ok(!head.includes('<script>'), head);
  assert.match(head, /<h2>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/h2>/);
  assert.match(head, /CARGO MONDO/, 'nome vero nel sottotitolo');
  // il contenuto del tooltip di Leaflet è HTML: alias (e nome) con esc()
  assert.equal(page.get('tooltipText(247000001)').startsWith('&lt;script&gt;alert(1)&lt;/script&gt;'), true, page.get('tooltipText(247000001)'));
  assert.ok(!page.el('fav-list').innerHTML.includes('<script>'), 'righe con esc()');
  // simbolo: radio dall'elenco fisso
  page.fireEl('fav-emoji', 'change', { target: { name: 'fav-emoji', value: '🐟' } });
  assert.equal(saved(page).ships[0].emoji, '🐟');
  assert.equal(page.get('markers.get(247000001).marker.options.badge'), '🐟');
  page.fireEl('fav-emoji', 'change', { target: { name: 'fav-emoji', value: '<b>' } });
  assert.equal(saved(page).ships[0].emoji, null, 'valore fuori elenco: nessuna emoji');
  // Esc nel campo: torna al nome salvato, senza chiudere la scheda
  page.el('fav-alias').value = 'Altro nome';
  page.dispatch('fav-alias', 'input');
  const e = page.keydown('Escape', page.el('fav-alias'));
  assert.equal(e.defaultPrevented, true);
  assert.equal(page.el('fav-alias').value, '<script>alert(1)</script>');
  assert.equal(page.el('panel').style.display, 'block', 'la scheda resta aperta');
  await sleep(80);
  assert.equal(saved(page).ships[0].alias, '<script>alert(1)</script>', 'la modifica annullata non si salva');
});

test('alias salvato dopo 500 ms senza tasti; localStorage che lancia → le preferite valgono in memoria', async () => {
  const page = await ready({ local: 'throw' });
  page.get('select(247000001)');
  page.dispatch('fav', 'click');
  assert.equal(page.get('favs.has(247000001)'), true);
  page.el('fav-alias').value = 'Barca';
  page.dispatch('fav-alias', 'input');
  await until(() => page.get('favs.get(247000001).alias') === 'Barca', 'alias dopo 500 ms (ora della pagina)');
});
