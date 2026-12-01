// Gruppo 5, lotto A, punto 34: salute del flusso di aisstream (health.js, FlowHealth con l'ora passata)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FlowHealth, HEALTH_DEFAULTS } = require('../health');
const { UptimeLog } = require('../objects');

const MIN = 60000, HOUR = 3600e3;
const T0 = Math.floor(1_800_000_000_000 / HOUR) * HOUR;   // inizio di un'ora
const ctx = (over = {}) => ({ hasKey: true, connected: true, compression: { negotiated: true, confirmed: true }, lastMessage: null, ...over });

test('punto 34: N messaggi nel minuto m → lastMin N al minuto m + 1 (caso del Piano)', () => {
  const h = new FlowHealth({ now: T0 });
  for (let i = 0; i < 37; i++) h.add('msg', T0 + 5 * MIN + i * 1000);
  assert.equal(h.stats(T0 + 5 * MIN + 59000).lastMin, 0, 'il minuto in corso non è ancora completo');
  assert.equal(h.stats(T0 + 5 * MIN + 59000).thisMin, 37, 'thisMin = minuto in corso, finora');
  const s = h.stats(T0 + 6 * MIN + 1000);
  assert.equal(s.lastMin, 37);
  assert.equal(s.thisMin, 0);
  assert.equal(s.minutes.length, 60);
  assert.equal(s.minutes[59], 37, 'ultimo elemento = ultimo minuto completo');
  assert.equal(s.minutes[58], 0);
  assert.equal(h.stats(T0 + 7 * MIN).lastMin, 0, 'un minuto dopo il minuto è vuoto');
  assert.equal(h.stats(T0 + 7 * MIN).minutes[58], 37);
});

test('punto 34: avg60 e avg24h contano i minuti vuoti dall\'avvio, non prima', () => {
  const h = new FlowHealth({ now: T0 });
  // 100 messaggi nel minuto 0, niente nei minuti 1-3
  for (let i = 0; i < 100; i++) h.add('msg', T0 + i * 100);
  const s = h.stats(T0 + 4 * MIN);
  assert.equal(s.avg60, 25, '100 messaggi in 4 minuti completi');
  assert.equal(s.avg24h, 25);
  assert.equal(new FlowHealth({ now: T0 }).stats(T0 + 1000).avg60, null, 'nessun minuto completo = null');
  // dopo 2 ore: avg60 = 0 (60 minuti vuoti), avg24h = 100 / 120
  const s2 = h.stats(T0 + 2 * HOUR);
  assert.equal(s2.avg60, 0);
  assert.equal(Math.round(s2.avg24h * 1000) / 1000, Math.round(100 / 120 * 1000) / 1000);
  assert.equal(s2.hours.length, 24);
  assert.equal(s2.hours[21], 100, 'ore dalla più vecchia; l\'ultima è quella in corso');
});

test('punto 34: anelli giusti dopo 3 h di silenzio e con l\'ora che torna indietro', () => {
  const h = new FlowHealth({ now: T0 });
  for (let i = 0; i < 10; i++) h.add('msg', T0 + 30 * MIN);
  h.add('msg', T0 + 3 * HOUR + 10 * MIN);
  h.add('msg', T0 + 3 * HOUR + 9 * MIN);   // ora che torna indietro: conta nel minuto in corso, mai un'eccezione
  const s = h.stats(T0 + 3 * HOUR + 11 * MIN);
  assert.equal(s.lastMin, 2);
  assert.equal(s.minutes.reduce((a, b) => a + b, 0), 2, 'i 10 di 2 h e mezza fa sono fuori dall\'ultima ora');
  assert.equal(s.hours.reduce((a, b) => a + b, 0), 12);
  assert.equal(s.hours[20], 10);
  assert.equal(s.hours[23], 2);
  // 30 h di silenzio: tutto azzerato, nessuna eccezione
  const s2 = h.stats(T0 + 34 * HOUR);
  assert.equal(s2.hours.reduce((a, b) => a + b, 0), 0);
  assert.equal(s2.minutes.reduce((a, b) => a + b, 0), 0);
  for (const bad of [NaN, undefined, -Infinity]) assert.doesNotThrow(() => { h.add('msg', bad); h.stats(bad); h.alerts(bad, ctx()); });
  assert.doesNotThrow(() => h.add('sconosciuto', T0));
});

