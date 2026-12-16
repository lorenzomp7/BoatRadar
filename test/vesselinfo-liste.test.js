// Piani 107 e 104: vesselinfo.js e i due file dei dati vanno in tutti gli elenchi di file del progetto; i due workflow dei dati
// hanno i permessi, il cron, il gruppo comune e nessun secret.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const pathsOf = (text, re) => [...text.matchAll(re)].map(m => m[1].split(',').map(s => s.trim()));

test('vesselinfo.js: COPY del Dockerfile, paths di deploy-backend.yml e browser.yml (pull_request e push), buildFilter di Render', () => {
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  for (const f of ['vesselinfo.js', 'vendor/wikidata/navi.json', 'vendor/opensanctions/navi.json', 'vendor/opensanctions/ATTRIBUTION.txt']) {
    assert.ok(copied.includes(f), `Dockerfile: ${f}`);
  }
  const lists = [
    ['deploy-backend.yml', pathsOf(read('.github/workflows/deploy-backend.yml'), /^\s*paths:\s*\[([^\]]*)\]/gm)],
    ['browser.yml', pathsOf(read('.github/workflows/browser.yml'), /^\s*paths:\s*\[([^\]]*)\]/gm)],
    ['render.yaml', pathsOf(read('render.yaml'), /^\s*paths:\s*\[([^\]]*)\]/gm)],
  ];
  assert.equal(lists[1][1].length, 2, 'browser.yml ha due elenchi');
  for (const [name, found] of lists) {
    assert.ok(found.length >= 1, name);
    for (const list of found) {
      assert.ok(list.includes('vesselinfo.js'), `vesselinfo.js manca in un elenco di ${name}`);
      assert.ok(list.includes('vendor/**'), `vendor/** copre i due file dei dati in ${name}`);
    }
  }
});

test('vesselinfo.js: node --check in test.yml e nell\'elenco dei file di api-pagina.test.js', () => {
  assert.match(read('.github/workflows/test.yml'), /node --check vesselinfo\.js/);
  assert.match(read('test/api-pagina.test.js'), /'archive\.js', 'vesselinfo\.js'/);
});

test('i file dei dati non sono in pages.yml né fra gli ASSETS: arrivano solo dal server tramite /api/vessel', () => {
  assert.doesNotMatch(read('.github/workflows/pages.yml'), /wikidata|opensanctions/);
  assert.doesNotMatch(read('server.js'), /ASSETS[\s\S]{0,4000}vendor\/(wikidata|opensanctions)\/navi\.json/);
});

for (const [file, cron, folder] of [['wikidata-navi.yml', /cron: "17 3 \* \* 1"/, 'wikidata'], ['opensanctions-navi.yml', /cron: "41 4 \* \* \*"/, 'opensanctions']]) {
  test(`${file}: cron, workflow_dispatch, permessi, gruppo dati-navi, deploy solo se il file è cambiato, nessun secret`, () => {
    const t = read('.github/workflows/' + file);
    assert.match(t, cron);
    assert.match(t, /^\s*workflow_dispatch:/m);
    assert.match(t, /^\s*contents: write/m);
    assert.match(t, /^\s*actions: write/m);
    assert.match(t, /group: dati-navi/);
    assert.match(t, new RegExp(`git diff --quiet -- vendor/${folder}/navi\\.json`));
    assert.match(t, /gh workflow run deploy-backend\.yml --ref main/);
    assert.ok(t.indexOf('if git diff --quiet') < t.lastIndexOf('gh workflow run'), 'il controllo precede il deploy');
    assert.match(t, /controlla_segreti\.py/);
    assert.match(t, /ref: main/);
    assert.doesNotMatch(t, /secrets\./);
  });
}
