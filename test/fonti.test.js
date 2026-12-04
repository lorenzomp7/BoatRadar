// Gruppo 6, lotto A (Piano 87): fonti AIS a moduli. Parti pure: registro (parseSources), porta comune admit() con tutti gli
// esiti, SourceCounter, dati statici delle fonti esterne, pensione di aisstream (RetirePolicy) ed elenchi dei file di sources/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseSources, createSources, DEFAULT_SOURCES, REGISTRY } = require('../sources');
const { admit, SourceCounter, staticFields, staticPresent, SOURCE_MARGIN_MS } = require('../sources/merge');
const { RetirePolicy, parseEndAt, RETIRE_DEFAULTS } = require('../sources/aisstream');
const { DEFAULT_LIMITS } = require('../public/ais-logic');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('parseSources: default, vuota, nomi con spazi e maiuscole, sconosciute avvisate una volta, OPENWATERS_REST', () => {
  const warns = [], opt = { warn: t => warns.push(t) };
  assert.equal(DEFAULT_SOURCES, 'aisstream,openwaters,digitraffic,barentswatch');
  // lotti B e C: digitraffic e barentswatch nel registro (VM e Render li hanno senza cambiare l'ambiente; BarentsWatch senza
  // credenziali resta «off»)
  assert.deepEqual(parseSources({}, opt), ['aisstream', 'openwaters', 'digitraffic', 'barentswatch']);
  assert.deepEqual(warns, [], 'nessun avviso per le fonti dei lotti B e C');
  assert.deepEqual(parseSources({ AIS_SOURCES: '' }, opt), []);
  assert.deepEqual(parseSources({ AIS_SOURCES: ' OpenWaters , aisstream,aisstream,' }, opt), ['openwaters', 'aisstream']);
  assert.deepEqual(parseSources({ AIS_SOURCES: 'aisstream,pippo,pippo' }, opt), ['aisstream']);
  assert.deepEqual(warns, ['fonti: sconosciuta pippo, ignorata']);
  assert.deepEqual(parseSources({ AIS_SOURCES: 'aisstream,barentswatch,digitraffic' }, opt), ['aisstream', 'barentswatch', 'digitraffic']);
  assert.equal(warns.length, 1);
  // compatibilità: OPENWATERS_REST=1 aggiunge, =0 toglie
  assert.deepEqual(parseSources({ AIS_SOURCES: 'aisstream', OPENWATERS_REST: '1' }, opt), ['aisstream', 'openwaters']);
  assert.deepEqual(parseSources({ AIS_SOURCES: '', OPENWATERS_REST: '1' }, opt), ['openwaters']);
  assert.deepEqual(parseSources({ OPENWATERS_REST: '0' }, opt), ['aisstream', 'digitraffic', 'barentswatch']);
  // registro iniettato: una riga in più basta (lotti B e C)
  const reg = { ...REGISTRY, digitraffic: { create: () => ({}) } };
  assert.deepEqual(parseSources({}, { ...opt, registry: reg }), ['aisstream', 'openwaters', 'digitraffic', 'barentswatch']);
});