test('punto 34: low-rate solo con almeno 30 minuti di dati e media ≥ 100 al minuto', () => {
  const feed = (h, from, to, n) => { for (let m = from; m < to; m++) for (let i = 0; i < n; i++) h.add('msg', T0 + m * MIN + i); };
  const at = m => T0 + m * MIN + 1000;
  // 20 minuti a 400, poi un minuto a 50: pochi minuti di dati → nessun avviso
  let h = new FlowHealth({ now: T0 });
  feed(h, 0, 20, 400); feed(h, 20, 21, 50);
  assert.deepEqual(h.alerts(at(21), ctx({ lastMessage: at(21) })).map(a => a.code), []);
  // 40 minuti a 400, poi 50: avviso con i numeri
  h = new FlowHealth({ now: T0 });
  feed(h, 0, 40, 400); feed(h, 40, 41, 50);
  const a = h.alerts(at(41), ctx({ lastMessage: at(41) }));
  assert.deepEqual(a.map(x => x.code), ['low-rate']);
  assert.equal(a[0].text, 'Messaggi al minuto: 50, sotto la metà della media dell\'ultima ora (400)');
  // media sotto 100: nessun avviso
  h = new FlowHealth({ now: T0 });
  feed(h, 0, 40, 90); feed(h, 40, 41, 10);
  assert.deepEqual(h.alerts(at(41), ctx({ lastMessage: at(41) })), []);
  // i minuti vuoti (connessione giù) non abbassano la media; metà esatta non è «sotto»
  h = new FlowHealth({ now: T0 });
  feed(h, 0, 35, 4100); feed(h, 50, 51, 2050);
  assert.deepEqual(h.alerts(at(51), ctx({ lastMessage: at(51) })), []);
  h = new FlowHealth({ now: T0 });
  feed(h, 0, 35, 4100); feed(h, 50, 51, 1200);
  assert.equal(h.alerts(at(51), ctx({ lastMessage: at(51) }))[0].text,
    'Messaggi al minuto: 1.200, sotto la metà della media dell\'ultima ora (4.100)');
});

test('punto 34: since resta lo stesso fra due chiamate e riparte dopo la fine della condizione', () => {
  const h = new FlowHealth({ now: T0 });
  const c = ctx({ compression: { negotiated: true, confirmed: false } });
  const a1 = h.alerts(T0 + 1000, c), a2 = h.alerts(T0 + 5 * MIN, c);
  assert.equal(a1[0].code, 'uncompressed');
  assert.equal(a1[0].text, 'Connessione con aisstream non compressa: aisstream può scartare messaggi');
  assert.equal(a2[0].since, a1[0].since);
  assert.equal(a1[0].since, T0 + 1000);
  assert.deepEqual(h.alerts(T0 + 6 * MIN, ctx()), []);
  assert.equal(h.alerts(T0 + 7 * MIN, c)[0].since, T0 + 7 * MIN);
});

test('punto 34: no-key, disconnected e silent con i loro tempi', () => {
  const h = new FlowHealth({ now: T0 });
  assert.deepEqual(h.alerts(T0 + 1000, ctx({ hasKey: false, connected: false })).map(a => [a.code, a.text]),
    [['no-key', 'Manca la chiave di aisstream']]);
  // senza connessione: avviso solo oltre 90 s, since = inizio della disconnessione
  const g = new FlowHealth({ now: T0 });
  g.reconnect(T0 + 10000);
  assert.deepEqual(g.alerts(T0 + 60000, ctx({ connected: false })), []);
  const d = g.alerts(T0 + 10000 + 3 * MIN, ctx({ connected: false }));
  assert.deepEqual(d.map(a => [a.code, a.since, a.text]), [['disconnected', T0 + 10000, 'Nessuna connessione con aisstream da 3 min']]);
  // connesso ma muto da più di 90 s
  const k = new FlowHealth({ now: T0 });
  assert.deepEqual(k.alerts(T0 + 80000, ctx({ lastMessage: T0 })), []);
  const s = k.alerts(T0 + 3 * MIN, ctx({ lastMessage: T0 }));
  assert.deepEqual(s.map(a => [a.code, a.since, a.text]), [['silent', T0, 'Nessun messaggio da aisstream da 3 min']]);
  // soglia dalle opzioni (HEALTH_SILENT_MS del server, solo test)
  const q = new FlowHealth({ now: T0, silentMs: 1000 });
  assert.equal(q.alerts(T0 + 2000, ctx({ lastMessage: T0 }))[0].code, 'silent');
});

