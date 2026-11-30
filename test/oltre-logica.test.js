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
  assert.deepEqual(n.actions, [{ key: 'show-alarm', label: 'Mostra' }]);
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
