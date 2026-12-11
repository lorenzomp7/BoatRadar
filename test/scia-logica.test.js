// Lotto A (media-3, punti 20, 65): scia della nave scelta, funzioni pure di public/ais-logic.js.
// Punto 20: campionamento dei report (sampleStep, regole di FixSampler di AIS-catcher) e unione delle righe (mergeTrack);
// colori per velocità (speedColor) e testo della riga «Scia» (trailWords). Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { rgb, ratio, tileFilter, lum } = require('./colori');

const KN = 0.514444, R = 6371008.8, DEG = Math.PI / 180;
// punto a dx metri verso est e dy verso nord da (44, 9)
const at = (dx, dy) => ({ lat: 44 + dy / R / DEG, lon: 9 + dx / (R * Math.cos(44 * DEG)) / DEG });
// esegue una sequenza di report e restituisce i fix conservati
function run(reports, opts) {
  let st = null;
  const kept = [];
  for (const r of reports) { const out = AL.sampleStep(st, r, opts); st = out.st; kept.push(...out.keep); }
  return kept;
}
const distM = (a, b) => Math.hypot((b.lon - a.lon) * DEG * R * Math.cos(44 * DEG), (b.lat - a.lat) * DEG * R);

test('punto 20: SAMPLER e idleBand (ormeggiata 50 m, all\'ancora 200 m, altrimenti 100 m)', () => {
  assert.equal(AL.SAMPLER.minGapMs, 30000);
  assert.equal(AL.SAMPLER.movingMs, 600000);
  assert.equal(AL.SAMPLER.stillMs, 21600000);
  assert.equal(AL.SAMPLER.sogDeltaKn, 2);
  assert.equal(AL.SAMPLER.turnM, 50);
  assert.equal(AL.idleBand(5), 50);
  assert.equal(AL.idleBand(1), 200);
  for (const s of [0, 6, 15, undefined, null]) assert.equal(AL.idleBand(s), 100, String(s));
});

test('punto 20: crossTrackM, distanza dal segmento (anche oltre gli estremi)', () => {
  const a = at(0, 0), b = at(1000, 0);
  assert.ok(Math.abs(AL.crossTrackM(a, b, at(500, 60)) - 60) < 0.5);
  assert.ok(Math.abs(AL.crossTrackM(a, b, at(1300, 0)) - 300) < 0.5, 'oltre b: distanza da b');
  assert.ok(Math.abs(AL.crossTrackM(a, a, at(30, 40)) - 50) < 0.5, 'segmento nullo: distanza dal punto');
});

test('punto 20: rotta dritta a 10 kn per 20 min, un report ogni 10 s → al più 3 fix (il primo e uno ogni 10 min)', () => {
  const v = 10 * KN, reports = [];
  for (let s = 0; s <= 1200; s += 10) reports.push({ t: s * 1000, ...at(v * s, 0), sog: 10, cog: 90, navStat: 0 });
  const kept = run(reports);
  assert.ok(kept.length <= 3, `${kept.length} fix`);
  assert.equal(kept[0].t, 0, 'primo report sempre');
});

// revisione del lotto A, 1: con report fitti (classe A in accostata ogni 2 s) lo scostamento del solo report precedente
// resta sotto i 50 m e la svolta si perdeva; il candidato è il report più lontano dalla linea ultimo conservato → attuale
for (const step of [10, 5, 2]) {
  test(`punto 20: accostata di 90° dopo 5 min, report ogni ${step} s → un fix entro 100 m dal punto di svolta`, () => {
    const v = 10 * KN, reports = [];
    for (let s = 0; s <= 600; s += step) {
      const p = s <= 300 ? at(v * s, 0) : at(v * 300, v * (s - 300));
      reports.push({ t: s * 1000, ...p, sog: 10, cog: s <= 300 ? 90 : 0, navStat: 0 });
    }
    const turn = at(v * 300, 0), kept = run(reports);
    assert.ok(kept.some(f => distM(f, turn) <= 100), JSON.stringify(kept.map(f => f.t)));
    // la scia non taglia l'angolo: ogni report entro 60 m dalla spezzata dei fix conservati (più l'ultimo report)
    const line = [...kept, reports[reports.length - 1]];
    for (const r of reports) {
      const d = Math.min(...line.slice(1).map((b, i) => AL.crossTrackM(line[i], b, r)));
      assert.ok(d <= 60, `report a ${r.t / 1000} s a ${d.toFixed(0)} m dalla scia`);
    }
  });
}

