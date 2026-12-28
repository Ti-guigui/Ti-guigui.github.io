// =========================================================
// CONTENU MODIFIABLE DEPUIS L'ESPACE ADMIN (admin.html)
// ---------------------------------------------------------
// Le texte, les horaires, les tarifs, l'équipe et les photos de la page
// d'accueil viennent de content.json. Le HTML de index.html garde une
// version de secours (affichée si content.json ne se charge pas).
// Quand le contenu est appliqué, l'événement « site:content » est envoyé
// au document : script.js s'en sert pour les horaires et la galerie.
// =========================================================
(function () {
  "use strict";

  const esc = (v) =>
    String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);

  // "11:30" -> 11.5
  const toHours = (hhmm) => {
    const [h, m] = String(hhmm || "0:0").split(":").map(Number);
    return (h || 0) + (m || 0) / 60;
  };
  // "11:30" -> "11h30", "09:00" -> "09h"
  const pretty = (hhmm) => {
    const [h, m] = String(hhmm || "").split(":");
    return m && m !== "00" ? `${h}h${m}` : `${h}h`;
  };
  const telHref = (t) => {
    const digits = String(t || "").replace(/[^\d+]/g, "");
    return "tel:" + (digits.startsWith("0") ? "+33" + digits.slice(1) : digits);
  };
  const frNumber = (n) => String(n).replace(".", ",");
  const EN_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

  // Cadrage d'une photo, réglé dans l'espace admin : { x, y, zoom }.
  // x et y (0 à 100) : partie de la photo à garder visible, 50/50 = centre ; zoom : 1 à 3.
  // La photo d'origine n'est pas modifiée : style.css lit --cadre et --zoom.
  const clamp = (v, min, max, def) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
  const framing = (f) => ({
    x: clamp(f && f.x, 0, 100, 50),
    y: clamp(f && f.y, 0, 100, 50),
    zoom: clamp(f && f.zoom, 1, 3, 1),
  });
  const framingStyle = (f) => {
    const { x, y, zoom } = framing(f);
    return x === 50 && y === 50 && zoom === 1 ? "" : `--cadre:${x}% ${y}%;--zoom:${zoom}`;
  };

  // Toujours un <picture> (la mise en page de la galerie en dépend) ; la source WebP
  // n'est ajoutée que si la photo en a une (champ « webp » : chemin ou srcset).
  const pictureHtml = (src, alt, webp, cadrage) => {
    const { zoom } = framing(cadrage);
    const style = framingStyle(cadrage);
    return "<picture>" +
      (webp ? `<source type="image/webp" srcset="${esc(webp)}"${/\s\d+w/.test(webp) ? ` sizes="(max-width: 760px) ${Math.round(100 * zoom)}vw, ${Math.round(510 * zoom)}px"` : ""}>` : "") +
      `<img src="${esc(src)}" alt="${esc(alt)}"${style ? ` style="${style}"` : ""} loading="lazy" decoding="async"></picture>`;
  };

  const renderers = {
    horaires: (c) =>
      c.horaires.map((h) =>
        `<li><span>${esc(h.jour)}</span><span>${h.ferme ? "Fermé" : `${esc(pretty(h.ouverture))} – ${esc(pretty(h.fermeture))}`}</span></li>`
      ).join(""),

    prestations: (c) =>
      c.prestations.map((p) =>
        `<li><span class="svc">${esc(p.nom)}</span><span class="lead"></span><span class="price">${esc(p.prix)}</span></li>`
      ).join(""),

    atouts: (c) =>
      c.atouts.map((a) =>
        `<div class="why-box"><div class="why-icon"><i class="fa-solid ${esc(a.icone || "fa-star")}"></i></div><h3>${esc(a.titre)}</h3><p>${esc(a.texte)}</p></div>`
      ).join(""),

    equipe: (c) =>
      c.equipe.map((m) => {
        const tags = (m.specialites || []).filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join("");
        const alt = `${m.nom}, ${String(m.role || "barbier").toLowerCase()} chez ${c.salon.nom}`;
        return `<div class="member">` +
          (m.photo ? `<div class="member-photo">${pictureHtml(m.photo, alt, m.webp, m.cadrage)}</div>`
            : `<div class="member-photo member-initiale" aria-hidden="true">${esc(String(m.nom || "").charAt(0))}</div>`) +
          `<div class="member-info"><h3>${esc(m.nom)}</h3><p class="member-role">${esc(m.role)}</p>` +
          (m.description ? `<p>${esc(m.description)}</p>` : "") +
          (tags ? `<div class="member-tags">${tags}</div>` : "") +
          `</div></div>`;
      }).join(""),

    realisations: (c) => {
      const photos = c.realisations.filter((r) => r.photo);
      if (!photos.length) {
        return '<figure class="realisation realisation-vide" aria-hidden="true"><span><i class="fa-solid fa-scissors"></i>Photo à venir</span></figure>'.repeat(6);
      }
      return photos.map((r) =>
        `<figure class="realisation">${pictureHtml(r.photo, r.alt || r.legende || `Coupe réalisée chez ${c.salon.nom}`, r.webp, r.cadrage)}` +
        (r.legende ? `<figcaption>${esc(r.legende)}</figcaption>` : "") + `</figure>`
      ).join("");
    },

    photosSalon: (c) =>
      c.photosSalon.filter((p) => p.photo).map((p) => pictureHtml(p.photo, p.alt || `Le salon ${c.salon.nom}`, p.webp, p.cadrage)).join(""),
  };

  // Réservation sur le site (rendez-vous.html) si elle est activée dans l'espace admin, sinon Salonkee
  const enLigne = (c) => !!(c.rendezvous && c.rendezvous.actif);

  function computed(c) {
    const s = c.salon;
    const openDays = c.horaires.filter((h) => !h.ferme).length;
    return {
      nom: s.nom,
      accroche: s.accroche,
      slogan: s.slogan,
      telephone: s.telephone,
      email: s.email,
      adresse: s.adresse,
      cpVille: `${s.codePostal} ${s.ville}`,
      adresseComplete: `${s.adresse}, ${s.codePostal} ${s.ville}`,
      piedDePage: s.piedDePage,
      note: frNumber(c.avis.note),
      nombreAvis: String(c.avis.nombre),
      texteAvis: c.avis.texte,
      badgeAvis: `${frNumber(c.avis.note)}/5 sur Google · ${c.avis.nombre} avis`,
      avisCompte: `${c.avis.nombre} avis sur Google`,
      avisPied: `${frNumber(c.avis.note)}/5 · ${c.avis.nombre} avis Google`,
      nbPrestations: String(c.prestations.length),
      joursCourt: `${openDays}j/7`,
      joursLabel: openDays === 7 ? "Ouvert toute la semaine" : "Jours d'ouverture",
      boutonReserver: enLigne(c) ? "Réserver en ligne" : "Réserver via Salonkee",
      texteReservation: enLigne(c)
        ? "Choisissez votre prestation et votre horaire en quelques clics. Vous pouvez aussi nous appeler directement."
        : "En quelques clics sur Salonkee, choisissez votre barbier et votre horaire. Vous pouvez aussi nous appeler directement.",
      joursLong: openDays === 7 ? "Ouvert 7 jours sur 7" : `Ouvert ${openDays} jours sur 7`,
    };
  }

  function mapsUrl(s) {
    return "https://www.google.com/maps/search/?api=1&query=" +
      encodeURIComponent(`${s.nom} ${s.adresse} ${s.ville}`).replace(/%20/g, "+");
  }

  function apply(c) {
    const v = computed(c);
    const s = c.salon;

    document.querySelectorAll("[data-c]").forEach((el) => {
      const key = el.dataset.c;
      if (v[key] == null) return;
      // Les icônes <i> placées dans l'élément sont conservées
      const icon = el.querySelector(":scope > i.fa-solid, :scope > i.fa-brands");
      el.textContent = v[key];
      if (icon && el.dataset.cIcon === "before") el.prepend(icon, " ");
      if (icon && el.dataset.cIcon === "after") el.append(icon);
    });

    const hrefs = {
      tel: telHref(s.telephone),
      mailto: "mailto:" + s.email,
      reservation: enLigne(c) ? "rendez-vous.html" : s.lienReservation,
      maps: mapsUrl(s),
    };
    document.querySelectorAll("[data-c-href]").forEach((el) => {
      const h = hrefs[el.dataset.cHref];
      if (h) el.setAttribute("href", h);
      // La page du site s'ouvre dans le même onglet, Salonkee dans un nouveau
      if (el.dataset.cHref === "reservation" && enLigne(c)) el.removeAttribute("target");
    });

    document.querySelectorAll("[data-c-list]").forEach((el) => {
      const r = renderers[el.dataset.cList];
      if (r && Array.isArray(c[el.dataset.cList])) el.innerHTML = r(c);
    });

    const rating = document.querySelector(".rating-number");
    if (rating) rating.dataset.target = String(c.avis.note);

    // Bandeau d'annonce (fermeture exceptionnelle, promo…)
    const old = document.getElementById("site-annonce");
    if (old) old.remove();
    if (c.annonce && c.annonce.active && c.annonce.texte) {
      const bar = document.createElement("div");
      bar.id = "site-annonce";
      bar.className = "site-annonce";
      bar.setAttribute("role", "status");
      bar.innerHTML = `<i class="fa-solid fa-bullhorn"></i> <span>${esc(c.annonce.texte)}</span>`;
      const hero = document.getElementById("accueil");
      if (hero) hero.before(bar); else document.body.prepend(bar);
    }

    // Données structurées (Google)
    const ld = document.querySelector('script[type="application/ld+json"]');
    if (ld) {
      try {
        const data = JSON.parse(ld.textContent);
        data.name = s.nom;
        data.telephone = telHref(s.telephone).slice(4);
        data.email = s.email;
        data.address = Object.assign({}, data.address, {
          streetAddress: s.adresse, addressLocality: s.ville, postalCode: s.codePostal,
        });
        data.openingHoursSpecification = c.horaires
          .map((h, i) => (h.ferme ? null : {
            "@type": "OpeningHoursSpecification", dayOfWeek: EN_DAYS[i], opens: h.ouverture, closes: h.fermeture,
          }))
          .filter(Boolean);
        data.aggregateRating = Object.assign({}, data.aggregateRating, {
          ratingValue: String(c.avis.note), reviewCount: String(c.avis.nombre),
        });
        ld.textContent = JSON.stringify(data, null, 2);
      } catch (e) { /* on garde la version du HTML */ }
    }
  }

  // Horaires au format attendu par script.js : [ouverture, fermeture] du lundi au dimanche, null si fermé
  function schedule(c) {
    return c.horaires.map((h) => (h.ferme ? null : [toHours(h.ouverture), toHours(h.fermeture)]));
  }

  function done(content) {
    const detail = content ? { content, schedule: schedule(content) } : {};
    window.SITE_CONTENT = content || null;
    document.dispatchEvent(new CustomEvent("site:content", { detail }));
  }

  // Le chargement commence tout de suite ; l'application attend que la page soit construite.
  // ?apercu=1 : l'espace admin envoie un brouillon via localStorage pour prévisualiser avant publication.
  const preview = /[?&]apercu=1/.test(location.search) && localStorage.getItem("adminPreview");
  const request = preview
    ? Promise.resolve(JSON.parse(preview))
    : fetch("content.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));

  const ready = new Promise((res) => {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", res, { once: true });
    else res();
  });

  Promise.all([request, ready])
    .then(([content]) => {
      try { apply(content); done(content); } catch (e) { console.error("Contenu non appliqué :", e); done(null); }
    })
    .catch(() => ready.then(() => done(null)));

  window.SiteContent = { apply, renderers, computed };
})();
