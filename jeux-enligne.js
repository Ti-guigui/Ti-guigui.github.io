/* =========================================================
   PARTIES À DISTANCE — chacun sur son téléphone
   ---------------------------------------------------------
   Relie un jeu à 2 joueurs à la « salle » du serveur (worker-jeux/).
   Le jeu fournit : pret(), nouvelle(), rejouer(coup), jouer(coup), maj(etat).
   rejouer et jouer renvoient false si le coup est interdit.
   ========================================================= */
const ENLIGNE = (function () {
  const SERVEUR = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? "ws://localhost:8787"
    : "wss://starbarbershop-jeux.starbarbershop.workers.dev";
  const LIEN = /^#partie=(chess|dames|connect4)-([a-z0-9]{12})$/;
  const OUVERTE = "starbarbershop_enligne_ouverte";
  const COUPS_MAX = 1500; // comme dans worker-jeux/src/index.js
  const jeux = {};

  const hasard = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => (x % 36).toString(36)).join("");
  const commencePar = (l, debut) => debut.length <= l.length && debut.every((x, i) => x === l[i]);

  function creer(id, texteDefi, jeu) {
    const CLE = "starbarbershop_enligne_" + id;
    const zone = el("div", "enligne");
    zone.hidden = true;
    zone.setAttribute("role", "status");
    document.querySelector(`#game-${id} .game-top`).after(zone);

    let salle = null;     // { code, jeton, creer } : ma place, gardée sur cet appareil
    let actif = false;
    let ws = null;
    let recu = null;      // dernier état envoyé par le serveur
    let relie = false;
    let erreur = "";
    let essais = 0;
    let minuterie = null;
    let pouls = null;
    let muet = false;     // un « ping » attend sa réponse
    let faits = [];       // coups déjà joués sur ce plateau
    let jouee = -1;       // numéro de la partie affichée
    let renvoye = "";     // dernier coup renvoyé sur cette connexion
    try { salle = JSON.parse(localStorage.getItem(CLE)); } catch (e) { /* stockage indisponible */ }

    function garder(s) {
      salle = s;
      try { if (s) localStorage.setItem(CLE, JSON.stringify(s)); else localStorage.removeItem(CLE); } catch (e) { /* ignore */ }
    }
    const lien = () => `${location.origin}${location.pathname}#partie=${id}-${salle.code}`;
    const envoyer = m => { if (relie) ws.send(JSON.stringify(m)); };

    /* ---------- Connexion ---------- */
    function couper() {
      clearTimeout(minuterie);
      clearInterval(pouls);
      relie = false;
      if (ws) { ws.onopen = ws.onmessage = ws.onclose = null; ws.close(); ws = null; }
    }

    function relier() {
      couper();
      if (!actif || !salle) return;
      ws = new WebSocket(`${SERVEUR}/${id}-${salle.code}`);
      ws.onopen = () => {
        relie = true;
        muet = false;
        renvoye = "";
        envoyer({ t: "entrer", jeton: salle.jeton, creer: !!salle.creer });
        pouls = setInterval(verifier, 25000);
      };
      ws.onmessage = m => {
        if (m.data === "pong") { muet = false; return; }
        const premiere = !recu || recu.joueurs < 2;
        recu = JSON.parse(m.data);
        essais = 0;
        if (salle.creer) garder({ code: salle.code, jeton: salle.jeton });
        if (premiere && recu.joueurs === 2) SFX.good();
        avancer();
        afficher();
      };
      ws.onclose = e => {
        couper();
        if (e.code === 4003 || e.code === 4004) {
          garder(null);
          recu = null;
          erreur = e.code === 4003 ? "Cette partie a déjà ses deux joueurs." : "Cette partie n'existe plus.";
        } else minuterie = setTimeout(relier, Math.min(1000 * 2 ** essais++, 15000));
        jeu.maj(recu);
        afficher();
      };
      afficher();
    }

    // Un téléphone qui change de réseau garde parfois une connexion morte.
    function verifier() {
      if (muet) { relier(); return; }
      muet = true;
      ws.send("ping");
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden || !actif || !salle) return;
      essais = 0;
      if (relie) { verifier(); setTimeout(() => { if (relie && muet) relier(); }, 3000); }
      else relier();
    });

    /* ---------- Partie ---------- */
    // Amène le plateau à l'état du serveur : le dernier coup est animé, les autres rejoués d'un bloc.
    function avancer() {
      if (!actif || !recu || erreur || !jeu.pret()) return;
      if (recu.partie === jouee && faits.length > recu.coups.length && commencePar(faits, recu.coups)) {
        const n = recu.coups.length;
        if (n >= COUPS_MAX) {
          erreur = `La partie s'est arrêtée : elle a atteint la limite de ${COUPS_MAX} coups.`;
          couper(); garder(null); recu = null;
          jeu.maj(recu);
          return;
        }
        // mon coup n'est pas arrivé (coupure) : je le renvoie, une seule fois par connexion,
        // sinon un coup refusé par le serveur repartirait sans fin
        if (renvoye !== `${jouee}-${n}`) {
          renvoye = `${jouee}-${n}`;
          envoyer({ t: "coup", partie: jouee, n, coup: faits[n] });
        }
        return;
      }
      if (recu.partie !== jouee || !commencePar(recu.coups, faits)) {
        jouee = recu.partie;
        faits = [];
        jeu.nouvelle();
      }
      const reste = recu.coups.slice(faits.length);
      const valide = reste.every((c, i) => { faits.push(c); return i < reste.length - 1 ? jeu.rejouer(c) : jeu.jouer(c); });
      if (!valide) { erreur = "La partie s'est arrêtée : un coup reçu n'est pas valable."; couper(); garder(null); recu = null; }
      jeu.maj(recu);
    }

    function coup(c) {
      const n = faits.push(c) - 1;
      envoyer({ t: "coup", partie: jouee, n, coup: c });
    }

    function revanche() {
      if (recu) envoyer({ t: "revanche", partie: jouee });
    }

    function entrer(s) {
      actif = true;
      zone.hidden = false;
      if (s) garder(s);
      recu = null; erreur = ""; faits = []; jouee = -1; essais = 0;
      relier();
      afficher();
    }

    function sortir() {
      actif = false;
      zone.hidden = true;
      recu = null;
      couper();
    }

    /* ---------- Bandeau ---------- */
    function bouton(texte, action, discret) {
      const b = el("button", "btn" + (discret ? " btn-ghost" : ""), texte);
      b.type = "button";
      b.addEventListener("click", () => { SFX.click(); action(b); });
      return b;
    }
    const inviter = () => { jeu.nouvelle(); entrer({ code: hasard(12), jeton: hasard(24), creer: true }); };
    function quitter() {
      if (recu && recu.joueurs === 2 && !window.confirm("Quitter cette partie ? Vous ne pourrez pas la reprendre.")) return;
      couper();
      garder(null);
      recu = null;
      jeu.nouvelle();
      jeu.maj(null);
      afficher();
    }

    function partager() {
      const zoneLien = el("input", "enligne-lien");
      zoneLien.readOnly = true;
      zoneLien.value = lien();
      zoneLien.setAttribute("aria-label", "Lien d'invitation");
      zoneLien.addEventListener("focus", () => zoneLien.select());
      const l = [zoneLien];
      if (navigator.share) l.push(bouton("Envoyer le lien", () => navigator.share({ title: "Star Barbershop", text: texteDefi, url: lien() }).catch(() => { /* partage annulé */ })));
      l.push(bouton("Copier le lien", b => {
        const ok = () => { b.textContent = "Lien copié"; };
        if (navigator.clipboard) navigator.clipboard.writeText(lien()).then(ok, () => zoneLien.focus());
        else zoneLien.focus();
      }, !!navigator.share));
      return l;
    }

    let affiche = "";
    function afficher() {
      let texte;
      let actions = [];
      if (!salle) {
        texte = (erreur ? erreur + " " : "") + "Invitez un ami : chacun joue sur son téléphone, avec un simple lien.";
        actions = () => [bouton("Créer une partie", inviter)];
      } else if (!recu) {
        texte = essais > 1 ? "Connexion impossible pour le moment, nouvel essai…" : "Connexion…";
        actions = () => [bouton("Quitter la partie", quitter, true)];
      } else if (recu.joueurs < 2) {
        texte = "Envoyez ce lien à votre adversaire : la partie commence dès qu'il l'ouvre.";
        actions = () => [...partager(), bouton("Annuler", quitter, true)];
      } else {
        const autre = 1 - recu.place;
        texte = `Vous jouez ${jeu.camp(premier())}. `;
        if (!relie) texte += "Connexion perdue, nouvel essai…";
        else if (recu.revanche[autre]) texte += "Votre adversaire propose une nouvelle partie.";
        else if (recu.revanche[recu.place]) texte += "Nouvelle partie proposée, en attente de sa réponse.";
        else texte += recu.presents[autre] ? "Votre adversaire est connecté." : "Votre adversaire est absent, la partie l'attend 7 jours.";
        actions = () => [...(relie && recu.revanche[autre] ? [bouton("Accepter", revanche)] : []), bouton("Quitter la partie", quitter, true)];
      }
      // ne pas refaire les boutons pour rien : le lien sélectionné ou le focus seraient perdus
      const cle = texte + (salle ? salle.code : "");
      if (cle === affiche) return;
      affiche = cle;
      const rangee = el("div", "enligne-actions");
      rangee.append(...actions());
      zone.replaceChildren(el("p", "", texte), rangee);
    }

    const premier = () => !recu || recu.place === jouee % 2;
    const monTour = () => !!recu && !erreur && recu.joueurs === 2 && (faits.length + jouee) % 2 === recu.place;
    const statut = () => (!recu || recu.joueurs < 2 ? "En attente" : monTour() ? "À vous !" : "À l'adversaire");
    const libelle = () => (!recu ? "Nouvelle partie"
      : recu.revanche[1 - recu.place] ? "Accepter la revanche"
      : recu.revanche[recu.place] ? "Revanche proposée…" : "Proposer une revanche");

    jeux[id] = {
      ouvrir(code) {
        const s = code ? (salle && salle.code === code ? salle : { code, jeton: hasard(24) }) : null;
        if (s) garder(s);
        activateTab(document.querySelector(`.game-tab[data-game="${id}"]`));
        document.querySelector(`#game-${id} .level-btn[data-mode="enligne"]`).click();
      },
      actif: () => actif && !!salle
    };
    return { entrer, sortir, coup, revanche, avancer, premier, monTour, statut, libelle };
  }

  /* ---------- Lien d'invitation, et retour sur la page ---------- */
  function lire() {
    const m = location.hash.match(LIEN);
    if (!m) return false;
    history.replaceState(null, "", location.pathname + location.search);
    jeux[m[1]].ouvrir(m[2]);
    return true;
  }
  function demarrer() {
    let id = null;
    try { id = sessionStorage.getItem(OUVERTE); } catch (e) { /* ignore */ }
    if (!lire() && id && jeux[id]) jeux[id].ouvrir();
    window.addEventListener("hashchange", lire);
    // Un téléphone peut recharger la page pendant l'envoi du lien : on rouvrira la partie.
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) return;
      try {
        if (openGameId && jeux[openGameId] && jeux[openGameId].actif()) sessionStorage.setItem(OUVERTE, openGameId);
        else sessionStorage.removeItem(OUVERTE);
      } catch (e) { /* ignore */ }
    });
  }
  window.addEventListener("DOMContentLoaded", demarrer);

  return { creer };
})();
