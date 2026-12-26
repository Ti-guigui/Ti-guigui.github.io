// ===============================
// MENU BURGER (MOBILE)
// ===============================
const burger = document.getElementById("burger");
const menu = document.getElementById("menu");

if (burger && menu) {
  const toggleMenu = () => {
    const open = menu.classList.toggle("active");
    burger.classList.toggle("active", open);
    burger.setAttribute("aria-expanded", String(open));
  };

  burger.addEventListener("click", toggleMenu);
  burger.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleMenu();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.classList.contains("active")) {
      toggleMenu();
      burger.focus();
    }
  });

  // Fermer le menu après clic sur un lien (mobile)
  menu.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      menu.classList.remove("active");
      burger.classList.remove("active");
      burger.setAttribute("aria-expanded", "false");
    });
  });
}

// ===============================
// HEADER : OMBRE AU SCROLL + LIEN ACTIF
// ===============================
const header = document.getElementById("header");

// Liens de navigation internes (pages avec ancres, ex: index.html)
const navLinks = menu
  ? Array.from(menu.querySelectorAll('a[href^="#"]')).filter((a) => a.getAttribute("href").length > 1)
  : [];

const navTargets = navLinks
  .map((a) => {
    const el = document.querySelector(a.getAttribute("href"));
    return el ? { link: a, el } : null;
  })
  .filter(Boolean)
  // ordre du DOM : la section la plus basse gagne (l'ordre du menu peut différer)
  .sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  );

function updateHeaderAndNav() {
  const y = window.scrollY;

  if (header) {
    header.classList.toggle("scrolled", y > 30);
  }

  if (navTargets.length) {
    const offset = (header ? header.offsetHeight : 96) + 80;
    let current = navTargets[0];
    navTargets.forEach((t) => {
      if (t.el.getBoundingClientRect().top <= offset) current = t;
    });
    // Tout en bas de page : dernière section active
    if (y + window.innerHeight >= document.body.scrollHeight - 5) {
      current = navTargets[navTargets.length - 1];
    }
    navTargets.forEach((t) => t.link.classList.toggle("active", t === current));
  }
}

// ===============================
// HORAIRES : JOUR ACTUEL + STATUT OUVERT / FERMÉ (badge du hero)
// ===============================
// [ouverture, fermeture] en heures décimales, du lundi au dimanche (null = fermé).
// Valeurs de secours : content.js envoie les vraies horaires (content.json, modifiables
// dans l'espace admin) via l'événement « site:content ».
let SCHEDULE = [
  [11.5, 19], // lundi
  [9, 19],    // mardi
  [9, 19],    // mercredi
  [9, 19],    // jeudi
  [9, 20],    // vendredi
  [9, 19],    // samedi
  [9.5, 15],  // dimanche
];

function formatHour(h) {
  const hours = Math.floor(h);
  const minutes = Math.round((h - hours) * 60);
  return minutes > 0 ? `${hours}h${String(minutes).padStart(2, "0")}` : `${hours}h`;
}

const DAY_NAMES = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

function updateHours() {
  // 0 = dimanche, 1 = lundi... -> Lundi = index 0
  const now = new Date();
  const idx = now.getDay() === 0 ? 6 : now.getDay() - 1;

  // On cible uniquement les lignes du 1er .infos-box (Horaires) de la page d'accueil.
  document.querySelectorAll("#infos .infos-box:first-child li").forEach((day, index) => {
    day.classList.toggle("today", index === idx);
  });

  const statusEl = document.getElementById("open-status");
  if (!statusEl) return;
  statusEl.classList.remove("is-open", "is-closed");
  const current = now.getHours() + now.getMinutes() / 60;
  const slot = SCHEDULE[idx];
  const dot = '<i class="fa-solid fa-circle"></i>';

  if (slot && current >= slot[0] && current < slot[1]) {
    statusEl.classList.add("is-open");
    statusEl.innerHTML = `${dot} Ouvert · ferme à ${formatHour(slot[1])}`;
    return;
  }
  statusEl.classList.add("is-closed");
  if (slot && current < slot[0]) {
    statusEl.innerHTML = `${dot} Fermé · ouvre à ${formatHour(slot[0])}`;
    return;
  }
  // Prochain jour ouvert (un seul créneau par jour)
  for (let n = 1; n <= 7; n++) {
    const next = SCHEDULE[(idx + n) % 7];
    if (next) {
      const when = n === 1 ? "demain" : DAY_NAMES[(idx + n) % 7];
      statusEl.innerHTML = `${dot} Fermé · ouvre ${when} à ${formatHour(next[0])}`;
      return;
    }
  }
  statusEl.innerHTML = `${dot} Fermé`;
}

