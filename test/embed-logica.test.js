// Punto 41 (pagina incorporabile embed.html): funzioni pure di public/ais-logic.js usate da public/embed.js. esc (come quella di
// boatradar.html), embedCard (scheda corta della nave, HTML con i dati AIS sempre da esc) ed embedSources (nomi delle fonti da
// citare sotto la scheda). Il comportamento della pagina è in test/pagina-embed.test.js, i file e le liste in test/embed.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const U = AL.parseUnits(null);
const props = {
  mmsi: 247123450, name: 'LAGUNA PRIMA', shipType: 70, sog: 8.4, cog: 123.4, heading: 120, navStat: 0,
  destination: 'VENEZIA', timestampExternal: NOW - 5 * 60000,
};

test('esc: come quella della pagina principale', () => {
  assert.equal(AL.esc('<img src=x onerror=alert(1)>"\'&'), '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;');
  assert.equal(AL.esc(null), '');
  assert.equal(AL.esc(undefined), '');
  assert.equal(AL.esc(12), '12');
});

test('embedCard: righe essenziali (Velocità, Destinazione, Ultimo segnale) marcate per la scheda compatta', () => {
  const h = AL.embedCard(props, NOW, U);
  const ess = [...h.matchAll(/<div class="ec-row ec-ess"><span class="ec-k">([^<]+)</g)].map(m => m[1]);
  assert.deepEqual(ess, ['Velocità', 'Destinazione', 'Ultimo segnale']);
});

test('embedCard: nome, MMSI, tipo, velocità, rotta, stato, destinazione e ultimo segnale', () => {
  const h = AL.embedCard(props, NOW, U);
  assert.match(h, /LAGUNA PRIMA/);
  assert.match(h, /247123450/);
  assert.match(h, new RegExp(AL.typeOf(70).label));
  assert.match(h, new RegExp(AL.fmtSpeed(8.4, U)));
  assert.match(h, /123,4°/);
  assert.match(h, new RegExp(AL.statusWords(0, 8.4, U)));
  assert.match(h, /VENEZIA/);
  assert.match(h, /5 min fa/);
  assert.doesNotMatch(h, /n\.d\./, 'nessun campo mancante');
});

test('embedCard: nessun registro (Equasis, ITU…) né intestazione', () => {
  const h = AL.embedCard(props, NOW, U);
  assert.doesNotMatch(h, /equasis|itu\.int|<a |<header|<h1|href/i);
});

test('embedCard: senza nome «Senza nome»; campi mancanti o non validi «n.d.»', () => {
  const h = AL.embedCard({ mmsi: 247000009 }, NOW, U);
  assert.match(h, /Senza nome/);
  assert.match(h, /247000009/);
  const nd = (h.match(/n\.d\./g) || []).length;
  assert.ok(nd >= 5, `tipo, velocità, rotta, stato, destinazione e segnale mancanti: ${nd} n.d.`);
  const bad = AL.embedCard({ mmsi: 1, name: '  ', sog: 102.3, cog: 360, timestampExternal: 'boh' }, NOW, U);
  assert.match(bad, /Senza nome/);
  assert.equal((bad.match(/n\.d\./g) || []).length, 6);
  assert.doesNotMatch(bad, /NaN|undefined|null/);
  assert.equal(typeof AL.embedCard(null, NOW, U), 'string');
});

test('embedCard: nome e destinazione con HTML sono escapati; il nominativo non compare', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const h = AL.embedCard({ ...props, name: evil, destination: evil }, NOW, U);
  assert.doesNotMatch(h, /<img/);
  assert.doesNotMatch(h, /onerror=alert\(1\)>/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;/);
  assert.doesNotMatch(AL.embedCard({ ...props, callSign: 'ZZ9PLURAL' }, NOW, U), /ZZ9PLURAL/, 'la scheda corta non mostra il nominativo');
  // anche l'MMSI e il tipo sono solo da numeri e testi nostri
  const h2 = AL.embedCard({ ...props, mmsi: '<b>', shipType: '<i>' }, NOW, U);
  assert.doesNotMatch(h2, /<b>|<i>/);
});

test('embedSources: st.credits, altrimenti st.sources (array o oggetto con active), altrimenti le tre di sempre; più la fonte della nave', () => {
  assert.deepEqual(AL.embedSources({ credits: ['openwaters'], sources: ['aisstream'] }, undefined), ['aisstream', 'openwaters'], 'credits vince; la nave senza src è di aisstream');
  assert.deepEqual(AL.embedSources({ sources: ['digitraffic'] }, undefined), ['aisstream', 'digitraffic']);
  assert.deepEqual(AL.embedSources({ sources: { aisstream: { active: false }, barentswatch: { active: true }, openwaters: { active: false } } }, 'bw'), ['barentswatch']);
  assert.deepEqual(AL.embedSources(null, null), ['aisstream', 'openwaters', 'digitraffic'], 'server di prima: le tre di sempre');
  assert.deepEqual(AL.embedSources({}, 'dt'), ['aisstream', 'openwaters', 'digitraffic']);
});

test('embedSources: la fonte della nave (SRC_SOURCE) c\'è sempre, solo nomi noti, nell\'ordine di SOURCE_ORDER, senza Baltico a parte', () => {
  assert.deepEqual(AL.embedSources({ credits: ['aisstream'] }, 'ow'), ['aisstream', 'openwaters']);
  assert.deepEqual(AL.embedSources({ credits: ['kystverket', 'sconosciuta', 7, 'aisstream'] }, 'bw'), ['aisstream', 'barentswatch', 'kystverket']);
  assert.deepEqual(AL.embedSources({ credits: [] }, 'dt'), ['digitraffic'], 'credits vuoto: solo la fonte della nave');
  assert.deepEqual(AL.embedSources({ credits: [] }, 'x'), ['aisstream'], 'src sconosciuto = aisstream');
  assert.deepEqual(AL.embedSources({ credits: [] }, 'constructor'), ['aisstream'], 'solo chiavi proprie');
  assert.deepEqual(AL.embedSources({ credits: ['aisstream'] }, 'ky'), ['aisstream', 'kystverket']);
  const order = AL.SOURCE_ORDER;
  const r = AL.embedSources({ credits: ['kystverket', 'digitraffic', 'openwaters', 'aisstream'] }, 'bw');
  assert.deepEqual(r, order.filter(n => r.includes(n)));
});

test('embed: l\'MMSI si legge con parseLink(location.search, \'\')', () => {
  assert.equal(AL.parseLink('?mmsi=247123450', '').mmsi, 247123450);
  assert.equal(AL.parseLink('?mmsi=abc', '').mmsi, null);
  assert.equal(AL.parseLink('?mmsi=0', '').mmsi, null);
  assert.equal(AL.parseLink('', '').mmsi, null);
});
