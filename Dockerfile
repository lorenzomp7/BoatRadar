# Server BoatRadar per la VM Oracle (vedi deploy/). La pagina pubblica sta su GitHub Pages.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8765
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js position-check.js sample.js snapshot.js delta.js track.js objects.js health.js stream.js standby.js archive.js vesselinfo.js boatradar.html vesselfinder.html ./
# fonti AIS a moduli (gruppo 6): aisstream, Open Waters, … (sources/index.js è il registro)
COPY sources/ ./sources/
COPY public/ais-logic.js ./public/
# Leaflet 1.9.4 servito dalla repo (punto 85); LICENSE (BSD-2-Clause) va con i file, ma server.js non la serve
COPY vendor/leaflet/leaflet.js vendor/leaflet/leaflet.css vendor/leaflet/LICENSE ./vendor/leaflet/
COPY vendor/leaflet/images/ ./vendor/leaflet/images/
# mari e porti di Natural Earth v5.1.2 (gruppo 5, lotto C, punto 50), pubblico dominio: LICENSE va con il file
COPY vendor/naturalearth/mari.json vendor/naturalearth/LICENSE ./vendor/naturalearth/
COPY vendor/unlocode/porti.json vendor/unlocode/ATTRIBUTION.txt ./vendor/unlocode/
# dati sulle navi rigenerati da GitHub Actions (piani 107 e 104): Wikidata (CC0) ogni settimana, OpenSanctions (CC BY-NC 4.0, con l'attribuzione) ogni giorno
COPY vendor/wikidata/navi.json ./vendor/wikidata/
COPY vendor/opensanctions/navi.json vendor/opensanctions/ATTRIBUTION.txt ./vendor/opensanctions/
# dati statici fra un riavvio e l'altro (punto 22) e archivio SQLite (punti 100 e 102): /data è il volume di deploy/compose.yml, dell'utente node
RUN mkdir -p /data && chown node:node /data
# file leggibili dall'utente node qualunque sia il loro modo sulla VM (il cancello della VM, repo GateVM, li tiene root e non leggibili
# dagli altri utenti della VM: senza questa riga server.js non si apre)
RUN chmod -R a+rX /app
USER node
EXPOSE 8765
CMD ["node", "server.js"]
