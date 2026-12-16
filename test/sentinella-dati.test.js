// Piano 107.5: la sentinella apre una issue sua («dati Wikidata non aggiornati») quando /api/status della VM dice
// navi.wikidata.stale e la chiude quando torna false; con la VM giù o con un server che non lo dice non fa niente.
// Le funzioni dello script (issue, dati_vecchi, controlla_dati) girano davvero con curl e gh finti (jq è quello vero).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const WF = fs.readFileSync(path.join(__dirname, '..', '.github/workflows/sentinella.yml'), 'utf8');
const has = cmd => spawnSync('bash', ['-c', `command -v ${cmd}`]).status === 0;
const skip = !(has('bash') && has('jq')) && 'servono bash e jq (ci sono in CI)';

// funzione di shell `nome() { … }` del passo, senza il rientro dello YAML (10 spazi); finisce alla `}` allo stesso rientro
function fn(name) {
  const lines = WF.split('\n');
  const i = lines.findIndex(l => l.startsWith(`          ${name}() {`));
  assert.ok(i >= 0, name);
  const out = [];
  for (const l of lines.slice(i)) { out.push(l.slice(10)); if (l === '          }') break; }
  return out.join('\n');
}

const FAKE = {
  curl: `#!/usr/bin/env bash\nif [ -n "$CURL_FAIL" ]; then exit 22; fi\ncat "$STATE/status.json"\n`,
  gh: String.raw`#!/usr/bin/env bash
echo "$*" >> "$STATE/calls.log"
case "$1 $2" in
  "repo view") echo true ;;
  "issue list") [ -n "$OPEN" ] && echo "$OPEN" || true ;;
  "issue create"|"issue close") : ;;
  *) echo "gh finto: comando non previsto: $*" >&2; exit 2 ;;
esac
`,
};

function run(status, { open = '', curlFail = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sent-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    for (const [n, b] of Object.entries(FAKE)) fs.writeFileSync(path.join(bin, n), b, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'status.json'), typeof status === 'string' ? status : JSON.stringify(status));
    fs.writeFileSync(path.join(dir, 'calls.log'), '');
    const script = `url_vm() { echo "https://${'$'}{1%%/*}.1-2-3-4.sslip.io/${'$'}{1#*/}"; }\n${fn('issue')}\n${fn('dati_vecchi')}\n${fn('controlla_dati')}\ncontrolla_dati\n`;
    fs.writeFileSync(path.join(dir, 's.sh'), script);
    const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, STATE: dir, GH_REPO: 'lorenzomp7/BoatRadar', OWNER: 'lorenzomp7',
      TITLE: 'Sentinella: VM Oracle non raggiungibile', TITLE_DATI: 'Sentinella: dati Wikidata non aggiornati', VM_APPS: 'boatradar/api/status\n', OPEN: open };
    if (curlFail) env.CURL_FAIL = '1';
    const p = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', path.join(dir, 's.sh')], { env, encoding: 'utf8', timeout: 30000 });
    return { code: p.status, out: p.stdout + p.stderr, calls: fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const mutating = r => r.calls.filter(c => /^issue (create|close)/.test(c));

test('stale: true → issue create col titolo dei dati (non quello della VM)', { skip }, () => {
  const r = run({ navi: { wikidata: { stale: true } } });
  assert.equal(r.code, 0, r.out);
  const m = mutating(r);
  assert.equal(m.length, 1);
  assert.match(m[0], /^issue create --title Sentinella: dati Wikidata non aggiornati --assignee lorenzomp7/);
  assert.ok(r.calls.some(c => c.includes('in:title "Sentinella: dati Wikidata non aggiornati"')));
});

test('stale: true con la issue già aperta → niente di nuovo', { skip }, () => {
  assert.deepEqual(mutating(run({ navi: { wikidata: { stale: true } } }, { open: '12' })), []);
});

test('stale: false con una issue aperta → issue close; senza issue aperta niente', { skip }, () => {
  const r = run({ navi: { wikidata: { stale: false } } }, { open: '12' });
  assert.equal(r.code, 0, r.out);
  assert.match(mutating(r)[0], /^issue close 12 /);
  assert.deepEqual(mutating(run({ navi: { wikidata: { stale: false } } })), []);
});

test('server vecchio (nessun campo navi), JSON non valido o VM giù → nessuna azione e uscita 0', { skip }, () => {
  for (const [st, opt] of [[{ vessels: 10 }, {}], ['non json', {}], [{ navi: {} }, { open: '12' }], [{}, { curlFail: true, open: '12' }]]) {
    const r = run(st, opt);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(mutating(r), []);
  }
});

test('nel ciclo il controllo dei dati è ogni ora e solo con la VM che risponde; TITLE_DATI è dichiarato', () => {
  assert.match(WF, /TITLE_DATI: "Sentinella: dati Wikidata non aggiornati"/);
  assert.match(WF, /if \[ -z "\$down" \] && \[ "\$\(date \+%s\)" -ge "\$dati_alle" \]; then controlla_dati; dati_alle=\$\(\( \$\(date \+%s\) \+ 3600 \)\); fi/);
});