test('punto 34: rejectRate1h, rejects e reconnects', () => {
  const h = new FlowHealth({ now: T0 });
  for (let i = 0; i < 93; i++) h.add('accepted', T0 + i * 1000);
  for (let i = 0; i < 7; i++) h.add('rejected', T0 + i * 1000);
  const s = h.stats(T0 + 2 * MIN);
  assert.equal(s.rejectRate1h, 0.07);
  assert.deepEqual(h.alerts(T0 + 2 * MIN, ctx({ lastMessage: T0 + 2 * MIN })).map(a => [a.code, a.text]),
    [['rejects', 'Scartato il 7 % delle posizioni nell\'ultima ora']]);
  assert.equal(new FlowHealth({ now: T0 }).stats(T0 + MIN).rejectRate1h, null, 'nessuna posizione = null');
  // poche posizioni: la percentuale c'è ma niente avviso (3 su 3 scartate non dicono niente)
  const few = new FlowHealth({ now: T0 });
  for (let i = 0; i < 3; i++) few.add('rejected', T0);
  assert.equal(few.stats(T0 + MIN).rejectRate1h, 1);
  assert.deepEqual(few.alerts(T0 + MIN, ctx({ lastMessage: T0 + MIN })), []);
  // dopo un'ora gli scarti escono
  assert.equal(h.stats(T0 + 62 * MIN).rejectRate1h, null);

  const r = new FlowHealth({ now: T0 });
  for (let i = 0; i < 6; i++) r.reconnect(T0 + i * MIN);
  assert.equal(r.stats(T0 + 10 * MIN).reconnects1h, 6);
  assert.deepEqual(r.alerts(T0 + 10 * MIN, ctx({ lastMessage: T0 + 10 * MIN })), [], '6 non sono «più di 6»');
  r.reconnect(T0 + 7 * MIN); r.reconnect(T0 + 8 * MIN);
  assert.deepEqual(r.alerts(T0 + 10 * MIN, ctx({ lastMessage: T0 + 10 * MIN })).map(a => a.text), ['8 riconnessioni nell\'ultima ora']);
  assert.equal(r.stats(T0 + 70 * MIN).reconnects1h, 0);
});

test('punto 34: check() dice quali avvisi iniziano e finiscono, una volta sola', () => {
  const h = new FlowHealth({ now: T0 });
  const c = ctx({ compression: { negotiated: false, confirmed: false } });
  const a = h.check(T0 + 1000, c);
  assert.deepEqual(a.started.map(x => x.code), ['uncompressed']);
  assert.deepEqual(a.ended, []);
  assert.deepEqual(h.check(T0 + 2000, c), { started: [], ended: [] });
  h.alerts(T0 + 2500, ctx());   // /api/status in mezzo: non consuma i cambi del controllo periodico
  // revisione 4: senza un valore (compressione) l'avviso finisce dopo 2 controlli di fila senza la condizione
  assert.deepEqual(h.check(T0 + 3000, ctx()), { started: [], ended: [] });
  assert.deepEqual(h.alerts(T0 + 3100, ctx()).map(a => a.code), ['uncompressed'], 'ancora attivo per /api/status');
  assert.deepEqual(h.check(T0 + 4000, ctx()), { started: [], ended: ['uncompressed'] });
  assert.deepEqual(h.alerts(T0 + 4100, ctx()), []);
});

