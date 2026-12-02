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

function controlla(cfg, { app = 'boatradar', prefix = 'boatradar', dir = '/opt/apps/boatradar' } = {}) {
  const d = tmp();
  const f = path.join(d, 'c.json');
  fs.writeFileSync(f, JSON.stringify({ name: app, ...cfg }));
  const r = py(['controlla', app, prefix, dir, f]);
  return { ok: r.status === 0, err: String(r.stderr) };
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
  const add = (app, input) => spawnSync('bash', [path.join(VM, 'aggiungi-chiave.sh'), app], { input, encoding: 'utf8', env: { ...process.env, AUTHORIZED_KEYS: ak, GATE_CONF_DIR: path.join(d, 'conf') } });
  const r = add('freeway', `﻿${fw}\r\n`);
  assert.strictEqual(r.status, 0, r.stderr);
  const righe = fs.readFileSync(ak, 'utf8').trim().split('\n');
  assert.deepStrictEqual(righe, [mio, `restrict,command="/usr/local/sbin/deploy-gate freeway" ${fw}`]);
  assert.notStrictEqual(add('freeway', mio).status, 0, 'la chiave di Lorenzo è l\'ultima senza limiti');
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
  const r = py(['controlla', 'boatradar', 'boatradar', root, f]);
  assert.strictEqual(r.status, 0, r.stderr);
});
