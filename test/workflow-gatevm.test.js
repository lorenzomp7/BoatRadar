// Voce 5 di GateVM: i cinque workflow di BoatRadar che fanno qualcosa sulla VM o su Render (deploy-backend, sentinella,
// guardia-sentinella, chiavi-render, staffetta-render) sono chiamate ai workflow comuni di lorenzomp7/GateVM, fissati a un
// commit con lo stesso SHA. I passi stanno in GateVM (con i suoi test); qui si controlla solo la forma dei chiamanti e che
// i valori di BoatRadar (trigger, gruppi, servizio Render, testi) siano quelli di prima. Letti come testo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const wf = nome => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', nome), 'utf8');
const COMUNE = { 'deploy-backend.yml': 'deploy-progetto.yml', 'sentinella.yml': 'sentinella.yml',
  'guardia-sentinella.yml': 'guardia-sentinella.yml', 'chiavi-render.yml': 'chiavi-render.yml',
  'staffetta-render.yml': 'staffetta-render.yml' };
const FILES = Object.keys(COMUNE);
const senzaCommenti = t => t.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
const USES = /^\s+uses: lorenzomp7\/GateVM\/\.github\/workflows\/([a-z-]+\.yml)@([0-9a-f]{40}) # claude\/gatevm-5$/m;

test('i cinque workflow chiamano il comune giusto di GateVM, con lo stesso SHA di 40 caratteri', () => {
  const sha = new Set();
  for (const f of FILES) {
    const m = USES.exec(wf(f));
    assert.ok(m, `${f}: uses: lorenzomp7/GateVM/.github/workflows/<file>@<SHA40> # claude/gatevm-5`);
    assert.equal(m[1], COMUNE[f], f);
    sha.add(m[2]);
    assert.equal(wf(f).match(/^\s+uses: /gm).length, 1, `${f}: una sola chiamata`);
  }
  assert.equal(sha.size, 1, 'lo stesso SHA in tutti');
});

test('nessun secrets: inherit, nessun run:, VM_HOST solo come «VM_HOST: ${{ secrets.VM_HOST }}» sotto secrets:', () => {
  for (const f of FILES) {
    const t = senzaCommenti(wf(f));
    assert.doesNotMatch(t, /secrets:\s*inherit/, f);
    assert.doesNotMatch(t, /^\s*run:/m, `${f}: i passi stanno in GateVM`);
    assert.doesNotMatch(t, /runs-on:/, f);
    const righe = t.split('\n');
    righe.forEach((l, i) => {
      if (!/VM_HOST/.test(l)) return;
      assert.match(l, /^ {6}VM_HOST: \$\{\{ secrets\.VM_HOST \}\}$/, `${f}: ${l}`);
      let j = i - 1;
      while (j >= 0 && /^ {6}\S/.test(righe[j])) j--;
      assert.match(righe[j], /^ {4}secrets:$/, `${f}: VM_HOST sotto secrets:`);
    });
  }
});

test('deploy-backend.yml: on e paths come prima, gruppo deploy-backend, app boatradar', () => {
  const t = wf('deploy-backend.yml');
  assert.match(t, /^name: Deploy backend$/m);
  assert.match(t, /^on:\n  push:\n    branches: \[main\]\n    paths: \[server\.js, [^\n\]]*\.github\/workflows\/deploy-backend\.yml\]\n  workflow_dispatch:\n/m);
  assert.match(t, /^permissions:\n  contents: read\n/m);
  assert.match(t, /^concurrency:\n  group: deploy-backend\n  cancel-in-progress: false\n/m);
  assert.match(t, /^ {6}app: boatradar$/m);
  assert.match(t, /^ {6}api_host: \$\{\{ vars\.API_HOST \}\}$/m);
  assert.match(t, /^ {6}vm_user: \$\{\{ vars\.VM_USER \|\| 'ubuntu' \}\}$/m);
  assert.match(t, /^ {6}pacchetto: \.$/m);
  assert.match(t, /^ {6}controlli: \/api\/status$/m);
});