test('revisione 4: scarti che oscillano attorno al 5 % → un solo avviso; finisce sotto il 4 % o dopo 2 controlli sotto il 5 %', () => {
  const h = new FlowHealth({ now: T0 });
  const c = ctx({ lastMessage: null });
  const add = (acc, rej) => { for (let i = 0; i < acc; i++) h.add('accepted', T0 + 1000); for (let i = 0; i < rej; i++) h.add('rejected', T0 + 1000); };
  add(949, 51);   // 5,1 %
  const log = [];
  const step = t => { const r = h.check(T0 + t, c); log.push(...r.started.map(a => '+' + a.code), ...r.ended.map(x => '-' + x)); };
  step(2000);
  add(41, 0); step(3000);    // 4,9 %
  add(0, 3); step(4000);     // 5,17 %
  add(60, 0); step(5000);    // 4,89 %
  add(0, 3); step(6000);     // 5,2 %
  assert.deepEqual(log, ['+rejects'], 'una sola riga «salute:», nessuna uscita mentre oscilla');
  add(60, 0); step(7000);    // 4,8 %: primo controllo senza
  add(0, 0); step(8000);     // secondo di fila: finisce
  assert.deepEqual(log, ['+rejects', '-rejects']);
  // sotto l'80 % della soglia (4 %) finisce subito
  const g = new FlowHealth({ now: T0 });
  for (let i = 0; i < 940; i++) g.add('accepted', T0); for (let i = 0; i < 60; i++) g.add('rejected', T0);
  assert.deepEqual(g.check(T0 + 1000, c).started.map(a => a.code), ['rejects']);
  for (let i = 0; i < 1000; i++) g.add('accepted', T0 + 1000);   // 3 %
  assert.deepEqual(g.check(T0 + 2000, c).ended, ['rejects']);
});

test('revisione 4: low-rate finisce subito solo con l\'ultimo minuto ≥ 62,5 % della media; reconnects sotto 5', () => {
  const h = new FlowHealth({ now: T0 });
  const feed = (m, n) => { for (let i = 0; i < n; i++) h.add('msg', T0 + m * MIN + i); };
  for (let m = 0; m < 40; m++) feed(m, 400);
  feed(40, 100);
  const at = m => T0 + m * MIN + 1000;
  assert.deepEqual(h.check(at(41), ctx({ lastMessage: at(41) })).started.map(a => a.code), ['low-rate']);
  feed(41, 220);   // 55 % della media: sopra la metà, sotto il 62,5 %
  assert.deepEqual(h.check(at(42), ctx({ lastMessage: at(42) })).ended, [], 'nella banda: resta');
  feed(42, 300);   // 75 %
  assert.deepEqual(h.check(at(43), ctx({ lastMessage: at(43) })).ended, ['low-rate']);
  const r = new FlowHealth({ now: T0 });
  for (let i = 0; i < 7; i++) r.reconnect(T0 + i * 1000);
  assert.deepEqual(r.check(T0 + 10000, ctx({ lastMessage: T0 + 10000 })).started.map(a => a.code), ['reconnects']);
  assert.deepEqual(r.check(T0 + 61 * MIN, ctx({ lastMessage: T0 + 61 * MIN })).ended, ['reconnects'], 'nessuna nell\'ultima ora: subito');
});

test('punto 34: stats con disponibilità da UptimeLog, navi uniche e stato', () => {
  const up = new UptimeLog();
  const h = new FlowHealth({ now: T0 });
  up.up(T0); up.down(T0 + 30 * MIN); up.up(T0 + 40 * MIN);
  const s = h.stats(T0 + HOUR, { uptime: up, unique24h: { n: 28400, partial: true } });
  assert.equal(s.availability24h, 0.8333);
  assert.equal(s.unique24h, 28400);
  assert.equal(s.unique24hPartial, true);
  const none = h.stats(T0 + HOUR);
  assert.equal(none.availability24h, null);
  assert.equal(none.unique24h, null);
  assert.deepEqual(Object.keys(none).sort(), ['alerts', 'availability24h', 'avg24h', 'avg60', 'hours', 'lastMin', 'thisMin', 'minutes',
    'reconnects1h', 'rejectRate1h', 'unique24h', 'unique24hPartial'].sort());
});

test('punto 34: costanti di default (decisione 3)', () => {
  assert.equal(HEALTH_DEFAULTS.silentMs, 90000);
  assert.equal(HEALTH_DEFAULTS.disconnectedMs, 90000);
  assert.equal(HEALTH_DEFAULTS.lowRateMinMinutes, 30);
  assert.equal(HEALTH_DEFAULTS.lowRateMinAvg, 100);
  assert.equal(HEALTH_DEFAULTS.rejectsRate, 0.05);
  assert.equal(HEALTH_DEFAULTS.reconnectsMax, 6);
});