updateHours();
document.addEventListener("site:content", (e) => {
  if (e.detail && e.detail.schedule) SCHEDULE = e.detail.schedule;
  updateHours();
});

// ===============================
// ANIMATION AU SCROLL (APPARITION DES SECTIONS)
// ===============================
const revealElements = document.querySelectorAll("section");
const revealOnScroll = () => {
  const trigger = window.innerHeight * 0.85;
  revealElements.forEach((el) => {
    if (el.getBoundingClientRect().top < trigger) {
      el.classList.add("visible");
    }
  });
};

// ===============================
// BOUTON "RETOUR EN HAUT"
// ===============================
const backToTop = document.createElement("button");
backToTop.className = "back-to-top";
backToTop.setAttribute("aria-label", "Retour en haut de page");
backToTop.innerHTML = '<i class="fa-solid fa-chevron-up"></i>';
document.body.appendChild(backToTop);
backToTop.addEventListener("click", () => {
  window.scrollTo({ top: 0, behavior: "smooth" });
});

function onScroll() {
  revealOnScroll();
  updateHeaderAndNav();
  backToTop.classList.toggle("show", window.scrollY > 600);
}

window.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("resize", updateHeaderAndNav);
onScroll();

// ===============================
// COMPTEUR ANIMÉ - NOTE GOOGLE (section Avis)
// ===============================
const ratingEl = document.querySelector(".rating-number");
let ratingAnimated = false;

function animateRating(el) {
  const target = parseFloat(el.dataset.target);
  const duration = 1200; // ms
  const start = performance.now();

  function step(now) {
    const progress = Math.min((now - start) / duration, 1);
    const current = (target * progress).toFixed(1);
    el.textContent = current;
    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      el.textContent = target.toFixed(1);
    }
  }
  requestAnimationFrame(step);
}

if (ratingEl) {
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ratingObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting && !ratingAnimated) {
        ratingAnimated = true;
        if (prefersReducedMotion) {
          ratingEl.textContent = parseFloat(ratingEl.dataset.target).toFixed(1);
        } else {
          animateRating(ratingEl);
        }
        ratingObserver.disconnect();
      }
    });
  }, { threshold: 0.5 });
  ratingObserver.observe(ratingEl);
}

// ===============================
// LIGHTBOX GALERIE
// ===============================
// Les emplacements « Photo à venir » disparaissent dès qu'une vraie photo est ajoutée
// (doublon JS de la règle CSS :has, pour les navigateurs plus anciens).
// Les photos peuvent être remplacées par content.js : on prépare les galeries
// à chaque mise à jour, et les clics sont écoutés au niveau de la galerie.
function prepareGalleries() {
  document.querySelectorAll(".gallery-realisations").forEach((grid) => {
    grid.classList.toggle("has-photos", !!grid.querySelector(".realisation img"));
  });
  document.querySelectorAll(".gallery img").forEach((img) => {
    img.tabIndex = 0;
    img.setAttribute("role", "button");
  });
}
prepareGalleries();
document.addEventListener("site:content", prepareGalleries);

