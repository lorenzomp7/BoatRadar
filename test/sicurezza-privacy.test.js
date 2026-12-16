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
