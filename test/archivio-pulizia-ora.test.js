// QA: ARCHIVE_CLEAN_HOUR è davvero l'ora della pulizia e della copia di sicurezza (server vero, circa 60 s: il controllo gira ogni minuto).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');

// ---- 100 (server): l'ora della pulizia di ARCHIVE_CLEAN_HOUR è davvero usata ----------------------------------------------------
test('100: ARCHIVE_CLEAN_HOUR = l\'ora UTC di adesso → entro un minuto pulizia e copia di sicurezza; un\'altra ora no', { timeout: 150000 }, async t => {
  const now = new Date();
  if (now.getUTCMinutes() >= 58) return t.skip('troppo vicino al cambio d\'ora');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-qa2-srv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const other = (now.getUTCHours() + 12) % 24;
  const a = await startServer({ ARCHIVE_FILE: path.join(dir, 'a.sqlite'), ARCHIVE_CLEAN_HOUR: String(now.getUTCHours()), ARCHIVE_FLUSH_MS: '100' });
  const b = await startServer({ ARCHIVE_FILE: path.join(dir, 'b.sqlite'), ARCHIVE_CLEAN_HOUR: String(other), ARCHIVE_FLUSH_MS: '100' });
  t.after(() => Promise.all([a.stop(), b.stop()]));
  await waitFor(async () => (await a.getJson('/api/status')).archive.cleanAt != null, 'pulizia', 90000);
  const sa = (await a.getJson('/api/status')).archive, sb = (await b.getJson('/api/status')).archive;
  assert.ok(sa.cleanAt != null && sa.backupAt != null, 'a: ' + JSON.stringify([sa.cleanAt, sa.backupAt]));
  assert.equal(sb.cleanAt, null, 'b: un\'altra ora, niente pulizia');
});
