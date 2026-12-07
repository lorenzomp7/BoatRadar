// Guardia della sentinella (guardia-sentinella.yml): lo script del passo gira davvero, con gh, date e sleep finti.
// Caso del 07/12/2026 (QuantTradingSystem, stessa guardia): un'esecuzione della sentinella resta «Pending — waiting for
// another serialized run» senza nessuna in corso. Tiene occupato il gruppo di concurrency: ogni esecuzione nuova le si
// mette dietro e annulla quella che aspettava prima. La guardia deve annullare quella bloccata (annullamento forzato se
// quello normale non basta) e solo dopo avviarne una nuova.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, '.github/workflows/guardia-sentinella.yml');
const has = cmd => spawnSync('bash', ['-c', `command -v ${cmd}`]).status === 0;
const skip = !(spawnSync('bash', ['-c', 'true']).status === 0 && has('jq')) && 'servono bash e jq (ci sono in CI)';

const FAKE = {
  gh: String.raw`#!/usr/bin/env bash
# gh finto per i test della guardia: stato delle esecuzioni in $STATE/runs.json, chiamate in $STATE/calls.log
echo "$*" >> "$STATE/calls.log"
R="$STATE/runs.json"
jqarg() { local a; while [ $# -gt 0 ]; do if [ "$1" = "--jq" ]; then echo "$2"; return; fi; shift; done; }
setst() { jq --argjson id "$1" --arg s "$2" 'map(if .databaseId == $id then .status = $s else . end)' "$R" > "$R.t" && mv "$R.t" "$R"; }
case "$1 $2" in
  "run list") jq -r "$(jqarg "$@")" "$R" ;;
  "run view") jq -r --argjson id "$3" '.[] | select(.databaseId == $id)' "$R" | jq -r "$(jqarg "$@")" ;;
  "run cancel") [ -n "$CANCEL_STUCK" ] || setst "$3" completed ;;
  "api -X") id="$(sed -E 's#.*/runs/([0-9]+)/force-cancel#\1#' <<< "$4")"; setst "$id" completed ;;
  "workflow run")
    n=$(( $(jq 'map(.databaseId) | max // 0' "$R") + 1 ))
    if [ "$(jq '[.[] | select(.status == "pending" or .status == "queued")] | length' "$R")" -gt 0 ]; then s=pending; else s=in_progress; fi
    jq --argjson id "$n" --arg s "$s" '[{databaseId: $id, status: $s}] + .' "$R" > "$R.t" && mv "$R.t" "$R" ;;
  "repo view") echo true ;;
  "issue list") echo "" ;;
  "issue create") : ;;
  *) echo "gh finto: comando non previsto: $*" >&2; exit 2 ;;
esac
`,
  date: String.raw`#!/usr/bin/env bash
if [ "$1" = "+%s" ]; then cat "$STATE/clock"; else exec /bin/date "$@"; fi
`,
  sleep: String.raw`#!/usr/bin/env bash
echo $(( $(cat "$STATE/clock") + $1 )) > "$STATE/clock"
`,
};

// il blocco «run: |» del passo della guardia, senza il rientro dello YAML
function script() {
  const lines = fs.readFileSync(WF, 'utf8').split('\n');
  const i = lines.findIndex(l => l.trim() === 'run: |');
  const out = [];
  for (const l of lines.slice(i + 1)) {
    if (l.trim() && !l.startsWith(' '.repeat(10))) break;
    out.push(l.slice(10));
  }
  return out.join('\n') + '\n';
}

function run(runs, { dopo = '', cancelStuck = false, giri = 12 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guardia-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    for (const [name, body] of Object.entries(FAKE)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'runs.json'), JSON.stringify(runs));
    fs.writeFileSync(path.join(dir, 'clock'), '1000000');
    fs.writeFileSync(path.join(dir, 'calls.log'), '');
    fs.writeFileSync(path.join(dir, 'guardia.sh'), script());
    const env = {
      ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, STATE: dir,
      GH_REPO: 'lorenzomp7/BoatRadar', OWNER: 'lorenzomp7', RAMO: 'main', DOPO: dopo,
      TITOLO: 'Sentinella ferma: non riparte da sola', GIRI: String(giri), PAUSA: '300',
    };
    delete env.CANCEL_STUCK;
    if (cancelStuck) env.CANCEL_STUCK = '1';
    const p = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', path.join(dir, 'guardia.sh')],
      { env, encoding: 'utf8', timeout: 60000 });
    const calls = fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean);
    return { code: p.status, out: p.stdout + p.stderr, calls };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const DISPATCH = 'workflow run sentinella.yml --ref main';

test('guardia: annulla l\'esecuzione in attesa bloccata e poi ne avvia una nuova (07/12/2026)', { skip }, () => {
  const r = run([{ databaseId: 32, status: 'pending' }, { databaseId: 31, status: 'completed' }], { dopo: '31' });
  assert.equal(r.code, 0, r.out);
  assert.ok(r.calls.includes('run cancel 32'), r.calls.join('\n'));
  assert.ok(r.calls.indexOf('run cancel 32') < r.calls.indexOf(DISPATCH));
  assert.ok(!r.calls.some(c => c.includes('force-cancel')));
  assert.ok(!r.calls.some(c => c.startsWith('issue create')));
});

test('guardia: se l\'annullamento normale non basta usa quello forzato', { skip }, () => {
  const r = run([{ databaseId: 32, status: 'pending' }], { dopo: '31', cancelStuck: true });
  assert.equal(r.code, 0, r.out);
  const forzato = 'api -X POST repos/lorenzomp7/BoatRadar/actions/runs/32/force-cancel';
  assert.ok(r.calls.includes(forzato), r.calls.join('\n'));
  assert.ok(r.calls.indexOf(forzato) < r.calls.indexOf(DISPATCH));
});

test('guardia: in attesa da meno di 15 minuti non tocca niente', { skip }, () => {
  const r = run([{ databaseId: 40, status: 'pending' }], { giri: 2 });
  assert.equal(r.code, 1);
  assert.ok(!r.calls.some(c => c.startsWith('run cancel') || c.includes('force-cancel') || c.startsWith('workflow run')));
  assert.ok(r.calls.some(c => c.startsWith('issue create')));
});

test('guardia: senza esecuzioni ne avvia una, con una in corso esce subito', { skip }, () => {
  let r = run([{ databaseId: 31, status: 'completed' }]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.filter(c => c === DISPATCH).length, 1);
  assert.ok(!r.calls.some(c => c.startsWith('run cancel')));
  r = run([{ databaseId: 36, status: 'in_progress' }, { databaseId: 37, status: 'pending' }]);
  assert.equal(r.code, 0);
  assert.ok(!r.calls.some(c => c.startsWith('run cancel') || c.startsWith('workflow run')));
});

test('guardia: l\'esecuzione che l\'ha avviata (DOPO) non conta e non si annulla', { skip }, () => {
  const r = run([{ databaseId: 37, status: 'pending' }, { databaseId: 36, status: 'in_progress' }], { dopo: '36' });
  assert.ok(!r.calls.some(c => c === 'run cancel 36' || c.includes('/runs/36/')));
});
