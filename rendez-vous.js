// =========================================================
// PRISE DE RENDEZ-VOUS
// ---------------------------------------------------------
// Les prestations et l'équipe viennent de content.json (content.js), les créneaux
// libres du serveur des rendez-vous (dossier worker-rdv/). Tant que la réservation
// en ligne n'est pas activée dans l'espace admin, la page renvoie vers Salonkee.
// Après la réservation, l'adresse contient le code du rendez-vous (#rdv=…) : c'est
// ce lien qui permet de le revoir ou de l'annuler.
// =========================================================
(function () {
  "use strict";

  const SERVEUR = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? "http://localhost:8788"
    : "https://starbarbershop-rdv.memento-m0ri.workers.dev";
  const MEMOIRE = "starbarbershop_rdv"; // code du dernier rendez-vous pris sur cet appareil
  const zone = document.getElementById("rdv");
  let site = null;

  // ---------- Outils ----------
  function h(tag, attrs, ...enfants) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    el.append(...enfants.flat().filter((e) => e != null && e !== false));
    return el;
  }

  async function appel(chemin, methode, corps) {
    let res;
    try {
      res = await fetch(SERVEUR + chemin, {
        method: methode || "GET",
        headers: corps ? { "Content-Type": "application/json" } : {},
        body: corps ? JSON.stringify(corps) : undefined,
      });
    } catch (e) {
      throw new Error("Impossible de joindre le service de rendez-vous. Vérifiez votre connexion, ou appelez le salon.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Le service de rendez-vous ne répond pas. Appelez le salon."), { code: data.code });
    return data;
  }

  // Les dates sont des jours de calendrier "AAAA-MM-JJ" : lues et affichées en UTC, sans décalage
  const enJour = (date, format) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...format }).format(new Date(date));
  const jourLong = (date) => enJour(date, { weekday: "long", day: "numeric", month: "long" });
  const plusJours = (date, n) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
  const aujourdhui = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const enHeure = (hhmm) => hhmm.replace(":", "h");
  const enDuree = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? " " + String(min % 60).padStart(2, "0") : ""}`);
  const idBarbier = (m) => m.id || m.nom;
  const nomBarbier = (id) => (site.equipe.find((m) => idBarbier(m) === id) || { nom: "" }).nom;

  const memoire = {
    lire() { try { return localStorage.getItem(MEMOIRE); } catch (e) { return null; } },
    garder(code) { try { localStorage.setItem(MEMOIRE, code); } catch (e) { /* navigation privée */ } },
    oublier() { try { localStorage.removeItem(MEMOIRE); } catch (e) { /* idem */ } },
  };

  function radio(groupe, valeur, contenu, { coche, inactif, label, choisir }) {
    const input = h("input", { type: "radio", name: groupe, value: valeur, disabled: inactif, "aria-label": label, onchange: () => choisir(valeur) });
    input.checked = !!coche;
    return h("label", { class: "rdv-choix" }, input, h("span", {}, contenu));
  }

  const message = (texte, ...suite) => h("div", { class: "rdv-message", role: "status" }, h("p", {}, texte), ...suite);
  const boutonAppel = () => h("a", { class: "btn btn-ghost", href: "tel:" + site.salon.telephone.replace(/\s/g, "") }, "Appeler le salon");

  // ---------- Formulaire ----------
  function formulaire() {
    const equipe = site.equipe;
    const max = plusJours(aujourdhui(), (site.rendezvous && site.rendezvous.joursMax) || 30);
    const choix = { prestation: null, barbier: "", date: "", heure: "" };
    let semaine = aujourdhui();
    let demande = 0; // ignore les réponses arrivées dans le désordre

    const jours = h("div", { class: "rdv-jours", role: "radiogroup", "aria-label": "Jour" });
    const heures = h("div", { class: "rdv-heures", role: "radiogroup", "aria-label": "Heure" });
    const etatCreneaux = h("p", { class: "rdv-mention", role: "status" });
    const titreSemaine = h("span", {});
    const fleche = (sens, texte, icone) => h("button", { type: "button", class: "rdv-fleche", "aria-label": texte,
      onclick: () => { semaine = plusJours(semaine, sens * 7); charger(); } }, h("i", { class: `fa-solid ${icone}`, "aria-hidden": "true" }));
    const avant = fleche(-1, "Semaine précédente", "fa-chevron-left");
    const apres = fleche(1, "Semaine suivante", "fa-chevron-right");

    const etape = (titre, ...contenu) => h("fieldset", { class: "rdv-etape" }, h("legend", {}, h("h2", {}, titre)), ...contenu);
    const etapeQuand = etape("Jour et heure", h("div", { class: "rdv-semaine" }, avant, titreSemaine, apres), jours, etatCreneaux, heures);

    const champ = (nom, label, attrs, large) => {
      const erreur = h("p", { class: "rdv-erreur", id: `e-${nom}` });
      const input = h("input", { id: `c-${nom}`, name: nom, "aria-describedby": `e-${nom}`, ...attrs });
      input.addEventListener("input", () => { erreur.textContent = ""; input.removeAttribute("aria-invalid"); });
      return {
        input, el: h("div", { class: `rdv-champ ${large ? "large" : ""}` }, h("label", { for: `c-${nom}` }, label), input, erreur),
        refuser(texte) { erreur.textContent = texte; input.setAttribute("aria-invalid", "true"); input.focus(); },
      };
    };
    const nom = champ("nom", "Nom et prénom", { type: "text", autocomplete: "name", maxlength: 60 });
    const telephone = champ("telephone", "Téléphone", { type: "tel", autocomplete: "tel", maxlength: 25 });
    const note = champ("note", "Un mot pour le barbier (facultatif)", { type: "text", autocomplete: "off", maxlength: 300 }, true);
    const piege = h("input", { type: "text", name: "site", tabindex: "-1", autocomplete: "off" });
    const resume = h("p", { class: "rdv-resume" });
    const erreur = h("p", { class: "rdv-erreur", role: "alert" });
    const valider = h("button", { type: "submit", class: "btn" }, "Confirmer le rendez-vous");
    const etapeQui = etape("Vos coordonnées",
      h("div", { class: "rdv-champs" }, nom.el, telephone.el, note.el),
      h("div", { class: "rdv-piege", "aria-hidden": "true" }, h("label", {}, "Ne pas remplir", piege)),
      resume, erreur, valider,
      h("p", { class: "rdv-mention" }, "Votre nom et votre numéro servent uniquement à gérer ce rendez-vous. Ils sont effacés 90 jours après. ",
        h("a", { href: "politique-de-confidentialite.html" }, "Confidentialité")));
    etapeQuand.hidden = etapeQui.hidden = true;

    const montrer = (el) => {
      if (!el.hidden) return;
      el.hidden = false;
      const doux = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: doux ? "smooth" : "auto", block: "start" });
    };

    function choisirHeure(v) {
      choix.heure = v;
      const p = choix.prestation;
      resume.textContent = `${p.nom}, ${jourLong(choix.date)} à ${enHeure(v)}, ${p.prix}`;
      erreur.textContent = "";
      montrer(etapeQui);
    }

    function dessinerHeures(liste) {
      heures.replaceChildren();
      const moments = [["Matin", "00:00", "12:00"], ["Après-midi", "12:00", "17:00"], ["Soir", "17:00", "24:00"]];
      for (const [titre, de, a] of moments) {
        const ici = liste.filter((x) => x >= de && x < a);
        if (ici.length) heures.append(h("h3", {}, titre), h("div", {}, ici.map((x) => radio("heure", x, enHeure(x), { choisir: choisirHeure }))));
      }
    }

    function perdreHeure() {
      choix.heure = "";
      etapeQui.hidden = true;
    }

    async function charger() {
      const n = ++demande;
      perdreHeure();
      heures.replaceChildren();
      avant.disabled = semaine <= aujourdhui();
      apres.disabled = plusJours(semaine, 7) > max;
      const fin = plusJours(semaine, 6);
      titreSemaine.textContent = `${enJour(semaine, { day: "numeric", month: "short" })} au ${enJour(fin, { day: "numeric", month: "short" })}`;
      etatCreneaux.textContent = "Recherche des créneaux libres…";
      let liste;
      try {
        const q = new URLSearchParams({ prestation: choix.prestation.nom, barbier: choix.barbier, du: semaine, jours: 7 });
        liste = (await appel("/creneaux?" + q)).jours;
      } catch (e) {
        if (n !== demande) return;
        jours.replaceChildren();
        etatCreneaux.textContent = e.message;
        return;
      }
      if (n !== demande) return;
      const libres = liste.filter((j) => j.creneaux.length);
      const choisirJour = (date) => {
        choix.date = date;
        perdreHeure();
        dessinerHeures(liste.find((j) => j.date === date).creneaux);
      };
      const garde = libres.find((j) => j.date === choix.date) || libres[0];
      jours.replaceChildren(...liste.map((j) => radio("jour", j.date, [
        h("small", {}, enJour(j.date, { weekday: "short" })), h("b", {}, enJour(j.date, { day: "numeric" })),
      ], {
        coche: garde && j.date === garde.date, inactif: !j.creneaux.length, choisir: choisirJour,
        label: jourLong(j.date) + (j.creneaux.length ? "" : ", complet ou fermé"),
      })));
      etatCreneaux.textContent = garde ? "" : "Aucun créneau libre ces jours-ci. Essayez la semaine suivante ou appelez le salon.";
      if (garde) choisirJour(garde.date);
    }

    const prestations = etape("Prestation", h("div", { class: "rdv-prestations" }, site.prestations.map((p, i) =>
      radio("prestation", String(i), [
        h("span", { class: "nom" }, p.nom, h("small", {}, enDuree(p.duree || 30))), h("span", { class: "prix" }, p.prix),
      ], { choisir: () => { choix.prestation = p; montrer(etapeQuand); charger(); } }))));

    // Avec un seul barbier, il n'y a rien à choisir
    const barbiers = equipe.length > 1 && etape("Barbier", h("div", { class: "rdv-barbiers" },
      [["", "Sans préférence"], ...equipe.map((m) => [idBarbier(m), m.nom])].map(([id, texte]) =>
        radio("barbier", id, texte, { coche: !id, choisir: () => { choix.barbier = id; if (choix.prestation) charger(); } }))));

    const form = h("form", { novalidate: true }, prestations, barbiers, etapeQuand, etapeQui);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (valider.disabled || !choix.heure) return;
      erreur.textContent = "";
      if (telephone.input.value.replace(/\D/g, "").length < 9) telephone.refuser("Indiquez un numéro où vous joindre, par exemple 06 12 34 56 78.");
      if (nom.input.value.trim().length < 2) nom.refuser("Indiquez votre nom.");
      if (form.querySelector("[aria-invalid]")) return;
      valider.disabled = true;
      valider.textContent = "Réservation…";
      try {
        const r = await appel("/rdv", "POST", {
          prestation: choix.prestation.nom, barbier: choix.barbier, date: choix.date, heure: choix.heure,
          nom: nom.input.value, telephone: telephone.input.value, note: note.input.value, site: piege.value,
        });
        memoire.garder(r.code);
        history.pushState(null, "", "#rdv=" + r.code);
        fiche(r, true);
      } catch (err) {
        if (err.code === "telephone") telephone.refuser(err.message);
        else if (err.code === "nom") nom.refuser(err.message);
        else if (err.code === "pris") {
          await charger();
          etatCreneaux.textContent = err.message;
          etapeQuand.scrollIntoView({ block: "start" });
        } else erreur.textContent = err.message;
      } finally {
        valider.disabled = false;
        valider.textContent = "Confirmer le rendez-vous";
      }
    });
    return form;
  }

  // ---------- Fiche du rendez-vous ----------
  // Heure de Paris -> instant UTC pour l'agenda du téléphone (heure d'été comprise)
  function enUTC(date, hhmm) {
    const naif = Date.parse(`${date}T${hhmm}:00Z`);
    const paris = new Date(naif).toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T") + "Z";
    return new Date(naif - (Date.parse(paris) - naif)).toISOString().replace(/[-:]|\.\d+/g, "");
  }

  function fichierAgenda(r) {
    const s = site.salon;
    const t = (v) => v.replace(/([\\,;])/g, "\\$1");
    const lignes = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Star Barbershop//Rendez-vous//FR", "BEGIN:VEVENT",
      `UID:${r.code}@starbarbershop.fr`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`,
      `DTSTART:${enUTC(r.date, r.debut)}`, `DTEND:${enUTC(r.date, r.fin)}`,
      `SUMMARY:${t(`${r.prestation} - ${s.nom}`)}`, `LOCATION:${t(`${s.adresse}, ${s.codePostal} ${s.ville}`)}`,
      `URL:${location.href}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT2H", `DESCRIPTION:${t(`Rendez-vous chez ${s.nom}`)}`, "END:VALARM",
      "END:VEVENT", "END:VCALENDAR", ""];
    return URL.createObjectURL(new Blob([lignes.join("\r\n")], { type: "text/calendar" }));
  }

  function fiche(r, nouveau) {
    const titre = h("h2", { tabindex: "-1" },
      r.annule ? "Rendez-vous annulé" : nouveau ? "C'est réservé !" : r.passe ? "Rendez-vous passé" : "Votre rendez-vous");
    const erreur = h("p", { class: "rdv-erreur", role: "alert" });
    const barbier = nomBarbier(r.barbier);
    const ligne = (a, b) => [h("dt", {}, a), h("dd", {}, b)];
    const autre = h("a", { class: "btn", href: "rendez-vous.html" }, "Prendre un autre rendez-vous");

    let actions = [autre];
    if (!r.annule && !r.passe) {
      const copier = h("button", { type: "button", class: "btn btn-ghost", onclick: async () => {
        try { await navigator.clipboard.writeText(location.href); copier.textContent = "Lien copié"; }
        catch (e) { erreur.textContent = "Copie impossible : gardez l'adresse de cette page."; }
      } }, "Copier le lien");
      const annuler = h("button", { type: "button", class: "btn btn-outline", onclick: async () => {
        // Deuxième appui pour confirmer, sans fenêtre du navigateur
        if (!annuler.dataset.sur) { annuler.dataset.sur = "1"; annuler.textContent = "Appuyez encore pour annuler"; return; }
        annuler.disabled = true;
        try { fiche(await appel("/rdv/" + r.code, "DELETE")); memoire.oublier(); }
        catch (e) { erreur.textContent = e.message; annuler.disabled = false; }
      } }, "Annuler le rendez-vous");
      actions = [h("a", { class: "btn", href: fichierAgenda(r), download: "rendez-vous-star-barbershop.ics" }, "Ajouter à mon agenda"), copier, annuler];
    }

    zone.replaceChildren(h("div", { class: `rdv-fiche ${r.annule ? "rdv-annule" : ""}` },
      titre,
      r.annule === "salon" && h("p", {}, "Le salon a dû annuler ce rendez-vous. Appelez-nous pour en fixer un autre."),
      nouveau && h("p", {}, "Aucun e-mail ni SMS n'est envoyé : ajoutez le rendez-vous à votre agenda, et gardez le lien de cette page pour l'annuler si besoin."),
      h("dl", {}, ligne("Quand", `${jourLong(r.date)} à ${enHeure(r.debut)}`), ligne("Prestation", `${r.prestation}, ${r.prix}`),
        barbier ? ligne("Barbier", barbier) : [], ligne("Au nom de", r.nom)),
      erreur, h("div", { class: "rdv-actions" }, actions)));
    window.scrollTo({ top: 0, behavior: "instant" });
    titre.focus({ preventScroll: true });
  }

  // ---------- Affichage ----------
  async function afficher() {
    if (!site) {
      zone.replaceChildren(message("La réservation ne s'affiche pas pour le moment. Rechargez la page ou appelez le salon."));
      return;
    }
    const code = (location.hash.match(/^#rdv=([\w-]{24})$/) || [])[1];
    if (code) {
      zone.replaceChildren(message("Chargement de votre rendez-vous…"));
      try { fiche(await appel("/rdv/" + code)); }
      catch (e) {
        zone.replaceChildren(message(e.message, h("div", { class: "rdv-actions" }, boutonAppel(), h("a", { class: "btn", href: "rendez-vous.html" }, "Prendre un rendez-vous"))));
      }
      return;
    }

    const actif = site.rendezvous && site.rendezvous.actif;
    const apercu = new URLSearchParams(location.search).has("apercu");
    if (!actif && !apercu) {
      zone.replaceChildren(message("La réservation se fait pour l'instant sur Salonkee.",
        h("div", { class: "rdv-actions" }, h("a", { class: "btn", href: site.salon.lienReservation }, "Réserver via Salonkee"), boutonAppel())));
      return;
    }
    zone.replaceChildren(formulaire());
    if (!actif) zone.prepend(message("Aperçu : la réservation en ligne n'est pas encore activée, la confirmation sera refusée."));

    // Rappel du rendez-vous déjà pris sur cet appareil
    const dernier = memoire.lire();
    if (dernier) {
      appel("/rdv/" + dernier).then((r) => {
        if (r.annule || r.passe) { memoire.oublier(); return; }
        zone.prepend(message(`Vous avez déjà un rendez-vous ${jourLong(r.date)} à ${enHeure(r.debut)}.`,
          h("a", { class: "btn btn-ghost", href: "#rdv=" + r.code }, "Voir ou annuler")));
      }).catch((e) => { if (e.code === "inconnu") memoire.oublier(); });
    }
  }

  // « Prendre un autre rendez-vous » depuis une fiche ne change que la fin de l'adresse
  window.addEventListener("hashchange", afficher);
  document.addEventListener("site:content", (e) => {
    site = e.detail.content || null;
    afficher();
  });
})();
