// Lotto A (media-4, punti 17, 19): funzioni pure di «Oltre le navi» in public/ais-logic.js. Boe e fari (AtoN), stazioni
// base, aerei SAR, radiofari di emergenza (AIS-SART, MOB, EPIRB): nomi dei tipi AtoN, stato di un radiofaro, gravità dei
// messaggi di sicurezza, corpo compatto di /api/objects, radiofari attivi nella vista fmt=2 e avviso 'alarm'.
// Server: test/objects.test.js e test/oltre-server.test.js; pagina: test/pagina-oltre.test.js. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { rgb, ratio, tileFilter } = require('./colori');

const T = 1_800_000_000_000;
const MIN = 60000;

test('punto 17: OBJECT_KINDS e OBJ_COLS come nel piano', () => {
  assert.deepEqual(AL.OBJECT_KINDS, ['aton', 'base', 'air', 'beacon']);
  assert.deepEqual(AL.OBJ_COLS, ['kind', 'mmsi', 'lon', 'lat', 'ago', 'name', 'sub', 'virtual', 'off', 'alt', 'sog', 'cog',
    'state', 'text', 'textAgo']);
});

test('punto 17: atonName dai tipi ITU-R M.1371 (0-31), fissi 1-19 e galleggianti 20-31', () => {
  assert.equal(AL.atonName(0), 'Aiuto alla navigazione (tipo non specificato)');
  assert.equal(AL.atonName(5), 'Fanale senza settori');
  assert.equal(AL.atonName(9), 'Meda cardinale nord');
  assert.equal(AL.atonName(20), 'Boa cardinale nord');
  assert.equal(AL.atonName(24), 'Boa laterale di sinistra');
  assert.equal(AL.atonName(25), 'Boa laterale di dritta');
  assert.equal(AL.atonName(28), 'Boa di pericolo isolato');
  assert.equal(AL.atonName(29), 'Boa di acque sicure');
  assert.equal(AL.atonName(30), 'Boa speciale');
  assert.equal(AL.atonName(31), 'Battello faro / LANBY / piattaforma');
  for (const x of [99, -1, 2.5, '5', null, undefined, NaN]) assert.equal(AL.atonName(x), AL.atonName(0), String(x));
  assert.equal(AL.atonFloating(20), true);
  assert.equal(AL.atonFloating(31), true);
  assert.equal(AL.atonFloating(19), false);
  assert.equal(AL.atonFloating(1), false);
  assert.equal(AL.atonFloating(0), false);
  for (let t = 0; t <= 31; t++) assert.equal(typeof AL.atonName(t), 'string');
});

test('punto 17: beaconKind solo per AIS-SART (970), MOB (972) ed EPIRB (974)', () => {
  assert.equal(AL.beaconKind(970247001), 'sart');
  assert.equal(AL.beaconKind(972123456), 'mob');
  assert.equal(AL.beaconKind(974123456), 'epirb');
  for (const m of [247123450, 992471001, 2470001, 111247001, 0, -970247001, '970247001', null]) assert.equal(AL.beaconKind(m), null, String(m));
});

test('punto 17: beaconState da stato di navigazione, testo recente e nome', () => {
  assert.equal(AL.beaconState({ navStat: 14 }), 'active');
  assert.equal(AL.beaconState({ navStat: 15 }), 'test');
  assert.equal(AL.beaconState({ navStat: 0, name: 'SART TEST' }), 'test');
  assert.equal(AL.beaconState({ navStat: 0, name: 'SART ACTIVE' }), 'active');
  assert.equal(AL.beaconState({ navStat: 0, text: 'SART ACTIVE', textAgeMs: 5 * MIN }), 'active');
  assert.equal(AL.beaconState({ navStat: 0, text: 'SART ACTIVE', textAgeMs: 20 * MIN }), 'unknown', 'testo vecchio non conta');
  assert.equal(AL.beaconState({ navStat: 0, text: 'MOB TEST', textAgeMs: 2 * MIN }), 'test');
  assert.equal(AL.beaconState({ navStat: 14, text: 'SART TEST', textAgeMs: MIN }), 'active', 'lo stato dichiarato vince');
  assert.equal(AL.beaconState({}), 'unknown');
  assert.equal(AL.beaconState(null), 'unknown');
  assert.equal(AL.beaconState({ name: 'TESTONE' }), 'unknown', 'parola intera');
});

