// Gruppo 5, lotto A, punto 54: diretta con Server-Sent Events, parte pura (stream.js: sseFrame, StreamHub con l'ora finta).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sseFrame, StreamHub, STREAM_DEFAULTS } = require('../stream');

const T = 1_800_000_000_000;
// connessione finta: testo scritto, chiusa, lenta a comando
const conn = () => ({ out: [], ended: false, isSlow: false, write(t) { this.out.push(t); }, end() { this.ended = true; }, slow() { return this.isSlow; },
  events() { return this.out.join('').split('\n\n').filter(Boolean).map(b => Object.fromEntries(b.split('\n').map(l => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]))); } });
const body = (rows, removed = [], time = T) => ({ fmt: 2, full: false, time, rows, removed });
const status = () => ({ connected: true });

test('punto 54: sseFrame → righe event/id/data con il JSON su una riga sola', () => {
  assert.equal(sseFrame('delta', { a: 'x\ny', b: [1, 2] }, 123), 'event: delta\nid: 123\ndata: {"a":"x\\ny","b":[1,2]}\n\n');
  assert.equal(sseFrame('ping', { time: 5 }), 'event: ping\ndata: {"time":5}\n\n');
  assert.doesNotMatch(sseFrame('delta', { t: 'a\rb c' }).split('\n')[1], /\r/);
});

test('punto 54: due connessioni della stessa vista → un compute per push, un solo testo scritto a tutte', () => {
  const hub = new StreamHub({ max: 10, pushMs: 5000, pingMs: 25000, maxMs: 1800000 });
  const a = conn(), b = conn(), c = conn();
  assert.equal(hub.add('k1', { v: 1 }, a, T), true);
  assert.equal(hub.add('k1', { v: 1 }, b, T + 2000), true);
  assert.equal(hub.add('k2', { v: 2 }, c, T + 2000), true);
  const calls = [];
  const compute = (params, since, now) => { calls.push([params.v, since, now]); return body(params.v === 1 ? [[1, 2, 3]] : [], [], now); };
  hub.tick(T + 4000, compute, status);
  assert.deepEqual(calls, [], 'prima di pushMs nessun calcolo');
  hub.tick(T + 5000, compute, status);
  assert.deepEqual(calls, [[1, T, T + 5000]], 'k1: da T (ingresso del primo, ≤ ingresso del secondo); k2 non ancora');
  assert.equal(a.out.length, 1);
  assert.equal(b.out[0], a.out[0], 'stesso testo');
  assert.equal(a.events()[0].event, 'delta');
  assert.equal(a.events()[0].id, String(T + 5000));
  assert.deepEqual(JSON.parse(a.events()[0].data).rows, [[1, 2, 3]]);
  hub.tick(T + 7000, compute, status);
  assert.deepEqual(calls.slice(1), [[2, T + 2000, T + 7000]], 'k2: nessun evento senza cambi');
  assert.equal(c.out.length, 0);
  hub.tick(T + 10000, compute, status);
  assert.deepEqual(calls[2], [1, T + 5000, T + 10000], 'il gruppo riparte dall\'ultimo push');
  const s = hub.stats();
  assert.equal(s.conns, 3);
  assert.equal(s.groups, 2);
  assert.equal(s.pushes, 3);
  assert.equal(s.events, 2, 'eventi scritti (un evento per gruppo, non per connessione)');
  assert.equal(s.bytes, Buffer.byteLength(a.out.join('')) + Buffer.byteLength(b.out.join('')));
});

test('punto 54: chi entra dopo in un gruppo riceve dal suo ultimo push (righe in più, mai cambi persi)', () => {
  const hub = new StreamHub({ max: 10, pushMs: 5000, pingMs: 25000, maxMs: 1800000 });
  const a = conn(), b = conn();
  hub.add('k', {}, a, T);
  const sinces = [];
  hub.tick(T + 5000, (p, since, now) => { sinces.push(since); return body([], [], now); }, status);
  hub.add('k', {}, b, T + 7000);
  hub.tick(T + 10000, (p, since, now) => { sinces.push(since); return body([[9]], [], now); }, status);
  assert.deepEqual(sinces, [T, T + 5000]);
  assert.ok(sinces[1] <= T + 7000);
  assert.equal(b.out.length, 1);
});

