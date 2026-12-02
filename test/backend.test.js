// Punto 86a: due backend (VM Oracle e Render). config.js di GitHub Pages scritto da
// tools/config-pages.js, render.yaml e i filtri dei deploy allineati al Dockerfile.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { configJs } = require('../tools/config-pages');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// esegue config.js come farebbe il browser e restituisce window
function runConfig(src) {
  const ctx = vm.createContext({});
  ctx.window = ctx;
  vm.runInContext(src, ctx);
  return ctx;
}

const cli = env => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'config-pages.js')], {
  env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });

test('configJs: senza indirizzi nessun elenco di server, solo il commento sul Baltico', () => {
  for (const env of [{}, { API_HOST: '', VM_HOST: '', RENDER_HOST: '' }, { VM_HOST: '  ' }]) {
    const src = configJs(env);
    assert.match(src, /server non ancora configurato: solo dati del Baltico/);
    const w = runConfig(src);
    assert.equal(w.BOATRADAR_APIS, undefined);
    assert.equal(w.BOATRADAR_API, undefined);
  }
});

test('configJs: VM_HOST diventa l\'indirizzo sslip.io della VM, sempre accesa', () => {
  const w = runConfig(configJs({ VM_HOST: '130.61.10.20' }));
  assert.deepEqual(JSON.parse(JSON.stringify(w.BOATRADAR_APIS)),
    [{ url: 'https://boatradar.130-61-10-20.sslip.io/api', name: 'VM Oracle', sleeps: false }]);
  assert.equal(w.BOATRADAR_API, 'https://boatradar.130-61-10-20.sslip.io/api');
});

test('configJs: API_HOST ha la precedenza su VM_HOST', () => {
  const w = runConfig(configJs({ API_HOST: 'api.miosito.it', VM_HOST: '130.61.10.20' }));
  assert.equal(w.BOATRADAR_APIS.length, 1);
  assert.equal(w.BOATRADAR_APIS[0].url, 'https://api.miosito.it/api');
  assert.equal(w.BOATRADAR_APIS[0].name, 'VM Oracle');
});

test('configJs: solo RENDER_HOST dà un solo server, che si addormenta', () => {
  const w = runConfig(configJs({ RENDER_HOST: 'boatradar.onrender.com' }));
  assert.deepEqual(JSON.parse(JSON.stringify(w.BOATRADAR_APIS)),
    [{ url: 'https://boatradar.onrender.com/api', name: 'Render', sleeps: true }]);
  assert.equal(w.BOATRADAR_API, 'https://boatradar.onrender.com/api');
});

test('configJs: con entrambi prima la VM poi Render, BOATRADAR_API è il primo', () => {
  const src = configJs({ VM_HOST: '130.61.10.20', RENDER_HOST: 'boatradar.onrender.com' });
  const w = runConfig(src);
  assert.deepEqual(JSON.parse(JSON.stringify(w.BOATRADAR_APIS.map(b => [b.name, b.url, b.sleeps]))), [
    ['VM Oracle', 'https://boatradar.130-61-10-20.sslip.io/api', false],
    ['Render', 'https://boatradar.onrender.com/api', true],
  ]);
  assert.equal(w.BOATRADAR_API, w.BOATRADAR_APIS[0].url);
  assert.match(src, /window\.BOATRADAR_API = window\.BOATRADAR_APIS\[0\]\.url;/);
});

test('configJs: RENDER_HOST copiato con https:// e / finale viene ripulito', () => {
  for (const h of ['https://x.onrender.com/', 'https://x.onrender.com', 'x.onrender.com/', ' x.onrender.com ', 'HTTPS://x.onrender.com//']) {
    const w = runConfig(configJs({ RENDER_HOST: h }));
    assert.equal(w.BOATRADAR_APIS[0].url, 'https://x.onrender.com/api', h);
  }
});

test('configJs: lo stesso indirizzo per VM e Render compare una volta sola', () => {
  const w = runConfig(configJs({ API_HOST: 'api.miosito.it', RENDER_HOST: 'https://api.miosito.it/' }));
  assert.equal(w.BOATRADAR_APIS.length, 1);
  assert.equal(w.BOATRADAR_APIS[0].name, 'VM Oracle');
});

