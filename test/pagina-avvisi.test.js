// Lotto B (media-3, punti 28 e 48): avvisi sulle mie navi nella pagina (boatradar.html) senza browser
// (test/pagina-helpers.js, con Notification finta). Regole in localStorage['boatradar:avvisi'], dialog #alerts-dialog
// (showModal dove c'è, Esc chiude senza salvare né chiudere la scheda), macchina a stati a ogni giro (favRound), avviso
// nella pagina sempre e notifica di sistema solo con il permesso dato (chiesto solo con un clic) e la scheda nascosta;
// alertTick a scheda nascosta: solo include= delle preferite e solo al server principale. Logica in test/avvisi-logica.test.js.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const FAV = 'boatradar:preferite', RULES = 'boatradar:avvisi', API_KEY = 'boatradar:api';
const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
// state.sog[mmsi]: velocità di adesso di ogni nave (ferma 0, in moto 10); orario della posizione = ora della risposta
// down: prefissi dei server che rispondono 503 (es. la VM giù)
function makeRoutes(state, { down = [] } = {}) {
  const feats = now => Object.entries(state.sog).map(([mmsi, sog], i) => ship(Number(mmsi), 44.1 + (i % 80) * 0.01, 11.1 + Math.floor(i / 80) * 0.01,
    { name: state.names?.[mmsi] || 'NAVE ' + mmsi, shipType: 70, sog, cog: 90, navStat: 0, timestampExternal: state.ts ? state.ts(now) : now() - 500 }));
  return (url, now) => {
    if (url.endsWith('/vessels')) return { body: [] };
    if (url.includes('digitraffic')) return { body: { type: 'FeatureCollection', features: [] } };
    if (down.some(d => url.startsWith(d))) return { status: 503 };
    if (url.endsWith('/status')) return { body: () => ({ hasKey: true, connected: true, vessels: 2, serverTime: now() }) };
    if (url.includes('/vessel?')) return { body: null };
    if (url.includes('/locations?include=')) {
      const ids = url.split('include=')[1].split('&')[0].split(',').map(Number);
      return { body: () => ({ type: 'FeatureCollection', total: ids.length, features: feats(now).filter(f => ids.includes(f.mmsi)) }) };
    }
    if (url.includes('/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 2, features: state.view === false ? [] : feats(now) }) };
  };
}
const favsOf = (...ids) => JSON.stringify({ v: 1, ships: ids.map(mmsi => ({ mmsi })) });
const rulesOf = (...rules) => JSON.stringify({ v: 1, rules });
const A = 247000001, B = 247000002;
const round = async page => { await sleep(5); await page.tick(); };

test('regola «tutte le mie navi: parte»: ferma, ferma, in moto → avviso nella pagina (annunciato), uno solo', async () => {
  const state = { sog: { [A]: 0, [B]: 0 }, names: { [A]: 'LAGUNA PRIMA' } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'r1', scope: 'favs', types: ['departure'] }) } });
  await until(() => page.markers().size === 2, 'navi');
  await round(page);
  assert.ok(!/partita/.test(page.el('toast').innerHTML), 'ferma: niente');
  state.sog[A] = 10; state.sog[B] = 10;
  await round(page);
  assert.match(page.el('toast').innerHTML, /LAGUNA PRIMA è partita/);
  assert.ok(!/NAVE 247000002/.test(page.el('toast').innerHTML), 'solo le mie navi');
  await until(() => /LAGUNA PRIMA è partita/.test(page.el('toast-live').textContent), 'annunciato da #toast-live');
  page.el('toast').innerHTML = '';
  await round(page);
  assert.equal(page.el('toast').innerHTML, '', 'una volta sola');
});

