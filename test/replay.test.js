// Voce 61 (traffico passato, replay.js): formato dei blocchi, posizione a un istante con positionAt del punto 42, ReplayStore su cartelle
// temporanee (giri, file per giorno UTC, conservazione, tetto, taglio della coda, cache). Nessuna rete.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const R = require('../replay');
const L = require('../public/ais-logic');

const STEP = 120000;
const T0 = Date.UTC(2026, 11, 16, 12, 0, 0);   // multiplo di 2 minuti
const dirs = [];
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-replay-')); dirs.push(d); return d; };
const rec = (mmsi, o = {}) => ({ mmsi, ts: T0 - 30000, lat: 44.4, lon: 8.9, sog: 12.3, cog: 271.5, navStat: 0, approx: false, classA: true, ...o });
const round5 = x => Math.round(x * 1e5) / 1e5;

test('encodeChunk e decodeChunk: andata e ritorno (1e-5, sog e cog n.d., navStat, approssimata, classe A, MMSI ordinati)', () => {
  const recs = [rec(247300002, { lat: -33.12345678, lon: 151.98765432, sog: 0, cog: 0, navStat: 5 }), rec(247300001),
    rec(999999999, { sog: 102.3, cog: 360, navStat: 15, approx: true, classA: false, ts: T0 - 3 * 3600e3 })];
  const buf = R.encodeChunk(T0, recs);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'BRP1');
  const c = R.decodeChunk(buf);
  assert.equal(c.n, 3);
  assert.deepEqual([...c.mmsi], [247300001, 247300002, 999999999]);
  const f = i => R.fixOf(c, i);
  assert.deepEqual(f(0), { ts: T0 - 30000, lat: 44.4, lon: 8.9, sog: 12.3, cog: 271.5, navStat: 0, approx: false, classA: true });
  assert.deepEqual(f(1), { ts: T0 - 30000, lat: -33.12346, lon: 151.98765, sog: 0, cog: 0, navStat: 5, approx: false, classA: true });
  assert.deepEqual(f(2), { ts: T0 - 3 * 3600e3, lat: 44.4, lon: 8.9, sog: 102.3, cog: 360, navStat: 15, approx: true, classA: false });
  assert.equal(R.decodeChunk(R.encodeChunk(T0, [])).n, 0, 'giro vuoto');
});

test('CRC sbagliato, intestazione o corpo non validi → rifiutato; blocco troncato in coda → ignorato da scanChunks', () => {
  const a = R.encodeChunk(T0, [rec(1), rec(2)]), b = R.encodeChunk(T0 + STEP, [rec(1), rec(2), rec(3)]);
  const bad = Buffer.from(a); bad[bad.length - 1] ^= 0xff;
  assert.equal(R.decodeChunk(bad), null);
  assert.equal(R.decodeChunk(a.subarray(0, a.length - 3)), null, 'troncato');
  assert.equal(R.decodeChunk(Buffer.from('BRP2' + 'x'.repeat(40))), null);
  assert.equal(R.decodeChunk(Buffer.alloc(5)), null);
  assert.equal(R.decodeChunk(null), null);
  const two = Buffer.concat([a, b]);
  let s = R.scanChunks(two);
  assert.deepEqual(s.chunks.map(c => [c.R, c.n, c.off, c.len]), [[T0, 2, 0, a.length], [T0 + STEP, 3, a.length, b.length]]);
  assert.equal(s.end, two.length);
  s = R.scanChunks(Buffer.concat([a, b.subarray(0, b.length - 4)]));
  assert.equal(s.chunks.length, 1);
  assert.equal(s.end, a.length);
  s = R.scanChunks(Buffer.concat([a, Buffer.from('rumore')]));
  assert.equal(s.chunks.length, 1);
  // il corpo compresso con valori che non tornano (n dichiarato diverso) non esplode
  const lie = Buffer.from(a); lie.writeUInt32LE(5, 12);
  assert.equal(R.decodeChunk(lie), null);
});

