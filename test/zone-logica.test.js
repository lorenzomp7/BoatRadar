// Lotto B (media-4, punto 47): zone disegnate dall'utente (poligono o cerchio) e avvisi di entrata, uscita e
// attraversamento, funzioni pure in public/ais-logic.js. Zone in localStorage['boatradar:zone'] (parseZones/saveZones,
// vertici GeoJSON [lon, lat]); geometria nel piano di Mercatore con le longitudini srotolate rispetto al primo vertice (una
// zona a cavallo dell'antimeridiano funziona); zoneStep è la macchina a stati per regola, zona e nave, con isteresi di
// ZONE.hystM sul bordo e ALERT.settleMs di silenzio dopo un avviso. La pagina: test/pagina-zone.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const S = 1000, MIN = 60 * S, H = 60 * MIN;
const T0 = Date.UTC(2026, 10, 30, 8, 0, 0);
const MMSI = 247123450;
const M = 1 / 111195;   // un metro di latitudine in gradi
// quadrato di circa 1,1 km di lato attorno a (45.43, 12.33)
const SQUARE = { id: 'zsq', name: 'Laguna', kind: 'poly', pts: [[12.32, 45.42], [12.34, 45.42], [12.34, 45.44], [12.32, 45.44]] };
const zonesOf = (...zones) => JSON.stringify({ v: 1, zones });
const ENTER_EXIT_CROSS = { types: ['enter', 'exit', 'cross'] };
// sequenza di report { dt, lat, lon } contro una zona → eventi (now = ora del report)
function run(reports, zone = SQUARE, rule = ENTER_EXIT_CROSS, st = null) {
  const events = [];
  for (const x of reports) {
    const out = AL.zoneStep(st, { mmsi: MMSI, ts: T0 + x.dt, lat: x.lat, lon: x.lon }, zone, rule, x.now ?? T0 + x.dt);
    st = out.st;
    events.push(...out.events);
  }
  return { st, events, types: events.map(e => e.type) };
}

test('ZONE: limiti delle zone (decisioni 7 e 8)', () => {
  assert.equal(AL.ZONE.max, 20);
  assert.equal(AL.ZONE.nameMax, 32);
  assert.equal(AL.ZONE.minPts, 3);
  assert.equal(AL.ZONE.maxPts, 40);
  assert.equal(AL.ZONE.maxSpanDeg, 15);
  assert.equal(AL.ZONE.minR, 50);
  assert.equal(AL.ZONE.maxR, 200000);
  assert.equal(AL.ZONE.hystM, 25);
  assert.equal(AL.ZONE.crossMaxMs, 2 * H);
  assert.ok(AL.ZONE.radii.length >= 5 && AL.ZONE.radii.every(r => r >= 50 && r <= 200000), 'raggi della tendina nei limiti');
  for (const t of ['enter', 'exit', 'cross']) assert.ok(AL.ALERT_TYPES.includes(t), t);
});

