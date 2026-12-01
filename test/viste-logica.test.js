// Gruppo 5, lotto B, punto 39: viste salvate, funzioni pure di public/ais-logic.js. localStorage['boatradar:viste'] =
// { v: 1, views: [{ id, name, h, created }] } con h = viewHash del punto 25 (validato con parseLink); parseViews/saveViews
// mai eccezioni, al più VIEW_MAX (20), id /^v[a-z0-9]{1,24}$/ senza doppioni, nome cleanText ≤ 32 (vuoto «Vista N»).
// La pagina: test/pagina-viste.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { VIEW_MAX, parseViews, saveViews, parseLink } = require('../public/ais-logic');

const raw = views => JSON.stringify({ v: 1, views });

test('parseViews: una vista valida, il suo hash rinormalizzato con viewHash', () => {
  const out = parseViews(raw([{ id: 'v1', name: 'Genova', h: '#44.40000,8.9,11', created: 5 }]));
  assert.deepEqual(out, [{ id: 'v1', name: 'Genova', h: '#44.4,8.9,11', created: 5 }]);
  assert.deepEqual(parseLink('', out[0].h).view, { lat: 44.4, lon: 8.9, zoom: 11 });
});

test('parseViews: attraverso l\'antimeridiano la longitudine resta in ±180', () => {
  const [a, b] = parseViews(raw([{ id: 'va', name: 'Fiji', h: '#-17.8,179.99,8' }, { id: 'vb', name: 'Oltre', h: '#-17.8,190,8' }]));
  assert.equal(a.h, '#-17.8,179.99,8');
  assert.equal(b.h, '#-17.8,-170,8');
});

test('parseViews: lat oltre ±85,0511 portata al limite, oltre ±90 scartata; zoom 0 → 1, 19 → 18', () => {
  const out = parseViews(raw([{ id: 'v1', h: '#89,10,5' }, { id: 'v2', h: '#91,10,5' }, { id: 'v3', h: '#10,10,0' }, { id: 'v4', h: '#10,10,19' }]));
  assert.deepEqual(out.map(v => v.h), ['#85.051,10,5', '#10,10,1', '#10,10,18']);
  assert.deepEqual(out.map(v => v.id), ['v1', 'v3', 'v4']);
});

test('parseViews: al più VIEW_MAX (20); id non validi o doppioni scartati', () => {
  const many = Array.from({ length: 21 }, (_, i) => ({ id: 'v' + i, name: 'N' + i, h: '#10,10,5' }));
  assert.equal(VIEW_MAX, 20);
  assert.equal(parseViews(raw(many)).length, 20);
  const out = parseViews(raw([{ id: 'v1', name: 'A', h: '#1,1,5' }, { id: 'v1', name: 'B', h: '#2,2,5' }, { id: 'x1', h: '#3,3,5' },
    { id: 'V2', h: '#3,3,5' }, { id: 'v' + 'a'.repeat(25), h: '#3,3,5' }, { id: 'v2', h: 'non-un-hash' }]));
  assert.deepEqual(out.map(v => v.name), ['A']);
});

test('parseViews: nome ripulito (cleanText, ≤ 32 caratteri), vuoto → «Vista N» (N = posizione)', () => {
  const out = parseViews(raw([{ id: 'v1', name: '<img src=x onerror=alert(1)>\u0007', h: '#1,1,5' }, { id: 'v2', name: '  ', h: '#1,1,5' },
    { id: 'v3', name: 'x'.repeat(40), h: '#1,1,5' }]));
  assert.equal(out[0].name, '<img src=x onerror=alert(1)>', 'testo semplice: la pagina lo passa da esc()');
  assert.equal(out[1].name, 'Vista 2');
  assert.equal(out[2].name, 'x'.repeat(32));
  assert.equal(out[0].created, null);
});

test('parseViews: JSON rotto, versione diversa, non un elenco → [] senza eccezioni', () => {
  for (const r of [null, '', '{', '[]', '{"v":2,"views":[]}', '{"v":1,"views":{}}', '{"v":1,"views":[null,5,"x"]}']) assert.deepEqual(parseViews(r), [], String(r));
});

test('saveViews: JSON con v 1 e le sole viste valide, rileggibile', () => {
  const list = [{ id: 'v1', name: 'Genova', h: '#44.4,8.9,11', created: 7 }, { id: 'bad', h: '#1,1,1' }];
  const s = saveViews(list);
  assert.deepEqual(JSON.parse(s), { v: 1, views: [{ id: 'v1', name: 'Genova', h: '#44.4,8.9,11', created: 7 }] });
  assert.deepEqual(parseViews(s), [list[0]]);
  assert.deepEqual(JSON.parse(saveViews(null)), { v: 1, views: [] });
});