test('health.js è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render e controllato da node --check', () => {
  const ROOT = path.join(__dirname, '..');
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('health.js'), 'Dockerfile COPY');
  const paths = f => [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(x => x.trim()));
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const all = paths(f);
    assert.ok(all.length > 0, `${f}: paths`);
    for (const list of all) assert.ok(list.includes('health.js'), `${f}: health.js in paths`);
  }
  assert.match(read('.github/workflows/test.yml'), /node --check health\.js/);
  assert.match(read('test/api-pagina.test.js'), /'health\.js'/);
});

// --- Pagina: parole e grafico del riquadro «Stato del server» (public/ais-logic.js, sezione del gruppo 5, lotto A) ------
const AL = require('../public/ais-logic');

test('punto 34: healthWords → righe in italiano, avvisi e descrizione del grafico; senza health il testo fisso', () => {
  const minutes = Array.from({ length: 60 }, (_, i) => 3900 + (i % 7) * 100);
  minutes[59] = 4120;
  const w = AL.healthWords({ lastMin: 4120, thisMin: 800, avg60: 4300.4, avg24h: 3950, minutes, hours: [], unique24h: 28400,
    unique24hPartial: false, availability24h: 0.996, reconnects1h: 0, rejectRate1h: 0.004,
    alerts: [{ code: 'silent', since: 1, text: 'Nessun messaggio da aisstream da 3 min' }] });
  assert.deepEqual(w.lines, ['4.120 messaggi al minuto (media dell\'ultima ora 4.300, delle 24 h 3.950)', '28.400 navi nelle ultime 24 h',
    'connessione 99,6 % nelle 24 h', '0,4 % delle posizioni scartate nell\'ultima ora']);
  assert.deepEqual(w.alerts, ['Nessun messaggio da aisstream da 3 min']);
  assert.equal(w.chart, 'Messaggi al minuto nell\'ultima ora: da 3.900 a 4.500, ultimo 4.120');
  const p = AL.healthWords({ lastMin: 0, avg60: null, avg24h: null, minutes: Array(60).fill(0), unique24h: 3, unique24hPartial: true,
    availability24h: 1, reconnects1h: 2, rejectRate1h: null, alerts: [] });
  assert.deepEqual(p.lines, ['0 messaggi al minuto (media dell\'ultima ora n.d., delle 24 h n.d.)', 'almeno 3 navi nelle ultime 24 h',
    'connessione 100 % nelle 24 h', '2 riconnessioni nell\'ultima ora']);
  assert.equal(p.chart, 'Messaggi al minuto nell\'ultima ora: nessun messaggio');
  for (const none of [undefined, null, 'x', 7]) assert.deepEqual(AL.healthWords(none), { lines: ['Il server non dà questi dati.'], alerts: [], chart: null });
  assert.equal(AL.healthWords({ lastMin: 5 }).chart, null, 'senza minutes niente grafico');
  assert.deepEqual(AL.healthWords({ lastMin: 5, alerts: [{ text: 7 }, null, { text: 'ok' }] }).alerts, ['ok']);
});

test('punto 34: sparkPath → percorso SVG nella scala del valore più alto (o della media), media come altezza', () => {
  const s = AL.sparkPath([0, 50, 100], 200, 40, 50);
  assert.equal(s.max, 100);
  assert.equal(s.d, 'M0,39L100,20L200,1');
  assert.equal(s.avgY, 20);
  assert.deepEqual(AL.sparkPath([], 200, 40), { d: '', max: 1, avgY: null });
  assert.equal(AL.sparkPath([0, 0], 100, 40).d, 'M0,39L100,39', 'tutto a zero: linea in basso, scala 1');
  assert.equal(AL.sparkPath([7], 100, 40).d, 'M0,1', 'un solo valore');
  assert.equal(AL.sparkPath([10, 20], 100, 40, 40).max, 40, 'la media più alta dei valori resta nel grafico');
  assert.equal(AL.sparkPath([NaN, 5], 100, 40).d, 'M0,39L100,1', 'valori non validi = 0');
});