test('parseZones: andata e ritorno; JSON rotto, versione sbagliata, poligoni non validi e cerchi fuori misura scartati; al più 20', () => {
  const circle = { id: 'zc1', name: 'Porto', kind: 'circle', c: [8.92, 44.40], r: 2000, created: T0 };
  const list = AL.parseZones(zonesOf(SQUARE, circle));
  assert.equal(list.length, 2);
  assert.deepEqual(list[0].pts, SQUARE.pts);
  assert.deepEqual([list[1].kind, list[1].c, list[1].r, list[1].created], ['circle', [8.92, 44.40], 2000, T0]);
  assert.deepEqual(AL.parseZones(AL.saveZones(list)), list, 'andata e ritorno');
  assert.deepEqual(AL.parseZones('{rotto'), []);
  assert.deepEqual(AL.parseZones(JSON.stringify({ v: 2, zones: [SQUARE] })), []);
  assert.deepEqual(AL.parseZones(null), []);
  assert.deepEqual(AL.parseZones(42), []);
  const bad = [
    { ...SQUARE, id: 'zfarfalla', pts: [[12.32, 45.42], [12.34, 45.44], [12.34, 45.42], [12.32, 45.44]] },   // lati incrociati
    { ...SQUARE, id: 'zdue', pts: [[12.32, 45.42], [12.34, 45.42]] },
    { ...SQUARE, id: 'zmolti', pts: Array.from({ length: 41 }, (_, i) => [12 + Math.cos(i / 41 * 2 * Math.PI) * 0.1, 45 + Math.sin(i / 41 * 2 * Math.PI) * 0.1]) },
    { ...SQUARE, id: 'zlargo', pts: [[0, 40], [16, 40], [16, 41], [0, 41]] },                                // lato di 16°
    { ...circle, id: 'zpiccolo', r: 10 },
    { ...circle, id: 'zgrande', r: 250000 },
    { ...SQUARE, id: 'Z maiuscolo' },
    { ...SQUARE, id: 'zinf', pts: [[12.32, 45.42], [Infinity, 45.42], [12.34, 45.44]] },
    { ...SQUARE, id: 'zpolo', pts: [[12.32, 86], [12.34, 86], [12.34, 87]] },
  ];
  assert.deepEqual(AL.parseZones(zonesOf(...bad)), []);
  // 40 vertici vanno bene; 21 zone → le prime 20; doppioni di id una volta sola
  const forty = { ...SQUARE, id: 'zquaranta', pts: Array.from({ length: 40 }, (_, i) => [12 + Math.cos(i / 40 * 2 * Math.PI) * 0.1, 45 + Math.sin(i / 40 * 2 * Math.PI) * 0.1]) };
  assert.equal(AL.parseZones(zonesOf(forty)).length, 1);
  const many = Array.from({ length: 21 }, (_, i) => ({ ...SQUARE, id: 'z' + i }));
  assert.equal(AL.parseZones(zonesOf(...many)).length, 20);
  assert.equal(AL.parseZones(zonesOf(SQUARE, SQUARE)).length, 1);
  // nome ripulito e tagliato a 32 caratteri; longitudine riportata in [-180, 180)
  const z = AL.parseZones(zonesOf({ ...SQUARE, name: '  <img src=x>\u0007' + 'x'.repeat(40), pts: SQUARE.pts.map(([lo, la]) => [lo + 360, la]) }))[0];
  assert.equal(z.name.length, 32);
  assert.ok(z.name.startsWith('<img src=x>'), 'il testo resta testo: lo protegge esc() nella pagina');
  assert.deepEqual(z.pts, SQUARE.pts);
});

test('zoneCheck: motivi per l\'utente (punti, lati che si incrociano, troppo grande, raggio)', () => {
  assert.deepEqual(AL.zoneCheck({ kind: 'poly', pts: SQUARE.pts }), { ok: true, reason: null, text: null });
  assert.equal(AL.zoneCheck({ kind: 'poly', pts: SQUARE.pts.slice(0, 2) }).text, 'Servono almeno 3 punti.');
  assert.equal(AL.zoneCheck({ kind: 'poly', pts: [[12.32, 45.42], [12.34, 45.44], [12.34, 45.42], [12.32, 45.44]] }).text, 'I lati della zona si incrociano.');
  assert.equal(AL.zoneCheck({ kind: 'poly', pts: [[0, 40], [16, 40], [16, 41], [0, 41]] }).text, 'Zona troppo grande: al massimo 15° per lato.');
  assert.equal(AL.zoneCheck({ kind: 'circle', c: [12, 45], r: 10 }).text, 'Raggio fra 50 m e 200 km.');
  assert.equal(AL.zoneCheck({ kind: 'circle', c: null, r: 1000 }).reason, 'no-center');
  assert.equal(AL.zoneCheck({ kind: 'circle', c: [12, 45], r: 1000 }).ok, true);
  assert.equal(AL.zoneCheck(null).ok, false);
});

