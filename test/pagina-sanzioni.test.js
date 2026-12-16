// Piano 104: avvisi di OpenSanctions nella scheda nave, pillola «Segnalate» del nastro, chip e filtro salvato (boatradar.html senza
// browser, test/pagina-helpers.js). Il filtro `flagged` non va mai nell'indirizzo; la società sta nel gruppo «Identità».
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 16, 10, 0);
const KEY = 'boatradar:filtri';
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, timestampExternal: T0 - 1000, sog: 8, cog: 90, navStat: 0, shipType: 70, ...props } });
const world = () => [ship(247000001, 44.1, 11.1, { name: 'SEGNALATA', flg: 1 }), ship(247000002, 44.2, 11.2, { name: 'NORMALE' })];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: world() }) };
};
async function ready(opts = {}, n = 2) {
  const page = startPage({ routes, manualTime: T0, raf: false, ...opts });
  await until(() => page.markers().size === n, 'navi in mappa');
  return page;
}
const pill = key => ({ closest: sel => (sel === '[data-rb]' ? { dataset: { rb: key } } : null) });
const click = (page, key) => page.fireEl('ribbon', 'click', { target: pill(key) });
const card = (page, mmsi, v) => { page.get(`meta.set(${mmsi}, ${JSON.stringify({ name: 'NAVE', shipType: 70, staticTs: T0 - 3600000, ...v })}); select(${mmsi})`);
  return page.el('panel-head').innerHTML + page.el('content').innerHTML; };

test('avviso «Nave sanzionata» con la società, il link all\'entità e l\'attribuzione CC BY-NC 4.0', async () => {
  const page = await ready();
  const html = card(page, 247000001, { sanctions: [{ why: 'sanction', date: '', companies: ['Acme Shipping Ltd'], url: 'https://www.opensanctions.org/entities/ofac-48411/' }] });
  assert.match(html, /<tr class="sanz"><td colspan="2">⚠ Nave sanzionata · Acme Shipping Ltd · <a href="https:\/\/www\.opensanctions\.org\/entities\/ofac-48411\/" target="_blank" rel="noopener">scheda OpenSanctions<\/a><small class="portsrc">Dati: OpenSanctions \(CC BY-NC 4\.0\), uso non commerciale<\/small><\/td><\/tr>/);
  assert.match(html, /<tr><td>Società \(OpenSanctions\)<\/td><td>Acme Shipping Ltd<small/, 'riga nel gruppo «Identità»');
  assert.match(html, /<th colspan="2" scope="rowgroup">Identità<\/th>/);
});

test('fermo con data: «Fermata in porto il 3 dic 2026»; senza data «Fermata in porto»', async () => {
  const page = await ready();
  let html = card(page, 247000001, { sanctions: [{ why: 'detained', date: '2026-12-03', companies: [], url: 'https://www.opensanctions.org/entities/t-1/' }] });
  assert.match(html, /⚠ Fermata in porto il 3 dic 2026 · <a /);
  assert.doesNotMatch(html, /Società \(OpenSanctions\)/);
  html = card(page, 247000001, { sanctions: [{ why: 'detained', date: '', companies: [], url: 'https://www.opensanctions.org/entities/t-1/' }] });
  assert.match(html, /⚠ Fermata in porto · <a /);
  assert.doesNotMatch(html, /Fermata in porto il/);
});

test('testi di terzi e indirizzi non fidati: esc() e nessun link fuori da OpenSanctions', async () => {
  const page = await ready();
  const html = card(page, 247000001, { sanctions: [{ why: 'sanction', date: '', companies: ['<script>alert(1)</script>'], url: 'javascript:alert(1)' }] });
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /&lt;script&gt;/);
});

test('senza sanzioni nessun avviso', async () => {
  const page = await ready();
  assert.doesNotMatch(card(page, 247000002, {}), /sanz|OpenSanctions/);
});

test('pillola «Segnalate»: in mappa solo le navi con flg, chip «Navi segnalate», salvato con flagged=1, mai nell\'indirizzo', async () => {
  const page = await ready();
  assert.match(page.el('ribbon').innerHTML, /id="rb-flagged" data-rb="flagged"[^>]*>.*Segnalate/);
  click(page, 'flagged');
  assert.equal(page.get('filterKey(filter)'), 'flagged=1');
  assert.equal(page.local.get(KEY), 'v=2&flagged=1');
  assert.deepEqual([...page.markers().keys()], [247000001]);
  assert.equal(page.el('rb-flagged').attributes['aria-pressed'], 'true');
  assert.equal(page.el('rb-all').attributes['aria-pressed'], 'true', '«Tutte» = nessun vincolo sui tipi');
  assert.match(page.el('chips').innerHTML, /Navi segnalate/);
  assert.doesNotMatch(JSON.stringify(page.get('currentLink()')), /flagged/);
  await until(() => page.requests.filter(r => r.url.startsWith('/api/locations?bbox=')).at(-1).url.includes('flagged=1'), 'la vista chiede flagged=1');
  click(page, 'flagged');
  assert.equal(page.get('filterKey(filter)'), '');
  await until(() => page.markers().size === 2, 'di nuovo due navi');
});

test('filtro salvato con flagged=1: riletto all\'avvio; il pannello «Filtri» lo conserva nella bozza', async () => {
  const page = await ready({ local: { [KEY]: 'v=2&flagged=1' } }, 1);
  assert.equal(page.get('filterKey(filter)'), 'flagged=1');
  assert.deepEqual([...page.markers().keys()], [247000001]);
  page.get("fpOpen()");
  assert.equal(page.get('filterKey(fp.draft)'), 'flagged=1');
  // una modifica della bozza (movimento) non perde flagged
  page.get("fp.draft = parseFilter({ ...filterQuery(fp.draft), moving: '1' })");
  assert.equal(page.get('filterKey(fp.draft)'), 'moving=1&flagged=1');
});
