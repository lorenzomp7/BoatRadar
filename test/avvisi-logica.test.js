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

test('deriva di 250 m dal punto di sosta (ormeggiata, ferma) confermata da due report → departure; 150 m o un report solo no', () => {
  const near = run([{ dt: 0, sog: 0, navStat: 5 }, { dt: 30 * S, sog: 0.3, navStat: 5, lat: 45.4312 + 150 * M }, { dt: 60 * S, sog: 0.3, navStat: 5, lat: 45.4312 + 150 * M }]);
  assert.deepEqual(near.types, []);
  const once = run([{ dt: 0, sog: 0, navStat: 5 }, { dt: 30 * S, sog: 0.3, navStat: 5, lat: 45.4312 + 250 * M }, { dt: 60 * S, sog: 0.3, navStat: 5 }]);
  assert.deepEqual(once.types, [], 'un solo report lontano (salto del GPS): niente');
  const far = run([{ dt: 0, sog: 0, navStat: 5 }, { dt: 30 * S, sog: 0.3, navStat: 5, lat: 45.4312 + 250 * M }, { dt: 60 * S, sog: 0.3, navStat: 5, lat: 45.4312 + 251 * M }]);
  assert.deepEqual(far.types, ['departure']);
  // e da lì una sosta nuova: arrivata di nuovo dopo 1 min
  const again = run([{ dt: 90 * S, sog: 0, navStat: 5, lat: 45.4312 + 250 * M }, { dt: 125 * S, sog: 0, navStat: 5, lat: 45.4312 + 250 * M }], ALL, far.st);
  assert.deepEqual(again.types, ['arrival']);
});

test('nave grande all\'ancora che ruota su un cerchio di 250 m per 1 h → nessun avviso; all\'ancora oltre 600 m (due report) → partita', () => {
  const R = 250, c = { lat: 45.4312, lon: 12.3355 }, kLon = 1 / (111195 * Math.cos(c.lat * Math.PI / 180));
  const reports = Array.from({ length: 121 }, (_, i) => {
    const a = (i / 120) * 2 * Math.PI;
    return { dt: i * 30 * S, sog: 0.2, navStat: 1, lat: c.lat + R * Math.cos(a) * M, lon: c.lon + R * Math.sin(a) * kLon };
  });
  assert.deepEqual(run(reports).types, []);
  const moved = run([{ dt: 0, sog: 0, navStat: 1 }, { dt: 30 * S, sog: 0.2, navStat: 1, lat: 45.4312 + 650 * M }, { dt: 60 * S, sog: 0.2, navStat: 1, lat: 45.4312 + 660 * M }]);
  assert.deepEqual(moved.types, ['departure']);
});

