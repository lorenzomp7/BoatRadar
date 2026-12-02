'use strict';
// Cancello delle chiavi di deploy della VM (vm/): ogni chiave pubblica un solo progetto e il compose.yml di un progetto
// non può prendersi la VM o gli altri progetti. Python e bash veri, niente rete; docker compose solo se c'è.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VM = path.join(__dirname, '..', 'vm');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cancello-'));
const py = (args, input) => spawnSync('python3', [path.join(VM, 'cancello.py'), ...args], { input, encoding: input === undefined || typeof input === 'string' ? 'utf8' : undefined });

const ALTRI = 'boatradar,freeway,dressit,quant-trading-system';
function controlla(cfg, { app = 'boatradar', prefix = 'boatradar', dir = '/opt/apps/boatradar' } = {}) {
  const d = tmp();
  const f = path.join(d, 'c.json');
  const out = path.join(d, 'avvio.json');
  fs.writeFileSync(f, JSON.stringify({ name: app, ...cfg }));
  const r = py(['prepara', app, prefix, dir, f, ALTRI, out]);
  return { ok: r.status === 0, err: String(r.stderr), avvio: r.status === 0 ? JSON.parse(fs.readFileSync(out, 'utf8')) : null };
}

const WEB = { web: { name: 'web', ipam: {}, external: true } };
const base = (svc, extra = {}) => ({ networks: WEB, services: { s: { image: 'alpine', networks: { web: null }, ...svc } }, ...extra });

test('cancello: il compose di BoatRadar com\'è oggi passa', () => {
  const r = controlla({
    networks: WEB,
    services: { boatradar: { restart: 'unless-stopped', container_name: 'boatradar', command: null, entrypoint: null,
      environment: { A: 'b' }, mem_limit: '1073741824', networks: { web: null }, stop_grace_period: '20s',
      volumes: [{ type: 'volume', source: 'boatradar-data', target: '/data', volume: {} }],
      build: { context: '/opt/apps/boatradar', dockerfile: 'Dockerfile' } } },
    volumes: { 'boatradar-data': { name: 'boatradar_boatradar-data' } },
  });
  assert.ok(r.ok, r.err);
});

test('cancello: niente privilegi, porte, rete o processi della VM, capacità in più', () => {
  for (const svc of [{ privileged: true }, { ports: [{ target: 22, published: '22' }] }, { network_mode: 'host' },
    { pid: 'host' }, { cap_add: ['SYS_ADMIN'] }, { devices: [{ source: '/dev/sda', target: '/dev/sda' }] },
    { security_opt: ['apparmor:unconfined'] }, { userns_mode: 'host' }, { volumes_from: ['caddy'] }, { cgroup: 'host' }]) {
    assert.ok(!controlla(base(svc)).ok, JSON.stringify(svc));
  }
});

test('cancello: niente cartelle della VM né docker.sock montati', () => {
  for (const source of ['/', '/var/run/docker.sock', '/opt/apps/freeway', '/opt/apps/boatradar']) {
    assert.ok(!controlla(base({ volumes: [{ type: 'bind', source, target: '/x' }] })).ok, source);
  }
});

test('cancello: volumi e reti solo del progetto', () => {
  const vol = (v) => base({ volumes: [{ type: 'volume', source: 'dati', target: '/d', volume: {} }] }, { volumes: { dati: v } });
  assert.ok(controlla(vol({ name: 'boatradar_dati' })).ok);
  assert.ok(!controlla(vol({ name: 'freeway_freeway-data' })).ok, 'volume di un altro progetto');
  assert.ok(!controlla(vol({ name: 'freeway_freeway-data', external: true })).ok, 'volume esterno');
  assert.ok(!controlla(vol({ name: 'boatradar_dati', driver_opts: { type: 'none', o: 'bind', device: '/' } })).ok, 'driver_opts');
  const rete = { networks: { ...WEB, altra: { name: 'bridge', external: true } } };
  assert.ok(!controlla({ ...base({ networks: { altra: null } }), ...rete }).ok, 'rete esterna diversa da web');
});

