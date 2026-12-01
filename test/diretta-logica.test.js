// Gruppo 5, lotto A, punto 54 (decisione 5): ritardo della riproduzione con la diretta (delayStep) e riga di stato.
const test = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

test('punto 54: delayStep → al più 0,5 s per secondo verso il bersaglio, mai oltre', () => {
  assert.equal(AL.STREAM_DELAY_MS, 7000);
  assert.equal(AL.delayStep(15000, 7000, 1000), 14500);
  assert.equal(AL.delayStep(15000, 7000, 60000), 7000, 'mai oltre il bersaglio');
  assert.equal(AL.delayStep(7000, 15000, 2000), 8000);
  assert.equal(AL.delayStep(7000, 7000, 1000), 7000);
  // da 15 s a 7 s in 16 s di passi
  let d = 15000, n = 0;
  while (d > 7000) { d = AL.delayStep(d, 7000, 1000); n++; }
  assert.equal(n, 16);
  for (const bad of [NaN, -5, undefined]) assert.equal(AL.delayStep(9000, 7000, bad), 9000);
  assert.equal(AL.delayStep(NaN, 7000, 1000), 7000);
  assert.equal(AL.delayStep(9000, NaN, 1000), 9000);
});

test('punto 54: con delayStep la riproduzione non torna mai indietro (playbackTime) e scendendo va più veloce', () => {
  let delay = 15000, T = -Infinity, now = 1_800_000_000_000;
  const seen = [];
  for (let i = 0; i < 40; i++) {
    now += 500;
    delay = AL.delayStep(delay, i < 20 ? 7000 : 15000, 500);
    T = AL.playbackTime(now, delay, T);
    seen.push(T);
  }
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], `passo ${i}`);
  assert.equal(seen[1] - seen[0], 750, 'scendendo: 1,5 s di riproduzione per secondo');
  assert.equal(seen[25] - seen[24], 250, 'salendo: 0,5 s per secondo');
});

test('punto 54: statusNote « · in diretta» e « · risparmio dati: aggiorna a mano» solo con la vista riuscita', () => {
  const st = { hasKey: true, connected: true, vessels: 10 };
  assert.equal(AL.statusNote({ st, live: true }), ' · 10 nel mondo · in diretta');
  assert.equal(AL.statusNote({ st, saver: true }), ' · 10 nel mondo · risparmio dati: aggiorna a mano');
  assert.equal(AL.statusNote({ st }), ' · 10 nel mondo');
  assert.doesNotMatch(AL.statusNote({ viewFailed: true, live: true }), /in diretta/);
});
