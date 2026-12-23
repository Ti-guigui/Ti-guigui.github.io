/* =========================================================
   MOTEURS D'ÉCHECS ET DE DAMES — règles complètes + ordinateur
   Aucun affichage ici. Le même fichier sert de script de page
   (règles) et de Web Worker (réflexion de l'ordinateur), pour que
   l'écran ne se fige jamais. Vérifié par outils/test-moteurs.js.
   Camps : 1 = Ivoire (commence), -1 = Ébène.
   ========================================================= */
const MOTEURS = (function () {
  "use strict";

  /* ---------------- Recherche commune (alpha-bêta) ----------------
     jeu : { coups(e, prises), jouer(e, c), annuler(e, c, u), note(e), ordre(c), calme(e), perdu(e, prof) } */
  const NIVEAUX = {
    facile: { prof: 1, ms: 300, bruit: 90 },
    moyen: { prof: 3, ms: 700, bruit: 12 },
    difficile: { prof: 12, ms: 1500, bruit: 0 }
  };
  const TEMPS = {};

  function choisir(jeu, e, niveau) {
    const cfg = NIVEAUX[niveau] || NIVEAUX.moyen;
    const fin = Date.now() + cfg.ms;
    let noeuds = 0;

    function chercher(prof, a, b, ply) {
      if ((++noeuds & 1023) === 0 && Date.now() > fin) throw TEMPS;
      const calme = prof <= 0;
      if (calme && jeu.calme(e)) {
        const n = jeu.note(e) * e.trait;
        if (n >= b || ply > 40) return n;
        if (n > a) a = n;
      }
      const coups = jeu.coups(e, calme && jeu.calme(e));
      if (!coups.length) return calme && jeu.calme(e) ? a : jeu.perdu(e, ply);
      coups.sort((x, y) => jeu.ordre(y) - jeu.ordre(x));
      for (const c of coups) {
        const u = jeu.jouer(e, c);
        let n;
        try { n = -chercher(prof - 1, -b, -a, ply + 1); } finally { jeu.annuler(e, c, u); }
        if (n >= b) return n;
        if (n > a) a = n;
      }
      return a;
    }

    let liste = jeu.coups(e).map(c => ({ c, n: jeu.ordre(c), b: Math.random() * cfg.bruit }));
    if (liste.length < 2) return liste.length ? liste[0].c : null;
    liste.sort((x, y) => y.n - x.n);
    let choix = liste[0].c;
    try {
      for (let prof = 1; prof <= cfg.prof; prof++) {
        let a = -1e6;
        let mieux = null;
        for (const m of liste) {
          const u = jeu.jouer(e, m.c);
          // la marge garde des notes exactes pour départager les coups voisins (niveaux avec bruit)
          try { m.n = -chercher(prof - 1, -1e6, -(a - cfg.bruit), 1) + m.b; } finally { jeu.annuler(e, m.c, u); }
          if (m.n > a) { a = m.n; mieux = m.c; }
        }
        choix = mieux;
        liste.sort((x, y) => y.n - x.n);
        if (Math.abs(a) > 90000) break;
      }
    } catch (x) { if (x !== TEMPS) throw x; }
    return choix;
  }

  /* ---------------- Échecs ----------------
     Plateau 0x88 : case = rangée * 16 + colonne, rangée 0 = rangée 1 d'Ivoire. */
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
  const PAS = { 2: [31, 33, 14, 18, -31, -33, -14, -18], 3: [15, 17, -15, -17], 4: [1, -1, 16, -16], 5: [1, -1, 16, -16, 15, 17, -15, -17], 6: [1, -1, 16, -16, 15, 17, -15, -17] };
  const VAL = [0, 100, 320, 330, 500, 900, 0];
  // droits de roque perdus quand une pièce quitte (ou prend sur) la case
  const ROQUE = { 0: 2, 4: 3, 7: 1, 112: 8, 116: 12, 119: 4 };

  const echecs = {
    initial() {
      const b = new Array(128).fill(0);
      [R, N, B, Q, K, B, N, R].forEach((p, c) => { b[c] = p; b[16 + c] = P; b[96 + c] = -P; b[112 + c] = -p; });
      return { b, trait: 1, roque: 15, ep: -1, calmes: 0, roi: { 1: 4, "-1": 116 } };
    },
    fen(f) {
      const [pl, t, r, ep] = f.split(" ");
      const e = { b: new Array(128).fill(0), trait: t === "w" ? 1 : -1, roque: 0, ep: -1, calmes: 0, roi: {} };
      pl.split("/").forEach((l, i) => {
        let c = 0;
        for (const x of l) {
          if (x > "0" && x < "9") { c += +x; continue; }
          const p = " PNBRQK".indexOf(x.toUpperCase()) * (x < "a" ? 1 : -1);
          const s = (7 - i) * 16 + c++;
          e.b[s] = p;
          if (p === K) e.roi[1] = s;
          if (p === -K) e.roi[-1] = s;
        }
      });
      "KQkq".split("").forEach((x, i) => { if (r.indexOf(x) !== -1) e.roque |= 1 << i; });
      if (ep !== "-") e.ep = (+ep[1] - 1) * 16 + ep.charCodeAt(0) - 97;
      return e;
    },
    attaquee(b, s, par) {
      if (!(s - 15 * par & 0x88) && b[s - 15 * par] === P * par) return true;
      if (!(s - 17 * par & 0x88) && b[s - 17 * par] === P * par) return true;
      for (const d of PAS[N]) if (!(s + d & 0x88) && b[s + d] === N * par) return true;
      for (let i = 0; i < 8; i++) {
        const d = PAS[Q][i];
        let t = s + d;
        let n = 1;
        while (!(t & 0x88)) {
          const p = b[t] * par;
          if (p) {
            if (p === Q || (p === K && n === 1) || (i < 4 ? p === R : p === B)) return true;
            break;
          }
          t += d; n++;
        }
      }
      return false;
    },
    echec(e, camp) { return this.attaquee(e.b, e.roi[camp || e.trait], -(camp || e.trait)); },
    coups(e, prises) {
      const { b, trait: m } = e;
      const l = [];
      const pion = (de, a, x) => {
        const r = a >> 4;
        if (r === 0 || r === 7) for (const pr of [Q, N, R, B]) l.push({ de, a, prise: b[a], pr });
        else l.push(x ? Object.assign({ de, a, prise: b[a] }, x) : { de, a, prise: b[a] });
      };
      for (let s = 0; s < 120; s++) {
        if (s & 0x88) { s += 7; continue; }
        const p = b[s] * m;
        if (p <= 0) continue;
        if (p === P) {
          const av = 16 * m;
          if (!b[s + av] && (!prises || (s + av >> 4) % 7 === 0)) {
            pion(s, s + av);
            if (!prises && (s >> 4) === (m > 0 ? 1 : 6) && !b[s + 2 * av]) pion(s, s + 2 * av, { double: s + av });
          }
          for (const d of [av - 1, av + 1]) {
            const t = s + d;
            if (t & 0x88) continue;
            if (b[t] * m < 0) pion(s, t);
            else if (t === e.ep) l.push({ de: s, a: t, prise: -m, ep: t - av });
          }
          continue;
        }
        for (const d of PAS[p]) {
          let t = s + d;
          while (!(t & 0x88)) {
            if (b[t] * m > 0) break;
            if (b[t] || !prises) l.push({ de: s, a: t, prise: b[t] });
            if (b[t] || p === N || p === K) break;
            t += d;
          }
        }
        if (p === K && !prises && !this.attaquee(b, s, -m)) {
          const dr = m > 0 ? e.roque : e.roque >> 2;
          if (dr & 1 && !b[s + 1] && !b[s + 2] && !this.attaquee(b, s + 1, -m)) l.push({ de: s, a: s + 2, prise: 0, tour: [s + 3, s + 1] });
          if (dr & 2 && !b[s - 1] && !b[s - 2] && !b[s - 3] && !this.attaquee(b, s - 1, -m)) l.push({ de: s, a: s - 2, prise: 0, tour: [s - 4, s - 1] });
        }
      }
      return l.filter(c => {
        const u = this.jouer(e, c);
        const ok = !this.echec(e, m);
        this.annuler(e, c, u);
        return ok;
      });
    },
    jouer(e, c) {
      const b = e.b;
      const p = b[c.de];
      const u = { p, roque: e.roque, ep: e.ep, calmes: e.calmes };
      b[c.de] = 0;
      if (c.ep !== undefined) b[c.ep] = 0;
      b[c.a] = c.pr ? c.pr * e.trait : p;
      if (c.tour) { b[c.tour[1]] = b[c.tour[0]]; b[c.tour[0]] = 0; }
      if (p === K * e.trait) e.roi[e.trait] = c.a;
      e.roque &= ~((ROQUE[c.de] || 0) | (ROQUE[c.a] || 0));
      e.ep = c.double === undefined ? -1 : c.double;
      e.calmes = c.prise || p === P * e.trait ? 0 : e.calmes + 1;
      e.trait = -e.trait;
      return u;
    },
    annuler(e, c, u) {
      const b = e.b;
      e.trait = -e.trait;
      b[c.de] = u.p;
      b[c.a] = c.ep === undefined ? c.prise : 0;
      if (c.ep !== undefined) b[c.ep] = c.prise;
      if (c.tour) { b[c.tour[0]] = b[c.tour[1]]; b[c.tour[1]] = 0; }
      if (u.p === K * e.trait) e.roi[e.trait] = c.de;
      e.roque = u.roque; e.ep = u.ep; e.calmes = u.calmes;
    },
    note(e) {
      let n = 0;
      let lourd = 0;
      for (let s = 0; s < 120; s++) {
        if (s & 0x88) { s += 7; continue; }
        const p = Math.abs(e.b[s]);
        if (p > P && p < K) lourd += VAL[p];
      }
      for (let s = 0; s < 120; s++) {
        if (s & 0x88) { s += 7; continue; }
        const x = e.b[s];
        if (!x) continue;
        const m = x > 0 ? 1 : -1;
        const p = x * m;
        const c = s & 7;
        const r = m > 0 ? s >> 4 : 7 - (s >> 4); // rangée vue de son camp
        const centre = 7 - Math.abs(2 * c - 7) / 2 - Math.abs(2 * r - 7) / 2; // 0 au coin, 6 au centre
        let v = VAL[p];
        if (p === P) v += r * r * (lourd < 2600 ? 3 : 1.2) + (c > 1 && c < 6 && r > 1 ? 9 * Math.min(r - 1, 2) : 0);
        else if (p === N) v += centre * 9 - 25;
        else if (p === B) v += centre * 5 - (r === 0 ? 12 : 0);
        else if (p === R) v += (r === 6 ? 18 : 0) + (c > 2 && c < 5 ? 6 : 0);
        else if (p === Q) v += centre * 2;
        else v += lourd > 2600 ? (r === 0 && (c > 5 || c < 3) ? 30 : 0) - r * 18 : centre * 9;
        n += v * m;
      }
      return n;
    },
    ordre(c) { return (c.prise ? 1000 + 10 * VAL[Math.abs(c.prise)] : 0) + (c.pr ? VAL[c.pr] : 0) + (c.tour ? 50 : 0); },
    calme(e) { return !this.echec(e); },
    perdu(e, ply) { return this.echec(e) ? -100000 + ply : 0; },
    cle(e) {
      // Prise en passant : la case ne compte que si un pion peut vraiment y prendre
      const ep = e.ep >= 0 && this.coups(e).some(c => c.ep !== undefined) ? e.ep : -1;
      return e.b.join("") + e.trait + "/" + e.roque + "/" + ep;
    },
    /* null, ou { gagnant: 1 | -1 | 0, motif } — vues : nombre de fois où chaque position est apparue */
    fin(e, vues) {
      if (!this.coups(e).length) return this.echec(e) ? { gagnant: -e.trait, motif: "Échec et mat" } : { gagnant: 0, motif: "Pat : plus aucun coup possible, sans échec" };
      if (e.calmes >= 100) return { gagnant: 0, motif: "50 coups sans prise ni mouvement de pion" };
      if (vues && vues[this.cle(e)] >= 3) return { gagnant: 0, motif: "Même position répétée trois fois" };
      const reste = [];
      e.b.forEach((p, s) => { if (p && Math.abs(p) !== K) reste.push({ p: Math.abs(p), t: ((s >> 4) + s) & 1 }); });
      const fous = reste.every(x => x.p === B && x.t === reste[0].t);
      if (!reste.length || fous || (reste.length === 1 && reste[0].p === N)) return { gagnant: 0, motif: "Plus assez de pièces pour mater" };
      return null;
    }
  };

  /* ---------------- Dames (règles françaises, damier 10×10) ----------------
     Case = rangée * 10 + colonne, rangée 0 = côté Ivoire. 1 = pion, 2 = dame. */
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const dedans = (r, c) => r >= 0 && r < 10 && c >= 0 && c < 10;

  const dames = {
    initial() {
      const b = new Array(100).fill(0);
      for (let s = 0; s < 100; s++) {
        const r = Math.floor(s / 10);
        if ((r + s) % 2 === 0 && (r < 4 || r > 5)) b[s] = r < 4 ? 1 : -1;
      }
      return { b, trait: 1, calmes: 0 };
    },
    coups(e, prisesSeules) {
      const { b, trait: m } = e;
      let max = 0;
      let l = [];
      const rafle = (de, r, c, dame, chemin, pris) => {
        let suite = false;
        for (const [dr, dc] of DIAG) {
          let y = r + dr, x = c + dc;
          if (dame) while (dedans(y, x) && !b[y * 10 + x]) { y += dr; x += dc; }
          if (!dedans(y, x)) continue;
          const v = y * 10 + x;
          // une pièce déjà sautée reste sur le damier jusqu'à la fin : on ne la repasse pas
          if (b[v] * m >= 0 || pris.indexOf(v) !== -1) continue;
          y += dr; x += dc;
          while (dedans(y, x) && !b[y * 10 + x]) {
            suite = true;
            rafle(de, y, x, dame, chemin.concat(y * 10 + x), pris.concat(v));
            if (!dame) break;
            y += dr; x += dc;
          }
        }
        if (!suite && pris.length && pris.length >= max) {
          if (pris.length > max) { max = pris.length; l = []; }
          l.push({ de, a: chemin[chemin.length - 1], chemin, pris });
        }
      };
      for (let s = 0; s < 100; s++) {
        const p = b[s];
        if (p * m <= 0) continue;
        b[s] = 0; // la pièce en mouvement libère sa case de départ
        rafle(s, Math.floor(s / 10), s % 10, p * m === 2, [], []);
        b[s] = p;
      }
      if (max || prisesSeules) return l;
      for (let s = 0; s < 100; s++) {
        const p = b[s] * m;
        if (p <= 0) continue;
        for (const [dr, dc] of DIAG) {
          if (p === 1 && dr !== m) continue;
          let y = Math.floor(s / 10) + dr, x = s % 10 + dc;
          while (dedans(y, x) && !b[y * 10 + x]) {
            l.push({ de: s, a: y * 10 + x, chemin: [y * 10 + x], pris: [] });
            if (p === 1) break;
            y += dr; x += dc;
          }
        }
      }
      return l;
    },
    jouer(e, c) {
      const b = e.b;
      const p = b[c.de];
      const u = { p, calmes: e.calmes, pris: c.pris.map(s => b[s]) };
      b[c.de] = 0;
      c.pris.forEach(s => { b[s] = 0; });
      b[c.a] = p === e.trait && Math.floor(c.a / 10) === (e.trait > 0 ? 9 : 0) ? 2 * e.trait : p;
      e.calmes = c.pris.length || Math.abs(p) === 1 ? 0 : e.calmes + 1;
      e.trait = -e.trait;
      return u;
    },
    annuler(e, c, u) {
      e.trait = -e.trait;
      e.b[c.a] = 0;
      c.pris.forEach((s, i) => { e.b[s] = u.pris[i]; });
      e.b[c.de] = u.p;
      e.calmes = u.calmes;
    },
    note(e) {
      let n = 0;
      for (let s = 0; s < 100; s++) {
        const p = e.b[s];
        if (!p) continue;
        const m = p > 0 ? 1 : -1;
        const r = m > 0 ? Math.floor(s / 10) : 9 - Math.floor(s / 10);
        const c = s % 10;
        n += m * (p * m === 2 ? 330 : 100 + r * 3 + (c > 1 && c < 8 ? 4 : 0) + (r === 0 ? 8 : 0));
      }
      return n;
    },
    ordre(c) { return c.pris.length * 100; },
    // position « calme » : aucune prise obligatoire en attente
    calme(e) { return !this.coups(e, true).length; },
    perdu(e, ply) { return -100000 + ply; },
    cle(e) { return e.b.join("") + e.trait; },
    fin(e, vues) {
      if (!this.coups(e).length) return { gagnant: -e.trait, motif: e.b.some(p => p * e.trait > 0) ? "Plus aucun déplacement possible" : "Toutes les pièces sont prises" };
      if (e.calmes >= 50) return { gagnant: 0, motif: "25 coups chacun avec des dames, sans prise" };
      if (vues && vues[this.cle(e)] >= 3) return { gagnant: 0, motif: "Même position répétée trois fois" };
      return null;
    }
  };

  const api = { echecs, dames };
  api.choisir = (nom, e, niveau) => choisir(api[nom], e, niveau);
  return api;
})();

if (typeof module !== "undefined") module.exports = MOTEURS;
else if (typeof importScripts === "function") {
  self.onmessage = m => self.postMessage({ id: m.data.id, coup: MOTEURS.choisir(m.data.jeu, m.data.etat, m.data.niveau) });
}
