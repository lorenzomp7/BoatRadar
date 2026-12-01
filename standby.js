// Staffetta di aisstream fra il server principale (VM Oracle) e quello di riserva (Render) con una sola chiave.
// aisstream accetta una sola connessione per chiave: la riserva si collega solo quando il principale non risponde da
// downMs, e lascia la chiave quando il principale risponde di nuovo da upMs. Parte pura, senza timer né rete:
// server.js chiama check(ok, now) dopo ogni controllo di /api/status del principale.

const STANDBY_DEFAULTS = Object.freeze({
  checkMs: 60000,     // ogni quanto si controlla il principale
  downMs: 180000,     // principale giù da 3 min → la riserva prende la chiave
  upMs: 120000,       // principale di nuovo su da 2 min → la riserva lascia la chiave
  timeoutMs: 10000,   // tempo massimo di un controllo
});

class Standby {
  constructor(opts = {}) {
    const o = { ...STANDBY_DEFAULTS };
    for (const k of Object.keys(STANDBY_DEFAULTS)) {
      const v = Number(opts[k]);
      if (opts[k] != null && opts[k] !== '' && Number.isFinite(v) && v >= 0) o[k] = v;
    }
    this.o = o;
    this.active = false;       // true = la chiave è della riserva
    this.okSince = null;       // primo controllo riuscito di fila
    this.failSince = null;     // primo controllo fallito di fila
    this.checks = 0;
    this.lastCheck = null;
    this.lastOk = null;
    this.takes = 0;
    this.releases = 0;
  }

  // ok = il principale ha risposto 2xx. → 'take' (collegarsi ad aisstream), 'release' (scollegarsi) o null.
  check(ok, now) {
    if (!Number.isFinite(now)) return null;
    this.checks++;
    this.lastCheck = now;
    if (ok) {
      this.lastOk = now;
      this.failSince = null;
      if (this.okSince == null) this.okSince = now;
      if (this.active && now - this.okSince >= this.o.upMs) { this.active = false; this.releases++; return 'release'; }
      return null;
    }
    this.okSince = null;
    if (this.failSince == null) this.failSince = now;
    if (!this.active && now - this.failSince >= this.o.downMs) { this.active = true; this.takes++; return 'take'; }
    return null;
  }

  stats() {
    return { active: this.active, checks: this.checks, lastCheck: this.lastCheck, lastOk: this.lastOk,
      failSince: this.failSince, okSince: this.okSince, takes: this.takes, releases: this.releases };
  }
}

module.exports = { Standby, STANDBY_DEFAULTS };
