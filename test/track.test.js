// Lotto A (media-3, punto 20): scie in memoria sul server (track.js). Buffer circolare in un Int32Array per nave, 4 interi
// per fix, capacità che cresce 4 → 60, tetti di slot e di navi, conservazione 12 h. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TrackStore, packFix, unpackFix, CAPACITIES, T0_SEC, isShortTrack, joinTrack } = require('../track');

const ROOT = path.join(__dirname, '..');
const T = 1_764_000_000_000;   // 24 nov 2025, in ms
// campionamento che conserva ogni report (come TRACK_MIN_GAP_MS=0 e TRACK_MOVING_MS=0 sul server)
const ALL = { minGapMs: 0, movingMs: 0, stillMs: 0, sogDeltaKn: 2, turnM: 50, idleM: { moored: 0, anchor: 0, other: 0 } };
const fixAt = (i, extra = {}) => ({ t: T + i * 60000, lat: 44 + i * 0.001, lon: 9 + i * 0.001, sog: 10, cog: 45, navStat: 0, ...extra });

test('punto 20: packFix/unpackFix, secondi, 1e-5 gradi, velocità e rotta in un intero (n.d., negativi, ±180, ±90)', () => {
  const a = new Int32Array(4);
  for (const f of [{ t: T + 999, lat: 44.123456, lon: 9.654321, sog: 12.3, cog: 359.9 },
    { t: T, lat: -90, lon: -180, sog: 0, cog: 0 }, { t: T, lat: 90, lon: 180, sog: 102.2, cog: 180 },
    { t: T, lat: -33.5, lon: -70.25, sog: null, cog: null }, { t: T, lat: 1, lon: 1, sog: 102.3, cog: 360 },
    { t: T, lat: 1, lon: 1, sog: -1, cog: 511 }]) {
    packFix(f, a, 0);
    const u = unpackFix(a, 0);
    assert.equal(u.t, Math.floor(f.t / 1000) * 1000, 't in secondi');
    assert.ok(Math.abs(u.lat - f.lat) <= 5e-6 && Math.abs(u.lon - f.lon) <= 5e-6, JSON.stringify(u));
    const sogOk = typeof f.sog === 'number' && f.sog >= 0 && f.sog < 102.3, cogOk = typeof f.cog === 'number' && f.cog >= 0 && f.cog < 360;
    assert.equal(u.sog, sogOk ? Math.round(f.sog * 10) / 10 : null, 'sog ' + f.sog);
    assert.equal(u.cog, cogOk ? Math.round(f.cog * 10) / 10 : null, 'cog ' + f.cog);
  }
  assert.equal(T0_SEC, 1_700_000_000);
});

test('punto 20: capacità che cresce 4 → 8 → 16 → 32 → 60 e buffer circolare (61 fix → gli ultimi 60, in ordine)', () => {
  assert.deepEqual(CAPACITIES, [4, 8, 16, 32, 60]);
  const s = new TrackStore({ sampler: ALL });
  const caps = [];
  for (let i = 0; i < 61; i++) { s.add(1, fixAt(i)); caps.push(s.capacity(1)); }
  assert.deepEqual([...new Set(caps)], [4, 8, 16, 32, 60]);
  const rows = s.rows(1, -Infinity, T + 61 * 60000);
  assert.equal(rows.length, 60);
  assert.equal(rows[0][0], T + 60000, 'il primo è uscito');
  assert.equal(rows[59][0], T + 60 * 60000);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i][0] > rows[i - 1][0]);
  assert.deepEqual(rows[0].slice(1), [9.001, 44.001, 10, 45], '[t, lon, lat, sog, cog]');
  assert.deepEqual(s.rows(1, T + 58 * 60000, T + 61 * 60000).map(r => r[0]), [T + 59 * 60000, T + 60 * 60000], 'since: t > since');
  assert.deepEqual(s.rows(2), [], 'nave sconosciuta');
  const st = s.stats();
  assert.equal(st.ships, 1);
  assert.equal(st.fixes, 60);
  assert.equal(st.slots, 62, '60 fix + il report precedente + il candidato all\'accostata');
});

test('punto 20: campionamento vero (SAMPLER): report ogni 10 s in rotta dritta → pochi fix', () => {
  const s = new TrackStore();
  for (let i = 0; i <= 120; i++) s.add(5, { t: T + i * 10000, lat: 44, lon: 9 + i * 0.0007, sog: 10, cog: 90, navStat: 0 });
  assert.ok(s.rows(5, -Infinity, T + 1300e3).length <= 3);
});