test('cancello: nomi dei container e build dentro la cartella del progetto', () => {
  assert.ok(!controlla(base({ container_name: 'freeway-api' })).ok);
  assert.ok(controlla(base({ container_name: 'boatradar-worker' })).ok);
  assert.ok(!controlla(base({ build: { context: '/etc' } })).ok);
  assert.ok(!controlla(base({ build: { context: 'https://github.com/x/y.git' } })).ok);
  assert.ok(!controlla(base({ build: { context: '/opt/apps/boatradar', network: 'host' } })).ok);
  assert.ok(!controlla(base({ build: { context: '/opt/apps/boatradar', privileged: true } })).ok);
  assert.ok(!controlla(base({ labels: { 'com.docker.compose.project': 'freeway' } })).ok);
  assert.ok(!controlla({ ...base({}), name: 'freeway' }).ok, 'nome del progetto diverso');
});

test('cancello: niente furto del traffico o delle immagini degli altri progetti (revisione 1)', () => {
  assert.ok(!controlla(base({ networks: { web: { aliases: ['dressit-api'] } } })).ok, 'alias sulla rete web');
  assert.ok(!controlla(base({ networks: { web: { ipv4_address: '172.18.0.2' } } })).ok, 'indirizzo fisso');
  assert.ok(!controlla({ networks: WEB, services: { 'dressit-api': { image: 'alpine', networks: { web: null } } } }).ok, 'nome di servizio di un altro progetto');
  assert.ok(!controlla({ networks: WEB, services: { caddy: { image: 'alpine', networks: { web: null } } } }).ok, 'nome caddy');
  assert.ok(controlla({ networks: WEB, services: { api: { image: 'alpine', networks: { web: null } } } }).ok, 'nome generico');
  const ctx = { context: '/opt/apps/boatradar' };
  assert.ok(!controlla(base({ build: ctx, image: 'postgres:16-alpine' })).ok, 'build che sovrascrive un\'immagine');
  assert.ok(!controlla(base({ build: ctx, image: 'caddy:2' })).ok);
  assert.ok(controlla(base({ build: ctx, image: 'boatradar-server' })).ok);
  assert.ok(!controlla(base({ build: { ...ctx, tags: ['dressit-api'] } })).ok, 'build.tags');
  assert.ok(!controlla(base({ build: { ...ctx, dockerfile: '../freeway/deploy/.env' } })).ok, 'Dockerfile fuori dalla cartella');
  assert.ok(!controlla({ ...base({}), networks: { ...WEB, n: { name: 'boatradar_n', ipam: { config: [{ subnet: '169.254.169.0/24' }] } } } }).ok, 'ipam');
  assert.ok(!controlla(base({ mem_limit: String(8 * 1024 ** 3) })).ok, 'oltre 3 GB');
  assert.ok(!controlla(base({ ulimits: { nofile: 1048576 } })).ok, 'ulimits');
});

test('cancello: la configurazione avviata ha i limiti del cancello', () => {
  const r = controlla(base({ profiles: ['backup'], cap_drop: ['SYS_ADMIN'] }));
  assert.ok(r.ok, r.err);
  const s = r.avvio.services.s;
  assert.deepStrictEqual(s.cap_drop, ['SYS_ADMIN', 'NET_RAW']);
  assert.strictEqual(s.pids_limit, 1024);
  assert.strictEqual(s.mem_limit, String(1024 ** 3));
  assert.deepStrictEqual(s.logging, { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '3' } });
  assert.strictEqual(s.profiles, undefined, 'servizi dei profili attivi: partono tutti');
  assert.strictEqual(controlla(base({ cap_drop: ['ALL'], mem_limit: '268435456' })).avvio.services.s.mem_limit, '268435456');
});

