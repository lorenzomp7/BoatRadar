// Piano 107: riquadro «Identità» della scheda nave (boatradar.html) senza browser (test/pagina-helpers.js): dati di Wikidata da
// /api/vessel, ognuno con la fonte e il link alla voce; foto di Commons con autore e licenza (non caricata col risparmio dati);
// campi mancanti non scritti, nessun gruppo senza dati, testi di terzi sempre da esc(). Logica pura: test/sanzioni-logica.test.js.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 16, 10, 0);
const SHIP = 319225400;
const WD = { q: 'Q1001', year: 2023, builder: 'Cantiere Navale Prova', owners: [{ q: 'Q14684', name: 'Jeff Bezos' }], port: 'Porto di Prova',
  photo: { file: 'Koru 2023.jpg', author: 'Mario Rossi', license: 'CC BY-SA 4.0' } };
const feature = () => ({ type: 'Feature', mmsi: SHIP, geometry: { type: 'Point', coordinates: [11.1, 44.1] },
  properties: { mmsi: SHIP, name: 'KORU', shipType: 36, sog: 0, navStat: 5, timestampExternal: T0 - 1000 } });
const mkRoutes = vessel => (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: vessel };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature()] }) };
};
async function ready(vessel = null) {
  const page = startPage({ routes: mkRoutes(vessel), manualTime: T0, raf: false });
  await until(() => page.markers().size === 1, 'nave');
  return page;
}
const card = (page, v) => { page.get(`meta.set(${SHIP}, ${JSON.stringify({ name: 'KORU', shipType: 36, staticTs: T0 - 3600000, ...v })}); select(${SHIP})`);
  return page.el('panel-head').innerHTML + page.el('content').innerHTML; };

test('gruppo «Identità»: anno, cantiere, proprietario, porto di registro, ognuno con «fonte: Wikidata» e il link alla voce', async () => {
  const page = await ready();
  const html = card(page, { wikidata: WD });
  assert.match(html, /<th colspan="2" scope="rowgroup">Identità<\/th>/);
  const src = '<small class="portsrc">fonte: <a href="https:\\/\\/www\\.wikidata\\.org\\/wiki\\/Q1001" target="_blank" rel="noopener">Wikidata<\\/a><\\/small>';
  for (const [label, value] of [['Anno \\(entrata in servizio\\)', '2023'], ['Cantiere', 'Cantiere Navale Prova'], ['Proprietario', 'Jeff Bezos'], ['Porto di registro', 'Porto di Prova']]) {
    assert.match(html, new RegExp(`<tr><td>${label}</td><td>${value}${src}</td></tr>`), label);
  }
  assert.ok(html.indexOf('Identità') > html.indexOf('Nominativo'), 'dopo chi è la nave');
});

test('foto: figure con autore, licenza e Wikimedia Commons, caricamento pigro, senza referrer, link al file', async () => {
  const page = await ready();
  const html = card(page, { wikidata: WD });
  assert.match(html, /<figure class="idphoto"><img src="https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/Koru%202023\.jpg\?width=480" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="Foto della nave KORU">/);
  assert.match(html, /<figcaption>Foto: Mario Rossi, CC BY-SA 4\.0, Wikimedia Commons · <a href="https:\/\/commons\.wikimedia\.org\/wiki\/File:Koru%202023\.jpg" target="_blank" rel="noopener">file<\/a><\/figcaption>/);
});

test('col risparmio dati la foto non si carica: solo il link a Commons', async () => {
  const page = await ready();
  page.get('saver.on = true');
  const html = card(page, { wikidata: WD });
  assert.doesNotMatch(html, /<img /);
  assert.match(html, /Vedi su Wikimedia Commons/);
  assert.match(html, /Risparmio dati: foto non caricata/);
  assert.match(html, /Cantiere Navale Prova/, 'il resto del riquadro c\'è');
});

test('un campo mancante non compare; senza wikidata nessun gruppo né riga vuota', async () => {
  const page = await ready();
  let html = card(page, { wikidata: { q: 'Q5', year: 1999 } });
  assert.match(html, /Anno \(entrata in servizio\)/);
  for (const l of ['Cantiere', 'Proprietario', 'Porto di registro']) assert.doesNotMatch(html, new RegExp(`<td>${l}</td>`), l);
  assert.doesNotMatch(html, /<figure/);
  html = card(page, {});
  assert.doesNotMatch(html, /Identità/);
  assert.doesNotMatch(html, /Wikidata/);
});

test('un nome con codice HTML è mostrato come testo (esc), anche in alt e didascalia', async () => {
  const page = await ready();
  const evil = '<img src=x onerror=alert(1)>';
  const html = card(page, { name: evil, wikidata: { q: 'Q1', builder: evil, owners: [{ q: 'Q2', name: evil }], port: evil,
    photo: { file: 'a"b.jpg', author: evil, license: '"><script>' } } });
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /alt="[^"]*"[^>]*onerror/);
});

test('/api/vessel con wikidata: la scheda aperta si rifà da sola con il gruppo «Identità»', async () => {
  const page = await ready({ mmsi: SHIP, name: 'KORU', shipType: 36, staticTs: T0 - 1000, wikidata: WD });
  page.get(`select(${SHIP})`);
  await until(() => /Identità/.test(page.el('content').innerHTML), 'gruppo Identità');
  assert.match(page.el('content').innerHTML, /Jeff Bezos/);
});