test('punto 20: tetto di slot e di navi → escono le aggiornate meno di recente, evicted cresce, slots ≤ maxSlots', () => {
  const s = new TrackStore({ sampler: ALL, maxSlots: 30, maxShips: 100 });
  for (let m = 1; m <= 10; m++) s.add(m, fixAt(m));   // 10 navi da 6 slot (4 + precedente + candidato) = 60 > 30
  let st = s.stats();
  assert.ok(st.slots <= 30, `slots ${st.slots}`);
  assert.equal(st.ships, 5);
  assert.equal(st.evicted, 5);
  assert.deepEqual(s.rows(1), [], 'la prima nave è uscita');
  assert.equal(s.rows(10, -Infinity, T + 20 * 60000).length, 1);
  // una nave aggiornata (fix conservato) torna in fondo: esce la successiva
  s.add(7, fixAt(20));
  for (let m = 11; m <= 12; m++) s.add(m, fixAt(m));
  assert.ok(s.rows(7, -Infinity, T + 30 * 60000).length > 0, 'la 7, aggiornata, resta');
  assert.deepEqual(s.rows(6), []);
  assert.deepEqual(s.rows(8), []);
  assert.ok(s.rows(9, -Infinity, T + 30 * 60000).length > 0);
  const n = new TrackStore({ sampler: ALL, maxShips: 3 });
  for (let m = 1; m <= 5; m++) n.add(m, fixAt(m));
  st = n.stats();
  assert.equal(st.ships, 3);
  assert.equal(st.evicted, 2);
  assert.deepEqual(n.rows(2), []);
});

test('punto 20: conservazione 12 h: prune toglie le navi senza fix recenti, i fix vecchi spariscono a lettura e scrittura', () => {
  const s = new TrackStore({ sampler: ALL });
  s.add(1, fixAt(0)); s.add(2, fixAt(1)); s.add(2, fixAt(700));   // 2: un fix 11 h 40 min dopo
  const later = T + 13 * 3600e3;
  assert.deepEqual(s.rows(2, -Infinity, later).map(r => r[0]), [T + 700 * 60000], 'il fix di 13 h fa non si legge');
  s.prune(later);
  assert.deepEqual(s.rows(1, -Infinity, later), []);
  assert.equal(s.stats().ships, 1, 'via la nave 1, resta la 2');
  s.add(2, fixAt(800));
  assert.equal(s.stats().fixes, 2, 'scrivendo, il fix più vecchio di 12 h esce dal buffer');
  s.prune(T + 800 * 60000 + 12 * 3600e3 + 1);
  assert.equal(s.stats().ships, 0);
  assert.equal(s.stats().slots, 0);
});

test('punto 20: dati non validi ignorati, mai eccezioni', () => {
  const s = new TrackStore({ sampler: ALL });
  for (const f of [null, {}, { t: NaN, lat: 1, lon: 1 }, { t: T, lat: NaN, lon: 1 }, { t: T, lat: 1, lon: 'x' }]) s.add(1, f);
  assert.equal(s.stats().ships, 0);
  assert.deepEqual(s.rows('x'), []);
});

test('track.js è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render e controllato da node --check', () => {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('track.js'), 'Dockerfile COPY');
  const paths = f => [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(s => s.trim()));
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const all = paths(f);
    assert.ok(all.length > 0, `${f}: paths`);
    for (const list of all) assert.ok(list.includes('track.js'), `${f}: track.js in paths`);
  }
  assert.equal(paths('.github/workflows/browser.yml').length, 2, 'browser.yml: pull_request e push');
  assert.match(read('.github/workflows/test.yml'), /node --check track\.js/);
  assert.match(read('test/api-pagina.test.js'), /'track\.js'/);
  // Render Free (512 MB): tetti più bassi della VM
  const y = read('render.yaml');
  assert.match(y, /- key: TRACK_MAX_SLOTS\s+value: "600000"/);
  assert.match(y, /- key: TRACK_MAX_SHIPS\s+value: "20000"/);
  assert.match(y, /- key: GHOSTS_MAX\s+value: "30000"/);
  assert.match(y, /- key: TRACK_MAX_FIXES\s+value: "32"/);
});

test('revisione del lotto A, 6: maxFixes (TRACK_MAX_FIXES, Render 32) ferma la crescita del buffer', () => {
  const s = new TrackStore({ sampler: ALL, maxFixes: 32 });
  for (let i = 0; i < 40; i++) s.add(1, fixAt(i));
  assert.equal(s.capacity(1), 32);
  const rows = s.rows(1, -Infinity, T + 41 * 60000);
  assert.equal(rows.length, 32);
  assert.equal(rows[0][0], T + 8 * 60000, 'gli ultimi 32');
  assert.equal(s.stats().slots, 34);
  const small = new TrackStore({ sampler: ALL, maxFixes: 10 });
  for (let i = 0; i < 12; i++) small.add(1, fixAt(i));
  assert.equal(small.capacity(1), 10);
});

