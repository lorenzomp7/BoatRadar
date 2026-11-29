// Lotto B (media-3, punti 28 e 48): avvisi sulle mie navi, funzioni pure in public/ais-logic.js. alertStep è la macchina a
// stati di DB.cpp di AIS-catcher per nave e regola: ferma = velocità fino a 0,5 kn, o fino a 1,5 kn se dichiara ancora o
// ormeggio; la sosta inizia al secondo report fermo di fila ed è annunciata («arrivata») dopo 1 min; finisce («partita»)
// con un report in moto o una deriva oltre 200 m; dopo un avviso 10 min di silenzio per quel tipo; primo report e prima
// destinazione senza avviso; destinazioni che non sono un luogo ignorate. La pagina: test/pagina-avvisi.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const S = 1000, MIN = 60 * S, H = 60 * MIN;
const T0 = Date.UTC(2026, 10, 29, 8, 0, 0);
const MMSI = 247123450;
const ALL = { types: ['departure', 'arrival', 'destination'] };
// sequenza di report { dt (ms da T0), sog, navStat, lat, lon, destination } → eventi (now = ora del report)
function run(reports, rule = ALL, st = null) {
  const events = [];
  for (const x of reports) {
    const r = { mmsi: MMSI, ts: T0 + x.dt, lat: 45.4312, lon: 12.3355, navStat: 0, ...x };
    delete r.dt;
    const out = AL.alertStep(st, r, rule, x.now ?? T0 + x.dt);
    st = out.st;
    events.push(...out.events);
  }
  return { st, events, types: events.map(e => e.type) };
}
// un metro di latitudine in gradi
const M = 1 / 111195;

test('ALERT: soglie della macchina a stati (decisione 10)', () => {
  assert.equal(AL.ALERT.stillKn, 0.5);
  assert.equal(AL.ALERT.stillDeclaredKn, 1.5);
  assert.equal(AL.ALERT.arriveMs, 60 * S);
  assert.equal(AL.ALERT.driftM, 200);
  assert.equal(AL.ALERT.settleMs, 10 * MIN);
});

test('partenza: ferma ×3 senza avvisi, poi 6 kn → departure una volta sola', () => {
  const { types, events } = run([{ dt: 0, sog: 0 }, { dt: 20 * S, sog: 0.1 }, { dt: 40 * S, sog: 0 }, { dt: 60 * S, sog: 6 },
    { dt: 80 * S, sog: 6.5 }, { dt: 100 * S, sog: 7 }]);
  assert.deepEqual(types, ['departure']);
  assert.deepEqual(events[0], { id: `${MMSI}:departure:${T0 + 60 * S}`, mmsi: MMSI, type: 'departure', ts: T0 + 60 * S, dest: null });
});

test('arrivo: in moto, ferma, ferma 30 s dopo → niente; 61 s dopo la prima ferma → arrival', () => {
  const a = run([{ dt: 0, sog: 10 }, { dt: 60 * S, sog: 0 }, { dt: 90 * S, sog: 0.2 }]);
  assert.deepEqual(a.types, []);
  const b = run([{ dt: 121 * S, sog: 0 }], ALL, a.st);
  assert.deepEqual(b.types, ['arrival']);
  assert.equal(run([{ dt: 140 * S, sog: 0 }, { dt: 160 * S, sog: 0 }], ALL, b.st).types.length, 0, 'una volta sola');
});

test('ferma a 1,2 kn ma ormeggiata (o all\'ancora) → ferma; 1,2 kn in navigazione → in moto', () => {
  const moored = run([{ dt: 0, sog: 10 }, { dt: 60 * S, sog: 1.2, navStat: 5 }, { dt: 90 * S, sog: 1.2, navStat: 5 }, { dt: 125 * S, sog: 1.2, navStat: 5 }]);
  assert.deepEqual(moored.types, ['arrival']);
  const anchor = run([{ dt: 0, sog: 10 }, { dt: 60 * S, sog: 1.4, navStat: 1 }, { dt: 90 * S, sog: 1.4, navStat: 1 }, { dt: 125 * S, sog: 1.4, navStat: 1 }]);
  assert.deepEqual(anchor.types, ['arrival']);
  const underway = run([{ dt: 0, sog: 10 }, { dt: 60 * S, sog: 1.2 }, { dt: 90 * S, sog: 1.2 }, { dt: 125 * S, sog: 1.2 }]);
  assert.deepEqual(underway.types, []);
  const tooFast = run([{ dt: 0, sog: 10 }, { dt: 60 * S, sog: 1.6, navStat: 5 }, { dt: 90 * S, sog: 1.6, navStat: 5 }, { dt: 125 * S, sog: 1.6, navStat: 5 }]);
  assert.deepEqual(tooFast.types, [], 'oltre 1,5 kn anche ormeggiata è in moto');
});

