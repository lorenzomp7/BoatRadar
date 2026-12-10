// Controllo delle chiavi nei file (Piano 97): scripts/controlla_segreti.py sulla repo deve dire OK, e il workflow
// segreti.yml deve farlo girare su ogni push e pull request. La prova completa dello script (chiavi che lo fermano e
// valori che passano) è scripts/test_controlla_segreti.sh, lanciata dal workflow.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'controlla_segreti.py');
const WF = path.join(ROOT, '.github', 'workflows', 'segreti.yml');

// il primo Python 3 disponibile: python3, python o py -3 (Windows)
function findPython() {
  for (const [cmd, ...pre] of [['python3'], ['python'], ['py', '-3']]) {
    const r = spawnSync(cmd, [...pre, '-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '3') return [cmd, ...pre];
  }
  return null;
}
const py = findPython();
const run = (...args) => spawnSync(py[0], [...py.slice(1), '-I', SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });

test('controlla_segreti.py: nessuna chiave nei file tracciati', { skip: !py && 'serve Python 3 (c\'è in CI)' }, () => {
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^OK: nessuna chiave in \d+ file controllati \(\d+ eccezioni usate\)$/m);
});

test('controlla_segreti.py: --versione e --modelli', { skip: !py && 'serve Python 3 (c\'è in CI)' }, () => {
  const v = run('--versione');
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /^controlla_segreti\.py \d+ \(/);
  const m = run('--modelli');
  assert.equal(m.status, 0, m.stderr);
  for (const tipo of ['chiave privata', 'token GitHub', 'chiave Google', 'token Open Waters', 'segreto assegnato',
    'aisstream-key.txt']) assert.ok(m.stdout.includes(tipo), tipo);
});

test('segreti.yml: ogni push e pull request, sola lettura, script e prova', () => {
  const wf = fs.readFileSync(WF, 'utf8');
  assert.match(wf, /^on:\n(?:  .*\n)*  push:\s*\n/m);
  assert.match(wf, /^  pull_request:/m);
  assert.match(wf, /^permissions:\n  contents: read$/m);
  assert.match(wf, /^\s+run: python3 -I scripts\/controlla_segreti\.py$/m);
  assert.match(wf, /^\s+run: bash scripts\/test_controlla_segreti\.sh$/m);
  assert.doesNotMatch(wf, /branches:/, 'tutti i rami');
});

test('controlla_segreti.py: solo libreria standard', () => {
  const src = fs.readFileSync(SCRIPT, 'utf8');
  const mods = [...src.matchAll(/^(?:import (\w+)|from (\w+) import)/gm)].map(m => m[1] || m[2]);
  assert.deepEqual([...new Set(mods)].sort(), ['argparse', 'collections', 'fnmatch', 'pathlib', 're', 'subprocess', 'sys']);
});