test('punto 17: safetySeverity dei messaggi di sicurezza', () => {
  assert.equal(AL.safetySeverity(970247001, 'SART ACTIVE'), 'alarm');
  assert.equal(AL.safetySeverity(972123456, 'MOB ACTIVE'), 'alarm');
  assert.equal(AL.safetySeverity(247123450, 'MAYDAY MAYDAY'), 'alarm');
  assert.equal(AL.safetySeverity(247123450, 'epirb active north of here'), 'alarm');
  assert.equal(AL.safetySeverity(970247002, 'SART TEST'), 'test');
  assert.equal(AL.safetySeverity(2470001, 'NAVIGATIONAL WARNING: BUOY OFF STATION'), 'info');
  assert.equal(AL.safetySeverity(2470001, 'ACTIVE FIRING RANGE'), 'info', 'ACTIVE da solo conta solo per i radiofari');
  assert.equal(AL.safetySeverity(2470001, ''), 'info');
  assert.equal(AL.safetySeverity(2470001, null), 'info');
});

test('punto 17: encodeObjects / decodeObjects, ago e textAgo dal time della risposta, righe rotte scartate', () => {
  const list = [
    { kind: 'aton', mmsi: 992471001, lon: 12.3456789, lat: 45.4, ts: T - 2 * MIN, name: 'BOA PROVA', sub: 24, virtual: false, off: false },
    { kind: 'air', mmsi: 111247001, lon: 9, lat: 44, ts: T - 5000, alt: 1200, sog: 120, cog: 45 },
    { kind: 'beacon', mmsi: 970247001, lon: 12.35, lat: 45.425, ts: T - MIN, name: 'SART ACTIVE', sub: 'sart', state: 'active',
      text: 'SART ACTIVE', textTs: T - 3 * MIN },
  ];
  const body = AL.encodeObjects(list, { time: T, total: 5 });
  assert.equal(body.time, T);
  assert.equal(body.total, 5);
  assert.deepEqual(body.cols, AL.OBJ_COLS);
  assert.deepEqual(body.rows[0], ['aton', 992471001, 12.34568, 45.4, 2 * MIN, 'BOA PROVA', 24, false, false]);
  assert.deepEqual(body.rows[1], ['air', 111247001, 9, 44, 5000, null, null, null, null, 1200, 120, 45]);
  assert.equal(body.rows[2][AL.OBJ_COLS.indexOf('textAgo')], 3 * MIN);
  const d = AL.decodeObjects(JSON.parse(JSON.stringify({ ...body, rows: [...body.rows, 'x', ['zzz', 1, 2, 3], ['aton', 0, 1, 1],
    ['aton', 992000001, 'a', 1], null] })));
  assert.equal(d.time, T);
  assert.equal(d.total, 5);
  assert.equal(d.objects.length, 3);
  const [a, air, b] = d.objects;
  assert.deepEqual(a, { kind: 'aton', mmsi: 992471001, lon: 12.34568, lat: 45.4, ts: T - 2 * MIN, name: 'BOA PROVA', sub: 24,
    virtual: false, off: false });
  assert.equal(air.alt, 1200);
  assert.equal(air.name, undefined);
  assert.equal(b.state, 'active');
  assert.equal(b.textTs, T - 3 * MIN);
  for (const bad of [null, [], 'x', {}, { time: 'a', rows: [] }, { time: T, rows: 'no' }]) assert.equal(AL.decodeObjects(bad), null);
  assert.deepEqual(AL.encodeObjects([], { time: T }).rows, []);
  assert.equal(AL.encodeObjects([], { time: T }).total, 0);
});