test('deriva di 250 m dal punto di sosta (ancora ferma) → departure; 150 m no', () => {
  const near = run([{ dt: 0, sog: 0, navStat: 1 }, { dt: 30 * S, sog: 0.3, navStat: 1, lat: 45.4312 + 150 * M }]);
  assert.deepEqual(near.types, []);
  const far = run([{ dt: 0, sog: 0, navStat: 1 }, { dt: 30 * S, sog: 0.3, navStat: 1, lat: 45.4312 + 250 * M }]);
  assert.deepEqual(far.types, ['departure']);
  // e da lì una sosta nuova: arrivata di nuovo dopo 1 min (se fuori dai 10 min di silenzio non conta: tipo diverso)
  const again = run([{ dt: 60 * S, sog: 0, navStat: 1, lat: 45.4312 + 250 * M }, { dt: 100 * S, sog: 0, navStat: 1, lat: 45.4312 + 250 * M }], ALL, far.st);
  assert.deepEqual(again.types, ['arrival']);
});

test('velocità che oscilla fra 0,3 e 0,8 kn ogni 20 s per 20 min → al più un avviso', () => {
  const reports = Array.from({ length: 60 }, (_, i) => ({ dt: i * 20 * S, sog: i % 2 ? 0.8 : 0.3 }));
  assert.ok(run(reports).events.length <= 1, String(run(reports).types));
  const reports2 = Array.from({ length: 60 }, (_, i) => ({ dt: i * 20 * S, sog: i % 2 ? 0.3 : 0.8 }));
  assert.ok(run(reports2).events.length <= 1, String(run(reports2).types));
});

test('dopo un avviso 10 min di silenzio per lo stesso tipo (lo stato si aggiorna lo stesso), poi di nuovo', () => {
  const r = run([
    { dt: 0, sog: 10 }, { dt: 30 * S, sog: 0 }, { dt: 60 * S, sog: 0 }, { dt: 91 * S, sog: 0 },   // arrival
    { dt: 2 * MIN, sog: 8 },                                                                       // departure
    { dt: 3 * MIN, sog: 0 }, { dt: 3.5 * MIN, sog: 0 }, { dt: 4.1 * MIN, sog: 0 },                // arrival in silenzio
    { dt: 6 * MIN, sog: 9 },                                                                       // departure in silenzio
    { dt: 11 * MIN, sog: 0 }, { dt: 11.5 * MIN, sog: 0 }, { dt: 12.1 * MIN, sog: 0 },             // arrival di nuovo
  ]);
  assert.deepEqual(r.types, ['arrival', 'departure', 'arrival']);
  assert.equal(r.events[2].ts, T0 + 12.1 * MIN);
});

test('primo report mai un avviso (fermo o in moto); report più vecchi o uguali all\'ultimo ignorati', () => {
  assert.deepEqual(run([{ dt: 0, sog: 0 }]).types, []);
  assert.deepEqual(run([{ dt: 0, sog: 12 }]).types, []);
  const a = run([{ dt: 0, sog: 0 }]);
  assert.deepEqual(run([{ dt: 0, sog: 9 }, { dt: -5 * S, sog: 9 }], ALL, a.st).types, [], 'stesso orario e più vecchio: niente');
  assert.deepEqual(run([{ dt: 5 * S, sog: 9 }], ALL, a.st).types, ['departure']);
  // velocità non disponibile: né ferma né in moto
  assert.deepEqual(run([{ dt: 5 * S, sog: 102.3 }, { dt: 10 * S }], ALL, a.st).types, []);
});

test('destinazione: la prima senza avviso; «FOR ORDERS» ignorata; «GENOVA» → «LIVORNO» un avviso con da e a', () => {
  const a = run([{ dt: 0, sog: 10, destination: 'FOR ORDERS' }, { dt: 20 * S, sog: 10, destination: 'GENOVA' }]);
  assert.deepEqual(a.types, [], 'FOR ORDERS non è un luogo: GENOVA è la prima');
  const b = run([{ dt: 40 * S, sog: 10, destination: 'genova ' }, { dt: 60 * S, sog: 10, destination: 'LIVORNO' }], ALL, a.st);
  assert.deepEqual(b.types, ['destination']);
  assert.equal(b.events[0].from, 'GENOVA');
  assert.equal(b.events[0].to, 'LIVORNO');
  for (const d of ['UNKNOWN', 'N/A', 'NA', 'TBA', 'TBN', 'ORDERS', 'NIL', 'NULL', 'TEST', 'NONE', '', '  ', 'AB', '12345'])
    assert.deepEqual(run([{ dt: 80 * S, sog: 10, destination: d }], ALL, b.st).types, [], d);
  // la destinazione arriva anche senza una posizione nuova (dati statici): stesso orario del report di prima
  assert.deepEqual(run([{ dt: 60 * S, sog: 10, destination: 'SAVONA' }], ALL, b.st).types, [], 'entro 10 min dall\'ultimo cambio');
  assert.deepEqual(run([{ dt: 60 * S, now: T0 + 11 * MIN, sog: 10, destination: 'SAVONA' }], ALL, b.st).types, ['destination']);
});

