# BoatRadar

🇬🇧 English · [🇮🇹 Italiano](README.it.md)

A live vessel map in the style of Flightradar24, built on open, free AIS data.

## What it does

- **Worldwide, from several AIS sources**: the server merges positions from [aisstream.io](https://aisstream.io)
  (shutting down on 31 December 2026: from 1 January 2027 it is retired automatically), Open Waters AIS,
  Fintraffic / Digitraffic (Baltic Sea) and BarentsWatch (Norway). Each vessel has a single position, taken from the most
  recent source. Sources without credentials stay off without errors; the Baltic works even with no keys at all.
  Sources are chosen with `AIS_SOURCES` ([deploy/README.md](deploy/README.md#fonti-ais-dal-122026), in Italian).
- **Map**: the page loads only the visible area (zoomed out, a sample of the most important vessels; zoomed in, all of
  them). Moving vessels are arrows pointing along their course, stationary ones are dots; zoomed in close, the real hull
  outline appears (from AIS dimensions), with course vector, names and stacks of overlapping vessels. Smooth movement and
  estimated position between two signals. Live updates (SSE) or at intervals, plus a data-saver mode.
- **Search** by name, MMSI, IMO or call sign across all received vessels, even outside the visible map, with recent
  searches and recently opened vessels.
- **Filters**: by type (quick ribbon and panel), movement, speed, last signal, navigation status and hazardous cargo,
  plus "My vessels only".
- **Vessel card**: type, dimensions, flag, IMO, MMSI, declared voyage (destination, ETA, draught), destination port with
  an indicative line on the map, position and ship's time, nearest sea or port, nearby vessels, weather and sea state
  (Open-Meteo), movement trail, vessels that disappeared in the last 48 h, voyages and port-call history (with the archive
  on the main server).
- **My vessels and alerts**: favourites with a personal name and symbol, alerts (arrival, departure, destination, speed,
  reappearance…) and zones drawn on the map (enters, leaves, crosses). Favourites, rules, zones and saved views stay in
  the browser.
- **Beyond vessels**: aids to navigation (AtoN), base stations, search-and-rescue aircraft, emergency beacons with
  alerts, OpenSeaMap seamarks and station coverage.
- **Preferences**: units (knots, km/h, mph; NM, km, mi; coordinate format), shareable links, keyboard and screen-reader
  support, phone and desktop layouts.

Coverage depends on the sources' shore-based AIS stations: excellent along coasts, in ports and straits, poor in open sea
(which would need satellite AIS, a paid service).

## Vessel owner

Each vessel card walks you through three steps:

1. **Find the owner**: copy the IMO (or MMSI) and open Equasis (or ITU MARS).
2. Paste the owner's name into the card's field: it is saved for that vessel (in your browser) and shown at the top of the
   data.
3. One click searches that name on OpenCorporates, Companies House, the Malta registry, other vessels in Equasis, the web
   and the news.

Below, depending on the vessel: yacht sites, the visura (registry extract) and Coast Guard lookups for Italian boats,
classification societies (Lloyd's Register, DNV, ABS, ClassNK, Bureau Veritas, RINA), VesselFinder and MarineTraffic, and
paid services. The **📚 Registri** button at the top lists all sources even without selecting a vessel.

## VesselFinder map

The **🌍 VesselFinder** button at the top switches to VesselFinder's free map (official widget, non-commercial use),
centred on the same area. From a vessel's card, **Mostra sulla mappa VesselFinder** follows it along its course.

## Online (free)

- **Page**: GitHub Pages, <https://lorenzomp7.github.io/BoatRadar/>. It updates itself on every push to `main`
  (workflow `.github/workflows/pages.yml`).
- **Main server** (`server.js`): Oracle Cloud *Always Free* VM with Docker and Caddy, €0/month, always on. It updates
  itself on every push to `main` (workflow `.github/workflows/deploy-backend.yml`). It keeps vessels in memory and, with
  `ARCHIVE_FILE`, a SQLite archive of changes, port calls and voyages.
- **Backup server** on Render Free (`render.yaml`), without the archive: roles, costs and how to switch backend in
  [deploy/README.md, "Due backend"](deploy/README.md#due-backend-vm-oracle-e-render) (in Italian).
- **Deploy gate**: each project's SSH key publishes only that project on the VM. The gate lives in the
  [lorenzomp7/GateVM](https://github.com/lorenzomp7/GateVM) repo.

One-time setup: follow [deploy/README.md](deploy/README.md) for the VM, then under
**Settings → Secrets and variables → Actions** add the secrets `VM_HOST` (the VM's IP: a secret, never in the repo's
files), `VM_SSH_KEY`, `AISSTREAM_KEY` and, for the other sources, the secrets described in deploy/README.md (for example
`BARENTSWATCH_CLIENT_ID` and `BARENTSWATCH_CLIENT_SECRET`); under **Settings → Pages** choose *GitHub Actions* as the
source. The server answers at `https://boatradar.<IP with dashes>.sslip.io` and the page uses it automatically.

Until the server is configured, the page on Pages shows only the Baltic (open Digitraffic data, read by the browser).

## Running locally

Requires Node.js 22 or later (the SQLite archive uses `node:sqlite`).

```bash
npm install
node server.js
```

Then open http://localhost:8765.

For sources that need a key, set environment variables (for aisstream, also the `aisstream-key.txt` file, which git
ignores): `AISSTREAM_KEY`, `OPENWATERS_TOKEN`, `BARENTSWATCH_CLIENT_ID` and `BARENTSWATCH_CLIENT_SECRET`.
Optional server variables are listed in [deploy/README.md](deploy/README.md#variabili-del-server-facoltative).

## Tests

```bash
npm test
```

Tests use a fake aisstream and fake local sources: no real network. Performance measurements are in
[docs/prestazioni.md](docs/prestazioni.md); the vessel-tracking apps analysed for comparison are in
[docs/app-analizzate](docs/app-analizzate/README.md). (The docs are written in Italian.)

## Structure

- `server.js`: in-memory state, API (`/api/locations`, `/api/search`, `/api/vessel`, `/api/track`, `/api/status`, …) and
  SSE live stream.
- `sources/`: one AIS source per file (aisstream, Open Waters, Digitraffic, BarentsWatch) and the merge rule.
- `boatradar.html`, `public/ais-logic.js`: the page and its pure functions (UMD module, tested in Node).
- `archive.js`, `snapshot.js`, `track.js`, `objects.js`, `health.js`, `stream.js`: archive, data kept across restarts,
  trails, non-vessel objects, stream health, live stream.
- `vendor/`: Leaflet, Natural Earth seas and ports, UN/LOCODE ports (with their licences).
- `deploy/`, `render.yaml`, `Dockerfile`, `.github/workflows/`: publishing.
- `AGENTS.md`: detailed description of the modules for developers (including AI agents).
