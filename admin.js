// =========================================================
// ESPACE ADMINISTRATEUR — Star Barbershop
// ---------------------------------------------------------
// Le site est hébergé sur GitHub Pages (pas de serveur). L'espace admin
// modifie directement les fichiers du dépôt GitHub, de deux façons :
//   - identifiant / e-mail + mot de passe : les demandes passent par le petit
//     serveur de connexion (dossier worker/, Cloudflare) qui garde la clé
//     GitHub en secret et gère les comptes ; « mot de passe oublié » par e-mail ;
//   - clé d'accès GitHub personnelle (propriétaire, ou tant que le serveur
//     n'est pas installé : AUTH_API vide).
// Fichiers modifiés :
//   - content.json : textes, horaires, tarifs, équipe, galerie, annonce ;
//   - image/uploads/ : photos envoyées (redimensionnées dans le navigateur) ;
//   - n'importe quel fichier texte du site (onglet « Fichiers avancés »).
// Chaque enregistrement crée un commit ; GitHub Pages republie le site en ~1 minute.
// =========================================================
(function () {
  "use strict";

  const REPO = { owner: "Ti-guigui", name: "Ti-guigui.github.io", branch: "main" };
  const API = `https://api.github.com/repos/${REPO.owner}/${REPO.name}`;
  const TOKEN_KEY = "adminToken";
  const SESSION_KEY = "adminSession";
  // Adresse du serveur de connexion (voir worker/README.md). Vide = connexion par clé GitHub uniquement.
  const AUTH_API = "https://starbarbershop-admin.memento-m0ri.workers.dev";
  // Adresse du serveur des rendez-vous (voir worker-rdv/README.md).
  const RDV_API = "https://starbarbershop-rdv.memento-m0ri.workers.dev";
  const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({
    name: "Admin Star Barbershop",
    description: "Espace administrateur du site starbarbershop.fr (admin.html)",
    expires_in: "366",
    contents: "write",
  }).toString();

  const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
  const ICONS = [
    ["fa-scissors", "Ciseaux"], ["fa-crown", "Couronne"], ["fa-chair", "Fauteuil"], ["fa-star", "Étoile"],
    ["fa-gem", "Diamant"], ["fa-heart", "Cœur"], ["fa-thumbs-up", "Pouce"], ["fa-clock", "Horloge"],
    ["fa-user-tie", "Barbier"], ["fa-spray-can-sparkles", "Produits"], ["fa-mug-hot", "Café"], ["fa-medal", "Médaille"],
  ];

  const state = {
    token: null,     // clé GitHub (connexion propriétaire)
    session: null,   // jeton du serveur de connexion
    user: null,      // { login, email, role, name } en connexion par mot de passe
    content: null,   // contenu en cours d'édition
    saved: "",       // dernière version publiée (JSON), pour savoir s'il y a des changements
    sha: null,       // version de content.json sur GitHub
    tab: "accueil",
    localImages: {}, // photos envoyées mais pas encore en ligne : chemin -> aperçu local
  };

  // ---------- Outils ----------
  const $ = (sel) => document.querySelector(sel);

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const icon = (name) => h("i", { class: `fa-solid ${name}`, "aria-hidden": "true" });

  let toastTimer;
  function toast(msg, kind) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = `toast show ${kind || ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = "toast"), kind === "error" ? 7000 : 3500);
  }

  function utf8ToB64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64ToUtf8(b64) {
    const bin = atob(b64.replace(/\s/g, ""));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  // ---------- API GitHub ----------
  async function gh(path, opts) {
    const viaServer = !!state.session;
    const res = await fetch((viaServer ? AUTH_API + "/gh" : API) + path, Object.assign({}, opts, {
      headers: viaServer ? {
        Authorization: `Bearer ${state.session}`,
        ...(opts && opts.body ? { "Content-Type": "application/json" } : {}),
      } : {
        Authorization: `Bearer ${state.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(opts && opts.body ? { "Content-Type": "application/json" } : {}),
      },
    }));
    if (!res.ok) {
      let data = {};
      try { data = await res.json(); } catch (e) { /* vide */ }
      const err = new Error(data.message || data.error || `Erreur ${res.status}`);
      err.status = res.status;
      err.code = data.code;
      err.server = viaServer;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  // ---------- Serveur de connexion ----------
  async function api(path, opts, base) {
    opts = opts || {};
    const headers = {};
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (state.session) headers.Authorization = `Bearer ${state.session}`;
    let res;
    try {
      res = await fetch((base || AUTH_API) + path, {
        method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
    } catch (e) {
      throw new Error("Impossible de joindre le serveur. Vérifiez votre connexion internet.");
    }
    let data = {};
    try { data = await res.json(); } catch (e) { /* vide */ }
    if (!res.ok) {
      const err = new Error(data.error || `Erreur ${res.status}`);
      err.status = res.status;
      err.code = data.code;
      err.server = true;
      throw err;
    }
    return data;
  }

  async function getFile(path) {
    const data = await gh(`/contents/${encodeURI(path)}?ref=${REPO.branch}&t=${Date.now()}`);
    return { text: b64ToUtf8(data.content), sha: data.sha };
  }

  async function putFile(path, base64, sha, message) {
    const body = { message, content: base64, branch: REPO.branch };
    if (sha) body.sha = sha;
    const data = await gh(`/contents/${encodeURI(path)}`, { method: "PUT", body: JSON.stringify(body) });
    return data.content.sha;
  }

  function explain(err) {
    if (err.server) {
      if (err.code === "session") return "Session expirée. Reconnectez-vous.";
      if (err.status === 403 && !err.code) return err.message || "Opération non autorisée.";
      if (err.status === 401) return "Le serveur de connexion n'a plus accès à GitHub : sa clé GitHub a peut-être expiré.";
      if (err.status === 409 || err.status === 422) return "Le fichier a été modifié entre-temps. Rechargez la page puis recommencez.";
      return err.message;
    }
    if (err.status === 401) return "Clé d'accès refusée : elle a peut-être expiré. Reconnectez-vous avec une nouvelle clé.";
    if (err.status === 403) return "La clé n'a pas le droit de modifier le site. Vérifiez que « Contents » est sur « Read and write ».";
    if (err.status === 404) return "Dépôt introuvable avec cette clé. Avez-vous bien choisi le dépôt Ti-guigui.github.io ?";
    if (err.status === 409 || err.status === 422) return "Le fichier a été modifié entre-temps. Rechargez la page puis recommencez.";
    if (err instanceof TypeError) return "Impossible de joindre GitHub. Vérifiez votre connexion internet.";
    return err.message;
  }

  // ---------- Connexion ----------
  function showLogin(error) {
    $("#app").hidden = true;
    $("#login").hidden = false;
    $("#token-link").href = TOKEN_URL;
    if (AUTH_API) {
      showForm("pw");
      $("#pw-error").textContent = error || "";
      $("#login-error").textContent = "";
    } else {
      // Pas de serveur de connexion : seule la clé GitHub est possible.
      $("#pw-form").hidden = true;
      $("#forgot-form").hidden = true;
      $("#token-box").open = true;
      $("#login-error").textContent = error || "";
    }
  }

  function showForm(which) {
    $("#pw-form").hidden = which !== "pw";
    $("#forgot-form").hidden = which !== "forgot";
    const focus = which === "pw" ? $("#login-id") : $("#forgot-id");
    if (which === "forgot" && !$("#forgot-id").value) $("#forgot-id").value = $("#login-id").value;
    focus.focus();
  }

  async function openApp() {
    await loadContent();
    $("#login").hidden = true;
    $("#app").hidden = false;
    if (!visibleTabs().some((t) => t.id === state.tab)) state.tab = "accueil";
    renderTabs();
    render();
  }

  function clearAuth() {
    [localStorage, sessionStorage].forEach((s) => { s.removeItem(TOKEN_KEY); s.removeItem(SESSION_KEY); });
    state.token = null;
    state.session = null;
    state.user = null;
  }

  async function connectSession(session, user, remember) {
    state.token = null;
    state.session = session;
    state.user = user;
    const me = await api("/auth/me");
    state.user = me.user;
    if (remember !== undefined) {
      (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify({ session, user: me.user }));
    }
    await openApp();
  }

  $("#pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#pw-form button[type=submit]");
    btn.disabled = true;
    $("#pw-error").textContent = "";
    try {
      const remember = $("#pw-remember").checked;
      const r = await api("/auth/login", { body: { login: $("#login-id").value.trim(), password: $("#login-pw").value, remember } });
      clearAuth();
      $("#login-pw").value = "";
      await connectSession(r.session, r.user, remember);
    } catch (err) {
      clearAuth();
      $("#pw-error").textContent = err.server ? err.message : explain(err);
    } finally {
      btn.disabled = false;
    }
  });

  $("#forgot-open").addEventListener("click", () => { $("#forgot-msg").textContent = ""; showForm("forgot"); });
  $("#forgot-back").addEventListener("click", () => showForm("pw"));
  $("#forgot-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#forgot-form button[type=submit]");
    const msg = $("#forgot-msg");
    btn.disabled = true;
    msg.className = "error";
    msg.textContent = "";
    try {
      await api("/auth/reset", { body: { login: $("#forgot-id").value.trim() } });
      msg.className = "error msg-ok";
      msg.textContent = "Si un compte correspond, un e-mail vient de partir avec un lien pour choisir votre mot de passe.";
    } catch (err) {
      msg.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  async function connect(token, remember) {
    state.session = null;
    state.user = null;
    state.token = token;
    const repo = await gh("");
    if (!repo.permissions || !repo.permissions.push) {
      const e = new Error("");
      e.status = 403;
      throw e;
    }
    (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
    await openApp();
  }

  async function loadContent() {
    const f = await getFile("content.json");
    state.content = JSON.parse(f.text);
    state.content.rendezvous = Object.assign({ actif: false, delaiMinutes: 60, joursMax: 30 }, state.content.rendezvous);
    state.sha = f.sha;
    state.saved = JSON.stringify(state.content);
    updateSaveState();
  }

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter || $("#login-form button");
    btn.disabled = true;
    $("#login-error").textContent = "";
    try {
      clearAuth();
      await connect($("#token").value.trim(), $("#remember").checked);
    } catch (err) {
      clearAuth();
      $("#login-error").textContent = explain(err);
    } finally {
      btn.disabled = false;
    }
  });

  $("#logout").addEventListener("click", () => {
    if (isDirty() && !confirm("Des modifications ne sont pas publiées. Se déconnecter quand même ?")) return;
    clearAuth();
    state.content = null;
    state.saved = "";
    $("#token").value = "";
    showLogin();
  });

  // ---------- Enregistrement ----------
  const isDirty = () => state.content && JSON.stringify(state.content) !== state.saved;

  function changed() {
    updateSaveState();
  }

  function updateSaveState() {
    const dirty = isDirty();
    $("#publish").disabled = !dirty;
    $("#save-state").textContent = dirty ? "Modifications non publiées" : "Tout est publié";
    $("#save-state").classList.toggle("dirty", !!dirty);
  }

  window.addEventListener("beforeunload", (e) => {
    if (isDirty()) { e.preventDefault(); e.returnValue = ""; }
  });

  $("#publish").addEventListener("click", async () => {
    const btn = $("#publish");
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Publication…';
    try {
      const json = JSON.stringify(state.content, null, 2) + "\n";
      try {
        state.sha = await putFile("content.json", utf8ToB64(json), state.sha, "Admin : mise à jour du contenu du site");
      } catch (err) {
        if (err.status !== 409 && err.status !== 422) throw err;
        // Modifié ailleurs (autre appareil) : on reprend la version en ligne
        if (!confirm("Le contenu a été modifié depuis un autre appareil. Remplacer par vos modifications ?")) throw err;
        const latest = await getFile("content.json");
        state.sha = await putFile("content.json", utf8ToB64(json), latest.sha, "Admin : mise à jour du contenu du site");
      }
      state.saved = JSON.stringify(state.content);
      toast("Publié ! Le site sera à jour d'ici une à deux minutes.", "ok");
      if (state.tab === "accueil") render();
    } catch (err) {
      toast(explain(err), "error");
    } finally {
      btn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Publier';
      updateSaveState();
    }
  });

  $("#preview").addEventListener("click", () => {
    localStorage.setItem("adminPreview", JSON.stringify(state.content));
    window.open("index.html?apercu=1", "_blank", "noopener");
  });

  // ---------- Photos ----------
  // Redimensionne la photo (1600 px max) en JPEG, et en WebP plus léger si le navigateur sait le faire
  function resizeImage(file, max) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        const webp = canvas.toDataURL("image/webp", 0.78);
        resolve({ jpeg: canvas.toDataURL("image/jpeg", 0.75), webp: webp.startsWith("data:image/webp") ? webp : "" });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Format de photo non reconnu. Essayez une photo JPEG ou PNG.")); };
      img.src = url;
    });
  }

  function slug(text) {
    return String(text || "photo").normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "photo";
  }

  async function uploadPhoto(file, hint) {
    const { jpeg, webp } = await resizeImage(file, 1600);
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const path = `image/uploads/${stamp}-${slug(hint || file.name.replace(/\.[^.]+$/, ""))}.jpg`;
    await putFile(path, jpeg.split(",")[1], null, `Admin : ajout de la photo ${path}`);
    state.localImages[path] = jpeg;
    if (!webp) return { path };
    // Sans la version WebP, le site affiche simplement le JPEG
    const light = path.replace(/\.jpg$/, ".webp");
    try { await putFile(light, webp.split(",")[1], null, `Admin : version légère de ${path}`); } catch (e) { return { path }; }
    return { path, webp: light };
  }

  const imgSrc = (path) => state.localImages[path] || path;

  // ---------- Cadrage des photos ----------
  // Réglage enregistré avec la photo : cadrage = { x, y, zoom } (voir content.js).
  // Le fichier n'est pas modifié : on peut toujours revenir à la photo entière.
  const ZOOM_MAX = 3;
  const limit = (v, min, max) => Math.min(max, Math.max(min, v));
  const readFraming = (c) => Object.assign({ x: 50, y: 50, zoom: 1 }, c);
  function showFraming(img, c) {
    const { x, y, zoom } = readFraming(c);
    img.style.objectPosition = img.style.transformOrigin = `${x}% ${y}%`;
    img.style.transform = `scale(${zoom})`;
  }

  // Formes affichées sur le site (largeur / hauteur), pour cadrer sur le vrai résultat
  const SHAPES = {
    equipe: () => [["Sur le site", 4 / 4.4]],
    realisation: () => [["Sur le site", 4 / 5]],
    salon: (p) => {
      const shown = state.content.photosSalon.filter((x) => x.photo);
      const i = shown.indexOf(p);
      const desktop = i === 0 ? 503 / 494 : i === 3 && shown.length === 4 ? 1020 / 240 : 503 / 240;
      return [["Sur ordinateur", desktop], ["Sur téléphone", 354 / 230]];
    },
  };

  function openFraming(obj, key, shapes) {
    const c = readFraming(obj.cadrage);
    const frames = [];

    const slider = h("input", { type: "range", id: "crop-zoom", min: 1, max: ZOOM_MAX, step: 0.01 });
    const update = () => {
      frames.forEach(({ img }) => showFraming(img, c));
      slider.value = c.zoom;
      slider.setAttribute("aria-valuetext", `${Math.round(c.zoom * 100)} %`);
    };
    const setZoom = (z) => { c.zoom = limit(z, 1, ZOOM_MAX); update(); };
    slider.addEventListener("input", () => setZoom(Number(slider.value)));

    // Déplace la photo de dx, dy pixels dans un cadre
    function move({ box, img }, dx, dy) {
      if (!img.naturalWidth) return;
      const w = box.clientWidth, hgt = box.clientHeight;
      const scale = Math.max(w / img.naturalWidth, hgt / img.naturalHeight) * c.zoom;
      const extraX = img.naturalWidth * scale - w;
      const extraY = img.naturalHeight * scale - hgt;
      if (extraX > 1) c.x = limit(c.x - (dx / extraX) * 100, 0, 100);
      if (extraY > 1) c.y = limit(c.y - (dy / extraY) * 100, 0, 100);
      update();
    }

    function makeFrame([label, ratio]) {
      const img = h("img", { src: imgSrc(obj[key]), alt: "", draggable: "false" });
      const box = h("div", {
        class: "crop-frame", tabindex: "0", role: "group", style: `--ratio:${ratio}`,
        "aria-label": `${label} : déplacez la photo avec les flèches du clavier`,
      }, img);
      const frame = { box, img };
      const fingers = new Map();
      const spread = () => {
        const [a, b] = [...fingers.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
      };
      box.addEventListener("pointerdown", (e) => {
        if (e.button) return;
        box.setPointerCapture(e.pointerId);
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      });
      box.addEventListener("pointermove", (e) => {
        const last = fingers.get(e.pointerId);
        if (!last) return;
        const before = fingers.size === 2 ? spread() : 0;
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.size === 1) move(frame, e.clientX - last.x, e.clientY - last.y);
        else if (before) setZoom(c.zoom * (spread() / before));
      });
      ["pointerup", "pointercancel"].forEach((t) => box.addEventListener(t, (e) => fingers.delete(e.pointerId)));
      box.addEventListener("keydown", (e) => {
        const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
        if (!step) return;
        e.preventDefault();
        move(frame, ...step);
      });
      frames.push(frame);
      return h("div", { class: "crop-view" }, h("span", { class: "label" }, label), box);
    }

    const zoomBtn = (name, label, delta) =>
      h("button", { type: "button", class: "icon-btn", "aria-label": label, title: label, onclick: () => setZoom(c.zoom + delta) }, icon(name));
    const dialog = h("dialog", { class: "crop", "aria-labelledby": "crop-title" },
      h("h2", { id: "crop-title" }, "Ajuster la photo"),
      h("p", { class: "muted" }, "Faites glisser la photo pour la placer, puis réglez le zoom."),
      h("div", { class: "crop-views" }, shapes.map(makeFrame)),
      h("div", { class: "crop-zoom" },
        h("label", { for: "crop-zoom" }, "Zoom"),
        zoomBtn("fa-minus", "Réduire", -0.1), slider, zoomBtn("fa-plus", "Agrandir", 0.1)),
      h("div", { class: "crop-actions" },
        h("button", { type: "button", class: "btn btn-small btn-ghost", onclick: () => { Object.assign(c, readFraming()); update(); } },
          icon("fa-rotate-left"), " Réinitialiser"),
        h("button", { type: "button", class: "btn btn-small btn-ghost", onclick: () => dialog.close() }, "Annuler"),
        h("button", { type: "button", class: "btn btn-small", onclick: () => {
          const round = (v, p) => Math.round(v * p) / p;
          const next = { x: round(c.x, 10), y: round(c.y, 10), zoom: round(c.zoom, 100) };
          if (next.x === 50 && next.y === 50 && next.zoom === 1) delete obj.cadrage;
          else obj.cadrage = next;
          changed();
          dialog.close();
          render();
          if (isDirty()) toast("Cadrage enregistré. Pensez à cliquer sur « Publier ».", "ok");
        } }, icon("fa-check"), " Valider")));
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    update();
    dialog.showModal();
    frames[0].box.focus();
  }

  // Bloc « photo » : aperçu + boutons pour ajuster et changer
  function photoField(obj, key, hint, shape) {
    const img = obj[key] ? h("img", { src: imgSrc(obj[key]), alt: "" }) : null;
    if (img) showFraming(img, obj.cadrage);
    const preview = h("div", { class: "photo-preview" }, img || h("span", {}, icon("fa-image"), " Aucune photo"));
    const adjust = img && h("button", { type: "button", class: "btn btn-small", onclick: () => openFraming(obj, key, SHAPES[shape](obj)) },
      icon("fa-crop-simple"), " Ajuster");
    const input = h("input", { type: "file", accept: "image/*", hidden: true });
    const btn = h("button", { type: "button", class: "btn btn-small btn-ghost", onclick: () => input.click() },
      icon("fa-upload"), obj[key] ? " Changer la photo" : " Ajouter une photo");
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      btn.disabled = true;
      btn.textContent = "Envoi en cours…";
      try {
        const sent = await uploadPhoto(file, typeof hint === "function" ? hint() : hint);
        obj[key] = sent.path;
        delete obj.webp; // l'ancienne version WebP ne correspond plus à la nouvelle photo
        if (sent.webp) obj.webp = sent.webp;
        delete obj.cadrage;
        changed();
        toast("Photo envoyée. Pensez à cliquer sur « Publier ».", "ok");
      } catch (err) {
        toast(explain(err), "error");
      }
      render();
    });
    return h("div", { class: "photo-field" }, preview, adjust, btn, input);
  }

  // ---------- Champs ----------
  function field(label, obj, key, opts) {
    opts = opts || {};
    const id = `f-${Math.random().toString(36).slice(2, 9)}`;
    let input;
    if (opts.type === "textarea") {
      input = h("textarea", { id, rows: opts.rows || 3, placeholder: opts.placeholder || "" });
      input.value = obj[key] == null ? "" : obj[key];
    } else if (opts.type === "select") {
      input = h("select", { id }, opts.options.map(([v, l]) => h("option", { value: v }, l)));
      input.value = obj[key];
    } else {
      input = h("input", { id, type: opts.type || "text", value: obj[key] == null ? "" : obj[key], placeholder: opts.placeholder || "", step: opts.step, min: opts.min, max: opts.max });
    }
    input.addEventListener("input", () => {
      let v = input.value;
      if (opts.type === "number") v = v === "" ? 0 : Number(v);
      if (opts.parse) v = opts.parse(v);
      obj[key] = v;
      if (opts.onChange) opts.onChange(v);
      changed();
    });
    return h("div", { class: `field ${opts.wide ? "wide" : ""}` },
      h("label", { for: id }, label), input, opts.help ? h("small", {}, opts.help) : null);
  }

  // Liste éditable (ajouter, monter, descendre, supprimer)
  function listEditor(arr, renderItem, makeItem, addLabel, opts) {
    opts = opts || {};
    const wrap = h("div", { class: `list ${opts.grid ? "list-grid" : ""}` });
    arr.forEach((item, i) => {
      const tools = h("div", { class: "item-tools" },
        h("button", { type: "button", class: "icon-btn", title: "Monter", "aria-label": "Monter", disabled: i === 0,
          onclick: () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; changed(); render(); } }, icon("fa-arrow-up")),
        h("button", { type: "button", class: "icon-btn", title: "Descendre", "aria-label": "Descendre", disabled: i === arr.length - 1,
          onclick: () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; changed(); render(); } }, icon("fa-arrow-down")),
        h("button", { type: "button", class: "icon-btn danger", title: "Supprimer", "aria-label": "Supprimer",
          onclick: () => { if (confirm("Supprimer cet élément ?")) { arr.splice(i, 1); changed(); render(); } } }, icon("fa-trash")));
      wrap.append(h("div", { class: "item" }, renderItem(item, i), tools));
    });
    wrap.append(h("button", { type: "button", class: "btn btn-ghost add-btn", onclick: () => { arr.push(makeItem()); changed(); render(); } },
      icon("fa-plus"), " ", addLabel));
    return wrap;
  }

  const card = (title, intro, ...body) =>
    h("section", { class: "card" }, h("h2", {}, title), intro ? h("p", { class: "muted" }, intro) : null, ...body);

  // ---------- Onglets ----------
  const TABS = [
    { id: "accueil", label: "Tableau de bord", icon: "fa-gauge", render: renderDashboard },
    { id: "rendezvous", label: "Rendez-vous", icon: "fa-calendar-check", render: renderRendezVous },
    { id: "salon", label: "Infos du salon", icon: "fa-store", render: renderSalon },
    { id: "horaires", label: "Horaires", icon: "fa-clock", render: renderHoraires },
    { id: "prestations", label: "Tarifs", icon: "fa-tag", render: renderPrestations },
    { id: "equipe", label: "Équipe", icon: "fa-users", render: renderEquipe },
    { id: "galerie", label: "Galerie photos", icon: "fa-images", render: renderGalerie },
    { id: "textes", label: "Textes & atouts", icon: "fa-pen-nib", render: renderTextes },
    { id: "fichiers", label: "Fichiers avancés", icon: "fa-code", render: renderFichiers },
    { id: "comptes", label: "Comptes", icon: "fa-user-shield", render: renderComptes, show: () => state.user && state.user.role === "owner" },
    { id: "moncompte", label: "Mon compte", icon: "fa-user", render: renderMonCompte, show: () => !!state.user },
  ];
  const visibleTabs = () => TABS.filter((t) => !t.show || t.show());

  function renderTabs() {
    const nav = $("#tabs");
    nav.innerHTML = "";
    visibleTabs().forEach((t) => {
      nav.append(h("button", {
        type: "button", class: `tab ${state.tab === t.id ? "active" : ""}`, "aria-current": state.tab === t.id ? "page" : null,
        onclick: () => { state.tab = t.id; location.hash = t.id; renderTabs(); render(); },
      }, icon(t.icon), h("span", {}, t.label)));
    });
  }

  function render() {
    const tab = visibleTabs().find((t) => t.id === state.tab) || TABS[0];
    $("#panel-title").textContent = tab.label;
    const panel = $("#panel");
    const scroll = window.scrollY;
    panel.innerHTML = "";
    panel.append(tab.render());
    window.scrollTo(0, scroll);
    updateSaveState();
  }

  // --- Tableau de bord ---
  function renderDashboard() {
    const c = state.content;
    const frag = h("div", { class: "stack" });

    frag.append(card("Bandeau d'annonce",
      "Un message affiché en haut du site : fermeture exceptionnelle, congés, offre du moment…",
      h("label", { class: "switch" },
        h("input", { type: "checkbox", checked: c.annonce.active, onchange: (e) => { c.annonce.active = e.target.checked; changed(); } }),
        h("span", {}, "Afficher le bandeau sur le site")),
      field("Message", c.annonce, "texte", { type: "textarea", rows: 2, wide: true, placeholder: "Ex. : Fermeture exceptionnelle le 25 décembre." })));

    const shortcuts = h("div", { class: "shortcuts" },
      TABS.filter((t) => !t.show && !["accueil", "fichiers"].includes(t.id)).map((t) =>
        h("button", { type: "button", class: "shortcut", onclick: () => { state.tab = t.id; renderTabs(); render(); } },
          icon(t.icon), h("span", {}, t.label))));
    frag.append(card("Que voulez-vous modifier ?", null, shortcuts));

    const history = h("ul", { class: "history" }, h("li", { class: "muted" }, "Chargement…"));
    gh(`/commits?sha=${REPO.branch}&per_page=6`).then((commits) => {
      history.innerHTML = "";
      commits.forEach((cm) => {
        const d = new Date(cm.commit.author.date);
        history.append(h("li", {},
          h("span", { class: "when" }, d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) + " · " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })),
          h("span", {}, cm.commit.message.split("\n")[0])));
      });
    }).catch(() => { history.innerHTML = '<li class="muted">Historique indisponible.</li>'; });
    frag.append(card("Dernières modifications du site", "Après « Publier », le site se met à jour en une à deux minutes.", history));
    return frag;
  }

  // --- Rendez-vous ---
  // L'agenda est sur le serveur des rendez-vous (dossier worker-rdv/) : ses changements sont
  // immédiats. Seuls les réglages passent par content.json et le bouton « Publier ».
  const rdvApi = (path, opts) => api(path, opts, RDV_API);
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const addDays = (date, n) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
  const longDay = (date) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(date));
  const barberId = (m) => m.id || m.nom;
  const barberName = (id) => (state.content.equipe.find((m) => barberId(m) === id) || { nom: id }).nom;
  const agenda = { date: null, timer: 0 };

  function renderRendezVous() {
    const c = state.content;
    const several = c.equipe.length > 1;
    const box = h("div", { class: "stack" });

    const settings = card("Réglages", "Ces réglages sont pris en compte après « Publier ».",
      h("label", { class: "switch" },
        h("input", { type: "checkbox", checked: c.rendezvous.actif, onchange: (e) => {
          if (e.target.checked && !confirm("Les boutons « Réserver » du site mèneront à la réservation du site au lieu de Salonkee. Pour éviter les doubles rendez-vous, fermez la réservation sur Salonkee et recopiez ici les rendez-vous déjà pris. Activer ?")) e.target.checked = false;
          c.rendezvous.actif = e.target.checked;
          changed();
        } }),
        h("span", {}, "Réserver sur le site au lieu de Salonkee")),
      h("div", { class: "grid" },
        field("Délai minimum avant un rendez-vous (minutes)", c.rendezvous, "delaiMinutes", { type: "number", min: 0, step: 15, help: "60 : à 14h, le premier créneau proposé est 15h." }),
        field("Réservation possible jusqu'à (jours)", c.rendezvous, "joursMax", { type: "number", min: 1, max: 180, help: "Les horaires et la durée des prestations se règlent dans « Horaires » et « Tarifs »." })));

    if (!state.session) {
      box.append(card("Agenda", "Pour voir les rendez-vous, connectez-vous avec votre identifiant et votre mot de passe plutôt qu'avec la clé GitHub."), settings);
      return box;
    }
    agenda.date = agenda.date || today();

    // Agenda du jour
    const dateInput = h("input", { type: "date", "aria-label": "Jour affiché", onchange: () => { if (dateInput.value) go(dateInput.value); } });
    const dayTitle = h("h2", { class: "agenda-day" });
    const dayList = h("ul", { class: "agenda" });
    const recentList = h("ul", { class: "agenda" });
    const absenceList = h("ul", { class: "agenda" });
    const empty = (text) => h("li", { class: "muted" }, text);

    const cancel = async (r) => {
      if (!confirm(`Annuler le rendez-vous de ${r.nom}, ${longDay(r.date)} à ${r.debut} ? Le client n'est pas prévenu automatiquement : pensez à l'appeler.`)) return;
      try { await rdvApi(`/admin/rdv/${r.id}`, { method: "DELETE" }); toast("Rendez-vous annulé.", "ok"); load(); }
      catch (err) { toast(err.message, "error"); }
    };
    const row = (r, withDate) => h("li", { class: r.annule ? "cancelled" : "" },
      h("span", { class: "agenda-time" }, withDate ? h("small", {}, longDay(r.date)) : null, `${r.debut} – ${r.fin}`),
      h("div", { class: "who" },
        h("strong", {}, r.nom),
        h("span", {}, [r.prestation, several ? barberName(r.barbier) : "", r.source === "salon" ? "noté par le salon" : ""].filter(Boolean).join(" · ")),
        r.note ? h("span", {}, `« ${r.note} »`) : null),
      r.annule ? h("span", { class: "badge" }, r.annule === "client" ? "Annulé par le client" : "Annulé par le salon") : [
        r.tel ? h("a", { class: "btn btn-ghost btn-small", href: `tel:${r.tel}` }, icon("fa-phone"), ` ${r.tel.replace(/^\+33(\d)/, "0$1").replace(/(\d\d)(?=\d)/g, "$1 ")}`) : null,
        h("button", { type: "button", class: "icon-btn danger", title: "Annuler", "aria-label": `Annuler le rendez-vous de ${r.nom}`, onclick: () => cancel(r) }, icon("fa-xmark")),
      ]);

    async function load() {
      const date = agenda.date;
      dateInput.value = date;
      dayTitle.textContent = longDay(date);
      try {
        const data = await rdvApi(`/admin/rdv?du=${date}`);
        if (date !== agenda.date) return;
        dayList.replaceChildren(...(data.rdv.length ? data.rdv.map((r) => row(r)) : [empty("Aucun rendez-vous ce jour-là.")]));
        recentList.replaceChildren(...(data.recents.length ? data.recents.map((r) => row(r, true)) : [empty("Aucune réservation en ligne à venir.")]));
        absenceList.replaceChildren(...(data.absences.length ? data.absences.map((a) => h("li", {},
          h("div", { class: "who" },
            h("strong", {}, a.du === a.au ? longDay(a.du) : `Du ${longDay(a.du)} au ${longDay(a.au)}`),
            h("span", {}, [a.fin === "24:00" ? "Toute la journée" : `De ${a.debut} à ${a.fin}`, a.barbier ? barberName(a.barbier) : several ? "Tout le salon" : "", a.motif].filter(Boolean).join(" · "))),
          h("button", { type: "button", class: "icon-btn danger", title: "Supprimer", "aria-label": "Supprimer cette absence", onclick: async () => {
            if (!confirm("Supprimer cette absence ? Les créneaux seront de nouveau proposés.")) return;
            try { await rdvApi(`/admin/absences/${a.id}`, { method: "DELETE" }); load(); } catch (err) { toast(err.message, "error"); }
          } }, icon("fa-trash")))) : [empty("Aucune absence prévue.")]));
      } catch (err) {
        dayList.replaceChildren(h("li", { class: "error" }, err.message));
      }
    }
    const go = (date) => { agenda.date = date; load(); };
    // Relit l'agenda chaque minute tant que l'onglet est affiché
    clearInterval(agenda.timer);
    agenda.timer = setInterval(() => {
      if (!box.isConnected) clearInterval(agenda.timer);
      else if (!document.hidden) load();
    }, 60000);

    const send = (form, path, data, done) => form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      try { done(await rdvApi(path, { body: data })); } catch (err) { toast(err.message, "error"); }
      btn.disabled = false;
    });
    // Champs hors content.json : ils ne doivent pas proposer de « Publier »
    const barbers = (obj, all) => (several ? field("Barbier", obj, "barbier", { type: "select", options: [["", all], ...c.equipe.map((m) => [barberId(m), m.nom])] }) : null);

    const r = { date: agenda.date, heure: "", prestation: c.prestations[0] ? c.prestations[0].nom : "", barbier: "", nom: "", telephone: "", note: "" };
    const addForm = h("form", { class: "form-row" },
      field("Jour", r, "date", { type: "date", min: today() }),
      field("Heure", r, "heure", { type: "time", step: 300 }),
      field("Prestation", r, "prestation", { type: "select", options: c.prestations.map((p) => [p.nom, `${p.nom} (${p.duree || 30} min)`]) }),
      barbers(r, "Le premier libre"),
      field("Nom du client", r, "nom"),
      field("Téléphone (facultatif)", r, "telephone", { type: "tel" }),
      field("Note (facultatif)", r, "note"),
      h("button", { type: "submit", class: "btn" }, icon("fa-plus"), " Ajouter le rendez-vous"));
    send(addForm, "/admin/rdv", r, (added) => { toast("Rendez-vous ajouté.", "ok"); agenda.date = added.date; render(); });

    const a = { du: agenda.date, au: "", debut: "", fin: "", barbier: "", motif: "" };
    const absForm = h("form", { class: "form-row" },
      field("Du", a, "du", { type: "date", min: today() }),
      field("Au (inclus)", a, "au", { type: "date", min: today(), help: "Vide : un seul jour." }),
      field("De (heure)", a, "debut", { type: "time", help: "Vide : toute la journée." }),
      field("À (heure)", a, "fin", { type: "time" }),
      barbers(a, "Tout le salon"),
      field("Motif (facultatif)", a, "motif", { placeholder: "Congés, pause déjeuner…" }),
      h("button", { type: "submit", class: "btn" }, icon("fa-ban"), " Bloquer ces heures"));
    send(absForm, "/admin/absences", a, (res) => {
      if (res.conflits) toast(`Absence enregistrée. Attention : ${res.conflits} rendez-vous déjà pris pendant cette absence, à déplacer ou annuler.`, "error");
      else toast("Absence enregistrée.", "ok");
      render();
    });

    box.append(
      h("section", { class: "card" },
        h("div", { class: "agenda-bar" }, dayTitle,
          h("button", { type: "button", class: "icon-btn", title: "Jour précédent", "aria-label": "Jour précédent", onclick: () => go(addDays(agenda.date, -1)) }, icon("fa-chevron-left")),
          h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: () => go(today()) }, "Aujourd'hui"),
          h("button", { type: "button", class: "icon-btn", title: "Jour suivant", "aria-label": "Jour suivant", onclick: () => go(addDays(agenda.date, 1)) }, icon("fa-chevron-right")),
          dateInput),
        dayList),
      card("Dernières réservations en ligne", "Les plus récentes d'abord. La page se met à jour toute seule chaque minute.", recentList),
      card("Ajouter un rendez-vous", "Pour un client qui appelle ou qui passe au salon. Le créneau n'est plus proposé en ligne.", addForm),
      card("Absences et pauses", "Congés, jour férié, pause déjeuner : ces heures ne sont plus proposées. Sur plusieurs jours, les heures s'appliquent à chaque jour.", absenceList, absForm),
      settings);
    load();
    return box;
  }

  // --- Infos du salon ---
  function renderSalon() {
    const s = state.content.salon;
    const a = state.content.avis;
    return h("div", { class: "stack" },
      card("Coordonnées", "Elles sont reprises partout sur la page d'accueil (haut de page, contact, pied de page) et pour Google.",
        h("div", { class: "grid" },
          field("Nom du salon", s, "nom"),
          field("Téléphone", s, "telephone", { placeholder: "09 82 33 27 02" }),
          field("E-mail", s, "email", { type: "email" }),
          field("Adresse", s, "adresse"),
          field("Code postal", s, "codePostal"),
          field("Ville", s, "ville"),
          field("Lien de réservation (Salonkee)", s, "lienReservation", { type: "url", wide: true }))),
      card("Avis Google", "Mettez à jour la note et le nombre d'avis affichés sur le site.",
        h("div", { class: "grid" },
          field("Note sur 5", a, "note", { type: "number", step: "0.1", min: "0", max: "5" }),
          field("Nombre d'avis", a, "nombre", { type: "number", step: "1", min: "0" }),
          field("Texte de la section avis", a, "texte", { type: "textarea", wide: true }))));
  }

  // --- Horaires ---
  function renderHoraires() {
    const rows = state.content.horaires.map((d) => {
      const times = h("div", { class: "times" },
        h("input", { type: "time", value: d.ouverture, "aria-label": `${d.jour} : ouverture`, disabled: d.ferme,
          oninput: (e) => { d.ouverture = e.target.value; changed(); } }),
        h("span", {}, "à"),
        h("input", { type: "time", value: d.fermeture, "aria-label": `${d.jour} : fermeture`, disabled: d.ferme,
          oninput: (e) => { d.fermeture = e.target.value; changed(); } }));
      return h("div", { class: `day-row ${d.ferme ? "closed" : ""}` },
        h("strong", {}, d.jour),
        h("label", { class: "check" },
          h("input", { type: "checkbox", checked: d.ferme, onchange: (e) => { d.ferme = e.target.checked; changed(); render(); } }),
          " Fermé"),
        times);
    });
    return card("Horaires d'ouverture",
      "Le badge « Ouvert / Fermé » du site et la ligne du jour s'adaptent automatiquement. Pour un jour de fermeture exceptionnel, utilisez plutôt le bandeau d'annonce (Tableau de bord).",
      h("div", { class: "days" }, rows));
  }

  // --- Tarifs ---
  function renderPrestations() {
    return card("Prestations et tarifs", "L'ordre ici est celui affiché sur le site. La durée sert à la prise de rendez-vous en ligne.",
      listEditor(state.content.prestations,
        (p) => h("div", { class: "grid grid-price" },
          field("Prestation", p, "nom"),
          field("Prix", p, "prix", { placeholder: "15€" }),
          field("Durée (min)", p, "duree", { type: "number", min: 5, max: 480, step: 5 })),
        () => ({ nom: "Nouvelle prestation", prix: "15€", duree: 30 }),
        "Ajouter une prestation"));
  }

  // --- Équipe ---
  function renderEquipe() {
    return card("L'équipe", "Ajoutez chaque barbier avec sa photo (format carré ou portrait de préférence).",
      listEditor(state.content.equipe,
        (m) => h("div", { class: "member-edit" },
          photoField(m, "photo", () => m.nom, "equipe"),
          h("div", { class: "grid" },
            field("Prénom", m, "nom"),
            field("Rôle", m, "role", { placeholder: "Barbier" }),
            field("Phrase de présentation", m, "description", { wide: true }),
            field("Spécialités (séparées par des virgules)", { v: (m.specialites || []).join(", ") }, "v",
              { wide: true, onChange: (v) => { m.specialites = v.split(",").map((x) => x.trim()).filter(Boolean); } }))),
        () => ({ id: `b${Date.now().toString(36)}`, nom: "Prénom", role: "Barbier", description: "", photo: "", specialites: [] }),
        "Ajouter un membre"));
  }

  // --- Galerie ---
  function renderGalerie() {
    const c = state.content;
    return h("div", { class: "stack" },
      card("Nos réalisations", "Photos de coupes et de barbes. Format portrait de préférence. Tant qu'il n'y en a aucune, le site affiche « Photo à venir ».",
        listEditor(c.realisations,
          (r) => h("div", { class: "member-edit" },
            photoField(r, "photo", () => r.legende || "coupe", "realisation"),
            h("div", { class: "grid" },
              field("Légende (affichée sur la photo)", r, "legende", { placeholder: "Dégradé à blanc", wide: true }),
              field("Description pour Google et les malvoyants", r, "alt", { placeholder: "Dégradé à blanc avec contour net, réalisé au salon", wide: true }))),
          () => ({ photo: "", legende: "", alt: "" }),
          "Ajouter une réalisation", { grid: true })),
      card("Le salon en images", "Photos de l'intérieur et de la devanture.",
        listEditor(c.photosSalon,
          (p) => h("div", { class: "member-edit" },
            photoField(p, "photo", "salon", "salon"),
            h("div", { class: "grid" },
              field("Description de la photo", p, "alt", { wide: true }))),
          () => ({ photo: "", alt: "" }),
          "Ajouter une photo du salon", { grid: true })));
  }

  // --- Textes & atouts ---
  function renderTextes() {
    const s = state.content.salon;
    return h("div", { class: "stack" },
      card("Haut de page", null,
        h("div", { class: "grid" },
          field("Petite phrase au-dessus du titre", s, "accroche", { wide: true }),
          field("Texte de présentation", s, "slogan", { type: "textarea", wide: true }),
          field("Texte du pied de page", s, "piedDePage", { type: "textarea", wide: true }))),
      card("« Pourquoi nous choisir ? »", "Les atouts du salon, avec une icône chacun.",
        listEditor(state.content.atouts,
          (a) => h("div", { class: "grid" },
            field("Icône", a, "icone", { type: "select", options: ICONS }),
            field("Titre", a, "titre"),
            field("Texte", a, "texte", { type: "textarea", rows: 2, wide: true })),
          () => ({ icone: "fa-star", titre: "Nouvel atout", texte: "" }),
          "Ajouter un atout")));
  }

  // --- Fichiers avancés ---
  const EDITABLE = /\.(html|css|js|json|txt|xml|svg|md)$|^CNAME$/i;
  const files = { list: null, path: "", text: "", sha: null, crlf: false };

  function renderFichiers() {
    const box = h("div", { class: "stack" });
    const select = h("select", { "aria-label": "Fichier à modifier" }, h("option", { value: "" }, "Choisir un fichier…"));
    const editor = h("textarea", { class: "code", spellcheck: "false", rows: 24, disabled: !files.path });
    editor.value = files.text;
    const save = h("button", { type: "button", class: "btn", disabled: !files.path }, icon("fa-floppy-disk"), " Enregistrer ce fichier");

    const fill = () => {
      files.list.forEach((p) => select.append(h("option", { value: p }, p)));
      select.value = files.path;
    };
    if (files.list) fill();
    else gh(`/git/trees/${REPO.branch}?recursive=1`).then((tree) => {
      files.list = tree.tree.filter((t) => t.type === "blob" && EDITABLE.test(t.path.split("/").pop())).map((t) => t.path);
      fill();
    }).catch((err) => toast(explain(err), "error"));

    select.addEventListener("change", async () => {
      if (!select.value) return;
      editor.disabled = true;
      editor.value = "Chargement…";
      try {
        const f = await getFile(select.value);
        files.path = select.value;
        files.crlf = f.text.includes("\r\n");
        files.text = f.text.replace(/\r\n/g, "\n");
        files.sha = f.sha;
        editor.value = files.text;
        editor.disabled = false;
        save.disabled = false;
      } catch (err) {
        toast(explain(err), "error");
      }
    });
    editor.addEventListener("input", () => { files.text = editor.value; });

    save.addEventListener("click", async () => {
      if (files.path === "content.json") {
        try { JSON.parse(files.text); } catch (e) { toast("Ce JSON contient une erreur : " + e.message, "error"); return; }
      }
      if (!confirm(`Enregistrer ${files.path} directement sur le site ?`)) return;
      save.disabled = true;
      try {
        const text = files.crlf ? files.text.replace(/\n/g, "\r\n") : files.text;
        files.sha = await putFile(files.path, utf8ToB64(text), files.sha, `Admin : modification de ${files.path}`);
        toast("Fichier enregistré. Le site sera à jour d'ici une à deux minutes.", "ok");
        if (files.path === "content.json") await loadContent();
      } catch (err) {
        toast(explain(err), "error");
      }
      save.disabled = false;
    });

    box.append(card("Modifier n'importe quel fichier du site",
      "Pour les pages qui n'ont pas d'onglet dédié (mentions légales, confidentialité, jeux…) ou le code. Attention : une erreur ici peut casser l'affichage. GitHub garde l'historique, chaque version peut être restaurée.",
      h("div", { class: "file-bar" }, select, save), editor));
    return box;
  }

  // --- Comptes (propriétaire) ---
  function renderComptes() {
    const box = h("div", { class: "stack" });
    const list = h("ul", { class: "accounts" }, h("li", { class: "muted" }, "Chargement…"));

    const load = () => api("/accounts").then((r) => {
      list.innerHTML = "";
      r.accounts.forEach((a) => {
        const me = a.login === state.user.login;
        list.append(h("li", {},
          h("div", { class: "who" },
            h("strong", {}, a.name ? `${a.name} (${a.login})` : a.login),
            h("span", {}, a.email)),
          h("span", { class: "badge" }, a.role === "owner" ? "Propriétaire" : "Administrateur"),
          me ? h("span", { class: "muted" }, "Vous") : [
            h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: async (e) => {
              const b = e.currentTarget;
              b.disabled = true;
              try { await api(`/accounts/${encodeURIComponent(a.login)}/invite`, { body: {} }); toast(`E-mail renvoyé à ${a.email}.`, "ok"); }
              catch (err) { toast(err.message, "error"); }
              b.disabled = false;
            } }, icon("fa-envelope"), " Renvoyer l'e-mail"),
            h("button", { type: "button", class: "icon-btn danger", title: "Supprimer ce compte", "aria-label": `Supprimer le compte ${a.login}`, onclick: async () => {
              if (!confirm(`Supprimer le compte « ${a.login} » ? Cette personne ne pourra plus se connecter.`)) return;
              try { await api(`/accounts/${encodeURIComponent(a.login)}`, { method: "DELETE" }); toast("Compte supprimé.", "ok"); load(); }
              catch (err) { toast(err.message, "error"); }
            } }, icon("fa-trash")),
          ]));
      });
    }).catch((err) => { list.innerHTML = ""; list.append(h("li", { class: "error" }, explain(err))); });
    load();

    const f = { name: "", login: "", email: "", role: "admin" };
    const add = h("button", { type: "submit", class: "btn" }, icon("fa-user-plus"), " Ajouter et envoyer l'invitation");
    const form = h("form", { class: "form-row" },
      field("Prénom ou nom (facultatif)", f, "name", { placeholder: "Ex. : Moise" }),
      field("Identifiant", f, "login", { placeholder: "Ex. : moise", help: "Minuscules, chiffres, point ou tiret." }),
      field("E-mail", f, "email", { type: "email", placeholder: "prenom@exemple.fr" }),
      field("Rôle", f, "role", { type: "select", options: [["admin", "Administrateur (modifie le site)"], ["owner", "Propriétaire (gère aussi les comptes)"]] }),
      add);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      add.disabled = true;
      try {
        await api("/accounts", { body: f });
        toast(`Compte créé. ${f.email} va recevoir un e-mail pour choisir son mot de passe.`, "ok");
        render();
      } catch (err) {
        toast(err.message, "error");
        add.disabled = false;
      }
    });

    box.append(
      card("Personnes qui peuvent modifier le site",
        "Chaque personne a son identifiant et son propre mot de passe. Supprimer un compte coupe son accès immédiatement.", list),
      card("Ajouter une personne",
        "La personne reçoit un e-mail avec un lien pour choisir son mot de passe, puis se connecte avec son identifiant ou son e-mail.", form));
    return box;
  }

  // --- Mon compte ---
  function renderMonCompte() {
    const u = state.user;
    const box = h("div", { class: "stack" });
    const p = { current: "", next: "", confirm: "" };
    const btn = h("button", { type: "submit", class: "btn" }, icon("fa-key"), " Changer mon mot de passe");
    const form = h("form", { class: "form-row" },
      field("Mot de passe actuel", p, "current", { type: "password" }),
      field("Nouveau mot de passe", p, "next", { type: "password", help: "8 caractères minimum." }),
      field("Confirmer le nouveau", p, "confirm", { type: "password" }),
      btn);
    form.querySelectorAll("input").forEach((i, n) => i.setAttribute("autocomplete", n ? "new-password" : "current-password"));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (p.next.length < 8) { toast("Le nouveau mot de passe doit faire au moins 8 caractères.", "error"); return; }
      if (p.next !== p.confirm) { toast("Les deux nouveaux mots de passe ne sont pas identiques.", "error"); return; }
      btn.disabled = true;
      try {
        await api("/auth/password", { body: { current_password: p.current, new_password: p.next } });
        toast("Mot de passe changé.", "ok");
        render();
      } catch (err) {
        toast(err.message, "error");
        btn.disabled = false;
      }
    });
    box.append(
      card("Mon compte", null,
        h("ul", { class: "accounts" }, h("li", {},
          h("div", { class: "who" }, h("strong", {}, u.name ? `${u.name} (${u.login})` : u.login), h("span", {}, u.email)),
          h("span", { class: "badge" }, u.role === "owner" ? "Propriétaire" : "Administrateur")))),
      card("Changer mon mot de passe", "Mot de passe oublié ? Déconnectez-vous puis utilisez « Mot de passe oublié » sur la page de connexion.", form));
    return box;
  }

  // ---------- Démarrage ----------
  const initial = location.hash.slice(1);
  if (TABS.some((t) => t.id === initial)) state.tab = initial;

  let savedSession = null;
  try { savedSession = JSON.parse(localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY) || "null"); } catch (e) { /* vide */ }
  const saved = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
  if (AUTH_API && savedSession && savedSession.session) {
    connectSession(savedSession.session, savedSession.user).catch((err) => {
      clearAuth();
      showLogin(explain(err));
    });
  } else if (saved) {
    connect(saved, !!localStorage.getItem(TOKEN_KEY)).catch((err) => {
      clearAuth();
      showLogin(explain(err));
    });
  } else {
    showLogin();
  }
})();