test('tipi spenti nella regola: nessun avviso, ma lo stato va avanti (una partenza dopo non è un falso arrivo)', () => {
  const only = { types: ['departure'] };
  const r = run([{ dt: 0, sog: 10 }, { dt: 30 * S, sog: 0 }, { dt: 60 * S, sog: 0 }, { dt: 91 * S, sog: 0 }, { dt: 3 * MIN, sog: 8 }], only);
  assert.deepEqual(r.types, ['departure']);
  assert.deepEqual(run([{ dt: 0, sog: 0 }, { dt: 30 * S, sog: 9 }], { types: [] }).types, []);
  assert.deepEqual(AL.alertStep(null, null, ALL, T0), { st: null, events: [] }, 'report mancante');
  assert.deepEqual(AL.alertStep(null, { mmsi: 'x', ts: T0 }, ALL, T0).events, []);
});

test('placeLike: almeno 3 lettere e non una parola che non indica un luogo', () => {
  for (const t of ['GENOVA', 'IT GOA', 'ITGOA', 'NL RTM>IT GOA', 'Città di Castello', 'SAN', 'LA SPEZIA']) assert.equal(AL.placeLike(t), true, t);
  for (const t of ['UNKNOWN', 'unknown', 'NONE', 'N/A', 'NA', 'TBA', 'TBN', 'FOR ORDERS', 'for orders', 'ORDERS', 'NIL', 'NULL', 'TEST',
    '', 'AB', '12', '1 2 3', null, undefined, 42, '@@@@'])
    assert.equal(AL.placeLike(t), false, String(t));
});

test('alertText: testi della pagina e delle notifiche', () => {
  const ev = (type, x) => ({ mmsi: MMSI, type, ts: T0, ...x });
  assert.equal(AL.alertText(ev('departure', { dest: 'GENOVA' }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA è partita (destinazione GENOVA)');
  assert.equal(AL.alertText(ev('departure', { dest: null }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA è partita');
  assert.equal(AL.alertText(ev('arrival', { dest: 'GENOVA' }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA è arrivata (GENOVA)');
  assert.equal(AL.alertText(ev('arrival', {}), 'LAGUNA PRIMA'), 'LAGUNA PRIMA è arrivata');
  assert.equal(AL.alertText(ev('destination', { from: 'GENOVA', to: 'LIVORNO' }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA · Destinazione cambiata: GENOVA → LIVORNO');
  assert.equal(AL.alertText(ev('arrival', {}), null), `MMSI ${MMSI} è arrivata`);
  assert.equal(AL.alertText(null, 'X'), '');
});

test('parseAlerts/saveAlerts: andata e ritorno; regole non valide scartate; al massimo 20; mai eccezioni', () => {
  const rules = [{ id: 'r1', scope: 'ship', mmsi: MMSI, types: ['arrival', 'departure', 'arrival', 'pippo'] },
    { id: 'r2', scope: 'favs', types: ['destination'] }];
  const back = AL.parseAlerts(AL.saveAlerts(rules));
  assert.deepEqual(back.map(r => [r.id, r.scope, r.mmsi ?? null, r.types]),
    [['r1', 'ship', MMSI, ['arrival', 'departure']], ['r2', 'favs', null, ['destination']]]);
  for (const raw of [null, '', 'x', '[]', '{"v":2,"rules":[]}', '{"v":1}', 42])
    assert.deepEqual(AL.parseAlerts(raw), [], String(raw));
  const bad = [{ id: 'a', scope: 'ship', types: ['arrival'] }, { id: 'b', scope: 'mondo', types: ['arrival'] }, { id: 'c', scope: 'favs', types: [] },
    { id: '<x>', scope: 'favs', types: ['arrival'] }, null, 'x', { id: 'd', scope: 'favs', types: 'arrival' }];
  assert.deepEqual(AL.parseAlerts(AL.saveAlerts(bad)), []);
  const many = Array.from({ length: 30 }, (_, i) => ({ id: 'r' + i, scope: 'favs', types: ['arrival'] }));
  assert.equal(AL.parseAlerts(AL.saveAlerts(many)).length, 20);
  assert.equal(AL.parseAlerts(JSON.stringify({ v: 1, rules: [rules[0], rules[0]] })).length, 1, 'id doppioni');
});

test('validateRule: almeno un tipo; per una nave un MMSI valido', () => {
  assert.deepEqual(AL.validateRule({ scope: 'favs', types: ['arrival'] }), { ok: true, reason: null });
  assert.equal(AL.validateRule({ scope: 'favs', types: [] }).reason, 'no-types');
  assert.equal(AL.validateRule({ scope: 'ship', types: ['arrival'] }).reason, 'no-target');
  assert.equal(AL.validateRule(null).reason, 'no-target');
  assert.ok(AL.ALERT_REASONS['no-types'].length > 10);
});
