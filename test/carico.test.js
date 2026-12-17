// tools/carico.js deve continuare a funzionare con server.js: piccola esecuzione reale e dati ripetibili.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { ships, args } = require('../tools/carico');

test('le navi sintetiche sono sempre le stesse e hanno coordinate valide', () => {
  const a = [...ships(500)], b = [...ships(500)];
  assert.deepEqual(a, b);
  assert.equal(new Set(a.map(s => s.position.MetaData.MMSI)).size, 500);
  for (const s of a) {
    const p = s.position.Message.PositionReport;
    assert.ok(Math.abs(p.Latitude) <= 90 && Math.abs(p.Longitude) <= 180);
  }
});

test('opzioni non valide vengono rifiutate', () => {
  assert.throws(() => args(['--navi', '0']), /positivi/);
  assert.throws(() => args(['--boh', '1']), /sconosciuta/);
  assert.throws(() => args(['--filtro']), /--filtro/);
  assert.equal(args(['--filtro', 'types=tanker']).filtro, 'types=tanker');
  assert.equal(args([]).filtro, null);
  assert.throws(() => args(['--cerca']), /--cerca/);
  assert.equal(args(['--cerca', 'NAVE 1']).cerca, 'NAVE 1');
  assert.throws(() => args(['--dim']), /--dim/, 'dim=1 solo con fmt=2');
  assert.equal(args(['--formato', '2', '--dim']).dim, true);
  assert.equal(args(['--delta', '--dim']).dim, true);
  // gruppo 6, lotto B
  assert.equal(args(['--digitraffic', '50', '--durata', '20']).digitraffic, 50);
  assert.equal(args([]).digitraffic, 0);
  assert.throws(() => args(['--digitraffic', '0.5']), /--digitraffic/);
});

// senza variabili di proxy: la misura non deve dipendere dalla macchina che esegue i test
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(https?|no|all)_proxy$|^NODE_USE_ENV_PROXY$/i.test(k)) delete env[k];
  return env;
}

test('una piccola misura reale termina e riporta memoria e viste', async () => {
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '300', '--richieste', '3'],
    { timeout: 30000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Navi: 300 /);
  assert.match(out, /MB ogni 1000 navi/);
  assert.match(out, /Vista mondo: 300 navi su 300/);
  assert.match(out, /Vista porto: \d+ navi/);
  assert.doesNotMatch(out, /filtrata/, 'senza --filtro nessuna vista filtrata');
});

test('con --filtro stampa anche la vista mondo filtrata (punto 9)', async () => {
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '300', '--richieste', '2', '--filtro', 'types=tanker'],
    { timeout: 30000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Vista mondo: 300 navi su 300/);
  // TYPES di carico.js: 2 petroliere (tipi 84 e 80) ogni 10 navi
  assert.match(out, /Vista mondo filtrata \(types=tanker\): 60 navi su 60,/);
});

test('con --filtro hazard=1 la vista mondo filtrata ha solo i carichi pericolosi (punto 46)', async () => {
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '300', '--richieste', '2', '--filtro', 'hazard=1'],
    { timeout: 30000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  // TYPES di carico.js: un tipo 71 (X) e un 84 (OS) ogni 10 navi
  assert.match(out, /Vista mondo filtrata \(hazard=1\): 60 navi su 60,/);
});

test('con --cerca misura anche /api/search (punto 12)', async () => {
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '300', '--richieste', '2', '--cerca', 'NAVE 1'],
    { timeout: 30000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Ricerca «NAVE 1»: 25 risultati, [\d.]+ KB gzip, [\d.]+ ms mediana, [\d.]+ ms p95/);
});

test('con --snapshot misura salvataggio e ripristino dei dati statici (punto 22)', async () => {
  assert.equal(args(['--snapshot']).snapshot, true);
  assert.equal(args([]).snapshot, false);
  assert.equal(args(['--snapshot', '--navi', '5']).navi, 5, '--snapshot non prende un valore');
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '300', '--richieste', '2', '--snapshot'],
    { timeout: 30000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Snapshot: 300 navi, [\d.]+ KB gzip · salvataggio [\d.]+ ms \(blocco massimo [\d.]+ ms\) · ripristino [\d.]+ ms \(blocco massimo [\d.]+ ms\)/);
});