test('punto 17: objectWords per il popup (tipo, virtuale, fuori posizione, quota, velocità, MMSI, stato, messaggio)', () => {
  const now = T;
  const lines = o => Object.fromEntries(AL.objectWords(o, now));
  const a = lines({ kind: 'aton', mmsi: 992471001, ts: T - 2 * MIN, sub: 24, virtual: true, off: true, name: 'BOA PROVA' });
  assert.equal(a.Tipo, 'Boa laterale di sinistra');
  assert.equal(a.Virtuale, 'sì (segnalamento solo elettronico, in mare non c\'è)');
  assert.equal(a['Fuori posizione'], 'sì');
  assert.equal(a.MMSI, '992471001');
  assert.equal(a['Ultimo segnale'], '2 min fa');
  const air = lines({ kind: 'air', mmsi: 111247001, ts: T - 5000, alt: 1200, sog: 120.5, cog: 45 });
  assert.equal(air.Tipo, 'Aereo o elicottero di soccorso (SAR)');
  assert.equal(air.Quota, '1.200 m');
  assert.equal(air.Velocità, '120,5 kn · rotta 45°');
  assert.equal(air['Ultimo segnale'], 'adesso');
  assert.equal(lines({ kind: 'air', mmsi: 111247001, ts: T, alt: 4094 }).Quota, '4.094 m o più');
  assert.equal(lines({ kind: 'air', mmsi: 111247001, ts: T }).Quota, 'n.d.');
  const b = lines({ kind: 'beacon', mmsi: 970247001, ts: T - MIN, sub: 'sart', state: 'active', text: 'SART ACTIVE', textTs: T - 3 * MIN });
  assert.equal(b.Tipo, 'Trasponditore di soccorso (AIS-SART)');
  assert.equal(b.Stato, 'ATTIVO: possibile persona o mezzo in pericolo');
  assert.equal(b.Messaggio, '«SART ACTIVE» (3 min fa)');
  assert.equal(lines({ kind: 'beacon', mmsi: 970247002, ts: T, sub: 'sart', state: 'test' }).Stato, 'in prova');
  assert.equal(lines({ kind: 'beacon', mmsi: 970247003, ts: T, sub: 'sart', state: 'unknown' }).Stato,
    'stato non dichiarato: trattato come attivo');
  const base = lines({ kind: 'base', mmsi: 2470001, ts: T - 10000 });
  assert.equal(base.Tipo, 'Stazione base AIS a terra');
  assert.equal(base.MMSI, '002470001', 'MMSI a 9 cifre');
  assert.deepEqual(AL.objectWords(null, now), []);
});

test('punto 17: encodeLocations / decodeLocations con alarms; senza, corpo identico a prima', () => {
  const fc = { filter: '', total: 0, features: [] };
  const plain = AL.encodeLocations(fc, { time: T, boot: 'b' });
  assert.deepEqual(AL.encodeLocations(fc, { time: T, boot: 'b', alarms: [] }), plain, 'alarms vuoto = nessun campo');
  assert.equal('alarms' in plain, false);
  const rows = [[970247001, 12.35, 45.425, MIN, 'sart', 'active', 'SART ACTIVE'], [974000001, 13, 45, 2 * MIN, 'epirb', 'unknown']];
  const body = AL.encodeLocations(fc, { time: T, boot: 'b', alarms: rows });
  assert.deepEqual(body.alarms, rows);
  const many = Array.from({ length: 30 }, (_, i) => [970000001 + i, 10, 40, 0, 'sart', 'active']);
  assert.equal(AL.encodeLocations(fc, { time: T, alarms: many }).alarms.length, 20, 'al più 20');
  const d = AL.decodeLocations(JSON.parse(JSON.stringify({ ...body, alarms: [...rows, ['x'], [970000009, 'a', 1, 0, 'sart', 'active'],
    [970000010, 10, 40, 0, 'sart', 'test'], [970000011, 10, 40, 0, 'boh', 'active']] })));
  assert.deepEqual(d.alarms, [
    { mmsi: 970247001, lon: 12.35, lat: 45.425, ts: T - MIN, sub: 'sart', state: 'active', name: 'SART ACTIVE' },
    { mmsi: 974000001, lon: 13, lat: 45, ts: T - 2 * MIN, sub: 'epirb', state: 'unknown', name: null },
  ], 'solo righe valide, stato active o unknown');
  assert.deepEqual(AL.decodeLocations(plain).alarms, []);
  assert.deepEqual(AL.decodeLocations({ type: 'FeatureCollection', features: [] }).alarms, [], 'GeoJSON: nessun allarme');
});