test('createSources: registro, start/stop, active ordinate, want solo dove c\'è, pushConnected solo fonti a flusso', () => {
  const log = [];
  const mk = (name, o = {}) => ({ create: ctx => ({ name, code: o.code ?? null, push: !!o.push, ctx,
    start() { log.push('start ' + name); }, stop() { log.push('stop ' + name); },
    active: () => !!o.active, connected: () => !!o.connected, stats: () => ({ state: 'connected' }),
    ...(o.want && { want: (box, now) => log.push(`want ${name} ${box} ${now}`) }) }) });
  const registry = { b: mk('b', { push: true, active: true, connected: false }), a: mk('a', { active: true, want: true }),
    c: mk('c', { connected: true }) };
  const s = createSources(['b', 'a', 'c', 'x'], name => ({ name }), { registry });
  assert.deepEqual(s.list.map(x => x.name), ['b', 'a', 'c']);
  assert.equal(s.get('a').ctx.name, 'a');
  assert.equal(s.get('x'), null);
  assert.deepEqual(log, [], 'create non avvia');
  s.start();
  assert.deepEqual(log, ['start b', 'start a', 'start c']);
  s.want('box', 5);
  assert.deepEqual(log.slice(3), ['want a box 5']);
  assert.deepEqual(s.active(0), ['a', 'b']);
  assert.equal(s.pushConnected(), false, 'c è collegata ma non a flusso, b a flusso ma non collegata');
  assert.deepEqual(Object.keys(s.stats(0)), ['b', 'a', 'c']);
  s.stop();
  assert.deepEqual(log.slice(-3), ['stop b', 'stop a', 'stop c']);
});

const L = DEFAULT_LIMITS, NOW = 1_800_000_000_000;
const run = (o) => admit({ now: NOW, limits: L, ...o });
test('admit: ora esterna (futuro, riportata, conservazione), radiofari, navi sparite e candidati', () => {
  const ext = (ts, more = {}) => ({ ts, src: 'ow', sog: 10, navStat: 0, ...more });
  assert.equal(run({ fix: ext(NOW + 61_000) }), 'future');
  assert.equal(run({ fix: ext(NaN) }), 'future');
  assert.equal(run({ fix: ext(NOW + 59_000) }), 'ok', 'fino a 60 s nel futuro va bene (riportata ad adesso)');
  // conservazione: in moto 30 min, ferma 6 h
  assert.equal(run({ fix: ext(NOW - 31 * 60_000) }), 'stale');
  assert.equal(run({ fix: ext(NOW - 2 * 3600e3, { sog: 0, navStat: 5 }) }), 'ok');
  assert.equal(run({ fix: ext(NOW - 7 * 3600e3, { sog: 0, navStat: 5 }) }), 'stale');
  assert.equal(run({ fix: ext(NOW - 10 * 60_000, { sog: undefined, navStat: undefined }) }), 'ok', 'velocità n.d. = in moto');
  // radiofari: da Open Waters (non a flusso) mai, da una fonte a flusso solo entro 2 min
  assert.equal(run({ fix: ext(NOW - 1000, { beacon: true }) }), 'stale');
  assert.equal(run({ fix: ext(NOW - 60_000, { src: 'dt', push: true, beacon: true }) }), 'ok');
  assert.equal(run({ fix: ext(NOW - 121_000, { src: 'dt', push: true, beacon: true }) }), 'stale');
  // nave sparita e candidato di position-check.js non più vecchi del fix → older
  assert.equal(run({ fix: ext(NOW - 60_000), ghost: { ts: NOW - 60_000 } }), 'older');
  assert.equal(run({ fix: ext(NOW - 60_000), ghost: { ts: NOW - 61_000 } }), 'ok');
  assert.equal(run({ fix: ext(NOW - 60_000), cand: { ts: NOW - 30_000 } }), 'older');
  // aisstream non passa da questi controlli (ora di arrivo, decide step())
  assert.equal(run({ fix: { ts: NOW, src: null, beacon: true }, ghost: { ts: NOW + 5 } }), 'ok');
});

