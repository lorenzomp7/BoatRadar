// Formule dei colori per i test della palette (test/simboli-logica.test.js, test/pagina-confini.test.js): contrasto WCAG,
// filtro delle tile della mappa invertita (come il CSS di boatradar.html), OKLab e daltonismo simulato in RGB lineare
// (protanopia e deuteranopia: Viénot, Brettel e Mollon 1999; tritanopia: Machado, Oliveira e Fernandes 2009, gravità 1).
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = c => { const l = c.map(lin); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const clamp = v => Math.max(0, Math.min(1, v));
function tileFilter(c) {
  c = c.map(v => 1 - v);
  const m = [[-0.574, 1.43, 0.144], [0.426, 0.43, 0.144], [0.426, 1.43, -0.856]];
  c = m.map(r => clamp(r[0] * c[0] + r[1] * c[1] + r[2] * c[2]));
  return c.map(v => clamp((clamp(v * 0.9) - 0.5) * 0.9 + 0.5));
}
const mul = (m, v) => m.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const VIENOT = {
  protanopia: [[0.11238, 0.88762, 0], [0.11238, 0.88762, 0], [0.00401, -0.00401, 1]],
  deuteranopia: [[0.29275, 0.70725, 0], [0.29275, 0.70725, 0], [-0.02234, 0.02234, 1]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
function oklab(linear) {
  const lms = mul([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
    [0.0883024619, 0.2817188376, 0.6299787005]], linear).map(Math.cbrt);
  return mul([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099],
    [0.0259040371, 0.7827717662, -0.8086757660]], lms);
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// colore esadecimale come lo vede vision ('normale', 'protanopia', 'deuteranopia', 'tritanopia'), in OKLab
const seen = (hex, vision = 'normale') => { const l = rgb(hex).map(lin); return oklab(VIENOT[vision] ? mul(VIENOT[vision], l).map(clamp) : l); };
module.exports = { rgb, lin, lum, ratio, clamp, tileFilter, mul, VIENOT, oklab, dist, seen };
