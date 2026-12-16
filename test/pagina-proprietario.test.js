// Piano 105: il proprietario a mano è l'ultima risorsa. Con un proprietario da Wikidata o da OpenSanctions il blocco «Chi è il
// proprietario?» (registro, campo, catene di società) non c'è; senza, sta in un <details id="owner-manual"> chiuso. Il nome
// scritto resta solo in localStorage['owner:<mmsi>'] e nella scheda si legge «Proprietario (inserito da te)».
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 16, 10, 0);
const SHIP = 247123450;
const feature = () => ({ type: 'Feature', mmsi: SHIP, geometry: { type: 'Point', coordinates: [11.1, 44.1] },
  properties: { mmsi: SHIP, name: 'LAGUNA', shipType: 70, sog: 0, navStat: 5, timestampExternal: T0 - 1000 } });
const routes = (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature()] }) };
};
async function ready() {
  const page = startPage({ routes, manualTime: T0, raf: false });
  await until(() => page.markers().size === 1, 'nave');
  return page;
}
const card = (page, v) => { page.get(`meta.set(${SHIP}, ${JSON.stringify({ name: 'LAGUNA', shipType: 70, staticTs: T0 - 3600000, ...v })}); select(${SHIP})`);
  return page.el('panel-head').innerHTML + page.el('content').innerHTML; };

test('proprietario da Wikidata: niente blocco manuale, né campo né catene di società', async () => {
  const page = await ready();
  const html = card(page, { imo: 9074729, wikidata: { q: 'Q1', owners: [{ q: 'Q2', name: 'Acme Shipping' }] } });
  assert.doesNotMatch(html, /owner-manual/);
  assert.doesNotMatch(html, /id="company"/);
  assert.doesNotMatch(html, /data-company=/);
  assert.doesNotMatch(html, /Chi è il proprietario/);
  assert.match(html, /<h3>Altre fonti<\/h3>/, 'il resto della scheda c\'è');
});

test('proprietario solo da OpenSanctions (società): niente blocco manuale', async () => {
  const page = await ready();
  const html = card(page, { sanctions: [{ why: 'sanction', date: '', companies: ['Acme Ltd'], url: 'https://www.opensanctions.org/entities/x/' }] });
  assert.doesNotMatch(html, /owner-manual/);
});

test('senza proprietario automatico: <details id="owner-manual"> chiuso con il testo esatto, Equasis con l\'IMO', async () => {
  const page = await ready();
  const html = card(page, { imo: 9074729, wikidata: { q: 'Q1', year: 2001 } });   // Wikidata c'è ma senza proprietari
  assert.match(html, /<details id="owner-manual"><summary>Proprietario non trovato nelle fonti automatiche — cercalo su Equasis<\/summary>/);
  assert.doesNotMatch(html, /<details id="owner-manual" open/);
  assert.match(html, /<button class="owner" data-registry="equasis" data-id="9074729">/);
  assert.match(html, /id="company"/);
  assert.match(html, /data-company=/);
});

test('senza IMO il pulsante usa ITU con l\'MMSI', async () => {
  const page = await ready();
  const html = card(page, {});
  assert.match(html, /<button class="owner" data-registry="itu" data-id="247123450">/);
});

test('il nome scritto va solo in localStorage[owner:mmsi], la scheda dice «Proprietario (inserito da te)» e nessuna richiesta lo contiene', async () => {
  const page = await ready();
  card(page, {});
  const before = page.requests.length;
  page.el('company').value = 'HUNDORP SHIPPING INC';
  page.dispatch('content', 'input', { target: page.el('company') });
  assert.equal(page.local.get(`owner:${SHIP}`), 'HUNDORP SHIPPING INC');
  assert.match(page.el('facts').innerHTML, /<tr class="owned"><td>Proprietario \(inserito da te\)<\/td><td>HUNDORP SHIPPING INC<\/td><\/tr>/);
  assert.ok(!page.requests.slice(before).some(r => /HUNDORP/i.test(r.url + JSON.stringify(r.body || ''))), 'nessuna richiesta con il nome');
});

test('un clic su una catena di società o sul registro con il blocco assente non lancia', async () => {
  const page = await ready();
  card(page, { wikidata: { q: 'Q1', owners: [{ q: 'Q2', name: 'Acme' }] } });
  assert.doesNotThrow(() => page.dispatch('content', 'click', { target: { closest: sel => (sel === '[data-company]' ? { dataset: { company: 'opencorporates' } } : null) } }));
});

test('«📚 Registri» (showRegistries) non cambia: i registri della nave e delle società', async () => {
  const page = await ready();
  page.get('showRegistries()');
  const html = page.el('content').innerHTML;
  assert.match(html, /Registri della nave/);
  assert.match(html, /data-registry="equasis"/);
});
