// Lotto B, punto 72: ricerche recenti e navi aperte di recente nella pagina (boatradar.html) senza browser
// (test/pagina-helpers.js). Salvataggio in localStorage['boatradar:recenti'] (la ricerca in openResult, la nave in
// select), ricarica, localStorage che lancia, campo con il focus e meno di 2 caratteri → gruppi «Ricerche recenti» e
// «Navi aperte di recente» con «Cancella recenti» in fondo, Invio sulle due righe, cancellazione; risultati della
// ricerca sotto l'intestazione «Navi». Logica pura in test/recenti-logica.test.js; nel browser il passo 3a bis di
// tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:recenti', MIN = 60000;
const ship = (mmsi, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [8.9, 44.42] }, properties: { mmsi, ...props } });
const features = now => [
  ship(247555002, { name: 'GEMELLA', shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 3 * MIN }),
  ship(247123450, { name: 'LAGUNA PRIMA', shipType: 70, sog: 11, timestampExternal: now() - MIN }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
  if (url.startsWith('/api/vessel')) return { body: null };
  if (url.startsWith('/api/search')) return { body: () => [] };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: features(now) }) };
};
async function ready(opts = {}) {
  const page = startPage({ routes, ...opts });
  await until(() => page.markers().size === 2, 'due navi in mappa');
  return page;
}
const type = (page, text) => { page.el('q').value = text; page.dispatch('q', 'input'); };
const key = (page, k) => page.dispatch('q', 'keydown', { key: k });
// focus dato dall'utente con la tastiera: Tab (keydown sul documento), poi il focus sul campo
const focusQ = page => { page.keydown('Tab'); page.el('q').focus(); page.dispatch('q', 'focus'); };
const shown = page => page.el('results').style.display === 'block';
const saved = page => JSON.parse(page.local.get(KEY) || 'null');
const recentRows = page => [...page.el('results').innerHTML.matchAll(/<div role="option" id="rec-(\d+)" data-rec="\d+"[^>]*>(.*?)<\/div>/g)]
  .map(m => m[2].replace(/<span class="sr-only">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, ''));
const STORED = JSON.stringify({ v: 1, q: ['gemella', 'laguna'], ships: [{ mmsi: 247123450, name: 'LAGUNA PRIMA' }, { mmsi: 636000001, name: 'LONTANA' }] });

test('salvataggio: la ricerca scelta (openResult) e la nave aperta (select) in localStorage, in cima e senza doppioni', async () => {
  const page = await ready();
  type(page, 'gemella');
  await until(() => shown(page), 'risultati');
  // risultati sotto l'intestazione «Navi» (gruppo pronto per porti e zone)
  assert.match(page.el('results').innerHTML, /^<div role="group" aria-labelledby="res-g-ships"><div class="ghead" id="res-g-ships" role="presentation">Navi<\/div><div role="option" id="res-247555002"/);
  await key(page, 'Enter').results[0];
  assert.equal(page.get('selected'), 247555002);
  assert.deepEqual(saved(page), { v: 1, q: ['gemella'], ships: [{ mmsi: 247555002, name: 'GEMELLA' }] });
  page.get('closePanel()');
  page.get('select(247123450)');
  type(page, 'GEMELLA');
  await until(() => shown(page), 'risultati');
  await key(page, 'Enter').results[0];
  const s = saved(page);
  assert.deepEqual(s.q, ['GEMELLA'], 'stessa ricerca (senza maiuscole): una sola voce, in cima, col testo nuovo');
  assert.deepEqual(s.ships.map(x => x.mmsi), [247555002, 247123450]);
});

test('ricarica: campo con il focus e meno di 2 caratteri → «Ricerche recenti», «Navi aperte di recente», «Cancella recenti»', async () => {
  const page = await ready({ local: { [KEY]: STORED } });
  assert.equal(shown(page), false);
  focusQ(page);
  assert.equal(shown(page), true);
  const h = page.el('results').innerHTML;
  assert.match(h, /<div role="group" aria-labelledby="rec-gq"><div class="ghead" id="rec-gq" role="presentation">Ricerche recenti<\/div>/);
  assert.match(h, /<div role="group" aria-labelledby="rec-gs"><div class="ghead" id="rec-gs" role="presentation">Navi aperte di recente<\/div>/);
  assert.deepEqual(recentRows(page), ['gemella', 'laguna', 'LAGUNA PRIMA247123450', 'LONTANA636000001', 'Cancella recenti']);
  assert.equal(page.el('q').attributes['aria-expanded'], 'true');
  assert.match(page.el('search-live').textContent, /^Recenti: 2 ricerche e 2 navi/);
  // una lettera: restano i recenti; due: parte la ricerca
  type(page, 'g');
  assert.equal(recentRows(page).length, 5);
  type(page, 'ge');
  assert.match(page.el('results').innerHTML, /In aggiornamento…/);
  // Esc chiude; freccia giù con il campo corto li riapre con la prima riga attiva
  type(page, '');
  page.keydown('Escape', page.el('q'));
  assert.equal(shown(page), false);
  key(page, 'ArrowDown');
  assert.equal(shown(page), true);
  assert.equal(page.el('q').attributes['aria-activedescendant'], 'rec-0');
  // senza recenti nessun elenco
  const empty = await ready();
  focusQ(empty);
  assert.equal(shown(empty), false);
});