test('punto 17: alarmText senza secondi, uno o più radiofari, stato non dichiarato', () => {
  assert.equal(AL.alarmText({ n: 1, ago: 3 * MIN + 20000, sub: 'sart', state: 'active' }),
    '⚠ Radiofaro di emergenza attivo (AIS-SART) qui vicino: ultimo segnale 3 min fa.');
  assert.equal(AL.alarmText({ n: 1, ago: 20000, sub: 'epirb', state: 'active' }),
    '⚠ Radiofaro di emergenza attivo (EPIRB) qui vicino: ultimo segnale adesso.');
  assert.equal(AL.alarmText({ n: 1, ago: 5 * MIN, sub: 'mob', state: 'unknown' }),
    '⚠ Radiofaro di emergenza (uomo a mare, MOB) qui vicino, stato non dichiarato: ultimo segnale 5 min fa.');
  assert.equal(AL.alarmText({ n: 3, ago: 2 * MIN, sub: 'sart', state: 'active' }),
    '⚠ 3 radiofari di emergenza qui vicino: il più recente 2 min fa.');
  assert.equal(AL.alarmText(null), null);
  assert.equal(AL.alarmText({ n: 0 }), null);
});

test('punto 17: noticeState con alarms: tipo alarm per primo, anche prima di offline; senza alarms nulla cambia', () => {
  const base = { online: true, worldFailed: false, balticFailed: false, inView: 5, loaded: true, zoom: 8, lastDataAt: T };
  const alarms = { n: 1, ago: MIN, sub: 'sart', state: 'active' };
  const n = AL.noticeState({ ...base, alarms });
  assert.equal(n.kind, 'alarm');
  assert.equal(n.text, AL.alarmText(alarms));
  // revisione 9: [Ho capito] toglie l'avviso (per MMSI, per la sessione); la X rossa resta sulla mappa
  assert.deepEqual(n.actions, [{ key: 'show-alarm', label: 'Mostra' }, { key: 'dismiss-alarm', label: 'Ho capito' }]);
  assert.equal(AL.noticeState({ ...base, online: false, worldFailed: true, alarms }).kind, 'alarm');
  assert.equal(AL.noticeState(base), null);
  assert.equal(AL.noticeState({ ...base, alarms: null }), null);
  assert.equal(AL.noticeState({ ...base, alarms: { n: 0 } }), null);
  assert.equal(AL.noticeState({ ...base, online: false, worldFailed: true }).kind, 'offline');
});

test('punto 17: OBJ_COLORS ≥ 3:1 sul fondo scuro e sulla mappa invertita', () => {
  const backgrounds = { 'senza tile': rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')), mare: tileFilter(rgb('#aad3df')),
    bosco: tileFilter(rgb('#add19e')), residenziale: tileFilter(rgb('#e0dfdf')) };
  for (const [k, c] of Object.entries(AL.OBJ_COLORS)) {
    if (k === 'outline') continue;
    for (const [name, bg] of Object.entries(backgrounds)) assert.ok(ratio(rgb(c), bg) >= 3, `${k} ${c} su ${name}: ${ratio(rgb(c), bg).toFixed(2)}`);
  }
  assert.equal(AL.OBJ_COLORS.outline, '#0b1118');
});