test('simplePolygon: quadrato sì, farfalla no, punti tutti in fila no', () => {
  assert.equal(AL.simplePolygon(SQUARE.pts), true);
  assert.equal(AL.simplePolygon([[0, 0], [1, 1], [1, 0], [0, 1]]), false);
  assert.equal(AL.simplePolygon([[0, 0], [1, 0], [2, 0]]), false);
  // concavo (a «C») resta semplice
  assert.equal(AL.simplePolygon([[0, 0], [3, 0], [3, 1], [1, 1], [1, 2], [3, 2], [3, 3], [0, 3]]), true);
});

test('pointInZone: poligono concavo, cerchio, poligono a cavallo dell\'antimeridiano', () => {
  // a «C»: la tacca (2, 1.5) è fuori
  const C = { id: 'zc', name: 'C', kind: 'poly', pts: [[0, 0], [3, 0], [3, 1], [1, 1], [1, 2], [3, 2], [3, 3], [0, 3]] };
  assert.equal(AL.pointInZone(0.5, 0.5, C), true);
  assert.equal(AL.pointInZone(1.5, 2, C), false, 'nella tacca');
  assert.equal(AL.pointInZone(2.5, 2.5, C), true);
  const circle = { id: 'zr', name: 'R', kind: 'circle', c: [12.33, 45.43], r: 1000 };
  assert.equal(AL.pointInZone(45.43 + 900 * M, 12.33, circle), true);
  assert.equal(AL.pointInZone(45.43 + 1100 * M, 12.33, circle), false);
  // da 179,9 a −179,9 (attraversa l'antimeridiano)
  const dateline = { id: 'zdl', name: 'Fiji', kind: 'poly', pts: [[179.9, -17], [-179.9, -17], [-179.9, -16], [179.9, -16]] };
  assert.equal(AL.pointInZone(-16.5, 179.95, dateline), true);
  assert.equal(AL.pointInZone(-16.5, -179.95, dateline), true);
  assert.equal(AL.pointInZone(-16.5, 180, dateline), true);
  assert.equal(AL.pointInZone(-16.5, 170, dateline), false);
  assert.equal(AL.pointInZone(-16.5, 0, dateline), false);
  assert.deepEqual(AL.zoneBox(dateline), [179.9, -17, -179.9, -16], 'riquadro con w > e attraverso l\'antimeridiano');
  assert.equal(AL.zoneCheck({ kind: 'poly', pts: dateline.pts }).ok, true, 'non è «troppo grande»: 0,2° di larghezza');
});

test('zoneDistance: negativa dentro, positiva fuori, in metri dal bordo (poligono e cerchio)', () => {
  const inside = AL.zoneDistance(45.43, 12.33, SQUARE);
  assert.ok(inside < -770 && inside > -790, String(inside));   // centro del quadrato: ~780 m dai lati est e ovest (0,01° a 45° N)
  const out = AL.zoneDistance(45.44 + 100 * M, 12.33, SQUARE);
  assert.ok(Math.abs(out - 100) < 1, String(out));
  const circle = { id: 'zr', name: 'R', kind: 'circle', c: [12.33, 45.43], r: 1000 };
  assert.ok(Math.abs(AL.zoneDistance(45.43 + 1200 * M, 12.33, circle) - 200) < 1);
  assert.ok(Math.abs(AL.zoneDistance(45.43, 12.33, circle) + 1000) < 1);
});

test('segmentCrossesZone: tratto che attraversa senza estremi dentro sì, che passa accanto no, corda di un cerchio sì', () => {
  assert.equal(AL.segmentCrossesZone({ lat: 45.43, lon: 12.30 }, { lat: 45.43, lon: 12.36 }, SQUARE), true);
  assert.equal(AL.segmentCrossesZone({ lat: 45.45, lon: 12.30 }, { lat: 45.45, lon: 12.36 }, SQUARE), false);
  const circle = { id: 'zr', name: 'R', kind: 'circle', c: [12.33, 45.43], r: 1000 };
  assert.equal(AL.segmentCrossesZone({ lat: 45.43 + 500 * M, lon: 12.30 }, { lat: 45.43 + 500 * M, lon: 12.36 }, circle), true);
  assert.equal(AL.segmentCrossesZone({ lat: 45.43 + 1500 * M, lon: 12.30 }, { lat: 45.43 + 1500 * M, lon: 12.36 }, circle), false);
  // attraverso l'antimeridiano: da 179,8 a −179,8 taglia la zona di Fiji
  const dateline = { id: 'zdl', name: 'Fiji', kind: 'poly', pts: [[179.9, -17], [-179.9, -17], [-179.9, -16], [179.9, -16]] };
  assert.equal(AL.segmentCrossesZone({ lat: -16.5, lon: 179.8 }, { lat: -16.5, lon: -179.8 }, dateline), true);
});