test('punto 20: rotta dritta con report ogni 2 s e scostamenti di 20 m → nessun fix di accostata', () => {
  const v = 10 * KN, reports = [];
  for (let s = 0; s <= 590; s += 2) reports.push({ t: s * 1000, ...at(v * s, (s % 6 === 0 ? 20 : -20)), sog: 10, cog: 90, navStat: 0 });
  assert.equal(run(reports).length, 1);
});

test('punto 20: all\'ancora derive fino a 190 m per 5 h → nessun fix nuovo; a 210 m uno; dopo 6 h uno', () => {
  const base = { sog: 0, cog: null, navStat: 1 };
  // un report al minuto per 5 h, sempre entro 190 m dal primo
  const inside = [{ t: 0, ...at(0, 0), ...base }];
  for (let i = 1; i <= 300; i++) inside.push({ t: i * 60e3, ...at(190 * Math.sin(i), 0), ...base });
  assert.equal(run(inside).length, 1, 'derive dentro la banda: solo il primo');
  const out = [...inside, { t: 5 * 3600e3 + 60e3, ...at(210, 0), ...base }];
  assert.equal(run(out).length, 2, 'oltre 200 m: uno');
  const late = [...inside, { t: 6 * 3600e3, ...at(10, 0), ...base }];
  assert.equal(run(late).length, 2, 'dopo 6 h: uno');
});

test('punto 20: ormeggiata a 60 m → un fix (banda 50 m); a 40 m nessuno', () => {
  const base = { sog: 0, navStat: 5 };
  assert.equal(run([{ t: 0, ...at(0, 0), ...base }, { t: 120000, ...at(60, 0), ...base }]).length, 2);
  assert.equal(run([{ t: 0, ...at(0, 0), ...base }, { t: 120000, ...at(40, 0), ...base }]).length, 1);
});

test('punto 20: mai due fix a meno di 30 s, anche con accostate continue e report ogni 5 s', () => {
  const reports = [];
  let x = 0, y = 0;
  for (let s = 0; s <= 1800; s += 5) {
    const h = s * 7 * DEG;   // gira di 35° ogni 5 s
    x += Math.sin(h) * 15 * KN * 5; y += Math.cos(h) * 15 * KN * 5;
    reports.push({ t: s * 1000, ...at(x, y), sog: s % 60 < 30 ? 15 : 8, cog: (s * 7) % 360, navStat: 0 });
  }
  const kept = run(reports);
  assert.ok(kept.length > 3);
  for (let i = 1; i < kept.length; i++) assert.ok(kept[i].t - kept[i - 1].t >= 30000, `fix ${i}: ${kept[i].t - kept[i - 1].t} ms`);
});

test('punto 20: cambio di velocità di 2 kn → fix (dopo 30 s); di 1,9 kn no', () => {
  const r = (t, sog) => ({ t, ...at(t / 1000 * sog * KN, 0), sog, cog: 90, navStat: 0 });
  assert.equal(run([r(0, 10), r(40000, 12)]).length, 2);
  assert.equal(run([r(0, 10), r(40000, 11.9)]).length, 1);
  assert.equal(run([r(0, 10), r(20000, 12)]).length, 1, 'meno di 30 s: no');
});

test('punto 20: t non valido o posizione non finita = report ignorato, mai eccezioni', () => {
  const ok = { t: 0, ...at(0, 0), sog: 10, cog: 90, navStat: 0 };
  for (const bad of [{ ...ok, t: NaN }, { ...ok, t: 'x' }, { ...ok, t: undefined }, { ...ok, lat: NaN }, { ...ok, lon: Infinity }, null, 'x']) {
    const out = AL.sampleStep(null, bad);
    assert.deepEqual(out.keep, [], JSON.stringify(bad));
    assert.equal(out.st, null);
  }
  const st = AL.sampleStep(null, ok).st;
  assert.deepEqual(AL.sampleStep(st, { ...ok, t: NaN }).st, st, 'stato invariato');
  assert.deepEqual(AL.sampleStep(st, { ...ok, t: -5000, ...at(500, 0) }).keep, [], 'ora all\'indietro: ignorato');
});

