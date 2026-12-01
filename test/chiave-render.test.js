// Workflow che copia il secret AISSTREAM_KEY su Render (.github/workflows/chiave-render.yml): la chiave non deve mai
// finire nei log né negli argomenti dei comandi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'chiave-render.yml'), 'utf8');

test('chiave-render.yml: la chiave passa solo da env e da jq su stdin, mai stampata', () => {
  assert.match(wf, /AISSTREAM_KEY: \$\{\{ secrets\.AISSTREAM_KEY \}\}/);
  assert.match(wf, /RENDER_API_KEY: \$\{\{ secrets\.RENDER_API_KEY \}\}/);
  assert.match(wf, /jq -n --arg v "\$AISSTREAM_KEY" '\{value: \$v\}'/);
  assert.match(wf, /--data @-/);
  const run = wf.split('\n').filter(l => !/^\s*#/.test(l) && !/secrets\./.test(l)).join('\n');
  assert.doesNotMatch(run, /echo[^\n]*\$AISSTREAM_KEY/, 'mai echo della chiave');
  assert.doesNotMatch(run, /curl[^\n]*\$AISSTREAM_KEY/, 'mai la chiave negli argomenti di curl');
  assert.doesNotMatch(run, /set -x/);
  assert.doesNotMatch(wf, /\$\{\{ secrets\.[A-Z_]+ \}\}[^\n]*\|/, 'un secret non si interpola nello script');
});

test('chiave-render.yml: servizio di render.yaml, API di Render, permessi minimi', () => {
  assert.match(wf, /RENDER_SERVICE_ID: srv-[a-z0-9]+/);
  assert.match(wf, /PUT "https:\/\/api\.render\.com\/v1\/services\/\$RENDER_SERVICE_ID\/env-vars\/AISSTREAM_KEY"/);
  assert.match(wf, /POST "https:\/\/api\.render\.com\/v1\/services\/\$RENDER_SERVICE_ID\/deploys"/);
  assert.match(wf, /permissions:\n\s+contents: read/);
  assert.match(wf, /workflow_dispatch/);
});