test('permesso «granted» e scheda nascosta: alertTick → solo include= al primo server e una Notification con il tag', async () => {
  const state = { sog: { [A]: 0 }, names: { [A]: 'LAGUNA PRIMA' } };
  const notification = { permission: 'granted', log: [] };
  const page = startPage({ routes: makeRoutes(state), notification,
    local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'r1', scope: 'ship', mmsi: A, types: ['departure', 'arrival'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  page.setHidden(true);
  await sleep(5);
  const before = page.requests.length;
  state.sog[A] = 10;
  await page.get('alertTick()');
  const reqs = page.requests.slice(before).map(r => r.url);
  assert.deepEqual(reqs, [`/api/locations?include=${A}`], 'solo include= delle preferite, niente vista né Baltico');
  assert.equal(notification.log.length, 1, JSON.stringify(notification.log));
  assert.equal(notification.log[0].title, 'LAGUNA PRIMA è partita');
  assert.equal(notification.log[0].tag, `boatradar:${A}:departure`);
  assert.ok(!notification.log.includes('request'), 'mai una richiesta di permesso senza un clic');
});

test('scheda visibile: avviso nella pagina ma nessuna notifica di sistema; permesso «default»: nessuna notifica né richiesta', async () => {
  const state = { sog: { [A]: 0 } };
  const notification = { permission: 'default', log: [] };
  const page = startPage({ routes: makeRoutes(state), notification,
    local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'r1', scope: 'favs', types: ['departure'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  state.sog[A] = 10;
  await round(page);
  assert.match(page.el('toast').innerHTML, /è partita/);
  assert.deepEqual(notification.log, []);
  // con la scheda nascosta e senza permesso alertTick non chiede niente
  page.setHidden(true);
  const before = page.requests.length;
  await page.get('alertTick()');
  assert.equal(page.requests.length, before);
  // il permesso si chiede solo con il clic su «Attiva le notifiche di sistema» nel dialog
  page.setHidden(false);
  page.get('openAlerts("favs")');
  assert.match(page.el('alerts-perm').textContent, /spente/);
  notification.permission = 'granted';
  await page.dispatch('al-notify', 'click').results[0];
  assert.deepEqual(notification.log, ['request']);
  assert.match(page.el('alerts-perm').textContent, /attive/);
  assert.equal(page.el('al-notify').hidden, true);
});

test('alertTick: niente su un server di riserva, niente senza regole, niente a scheda visibile', async () => {
  const VM = { url: 'https://vm.example/api', name: 'VM Oracle', sleeps: false };
  const RENDER = { url: 'https://render.example/api', name: 'Render', sleeps: false };
  const state = { sog: { [A]: 0 } };
  const notification = { permission: 'granted', log: [] };
  const page = startPage({ routes: makeRoutes(state, { down: [VM.url] }), notification, config: { BOATRADAR_APIS: [VM, RENDER] },
    session: { [API_KEY]: RENDER.url }, local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'r1', scope: 'favs', types: ['departure'] }) } });
  await until(() => page.markers().size === 1, 'nave da Render');
  page.setHidden(true);
  await sleep(20);
  const before = page.requests.length;
  await page.get('alertTick()');
  assert.equal(page.requests.length, before, 'Render: mai alertTick (quota)');
  const noRules = startPage({ routes: makeRoutes(state), notification, local: { [FAV]: favsOf(A) } });
  await until(() => noRules.markers().size === 1, 'nave');
  noRules.setHidden(true);
  const n = noRules.requests.length;
  await noRules.get('alertTick()');
  assert.equal(noRules.requests.length, n, 'nessuna regola');
  const visible = startPage({ routes: makeRoutes(state), notification, local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'r1', scope: 'favs', types: ['departure'] }) } });
  await until(() => visible.markers().size === 1, 'nave');
  const v = visible.requests.length;
  await visible.get('alertTick()');
  assert.equal(visible.requests.length, v, 'scheda visibile: ci pensano i giri');
});

test('al più 5 notifiche al minuto, le altre in una sola «e altri N avvisi»', async () => {
  const ids = Array.from({ length: 8 }, (_, i) => 247100000 + i);
  const state = { sog: Object.fromEntries(ids.map(m => [m, 0])) };
  const notification = { permission: 'granted', log: [] };
  const page = startPage({ routes: makeRoutes(state), notification,
    local: { [FAV]: favsOf(...ids), [RULES]: rulesOf({ id: 'r1', scope: 'favs', types: ['departure'] }) } });
  await until(() => page.markers().size === 8, 'otto navi');
  page.setHidden(true);
  for (const m of ids) state.sog[m] = 10;
  await sleep(5);
  await page.get('alertTick()');
  assert.equal(notification.log.length, 6, JSON.stringify(notification.log.map(n => n.title)));
  assert.equal(notification.log.filter(n => /è partita$/.test(n.title)).length, 5);
  assert.equal(notification.log[5].title, 'e altri 3 avvisi');
});