// --- Punto 19: copertura -----------------------------------------------------------------------------------------------
test('punto 19: COV come nel piano', () => {
  assert.equal(AL.COV.step, 0.25);
  assert.equal(AL.COV.hours, 24);
  assert.equal(AL.COV.lowH, 20);
  assert.equal(AL.COV.colors.length, 4);
});

test('punto 19: cellId / cellOrigin andata e ritorno, anche ai bordi (−90, 89,999, −180, 179,999, 90, 180)', () => {
  assert.equal(AL.cellId(-90, -180), 0);
  assert.deepEqual(AL.cellOrigin(0), { lat: -90, lon: -180 });
  assert.equal(AL.cellId(-89.9, -179.9), 0);
  assert.equal(AL.cellId(-90, -179.75), 1);
  assert.equal(AL.cellId(-89.75, -180), 1440);
  const last = AL.cellId(89.999, 179.999);
  assert.equal(last, 720 * 1440 - 1);
  assert.deepEqual(AL.cellOrigin(last), { lat: 89.75, lon: 179.75 });
  assert.equal(AL.cellId(90, 0), AL.cellId(89.9, 0), 'il polo nord nell\'ultima riga');
  assert.equal(AL.cellId(45, 180), AL.cellId(45, -180), '180 = −180');
  for (const [lat, lon] of [[45.43, 12.33], [-33.9, 151.2], [0, 0], [-0.1, -0.1], [10, 179.9], [10, -179.9]]) {
    const o = AL.cellOrigin(AL.cellId(lat, lon));
    assert.ok(o.lat <= lat && lat < o.lat + 0.25 && o.lon <= lon && lon < o.lon + 0.25, `${lat},${lon} → ${JSON.stringify(o)}`);
  }
  for (const bad of [[NaN, 0], [0, NaN], [91, 0], [0, 181], ['1', 2]]) assert.equal(AL.cellId(...bad), null, String(bad));
});

test('punto 19: covStep dallo zoom (≤ 4 → 4°, 5-7 → 1°, ≥ 8 → 0,25°)', () => {
  assert.deepEqual([1, 4, 5, 7, 8, 12, 18].map(AL.covStep), [4, 4, 1, 1, 0.25, 0.25, 0.25]);
});

test('punto 19: covLevel ai confini, riportato all\'area di una cella da 0,25° per i passi 1 e 4', () => {
  assert.deepEqual([0, 9, 10, 99, 100, 1000, 1001].map(n => AL.covLevel(n, 0.25)), [0, 0, 1, 1, 2, 2, 3]);
  assert.equal(AL.covLevel(159, 1), 0, '16 celle: 9,9 per cella');
  assert.equal(AL.covLevel(160, 1), 1);
  assert.equal(AL.covLevel(256 * 100, 4), 2, '256 celle');
  assert.equal(AL.covLevel(256 * 1001, 4), 3);
  assert.equal(AL.covLevel(NaN, 1), 0);
});

test('punto 19: decodeCoverage con righe e stazioni, righe rotte scartate', () => {
  const T = 1_800_000_000_000;
  const d = AL.decodeCoverage({ time: T, step: 1, hour: 500000, cols: ['lon', 'lat', 'n', 'h'],
    rows: [[12, 45, 300, 10], ['x'], [12, 'a', 1, 1], [13, 45, 5]], stations: [[2470001, 8.92, 44.41, 3000], [0, 1, 1, 1], 'x'] });
  assert.equal(d.step, 1);
  assert.deepEqual(d.cells, [{ lon: 12, lat: 45, n: 300, h: 10 }, { lon: 13, lat: 45, n: 5, h: 0 }]);
  assert.deepEqual(d.stations, [{ kind: 'base', mmsi: 2470001, lon: 8.92, lat: 44.41, ts: T - 3000 }]);
  for (const bad of [null, [], {}, { time: T, step: 3, rows: [] }, { time: T, step: 1, rows: 'x' }]) assert.equal(AL.decodeCoverage(bad), null);
});

