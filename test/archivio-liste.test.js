// Voci 100 e 102: archive.js (e il file dei porti che legge) va in tutti gli elenchi di file del progetto, e Render resta senza archivio.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const pathsOf = (text, re) => [...text.matchAll(re)].map(m => m[1].split(',').map(s => s.trim()));

test('archive.js: COPY del Dockerfile, paths di deploy-backend.yml e browser.yml (pull_request e push), buildFilter di Render', () => {
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('archive.js'), 'Dockerfile');
  assert.ok(copied.includes('vendor/unlocode/porti.json'), 'il file dei porti che archive.js legge è nell\'immagine');
  const lists = [
    ['deploy-backend.yml', pathsOf(read('.github/workflows/deploy-backend.yml'), /^\s*paths:\s*\[([^\]]*)\]/gm)],
    ['browser.yml', pathsOf(read('.github/workflows/browser.yml'), /^\s*paths:\s*\[([^\]]*)\]/gm)],
    ['render.yaml', pathsOf(read('render.yaml'), /^\s*paths:\s*\[([^\]]*)\]/gm)],
  ];
  assert.equal(lists[1][1].length, 2, 'browser.yml ha due elenchi (pull_request e push)');
  for (const [name, found] of lists) {
    assert.ok(found.length >= 1, name);
    for (const list of found) assert.ok(list.includes('archive.js'), `archive.js manca in un elenco di ${name}`);
  }
});

test('archive.js: node --check in test.yml e nell\'elenco dei file di api-pagina.test.js; test.yml lo controlla prima di npm test', () => {
  assert.match(read('.github/workflows/test.yml'), /node --check archive\.js/);
  assert.match(read('test/api-pagina.test.js'), /'standby\.js', 'archive\.js'/);
});

test('sulla VM l\'archivio è nel volume dei dati; su Render non c\'è ARCHIVE_FILE (niente disco: archivio spento)', () => {
  assert.match(read('deploy/compose.yml'), /ARCHIVE_FILE: \/data\/archive\.sqlite/);
  assert.match(read('deploy/compose.yml'), /^\s*SNAPSHOT_FILE: \/data\/vessels\.json\.gz/m, 'lo snapshot resta come ripiego accanto all\'archivio');
  assert.doesNotMatch(read('render.yaml'), /^\s*-\s*key:\s*ARCHIVE_/m);
  assert.doesNotMatch(read('render.yaml'), /^\s*-\s*key:\s*SNAPSHOT_FILE/m);
});

test('node:sqlite si carica solo aprendo l\'archivio: server.js e archive.js non lo richiedono in cima al file', () => {
  for (const f of ['server.js', 'archive.js']) {
    const top = read(f).split('\n').filter(l => /^(const|let|var)\b.*require\(/.test(l)).join('\n');
    assert.doesNotMatch(top, /node:sqlite/, f);
  }
});