test('con --formato 2 le viste si chiedono nel formato compatto (lotto C, punto 21)', async () => {
  assert.equal(args([]).formato, 1);
  assert.equal(args(['--formato', '2']).formato, 2);
  assert.throws(() => args(['--formato', '3']), /--formato/);
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '300', '--richieste', '2', '--formato', '2'],
    { timeout: 30000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /formato compatto \(fmt=2\)/);
  assert.match(out, /Vista mondo: 300 navi su 300/);
});

test('con --delta misura gli aggiornamenti incrementali dopo lo spostamento del 5 % delle navi (lotto C, punto 66)', async () => {
  assert.equal(args(['--delta']).delta, true);
  assert.equal(args([]).delta, false);
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '400', '--richieste', '2', '--delta'],
    { timeout: 30000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Delta dopo lo spostamento di 20 navi \(5 %\):/);
  assert.match(out, /  porto: delta \d+ righe e 0 tolte su \d+, [\d.]+ KB gzip contro [\d.]+ della completa \([\d.]+ %\), [\d.]+ ms mediana, [\d.]+ ms p95/);
  assert.match(out, /  mondo: delta 20 righe e 0 tolte su 400,/, '400 navi: il mondo non è un campione');
});

test('--spostate (revisione 7): percentuale di navi spostate per --delta, da 1 a 100, default 5', () => {
  const { movedIndexes } = require('../tools/carico');
  assert.equal(args([]).spostate, 5);
  assert.equal(args(['--delta', '--spostate', '50']).spostate, 50);
  assert.throws(() => args(['--spostate', '0']), /--spostate/);
  assert.throws(() => args(['--spostate', '101']), /--spostate/);
  assert.deepEqual(movedIndexes(100, 5), [0, 20, 40, 60, 80], '5 %: una ogni 20, come prima');
  assert.equal(movedIndexes(1000, 50).length, 500);
  assert.equal(movedIndexes(1000, 100).length, 1000);
});

test('lotto A (media-3): --scia R e --fantasmi', async () => {
  assert.equal(args(['--scia', '61']).scia, 61);
  assert.equal(args([]).scia, 0);
  assert.throws(() => args(['--scia', 'x']), /--scia/);
  assert.throws(() => args(['--scia', '1.5']), /--scia/);
  assert.equal(args(['--fantasmi']).fantasmi, true);
  assert.equal(args([]).fantasmi, false);
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '200', '--richieste', '3', '--scia', '5'],
    { timeout: 60000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Scia \(5 giri\): [\d.-]+ MB ogni 1000 navi in più/);
  assert.match(out, /1200 fix/, 'prima posizione e 5 giri: 6 fix per nave');
  assert.match(out, /\/api\/track 6 righe/);
});

