// Broker MQTT finto (gruppo 6, lotto B) per i test di sources/digitraffic.js e per tools/carico.js --digitraffic: un
// WebSocketServer locale che accetta solo il sottoprotocollo 'mqtt', registra per ogni connessione intestazioni, CONNECT
// (clientId, keepalive), SUBSCRIBE e i pacchetti ricevuti, risponde CONNACK e SUBACK e pubblica su comando. Non è un file
// di test: npm test esegue solo *.test.js. Nessuna rete esterna.
'use strict';
const { WebSocketServer } = require('ws');
const mqtt = require('../sources/mqtt');

// opzioni: connack = codice di CONNACK (0 = accettata; null = nessuna risposta), suback = codici concessi (false = nessun SUBACK),
// port = porta (0 = a caso); c.mutePing = true su una connessione: niente PINGRESP
async function startBroker({ connack = 0, suback = null, port = 0 } = {}) {
  const conns = [];
  let wss = null, nextId = 0;
  const listen = p => new Promise((resolve, reject) => {
    const s = new WebSocketServer({ port: p, host: '127.0.0.1',
      handleProtocols: protocols => (protocols.has('mqtt') ? 'mqtt' : false) });
    s.once('listening', () => resolve(s));
    s.once('error', reject);
    s.on('connection', (ws, req) => {
      const c = { ws, headers: req.headers, protocol: ws.protocol, connect: null, subscribe: null, packets: [], raw: [],
        pingreqs: 0, pubacks: [], disconnected: false };
      conns.push(c);
      const dec = new mqtt.Decoder();
      ws.on('message', data => {
        c.raw.push(Buffer.from(data));
        let list;
        try { list = dec.push(Buffer.from(data)); } catch { ws.terminate(); return; }
        for (const p of list) {
          c.packets.push(p);
          if (p.type === 'connect') {
            c.connect = p;
            if (connack != null) ws.send(mqtt.encodeConnack(connack));
          } else if (p.type === 'subscribe') {
            c.subscribe = p;
            if (suback !== false) ws.send(mqtt.encodeSuback(p.id, suback || p.topics.map(t => t.qos)));
          } else if (p.type === 'pingreq') { c.pingreqs++; if (!c.mutePing) ws.send(mqtt.encodePingresp()); }
          else if (p.type === 'puback') c.pubacks.push(p.id);
          else if (p.type === 'disconnect') c.disconnected = true;
        }
      });
    });
  });
  wss = await listen(port);
  const actualPort = wss.address().port;
  const ready = () => conns.filter(c => c.subscribe && c.ws.readyState === 1);
  const b = {
    conns,
    get port() { return actualPort; },
    url: `ws://127.0.0.1:${actualPort}/mqtt`,
    // pubblica a ogni connessione sottoscritta (payload: oggetto → JSON, oppure Buffer o stringa così com'è)
    publish(topic, payload, { qos = 0 } = {}) {
      const id = qos ? (nextId = nextId % 65535 + 1) : undefined;
      const buf = mqtt.encodePublish(topic, payload, { qos, id });
      for (const c of ready()) c.ws.send(buf);
      return buf.length;
    },
    // byte grezzi a ogni connessione sottoscritta (pacchetti spezzati o uniti)
    sendRaw(buf) { for (const c of ready()) c.ws.send(buf); },
    ready,
    // chiude il server e ogni connessione (broker spento)
    async close() {
      for (const c of conns) c.ws.terminate();
      if (wss) await new Promise(r => wss.close(() => r()));
      wss = null;
    },
    // riaccende il broker sulla stessa porta
    async restart() { if (!wss) wss = await listen(actualPort); },
  };
  return b;
}

module.exports = { startBroker };