test('punto 19: lowSignal (zoom ≥ 7, meno di 20 messaggi nell\'ultima ora, meno di 10 navi, giro finito)', () => {
  const base = { cov: { h: 19, n: 400 }, zoom: 8, inView: 2, loaded: true };
  assert.equal(AL.lowSignal(base), true);
  assert.equal(AL.lowSignal({ ...base, zoom: 6 }), false);
  assert.equal(AL.lowSignal({ ...base, cov: { h: 20, n: 400 } }), false);
  assert.equal(AL.lowSignal({ ...base, inView: 10 }), false);
  assert.equal(AL.lowSignal({ ...base, loaded: false }), false);
  assert.equal(AL.lowSignal({ ...base, cov: null }), false, 'server vecchio: niente cov');
  assert.equal(AL.lowSignal({ ...base, cov: { h: null, n: 0 } }), false, 'prima ora dopo un riavvio: h non noto');
  assert.equal(AL.lowSignal(null), false);
});

test('punto 19: encodeLocations / decodeLocations con cov; senza, corpo identico a prima', () => {
  const T = 1_800_000_000_000, fc = { filter: '', total: 0, features: [] };
  const plain = AL.encodeLocations(fc, { time: T, boot: 'b' });
  assert.equal('cov' in plain, false);
  const body = AL.encodeLocations(fc, { time: T, boot: 'b', cov: { h: 3, n: 80 } });
  assert.deepEqual(body.cov, { h: 3, n: 80 });
  assert.deepEqual(AL.decodeLocations(body).cov, { h: 3, n: 80 });
  assert.deepEqual(AL.decodeLocations({ ...body, cov: { h: null, n: 5 } }).cov, { h: null, n: 5 });
  assert.equal(AL.decodeLocations(plain).cov, null);
  assert.equal(AL.decodeLocations({ ...body, cov: { h: 'x', n: 1 } }).cov, null);
  assert.equal(AL.decodeLocations({ type: 'FeatureCollection', features: [] }).cov, null);
});

test('punto 19: noticeState «pochi segnali» ultimo, dopo empty-filters, con [Mostra la copertura] [Ho capito]', () => {
  const base = { online: true, worldFailed: false, balticFailed: false, inView: 2, loaded: true, zoom: 8, lastDataAt: 1 };
  const n = AL.noticeState({ ...base, lowSignal: true });
  assert.equal(n.kind, 'low-signal');
  assert.equal(n.text, 'Qui BoatRadar riceve pochi segnali: navi assenti o posizioni vecchie.');
  assert.deepEqual(n.actions, [{ key: 'coverage', label: 'Mostra la copertura' }, { key: 'dismiss-signal', label: 'Ho capito' }]);
  assert.equal(AL.noticeState({ ...base, inView: 0, filtersOn: true, lowSignal: true }).kind, 'empty-filters');
  assert.equal(AL.noticeState({ ...base, inView: 0, lowSignal: true }).kind, 'empty');
  assert.equal(AL.noticeState({ ...base, worldFailed: true, lowSignal: true }).kind, 'world-down');
  assert.equal(AL.noticeState({ ...base, lowSignal: true, alarms: { n: 1, ago: 0, sub: 'sart', state: 'active' } }).kind, 'alarm');
  assert.equal(AL.noticeState({ ...base, lowSignal: false }), null);
});

test('punto 19: COV.colors a luminosità crescente, il più chiaro ≥ 3:1 sul fondo e sulla mappa invertita', () => {
  const { lum } = require('./colori');
  const l = AL.COV.colors.map(c => lum(rgb(c)));
  for (let i = 1; i < l.length; i++) assert.ok(l[i] > l[i - 1], `gradino ${i}`);
  const top = rgb(AL.COV.colors[3]);
  for (const bg of [rgb('#0b1118'), tileFilter(rgb('#f2efe9')), tileFilter(rgb('#aad3df')), tileFilter(rgb('#add19e')), tileFilter(rgb('#e0dfdf'))])
    assert.ok(ratio(top, bg) >= 3, ratio(top, bg).toFixed(2));
});