test('cancello: chiavi non previste rifiutate (elenco chiuso)', () => {
  assert.ok(!controlla(base({ qualcosa_di_nuovo: true })).ok);
  assert.ok(!controlla({ ...base({}), secrets: { s: { file: '/etc/shadow' } } }).ok);
});

test('cancello: il pacchetto non esce dalla sua cartella', () => {
  const mk = (code) => spawnSync('python3', ['-c', `import tarfile,io,sys
b=io.BytesIO()
with tarfile.open(fileobj=b,mode='w:gz') as t:
${code}
sys.stdout.buffer.write(b.getvalue())`]).stdout;
  const file = (n) => `    ti=tarfile.TarInfo(${JSON.stringify(n)}); ti.size=1; t.addfile(ti, io.BytesIO(b'x'))`;
  const ok = mk([file('deploy/compose.yml'), file('server.js')].join('\n'));
  const d = tmp();
  assert.strictEqual(py(['estrai', d], ok).status, 0);
  assert.ok(fs.existsSync(path.join(d, 'deploy', 'compose.yml')));
  for (const bad of [file('../fuori'), file('/etc/fuori'),
    "    ti=tarfile.TarInfo('l'); ti.type=tarfile.SYMTYPE; ti.linkname='/etc/passwd'; t.addfile(ti)"]) {
    const e = tmp();
    assert.notStrictEqual(py(['estrai', e], mk(bad)).status, 0, bad);
    assert.deepStrictEqual(fs.readdirSync(e), []);
  }
  assert.notStrictEqual(py(['estrai', tmp()], Buffer.from('non è un tar')).status, 0);
});

test('cancello: una chiave risponde solo «check» e «deploy» del suo progetto', () => {
  const run = (app, cmd) => spawnSync('bash', [path.join(VM, 'cancello.sh'), app], { env: { ...process.env, SSH_ORIGINAL_COMMAND: cmd }, encoding: 'utf8' });
  assert.strictEqual(run('freeway', 'check').stdout.trim(), 'cancello: freeway');
  for (const cmd of ['', 'id', 'bash -i', 'check; id', 'deploy boatradar', 'rsync --server . /']) {
    assert.strictEqual(run('freeway', cmd).status, 2, cmd);
  }
  assert.strictEqual(run('x;id', 'check').status, 2);
});

test('cancello: deploy-gate-add-key limita la chiave e non chiude fuori Lorenzo', () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, 'conf'));
  fs.writeFileSync(path.join(d, 'conf', 'freeway.conf'), 'HOST=x\n');
  const key = (c) => `ssh-ed25519 ${Buffer.from(String(Math.random()).repeat(4)).toString('base64').replace(/=+$/, '')} ${c}`;
  const mio = key('lorenzo');
  const fw = key('freeway_deploy');
  const ak = path.join(d, 'authorized_keys');
  fs.writeFileSync(ak, `${mio}\n${fw}\n`);
  const admin = path.join(d, 'admin-keys');
  const add = (app, input) => spawnSync('bash', [path.join(VM, 'aggiungi-chiave.sh'), app], { input, encoding: 'utf8', env: { ...process.env, AUTHORIZED_KEYS: ak, GATE_CONF_DIR: path.join(d, 'conf'), GATE_ADMIN_KEYS: admin } });
  const r = add('freeway', `﻿${fw}\r\n`);
  assert.strictEqual(r.status, 0, r.stderr);
  const righe = fs.readFileSync(ak, 'utf8').trim().split('\n');
  assert.deepStrictEqual(righe, [mio, `restrict,command="/usr/local/sbin/deploy-gate freeway" ${fw}`]);
  assert.strictEqual(fs.readFileSync(admin, 'utf8').trim(), mio.split(' ')[1], 'la chiave di Lorenzo è registrata come amministrazione');
  assert.notStrictEqual(add('freeway', mio).status, 0, 'la chiave di Lorenzo non si lega');
  const dr = key('dressit_deploy');
  fs.appendFileSync(ak, `${dr}\n`);
  fs.writeFileSync(path.join(d, 'conf', 'dressit.conf'), 'HOST=x\n');
  assert.strictEqual(add('dressit', dr).status, 0, 'un\'altra chiave di progetto si lega');
  assert.notStrictEqual(add('dressit', mio).status, 0, 'neanche con altre chiavi senza limiti in giro');
  assert.notStrictEqual(add('boatradar', fw).status, 0, 'progetto senza configurazione');
  assert.notStrictEqual(add('freeway', 'ssh-ed25519 AAAA x').status, 0);
  assert.notStrictEqual(add('freeway', `${fw}\n${mio}`).status, 0, 'una sola chiave per volta');
});