test('Invio su una ricerca recente: riempie il campo e parte la ricerca', async () => {
  const page = await ready({ local: { [KEY]: STORED } });
  focusQ(page);
  key(page, 'ArrowDown'); key(page, 'ArrowDown');
  assert.equal(page.el('q').attributes['aria-activedescendant'], 'rec-1');
  assert.match(page.el('results').innerHTML, /id="rec-1" data-rec="1" aria-selected="true"/);
  const before = page.requests.filter(r => r.url.startsWith('/api/search')).length;
  await key(page, 'Enter').results[0];
  assert.equal(page.el('q').value, 'laguna');
  await until(() => page.requests.filter(r => /^\/api\/search\?q=laguna$/i.test(r.url)).length > before, 'ricerca «laguna»');
  await until(() => /id="res-247123450"/.test(page.el('results').innerHTML), 'risultato');
});

test('Invio su una nave recente: in mappa → vista e scheda; non in mappa → scheda e link in sospeso', async () => {
  const page = await ready({ local: { [KEY]: STORED } });
  focusQ(page);
  for (let i = 0; i < 3; i++) key(page, 'ArrowDown');
  await key(page, 'Enter').results[0];
  assert.equal(page.get('selected'), 247123450);
  assert.equal(shown(page), false);
  assert.equal(page.map.views.at(-1)[1], 11, 'vista sulla nave a zoom 11');
  page.get('closePanel()');
  // nave che non è in mappa: scheda subito (include= al giro dopo) e link in sospeso, che porterà la vista sulla nave
  focusQ(page);
  for (let i = 0; i < 4; i++) key(page, 'ArrowDown');
  assert.equal(page.el('q').attributes['aria-activedescendant'], 'rec-3');
  await key(page, 'Enter').results[0];
  assert.equal(page.get('selected'), 636000001);
  assert.equal(page.el('panel').style.display, 'block');
  assert.equal(page.get('JSON.stringify(linkPending)'), JSON.stringify({ mmsi: 636000001, view: null, follow: false, misses: 0 }));
  // anche il clic su una riga
  page.get('closePanel()');
  focusQ(page);
  const click = page.el('results').listeners.find(l => l.type === 'click').fn;
  await click({ target: { closest: sel => (sel.includes('data-rec') ? { dataset: { rec: '0' } } : null) } });
  assert.equal(page.el('q').value, 'gemella', 'clic sulla prima ricerca recente: campo riempito');
});

test('Cancella recenti: frecce senza giro (mai sull\'ultima riga con freccia su), via da localStorage, avviso con «Annulla»', async () => {
  const page = await ready({ local: { [KEY]: STORED } });
  focusQ(page);
  key(page, 'ArrowUp');   // dall'inizio, freccia su: nessun giro sull'ultima riga («Cancella recenti»)
  assert.equal(page.el('q').attributes['aria-activedescendant'], undefined, 'nessuna riga attiva');
  assert.doesNotMatch(page.el('results').innerHTML, /aria-selected="true"/);
  key(page, 'ArrowDown');
  key(page, 'ArrowUp');
  assert.equal(page.el('q').attributes['aria-activedescendant'], 'rec-0', 'dalla prima riga, freccia su resta lì');
  for (let i = 0; i < 6; i++) key(page, 'ArrowDown');
  assert.equal(page.el('q').attributes['aria-activedescendant'], 'rec-4', 'in fondo resta in fondo, senza giro');
  await key(page, 'Enter').results[0];
  assert.equal(page.local.has(KEY), false);
  assert.equal(shown(page), false);
  // avviso «Recenti cancellati» con «Annulla» (annunciato da #toast-live)
  assert.equal(page.el('toast').style.display, 'block');
  assert.match(page.el('toast').innerHTML, /^Recenti cancellati\. <button type="button" class="tbtn" id="recent-undo" data-undo="recent">Annulla<\/button>$/);
  await until(() => page.el('toast-live').textContent === 'Recenti cancellati. Annulla', 'annuncio');
  focusQ(page);
  assert.equal(shown(page), false, 'niente più recenti');
  // «Annulla»: i recenti tornano (anche in localStorage), avviso chiuso
  page.el('toast').onclick({ target: { closest: sel => (sel.includes('data-undo') ? { dataset: { undo: 'recent' } } : null) } });
  assert.equal(page.el('toast').style.display, 'none');
  assert.deepEqual(saved(page), JSON.parse(STORED));
  focusQ(page);
  assert.deepEqual(recentRows(page), ['gemella', 'laguna', 'LAGUNA PRIMA247123450', 'LONTANA636000001', 'Cancella recenti']);
});