test('caso della voce: fix A al giro R e fix B (ts = R + 120 s) al giro R+1; a R + 60 s la posizione è interpolate dei fix decodificati', () => {
  const A = rec(247300001, { ts: T0 - 10000, lat: 44.40, lon: 8.90, sog: 12, cog: 90 });
  const B = rec(247300001, { ts: T0 + STEP, lat: 44.41, lon: 8.92, sog: 14, cog: 100 });
  const ca = R.decodeChunk(R.encodeChunk(T0, [A])), cb = R.decodeChunk(R.encodeChunk(T0 + STEP, [B]));
  const t = T0 + 60000;
  const r = R.replayAt(ca, cb, t, null);
  assert.equal(r.total, 1);
  const want = L.interpolate(R.fixOf(ca, 0), R.fixOf(cb, 0), t);
  assert.equal(r.items[0].lat, round5(want.lat));
  assert.equal(r.items[0].lon, round5(want.lon));
  assert.equal(r.items[0].mmsi, 247300001);
  assert.equal(r.items[0].ago, t - (T0 - 10000), 'il fix di B è ancora nel futuro: ago dal fix di A');
  assert.ok(r.items[0].lat > 44.40 && r.items[0].lat < 44.41);
  // esattamente a R + step: il fix di B
  assert.equal(R.replayAt(ca, cb, T0 + STEP, null).items[0].lat, 44.41);
  assert.equal(R.replayAt(ca, cb, T0 + STEP, null).items[0].ago, 0);
});

test('nave solo in A: stima di positionAt (limitata, mai per le navi ferme); ferma con lo stesso ts in A e B: il fix; assente in A: assente', () => {
  const moving = rec(1, { ts: T0, lat: 44.4, lon: 8.9, sog: 20, cog: 90 });
  const still = rec(2, { ts: T0 - 3600e3, sog: 0, cog: 0, navStat: 5 });
  const gone = rec(3, { ts: T0 });
  const ca = R.decodeChunk(R.encodeChunk(T0, [moving, still])), cb = R.decodeChunk(R.encodeChunk(T0 + STEP, [still, gone]));
  const r = R.replayAt(ca, cb, T0 + 60000, null);
  assert.deepEqual(r.items.map(i => i.mmsi), [1, 2], 'la 3 non è in A: non c\'è');
  const m = r.items.find(i => i.mmsi === 1), exp = L.positionAt([R.fixOf(ca, 0)], T0 + 60000);
  assert.equal(m.lon, round5(exp.lon));
  assert.ok(m.lon > 8.9, 'stimata verso est');
  const s = r.items.find(i => i.mmsi === 2);
  assert.equal(s.lat, 44.4);
  assert.equal(s.lon, 8.9);
  // stima oltre il limite (122 s a 20 kn): si ferma
  const far = R.replayAt(ca, null, T0 + 10 * 60000, null).items.find(i => i.mmsi === 1);
  assert.equal(far.lon, round5(L.positionAt([R.fixOf(ca, 0)], T0 + 122000).lon));
  assert.equal(R.replayAt(null, null, T0, null).total, 0);
  assert.equal(R.replayAt(ca, null, NaN, null).total, 0);
});

test('riquadro: dentro e fuori, attraverso l\'antimeridiano; oltre limit il campione per importanza (sampled, total vero)', () => {
  const recs = [rec(1, { lat: 10, lon: 20 }), rec(2, { lat: 10, lon: 179.9 }), rec(3, { lat: 10, lon: -179.9 }), rec(4, { lat: 50, lon: 0 })];
  const c = R.decodeChunk(R.encodeChunk(T0, recs.map(r => ({ ...r, sog: 0, cog: 0, navStat: 5 }))));
  const at = (box, o) => R.replayAt(c, null, T0, box, o);
  assert.deepEqual(at([0, 0, 30, 20]).items.map(i => i.mmsi), [1]);
  assert.deepEqual(at([179, 0, -179, 20]).items.map(i => i.mmsi), [2, 3], 'antimeridiano');
  assert.equal(at(null).total, 4);
  const big = Array.from({ length: 200 }, (_, i) => rec(1000 + i, { lat: 10 + i / 100, lon: 20 + i / 100, classA: i % 2 === 0 }));
  const cb = R.decodeChunk(R.encodeChunk(T0, big));
  const s = R.replayAt(cb, null, T0, null, { limit: 50, staticOf: m => (m % 7 === 0 ? 5 : 0) });
  assert.equal(s.sampled, true);
  assert.equal(s.total, 200);
  assert.equal(s.items.length, 50);
  assert.equal(R.replayAt(cb, null, T0, null, { limit: 200 }).sampled, false);
});

// ---- ReplayStore ----
const live = (p, now) => now <= p.ts + L.retentionMs(p);
const ship = (o = {}) => ({ lat: 44.4, lon: 8.9, sog: 10, cog: 90, navStat: 0, ts: T0 - 20000, approx: false, classA: true, ...o });

