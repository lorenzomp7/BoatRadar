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

test('punto 20: accostata di 90° dopo 5 min → un fix entro 100 m dal punto di svolta', () => {
  const v = 10 * KN, reports = [];
  for (let s = 0; s <= 600; s += 10) {
    const p = s <= 300 ? at(v * s, 0) : at(v * 300, v * (s - 300));
    reports.push({ t: s * 1000, ...p, sog: 10, cog: s <= 300 ? 90 : 0, navStat: 0 });
  }
  const turn = at(v * 300, 0), kept = run(reports);
  assert.ok(kept.some(f => distM(f, turn) <= 100), JSON.stringify(kept.map(f => f.t)));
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
  assert.equal(AL.trailWords([[now - 9 * 3600e3 + 60e3], [now - 3600e3]], now), '2 punti nelle ultime 9 h');
  assert.equal(AL.trailWords([[now - 20 * 60e3]], now), '1 punto negli ultimi 20 min');
});
