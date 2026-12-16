// Guardia della sentinella (guardia-sentinella.yml). Dalla voce 5 di GateVM il lavoro (annullare l'esecuzione bloccata,
// con l'annullamento forzato se serve, e rilanciare la sentinella; caso del 07/12/2026) sta nel workflow comune
// lorenzomp7/GateVM/.github/workflows/guardia-sentinella.yml, provato con gh, date e sleep finti nei test di GateVM
// (test/cancello.test.js, «guardia (G1)»). Qui si controlla il chiamante: trigger, gruppo, permessi e ingressi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leggi = f => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', f), 'utf8');
const g = leggi('guardia-sentinella.yml');

test('guardia: parte quando finisce la «Sentinella VM» (workflow_run) o a mano con «dopo»', () => {
  assert.match(g, /workflow_run:\s*\n\s*workflows: \[Sentinella VM\]\s*\n\s*types: \[completed\]/);
  assert.match(g, /workflow_dispatch:\s*\n\s*inputs:\s*\n\s*dopo:/);
  // nome uguale a quello della sentinella, altrimenti workflow_run non parte
  assert.match(leggi('sentinella.yml'), /^name: Sentinella VM$/m);
});

test('guardia: l\'esecuzione che l\'ha avviata (dopo) passa a GateVM, giri e pausa dalle variabili del repo', () => {
  assert.ok(g.includes("dopo: ${{ format('{0}', inputs.dopo || github.event.workflow_run.id || '') }}"));
  assert.match(g, /^ {6}giri: \$\{\{ vars\.GUARDIA_GIRI \|\| '' \}\}$/m);
  assert.match(g, /^ {6}pausa: \$\{\{ vars\.GUARDIA_PAUSA \|\| '' \}\}$/m);
});

test('guardia: usa la guardia comune di GateVM, gruppo suo, permessi per annullare e aprire la issue, mai la VM', () => {
  assert.match(g, /^\s+uses: lorenzomp7\/GateVM\/\.github\/workflows\/guardia-sentinella\.yml@[0-9a-f]{40} # claude\/gatevm-5$/m);
  assert.match(g, /concurrency:\s*\n\s*group: guardia-sentinella\s*\n(?:\s*#.*\n)*\s*cancel-in-progress: true/);
  assert.match(g, /^permissions:\n  actions: write\n  contents: read\n  issues: write\n/m);
  assert.doesNotMatch(g, /VM_HOST|secrets:/, 'la guardia non tocca la VM e non ha secret');
});