test('punto 54: ping dopo pingMs senza eventi, con time = fin dove la connessione ha tutti i cambi', () => {
  const hub = new StreamHub({ max: 10, pushMs: 5000, pingMs: 25000, maxMs: 1800000 });
  const a = conn();
  hub.add('k', {}, a, T);
  const none = (p, since, now) => body([], [], now);
  for (let t = T + 5000; t < T + 25000; t += 5000) hub.tick(t, none, status);
  assert.equal(a.out.length, 0);
  hub.tick(T + 25000, none, status);
  const ev = a.events();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].event, 'ping');
  assert.deepEqual(JSON.parse(ev[0].data), { time: T + 25000, status: { connected: true } });
  hub.tick(T + 30000, none, status);
  assert.equal(a.events().length, 1, 'il prossimo ping 25 s dopo');
  assert.equal(hub.stats().pings, 1);
});

test('punto 54: campione → event sampled e il gruppo si chiude; bye dopo maxMs', () => {
  const hub = new StreamHub({ max: 10, pushMs: 5000, pingMs: 25000, maxMs: 60000 });
  const a = conn(), b = conn(), c = conn();
  hub.add('k', {}, a, T); hub.add('k', {}, b, T); hub.add('z', {}, c, T);
  hub.tick(T + 5000, (p, since, now) => (p === undefined ? null : null), status);
  assert.equal(a.events()[0].event, 'sampled');
  assert.ok(a.ended && b.ended && c.ended);
  assert.equal(hub.stats().conns, 0);
  assert.equal(hub.stats().closed.sampled, 3);
  const d = conn();
  hub.add('k', {}, d, T);
  for (let t = T + 5000; t <= T + 60000; t += 5000) hub.tick(t, (p, s, now) => body([], [], now), status);
  assert.equal(d.events().at(-1).event, 'bye');
  assert.ok(d.ended);
  assert.equal(hub.stats().closed.bye, 1);
});

test('punto 54: oltre max add → false; connessione lenta chiusa; remove dal client', () => {
  const hub = new StreamHub({ max: 2, pushMs: 5000, pingMs: 25000, maxMs: 1800000 });
  const a = conn(), b = conn(), c = conn();
  assert.equal(hub.add('k', {}, a, T), true);
  assert.equal(hub.add('k', {}, b, T), true);
  assert.equal(hub.add('k', {}, c, T), false);
  b.isSlow = true;
  b.destroy = function () { this.destroyed = true; };
  hub.tick(T + 5000, (p, s, now) => body([[1]], [], now), status);
  assert.ok(b.destroyed, 'revisione 3: la lenta si distrugge (gzip e socket), non si chiude con calma');
  assert.ok(!b.ended);
  assert.equal(b.out.length, 0, 'alla lenta niente più testo');
  assert.equal(a.out.length, 1);
  assert.equal(hub.stats().closed.slow, 1);
  hub.remove(a);
  hub.remove(a);   // due volte: niente
  assert.equal(hub.stats().conns, 0);
  assert.equal(hub.stats().groups, 0);
  assert.equal(hub.stats().closed.client, 1);
  assert.equal(hub.add('k', {}, c, T), true, 'di nuovo posto');
});

test('punto 54: oltre maxGroups gruppi una vista nuova → add false; una vista già aperta entra ancora', () => {
  const hub = new StreamHub({ max: 10, maxGroups: 2 });
  assert.equal(hub.add('a', {}, conn(), T), true);
  assert.equal(hub.add('b', {}, conn(), T), true);
  assert.equal(hub.add('c', {}, conn(), T), false, 'terzo gruppo: no (un calcolo in più ogni push)');
  assert.equal(hub.add('a', {}, conn(), T), true, 'stessa vista: sì');
  assert.equal(hub.canAdd('c'), false);
  assert.equal(hub.canAdd('b'), true);
});