test('configJs: un indirizzo non valido è un errore, non finisce in config.js', () => {
  for (const env of [{ RENDER_HOST: 'x";alert(1)//' }, { API_HOST: 'a b.it' }, { VM_HOST: '1.2.3.4/x' },
    { RENDER_HOST: 'x.onrender.com/api' }, { API_HOST: 'host:porta' }]) {
    assert.throws(() => configJs(env), /non valido/, JSON.stringify(env));
  }
  assert.doesNotThrow(() => configJs({ API_HOST: 'api.miosito.it:8443' }), 'la porta è ammessa');
});

test('configJs: host valido = etichette a-z0-9 col trattino solo all\'interno, porta facoltativa 1-65535', () => {
  for (const h of ['a.it', 'x-y.onrender.com', 'boatradar-ab12.onrender.com', 'API.MioSito.IT', 'localhost',
    'api.miosito.it:1', 'api.miosito.it:8443', 'api.miosito.it:65535', 'https://api.miosito.it:8443/']) {
    for (const name of ['API_HOST', 'RENDER_HOST']) {
      assert.doesNotThrow(() => configJs({ [name]: h }), `${name}=${h}`);
    }
  }
  for (const h of ['-a.it', 'a-.it', 'a.-b.it', 'a..it', '.a.it', 'a.it.', 'a_b.it', 'à.it', '-',
    'a.it:0', 'a.it:65536', 'a.it:99999', 'a.it:', ':8443', 'a.it:80:90', 'a.it:-1', 'a.it:8o']) {
    for (const name of ['API_HOST', 'RENDER_HOST']) {
      assert.throws(() => configJs({ [name]: h }), { message: new RegExp(`^${name} non valido`) }, `${name}=${h}`);
    }
  }
});

test('configJs: il messaggio d\'errore riporta il valore inserito, non quello ripulito o derivato', () => {
  const msg = env => { try { configJs(env); } catch (err) { return err.message; } assert.fail(`nessun errore per ${JSON.stringify(env)}`); };
  assert.ok(msg({ RENDER_HOST: ' https://-x.onrender.com/ ' }).includes(JSON.stringify(' https://-x.onrender.com/ ')));
  assert.ok(msg({ API_HOST: 'HTTPS://a..it//' }).includes(JSON.stringify('HTTPS://a..it//')));
  for (const v of ['1.2.3.4/x', '300.1.2.3', 'https://130.61.10.20', '-vm.it']) {
    const m = msg({ VM_HOST: v });
    assert.match(m, /^VM_HOST non valido/, v);
    assert.ok(m.includes(JSON.stringify(v)), `${v} nel messaggio: ${m}`);
    assert.doesNotMatch(m, /sslip\.io"/, 'non il nome sslip.io derivato');
  }
});

test('configJs: VM_HOST è un IPv4 o un nome, senza schema, porta né barra (deploy-backend.yml lo usa per ssh)', () => {
  assert.equal(runConfig(configJs({ VM_HOST: '130.61.10.20' })).BOATRADAR_APIS[0].url, 'https://boatradar.130-61-10-20.sslip.io/api');
  assert.equal(runConfig(configJs({ VM_HOST: '0.0.0.0' })).BOATRADAR_APIS.length, 1);
  assert.equal(runConfig(configJs({ VM_HOST: '255.255.255.255' })).BOATRADAR_APIS.length, 1);
  assert.doesNotThrow(() => configJs({ VM_HOST: 'vm.miosito.it', API_HOST: 'vm.miosito.it' }), 'un nome è ammesso con API_HOST');
  // sslip.io funziona solo con un IP: un nome senza API_HOST darebbe un indirizzo che non risolve
  assert.throws(() => configJs({ VM_HOST: 'vm.miosito.it' }), { message: /^VM_HOST non valido.*API_HOST/ });
  for (const v of ['https://130.61.10.20', 'http://130.61.10.20', 'HTTPS://vm.miosito.it', 'ssh://vm.miosito.it',
    '130.61.10.20/', '130.61.10.20:22', 'vm.miosito.it:22', 'ubuntu@130.61.10.20',
    '256.1.1.1', '1.2.3', '1.2.3.4.5', '1.2.3.-4', '-vm.it', 'vm .it']) {
    assert.throws(() => configJs({ VM_HOST: v }), { message: /^VM_HOST non valido/ }, v);
  }
  // con API_HOST impostato VM_HOST non entra in config.js, ma resta quello che usa ssh: va controllato lo stesso
  assert.throws(() => configJs({ API_HOST: 'api.miosito.it', VM_HOST: 'https://130.61.10.20' }), { message: /^VM_HOST non valido/ });
});

test('tools/config-pages.js da riga di comando: stampa config.js, exit 1 con un indirizzo non valido', () => {
  const ok = cli({ VM_HOST: '130.61.10.20', RENDER_HOST: 'boatradar.onrender.com' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, configJs({ VM_HOST: '130.61.10.20', RENDER_HOST: 'boatradar.onrender.com' }));
  assert.equal(runConfig(ok.stdout).BOATRADAR_APIS.length, 2);

  const none = cli({});
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /solo dati del Baltico/);

  const bad = cli({ RENDER_HOST: 'x";alert(1)//' });
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '', 'niente in config.js');
  assert.match(bad.stderr, /RENDER_HOST/);

  const badVm = cli({ VM_HOST: 'https://130.61.10.20' });
  assert.equal(badVm.status, 1);
  assert.equal(badVm.stdout, '', 'niente in config.js');
  assert.ok(badVm.stderr.includes('VM_HOST non valido: "https://130.61.10.20"'), badVm.stderr);
});

