// Gruppo 5, lotto B, punto 81: togliere senza conferma, con «Annulla», nella pagina (boatradar.html) senza browser
// (test/pagina-helpers.js). toast(html, { back, action }) ha un solo pulsante d'azione e un solo gestore del clic, che chiama
// l'azione dell'avviso di adesso; l'avviso resta TOAST_MS (15 s, di più col focus dentro). Preferita tolta con ★ →
// «Tolta da Le mie navi.» [Annulla] (torna allo stesso posto con alias, emoji, data e le regole «Questa nave»); aggiunta →
// «Salvata in Le mie navi.» [Apri]; regola tolta in «Avvisi attivi» → la riga «Avviso tolto.» [Annulla] fino alla chiusura
// del dialog. Logica in test/annulla-logica.test.js.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const FAV = 'boatradar:preferite', RULES = 'boatradar:avvisi', RECENT = 'boatradar:recenti';
const A = 247000001, B = 247000002, C = 247000003;
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
const VIEW = now => [
  ship(A, 44.1, 11.1, { name: 'CARGO MONDO', shipType: 70, sog: 12, cog: 90, navStat: 0, timestampExternal: now() - 1000 }),
  ship(B, 44.2, 11.2, { name: 'PETROLIERA', shipType: 80, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(C, 44.3, 11.3, { name: 'TERZA', shipType: 70, sog: 5, cog: 10, navStat: 0, timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.endsWith('/vessels')) return { body: [] };
  if (url.includes('digitraffic')) return { body: { type: 'FeatureCollection', features: [] } };
  if (url.endsWith('/status')) return { body: () => ({ hasKey: true, connected: true, vessels: 3, serverTime: now() }) };
  if (url.includes('/vessel?')) return { body: null };
  if (url.includes('/locations?include=')) {
    const ids = url.split('include=')[1].split('&')[0].split(',').map(Number);
    return { body: () => ({ type: 'FeatureCollection', total: ids.length, features: VIEW(now).filter(f => ids.includes(f.mmsi)) }) };
  }
  if (url.includes('/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 3, features: VIEW(now) }) };
};
const favsOf = (...ships) => JSON.stringify({ v: 1, ships });
const rulesOf = (...rules) => JSON.stringify({ v: 1, rules });
const saved = page => JSON.parse(page.local.get(FAV) || 'null');
const savedRules = page => JSON.parse(page.local.get(RULES) || '{"rules":[]}').rules;
// clic vero sul pulsante d'azione dell'avviso (delegato: un solo gestore su #toast)
const clickAction = page => page.el('toast').onclick({ target: { closest: sel => (/data-(act|undo)/.test(sel) ? {} : null) } });
async function ready(opts = {}) {
  const page = startPage({ routes, ...opts });
  await until(() => page.markers().size >= 3, 'navi in mappa');
  return page;
}

test('togli una preferita e tocca «Annulla» mentre l\'avviso c\'è → torna al suo posto (indice, alias, emoji, data, regola)', async () => {
  const ships = [{ mmsi: C, added: 1 }, { mmsi: A, alias: 'Barca di Marco', emoji: '⛵', added: 1700000000000 }, { mmsi: B, added: 2 }];
  const rule = { id: 'r1', scope: 'ship', mmsi: A, types: ['departure'], created: 1 };
  const other = { id: 'r2', scope: 'favs', types: ['arrival'], created: 2 };
  const page = await ready({ local: { [FAV]: favsOf(...ships), [RULES]: rulesOf(rule, other) } });
  const before = JSON.parse(page.get('JSON.stringify(favList)'));
  assert.deepEqual(before.map(s => s.mmsi), [C, A, B]);
  page.get(`select(${A})`);
  page.el('fav').focus();
  page.dispatch('fav', 'click');
  assert.deepEqual(saved(page).ships.map(s => s.mmsi), [C, B], 'tolta subito, senza conferma');
  assert.deepEqual(savedRules(page).map(r => r.id), ['r2'], 'la regola «Questa nave» tolta con lei');
  assert.equal(page.el('fav').attributes['aria-pressed'], 'false');
  assert.equal(page.el('fav-icon').textContent, '☆');
  assert.equal(page.el('toast').style.display, 'block');
  assert.match(page.el('toast').innerHTML, /^Tolta da Le mie navi\.<span class="sr-only"> Premi di nuovo «Tra le mie navi» per annullare\.<\/span> <button type="button" class="tbtn" id="fav-undo" data-undo="fav">Annulla<\/button>$/);
  assert.equal(page.document.activeElement, page.el('fav'), 'il focus resta su ☆');
  clickAction(page);
  assert.equal(page.el('toast').style.display, 'none');
  assert.deepEqual(saved(page).ships, before, 'stesso indice, alias, emoji, data');
  assert.equal(saved(page).ships[1].alias, 'Barca di Marco');
  assert.deepEqual(savedRules(page).map(r => r.id).sort(), ['r1', 'r2']);
  assert.equal(page.el('fav').attributes['aria-pressed'], 'true');
  assert.equal(page.get(`favs.get(${A}).emoji`), '⛵');
});

test('avviso chiuso (15 s) → la rimozione resta e «Annulla» non c\'è più', async () => {
  const page = await ready({ local: { [FAV]: favsOf({ mmsi: A }) } });
  page.get(`select(${A})`);
  page.dispatch('fav', 'click');
  assert.equal(page.el('toast').style.display, 'block');
  await until(() => page.el('toast').style.display === 'none', 'avviso chiuso dopo 15 s', 3000);
  clickAction(page);   // un clic arrivato tardi (o su un avviso di prima) non fa niente
  assert.equal(page.local.has(FAV), false, 'la rimozione resta');
  assert.equal(page.get('favs.size'), 0);
});

test('revisione 4: ☆ di nuovo sulla stessa nave con l\'avviso aperto = «Annulla» (alias, emoji, posto e regole tornano)', async () => {
  const ships = [{ mmsi: C, added: 1 }, { mmsi: A, alias: 'Barca di Marco', emoji: '⛵', added: 1700000000000 }, { mmsi: B, added: 2 }];
  const rule = { id: 'r1', scope: 'ship', mmsi: A, types: ['departure'], created: 1 };
  const page = await ready({ local: { [FAV]: favsOf(...ships), [RULES]: rulesOf(rule) } });
  const before = JSON.parse(page.get('JSON.stringify(favList)'));
  page.get(`select(${A})`);
  page.dispatch('fav', 'click');
  assert.deepEqual(saved(page).ships.map(s => s.mmsi), [C, B]);
  await until(() => page.el('toast-live').textContent !== '', 'annuncio dell\'avviso');
  assert.match(page.el('toast-live').textContent, /Premi di nuovo «Tra le mie navi» per annullare/);
  page.dispatch('fav', 'click');   // il lettore di schermo resta su ☆: premerlo di nuovo annulla
  assert.deepEqual(saved(page).ships, before, 'stesso posto, alias, emoji e data: non un\'aggiunta nuova in fondo');
  assert.deepEqual(savedRules(page).map(r => r.id), ['r1'], 'la regola torna');
  assert.equal(page.el('fav').attributes['aria-pressed'], 'true');
  assert.doesNotMatch(page.el('toast').innerHTML, /Salvata in Le mie navi/);
  assert.match(page.el('toast').innerHTML, /^Rimessa in Le mie navi\./);
  // avviso chiuso: ☆ è di nuovo un'aggiunta normale (in fondo, senza alias)
  page.dispatch('fav', 'click');
  page.get('hideToast()');
  page.dispatch('fav', 'click');
  assert.deepEqual(saved(page).ships.map(s => s.mmsi), [C, B, A]);
  assert.ok(!saved(page).ships[2].alias, 'senza alias: un\'aggiunta nuova');
  // l'avviso di un'altra nave non vale: ☆ su B dopo aver tolto A aggiunge B
  page.get(`select(${A})`);
  page.dispatch('fav', 'click');
  page.get(`select(${C})`);
  page.dispatch('fav', 'click');   // toglie C
  page.get(`select(${A})`);
  page.dispatch('fav', 'click');   // l'avviso aperto è di C: A si aggiunge
  assert.equal(page.get(`favs.has(${A})`), true);
  assert.equal(page.get(`favs.has(${C})`), false);
});

test('due rimozioni di fila: «Annulla» riporta solo l\'ultima', async () => {
  const page = await ready({ local: { [FAV]: favsOf({ mmsi: A }, { mmsi: B }) } });
  page.get(`select(${A})`);
  page.dispatch('fav', 'click');
  page.get(`select(${B})`);
  page.dispatch('fav', 'click');
  clickAction(page);
  assert.deepEqual(saved(page).ships.map(s => s.mmsi), [B]);
});

test('aggiunta: «Salvata in Le mie navi.» [Apri] → scheda «Le mie navi» dell\'elenco con il focus sulla riga', async () => {
  const page = await ready();
  page.get(`select(${C})`);
  page.dispatch('fav', 'click');
  assert.match(page.el('toast').innerHTML, /^Salvata in Le mie navi\. <button type="button" class="tbtn" id="fav-open" data-act="fav-open">Apri<\/button>$/);
  clickAction(page);
  assert.equal(page.get('sheet.tab'), 'favs');
  assert.equal(page.el('tab-favs').attributes['aria-selected'], 'true');
  assert.equal(page.bodyClasses.has('list-open'), true, 'computer: elenco aperto');
  assert.match(page.el('fav-list').innerHTML, new RegExp(`data-fav="${C}"`));
  // il DOM finto trova le righe solo per data-mmsi: qui il focus va sulla scheda «Le mie navi» (nel browser sulla riga,
  // undo_check dello smoke)
  assert.equal(page.document.activeElement, page.el('tab-favs'));
  // telefono: il pannello a metà (setStop(1)) e la scheda chiusa
  const phone = await ready({ media: { '(max-width: 640px)': true } });
  phone.get(`select(${C})`);
  phone.dispatch('fav', 'click');
  clickAction(phone);
  assert.equal(phone.get('sheet.stop'), 1);
  assert.equal(phone.get('sheet.tab'), 'favs');
  assert.equal(phone.el('panel').style.display, 'none');
});

test('«Avvisi attivi»: «Togli» → «Avviso tolto.» [Annulla] fino alla chiusura del dialog', async () => {
  const r1 = { id: 'r1', scope: 'favs', types: ['departure'], created: 1 }, r2 = { id: 'r2', scope: 'favs', types: ['arrival'], created: 2 };
  const page = await ready({ local: { [FAV]: favsOf({ mmsi: A }), [RULES]: rulesOf(r1, r2) } });
  page.get('openAlerts("favs")');
  page.fireEl('alerts-rules', 'click', { target: { closest: sel => (sel === '[data-rule]' ? { dataset: { rule: 'r1' } } : null) } });
  assert.deepEqual(savedRules(page).map(r => r.id), ['r2'], 'tolta subito');
  const html = page.el('alerts-rules').innerHTML;
  assert.match(html, /<li class="ruleundo"><span>Avviso tolto\.<\/span><button type="button" class="hbtn" id="ru-r1" data-rule-undo="r1">Annulla<span class="sr-only"> la rimozione di: Tutte le mie navi: parte<\/span><\/button><\/li>.*data-rule="r2"/);
  assert.equal(page.document.activeElement, page.el('ru-r1'), 'focus su «Annulla»');
  page.fireEl('alerts-rules', 'click', { target: { closest: sel => (sel === '[data-rule-undo]' ? { dataset: { ruleUndo: 'r1' } } : null) } });
  assert.deepEqual(savedRules(page).map(r => r.id), ['r1', 'r2'], 'riportata al suo posto');
  assert.doesNotMatch(page.el('alerts-rules').innerHTML, /Avviso tolto/);
  // tolta di nuovo e dialog chiuso: resta tolta, alla riapertura nessuna riga «Avviso tolto»
  page.fireEl('alerts-rules', 'click', { target: { closest: sel => (sel === '[data-rule]' ? { dataset: { rule: 'r2' } } : null) } });
  page.get('closeAlerts()');
  page.get('openAlerts("favs")');
  assert.deepEqual(savedRules(page).map(r => r.id), ['r1']);
  assert.doesNotMatch(page.el('alerts-rules').innerHTML, /Avviso tolto/);
});

test('l\'azione è quella dell\'avviso di adesso: dopo un altro avviso un clic non riporta i recenti', async () => {
  const STORED = JSON.stringify({ v: 1, q: ['gemella'], ships: [] });
  const page = await ready({ local: { [RECENT]: STORED } });
  const clear = () => page.get('recentOpen = true; recentItems = [{ kind: "clear" }]; activateRecent(0)');
  clear();
  assert.equal(page.local.has(RECENT), false);
  clickAction(page);
  assert.equal(page.local.get(RECENT), STORED, '«Annulla» dell\'avviso di adesso');
  clear();
  assert.match(page.el('toast').innerHTML, /recent-undo/);
  page.get('toast("Link copiato")');   // un altro avviso, senza azione
  clickAction(page);
  assert.equal(page.local.has(RECENT), false, 'il clic su un avviso senza azione non riporta i recenti');
});