if (document.querySelector(".gallery")) {
  const lightbox = document.createElement("div");
  lightbox.className = "lightbox";
  lightbox.setAttribute("role", "dialog");
  lightbox.setAttribute("aria-modal", "true");
  lightbox.setAttribute("aria-label", "Photo agrandie");
  lightbox.style.display = "none";

  const lightboxImg = document.createElement("img");
  lightboxImg.alt = "";

  const lightboxCaption = document.createElement("p");
  lightboxCaption.className = "lightbox-caption";

  const makeButton = (cls, label, html) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.setAttribute("aria-label", label);
    b.innerHTML = html;
    return b;
  };
  const lightboxClose = makeButton("lightbox-close", "Fermer", "&times;");
  const lightboxPrev = makeButton("lightbox-prev", "Photo précédente", '<i class="fa-solid fa-chevron-left"></i>');
  const lightboxNext = makeButton("lightbox-next", "Photo suivante", '<i class="fa-solid fa-chevron-right"></i>');

  lightbox.append(lightboxImg, lightboxCaption, lightboxPrev, lightboxNext, lightboxClose);
  document.body.appendChild(lightbox);

  let current = [];
  let index = 0;
  let opener = null;

  const show = (i) => {
    index = (i + current.length) % current.length;
    const img = current[index];
    // Ouvre la version la plus grande disponible (dernière entrée du srcset WebP)
    const source = img.parentElement.tagName === "PICTURE" ? img.parentElement.querySelector("source") : null;
    const full = source && img.currentSrc.endsWith(".webp") ? source.srcset.split(",").pop().trim().split(" ")[0] : "";
    lightboxImg.src = full || img.currentSrc || img.src;
    lightboxImg.alt = img.alt || "";
    const caption = img.closest("figure")?.querySelector("figcaption");
    lightboxCaption.textContent = caption ? caption.textContent.trim() : "";
    const several = current.length > 1;
    lightboxPrev.style.display = several ? "" : "none";
    lightboxNext.style.display = several ? "" : "none";
  };

  // La page derrière la photo agrandie n'est plus accessible au clavier tant qu'elle est ouverte
  let masques = [];

  const open = (imgs, i, from) => {
    current = imgs;
    opener = from;
    show(i);
    lightbox.style.display = "flex";
    document.body.style.overflow = "hidden";
    masques = Array.from(document.body.children).filter((el) => el !== lightbox && !el.inert);
    masques.forEach((el) => { el.inert = true; });
    lightboxClose.focus();
  };

  const closeLightbox = () => {
    lightbox.style.display = "none";
    document.body.style.overflow = "";
    masques.forEach((el) => { el.inert = false; });
    masques = [];
    if (opener) opener.focus();
  };

  const openFrom = (img) => {
    const imgs = Array.from(img.closest(".gallery").querySelectorAll("img"));
    open(imgs, imgs.indexOf(img), img);
  };
  document.querySelectorAll(".gallery").forEach((gallery) => {
    gallery.addEventListener("click", (e) => {
      const img = e.target.closest("img");
      if (img) openFrom(img);
    });
    gallery.addEventListener("keydown", (e) => {
      const img = e.target.closest("img");
      if (img && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        openFrom(img);
      }
    });
  });

  lightboxClose.addEventListener("click", closeLightbox);
  lightboxPrev.addEventListener("click", () => show(index - 1));
  lightboxNext.addEventListener("click", () => show(index + 1));
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) closeLightbox();
  });
  document.addEventListener("keydown", (e) => {
    if (lightbox.style.display !== "flex") return;
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft" && current.length > 1) show(index - 1);
    else if (e.key === "ArrowRight" && current.length > 1) show(index + 1);
  });

  // Balayage gauche/droite sur téléphone
  let touchX = null;
  lightbox.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  lightbox.addEventListener("touchend", (e) => {
    if (touchX === null || current.length < 2) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) show(index + (dx < 0 ? 1 : -1));
    touchX = null;
  });
}

// ===============================
// ANNÉE COURANTE (FOOTER)
// ===============================
const yearEl = document.getElementById("year");
if (yearEl) yearEl.textContent = String(new Date().getFullYear());

// ===============================
// CONSENTEMENT COOKIES + CHARGEMENT DE LA CARTE GOOGLE MAPS
// ===============================
const cookieBanner = document.getElementById("cookie-banner");
const acceptBtn = document.getElementById("cookie-accept");
const refuseBtn = document.getElementById("cookie-refuse");
const loadMapBtn = document.getElementById("load-map-btn");
const mapPlaceholder = document.getElementById("map-placeholder");
const mapIframe = document.getElementById("gmap-iframe");

function loadMap() {
  if (mapIframe && !mapIframe.src) {
    mapIframe.src = mapIframe.dataset.src;
    mapIframe.style.display = "block";
    if (mapPlaceholder) mapPlaceholder.style.display = "none";
  }
}

const consent = localStorage.getItem("cookieConsent");

if (consent === "accepted") {
  loadMap();
  if (cookieBanner) cookieBanner.classList.add("hidden");
} else if (!consent && cookieBanner) {
  cookieBanner.classList.remove("hidden");
}

if (acceptBtn) {
  acceptBtn.addEventListener("click", () => {
    localStorage.setItem("cookieConsent", "accepted");
    cookieBanner.classList.add("hidden");
    loadMap();
  });
}

if (refuseBtn) {
  refuseBtn.addEventListener("click", () => {
    localStorage.setItem("cookieConsent", "refused");
    cookieBanner.classList.add("hidden");
  });
}

// Un clic manuel sur "Afficher la carte" vaut consentement pour ce composant précis
if (loadMapBtn) {
  loadMapBtn.addEventListener("click", () => {
    loadMap();
  });
}