test('dialog: «🔔 Avvisi» solo per le mie navi; Salva → regola in localStorage; senza tipi errore e niente salvato; Esc chiude senza salvare né chiudere la scheda', async () => {
  const state = { sog: { [A]: 0, [B]: 0 }, names: { [A]: 'LAGUNA PRIMA' } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A) } });
  await until(() => page.markers().size === 2, 'navi');
  page.get(`select(${B})`);
  assert.equal(page.el('alerts-btn').hidden, true, 'non è tra le mie navi');
  page.get(`select(${A})`);
  assert.equal(page.el('alerts-btn').hidden, false);
  page.el('alerts-btn').focus();
  page.dispatch('alerts-btn', 'click');
  assert.equal(page.get('alertsOpen'), true);
  assert.equal(page.el('alerts-dialog').hidden, false, 'senza showModal: hidden = false');
  assert.equal(page.el('al-scope-ship').checked, true, 'per questa nave');
  assert.match(page.el('al-ship-name').textContent, /LAGUNA PRIMA/);
  // senza tipi: errore in role="alert", niente salvato, resta aperto
  page.dispatch('al-save', 'click');
  assert.match(page.el('alerts-error').textContent, /Scegli almeno un tipo di avviso/);
  assert.equal(page.local.has(RULES), false);
  assert.equal(page.get('alertsOpen'), true);
  page.el('al-t-arrival').checked = true;
  page.dispatch('al-save', 'click');
  const saved = JSON.parse(page.local.get(RULES));
  assert.equal(saved.rules.length, 1);
  assert.deepEqual([saved.rules[0].scope, saved.rules[0].mmsi, saved.rules[0].types], ['ship', A, ['arrival']]);
  assert.equal(page.get('alertsOpen'), false);
  assert.equal(page.document.activeElement, page.el('alerts-btn'), 'focus a chi l\'ha aperto');
  // Esc: chiude il dialog senza salvare (capture, prima degli altri Esc) e la scheda resta aperta
  page.dispatch('alerts-btn', 'click');
  page.el('al-t-departure').checked = true;
  const e = page.keydown('Escape', page.el('al-t-departure'));
  assert.equal(e.defaultPrevented, true);
  assert.equal(e.stopped, true);
  assert.equal(page.get('alertsOpen'), false);
  assert.equal(page.el('panel').style.display, 'block', 'la scheda resta aperta');
  assert.equal(JSON.parse(page.local.get(RULES)).rules.length, 1, 'niente salvato');
  // togliere la nave dalle mie navi toglie le sue regole
  page.dispatch('fav', 'click');
  assert.equal(page.local.has(RULES), false);
  assert.equal(page.el('alerts-btn').hidden, true);
});

// --- Punto 48: regole d'area, soglie, porti, storico ---------------------------------------------------------------------
const HISTORY = 'boatradar:storico-avvisi';
const manyShips = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [247200000 + i, 0]));

test('regola «navi in quest\'area»: con 250 navi in vista rifiutata (motivo con il numero) e non salvata; con 3 salvata con riquadro e filtro', async () => {
  const state = { sog: manyShips(250) };
  const page = startPage({ routes: makeRoutes(state) });
  await until(() => page.markers().size === 250, '250 navi');
  page.get('openAlerts("area")');
  assert.equal(page.el('al-scope-area').checked, true);
  assert.equal(page.el('al-area-n').textContent, '250 navi');
  page.el('al-t-arrival').checked = true;
  page.dispatch('al-save', 'click');
  assert.equal(page.el('alerts-error').textContent, 'Regola troppo ampia: 250 navi. Avvicina la mappa o usa i filtri.');
  assert.equal(page.local.has(RULES), false);
  assert.equal(page.get('alertsOpen'), true);
  page.get('closeAlerts()');
  const small = startPage({ routes: makeRoutes({ sog: { [A]: 0, [B]: 0, 247000003: 0 } }), local: { 'boatradar:filtri': 'v=2&types=cargo' } });
  await until(() => small.markers().size === 3, 'tre navi');
  small.get('openAlerts("area")');
  assert.equal(small.el('al-area-n').textContent, '3 navi');
  small.el('al-t-departure').checked = true;
  small.el('al-ports').value = 'GENOVA, x';
  small.dispatch('al-save', 'click');
  const r = JSON.parse(small.local.get(RULES)).rules[0];
  assert.deepEqual([r.scope, r.box, r.fkey, r.types, r.ports], ['area', [10, 43, 12, 45], 'types=cargo', ['departure'], ['GENOVA']]);
  // revisione 5: una vista più larga di quella caricata → «Aspetta il caricamento»; con «Solo le mie navi» rifiutata
  small.setBounds({ w: 0, s: 30, e: 30, n: 60 });
  small.get('openAlerts("area")');
  small.el('al-t-departure').checked = true;
  small.dispatch('al-save', 'click');
  assert.equal(small.el('alerts-error').textContent, 'Aspetta il caricamento dell\'area e riprova.');
  assert.equal(JSON.parse(small.local.get(RULES)).rules.length, 1);
  small.get('closeAlerts()');
  small.get('setFavOnly(true)');
  small.get('openAlerts("area")');
  small.el('al-t-departure').checked = true;
  small.dispatch('al-save', 'click');
  assert.match(small.el('alerts-error').textContent, /Solo le mie navi/);
  small.get('closeAlerts()');
});