test('revisione del lotto A, 1: il candidato all\'accostata resta nel buffer fra un report e l\'altro', () => {
  const KN = 0.514444, R = 6371008.8, DEG = Math.PI / 180, v = 10 * KN;
  const at = (dx, dy) => ({ lat: 44 + dy / R / DEG, lon: 9 + dx / (R * Math.cos(44 * DEG)) / DEG });
  const s = new TrackStore();
  for (let t = 0; t <= 600; t += 2) {
    const p = t <= 300 ? at(v * t, 0) : at(v * 300, v * (t - 300));
    s.add(1, { t: T + t * 1000, ...p, sog: 10, cog: t <= 300 ? 90 : 0, navStat: 0 });
  }
  const turn = at(v * 300, 0);
  const rows = s.rows(1, -Infinity, T + 700e3);
  assert.ok(rows.some(r => Math.abs(r[2] - turn.lat) < 0.0005 && Math.abs(r[1] - turn.lon) < 0.001), JSON.stringify(rows));
});

// --- Piano 88.4: scia locale corta e unione con quella di Open Waters --------------------------------------------------
const H = 3600e3, row = (t, lon = 9) => [t, lon, 44, 10, 90];
test('Piano 88.4: isShortTrack, vuota, una riga, soglia di 6 h, nave ferma', () => {
  const now = T + 24 * H, o = { shortMs: 6 * H };
  assert.equal(isShortTrack([], now, o), true, 'vuota');
  assert.equal(isShortTrack(null, now, o), true);
  assert.equal(isShortTrack([row(now - 10 * H)], now, o), true, 'una sola riga');
  assert.equal(isShortTrack([row(now - 2 * H), row(now - H)], now, o), true, 'prima riga di 2 h fa');
  assert.equal(isShortTrack([row(now - 6 * H), row(now - H)], now, o), false, 'proprio 6 h: non corta');
  assert.equal(isShortTrack([row(now - 6 * H + 1), row(now - H)], now, o), true, 'appena dentro le 6 h: corta');
  assert.equal(isShortTrack([row(now - 7 * H), row(now - H)], now, o), false);
  assert.equal(isShortTrack([row(now - H)], now, { ...o, still: true }), false, 'ferma con una riga: mai corta');
  assert.equal(isShortTrack([], now, { ...o, still: true }), true, 'ferma senza righe: corta');
});

test('Piano 88.4: joinTrack, remote prima delle locali, taglio a local[0].t − 30 s, da from, ordine e doppioni', () => {
  const now = T + 24 * H, from = now - 12 * H;
  const local = [row(now - 2 * H, 9.5), row(now - H, 9.6)];
  // solo remoto (nessuna scia locale): tutte quelle da from, in ordine, doppioni per t → l'ultima
  const remote = [row(now - 3 * H, 9.3), row(now - 13 * H, 9.0), row(now - 5 * H, 9.1), row(now - 3 * H, 9.35), row(now - 4 * H, 9.2)];
  let j = joinTrack([], remote, { from });
  assert.deepEqual(j.rows.map(r => r[0]), [now - 5 * H, now - 4 * H, now - 3 * H], 'prima di from fuori, t crescente');
  assert.equal(j.rows[2][1], 9.35, 'stesso t: l\'ultima riga');
  assert.equal(j.remote, 3);
  assert.equal(j.until, now - 3 * H);
  // con la scia locale: remote solo fino a local[0].t − minGap, mai dentro l'intervallo locale
  const r2 = [...remote, row(now - 2 * H - 30_000, 9.4), row(now - 2 * H - 30_001, 9.45), row(now - 1.5 * H, 9.55), row(now - 2 * H, 9.5)];
  j = joinTrack(local, r2, { from });
  assert.deepEqual(j.rows.map(r => r[0]), [now - 5 * H, now - 4 * H, now - 3 * H, now - 2 * H - 30_001, now - 2 * H, now - H]);
  assert.equal(j.remote, 4);
  assert.equal(j.until, now - 2 * H - 30_001);
  assert.equal(new Set(j.rows.map(r => r[0])).size, j.rows.length, 'nessun t doppio');
  // niente remoto utile: le locali così come sono, until null
  j = joinTrack(local, [row(now - 30 * 60e3)], { from });
  assert.deepEqual(j, { rows: local, remote: 0, until: null });
  assert.deepEqual(joinTrack(local, null, { from }), { rows: local, remote: 0, until: null });
  assert.deepEqual(joinTrack([], [], { from }), { rows: [], remote: 0, until: null });
  // minGapMs diverso
  j = joinTrack(local, [row(now - 2 * H - 1000)], { from, minGapMs: 0 });
  assert.equal(j.remote, 1);
});