test('punto 20: mergeTrack unisce per t crescente senza doppioni (stesso t → quello di b)', () => {
  const a = [[1000, 9, 44, 1, 2], [2000, 9.1, 44, 1, 2], [3000, 9.2, 44, 1, 2]];
  const b = [[3000, 9.25, 44, 1, 2], [4000, 9.3, 44, 1, 2]];
  assert.deepEqual(AL.mergeTrack(a, b).map(r => r[0]), [1000, 2000, 3000, 4000]);
  assert.equal(AL.mergeTrack(a, b)[2][1], 9.25);
  assert.deepEqual(AL.mergeTrack([], b), b);
  assert.deepEqual(AL.mergeTrack(a, null), a);
  assert.deepEqual(AL.mergeTrack([[2000], [1000]], [[1500]]).map(r => r[0]), [1000, 1500, 2000], 'ordinate anche se a non lo è');
});

test('punto 20: speedColor ai confini e n.d.', () => {
  const C = AL.SPEED_COLORS;
  assert.equal(AL.speedColor(0), C[0].color);
  assert.equal(AL.speedColor(0.99), '#6886e0');
  assert.equal(AL.speedColor(1), '#4f9fc8');
  assert.equal(AL.speedColor(4.99), '#4f9fc8');
  assert.equal(AL.speedColor(5), '#3fbfa6');
  assert.equal(AL.speedColor(10), '#7fd77a');
  assert.equal(AL.speedColor(15), '#c9e35a');
  assert.equal(AL.speedColor(20), '#c9e35a');
  assert.equal(AL.speedColor(20.01), '#fff3a0');
  for (const x of [102.3, null, undefined, -1, NaN, '5']) assert.equal(AL.speedColor(x), '#868b93', String(x));
});

test('punto 20: colori della scia ≥ 3:1 sul fondo e sulla mappa invertita, luminosità strettamente crescente', () => {
  const backgrounds = { 'senza tile': rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')), mare: tileFilter(rgb('#aad3df')),
    bosco: tileFilter(rgb('#add19e')), residenziale: tileFilter(rgb('#e0dfdf')) };
  const colors = [...AL.SPEED_COLORS.map(c => c.color), AL.SPEED_ND];
  for (const c of colors) for (const [name, bg] of Object.entries(backgrounds)) {
    assert.ok(ratio(rgb(c), bg) >= 3, `${c} su ${name}: ${ratio(rgb(c), bg).toFixed(2)}`);
  }
  assert.ok(ratio(rgb(AL.SPEED_COLORS[0].color), rgb('#0b1118')) >= 4.5);
  const l = AL.SPEED_COLORS.map(c => lum(rgb(c.color)));
  for (let i = 1; i < l.length; i++) assert.ok(l[i] > l[i - 1], `luminosità ${i}`);
});

test('punto 20: trailWords, «N punti nelle ultime H h»', () => {
  const now = 10 * 3600e3;
  assert.equal(AL.trailWords([], now), 'nessun punto registrato');
  assert.equal(AL.trailWords(null, now), 'nessun punto registrato');
  assert.equal(AL.trailWords([[now - 9 * 3600e3 + 60e3], [now - 3600e3]], now), '2 punti nelle ultime 9 h · 1 buco');
  assert.equal(AL.trailWords([[now - 20 * 60e3]], now), '1 punto negli ultimi 20 min');
});

// --- Punto 65: frecce diradate, buchi, antimeridiano ------------------------------------------------------------------
const row = (t, lon, lat, sog = 10, cog = 90) => [t, lon, lat, sog, cog];

