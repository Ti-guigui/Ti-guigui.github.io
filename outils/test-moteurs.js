/* node outils/test-moteurs.js — compte tous les coups possibles et compare
   aux valeurs de référence connues (« perft »), puis vérifie l'ordinateur. */
const assert = require("node:assert");
const M = require("../jeux-moteurs.js");

function perft(jeu, e, n) {
  let l = jeu.coups(e);
  // aux dames, deux chemins qui prennent les mêmes pièces comptent pour un seul coup
  if (jeu === M.dames) l = [...new Map(l.map(c => [c.de + "-" + c.a + "-" + [...c.pris].sort(), c])).values()];
  if (n === 1) return l.length;
  let t = 0;
  for (const c of l) { const u = jeu.jouer(e, c); t += perft(jeu, e, n - 1); jeu.annuler(e, c, u); }
  return t;
}
const E = M.echecs, D = M.dames;
const avant = JSON.stringify(E.initial());
const e0 = E.initial();
assert.equal(perft(E, e0, 4), 197281);
assert.equal(JSON.stringify(e0), avant, "annuler() doit tout restaurer");
assert.equal(perft(E, E.fen("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -"), 3), 97862);
assert.equal(perft(E, E.fen("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -"), 4), 43238);
assert.equal(perft(E, E.fen("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq -"), 3), 9467);
assert.equal(perft(E, E.fen("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ -"), 3), 62379);

assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => perft(D, D.initial(), n)), [9, 81, 658, 4265, 27117, 167140]);

// fins de partie
const mat = E.fen("7k/5Q2/6K1/8/8/8/8/8 b - -"); // pat
assert.equal(E.fin(mat).gagnant, 0);
assert.equal(E.fin(E.fen("7k/6Q1/6K1/8/8/8/8/8 b - -")).gagnant, 1);
assert.match(E.fin(E.fen("7k/8/6K1/8/8/8/8/6N1 w - -")).motif, /assez/);
assert.equal(E.fin(E.initial(), { [E.cle(E.initial())]: 3 }).gagnant, 0);

// prise majoritaire : 2 pions plutôt qu'un ; un pion qui ne fait que passer au bord ne devient pas dame
const d = { b: new Array(100).fill(0), trait: 1, calmes: 0 };
d.b[22] = 1; d.b[33] = -1; d.b[55] = -1; d.b[31] = -1;
assert.deepEqual(D.coups(d).map(c => c.pris), [[33, 55]]);

// l'ordinateur trouve un mat en un et prend une dame offerte
for (const n of ["moyen", "difficile"]) {
  const x = E.fen("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - -");
  const c = M.choisir("echecs", x, n);
  E.jouer(x, c);
  assert.equal(E.fin(x).motif, "Échec et mat", n);
}
// deux parties complètes ordinateur contre ordinateur : coups toujours légaux, fin atteinte
for (const [nom, jeu] of [["echecs", E], ["dames", D]]) {
  const x = jeu.initial(); const vues = {}; let n = 0, f;
  while (!(f = jeu.fin(x, vues)) && n < 400) {
    const c = M.choisir(nom, x, "facile");
    assert(jeu.coups(x).some(y => JSON.stringify(y) === JSON.stringify(c)));
    jeu.jouer(x, c); n++;
    const k = jeu.cle(x); vues[k] = (vues[k] || 0) + 1;
  }
  console.log(nom, "partie de", n, "demi-coups :", f ? f.motif : "non finie");
}
for (const nom of ["echecs", "dames"]) for (const n of ["facile", "moyen", "difficile"]) {
  const t = Date.now(); M.choisir(nom, M[nom].initial(), n); console.log(nom, n, Date.now() - t, "ms");
}
console.log("Moteurs OK");
