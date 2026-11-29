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