test('punto 65: arrowIntervalMs, 4 giorni a zoom 0, ~5,4 h a zoom 5, 1 min da zoom 15', () => {
  assert.equal(AL.arrowIntervalMs(0), 5760 * 60000);
  assert.ok(Math.abs(AL.arrowIntervalMs(5) / 3600e3 - 5.4) < 0.1, String(AL.arrowIntervalMs(5) / 3600e3));
  assert.equal(AL.arrowIntervalMs(15), 60000);
  assert.equal(AL.arrowIntervalMs(18), 60000);
  for (let z = 1; z <= 15; z++) assert.ok(AL.arrowIntervalMs(z) < AL.arrowIntervalMs(z - 1));
});

test('punto 65: thinTrack, 100 punti in 1 h → 1 freccia a zoom 5, una al minuto a zoom 15', () => {
  const pts = Array.from({ length: 100 }, (_, i) => row(i * 36000, 9 + i * 0.001, 44));
  assert.equal(AL.thinTrack(pts, 5).length, 1);
  const a = AL.thinTrack(pts, 15);
  assert.ok(a.length >= 45 && a.length <= 61, `${a.length} frecce`);
  for (let i = 1; i < a.length; i++) assert.ok(pts[a[i].i][0] - pts[a[i - 1].i][0] >= 60000);
  assert.deepEqual(Object.keys(a[0]).sort(), ['dir', 'i', 'lat', 'lon']);
  assert.equal(a[0].lat, 44);
});

test('punto 65: dir in 0-63 dalla rotta; rotta 360 o n.d. → direzione verso il punto dopo (o dal precedente)', () => {
  const t = AL.thinTrack([row(0, 9, 44, 10, 90)], 15);
  assert.equal(t[0].dir, 16, 'est = 90° = 16/64');
  assert.equal(AL.thinTrack([row(0, 9, 44, 10, 359.9)], 15)[0].dir, 0, 'arrotondata a 64 passi: 359,9° → 0');
  const north = AL.thinTrack([row(0, 9, 44, 10, 360), row(600000, 9, 44.1, 10, 360)], 15);
  assert.equal(north[0].dir, 0, 'verso nord');
  assert.equal(north[1].dir, 0, 'l\'ultimo dal precedente');
  const west = AL.thinTrack([row(0, 9, 44, null, null), row(600000, 8.9, 44, null, null)], 15);
  assert.equal(west[0].dir, 48);
  for (const x of [...north, ...west]) assert.ok(Number.isInteger(x.dir) && x.dir >= 0 && x.dir < 64);
  assert.deepEqual(AL.thinTrack([row(0, 9, 44, null, null)], 15), [], 'un punto senza rotta: nessuna freccia');
  assert.deepEqual(AL.thinTrack(null, 15), []);
});

test('punto 65: segmentStyle, tratteggio oltre 2 h; colore per velocità', () => {
  assert.equal(AL.segmentStyle(3 * 3600e3, 10).dashed, true);
  assert.equal(AL.segmentStyle(2 * 3600e3 - 60000, 10).dashed, false, '1 h 59 min no');
  assert.equal(AL.segmentStyle(2 * 3600e3, 10).dashed, false, '2 h esatte no');
  assert.equal(AL.segmentStyle(60000, 12).color, AL.speedColor(12));
  assert.equal(AL.segmentStyle(60000, null).color, AL.SPEED_ND);
});

test('punto 65: splitAntimeridian, 179° → −179° due linee finite a ±180 con la latitudine interpolata', () => {
  const segs = AL.splitAntimeridian([row(0, 179, 10), row(60000, -179, 12)]);
  assert.equal(segs.length, 2);
  const a = segs[0], b = segs[1];
  assert.equal(a[a.length - 1][1], 180);
  assert.equal(b[0][1], -180);
  assert.ok(Math.abs(a[a.length - 1][2] - 11) < 1e-9 && Math.abs(b[0][2] - 11) < 1e-9, 'a metà strada, latitudine 11');
  assert.equal(a[a.length - 1][0], 30000, 'ora interpolata');
  const back = AL.splitAntimeridian([row(0, -179.5, 0), row(1, 179.5, 2)]);
  assert.equal(back.length, 2);
  assert.equal(back[0][back[0].length - 1][1], -180);
  assert.equal(back[1][0][1], 180);
  assert.equal(AL.splitAntimeridian([row(0, 170, 0), row(1, 179, 0), row(2, 175, 0)]).length, 1, '170 → 179 → 175: una linea');
  assert.deepEqual(AL.splitAntimeridian([]), []);
  assert.equal(AL.splitAntimeridian([row(0, 179, 0), row(1, -179, 0), row(2, 179, 0)]).length, 3, 'avanti e indietro');
});

