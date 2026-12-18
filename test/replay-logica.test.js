'use strict';
// Voce 61: funzioni pure della pagina del traffico passato
const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeReplay, replayTimeLabel, replayWords } = require('../public/ais-logic.js');

const ok = (rows, extra = {}) => ({ replay: true, ok: true, t: Date.UTC(2026, 11, 16, 14, 32), from: 1, to: 2, stepMs: 120000,
  total: rows.length, sampled: false, cols: ['mmsi'], rows, ...extra });

test('decodeReplay: stati off e failed', () => {
  assert.equal(decodeReplay({ replay: false }).state, 'off');
  for (const x of [null, 5, [], {}, { replay: true, ok: false }, { replay: true, ok: true, rows: 'x' }]) assert.equal(decodeReplay(x).state, 'failed');
});

test('decodeReplay: righe ripulite una per una', () => {
  const d = decodeReplay(ok([
    [247123450, 9.1, 44.4, 12.3, 90, 0, 1000, 0, 70, '  LAGUNA\n@PRIMA '],
    [0, 9, 44], [1234567890, 9, 44], [247000001, 200, 44], [247000002, 9, 95], [247000003, NaN, 4], 'x', null,
    [247000004, 9, 44, null, null, null, -5, 1, null, 7]]));
  assert.equal(d.state, 'ok');
  assert.deepEqual(d.rows.map(r => r.mmsi), [247123450, 247000004]);
  assert.equal(d.rows[0].name, 'LAGUNA PRIMA');
  assert.equal(d.rows[1].sog, null); assert.equal(d.rows[1].ago, null); assert.equal(d.rows[1].name, ''); assert.equal(d.rows[1].approx, true);
  assert.equal(d.rows[1].navStat, 15);
});

test('decodeReplay: nome lungo tagliato a 64 e vuoto senza dati', () => {
  assert.equal(decodeReplay(ok([[247000001, 9, 44, 1, 1, 0, 0, 0, 70, 'A'.repeat(200)]])).rows[0].name.length, 64);
  const v = decodeReplay(ok([], { total: 0 }));
  assert.equal(v.state, 'ok'); assert.equal(v.empty, true);
});

test('replayTimeLabel: giorno, data e ora', () => {
  assert.equal(replayTimeLabel(Date.UTC(2026, 11, 16, 14, 32), { utc: true }), 'mer 16 dic 2026, 14:32');
  assert.equal(replayTimeLabel(Date.UTC(2026, 0, 4, 3, 5), { utc: true }), 'dom 4 gen 2026, 03:05');
  assert.equal(replayTimeLabel(NaN), '');
});

test('replayWords: i testi', () => {
  const o = { utc: true };
  assert.equal(replayWords(decodeReplay(ok([[247000001, 9, 44]])), o), '1 nave alle 14:32');
  assert.equal(replayWords(decodeReplay(ok([[247000001, 9, 44], [247000002, 9, 44]], { total: 2 })), o), '2 navi alle 14:32');
  assert.equal(replayWords(decodeReplay(ok([[247000001, 9, 44]], { total: 21400, sampled: true })), o), 'Campione di 1 navi su 21.400 alle 14:32');
  assert.equal(replayWords(decodeReplay(ok([], { total: 0 })), o), 'Nessun dato per quest\'ora.');
  assert.equal(replayWords(decodeReplay({ replay: false })), 'Traffico passato solo sul server principale.');
  assert.equal(replayWords(decodeReplay(null)), 'Traffico passato non disponibile ora.');
});