test('--oltre e --copertura (lotto A, media-4): opzioni, oggetti sintetici ripetibili, piccola misura reale', async () => {
  const { oltreObjects, OLTRE_COUNTS } = require('../tools/carico');
  assert.equal(args(['--oltre']).oltre, true);
  assert.equal(args(['--copertura', '500']).copertura, 500);
  assert.throws(() => args(['--copertura', '-1']), /--copertura/);
  const a = [...oltreObjects()];
  assert.deepEqual(a, [...oltreObjects()]);
  assert.equal(a.length, OLTRE_COUNTS.aton + OLTRE_COUNTS.base + OLTRE_COUNTS.air + OLTRE_COUNTS.beacon);
  assert.doesNotMatch(JSON.stringify(a.slice(0, 50)), /APIKey/i);
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '200', '--richieste', '2', '--oltre', '--copertura', '3000'],
    { timeout: 60000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Oltre le navi: \{"aton":10000,"base":2000,"air":50,"beacon":20,/);
  assert.match(out, /\/api\/objects porto \d+ righe/);
  assert.match(out, /\/api\/coverage senza cache: porto/);
  assert.match(out, /Copertura con 3000 celle in più: \{"cells":\d+/);
});

test('gruppo 5, lotto A: --stream C (--durata S) e --salute misurano diretta contro polling e costo della salute', async () => {
  assert.equal(args(['--stream', '50']).stream, 50);
  assert.equal(args([]).stream, 0);
  assert.equal(args(['--salute', '--navi', '5']).navi, 5, '--salute non prende un valore');
  assert.throws(() => args(['--stream', '-1']), /--stream/);
  assert.throws(() => args(['--stream', '5', '--durata', '1']), /--durata/);
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '600', '--richieste', '2', '--stream', '2', '--durata', '5', '--salute'],
    { timeout: 45000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  assert.match(out, /Diretta \(5 s = [\d.]+ h vere, .* 3 connessioni in 2 gruppi\)/);
  assert.match(out, /porto 2 client: diretta [\d.]+ KB\/h, polling [\d.]+ KB\/h \(\d+ richieste\), rapporto [\d.]+/);
  assert.match(out, /regione 1 client: diretta/);
  assert.match(out, /push per gruppo [\d.]+ \/ [\d.]+ ms/);
  assert.match(out, /Salute: FlowHealth\.add [\d.]+ ns per messaggio · navi uniche \(30\.000 \+ 100\.000\) [\d.]+ \/ [\d.]+ ms/);
});

test('con --barentswatch N misura la fonte BarentsWatch contro il finto locale (gruppo 6, lotto C)', async () => {
  assert.throws(() => args(['--barentswatch', '0.5']), /--barentswatch/);
  assert.throws(() => args(['--barentswatch', '5000']), /--barentswatch/);
  assert.equal(args(['--barentswatch', '50']).barentswatch, 50);
  const out = await new Promise((resolve, reject) => execFile(process.execPath,
    [path.join(__dirname, '..', 'tools', 'carico.js'), '--navi', '300', '--richieste', '2', '--barentswatch', '50', '--durata', '5'],
    { timeout: 40000, env: cleanEnv() }, (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  const m = /BarentsWatch \(50 msg\/s per 5 s, 1000 navi\): (\d+) inviati, (\d+) ricevuti, (\d+) accettati/.exec(out);
  assert.ok(m, out);
  assert.ok(+m[1] >= 200, `${m[1]} inviati`);
  assert.equal(m[2], m[1], 'tutti ricevuti');
  assert.equal(m[3], m[1], 'tutti accettati (navi diverse o più nuove)');
  assert.match(out, /server [\d.]+ µs per messaggio, [\d.]+ % di un core/);
});

test('punto 98: --rade e --giorni (simulazione di rade e ormeggi, senza server né chiavi)', () => {
  assert.equal(args(['--rade']).rade, true);
  assert.equal(args([]).rade, false);
  assert.equal(args(['--rade', '--giorni', '3']).giorni, 3);
  assert.equal(args([]).giorni, 7);
  assert.throws(() => args(['--giorni', '0']), /--giorni/);
  assert.throws(() => args(['--giorni', '61']), /--giorni/);
  assert.throws(() => args(['--giorni', '1.5']), /--giorni/);
  assert.equal(args([]) ['rade-navi'], 3);
  assert.equal(args(['--rade-navi', '1'])['rade-navi'], 1);
  assert.throws(() => args(['--rade-navi', '0']), /--rade-navi/);
});

test('punto 98: --rade --navi 1200 --giorni 2 gira e trova le rade (piccola esecuzione reale)', async () => {
  const out = await new Promise((resolve, reject) => execFile(process.execPath, [path.join(__dirname, '..', 'tools', 'carico.js'), '--rade', '--navi', '1200', '--giorni', '2'],
    { env: cleanEnv(), timeout: 60000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
  const j = JSON.parse(/rade, 2 giorni simulati: (.*)$/m.exec(out)[1]);
  assert.equal(j.navi, 1200);
  assert.equal(j.zone.radeNavi, 3);
  assert.equal(typeof j.zone.bloccoMaxMs, 'number');
  assert.ok(j.celle > 0 && j.flush.n >= 48);
  assert.equal(j.zone.radeAttese, 20);
  assert.ok(j.zone.radeTrovate >= 15, `rade trovate ${j.zone.radeTrovate}`);
});
