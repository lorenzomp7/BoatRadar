// Client MQTT 3.1.1 minimo (gruppo 6, lotto B, Piano 89) per Digitraffic, scritto da zero sopra `ws` (nessuna dipendenza
// npm nuova: il pacchetto mqtt pesa 1,9 MB con 15 dipendenze). Solo quello che serve a un abbonato: CONNECT (sessione
// pulita, keepalive, clientId), SUBSCRIBE, PUBLISH ricevuti in QoS 0 e 1 (con PUBACK), PINGREQ / PINGRESP, DISCONNECT.
// Parte pura: codifica dei pacchetti e Decoder (byte del flusso → pacchetti, anche spezzati fra due frame o più pacchetti in
// un frame; lunghezza variabile di 1-4 byte; tetto per pacchetto). La connessione (WebSocket con il sottoprotocollo 'mqtt',
// timer, riconnessione) sta in sources/digitraffic.js. Anche i pacchetti del broker (CONNACK, SUBACK, PUBLISH, PINGRESP) si
// codificano qui: li usa il broker finto dei test (test/finto-mqtt.js), e il Decoder legge anche quelli del client.
// Riferimento: MQTT Version 3.1.1, OASIS Standard, 29/10/2014 (§2 formato, §3 pacchetti).

const TYPE = Object.freeze({ CONNECT: 1, CONNACK: 2, PUBLISH: 3, PUBACK: 4, SUBSCRIBE: 8, SUBACK: 9, UNSUBSCRIBE: 10,
  UNSUBACK: 11, PINGREQ: 12, PINGRESP: 13, DISCONNECT: 14 });
const NAMES = Object.fromEntries(Object.entries(TYPE).map(([k, v]) => [v, k.toLowerCase()]));
const MAX_PACKET = 256 * 1024;     // tetto per pacchetto (byte dopo l'intestazione fissa): oltre, il flusso è guasto
const MAX_REMAINING = 268_435_455; // massimo della lunghezza variabile a 4 byte (§2.2.3)

class MqttError extends Error {}

// Lunghezza variabile (§2.2.3): 7 bit per byte, il bit alto dice che ne segue un altro; da 1 a 4 byte
function encodeLength(n) {
  if (!Number.isInteger(n) || n < 0 || n > MAX_REMAINING) throw new MqttError(`lunghezza non valida: ${n}`);
  const out = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Buffer.from(out);
}
// Stringa UTF-8 con la lunghezza in 2 byte (§1.5.3)
function encodeString(s) {
  const b = Buffer.from(String(s), 'utf8');
  if (b.length > 65535) throw new MqttError('stringa troppo lunga');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(b.length);
  return Buffer.concat([len, b]);
}
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n & 0xffff); return b; };
const packet = (first, body) => Buffer.concat([Buffer.from([first]), encodeLength(body.length), body]);

// CONNECT (§3.1): «MQTT», livello 4, flag (solo sessione pulita: niente utente, password né testamento), keepalive in
// secondi, poi il clientId (1-23 caratteri [0-9a-zA-Z] per essere accettato da ogni broker, §3.1.3.1)
function encodeConnect({ clientId, keepalive = 30, clean = true } = {}) {
  if (typeof clientId !== 'string' || !clientId) throw new MqttError('clientId mancante');
  if (!Number.isInteger(keepalive) || keepalive < 0 || keepalive > 65535) throw new MqttError('keepalive non valido');
  return packet(0x10, Buffer.concat([encodeString('MQTT'), Buffer.from([4, clean ? 0x02 : 0x00]), u16(keepalive),
    encodeString(clientId)]));
}
// SUBSCRIBE (§3.8): intestazione 0x82 (i bit riservati valgono 0010), id del pacchetto, poi argomento + QoS massima
function encodeSubscribe(id, topics) {
  if (!Number.isInteger(id) || id < 1 || id > 65535) throw new MqttError('id del pacchetto non valido');
  if (!Array.isArray(topics) || !topics.length) throw new MqttError('nessun argomento');
  return packet(0x82, Buffer.concat([u16(id), ...topics.map(t => {
    const { topic, qos = 0 } = typeof t === 'string' ? { topic: t } : t;
    return Buffer.concat([encodeString(topic), Buffer.from([qos & 3])]);
  })]));
}
const encodePingreq = () => Buffer.from([0xc0, 0x00]);
const encodePingresp = () => Buffer.from([0xd0, 0x00]);
const encodeDisconnect = () => Buffer.from([0xe0, 0x00]);
const encodePuback = id => packet(0x40, u16(id));
const encodeConnack = (code = 0, sessionPresent = false) => packet(0x20, Buffer.from([sessionPresent ? 1 : 0, code & 0xff]));
const encodeSuback = (id, granted = [0]) => packet(0x90, Buffer.concat([u16(id), Buffer.from(granted)]));
// PUBLISH (§3.3): id solo con QoS 1 o 2
function encodePublish(topic, payload, { qos = 0, id = 1, retain = false, dup = false } = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
  return packet(0x30 | (dup ? 8 : 0) | ((qos & 3) << 1) | (retain ? 1 : 0),
    Buffer.concat([encodeString(topic), qos > 0 ? u16(id) : Buffer.alloc(0), body]));
}