test('id dell\'avviso con l\'ora del report: due schede (giri a ore diverse) danno lo stesso id', () => {
  const st = run([{ dt: 0, sog: 0 }]).st;
  const r = { mmsi: MMSI, ts: T0 + 30 * S, lat: 45.4312, lon: 12.3355, navStat: 0, sog: 9 };
  const a = AL.alertStep(st, r, ALL, T0 + 40 * S).events[0], b = AL.alertStep(st, r, ALL, T0 + 52 * S).events[0];
  assert.equal(a.id, `${MMSI}:departure:${T0 + 30 * S}`);
  assert.equal(a.id, b.id);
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

test('validateRule: almeno un tipo; per una nave un MMSI valido; per l\'area un riquadro e al più 200 navi; soglie valide', () => {
  assert.deepEqual(AL.validateRule({ scope: 'favs', types: ['arrival'] }), { ok: true, reason: null, text: null });
  assert.equal(AL.validateRule({ scope: 'favs', types: [] }).reason, 'no-types');
  assert.equal(AL.validateRule({ scope: 'favs', types: [] }).text, 'Scegli almeno un tipo di avviso.');
  assert.equal(AL.validateRule({ scope: 'ship', types: ['arrival'] }).reason, 'no-target');
  assert.equal(AL.validateRule(null).reason, 'no-target');
  const box = [8.5, 44, 9.5, 44.6];
  assert.equal(AL.validateRule({ scope: 'area', types: ['arrival'] }, { count: 3 }).reason, 'no-target', 'area senza riquadro');
  assert.equal(AL.validateRule({ scope: 'area', box, types: ['arrival'] }, { count: 200 }).ok, true, '200 navi: accettata');
  const broad = AL.validateRule({ scope: 'area', box, types: ['arrival'] }, { count: 201 });
  assert.equal(broad.reason, 'too-broad');
  assert.equal(AL.validateRule({ scope: 'area', box, types: ['arrival'] }, { count: 1240 }).text,
    'Regola troppo ampia: 1.240 navi. Avvicina la mappa o usa i filtri.');
  assert.equal(AL.validateRule({ scope: 'favs', types: ['speed'] }).reason, 'bad-speed');
  assert.equal(AL.validateRule({ scope: 'favs', types: ['speed'], speedKn: 0 }).reason, 'bad-speed');
  assert.equal(AL.validateRule({ scope: 'favs', types: ['speed'], speedKn: 20 }).ok, true);
  assert.equal(AL.validateRule({ scope: 'favs', types: ['reappear'], silentH: 5 }).reason, 'bad-silent');
  assert.equal(AL.validateRule({ scope: 'favs', types: ['reappear'], silentH: 6 }).ok, true);
  for (const r of Object.keys(AL.ALERT_REASONS)) assert.ok(AL.ALERT_REASONS[r].length > 10, r);
});

// --- Punto 48: tipi in più, porti, regole troppo ampie, storico ---------------------------------------------------------
const XT = { types: ['draught', 'status', 'eta', 'position', 'reappear', 'speed'], speedKn: 20, silentH: 6 };

test('ALERT: soglie dei tipi del punto 48 e 200 navi per regola d\'area', () => {
  assert.equal(AL.ALERT.draughtM, 0.2);
  assert.equal(AL.ALERT.etaMs, 30 * MIN);
  assert.equal(AL.ALERT.positionMs, 30 * MIN);
  assert.equal(AL.ALERT.speedHystKn, 1);
  assert.equal(AL.ALERT.maxShips, 200);
  assert.deepEqual([...AL.SILENT_HOURS], [1, 3, 6, 12, 24]);
  // lotto B (media-4, punto 47): in coda i tipi di zona (test/zone-logica.test.js)
  assert.deepEqual([...AL.ALERT_TYPES], ['departure', 'arrival', 'destination', 'draught', 'status', 'eta', 'position', 'reappear', 'speed',
    'enter', 'exit', 'cross']);
});

test('pescaggio: 8,0 → 8,1 nessun avviso, → 8,4 sì (dal valore di riferimento), da e a', () => {
  const r = run([{ dt: 0, sog: 10, draught: 8.0 }, { dt: 20 * S, sog: 10, draught: 8.1 }, { dt: 40 * S, sog: 10, draught: 8.4 }], { types: ['draught'] });
  assert.deepEqual(r.types, ['draught']);
  assert.deepEqual([r.events[0].from, r.events[0].to], [8.0, 8.4]);
  assert.deepEqual(run([{ dt: 0, sog: 10, draught: 8.0 }, { dt: 20 * S, sog: 10, draught: 8.2 }], { types: ['draught'] }).types, ['draught'], '0,2 m esatti');
});

test('stato di navigazione: cambio confermato dal secondo report; uno solo non basta', () => {
  const one = run([{ dt: 0, sog: 10, navStat: 0 }, { dt: 20 * S, sog: 0.2, navStat: 5 }, { dt: 40 * S, sog: 10, navStat: 0 }], { types: ['status'] });
  assert.deepEqual(one.types, []);
  const two = run([{ dt: 0, sog: 10, navStat: 0 }, { dt: 20 * S, sog: 0.2, navStat: 5 }, { dt: 40 * S, sog: 0.2, navStat: 5 }], { types: ['status'] });
  assert.deepEqual(two.types, ['status']);
  assert.deepEqual([two.events[0].from, two.events[0].to], ['underway', 'moored']);
});

test('ETA: spostata di 20 min nessun avviso, di 2 h sì', () => {
  const eta = (d, h, m) => ({ month: 12, day: d, hour: h, minute: m });
  const r = run([{ dt: 0, sog: 10, eta: eta(2, 8, 0) }, { dt: 20 * S, sog: 10, eta: eta(2, 8, 20) }, { dt: 40 * S, sog: 10, eta: eta(2, 10, 20) }], { types: ['eta'] });
  assert.deepEqual(r.types, ['eta']);
  assert.equal(r.events[0].to - r.events[0].from, 2 * H + 20 * MIN, 'dal riferimento, non dall\'ultima');
  assert.deepEqual(run([{ dt: 0, sog: 10, eta: null }, { dt: 20 * S, sog: 10, eta: eta(2, 8, 0) }], { types: ['eta'] }).types, [], 'la prima ETA senza avviso');
});

test('posizione ricevuta: al più una ogni 30 min (la prima inizializza); dopo un buco dell\'osservazione si riparte da adesso', () => {
  const reports = Array.from({ length: 50 }, (_, i) => ({ dt: i * 2 * MIN, sog: 10 }));   // 98 min
  const r = run(reports, { types: ['position'], watchFrom: T0 });
  assert.deepEqual(r.events.map(e => (e.ts - T0) / MIN), [30, 60, 90]);
  // la pagina ha smesso di osservare fra 10 e 50 min (watchFrom = 50 min): niente a 50, la prossima a 80
  const a = run(reports.slice(0, 6), { types: ['position'], watchFrom: T0 });
  const b = run(reports.slice(25), { types: ['position'], watchFrom: T0 + 50 * MIN }, a.st);
  assert.deepEqual(b.events.map(e => (e.ts - T0) / MIN), [80]);
});

test('ricomparsa: silenzio di 7 h con soglia 6 → reappear (con le ore); 5 h no; mai se la pagina non osservava di continuo', () => {
  const r = run([{ dt: 0, sog: 10 }, { dt: 7 * H, sog: 10 }], { types: ['reappear'], silentH: 6, watchFrom: T0 - MIN });
  // PC in sospensione 7 h (o area non caricata): l'osservazione riparte adesso, dopo l'ultimo report → niente
  assert.deepEqual(run([{ dt: 0, sog: 10 }, { dt: 7 * H, sog: 10 }], { types: ['reappear'], silentH: 6, watchFrom: T0 + 7 * H }).types, []);
  assert.deepEqual(r.types, ['reappear']);
  assert.equal(r.events[0].hours, 7);
  assert.deepEqual(run([{ dt: 0, sog: 10 }, { dt: 5 * H, sog: 10 }], { types: ['reappear'], silentH: 6 }).types, []);
  assert.deepEqual(run([{ dt: 0, sog: 10 }, { dt: 7 * H, sog: 10 }], { types: ['reappear'] }).types, [], 'senza soglia niente');
});

test('velocità oltre 20 kn: una volta (anche al primo report), di nuovo solo dopo essere scesa sotto 19', () => {
  const sp = { types: ['speed'], speedKn: 20 };
  const r = run([{ dt: 0, sog: 22 }, { dt: 20 * S, sog: 23 }, { dt: 11 * MIN, sog: 19.5 }, { dt: 12 * MIN, sog: 21 },
    { dt: 13 * MIN, sog: 18.9 }, { dt: 25 * MIN, sog: 20.5 }], sp);
  assert.deepEqual(r.events.map(e => (e.ts - T0) / MIN), [0, 25]);
  assert.equal(r.events[0].sog, 22);
  assert.equal(r.events[0].limit, 20);
  assert.deepEqual(run([{ dt: 0, sog: 20 }], sp).types, [], 'uguale alla soglia: non oltre');
  // regola riletta dopo un riavvio della pagina (quiet): il primo report inizializza in silenzio, poi come sempre
  const q = run([{ dt: 0, sog: 22 }, { dt: MIN, sog: 18 }, { dt: 11 * MIN, sog: 21 }], { ...sp, quiet: true });
  assert.deepEqual(q.events.map(e => (e.ts - T0) / MIN), [11]);
});

test('porti: «GENOVA» con «ITGOA, GENOVA» sì, «LIVORNO» no; LOCODE senza spazi; elenco vuoto = tutti', () => {
  assert.equal(AL.portMatch('GENOVA', 'ITGOA, GENOVA'), true);
  assert.equal(AL.portMatch('LIVORNO', 'ITGOA, GENOVA'), false);
  assert.equal(AL.portMatch('IT GOA', ['ITGOA']), true);
  assert.equal(AL.portMatch('NL RTM > IT GOA', 'itgoa'), true);
  assert.equal(AL.portMatch('Genova', ['genova']), true);
  assert.equal(AL.portMatch('GENOVA', []), true);
  assert.equal(AL.portMatch('GENOVA', ''), true);
  assert.equal(AL.portMatch(null, ['GENOVA']), false);
  // nella regola: gli avvisi valgono solo con la destinazione (o da/a del cambio) in uno dei porti
  const rule = { types: ['arrival', 'destination'], ports: ['GENOVA'] };
  const a = run([{ dt: 0, sog: 10, destination: 'LIVORNO' }, { dt: 30 * S, sog: 0, destination: 'LIVORNO' }, { dt: 60 * S, sog: 0 },
    { dt: 95 * S, sog: 0 }], rule);
  assert.deepEqual(a.types, [], 'arrivata a LIVORNO: fuori dai porti');
  const b = run([{ dt: 0, sog: 10, destination: 'LIVORNO' }, { dt: 30 * S, sog: 10, destination: 'GENOVA' }], rule);
  assert.deepEqual(b.types, ['destination']);
});

test('alertText dei tipi del punto 48', () => {
  const ev = (type, x) => ({ mmsi: MMSI, type, ts: T0, ...x });
  assert.equal(AL.alertText(ev('draught', { from: 8, to: 8.4 }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA · Pescaggio cambiato: 8,0 → 8,4 m');
  assert.equal(AL.alertText(ev('status', { from: 'underway', to: 'moored' }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA · Stato: In navigazione → Ormeggiata');
  assert.equal(AL.alertText(ev('eta', { from: Date.UTC(2026, 11, 2, 8, 0), to: Date.UTC(2026, 11, 2, 10, 20) }), 'LAGUNA PRIMA'),
    'LAGUNA PRIMA · ETA cambiata: 2 dic 2026, 10:20 UTC');
  assert.equal(AL.alertText(ev('position', {}), 'LAGUNA PRIMA'), 'LAGUNA PRIMA · Posizione ricevuta');
  assert.equal(AL.alertText(ev('reappear', { hours: 7 }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA è ricomparsa dopo 7 h senza segnale');
  assert.equal(AL.alertText(ev('speed', { sog: 22.5, limit: 20 }), 'LAGUNA PRIMA'), 'LAGUNA PRIMA va oltre 20 kn (22,5 kn)');
});

test('parseAlerts: regole d\'area (riquadro e filtro), soglie e porti ripuliti; tipi senza soglia tolti', () => {
  const box = [8.5, 44, 9.5, 44.6];
  const back = AL.parseAlerts(AL.saveAlerts([
    { id: 'a1', scope: 'area', box, fkey: 'types=cargo', types: ['arrival'], ports: [' GENOVA ', 'x', 'ITGOA', 42] },
    { id: 'a2', scope: 'favs', types: ['speed', 'arrival'], speedKn: 'veloce' },
    { id: 'a3', scope: 'favs', types: ['speed', 'reappear'], speedKn: 15, silentH: 12 },
    { id: 'a4', scope: 'area', types: ['arrival'] }, { id: 'a5', scope: 'area', box: [8, 46, 9, 45], types: ['arrival'] }]));
  assert.deepEqual(back.map(r => r.id), ['a1', 'a2', 'a3']);
  assert.deepEqual(back[0].box, box);
  assert.equal(back[0].fkey, 'types=cargo');
  assert.deepEqual(back[0].ports, ['GENOVA', 'ITGOA']);
  assert.deepEqual(back[1].types, ['arrival'], 'velocità senza soglia tolta');
  assert.deepEqual([back[2].speedKn, back[2].silentH], [15, 12]);
});

test('storico: pushHistory senza doppioni per id, dal più recente, al più 500 e 30 giorni; parseHistory mai eccezioni', () => {
  const now = T0, ev = (i, ago = i * MIN) => ({ id: `${MMSI}:arrival:${now - ago}`, mmsi: MMSI, type: 'arrival', ts: now - ago, text: 'X è arrivata', name: 'X' });
  let list = [];
  for (let i = 0; i < 600; i++) list = AL.pushHistory(list, ev(i), { now });
  assert.equal(list.length, 500);
  assert.equal(list[0].ts, now);
  assert.ok(list.every((e, i) => !i || list[i - 1].ts >= e.ts), 'dal più recente');
  assert.equal(AL.pushHistory(list, ev(3), { now }).length, 500, 'doppione (altra scheda): uno solo');
  const old = AL.pushHistory([ev(0, 31 * 24 * H), ev(1, 2 * H)], ev(2, 3 * H), { now });
  assert.deepEqual(old.map(e => e.ts), [now - 2 * H, now - 3 * H], 'oltre 30 giorni tagliato');
  const raw = JSON.stringify({ v: 1, events: [...list.slice(0, 3), { id: '<x>', mmsi: 1, type: 'arrival', ts: now }, { id: 'a:b', mmsi: 'x' }, null] });
  assert.deepEqual(AL.parseHistory(raw, { now }).map(e => e.id), list.slice(0, 3).map(e => e.id));
  for (const r of [null, '', 'x', '[]', '{"v":2,"events":[]}', 42]) assert.deepEqual(AL.parseHistory(r), [], String(r));
  // in lettura anche i 30 giorni (dall'ora now passata dalla pagina)
  assert.deepEqual(AL.parseHistory(JSON.stringify({ v: 1, events: [ev(0, 31 * 24 * H), ev(1, H)] }), { now }).map(e => e.ts), [now - H]);
  assert.equal(AL.dotThousands(1240), '1.240');
  assert.equal(AL.dotThousands(1000000), '1.000.000');
  assert.ok(!AL.parseHistory(JSON.stringify({ v: 1, events: [{ ...ev(0), text: '<b>x</b>\u0000' }] }), { now })[0].text.includes('\u0000'), 'testo ripulito');
});

test('historyGroups: per giorno (fuso del browser: Oggi, Ieri, «27 nov») e per nave, con il riassunto GENOVA → LIVORNO', () => {
  const local = (d, h) => new Date(2026, 10, d, h, 0).getTime();
  const now = local(29, 18);
  const e = (mmsi, type, t, x = {}) => ({ id: `${mmsi}:${type}:${t}`, mmsi, type, ts: t, text: type, ...x });
  const events = [
    e(MMSI, 'departure', local(29, 9), { dest: 'GENOVA' }),
    e(MMSI, 'destination', local(29, 12), { from: 'GENOVA', to: 'LIVORNO' }),
    e(MMSI, 'arrival', local(29, 15), { dest: 'LIVORNO' }),
    e(636000001, 'speed', local(29, 10), { sog: 25, limit: 20 }),
    e(MMSI, 'arrival', local(28, 20), { dest: 'GENOVA' }),
    e(MMSI, 'position', local(27, 8)),
  ];
  const g = AL.historyGroups(events, now, new Map([[MMSI, 'LAGUNA PRIMA'], [636000001, 'VELOCE']]));
  assert.deepEqual(g.map(d => d.label), ['Oggi', 'Ieri', '27 nov']);
  assert.deepEqual(g[0].ships.map(s => s.mmsi), [MMSI, 636000001], 'la nave con l\'avviso più recente prima');
  assert.equal(g[0].ships[0].name, 'LAGUNA PRIMA');
  assert.equal(g[0].ships[0].summary, 'GENOVA → LIVORNO');
  assert.deepEqual(g[0].ships[0].events.map(x => x.type), ['arrival', 'destination', 'departure'], 'dal più recente');
  assert.equal(g[0].ships[1].summary, null);
  assert.equal(g[1].ships[0].summary, 'GENOVA');
  assert.deepEqual(AL.historyGroups([], now), []);
  assert.equal(AL.historyGroups([e(MMSI, 'arrival', new Date(2025, 10, 27, 12).getTime())], now)[0].label, '27 nov 2025');
});