test('sentinella.yml: cron, dispatch, push e gruppo come prima; vm_apps, Render, riepilogo e testo della issue', () => {
  const t = wf('sentinella.yml');
  assert.match(t, /^name: Sentinella VM$/m);
  assert.match(t, /- cron: "7 \* \* \* \*"/);
  assert.match(t, /^ {6}durata:\n {8}description: "Secondi di controlli prima che parta la prossima esecuzione \(vuoto = 5 h 40 min; per le prove\)"\n {8}required: false\n {8}default: ""\n/m);
  assert.match(t, /^ {2}push:\n {4}branches: \[main\]\n {4}paths: \[\.github\/workflows\/sentinella\.yml\]\n/m);
  assert.match(t, /^permissions:\n  contents: read\n  issues: write\n  actions: write\n/m);
  assert.match(t, /^concurrency:\n  group: sentinella\n(?:  #.*\n)*  cancel-in-progress: \$\{\{ github\.event_name == 'push' \}\}\n/m);
  assert.match(t, /^ {6}vm_apps: boatradar\/api\/status$/m);
  assert.match(t, /^ {6}render_host: boatradar-685o\.onrender\.com$/m);
  assert.match(t, /^ {6}render_percorso: \/api\/status$/m);
  assert.doesNotMatch(t, /api_host/, 'niente api_host nella sentinella');
  assert.ok(t.includes(`      riepilogo_jq: '{server: $u, aisstream: .connected, chiave: .hasKey, errore: .aisstreamError, navi: .vessels, openwaters: (.openwaters.ok // null), staffetta: (.standby.active // null)}'\n`));
  assert.ok(t.includes(`      testo_issue: "Le pagine passano da sole a Render, che la sentinella tiene sveglio. Si chiude da sola quando la VM torna."\n`));
  assert.match(t, /^ {6}intervallo: \$\{\{ vars\.SENTINELLA_INTERVALLO \|\| '' \}\}$/m);
  assert.match(t, /^ {6}durata: \$\{\{ inputs\.durata \|\| vars\.SENTINELLA_DURATA \|\| '' \}\}$/m);
  assert.doesNotMatch(t, /titolo_issue/, 'titolo predefinito');
});

test('guardia-sentinella.yml: workflow_run della «Sentinella VM», dopo, gruppo e permessi nel chiamante; giri e pausa da vars', () => {
  const t = wf('guardia-sentinella.yml');
  assert.match(t, /^name: Guardia sentinella$/m);
  assert.match(t, /workflow_run:\n\s+workflows: \[Sentinella VM\]\n\s+types: \[completed\]/);
  assert.match(t, /workflow_dispatch:\n\s+inputs:\n\s+dopo:/);
  assert.match(wf('sentinella.yml'), /^name: Sentinella VM$/m, 'il nome che workflow_run aspetta');
  assert.match(t, /^permissions:\n  actions: write\n  contents: read\n  issues: write\n/m);
  assert.match(t, /^concurrency:\n  group: guardia-sentinella\n(?:  #.*\n)*  cancel-in-progress: true\n/m);
  assert.ok(t.includes("      dopo: ${{ format('{0}', inputs.dopo || github.event.workflow_run.id || '') }}\n"));
  assert.match(t, /^ {6}giri: \$\{\{ vars\.GUARDIA_GIRI \|\| '' \}\}$/m);
  assert.match(t, /^ {6}pausa: \$\{\{ vars\.GUARDIA_PAUSA \|\| '' \}\}$/m);
  assert.doesNotMatch(t, /VM_HOST/, 'la guardia non tocca la VM');
});

test('chiavi-render.yml e staffetta-render.yml: stesso servizio Render, stesso gruppo, solo lettura', () => {
  const c = wf('chiavi-render.yml');
  const s = wf('staffetta-render.yml');
  for (const t of [c, s]) {
    assert.match(t, /^ {6}servizio_render_id: "srv-dc7fa4mk1f9s73dk3320"$/m);
    assert.match(t, /^ {6}servizio_render_nome: "BoatRadar"$/m);
    assert.match(t, /^concurrency:\n  group: chiave-render\n  cancel-in-progress: false\n/m);
    assert.match(t, /^permissions:\n  contents: read\n/m);
    assert.match(t, /^on:\n  workflow_dispatch:/m);
    assert.match(t, /^ {6}RENDER_API_KEY: \$\{\{ secrets\.RENDER_API_KEY \}\}$/m);
  }
  assert.match(c, /^ {4}paths: \['\.github\/workflows\/chiavi-render\.yml'\]$/m);
  assert.match(s, /^ {4}paths: \[\.github\/workflows\/staffetta-render\.yml\]$/m);
  assert.match(s, /^name: Staffetta aisstream su Render$/m);
  assert.match(c, /^name: Chiavi su Render$/m);
  assert.match(s, /^ {6}variabile: AISSTREAM_STANDBY_URL$/m);
});

// QA voce 5: lacune trovate con le mutazioni (ingressi non previsti, permessi in più, chiave SSH tolta).
test('QA: permessi esatti, nessun ingresso fuori dall\'elenco, VM_SSH_KEY e valori dei secret presenti', () => {
  const PERMESSI = { 'deploy-backend.yml': 'contents: read', 'chiavi-render.yml': 'contents: read',
    'staffetta-render.yml': 'contents: read', 'sentinella.yml': 'contents: read\n  issues: write\n  actions: write',
    'guardia-sentinella.yml': 'actions: write\n  contents: read\n  issues: write' };
  for (const f of FILES) {
    const t = wf(f);
    const m = /^permissions:\n((?: {2}\S.*\n)+)/m.exec(t);
    assert.ok(m, `${f}: permissions`);
    assert.equal(m[1].replace(/\n$/, ''), '  ' + PERMESSI[f], `${f}: permessi esatti`);
  }
  const INGRESSI = {
    'deploy-backend.yml': ['app', 'api_host', 'vm_user', 'chiavi', 'obbligatorie', 'valori', 'pacchetto', 'controlli'],
    'sentinella.yml': ['vm_apps', 'render_host', 'render_percorso', 'riepilogo_jq', 'testo_issue', 'intervallo', 'durata'],
    'guardia-sentinella.yml': ['dopo', 'giri', 'pausa'],
    'chiavi-render.yml': ['servizio_render_id', 'servizio_render_nome', 'chiavi', 'obbligatorie'],
    'staffetta-render.yml': ['servizio_render_id', 'servizio_render_nome', 'variabile', 'host', 'percorso', 'api_host'] };
  for (const f of FILES) {
    const m = /^ {4}with:\n((?:(?: {6}\S| {6}#).*\n)+)/m.exec(wf(f));
    assert.ok(m, `${f}: with`);
    const nomi = m[1].split('\n').filter(l => /^ {6}[a-z_]+:/.test(l)).map(l => l.trim().split(':')[0]);
    assert.deepEqual(nomi, INGRESSI[f], `${f}: ingressi`);
  }
  assert.match(wf('deploy-backend.yml'), /^ {6}VM_SSH_KEY: \$\{\{ secrets\.VM_SSH_KEY \}\}$/m);
  assert.match(wf('deploy-backend.yml'), /^ {6}VM_HOST: \$\{\{ secrets\.VM_HOST \}\}$/m);
  assert.match(wf('sentinella.yml'), /^ {6}VM_HOST: \$\{\{ secrets\.VM_HOST \}\}$/m);
  assert.match(wf('staffetta-render.yml'), /^ {6}VM_HOST: \$\{\{ secrets\.VM_HOST \}\}$/m);
});