test('admit: stessa fonte e fonti diverse con il margine (vince la più recente, doppioni entro 5 s)', () => {
  assert.equal(SOURCE_MARGIN_MS, 5000);
  const t = NOW - 60_000;
  const ais = { ts: t, src: null }, ow = { ts: t, src: 'ow' };
  // nessuna posizione: ok
  assert.equal(run({ fix: { ts: t, src: 'ow', sog: 10 } }), 'ok');
  // stessa fonte: aisstream sempre ok (step decide), esterna solo se più nuova
  assert.equal(run({ cur: ais, fix: { ts: NOW, src: null } }), 'ok');
  assert.equal(run({ cur: ow, fix: { ts: t + 1, src: 'ow', sog: 10 } }), 'ok');
  assert.equal(run({ cur: ow, fix: { ts: t, src: 'ow', sog: 10 } }), 'older');
  // aisstream a t, Open Waters a t + 30 s → Open Waters; t + 3 s → doppione; t − 10 s → older
  assert.equal(run({ cur: ais, fix: { ts: t + 30_000, src: 'ow', sog: 10 } }), 'ok');
  assert.equal(run({ cur: ais, fix: { ts: t + 3000, src: 'ow', sog: 10 } }), 'dup');
  assert.equal(run({ cur: ais, fix: { ts: t - 3000, src: 'ow', sog: 10 } }), 'dup');
  assert.equal(run({ cur: ais, fix: { ts: t - 10_000, src: 'ow', sog: 10 } }), 'older');
  // aisstream dopo un'altra fonte: stesso margine con l'ora di arrivo
  assert.equal(run({ cur: { ts: NOW - 2000, src: 'ow' }, fix: { ts: NOW, src: null } }), 'dup');
  assert.equal(run({ cur: { ts: NOW - 6000, src: 'ow' }, fix: { ts: NOW, src: null } }), 'ok');
  assert.equal(run({ cur: { ts: NOW + 60_000, src: 'dt' }, fix: { ts: NOW, src: null } }), 'older');
  // margine configurabile; fra due fonti esterne diverse vale lo stesso
  assert.equal(run({ cur: { ts: t, src: 'dt' }, fix: { ts: t + 3000, src: 'ow', sog: 10 }, margin: 1000 }), 'ok');
  assert.equal(run({ cur: { ts: t, src: 'dt' }, fix: { ts: t + 3000, src: 'ow', sog: 10 } }), 'dup');
  assert.equal(admit(), 'ok', 'senza argomenti: aisstream senza posizione');
});

test('SourceCounter: totali, minuto in corso e precedente, esiti sconosciuti ignorati', () => {
  const c = new SourceCounter(), m0 = 1_000 * 60_000;
  c.message(m0 + 1); c.message(m0 + 2); c.add('accepted'); c.add('dup'); c.add('older', 2); c.add('stale'); c.add('future');
  c.add('rejected'); c.add('pippo'); c.add('messages', 10);
  let s = c.stats(m0 + 3);
  assert.deepEqual(s, { messages: 2, lastMin: 0, thisMin: 2, accepted: 1, dup: 1, older: 2, stale: 1, future: 1, rejected: 1, lastDataAt: m0 + 2 });
  c.message(m0 + 60_000);
  s = c.stats(m0 + 60_001);
  assert.equal(s.lastMin, 2); assert.equal(s.thisMin, 1);
  s = c.stats(m0 + 3 * 60_000);
  assert.equal(s.lastMin, 0, 'minuto precedente vuoto'); assert.equal(s.thisMin, 0);
  assert.equal(s.messages, 3);
});

test('staticFields: una fonte esterna non cancella i campi assenti; valori non validi saltati', () => {
  const etaOf = e => (e && e.Month ? { month: e.Month, day: e.Day, hour: e.Hour, minute: e.Minute } : null);
  assert.deepEqual(staticFields({ Name: ' NAVE  UNO@@ ', ImoNumber: 9074729, CallSign: 'IABC', Type: 70, Destination: 'GENOVA',
    MaximumStaticDraught: 5.2, Eta: { Month: 1, Day: 2, Hour: 3, Minute: 4 } }, etaOf),
  { name: 'NAVE UNO', imo: 9074729, callSign: 'IABC', shipType: 70, destination: 'GENOVA', draught: 5.2,
    eta: { month: 1, day: 2, hour: 3, minute: 4 } });
  // campi n.d. o assenti: niente chiave (la nave tiene quello che aveva)
  assert.deepEqual(staticFields({ Name: '', ImoNumber: 1234568, CallSign: null, Type: 0, Destination: '@@@', MaximumStaticDraught: 0,
    Eta: { Month: 0 } }, etaOf), {});
  assert.deepEqual(staticFields(null), {});
  assert.deepEqual(staticFields({ Type: 100 }), {});
  // D6: staticTs solo con almeno un dato (un campo o dimensioni valide)
  assert.equal(staticPresent({ Name: '', Type: 0, Dimension: { A: 0, B: 0, C: 0, D: 0 } }, etaOf), false);
  assert.equal(staticPresent({}, etaOf), false);
  assert.equal(staticPresent(null), false);
  assert.equal(staticPresent({ Destination: 'GENOVA' }, etaOf), true);
  assert.equal(staticPresent({ Dimension: { A: 100, B: 20, C: 5, D: 5 } }, etaOf), true);
});

