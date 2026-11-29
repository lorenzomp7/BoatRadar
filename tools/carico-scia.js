#!/usr/bin/env node
// Lotto A (media-3, revisione 7): scia piena misurata con server.js in un processo suo (test/helpers.js, startServer) e il
// generatore in questo, così RSS e tempi di /api/track non comprendono i messaggi generati. 30.000 navi di tools/carico.js,
// prima posizione e statici, poi R giri di una posizione per nave in moto (come --scia di carico.js, TRACK_MIN_GAP_MS=0 e
// TRACK_MOVING_MS=0); RSS del server da /proc (Linux) dopo 2 s di quiete; /api/track su N navi a caso (gzip accettato,
// come la pagina), ms mediana e p95, prima e dopo una pausa di 3 s.
//
//   node tools/carico-scia.js [--navi 30000] [--giri 61] [--richieste 300] [--normale]   (--normale: campionamento vero)
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const { startServer } = require('../test/helpers');
const { ships, percentile } = require('./carico');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? Number(process.argv[i + 1]) : d; };
const NAVI = arg('navi', 30000), GIRI = arg('giri', 61), N = arg('richieste', 300), NORMALE = process.argv.includes('--normale');
const rss = pid => { try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024; } catch { return NaN; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = x => Math.round(x * 100) / 100;
function timed(port, path) {
  return new Promise((resolve, reject) => {
    const t0 = process.hrtime.bigint();
    http.get({ host: '127.0.0.1', port, path, agent: false, headers: { 'Accept-Encoding': 'gzip' } }, res => {
      let n = 0; res.on('data', c => { n += c.length; });
      res.on('end', () => resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, bytes: n, gzip: res.headers['content-encoding'] === 'gzip' }));
    }).on('error', reject);
  });
}
(async () => {
  const s = await startServer(NORMALE ? {} : { TRACK_MIN_GAP_MS: '0', TRACK_MOVING_MS: '0' });
  try {
    const list = [...ships(NAVI)];
    let sent = 0;
    const wait = async () => { for (;;) { if ((await s.getJson('/api/status')).messages >= sent) return; await sleep(50); } };
    for (const x of list) { s.socket.send(JSON.stringify(x.position)); s.socket.send(JSON.stringify(x.static)); sent += 2; }
    await wait();
    await sleep(2000);
    const base = rss(s.child.pid);
    for (let k = 1; k <= GIRI; k++) {
      for (const x of list) {
        const m = JSON.parse(JSON.stringify(x.position)), p = m.Message.PositionReport;
        p.Longitude = ((p.Longitude + 180 + 0.001 * k) % 360) - 180; p.Sog = Math.max(5, p.Sog); p.NavigationalStatus = 0; p.Cog = (p.Cog + k * 7) % 360;
        s.socket.send(JSON.stringify(m)); sent++;
      }
      await wait();
    }
    await sleep(2000);
    const after = rss(s.child.pid), st = await s.getJson('/api/status');
    const times = async () => {
      let seed = 7; const t = [], sizes = [];
      for (let i = 0; i < N; i++) {
        seed = (seed * 1103515245 + 12345) % 2 ** 31;
        const r = await timed(s.port, `/api/track?mmsi=${list[seed % list.length].position.MetaData.MMSI}`);
        t.push(r.ms); sizes.push(r.bytes + (r.gzip ? 'g' : ''));
      }
      return `${r2(percentile(t, 0.5))} ms mediana, ${r2(percentile(t, 0.95))} ms p95 (risposta ${sizes[0]} byte${sizes[0].endsWith('g') ? ' gzip' : ''})`;
    };
    console.log(`Navi ${NAVI}, ${GIRI} giri${NORMALE ? ' (campionamento normale)' : ' (scia piena)'}: RSS ${r2(base)} MB dopo la prima ricezione, ${r2(after)} MB dopo i giri · `
      + `track ${JSON.stringify(st.track)}`);
    console.log(`/api/track (${N} navi a caso): ${await times()}; dopo 3 s di pausa: ${(await sleep(3000), await times())}`);
  } finally { await s.stop(); }
})().catch(err => { console.error(err.message); process.exit(1); });