test('revisione 5: regola d\'area con più di 200 navi caricate → «sospesa: N navi > 200» in «Avvisi attivi»', async () => {
  const state = { sog: manyShips(3) };
  const rule = { id: 'r1', scope: 'area', box: [10, 43, 12, 45], fkey: '', types: ['departure'] };
  const page = startPage({ routes: makeRoutes(state), local: { [RULES]: rulesOf(rule) } });
  await until(() => page.markers().size === 3, 'tre navi');
  page.get('openAlerts("favs")');
  assert.doesNotMatch(page.el('alerts-rules').innerHTML, /sospesa/);
  page.get('closeAlerts()');
  state.sog = manyShips(250);
  await round(page);
  await until(() => page.markers().size === 250, '250 navi');
  page.get('openAlerts("favs")');
  assert.match(page.el('alerts-rules').innerHTML, /sospesa: 250 navi &gt; 200/);
});

test('regola d\'area valutata sulle navi in mappa del riquadro (con lo stesso filtro): una parte → avviso', async () => {
  const state = { sog: { [A]: 0, [B]: 0 } };
  const rule = { id: 'r1', scope: 'area', box: [10, 43, 12, 45], fkey: '', types: ['departure'] };
  const page = startPage({ routes: makeRoutes(state), local: { [RULES]: rulesOf(rule) } });
  await until(() => page.markers().size === 2, 'navi');
  await round(page);
  state.sog[B] = 10;
  await round(page);
  assert.match(page.el('toast').innerHTML, /NAVE 247000002 è partita/);
  // con un altro filtro la regola non vale (le navi caricate non sono le stesse)
  const other = startPage({ routes: makeRoutes({ sog: { [A]: 0 } }), local: { [RULES]: rulesOf({ ...rule, fkey: 'types=tanker' }) } });
  await until(() => other.markers().size === 1, 'nave');
  assert.equal(other.get('ruleTargets(alertRules[0]).length'), 0);
});

test('velocità oltre 5 kn sulla nave in moto → avviso al giro dopo e una voce «Oggi» nello storico, che resta ricaricando; «Cancella lo storico» e «Annulla»', async () => {
  const state = { sog: { [A]: 11.2 }, names: { [A]: 'LAGUNA PRIMA' } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get(`select(${A})`);
  page.dispatch('alerts-btn', 'click');
  page.el('al-t-speed').checked = true;
  page.el('al-speed').value = '5';
  page.dispatch('al-save', 'click');
  assert.deepEqual(JSON.parse(page.local.get(RULES)).rules[0].speedKn, 5);
  await round(page);
  assert.match(page.el('toast').innerHTML, /LAGUNA PRIMA va oltre 5 kn \(11,2 kn\)/);
  const h = JSON.parse(page.local.get(HISTORY));
  assert.equal(h.events.length, 1, JSON.stringify(h.events));
  assert.equal(h.events[0].type, 'speed');
  assert.match(page.el('ah-list').innerHTML, /<h3>Oggi<\/h3><details><summary>LAGUNA PRIMA \(1\)<\/summary>/);
  assert.equal(page.el('ah-clear').hidden, false);
  // ricaricando la pagina lo storico c'è ancora; la macchina a stati riparte in silenzio (niente avviso doppio)
  const again = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [RULES]: page.local.get(RULES), [HISTORY]: page.local.get(HISTORY) } });
  await until(() => again.markers().size === 1, 'nave');
  await round(again);
  assert.equal(JSON.parse(again.local.get(HISTORY)).events.length, 1, 'nessun avviso nuovo dopo il riavvio');
  assert.doesNotMatch(again.el('toast').innerHTML, /va oltre/);
  assert.match(again.el('ah-list').innerHTML, /<h3>Oggi<\/h3>.*LAGUNA PRIMA va oltre 5 kn/);
  // cancella e annulla
  again.dispatch('ah-clear', 'click');
  assert.equal(again.local.has(HISTORY), false);
  assert.match(again.el('ah-list').innerHTML, /Nessun avviso/);
  assert.match(again.el('toast').innerHTML, /data-undo="history"/);
  // gruppo 5, punto 81: un solo gestore del clic su #toast (onclick) che chiama l'azione dell'avviso di adesso
  again.el('toast').onclick({ target: { closest: sel => (sel.includes('data-undo') ? {} : null) } });

  assert.equal(JSON.parse(again.local.get(HISTORY)).events.length, 1, 'lo storico torna');
});