test('giro: solo le navi vive a R (ferma da 5 h c\'è, in moto da 40 min no), approssimata col suo bit, un record per nave', async () => {
  const store = new R.ReplayStore(tmp());
  assert.equal(await store.init(T0), true);
  const map = new Map([[11, ship({ ts: T0 - 5 * 3600e3, sog: 0, navStat: 5 })], [12, ship({ ts: T0 - 40 * 60000 })], [13, ship({ approx: true })], [14, ship()]]);
  const r = await store.round(map, T0 + 5000, live);
  assert.equal(r.ok, true);
  assert.equal(r.n, 3);
  const at = await store.at(T0);
  assert.deepEqual([...at.a.mmsi], [11, 13, 14]);
  assert.equal(R.fixOf(at.a, 1).approx, true);
  assert.equal(at.round, T0);
  const again = await store.round(map, T0 + 6000, live);
  assert.equal(again.skipped, true, 'lo stesso giro non si scrive due volte');
  assert.equal(store.stats().round.n, 3);
});

test('file per giorno UTC: giro alle 23:58 e alle 00:00 in due file AAAA-MM-GG.brp', async () => {
  const dir = tmp(), store = new R.ReplayStore(dir);
  await store.init(T0);
  const d = Date.UTC(2026, 11, 16, 23, 58, 0);
  const map = new Map([[1, ship({ ts: d - 5000 })]]);
  assert.equal((await store.round(map, d, live)).ok, true);
  assert.equal((await store.round(map, d + STEP, live)).ok, true);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['2026-12-16.brp', '2026-12-17.brp']);
  assert.equal(store.stats().chunks, 2);
  assert.equal((await store.at(d + STEP)).a.n, 1);
  assert.equal((await store.at(d)).b.n, 1, 'il giro dopo è nell\'altro file');
});

test('conservazione: REPLAY_DAYS 7 → 7 giorni pieni più quello in corso; il nono giorno cancella il più vecchio', async () => {
  const dir = tmp(), store = new R.ReplayStore(dir, { days: 7 });
  await store.init(T0);
  const map = new Map([[1, ship({ ts: T0 })]]);
  for (let d = 0; d < 8; d++) await store.round(map, T0 + d * 86400e3 + 5000, () => true);
  assert.equal(fs.readdirSync(dir).length, 8, 'all\'ottavo giorno si hanno ancora 7 giorni pieni più oggi');
  assert.equal(store.stats().from, T0, 'il cursore copre almeno 7 giorni anche a mezzanotte');
  await store.round(map, T0 + 8 * 86400e3 + 5000, () => true);
  const files = fs.readdirSync(dir).sort();
  assert.equal(files.length, 8);
  assert.equal(files[0], '2026-12-17.brp');
  assert.equal(store.stats().days, 8);
  assert.equal(store.stats().from, T0 + 86400e3);
});

test('dopo un riavvio la mappa vuota non scrive giri vuoti: il giro aspetta che le navi siano almeno metà dell\'ultimo scritto, o il riscaldamento', async () => {
  const dir = tmp();
  const big = new Map(); for (let i = 1; i <= 100; i++) big.set(i, ship({ ts: T0 - 5000 }));
  const a = new R.ReplayStore(dir);
  await a.init(T0);
  assert.equal((await a.round(new Map(), T0 + 5000, () => true)).ok, true, 'primo giro in assoluto: si scrive anche vuoto, non c\'è un giro prima');
  assert.equal((await a.round(big, T0 + STEP + 5000, () => true)).ok, true);
  // riavvio: stessa cartella, mappa quasi vuota
  const b = new R.ReplayStore(dir);
  const t1 = T0 + 2 * STEP + 5000;
  await b.init(t1);
  const small = new Map([[1, ship({ ts: t1 - 1000 })], [2, ship({ ts: t1 - 1000 })]]);
  const r1 = await b.round(small, t1 + STEP, () => true);
  assert.deepEqual([r1.ok, r1.skipped, r1.cold], [false, true, true]);
  assert.equal(b.stats().dropped.cold, 1);
  assert.equal(b.stats().chunks, 2, 'nessun blocco nuovo');
  // la mappa si riempie (almeno metà di 100): il giro si scrive
  const half = new Map(); for (let i = 1; i <= 50; i++) half.set(i, ship({ ts: t1 - 1000 }));
  assert.equal((await b.round(half, t1 + 2 * STEP, () => true)).ok, true);
  assert.equal(b.stats().chunks, 3);
  // oppure passa il tempo di riscaldamento fisso: da lì si scrive comunque (un vero calo di traffico non lascia un buco per sempre)
  const c = new R.ReplayStore(dir);
  const t2 = t1 + 3 * STEP;
  await c.init(t2);
  assert.equal((await c.round(small, t2 + STEP, () => true)).cold, true);
  assert.equal((await c.round(small, t2 + R.WARMUP_MS + STEP, () => true)).ok, true);
});