test('punto 65: trailWords conta i buchi (oltre 2 h fra due punti)', () => {
  const now = 10 * 3600e3;
  const rows = [[now - 9 * 3600e3], [now - 6 * 3600e3], [now - 5.5 * 3600e3], [now - 3600e3]];
  assert.equal(AL.trailWords(rows, now), '4 punti nelle ultime 9 h · 2 buchi');
  assert.equal(AL.trailWords(rows.slice(0, 3), now), '3 punti nelle ultime 9 h · 1 buco');
});

test('Piano 88.4: trailExtWords, coda della riga «Scia» per la parte di Open Waters', () => {
  const fmt = t => `@${t}`, C = 'Open Waters AIS (https://openwaters.io/ais/). AISHub (https://www.aishub.net)';
  assert.equal(AL.trailExtWords({ state: 'ok', rows: 6, until: 1000, local: 3, credits: [C] }, fmt), ` · fino alle @1000 da ${C}`);
  assert.equal(AL.trailExtWords({ state: 'ok', rows: 6, until: 1000, local: 0, credits: [C] }, fmt), ` · da ${C}`, 'senza scia locale');
  assert.equal(AL.trailExtWords({ state: 'ok', rows: 2, until: 5, local: 1, credits: [] }, fmt), ' · fino alle @5 da Open Waters AIS');
  assert.equal(AL.trailExtWords({ state: 'ok', rows: 2, until: 5, local: 1, credits: ['a', ' ', 'b', 'c', 'd', 7] }, fmt),
    ' · fino alle @5 da a; b; c', 'al più 3 testi, vuoti e non stringhe saltati');
  assert.equal(AL.trailExtWords({ state: 'pending', rows: 0 }, fmt), ' · scia precedente in arrivo da Open Waters AIS…');
  for (const state of ['none', 'error', 'limited', 'off']) assert.equal(AL.trailExtWords({ state, rows: 0, local: 1 }, fmt), '', state);
  assert.equal(AL.trailExtWords({ state: 'ok', rows: 0, until: null, local: 1 }, fmt), '', 'ok senza righe di Open Waters');
  assert.equal(AL.trailExtWords(null, fmt), '');
  assert.equal(AL.trailExtWords('x', fmt), '');
  assert.match(AL.trailExtWords({ state: 'ok', rows: 1, until: Date.parse('2026-12-10T08:05:00Z'), local: 1 }), /^ · fino alle \d\d:\d\d da Open Waters AIS$/);
});

test('Piano 88.4 (QA 7): trailExtWords accorcia i testi di attribuzione oltre TRAIL_CREDIT_MAX caratteri', () => {
  const fmt = t => `@${t}`, long = ['A'.repeat(160), 'B'.repeat(160), 'C'.repeat(160)];
  const out = AL.trailExtWords({ state: 'ok', rows: 2, until: 5, local: 1, credits: long }, fmt);
  const who = out.replace(' · fino alle @5 da ', '');
  assert.equal(AL.TRAIL_CREDIT_MAX, 120);
  assert.equal(who.length, AL.TRAIL_CREDIT_MAX);
  assert.ok(who.endsWith('…') && who.startsWith('A'.repeat(119)));
  const C = 'Open Waters AIS (https://openwaters.io/ais/). AISHub (https://www.aishub.net)';
  assert.equal(AL.trailExtWords({ state: 'ok', rows: 2, until: 5, local: 1, credits: [C] }, fmt), ` · fino alle @5 da ${C}`, 'sotto il tetto: intero');
});