test('dialog: tipi del punto 48 con le soglie e i porti nella regola; senza soglia valida il motivo', async () => {
  const state = { sog: { [A]: 0 } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('openAlerts("favs")');
  for (const t of ['draught', 'status', 'eta', 'position', 'reappear']) page.el('al-t-' + t).checked = true;
  page.el('al-silent').value = '12';
  page.el('al-ports').value = 'ITGOA, Genova';
  page.dispatch('al-save', 'click');
  const r = JSON.parse(page.local.get(RULES)).rules[0];
  assert.deepEqual([r.scope, r.types, r.silentH, r.speedKn, r.ports], ['favs', ['draught', 'status', 'eta', 'position', 'reappear'], 12, null, ['ITGOA', 'Genova']]);
  page.get('openAlerts("favs")');
  page.el('al-t-speed').checked = true;
  page.el('al-speed').value = 'molto';
  page.dispatch('al-save', 'click');
  assert.equal(page.el('alerts-error').textContent, 'Scegli la velocità oltre la quale avvisare.');
  assert.match(page.el('alerts-rules').innerHTML, /Tutte le mie navi: cambia pescaggio, cambia stato, cambia ETA, posizione, ricompare dopo 12 h \(porti: ITGOA, Genova\)/);
});

// --- Revisione del lotto B -----------------------------------------------------------------------------------------------
test('revisione 1: ricomparsa solo se la pagina osservava da prima dell\'ultimo report (pagina aperta dopo un silenzio: niente)', async () => {
  const state = { sog: { [A]: 10 }, names: { [A]: 'LAGUNA PRIMA' }, ts: now => now() - 3 * 3600e3 };
  const rule = { id: 'r1', scope: 'favs', types: ['reappear'], silentH: 1 };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [RULES]: rulesOf(rule) } });
  await until(() => page.get('alertState.size') === 1, 'primo report osservato');
  state.ts = now => now() - 500;
  await round(page);
  assert.doesNotMatch(page.el('toast').innerHTML, /ricomparsa/, 'la pagina non osservava durante le 3 h');
  // la stessa sequenza con la pagina che osservava da prima (watch.from 4 h fa): ricomparsa
  const state2 = { sog: { [A]: 10 }, names: { [A]: 'LAGUNA PRIMA' }, ts: now => now() - 3 * 3600e3 };
  const watched = startPage({ routes: makeRoutes(state2), local: { [FAV]: favsOf(A), [RULES]: rulesOf(rule) } });
  await until(() => watched.get('alertState.size') === 1, 'primo report osservato');
  watched.get('watch.get("r1").from -= 4 * 3600e3');
  state2.ts = now => now() - 500;
  await round(watched);
  assert.match(watched.el('toast').innerHTML, /LAGUNA PRIMA è ricomparsa dopo [23] h senza segnale/);   // 3 h meno i ms fra i due giri
});

