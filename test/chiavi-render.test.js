// Workflow «Chiavi su Render» (.github/workflows/chiavi-render.yml): copia AISSTREAM_KEY su Render. I valori non
// devono mai finire nei log né negli argomenti dei comandi, e solo le chiavi elencate passano a Render.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'chiavi-render.yml'), 'utf8');
const run = wf.slice(wf.indexOf('run: |'));

test('chiavi-render.yml: solo AISSTREAM_KEY, mai OPENWATERS_TOKEN (su Render Open Waters va senza token)', () => {
  assert.match(wf, /CHIAVI: "AISSTREAM_KEY"/);
  assert.match(wf, /AISSTREAM_KEY: \$\{\{ secrets\.AISSTREAM_KEY \}\}/);
  assert.match(wf, /RENDER_API_KEY: \$\{\{ secrets\.RENDER_API_KEY \}\}/);
  assert.doesNotMatch(wf, /secrets\.OPENWATERS_TOKEN/);
});

test('chiavi-render.yml: i valori passano dall\'ambiente, mai negli argomenti o nei log', () => {
  assert.match(run, /jq -n --arg k "\$k" '\{value: env\[\$k\]\}'/);
  assert.match(run, /--data-binary @-/);
  assert.match(run, /printf 'Authorization: Bearer %s\\n' "\$RENDER_API_KEY" > "\$hdr"/, 'la chiave API va in un file, non negli argomenti');
  assert.match(run, /-H @"\$hdr"/);
  assert.doesNotMatch(run, /-H "Authorization/);
  assert.doesNotMatch(run, /\$AISSTREAM_KEY|\$\{!k[^}]*\}"? *\||echo[^\n]*\$\{!k/, 'mai il valore in un comando o in un echo');
  assert.doesNotMatch(run, /set -x/);
  assert.doesNotMatch(run, /secrets\./, 'un secret non si interpola nello script');
  assert.match(run, /trap 'rm -f "\$cur" "\$hdr"' EXIT/);
});

test('chiavi-render.yml: servizio «BoatRadar», API di Render, deploy solo se cambia, permessi minimi', () => {
  assert.match(wf, /RENDER_SERVICE_ID: "srv-dc7fa4mk1f9s73dk3320"/);
  assert.match(wf, /RENDER_SERVICE_NAME: "BoatRadar"/, 'nome controllato prima di scrivere');
  const staffetta = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'staffetta-render.yml'), 'utf8');
  assert.equal(staffetta.match(/RENDER_SERVICE_ID: (srv-[a-z0-9]+)/)[1], 'srv-dc7fa4mk1f9s73dk3320', 'stesso servizio di staffetta-render.yml');
  assert.doesNotMatch(staffetta, /-H "Authorization/, 'anche lì la chiave API non va negli argomenti');
  assert.match(run, /\[ "\$nome" != "\$RENDER_SERVICE_NAME" \]/);
  assert.match(wf, /RENDER_API: https:\/\/api\.render\.com\/v1/);
  assert.match(run, /-X PUT "\$url"/);
  assert.match(run, /svc="\$RENDER_API\/services\/\$RENDER_SERVICE_ID"/);
  assert.match(run, /-X POST "\$svc\/deploys"/);
  assert.match(run, /if \[ "\$cambiate" -eq 0 \]/);
  assert.match(wf, /permissions:\n\s+contents: read/);
  assert.match(wf, /workflow_dispatch/);
  assert.match(wf, /group: chiave-render/, 'in fila con «Staffetta aisstream su Render»');
});