test('tetto di spazio: giorni vecchi cancellati interi, oggi mai; con oggi al tetto i giri si saltano (dropped.cap)', async () => {
  const dir = tmp(), store = new R.ReplayStore(dir, { maxMb: 0.0075 });
  await store.init(T0);
  const rnd = new Map();
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 1; i <= 400; i++) rnd.set(i, ship({ lat: next() * 140 - 70, lon: next() * 340 - 170, sog: next() * 20, cog: next() * 359, ts: T0 - next() * 60000 }));
  for (let d = 0; d < 3; d++) assert.equal((await store.round(rnd, T0 + d * 86400e3 + 5000, () => true)).ok, true);
  const sizeOne = store.stats().bytes / store.stats().files;
  assert.ok(sizeOne > 3000 && sizeOne < 8000, `un blocco da 400 navi ${sizeOne} byte`);
  assert.ok(store.stats().bytes <= 0.0075 * 1048576, 'sotto il tetto dopo la potatura');
  assert.deepEqual(fs.readdirSync(dir), ['2026-12-18.brp'], 'rimane solo oggi');
  // oggi arriva al tetto: i giri dopo si saltano
  const t = T0 + 2 * 86400e3;
  await store.round(rnd, t + STEP + 5000, () => true);
  await store.round(rnd, t + 2 * STEP + 5000, () => true);
  const r = await store.round(rnd, t + 3 * STEP + 5000, () => true);
  assert.equal(r.cap, true);
  assert.ok(store.stats().dropped.cap >= 1);
  assert.equal(fs.readdirSync(dir).length, 1, 'oggi non si cancella mai');
});

test('riavvio dopo una scrittura interrotta: coda tagliata, indice ricostruito, le aggiunte riprendono leggibili', async () => {
  const dir = tmp();
  let store = new R.ReplayStore(dir);
  await store.init(T0);
  const map = new Map([[1, ship()], [2, ship({ lat: 45 })]]);
  for (let i = 0; i < 3; i++) await store.round(map, T0 + i * STEP + 5000, live);
  const file = path.join(dir, '2026-12-16.brp');
  const good = fs.statSync(file).size;
  const half = R.encodeChunk(T0 + 3 * STEP, [rec(1), rec(2)]);
  fs.appendFileSync(file, half.subarray(0, half.length - 10));   // blocco a metà
  store = new R.ReplayStore(dir);
  await store.init(T0 + 3 * STEP + 5000);
  assert.equal(fs.statSync(file).size, good, 'coda tagliata');
  assert.equal(store.stats().chunks, 3);
  assert.equal((await store.round(map, T0 + 3 * STEP + 6000, live)).ok, true);
  assert.equal(store.stats().chunks, 4);
  assert.equal((await store.at(T0 + 3 * STEP)).a.n, 2);
  // CRC sbagliato nell'ultimo blocco intero: tagliato anche lui
  const bytes = fs.readFileSync(file); bytes[bytes.length - 2] ^= 0xff; fs.writeFileSync(file, bytes);
  store = new R.ReplayStore(dir);
  await store.init(T0 + 4 * STEP);
  assert.equal(store.stats().chunks, 3);
  assert.equal((await store.round(map, T0 + 4 * STEP + 100, live)).ok, true);
  assert.equal((await store.at(T0 + 4 * STEP)).a.n, 2);
  // un file di un giorno passato con la coda rotta non si tocca (si legge fin dove è valido)
  fs.writeFileSync(path.join(dir, '2026-12-10.brp'), Buffer.concat([R.encodeChunk(Date.UTC(2026, 11, 10), [rec(1)]), Buffer.from('rumore')]));
  store = new R.ReplayStore(dir);
  await store.init(T0 + 5 * STEP);
  assert.equal(store.stats().files, 2);
  assert.equal(store.range().from, Date.UTC(2026, 11, 10));
});