test('revisione 1: osservazione interrotta oltre 2 min (OBSERVE_GAP_MS) → riparte da adesso', async () => {
  const page = startPage({ routes: makeRoutes({ sog: { [A]: 10 } }), local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'r1', scope: 'favs', types: ['position'] }) } });
  await until(() => page.get('watch.has("r1")'), 'osservata');
  assert.equal(page.get('OBSERVE_GAP_MS'), 120000);
  const from = page.get('watch.get("r1").from');
  await round(page);
  assert.equal(page.get('watch.get("r1").from'), from, 'giri ravvicinati: stessa osservazione');
  page.get('watch.get("r1").last -= 3 * 60000');
  await round(page);
  assert.ok(page.get('watch.get("r1").from') > from, 'buco di 3 min: osservazione nuova');
});

test('revisione 3: emoji cambiata (frecce → change): le radio non si riscrivono e il focus resta', async () => {
  const page = startPage({ routes: makeRoutes({ sog: { [A]: 0 } }), local: { [FAV]: favsOf(A) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get(`select(${A})`);
  const gen = page.el('fav-emoji').gen, radio = { name: 'fav-emoji', value: '⛵', focus() {} };
  page.document.activeElement = radio;
  page.fireEl('fav-emoji', 'change', { target: radio });
  assert.equal(page.get(`favs.get(${A}).emoji`), '⛵');
  assert.equal(page.el('fav-emoji').gen, gen, 'innerHTML non riscritto');
  assert.equal(page.document.activeElement, radio);
  page.get(`select(${A})`);
  assert.ok(page.el('fav-emoji').gen > gen, 'scegliendo di nuovo la nave sì (fresh)');
});

test('revisione 6: «Nome e simbolo» chiuso scegliendo una preferita, aperto con ✎ (aria-expanded) o subito dopo ☆', async () => {
  const page = startPage({ routes: makeRoutes({ sog: { [A]: 0, [B]: 0 } }), local: { [FAV]: favsOf(A) } });
  await until(() => page.markers().size === 2, 'navi');
  page.get(`select(${A})`);
  assert.equal(page.el('fav-edit-btn').hidden, false);
  assert.equal(page.el('fav-edit').hidden, true);
  assert.equal(page.el('fav-edit-btn').attributes['aria-expanded'], 'false');
  page.dispatch('fav-edit-btn', 'click');
  assert.equal(page.el('fav-edit').hidden, false);
  assert.equal(page.el('fav-edit-btn').attributes['aria-expanded'], 'true');
  page.get(`select(${B})`);
  assert.equal(page.el('fav-edit-btn').hidden, true, 'non è tra le mie navi');
  page.dispatch('fav', 'click');
  assert.equal(page.el('fav-edit').hidden, false, 'appena aggiunta: aperto');
  page.get(`select(${B})`);
  assert.equal(page.el('fav-edit').hidden, true);
});

test('revisione 9 e 12: stato vecchio di 26 h potato a ogni giro; alertTick niente con sole regole d\'area', async () => {
  const notification = { permission: 'granted', log: [] };
  const page = startPage({ routes: makeRoutes({ sog: { [A]: 0 } }), notification,
    local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'a1', scope: 'area', box: [10, 43, 12, 45], fkey: '', types: ['arrival'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('alertState.set("vecchia:1", { ts: clock.now() - 27 * 3600e3 }); alertState.set("nulla:2", null)');
  await round(page);
  assert.equal(page.get('alertState.has("vecchia:1") || alertState.has("nulla:2")'), false);
  page.setHidden(true);
  const n = page.requests.length;
  await page.get('alertTick()');
  assert.equal(page.requests.length, n);
});

test('revisione 13: un avviso aperto con «Annulla» non si sostituisce: gli avvisi aspettano in coda', async () => {
  const state = { sog: { [A]: 0 }, names: { [A]: 'LAGUNA PRIMA' } };
  const page = startPage({ routes: makeRoutes(state), local: { [FAV]: favsOf(A), [RULES]: rulesOf({ id: 'r1', scope: 'favs', types: ['departure'] }) } });
  await until(() => page.markers().size === 1, 'nave');
  page.get('toast(\'Recenti cancellati. <button type="button" class="tbtn" id="recent-undo" data-undo="recent">Annulla</button>\')');
  state.sog[A] = 10;
  await round(page);
  assert.match(page.el('toast').innerHTML, /recent-undo/, 'l\'avviso con «Annulla» resta');
  assert.equal(page.get('alertToastQueue.length'), 1);
  page.get('hideToast()');
  await until(() => /LAGUNA PRIMA è partita/.test(page.el('toast').innerHTML), 'avviso in coda mostrato dopo');
});
