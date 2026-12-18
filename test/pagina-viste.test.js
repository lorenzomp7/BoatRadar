// Gruppo 5, lotto B, punto 39: viste salvate nella pagina (boatradar.html) senza browser (test/pagina-helpers.js). Quarta
// scheda «Viste (N)» di #sheet (#tab-views, #sheet-views): «Nome» (#view-name) e «Salva questa vista» (#view-new) →
// localStorage['boatradar:viste']; una riga per vista con «Vai» (setView, senza animazione con prefers-reduced-motion,
// focus sulla mappa), «Link» ed «Elimina» (avviso «Vista eliminata.» [Annulla], punto 81). Frecce a giro sulle quattro
// schede. Logica in test/viste-logica.test.js; nel browser views_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const KEY = 'boatradar:viste';
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 0, serverTime: now() }) };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 0, features: [] }) };
};
const saved = page => JSON.parse(page.local.get(KEY) || '{"views":[]}').views;
const click = (page, attr, id) => page.fireEl('view-list', 'click', { target: { closest: sel => (sel === `[${attr}]` ? { dataset: { [attr.replace(/^data-v/, 'v')]: id } } : null) } });
async function ready(opts = {}) {
  const page = startPage({ routes, trackView: true, ...opts });
  await until(() => page.get('loadedOnce'), 'primo giro');
  return page;
}

test('«Salva questa vista» → boatradar:viste e una riga; «Vai» → setView con la vista e il focus sulla mappa', async () => {
  const page = await ready();
  page.setCenter({ lat: 44.4, lng: 8.9 });
  page.setZoom(11);
  page.get('setSheetTab("views")');
  assert.equal(page.el('sheet-views').hidden, false);
  page.el('view-name').value = 'Porto di Genova';
  page.dispatch('view-new', 'click');
  const [v] = saved(page);
  assert.equal(v.name, 'Porto di Genova');
  assert.equal(v.h, '#44.4,8.9,11');
  assert.match(v.id, /^v[a-z0-9]{1,24}$/);
  assert.equal(page.el('view-name').value, '', 'campo svuotato');
  assert.equal(page.el('view-count').textContent, '1');
  assert.match(page.el('view-list').innerHTML, /<b>Porto di Genova<\/b><small>zoom 11<\/small>/);
  assert.match(page.el('view-list').innerHTML, new RegExp(`data-vgo="${v.id}">Vai<span class="sr-only"> Porto di Genova</span>`));
  page.setCenter({ lat: 10, lng: 10 });
  page.setZoom(5);
  const n = page.map.views.length;
  click(page, 'data-vgo', v.id);
  assert.deepEqual(JSON.parse(JSON.stringify(page.map.views.slice(n))), [[[44.4, 8.9], 11, { animate: true }]]);
  assert.equal(page.document.activeElement, page.el('map'));
  // con prefers-reduced-motion senza animazione
  page.setMedia('(prefers-reduced-motion: reduce)', true);
  click(page, 'data-vgo', v.id);
  assert.deepEqual(JSON.parse(JSON.stringify(page.map.views.at(-1))), [[44.4, 8.9], 11, { animate: false }]);
});

test('nome vuoto → «Vista N»; il nome passa da esc(); al massimo 20 viste', async () => {
  const many = Array.from({ length: 19 }, (_, i) => ({ id: 'v' + i, name: 'N' + i, h: '#10,10,5' }));
  const page = await ready({ local: { [KEY]: JSON.stringify({ v: 1, views: many }) } });
  page.get('setSheetTab("views")');
  page.el('view-name').value = '<img src=x onerror=alert(1)>';
  page.dispatch('view-new', 'click');
  assert.match(page.el('view-list').innerHTML, /<b>&lt;img src=x onerror=alert\(1\)&gt;<\/b>/);
  assert.doesNotMatch(page.el('view-list').innerHTML, /<img/);
  page.el('view-name').value = '';
  page.dispatch('view-new', 'click');
  assert.equal(saved(page).length, 20);
  assert.match(page.el('toast').innerHTML, /Al massimo 20 viste: eliminane una\./);
  // vuoto: «Vista N»
  const other = await ready();
  other.get('setSheetTab("views")');
  other.dispatch('view-new', 'click');
  assert.equal(saved(other)[0].name, 'Vista 1');
});

test('«Elimina» → tolta subito, avviso «Vista eliminata.» [Annulla] la rimette al suo posto', async () => {
  const views = [{ id: 'va', name: 'A', h: '#1,1,5' }, { id: 'vb', name: 'B', h: '#2,2,5' }, { id: 'vc', name: 'C', h: '#3,3,5' }];
  const page = await ready({ local: { [KEY]: JSON.stringify({ v: 1, views }) } });
  page.get('setSheetTab("views")');
  click(page, 'data-vdel', 'vb');
  assert.deepEqual(saved(page).map(v => v.id), ['va', 'vc']);
  assert.match(page.el('toast').innerHTML, /^Vista eliminata\. <button type="button" class="tbtn" id="view-undo-del" data-undo="view">Annulla<\/button>$/);
  assert.equal(page.document.activeElement, page.el('view-undo-del'));
  page.el('toast').onclick({ target: { closest: sel => (/data-undo/.test(sel) ? {} : null) } });
  assert.deepEqual(saved(page).map(v => v.id), ['va', 'vb', 'vc']);
});

test('«Link» copia l\'indirizzo della vista (senza nave): appunti o il campo da copiare', async () => {
  const writes = [];
  const page = await ready({ href: 'https://example.org/boatradar.html?tipi=cargo#5,5,5', nav: { clipboard: { writeText: async t => { writes.push(t); } } },
    local: { [KEY]: JSON.stringify({ v: 1, views: [{ id: 'va', name: 'A', h: '#44.4,8.9,11' }] }) } });
  page.get('setSheetTab("views")');
  await click(page, 'data-vlink', 'va');
  await until(() => writes.length === 1, 'appunti');
  assert.equal(writes[0], 'https://example.org/boatradar.html#44.4,8.9,11');
  await until(() => /Link della vista «A» copiato/.test(page.el('toast').innerHTML), 'avviso');
});

test('frecce sulle cinque schede, a giro; Home e Fine', async () => {
  const page = await ready();
  const key = k => page.dispatch('sheet-tabs', 'keydown', { key: k });
  page.get('setSheetTab("zones")');
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'views');
  assert.equal(page.el('tab-views').attributes['aria-selected'], 'true');
  assert.equal(page.el('tab-views').attributes.tabindex, '0');
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'near', 'quinta scheda «Vicino a me» (voci 29, 67, 40)');
  key('ArrowRight');
  assert.equal(page.get('sheet.tab'), 'area', 'a giro');
  key('ArrowLeft');
  assert.equal(page.get('sheet.tab'), 'near');
  key('Home');
  assert.equal(page.get('sheet.tab'), 'area');
  key('End');
  assert.equal(page.get('sheet.tab'), 'near');
  assert.equal(page.el('sheet-zones').hidden, true);
  assert.equal(page.el('sheet-near').hidden, false);
});