test('cancello: un file per progetto con indirizzo, container e prefisso validi', () => {
  const dir = path.join(VM, 'progetti');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.conf'));
  assert.ok(files.includes('boatradar.conf'));
  for (const f of files) {
    const app = f.replace(/\.conf$/, '');
    const v = Object.fromEntries(fs.readFileSync(path.join(dir, f), 'utf8').split('\n')
      .filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1)]));
    assert.match(v.HOST, /^[a-z0-9][a-z0-9.-]+\.sslip\.io$/, f);
    assert.match(v.PREFIX, /^[a-z][a-z0-9-]{1,30}$/, f);
    assert.ok(new RegExp(`^${v.PREFIX}(-[a-z0-9-]+)?:[0-9]{2,5}$`).test(v.UPSTREAM), `${f}: UPSTREAM`);
    assert.match(app, /^[a-z][a-z0-9-]{1,30}$/);
  }
});

test('cancello: il compose vero di BoatRadar passa (con docker compose, se c\'è)', (t) => {
  const v = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (v.status !== 0) return t.skip('docker compose non disponibile');
  const root = path.join(__dirname, '..');
  const d = tmp();
  const env = path.join(d, '.env');
  fs.writeFileSync(env, "AISSTREAM_KEY='a$b'\n");
  const c = spawnSync('docker', ['compose', '-p', 'boatradar', '-f', path.join(root, 'deploy', 'compose.yml'), '--env-file', env, 'config', '--format', 'json'], { encoding: 'utf8' });
  assert.strictEqual(c.status, 0, c.stderr);
  const f = path.join(d, 'c.json');
  fs.writeFileSync(f, c.stdout);
  const out = path.join(d, 'avvio.json');
  const r = py(['prepara', 'boatradar', 'boatradar', root, f, ALTRI, out]);
  assert.strictEqual(r.status, 0, r.stderr);
  // la configurazione con i limiti si rilegge uguale: «up -f avvio.json» avvia proprio quella controllata
  const rt = spawnSync('docker', ['compose', '-p', 'boatradar', '-f', out, 'config', '--format', 'json'], { encoding: 'utf8' });
  assert.strictEqual(rt.status, 0, rt.stderr);
  assert.deepStrictEqual(JSON.parse(rt.stdout), JSON.parse(fs.readFileSync(out, 'utf8')));
});

test('cancello: un env_file che non si legge ferma «config» (sulla VM lo legge cg-<progetto>)', (t) => {
  // deploy.sh legge il compose come utente cg-<progetto>: qui basta vedere che env_file finisce in environment,
  // cioè che il controllo vero è il permesso di lettura (provato sulla VM), non il controllo del JSON
  const v = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (v.status !== 0) return t.skip('docker compose non disponibile');
  const d = tmp();
  fs.mkdirSync(path.join(d, 'deploy'));
  fs.writeFileSync(path.join(d, 'deploy', 'compose.yml'), 'services:\n  a:\n    image: alpine\n    env_file: /nonesiste/altro/.env\n');
  const c = spawnSync('docker', ['compose', '-p', 'boatradar', '-f', path.join(d, 'deploy', 'compose.yml'), 'config', '--format', 'json'], { encoding: 'utf8' });
  assert.notStrictEqual(c.status, 0, 'un env_file che non si legge ferma «config»');
});