test('revisione 1: tetto di tempo per tick → compute da 10 ms e 10 gruppi in scadenza: al più 3 per tick, gli altri al tick dopo', () => {
  let clock = 0;
  const hub = new StreamHub({ max: 100, maxGroups: 100, pushMs: 5000, pingMs: 25000, maxMs: 1800000, budgetMs: 25, perfNow: () => clock });
  for (let i = 0; i < 10; i++) hub.add('k' + i, { i }, conn(), T + i);   // lastT crescenti: k0 il più vecchio
  const done = [];
  const compute = (p, since, now) => { clock += 10; done.push([p.i, since, now]); return body([], [], now); };
  hub.tick(T + 6000, compute, status);
  assert.deepEqual(done.map(d => d[0]), [0, 1, 2], 'i più vecchi prima, stop oltre 25 ms (10 + 10 + 10)');
  hub.tick(T + 7000, compute, status);
  assert.deepEqual(done.slice(3).map(d => d[0]), [3, 4, 5], 'il tick dopo i rimasti, sempre dal più vecchio');
  assert.equal(done[3][1], T + 3, 'il delta del rimasto copre dal suo lastT: nessun cambio perso');
  hub.tick(T + 8000, compute, status);
  hub.tick(T + 9000, compute, status);
  assert.deepEqual(done.map(d => d[0]), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(hub.stats().deferred, 7 + 4 + 1, 'gruppi rimandati per tetto di tempo');
  // un solo gruppo lento va calcolato comunque (almeno uno per tick)
  const slow = new StreamHub({ pushMs: 5000, budgetMs: 25, perfNow: () => clock });
  slow.add('a', { i: 'a' }, conn(), T);
  const before = done.length;
  slow.tick(T + 5000, (p, s2, now) => { clock += 100; done.push([p.i]); return body([], [], now); }, status);
  assert.equal(done.length, before + 1);
});

test('punto 54: costanti di default (decisione 1) e max 0 = spenta', () => {
  assert.deepEqual({ ...STREAM_DEFAULTS }, { max: 200, maxGroups: 20, pushMs: 10000, pingMs: 25000, maxMs: 1800000, budgetMs: 25 });
  assert.equal(new StreamHub({ max: 0 }).add('k', {}, conn(), T), false);
});

test('stream.js è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render e controllato da node --check', () => {
  const ROOT = path.join(__dirname, '..');
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('stream.js'), 'Dockerfile COPY');
  const paths = f => [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(x => x.trim()));
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const all = paths(f);
    assert.ok(all.length > 0, `${f}: paths`);
    for (const list of all) assert.ok(list.includes('stream.js'), `${f}: stream.js in paths`);
  }
  assert.match(read('.github/workflows/test.yml'), /node --check stream\.js/);
  assert.match(read('test/api-pagina.test.js'), /'stream\.js'/);
});

test('punto 54: Caddy con stream_close_delay (decisione 1), niente flush_interval; Render con STREAM_MAX "0"', () => {
  const ROOT = path.join(__dirname, '..');
  // dal 02/12/2026 il sito di Caddy lo scrive il cancello della VM (vm/deploy.sh) da vm/progetti/boatradar.conf
  const conf = fs.readFileSync(path.join(ROOT, 'vm/progetti/boatradar.conf'), 'utf8');
  assert.match(conf, /^STREAM_CLOSE_DELAY=5m$/m);
  const gate = fs.readFileSync(path.join(ROOT, 'vm/deploy.sh'), 'utf8');
  assert.match(gate, /reverse_proxy %s \{\\n\\t\\tstream_close_delay %s\\n\\t\}/);
  for (const f of [gate, fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-backend.yml'), 'utf8')]) {
    assert.doesNotMatch(f, /flush_interval/);
  }
  const render = fs.readFileSync(path.join(ROOT, 'render.yaml'), 'utf8');
  assert.match(render, /- key: STREAM_MAX\n\s+value: "0"/);
});
