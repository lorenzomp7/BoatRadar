// Voce 101: passaggio «sicurezza e privacy» del Reviewer (skill + riga nel reviewer). Test statico dei file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SKILL = '.claude/skills/sicurezza-privacy/SKILL.md';

test('la skill sicurezza-privacy ha frontmatter e le 5 fasi in ordine', () => {
  const s = read(SKILL);
  assert.match(s, /^---\nname: sicurezza-privacy\ndescription: .+\n---\n/);
  const pos = [1, 2, 3, 4, 5].map(n => s.search(new RegExp(`^## Fase ${n}\\b`, 'm')));
  assert.ok(pos.every(p => p >= 0), 'mancano intestazioni «## Fase N»');
  assert.deepEqual([...pos].sort((a, b) => a - b), pos, 'fasi fuori ordine');
});

test('la skill ha inventario, categorie, regola R4 e soglia', () => {
  const s = read(SKILL);
  for (const t of ['AISSTREAM_KEY', 'VM_SSH_KEY', 'RENDER_API_KEY', 'OPENWATERS_TOKEN', 'BARENTSWATCH_CLIENT_ID',
    'BARENTSWATCH_CLIENT_SECRET', 'posizioni delle navi', 'CWE-798', 'art. 5(1)(f)', 'variabile d\'ambiente', '0,8',
    'facebookresearch/secpriv-skill']) {
    assert.ok(s.toLowerCase().includes(t.toLowerCase()), 'manca: ' + t);
  }
});

test('la skill non contiene assegnazioni NOME_KEY=valore lunghe (le segnalerebbe controlla_segreti.py)', () => {
  const s = read(SKILL);
  assert.doesNotMatch(s, /[A-Z_]+(KEY|SECRET|TOKEN)\s*[=:]\s*['"]?[A-Za-z0-9]{20,}/);
});

test('il reviewer rimanda alla skill e chiede la sezione «Sicurezza e privacy»', () => {
  const r = read('.claude/agents/reviewer.md');
  for (const t of ['.claude/skills/sicurezza-privacy/SKILL.md', 'Sicurezza e privacy', 'file:riga', 'CWE', 'GDPR']) {
    assert.ok(r.includes(t), 'manca: ' + t);
  }
  assert.doesNotMatch(r, /Verdetto/);
});

test('.dockerignore esclude .claude: la skill non finisce nell\'immagine', () => {
  assert.ok(read('.dockerignore').split(/\r?\n/).map(l => l.trim()).includes('.claude'));
});

test('la skill: R4 vale per la sorgente e non per la destinazione, segnaposto e confidenza definiti', () => {
  const s = read(SKILL).replace(/\s+/g, ' ');
  assert.ok(s.includes('console.log(process.env.AISSTREAM_KEY)') && s.includes('non per la destinazione'));
  assert.ok(s.includes('CWE-532'));
  for (const t of ['YOUR_KEY', 'changeme', '<chiave>', 'anche se è un esempio di prova', 'confidenza 0,8']) assert.ok(s.includes(t), 'manca: ' + t);
});

test('la skill: l\'inventario dice quello che il codice fa con preferite, filtri, proprietari e VM_HOST', () => {
  const s = read(SKILL).replace(/\s+/g, ' ');
  for (const t of ['`include=`', 'query di `/api/locations`', 'solo nel browser', 'config.js', 'sslip.io']) assert.ok(s.includes(t), 'manca: ' + t);
  assert.doesNotMatch(s, /non va al server/);
  assert.match(read('.github/workflows/pages.yml'), /VM_HOST/);
  assert.ok(read('boatradar.html').includes('favMmsis()'));
  assert.ok(read('tools/config-pages.js').includes('sslip.io'));
});