test('zoneStep: tratto che attraversa un poligono senza fix interni → cross', () => {
  const { types, events } = run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: 10 * MIN, lat: 45.43, lon: 12.36 }]);
  assert.deepEqual(types, ['cross']);
  assert.equal(events[0].id, `${MMSI}:cross:${T0 + 10 * MIN}:zsq`);
  assert.deepEqual([events[0].zone, events[0].zoneName, events[0].mmsi], ['zsq', 'Laguna', MMSI]);
});

test('zoneStep: fix dentro → enter; fix fuori dopo l\'entrata → exit', () => {
  const { types } = run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: 5 * MIN, lat: 45.43, lon: 12.33 }, { dt: 20 * MIN, lat: 45.43, lon: 12.36 }]);
  assert.deepEqual(types, ['enter', 'exit']);
});

test('zoneStep: primo report dentro (o fuori) mai un avviso; report non più nuovi ignorati', () => {
  assert.deepEqual(run([{ dt: 0, lat: 45.43, lon: 12.33 }]).types, []);
  assert.deepEqual(run([{ dt: 0, lat: 45.43, lon: 12.30 }]).types, []);
  const { types } = run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: 0, lat: 45.43, lon: 12.33 }, { dt: -MIN, lat: 45.43, lon: 12.33 }]);
  assert.deepEqual(types, [], 'stessa ora o più vecchio: niente');
});

test('zoneStep: avanti e indietro di 10 m sul bordo per 20 min → al più un avviso (isteresi e silenzio dopo un avviso)', () => {
  const edge = 12.34;   // lato est del quadrato
  const reports = Array.from({ length: 60 }, (_, i) => ({ dt: i * 20 * S, lat: 45.43, lon: edge + (i % 2 ? 10 : -10) * M / Math.cos(45.43 * Math.PI / 180) }));
  const { types } = run(reports);
  assert.ok(types.length <= 1, types.join(','));
  // anche partendo da fuori: entra una volta, poi il rumore sul bordo non dà uscite
  const fromOut = run([{ dt: -MIN, lat: 45.43, lon: 12.36 }, ...reports]);
  assert.ok(fromOut.types.length <= 1, fromOut.types.join(','));
});

test('zoneStep: dopo un avviso 10 min di silenzio per lo stesso tipo (lo stato va avanti), poi di nuovo', () => {
  const inside = { lat: 45.43, lon: 12.33 }, outside = { lat: 45.43, lon: 12.36 };
  const { types } = run([{ dt: 0, ...outside }, { dt: MIN, ...inside }, { dt: 2 * MIN, ...outside }, { dt: 3 * MIN, ...inside },
    { dt: 4 * MIN, ...outside }, { dt: 15 * MIN, ...inside }]);
  assert.deepEqual(types, ['enter', 'exit', 'enter']);
});

test('zoneStep: due fix fuori a 3 h di distanza con un tratto che taglia → nessun cross (oltre 2 h la linea dritta non è la rotta)', () => {
  assert.deepEqual(run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: 3 * H, lat: 45.43, lon: 12.36 }]).types, []);
  assert.deepEqual(run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: 2 * H, lat: 45.43, lon: 12.36 }]).types, ['cross']);
});

test('zoneStep: tipi spenti nella regola → nessun avviso, lo stato va avanti', () => {
  const { types, st } = run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: MIN, lat: 45.43, lon: 12.33 }, { dt: 2 * MIN, lat: 45.43, lon: 12.36 }], SQUARE, { types: ['exit'] });
  assert.deepEqual(types, ['exit']);
  assert.equal(st.inside, false);
});