test('RetirePolicy: 5 chiusure vuote → pensione, un messaggio la toglie; 429 e chiusure nostre non contano', () => {
  const p = new RetirePolicy({ endAt: Infinity, maxEmpty: 5, retryMs: 3_600_000, minSpanMs: 0 });
  for (let i = 0; i < 4; i++) { p.opened(); assert.equal(p.closed(i), null); }
  assert.equal(p.retired, false); assert.equal(p.emptyCloses, 4);
  p.opened();
  assert.equal(p.closed(100), 3_600_000, 'quinta chiusura vuota: prossimo tentativo fra 1 h');
  assert.deepEqual(p.stats(), { reason: 'empty-closes', since: 100, emptyCloses: 5, firstEmptyAt: 0, nextRetryAt: 3_600_100 });
  assert.equal(p.ended, false, 'non è la chiusura di aisstream: avvisi ed errore restano (server.js)');
  assert.equal(p.wait(200), 3_599_900);
  assert.equal(p.wait(3_600_100), 0);
  p.opened();
  assert.equal(p.closed(3_600_200), 3_600_000, 'ancora vuota: un tentativo all\'ora');
  p.opened();
  assert.equal(p.data(), true, 'un messaggio con MMSI: di nuovo in servizio');
  assert.equal(p.retired, false); assert.equal(p.emptyCloses, 0); assert.equal(p.stats(), null);
  assert.equal(p.closed(3_700_000), null, 'chiusura dopo dati: backoff normale');
  // 429 e chiusure nostre (staffetta, stop) non contano
  const q = new RetirePolicy({ endAt: Infinity, minSpanMs: 0 });
  for (let i = 0; i < 20; i++) { q.opened(); assert.equal(q.closed(i, { rateLimited: true }), null); }
  for (let i = 0; i < 20; i++) { q.opened(); assert.equal(q.closed(i, { ours: true }), null); }
  assert.equal(q.retired, false); assert.equal(q.emptyCloses, 0);
});

test('RetirePolicy (revisione 1): le aperture fallite non contano; prima dell\'ora di fine almeno 30 min di chiusure vuote', () => {
  assert.equal(RETIRE_DEFAULTS.minSpanMs, 30 * 60_000);
  // rete assente, DNS, TLS, 5xx: closed() senza opened() → mai contate, mai pensione
  const a = new RetirePolicy({ endAt: Infinity });
  for (let i = 0; i < 100; i++) assert.equal(a.closed(i * 60_000), null);
  assert.equal(a.emptyCloses, 0); assert.equal(a.retired, false);
  // 5 connessioni aperte e chiuse senza dati in 10 min: non basta; dopo 30 min dalla prima sì
  const b = new RetirePolicy({ endAt: Infinity });
  const M = 60_000;
  for (const t of [0, 1, 3, 7, 10]) { b.opened(); assert.equal(b.closed(t * M), null); }
  assert.equal(b.emptyCloses, 5); assert.equal(b.retired, false);
  b.closed(20 * M);   // un'apertura fallita in mezzo non conta e non azzera
  assert.equal(b.emptyCloses, 5);
  b.opened(); assert.equal(b.closed(29 * M), null);
  b.opened(); assert.equal(b.closed(30 * M), 3_600_000);
  assert.equal(b.reason, 'empty-closes'); assert.equal(b.ended, false);
  // un messaggio con MMSI azzera anche l'inizio del conteggio
  b.opened(); b.data();
  assert.equal(b.firstEmptyAt, null); assert.equal(b.retired, false);
  // dopo l'ora di fine anche un'apertura fallita fissa il tentativo dell'ora
  const c = new RetirePolicy({ endAt: 0, retryMs: 9 });
  assert.equal(c.closed(5), 9); assert.equal(c.ended, true);
});