test('localStorage che lancia: i recenti valgono in memoria, senza errori', async () => {
  const page = await ready({ local: 'throw' });
  type(page, 'gemella');
  await until(() => shown(page), 'risultati');
  await key(page, 'Enter').results[0];
  assert.equal(page.get('selected'), 247555002);
  page.get('closePanel()');
  type(page, '');
  focusQ(page);
  assert.deepEqual(recentRows(page), ['gemella', 'GEMELLA247555002', 'Cancella recenti']);
});

test('focus rimesso nel campo dalla pagina (chiusura della scheda): niente elenco dei recenti', async () => {
  const page = await ready({ local: { [KEY]: STORED } });
  // come nel browser, focus() manda subito l'evento focus
  page.el('q').focus = function () { page.document.activeElement = this; page.dispatch('q', 'focus'); };
  page.get('select(247123450)');
  page.get('closePanel()');   // nel DOM finto l'origine del focus non c'è: il focus torna nel campo di ricerca
  assert.equal(page.document.activeElement, page.el('q'));
  assert.equal(shown(page), false);
  // il focus dato dall'utente con la tastiera (Tab, anche più tardi) li mostra
  page.keydown('Tab');
  page.dispatch('q', 'focus');
  assert.equal(shown(page), true);
  page.keydown('Escape', page.el('q'));
  // un tocco sul campo invece li mostra
  page.dispatch('q', 'pointerdown');
  assert.equal(shown(page), true);
});

test('focus arrivato dal browser (scheda del browser tornata visibile, senza Tab né tocco): niente elenco dei recenti', async () => {
  const page = await ready({ local: { [KEY]: STORED } });
  page.el('q').focus();
  page.dispatch('q', 'focus');   // il browser rimette il focus sul campo tornando nella scheda
  assert.equal(shown(page), false);
  // un Tab vecchio (oltre 1 s prima) non vale
  page.keydown('Tab');
  await new Promise(r => setTimeout(r, 150));   // 1,5 s della pagina
  page.dispatch('q', 'focus');
  assert.equal(shown(page), false, 'Tab di prima: il focus di adesso non viene da lì');
  // tasti nel campo: freccia giù li apre; un tocco anche
  key(page, 'ArrowDown');
  assert.equal(shown(page), true);
  page.keydown('Escape', page.el('q'));
  page.dispatch('q', 'pointerdown');
  assert.equal(shown(page), true);
});

test('nome delle navi recenti aggiornato quando arriva da /api/vessel o da un giro', async () => {
  const vesselName = { value: 'ARRIVATA DOPO' };
  const r = (url, now) => (url.startsWith('/api/vessel?mmsi=247000777') ? { delay: 30, body: { mmsi: 247000777, name: vesselName.value, staticTs: now() - MIN } } : routes(url, now));
  const page = startPage({ routes: r, local: { [KEY]: JSON.stringify({ v: 1, q: [], ships: [{ mmsi: 247123450, name: 'NOME VECCHIO' }] }) } });
  await until(() => page.markers().size === 2, 'due navi in mappa');
  // dal giro: LAGUNA PRIMA arriva col suo nome
  assert.equal(saved(page).ships.find(x => x.mmsi === 247123450).name, 'LAGUNA PRIMA', 'nome dal giro');
  // nave aperta senza nome: il nome arriva da /api/vessel
  page.get('select(247000777)');
  assert.equal(saved(page).ships[0].name, null, 'all\'apertura il nome non c\'è');
  await until(() => saved(page).ships[0].name === 'ARRIVATA DOPO', 'nome da /api/vessel');
});