test('zoneSeed: stato dal fix precedente senza avvisi; il report dopo dentro → enter', () => {
  const st = AL.zoneSeed({ ts: T0, lat: 45.43, lon: 12.30 }, SQUARE);
  assert.equal(st.inside, false);
  assert.deepEqual(run([{ dt: MIN, lat: 45.43, lon: 12.33 }], SQUARE, ENTER_EXIT_CROSS, st).types, ['enter']);
  assert.equal(AL.zoneSeed({ ts: T0, lat: 45.43, lon: 12.33 }, SQUARE).inside, true);
  assert.equal(AL.zoneSeed(null, SQUARE), null);
  assert.equal(AL.zoneSeed({ ts: NaN, lat: 45.43, lon: 12.33 }, SQUARE), null);
});

test('zoneStep: due zone toccate dallo stesso report → due eventi con id diversi (:z… in coda)', () => {
  const other = { ...SQUARE, id: 'zaltra', name: 'Altra' };
  const a = run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: MIN, lat: 45.43, lon: 12.33 }], SQUARE).events;
  const b = run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: MIN, lat: 45.43, lon: 12.33 }], other).events;
  assert.notEqual(a[0].id, b[0].id);
  assert.equal(b[0].id, `${MMSI}:enter:${T0 + MIN}:zaltra`);
  // stesso report in due schede (giri a ore diverse): stesso id
  const c = run([{ dt: 0, lat: 45.43, lon: 12.30 }, { dt: MIN, lat: 45.43, lon: 12.33, now: T0 + 7 * MIN }], SQUARE).events;
  assert.equal(c[0].id, a[0].id);
});

test('zoneStep: zona a cavallo dell\'antimeridiano, entrata da est e uscita a ovest', () => {
  const dateline = { id: 'zdl', name: 'Fiji', kind: 'poly', pts: [[179.9, -17], [-179.9, -17], [-179.9, -16], [179.9, -16]] };
  const { types } = run([{ dt: 0, lat: -16.5, lon: -179.5 }, { dt: MIN, lat: -16.5, lon: -179.95 }, { dt: 20 * MIN, lat: -16.5, lon: 179.95 },
    { dt: 40 * MIN, lat: -16.5, lon: 179.5 }], dateline);
  assert.deepEqual(types, ['enter', 'exit']);
});

test('normRule: tipi di zona solo con una zona valida; scope «zone» con zona e filtro; regole di prima invariate', () => {
  const ship = { id: 'r1', scope: 'ship', mmsi: MMSI, types: ['enter', 'departure'], zone: 'zsq' };
  const r = AL.parseAlerts(JSON.stringify({ v: 1, rules: [ship] }))[0];
  assert.deepEqual([r.types, r.zone], [['enter', 'departure'], 'zsq']);
  const noZone = AL.parseAlerts(JSON.stringify({ v: 1, rules: [{ ...ship, zone: undefined }] }))[0];
  assert.deepEqual(noZone.types, ['departure'], 'senza zona i tipi di zona si tolgono');
  assert.equal('zone' in noZone, false, 'nessun campo zone nelle regole senza zona');
  assert.deepEqual(AL.parseAlerts(JSON.stringify({ v: 1, rules: [{ ...ship, types: ['enter'], zone: 'BAD ID' }] })), []);
  const zr = AL.parseAlerts(JSON.stringify({ v: 1, rules: [{ id: 'r2', scope: 'zone', zone: 'zsq', fkey: 'types=cargo', types: ['exit'] }] }))[0];
  assert.deepEqual([zr.scope, zr.zone, zr.fkey, zr.mmsi, zr.types], ['zone', 'zsq', 'types=cargo', null, ['exit']]);
  assert.deepEqual(AL.parseAlerts(JSON.stringify({ v: 1, rules: [{ id: 'r3', scope: 'zone', types: ['exit'] }] })), [], 'scope zone senza zona');
  // una regola di prima resta identica
  const old = { id: 'r4', scope: 'favs', types: ['departure'] };
  assert.deepEqual(AL.parseAlerts(JSON.stringify({ v: 1, rules: [old] }))[0],
    { id: 'r4', scope: 'favs', mmsi: null, types: ['departure'], speedKn: null, silentH: null, ports: [], created: null });
});