test('RetirePolicy: dall\'ora di fine pensione «end-date», un tentativo subito, poi uno all\'ora; i dati non la tolgono', () => {
  assert.equal(RETIRE_DEFAULTS.endAt, Date.parse('2027-01-01T00:00:00Z'));
  const p = new RetirePolicy({ endAt: 1000, retryMs: 50_000 });
  assert.equal(p.ended, false);
  assert.equal(p.check(999), false);
  assert.equal(p.retired, false);
  assert.equal(p.check(1000), true);
  assert.equal(p.ended, true);
  assert.equal(p.check(2000), false, 'una volta sola');
  assert.equal(p.wait(1000), 0, 'primo tentativo subito');
  p.opened(); p.data();
  assert.equal(p.reason, 'end-date', 'risponde ancora: dati usati, pensione resta');
  assert.equal(p.closed(5000), 50_000);
  assert.equal(p.wait(6000), 49_000);
  assert.equal(p.closed(7000, { ours: true }), null, 'chiusura nostra: nessun nuovo orario');
  // la fine arriva anche dentro closed()
  const q = new RetirePolicy({ endAt: 10, retryMs: 7 });
  q.opened();
  assert.equal(q.closed(11, { rateLimited: true }), 7);
  assert.equal(q.reason, 'end-date');
  // parseEndAt: ms, ISO, vuoto o non valido = default
  assert.equal(parseEndAt('1234'), 1234);
  assert.equal(parseEndAt('2026-12-31T23:00:00Z'), Date.parse('2026-12-31T23:00:00Z'));
  assert.equal(parseEndAt(''), RETIRE_DEFAULTS.endAt);
  assert.equal(parseEndAt('domani'), RETIRE_DEFAULTS.endAt);
});

test('ogni file di sources/ è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render, in node --check e nella copia di api-pagina', () => {
  const files = fs.readdirSync(path.join(ROOT, 'sources')).filter(f => f.endsWith('.js'));
  assert.ok(['index.js', 'merge.js', 'aisstream.js', 'openwaters.js'].every(f => files.includes(f)), files.join());
  assert.ok(!fs.existsSync(path.join(ROOT, 'openwaters.js')), 'openwaters.js spostato in sources/');
  assert.match(read('Dockerfile'), /^COPY sources\/ \.\/sources\/$/m);
  assert.doesNotMatch(read('Dockerfile'), /\bopenwaters\.js\b/);
  const paths = (f, n) => [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(x => x.trim()));
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const lists = paths(f);
    assert.ok(lists.length >= 1, f);
    for (const l of lists) { assert.ok(l.includes('sources/**'), f); assert.ok(!l.includes('openwaters.js'), f); }
  }
  assert.equal(paths('.github/workflows/browser.yml').length, 2, 'browser.yml: pull_request e push');
  assert.match(read('.github/workflows/test.yml'), /for f in sources\/\*\.js; do node --check "\$f" \|\| exit 1; done/);
  assert.match(read('test/api-pagina.test.js'), /readdirSync\(path\.join\(ROOT, 'sources'\)\)/);
  for (const f of files) execFileSync(process.execPath, ['--check', path.join(ROOT, 'sources', f)]);
});
