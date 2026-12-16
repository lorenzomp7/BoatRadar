// QA voci 99 e 101: le affermazioni della pagina Privacy e i nomi dell'inventario della skill devono corrispondere alla repo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tracked = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? tracked(path.join(dir, e.name)) : [path.join(dir, e.name)]);

test('privacy: i giorni dell\'archivio nella pagina sono quelli di server.js e nessun file di deploy li cambia', () => {
  const srv = read('server.js');
  const d = k => Number(new RegExp(`'ARCHIVE_${k}_DAYS', (\\d+)`).exec(srv)[1]);
  const page = read('privacy/index.html').replace(/<[^>]+>/g, ' ');
  assert.ok(page.includes(`${d('NAVI')} giorni per navi, cambi e soste`));
  assert.equal(d('NAVI'), d('CAMBI')); assert.equal(d('NAVI'), d('SOSTE'));
  assert.ok(page.includes(`${d('PASSAGGI')} giorni per i passaggi`));
  for (const f of ['deploy/compose.yml', 'render.yaml', '.github/workflows/deploy-backend.yml'])
    assert.doesNotMatch(read(f), /ARCHIVE_(NAVI|CAMBI|SOSTE|PASSAGGI)_DAYS/, f + ' cambia i giorni dichiarati');
});

test('privacy: ogni servizio contattato direttamente dal browser (fetch/tile) è citato nella pagina', () => {
  const html = read('boatradar.html'), page = read('privacy/index.html');
  const hosts = { 'tile.openstreetmap.org': 'OpenStreetMap', 'tiles.openseamap.org': 'OpenSeaMap',
    'open-meteo.com': 'Open-Meteo', 'meri.digitraffic.fi': 'Digitraffic' };
  for (const [h, nome] of Object.entries(hosts)) {
    assert.ok(html.includes(h), 'la mappa non usa più ' + h + ': aggiornare la pagina');
    assert.ok(page.includes(nome), 'la pagina non cita ' + nome);
  }
  // nessun altro host nuovo in fetch()/tileLayer() senza essere nell'elenco
  const used = new Set([...html.matchAll(/(?:fetch|tileLayer)\(\s*[`'"]https?:\/\/([a-z0-9.{}$-]+)/gi)].map(m => m[1]));
  for (const h of used) assert.ok(Object.keys(hosts).some(k => h.endsWith(k) || k.endsWith(h) || h.includes('{s}') || h.includes('${')), 'host non dichiarato nella pagina: ' + h);
});

test('privacy: nessuna scrittura di cookie dal server (Set-Cookie)', () => {
  for (const f of ['server.js', ...tracked('sources')].filter(f => f.endsWith('.js'))) assert.doesNotMatch(read(f), /set-cookie/i, f);
});

test('skill sicurezza-privacy: ogni variabile dell\'inventario esiste in un file della repo (non test, non la skill)', () => {
  const skill = read('.claude/skills/sicurezza-privacy/SKILL.md');
  const names = [...new Set(skill.match(/\b(?:AISSTREAM_KEY|AISSTREAM_STANDBY_URL|OPENWATERS_TOKEN|BARENTSWATCH_CLIENT_ID|BARENTSWATCH_CLIENT_SECRET|VM_SSH_KEY|VM_HOST|OCI_CONFIG|OCI_API_KEY|RENDER_API_KEY)\b/g))];
  assert.equal(names.length, 10);
  const files = ['render.yaml', 'AGENTS.md', ...tracked('.github'), ...tracked('deploy'), 'server.js'];
  const all = files.map(read).join('\n');
  for (const n of names) assert.ok(all.includes(n), n + ' non esiste nella repo');
});