// Corpo di un pacchetto → oggetto. Tipi sconosciuti: { type: 'unknown', code }.
function parse(code, flags, b) {
  const type = NAMES[code] || 'unknown';
  const need = n => { if (b.length < n) throw new MqttError(`${type}: pacchetto troppo corto`); };
  const str = at => { need(at + 2); const n = b.readUInt16BE(at); need(at + 2 + n); return [b.toString('utf8', at + 2, at + 2 + n), at + 2 + n]; };
  switch (code) {
    case TYPE.CONNACK: need(2); return { type, sessionPresent: (b[0] & 1) === 1, returnCode: b[1] };
    case TYPE.PUBLISH: {
      const qos = (flags >> 1) & 3;
      if (qos === 3) throw new MqttError('publish: QoS 3 non valida');
      let [topic, at] = str(0), id = null;
      if (qos > 0) { need(at + 2); id = b.readUInt16BE(at); at += 2; }
      return { type, topic, qos, id, dup: (flags & 8) !== 0, retain: (flags & 1) !== 0, payload: b.subarray(at) };
    }
    case TYPE.PUBACK: case TYPE.UNSUBACK: need(2); return { type, id: b.readUInt16BE(0) };
    case TYPE.SUBACK: need(2); return { type, id: b.readUInt16BE(0), granted: [...b.subarray(2)] };
    case TYPE.CONNECT: {
      let [proto, at] = str(0);
      need(at + 4);
      const level = b[at], cflags = b[at + 1], keepalive = b.readUInt16BE(at + 2);
      const [clientId] = str(at + 4);
      return { type, protocol: proto, level, clean: (cflags & 2) !== 0, flags: cflags, keepalive, clientId };
    }
    case TYPE.SUBSCRIBE: {
      need(2);
      const id = b.readUInt16BE(0), topics = [];
      let at = 2;
      while (at < b.length) { const [topic, next] = str(at); need(next + 1); topics.push({ topic, qos: b[next] & 3 }); at = next + 1; }
      return { type, id, topics };
    }
    case TYPE.PINGREQ: case TYPE.PINGRESP: case TYPE.DISCONNECT: return { type };
    default: return { type, code };
  }
}

// Byte del flusso → pacchetti. push(buf) restituisce i pacchetti completi (anche zero, anche più d'uno) e tiene il resto per
// il frame dopo. Un pacchetto oltre `max` byte, una lunghezza di più di 4 byte o un pacchetto guasto lanciano MqttError: il
// flusso non si può più leggere e la connessione va chiusa (sources/digitraffic.js la chiude e si ricollega).
class Decoder {
  constructor({ max = MAX_PACKET } = {}) { this.max = max; this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out = [];
    for (;;) {
      if (this.buf.length < 2) break;
      let len = 0, mult = 1, i = 1, done = false;
      for (; i <= 4 && i < this.buf.length; i++) {
        const c = this.buf[i];
        len += (c & 0x7f) * mult;
        mult *= 128;
        if (!(c & 0x80)) { done = true; i++; break; }
      }
      if (!done) {
        if (i > 4) throw new MqttError('lunghezza variabile oltre 4 byte');
        break;   // la lunghezza non è ancora arrivata tutta
      }
      if (len > this.max) throw new MqttError(`pacchetto di ${len} byte oltre il tetto di ${this.max}`);
      if (this.buf.length < i + len) break;
      const first = this.buf[0];
      out.push(parse(first >> 4, first & 15, this.buf.subarray(i, i + len)));
      this.buf = this.buf.subarray(i + len);
    }
    if (!this.buf.length) this.buf = Buffer.alloc(0);
    return out;
  }
  get pending() { return this.buf.length; }
}

// Codici di CONNACK (§3.2.2.3)
const CONNACK_TEXT = { 1: 'versione del protocollo non accettata', 2: 'clientId rifiutato', 3: 'servizio non disponibile',
  4: 'utente o password non validi', 5: 'non autorizzato' };

module.exports = { TYPE, MAX_PACKET, MqttError, Decoder, encodeLength, encodeString, encodeConnect, encodeSubscribe, encodePingreq,
  encodePingresp, encodePuback, encodeDisconnect, encodeConnack, encodeSuback, encodePublish, CONNACK_TEXT };