// pages.yml con le virgolette del comando shell (\") lette come virgolette semplici
const pagesYml = () => read('.github/workflows/pages.yml').replace(/\\"/g, '"');
// elenco "paths: [a, b, …]" di una riga di un file YAML
const inlinePaths = (yml, what) => {
  const m = yml.match(/^\s*paths:\s*\[([^\]]*)\]/m);
  assert.ok(m, `paths: [...] non trovato in ${what}`);
  return m[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
};
const covered = (file, globs) => globs.some(g => g === file || (g.endsWith('/**') && file.startsWith(g.slice(0, -2))));

test('pages.yml scrive config.js con tools/config-pages.js e passa RENDER_HOST', () => {
  const yml = pagesYml();
  assert.match(yml, /node tools\/config-pages\.js > _site\/config\.js/);
  // la variabile del repo, se c'è, altrimenti il server attuale (VM creata il 01/12/2026, servizio Render attuale)
  assert.match(yml, /RENDER_HOST: \$\{\{ vars\.RENDER_HOST(?: \|\| '[a-z0-9.-]+') \}\}/);
  assert.match(yml, /API_HOST: \$\{\{ vars\.API_HOST \}\}/);
  // l'IP della VM solo dal secret (test «l'IP della VM non è scritto nella repo»)
  assert.match(yml, /VM_HOST: \$\{\{ secrets\.VM_HOST \}\}/);
  assert.ok(inlinePaths(yml, 'pages.yml').includes('tools/config-pages.js'), 'tools/config-pages.js nei paths di pages.yml');
  assert.doesNotMatch(yml, /printf 'window\.BOATRADAR_API/, 'il vecchio printf non c\'è più');
  // config.js con la versione dell'esecuzione e del tentativo: un nuovo RENDER_HOST non resta nella cache
  // del browser, nemmeno con «Re-run» (stesso GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT diverso)
  const v = '\\?v=\\$\\{GITHUB_RUN_ID\\}-\\$\\{GITHUB_RUN_ATTEMPT\\}';
  assert.match(yml, new RegExp(`sed -i [^\\n]*src="config\\.js"[^\\n]*src="config\\.js${v}"[^\\n]*_site/index\\.html`));
  assert.match(yml, new RegExp(`grep -q[^\\n]*src="config\\.js${v}"[^\\n]*_site/index\\.html`));
  assert.doesNotMatch(yml, /config\.js\?v=\$\{GITHUB_RUN_ID\}"/, 'la versione senza il tentativo non c\'è più');
  assert.match(read('boatradar.html'), /<script src="config\.js"><\/script>/, 'la riga che sed sostituisce');
});

// La repo è pubblica: l'IP della VM sta solo nel secret VM_HOST. Nessun file tracciato da git lo scrive, né come IP
// (al posto del secret o della variabile) né dentro un nome sslip.io; l'unico IP ammesso negli esempi è 130.61.10.20.
test('l\'IP della VM non è scritto nella repo: solo il secret VM_HOST', () => {
  const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(tracked.status, 0, 'git ls-files');
  const files = tracked.stdout.split('\0').filter(f => /\.(ya?ml|md|js|json|sh|html)$/.test(f) || f === 'Dockerfile')
    .filter(f => !f.startsWith('vendor/') && f !== 'package-lock.json' && fs.existsSync(path.join(ROOT, f)));
  assert.ok(files.includes('render.yaml') && files.includes('.github/workflows/sentinella.yml'), 'file da controllare');
  const examples = new Set(['130-61-10-20', '130.61.10.20']);
  for (const f of files) {
    const text = read(f);
    for (const m of text.matchAll(/\b(\d{1,3}(?:-\d{1,3}){3})\.sslip\.io/g)) {
      assert.ok(examples.has(m[1]), `${f}: nome sslip.io con un IP vero (${m[1].replace(/\d/g, '#')}): usa il secret VM_HOST`);
    }
    for (const m of text.matchAll(/VM_HOST\s*[:=]\s*\$\{\{([^}]*)\}\}/g)) {
      assert.match(m[1].trim(), /^secrets\.VM_HOST$/, `${f}: VM_HOST va preso solo dal secret, senza IP di riserva`);
    }
  }
  for (const f of files.filter(x => x.startsWith('.github/workflows/') || x === 'render.yaml')) {
    for (const m of read(f).matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)) {
      assert.ok(examples.has(m[0]), `${f}: indirizzo IPv4 scritto nel file: usa il secret VM_HOST`);
    }
  }
  // AISSTREAM_STANDBY_URL contiene l'IP: su Render la scrive staffetta-render.yml dal secret
  assert.match(read('render.yaml'), /- key: AISSTREAM_STANDBY_URL\s*\n\s*sync: false/);
  const staffetta = read('.github/workflows/staffetta-render.yml');
  assert.match(staffetta, /STANDBY_URL="https:\/\/\$\{API_HOST:-boatradar\.\$\{VM_HOST\/\/\.\/-\}\.sslip\.io\}\/api\/status"/);
  // i workflow nascondono nei log anche la forma con i trattini
  for (const f of ['deploy-backend.yml', 'pages.yml', 'sentinella.yml', 'staffetta-render.yml']) {
    assert.match(read(`.github/workflows/${f}`), /::add-mask::\$\{?(?:VM_HOST\/\/\.\/-\}|ip\b)/, `${f}: ::add-mask:: della forma con i trattini`);
  }
});