test('validateRule: «Scegli la zona.» per i tipi di zona e lo scope zone senza zona; scope zone contato come l\'area', () => {
  assert.deepEqual(AL.validateRule({ scope: 'favs', types: ['enter'] }), { ok: false, reason: 'no-zone', text: 'Scegli la zona.' });
  assert.equal(AL.validateRule({ scope: 'favs', types: ['enter'], zone: 'zsq' }).ok, true);
  assert.equal(AL.validateRule({ scope: 'zone', types: ['enter'] }).reason, 'no-zone');
  assert.equal(AL.validateRule({ scope: 'zone', zone: 'zsq', types: ['enter'] }, { count: 3 }).ok, true);
  assert.deepEqual(AL.validateRule({ scope: 'zone', zone: 'zsq', types: ['enter'] }, { count: 250 }),
    { ok: false, reason: 'too-broad', text: 'Regola troppo ampia: 250 navi. Avvicina la mappa o usa i filtri.' });
  assert.equal(AL.ALERT_REASONS['no-zone'], 'Scegli la zona.');
});

test('alertText: entrata, uscita, attraversamento con il nome della zona', () => {
  const ev = type => ({ mmsi: MMSI, type, zone: 'zsq', zoneName: 'Porto di Genova' });
  assert.equal(AL.alertText(ev('enter'), 'LAGUNA PRIMA'), 'LAGUNA PRIMA è entrata in «Porto di Genova»');
  assert.equal(AL.alertText(ev('exit'), 'LAGUNA PRIMA'), 'LAGUNA PRIMA è uscita da «Porto di Genova»');
  assert.equal(AL.alertText(ev('cross'), 'LAGUNA PRIMA'), 'LAGUNA PRIMA ha attraversato «Porto di Genova» fra due segnali');
  assert.equal(AL.alertText({ mmsi: MMSI, type: 'enter' }, null), `MMSI ${MMSI} è entrata in una zona`);
});

test('storico: id con :z… in coda e il nome della zona; due schede senza doppioni; id di prima validi', () => {
  const ev = { id: `${MMSI}:enter:${T0}:zsq`, mmsi: MMSI, type: 'enter', ts: T0, name: 'LAGUNA PRIMA', text: 'LAGUNA PRIMA è entrata in «Laguna»', zone: 'Laguna' };
  let list = AL.pushHistory([], ev, { now: T0 });
  assert.equal(list.length, 1);
  assert.equal(list[0].zone, 'Laguna');
  // la seconda scheda scrive lo stesso avviso (stesso report, giro dopo): uno solo
  list = AL.pushHistory(list, { ...ev, ts: T0 + 5 * S }, { now: T0 + 5 * S });
  assert.equal(list.length, 1);
  // stesso report in un'altra zona: due voci
  list = AL.pushHistory(list, { ...ev, id: `${MMSI}:enter:${T0}:zaltra`, zone: 'Altra' }, { now: T0 });
  assert.equal(list.length, 2);
  const raw = JSON.stringify({ v: 1, events: list });
  assert.equal(AL.parseHistory(raw, { now: T0 }).length, 2);
  assert.equal(AL.parseHistory(JSON.stringify({ v: 1, events: [{ ...ev, zone: 'x'.repeat(50) }] }), { now: T0 })[0].zone.length, 32);
  assert.equal(AL.pushHistory([], { ...ev, id: `${MMSI}:departure:${T0}`, type: 'departure' }, { now: T0 }).length, 1, 'id senza zona');
  assert.equal(AL.pushHistory([], { ...ev, id: `${MMSI}:enter:${T0}:BAD` }, { now: T0 }).length, 0);
});

