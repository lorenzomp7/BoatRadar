// Solo per test/scia-openwaters.test.js (non è un file di test): precaricato in server.js con NODE_OPTIONS=--require, fa
// lanciare isShortTrack di track.js (Piano 88.4, revisione 4), così /api/track finisce nel ripiego del router: 500 con CORS
// e { error }, senza toccare server.js.
'use strict';
const track = require('../track');
track.isShortTrack = () => { throw new Error('guasto di prova'); };