// Un cambio del file su main riavvia sentinella e staffetta con il codice nuovo; solo il push ferma l'esecuzione
// in corso della sentinella (cron e catena aspettano la fine). Le sessioni di Claude non possono usare le API delle Actions.
test('sentinella e staffetta ripartono quando cambia il loro file su main', () => {
  const sent = read('.github/workflows/sentinella.yml');
  assert.match(sent, /push:\s*\n\s*branches: \[main\]\s*\n\s*paths: \[\.github\/workflows\/sentinella\.yml\]/);
  assert.match(sent, /cancel-in-progress: \$\{\{ github\.event_name == 'push' \}\}/);
  assert.match(read('.github/workflows/staffetta-render.yml'),
    /push:\s*\n\s*branches: \[main\]\s*\n\s*paths: \[\.github\/workflows\/staffetta-render\.yml\]/);
});

// La catena della sentinella non dipende dal cron (GitHub non l'ha mai avviato: nessuna esecuzione «Scheduled» dal
// 01/12/2026): ogni esecuzione mette in coda la successiva all'inizio, prima dei controlli, così un runner perso, un
// timeout o un passo finale saltato non la rompono. Il gruppo di concurrency tiene in attesa la successiva finché
// questa non finisce.
test('sentinella: la successiva va in coda all\'inizio, poi a controllo durante e alla fine', () => {
  const sent = read('.github/workflows/sentinella.yml');
  const steps = sent.split(/\n\s{6}- name: /).slice(1).map(s => ({ name: s.split('\n')[0], body: s }));
  const names = steps.map(s => s.name);
  const at = n => names.findIndex(x => x.startsWith(n));
  const segreto = at('Controlla il secret VM_HOST');
  const coda = at('Metti in coda la prossima esecuzione');
  const controlli = at('Controlli fino alla prossima esecuzione');
  const pausa = at('Pausa dopo un errore');
  const fine = at('Controlla la coda alla fine');
  assert.ok(segreto >= 0 && coda > segreto && controlli > coda && pausa > controlli && fine > pausa, names.join(' | '));
  // senza il secret la catena si ferma (niente successiva in coda)
  assert.doesNotMatch(steps[coda].body, /if:.*(always|failure)\(\)/, 'dopo un secret mancante non parte');
  assert.doesNotMatch(steps[coda].body, /continue-on-error: true/, 'se la coda fallisce si vede');
  // la funzione che mette in coda: solo se non c'è già un'esecuzione in attesa, con nuovi tentativi
  assert.match(sent, /in_coda\(\)\s*\{[\s\S]*?gh run list --workflow sentinella\.yml[\s\S]*?queued[\s\S]*?pending[\s\S]*?\}/);
  assert.match(sent, /accoda\(\)\s*\{[\s\S]*?in_coda[\s\S]*?gh workflow run sentinella\.yml --ref "\$GITHUB_REF_NAME"[\s\S]*?\}/);
  assert.match(steps[controlli].body, /accoda/, 'durante i controlli la coda si ricontrolla');
  // un errore subito non crea un giro di esecuzioni a raffica
  assert.match(steps[pausa].body, /if: failure\(\) && steps\.segreto\.outcome == 'success'/);
  // alla fine anche se annullata o scaduta: coda e guardia (GitHub non crea workflow_run per le esecuzioni della catena)
  assert.match(steps[fine].body, /if: always\(\) && steps\.segreto\.outcome == 'success'/);
  assert.match(steps[fine].body, /accoda/);
  assert.match(steps[fine].body, /gh workflow run guardia-sentinella\.yml --ref "\$GITHUB_REF_NAME" -f dopo="\$GITHUB_RUN_ID"/);
  // il vecchio passo che avviava la successiva solo alla fine non c'è più
  assert.equal(at('Avvia la prossima esecuzione'), -1);
  // timeout: oltre la durata dei controlli, entro il massimo di GitHub (360 min)
  const timeout = Number(/timeout-minutes: (\d+)/.exec(sent)[1]);
  const durata = Number(/DURATA: \$\{\{ inputs\.durata \|\| vars\.SENTINELLA_DURATA \|\| '(\d+)' \}\}/.exec(sent)[1]);
  assert.ok(timeout <= 360 && timeout * 60 - durata >= 15 * 60, `timeout ${timeout} min, durata ${durata} s`);
});