test('t fuori da [from, to + step) o giro mancante → nessun dato; t assente = ultimo giro; due richieste allo stesso blocco = una lettura', async () => {
  const store = new R.ReplayStore(tmp());
  await store.init(T0);
  assert.equal((await store.at(T0)).a, null, 'archivio vuoto');
  const map = new Map([[1, ship()]]);
  await store.round(map, T0 + 5000, live);
  await store.round(map, T0 + 3 * STEP + 5000, live);   // un giro mancante in mezzo
  assert.equal((await store.at(T0 - 1)).a, null);
  assert.equal((await store.at(T0 + 3 * STEP + STEP)).a, null);
  assert.equal((await store.at(T0 + 3 * STEP + STEP - 1)).a.n, 1);
  assert.equal((await store.at(T0 + STEP)).a, null, 'giro mancante');
  const last = await store.at();
  assert.equal(last.round, T0 + 3 * STEP);
  assert.equal(last.t, last.to);
  const before = store.stats().cache.misses;
  const [x, y] = await Promise.all([store.at(T0), store.at(T0 + 1000)]);
  assert.equal(x.a, y.a, 'lo stesso blocco decodificato');
  assert.equal(store.stats().cache.misses, before + 1, 'una sola lettura (il blocco T0 non era in cache)');
  await store.at(T0);
  assert.ok(store.stats().cache.hits >= 1);
});

test('cache: al più cacheChunks blocchi decodificati; stato senza percorsi; un errore di scrittura non ferma i giri dopo', async () => {
  const dir = tmp(), store = new R.ReplayStore(dir, { cacheChunks: 2 });
  await store.init(T0);
  const map = new Map([[1, ship()]]);
  for (let i = 0; i < 4; i++) await store.round(map, T0 + i * STEP + 5000, live);
  for (let i = 0; i < 4; i++) await store.at(T0 + i * STEP);
  assert.equal(store.stats().cache.size, 2);
  assert.ok(!JSON.stringify(store.stats()).includes(dir));
  // cartella non scrivibile: il giro fallisce senza eccezioni e dopo ripartono
  fs.rmSync(path.join(dir, '2026-12-16.brp'));
  fs.mkdirSync(path.join(dir, '2026-12-16.brp'));   // una cartella al posto del file: appendFile fallisce
  const r = await store.round(map, T0 + 4 * STEP + 5000, live);
  assert.equal(r.ok, false);
  assert.equal(store.stats().dropped.write, 1);
  assert.equal(typeof store.stats().error, 'string');
});

test('replay.js va in tutti gli elenchi di file: COPY del Dockerfile, paths di deploy-backend.yml e browser.yml (due), buildFilter, node --check, api-pagina', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('replay.js'), 'Dockerfile');
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const lists = [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(s => s.trim()));
    assert.ok(lists.length >= 1, f);
    for (const l of lists) assert.ok(l.includes('replay.js'), `replay.js manca in un elenco di ${f}`);
  }
  assert.match(read('.github/workflows/test.yml'), /node --check replay\.js/);
  assert.match(read('test/api-pagina.test.js'), /'rade\.js', 'replay\.js'/);
});

test('formato: zlib.crc32 disponibile (Node ≥ 22.2) e il corpo è deflateRaw dei piani di byte', () => {
  assert.equal(typeof zlib.crc32, 'function');
  const buf = R.encodeChunk(T0, [rec(5), rec(6)]);
  const raw = zlib.inflateRawSync(buf.subarray(R.HEADER));
  assert.equal(raw.length, 21 * 2);
});

test('Archive.shipTypes: tipo archiviato a blocchi di 500 MMSI, MMSI non validi e archivio spento senza eccezioni', () => {
  const { openArchive } = require('../archive');
  const ar = openArchive(path.join(tmp(), 'a.sqlite'));
  try {
    const ins = ar.db.prepare('INSERT INTO navi (mmsi, name, shipType, first_seen, last_seen) VALUES (?, ?, ?, 1, 2)');
    for (let i = 0; i < 1200; i++) ins.run(200000000 + i, `NAVE ${i}`, i === 9 ? null : i % 100);
    const ids = Array.from({ length: 1300 }, (_, i) => 200000000 + i);
    const m = ar.shipTypes([...ids, 0, -4, 'x', 1.5, null]);
    assert.equal(m.size, 1199, 'solo le navi con un tipo');
    assert.equal(m.get(200000005), 5);
    assert.equal(m.has(200000009), false);
    assert.equal(ar.shipTypes('x').size, 0);
  } finally { ar.close(); }
  assert.equal(ar.shipTypes([200000000]).size, 0, 'archivio chiuso');
});

test('tools/carico.js --replay --ore 1: il messaggio parla di --replay, non di --archivio', () => {
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'carico.js'), '--replay', '--ore', '1'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /--ore con --replay vuole/);
  assert.doesNotMatch(r.stderr + r.stdout, /--archivio/);
});