// --- Revisione del lotto B (media-4) --------------------------------------------------------------------------------------
test('revisione 1: nave ormeggiata 4-7 m fuori da un angolo con il rumore del GPS, 12 report a 11 min → nessun «ha attraversato»', () => {
  // angolo nord-est del quadrato (45.44, 12.34): punti a nord-est a 4-7 m, sparsi attorno all'angolo
  const k = M / Math.cos(45.44 * Math.PI / 180);
  // a est del lato est (sotto l'angolo) e a nord del lato nord (a sinistra dell'angolo): ogni tratto taglia l'angolo
  const noise = [[5, -6], [-6, 5], [6, -4], [-4, 6], [7, -5], [-5, 7], [4, -6], [-6, 4], [5, -7], [-7, 5], [6, -5], [-5, 6]];
  const reports = noise.map(([e, n], i) => ({ dt: i * 11 * MIN, lat: 45.44 + n * M, lon: 12.34 + e * k }));
  for (const [e, n] of noise) assert.ok(AL.zoneDistance(45.44 + n * M, 12.34 + e * k, SQUARE) > 0, `${e},${n} fuori`);
  assert.deepEqual(run(reports).types, []);
});

test('revisione 1: un tratto che sfiora la zona (entra meno di 25 m) non è un attraversamento; uno che la taglia sì', () => {
  // segmentDepth: il punto più interno del tratto (m, negativo dentro): 10 m sotto il lato nord, poi 780 m dentro
  const shallow = AL.segmentDepth({ lat: 45.44 + 100 * M, lon: 12.33 }, { lat: 45.44 - 10 * M, lon: 12.335 }, SQUARE);
  assert.ok(shallow < 0 && shallow > -25, String(shallow));
  const deep = AL.segmentDepth({ lat: 45.43, lon: 12.30 }, { lat: 45.43, lon: 12.36 }, SQUARE);
  assert.ok(deep < -700, String(deep));
  const circle = { id: 'zr', name: 'R', kind: 'circle', c: [12.33, 45.43], r: 1000 };
  assert.ok(Math.abs(AL.segmentDepth({ lat: 45.43 + 500 * M, lon: 12.30 }, { lat: 45.43 + 500 * M, lon: 12.36 }, circle) + 500) < 2);
});

test('revisione 7: nessun attraversamento con una velocità implicita oltre 60 kn (salto di posizione)', () => {
  // 1000 km in 1 h: 540 kn
  const far = { id: 'zfar', name: 'Lontana', kind: 'poly', pts: [[10, 40], [11, 40], [11, 41], [10, 41]] };
  assert.deepEqual(run([{ dt: 0, lat: 40.5, lon: 4 }, { dt: H, lat: 40.5, lon: 16 }], far).types, []);
  // 20 kn: sì
  assert.deepEqual(run([{ dt: 0, lat: 40.5, lon: 9.9 }, { dt: H, lat: 40.5, lon: 11.1 }], far).types, ['cross']);
  assert.equal(AL.ZONE.crossMaxKn, 60);
});

test('revisione 4: la zona resta nella regola solo con lo scope «zona» o con un tipo di zona', () => {
  const only = AL.parseAlerts(JSON.stringify({ v: 1, rules: [{ id: 'r1', scope: 'favs', types: ['arrival'], zone: 'zsq' }] }))[0];
  assert.equal('zone' in only, false);
  const mixed = AL.parseAlerts(JSON.stringify({ v: 1, rules: [{ id: 'r2', scope: 'favs', types: ['arrival', 'enter'], zone: 'zsq' }] }))[0];
  assert.equal(mixed.zone, 'zsq');
  const scope = AL.parseAlerts(JSON.stringify({ v: 1, rules: [{ id: 'r3', scope: 'zone', types: ['arrival'], zone: 'zsq', fkey: '' }] }))[0];
  assert.equal(scope.zone, 'zsq');
  // senza la zona: tipi di zona tolti, il resto resta (withoutZone, per l'eliminazione di una zona)
  assert.deepEqual(AL.withoutZone(mixed), { ...mixed, types: ['arrival'], zone: undefined });
  assert.equal(AL.withoutZone(scope), null, 'scope «zona»: la regola non ha senso senza la zona');
  assert.equal(AL.withoutZone({ ...mixed, types: ['enter'] }), null, 'nessun tipo rimasto');
});
