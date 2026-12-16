// Workflow «Chiavi su Render» (.github/workflows/chiavi-render.yml): copia AISSTREAM_KEY e le credenziali di BarentsWatch
// (gruppo 6, lotto C) su Render. Dalla voce 5 di GateVM i passi stanno nel workflow comune
// lorenzomp7/GateVM/.github/workflows/chiavi-render.yml (che controlla il nome del servizio, tiene i valori e la chiave API
// fuori da log e argomenti, e deploya solo se qualcosa cambia: test in GateVM, test/cancello.test.js). Qui si controlla il
// chiamante: quali chiavi e quale servizio.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leggi = f => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', f), 'utf8');
const wf = leggi('chiavi-render.yml');
const staffetta = leggi('staffetta-render.yml');

test('chiavi-render.yml: AISSTREAM_KEY e i due BARENTSWATCH_* nei posti VALORE_n, mai OPENWATERS_TOKEN', () => {
  const m = wf.match(/^ {6}chiavi: (.*)$/m);
  assert.ok(m, 'chiavi:');
  const nomi = m[1].split(' ');
  assert.deepEqual(nomi, ['AISSTREAM_KEY', 'BARENTSWATCH_CLIENT_ID', 'BARENTSWATCH_CLIENT_SECRET']);
  assert.match(wf, /^ {6}obbligatorie: ""$/m, 'BarentsWatch facoltativo: un secret mancante non ferma il workflow');
  nomi.forEach((k, i) => assert.ok(wf.includes(`      VALORE_${i + 1}: \${{ secrets.${k} }}\n`), `VALORE_${i + 1} = ${k}`));
  assert.doesNotMatch(wf, /VALORE_4/);
  assert.match(wf, /^ {6}RENDER_API_KEY: \$\{\{ secrets\.RENDER_API_KEY \}\}$/m);
  assert.doesNotMatch(wf, /secrets\.OPENWATERS_TOKEN/, 'su Render Open Waters va senza token');
});

test('chiavi-render.yml: nessun passo e nessun «secrets: inherit» (i valori non passano da qui)', () => {
  const t = wf.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(t, /^\s*run:/m);
  assert.doesNotMatch(t, /secrets:\s*inherit/);
  assert.doesNotMatch(t, /set -x|curl/);
});

test('chiavi-render.yml e staffetta-render.yml: stesso servizio «BoatRadar», stesso gruppo, permessi minimi', () => {
  const id = f => f.match(/^ {6}servizio_render_id: "(srv-[a-z0-9]+)"$/m)?.[1];
  const nome = f => f.match(/^ {6}servizio_render_nome: "([^"]+)"$/m)?.[1];
  assert.equal(id(wf), 'srv-dc7fa4mk1f9s73dk3320');
  assert.equal(nome(wf), 'BoatRadar', 'nome controllato da GateVM prima di scrivere');
  assert.equal(id(staffetta), id(wf), 'stesso servizio di staffetta-render.yml');
  assert.equal(nome(staffetta), nome(wf));
  for (const t of [wf, staffetta]) {
    assert.match(t, /^permissions:\n  contents: read\n/m);
    assert.match(t, /^on:\n  workflow_dispatch:/m);
    assert.match(t, /^concurrency:\n  group: chiave-render\n  cancel-in-progress: false\n/m, 'in fila fra loro');
  }
});
