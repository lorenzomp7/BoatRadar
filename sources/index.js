// Registro delle fonti AIS (gruppo 6, lotto A, Piano 87). Ogni fonte è un modulo di sources/ con create(ctx) → oggetto con
// name, code (src delle posizioni; aisstream null), push (fonte a flusso: conta per UptimeLog), start(), stop(), active(now),
// stats(now) e, solo Open Waters, want(box, now). Per aggiungere una fonte: il suo file in sources/ e una riga in REGISTRY
// (il default contiene già digitraffic: finché la riga del lotto B non c'è, il nome si ignora senza avvisi).
// AIS_SOURCES: nomi separati da virgola (assente = DEFAULT_SOURCES, '' = nessuna fonte); OPENWATERS_REST=1 aggiunge
// openwaters e =0 lo toglie (compatibilità con test, compose e render.yaml di prima).

const REGISTRY = {
  aisstream: require('./aisstream'),
  openwaters: require('./openwaters'),
  digitraffic: require('./digitraffic'),   // lotto B (Piano 89): MQTT di meri.digitraffic.fi
  barentswatch: require('./barentswatch'),   // lotto C (Piano 91)
};
const DEFAULT_SOURCES = 'aisstream,openwaters,digitraffic,barentswatch';
// nomi del default non ancora nel registro: ignorati senza avviso (dopo i lotti B e C nessuno)
const PLANNED = new Set();

// → elenco ordinato dei nomi delle fonti accese, senza doppioni; warn(text) una volta per nome sconosciuto
function parseSources(env = process.env, { registry = REGISTRY, warn = t => console.warn(t) } = {}) {
  const raw = env.AIS_SOURCES == null ? DEFAULT_SOURCES : String(env.AIS_SOURCES);
  const out = [], seen = new Set();
  const addName = n => { if (!seen.has(n)) { seen.add(n); out.push(n); } };
  for (const part of raw.split(',')) {
    const n = part.trim().toLowerCase();
    if (!n || seen.has(n)) continue;
    if (!Object.hasOwn(registry, n)) {
      seen.add(n);
      if (!PLANNED.has(n)) warn(`fonti: sconosciuta ${n}, ignorata`);
      continue;
    }
    addName(n);
  }
  if (env.OPENWATERS_REST === '1' && Object.hasOwn(registry, 'openwaters')) addName('openwaters');
  const list = env.OPENWATERS_REST === '0' ? out.filter(n => n !== 'openwaters') : out;
  return list;
}

// Crea le fonti dei nomi dati senza avviarle (start() le avvia tutte; server.js lo fa dove prima chiamava connect()).
// ctxFor(name) → ctx della fonte (server.js ci mette emit con il nome della fonte).
function createSources(names, ctxFor, { registry = REGISTRY } = {}) {
  const list = names.filter(n => Object.hasOwn(registry, n)).map(n => registry[n].create(ctxFor(n)));
  const byName = new Map(list.map(s => [s.name, s]));
  return {
    list,
    get: name => byName.get(name) || null,
    start() { for (const s of list) s.start(); },
    want(box, now) { for (const s of list) s.want?.(box, now); },
    stats(now) { const o = {}; for (const s of list) o[s.name] = s.stats(now); return o; },
    active: now => list.filter(s => s.active(now)).map(s => s.name).sort(),
    pushConnected: () => list.some(s => s.push && s.connected?.()),
    stop() { for (const s of list) s.stop(); },
  };
}
// Crea e avvia
function startSources(names, ctxFor, opts) { const s = createSources(names, ctxFor, opts); s.start(); return s; }

module.exports = { REGISTRY, DEFAULT_SOURCES, parseSources, createSources, startSources };