// Guardia della sentinella: se un'esecuzione della sentinella muore prima di mettere in coda la successiva (es. fallisce
// già in «Set up job»), la catena si fermerebbe. La guardia parte quando un'esecuzione della sentinella finisce, in
// qualunque modo (workflow_run completed), e per un'ora controlla che ce ne sia una in corso; se no la riavvia, e se non
// riparte apre una issue.
test('guardia della sentinella: riparte da workflow_run e riavvia la catena ferma', () => {
  const g = read('.github/workflows/guardia-sentinella.yml');
  assert.match(g, /workflow_run:\s*\n\s*workflows: \[Sentinella VM\]\s*\n\s*types: \[completed\]/);
  assert.match(g, /workflow_dispatch:\s*\n\s*inputs:\s*\n\s*dopo:/);
  // l'esecuzione che ha avviato la guardia (ancora nel suo ultimo passo) non conta come «in corso»
  assert.match(g, /DOPO: \$\{\{ inputs\.dopo \|\| github\.event\.workflow_run\.id \|\| '' \}\}/);
  assert.match(g, /select\(\(\.databaseId \| tostring\) != env\.DOPO\)/);
  // nome uguale a quello della sentinella, altrimenti workflow_run non parte
  assert.match(read('.github/workflows/sentinella.yml'), /^name: Sentinella VM$/m);
  assert.match(g, /concurrency:\s*\n\s*group: guardia-sentinella\s*\n(?:\s*#.*\n)*\s*cancel-in-progress: true/);
  assert.match(g, /actions: write/);
  assert.match(g, /issues: write/);
  // esce appena vede un'esecuzione in corso; riavvia solo senza esecuzioni in corso né in attesa (o in attesa da troppo)
  assert.match(g, /gh run list --workflow sentinella\.yml/);
  assert.match(g, /in_progress/);
  assert.match(g, /gh workflow run sentinella\.yml --ref "\$RAMO"/);
  assert.match(g, /RAMO: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  // un errore dell'API di GitHub non fa riavviare (niente doppioni durante un guasto)
  assert.match(g, /\|\| \{[^}]*continue; \}/);
  // se dopo un'ora non è ripartita: issue e passo fallito (si vede in Actions)
  assert.match(g, /gh issue create/);
  assert.match(g, /exit 1/);
  const timeout = Number(/timeout-minutes: (\d+)/.exec(g)[1]);
  assert.ok(timeout >= 65 && timeout <= 90, `timeout ${timeout}`);
  assert.doesNotMatch(g, /VM_HOST/, 'la guardia non tocca la VM');
});

test('render.yaml: servizio Docker Free, chiave aisstream segreta, CORS verso Pages', () => {
  const y = read('render.yaml');
  assert.match(y, /^\s*-\s*type:\s*web\s*$/m);
  assert.match(y, /^\s*runtime:\s*docker\s*$/m);
  assert.match(y, /^\s*plan:\s*free\s*$/m);
  assert.match(y, /^\s*dockerfilePath:\s*\.\/Dockerfile\s*$/m);
  assert.match(y, /^\s*healthCheckPath:\s*\/api\/status\s*$/m);
  // deploy solo da main, a ogni commit (filtrato da buildFilter), come i workflow della VM e di Pages
  assert.match(y, /^\s*branch:\s*main\s*$/m);
  assert.match(y, /^\s*autoDeployTrigger:\s*commit\s*$/m);
  assert.doesNotMatch(y, /key:\s*PORT\b/, 'la porta la sceglie Render');
  const env = y.split(/^\s*-\s*key:\s*/m).slice(1).map(b => b.split(/\n(?=\s*-\s)/)[0]);
  const key = env.find(b => b.startsWith('AISSTREAM_KEY'));
  assert.ok(key, 'AISSTREAM_KEY in envVars');
  assert.match(key, /sync:\s*false/);
  assert.doesNotMatch(key, /value:/, 'la chiave non sta nel file');
  const cors = env.find(b => b.startsWith('CORS_ORIGIN'));
  assert.ok(cors, 'CORS_ORIGIN in envVars');
  assert.match(cors, /value:\s*https:\/\/lorenzomp7\.github\.io\s*$/);
});

test('ogni file copiato dal Dockerfile fa partire il deploy della VM e quello di Render', () => {
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l))
    .flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('server.js') && copied.includes('public/ais-logic.js'));
  const vmPaths = inlinePaths(read('.github/workflows/deploy-backend.yml'), 'deploy-backend.yml');
  const renderPaths = inlinePaths(read('render.yaml'), 'render.yaml');
  for (const f of [...copied, 'Dockerfile']) {
    assert.ok(covered(f, vmPaths), `${f} manca nei paths di deploy-backend.yml`);
    assert.ok(covered(f, renderPaths), `${f} manca nel buildFilter di render.yaml`);
  }
  assert.ok(renderPaths.includes('render.yaml'));
});

test('pages.yml e deploy-backend.yml partono solo dai push su main, come Render', () => {
  for (const f of ['.github/workflows/pages.yml', '.github/workflows/deploy-backend.yml']) {
    const m = read(f).match(/^on:\s*\n(?:[ \t]+.*\n|\s*\n)*?[ \t]+push:\s*\n[ \t]+branches:\s*\[([^\]]*)\]/m);
    assert.ok(m, `on.push.branches non trovato in ${f}`);
    assert.deepEqual(m[1].split(',').map(s => s.trim()), ['main'], f);
  }
});
