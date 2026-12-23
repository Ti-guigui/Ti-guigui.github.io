/* =========================================================
   ÉCHECS ET DAMES EN 3D
   Un seul plateau pour les deux jeux. Les règles et l'ordinateur sont
   dans jeux-moteurs.js, les pièces (modélisées dans Blender avec
   outils/jeux3d.py) dans image/jeux/pieces.glb. three.js n'est chargé
   qu'à la première ouverture d'un des deux jeux.
   ========================================================= */
const PLATEAU3D = (function () {
  const COUL = {
    1: { camp: "#efe3c8", poils: "#c9ae86", acier: "#d5d9de" },
    "-1": { camp: "#1d1d23", poils: "#3b261a", acier: "#8b929c" }
  };
  let charge = null;

  function charger() {
    if (!charge) {
      charge = import("./vendor/three-jeux.min.js").then(async T => {
        const glb = await new T.GLTFLoader().loadAsync("image/jeux/pieces.glb");
        const modeles = {};
        [1, -1].forEach(camp => {
          const cache = {};
          modeles[camp] = {};
          glb.scene.children.forEach(src => {
            const o = src.clone(true);
            o.position.set(0, 0, 0);
            o.traverse(m => {
              if (!m.isMesh) return;
              const nom = m.material.name;
              if (!cache[nom]) {
                cache[nom] = m.material.clone();
                if (COUL[camp][nom]) cache[nom].color.set(COUL[camp][nom]);
              }
              m.material = cache[nom];
              m.castShadow = m.receiveShadow = true;
            });
            modeles[camp][src.name] = o;
          });
        });
        return { T, modeles };
      });
      charge.catch(() => { charge = null; }); // une coupure réseau ne condamne pas le jeu
    }
    return charge;
  }

  /* cfg : { hote, n, haut, coordonnees, rc(case), sq(r, c), pente(), clic(cases) } */
  async function creer(cfg) {
    const { T, modeles } = await charger();
    const { hote, n } = cfg;
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const canvas = renderer.domElement;
    hote.prepend(canvas);

    const scene = new T.Scene();
    const pmrem = new T.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new T.RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.55;
    const soleil = new T.DirectionalLight("#fff0d6", 2.4);
    soleil.position.set(-n * 0.5, n * 1.1, n * 0.45);
    soleil.castShadow = true;
    soleil.shadow.mapSize.set(2048, 2048);
    soleil.shadow.radius = 5;
    soleil.shadow.normalBias = 0.03;
    Object.assign(soleil.shadow.camera, { left: -n * 0.75, right: n * 0.75, top: n * 0.75, bottom: -n * 0.75, far: n * 3 });
    scene.add(soleil);

    const pos = s => { const [r, c] = cfg.rc(s); return [c - (n - 1) / 2, (n - 1) / 2 - r]; };

    /* --- Plateau --- */
    const mat = (color, roughness, metalness) => new T.MeshStandardMaterial({ color, roughness, metalness: metalness || 0 });
    const clair = mat("#d9c7a0", 0.38), fonce = mat("#5a331d", 0.34);
    const geoCase = new T.BoxGeometry(0.985, 0.12, 0.985);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const m = new T.Mesh(geoCase, (r + c) % 2 ? clair : fonce);
      m.position.set(c - (n - 1) / 2, -0.06, (n - 1) / 2 - r);
      m.receiveShadow = true;
      scene.add(m);
    }
    const cadre = (l, h, y, m) => { const x = new T.Mesh(new T.BoxGeometry(l, h, l), m); x.position.y = y; scene.add(x); };
    cadre(n + 0.9, 0.26, -0.16, mat("#141416", 0.25));
    cadre(n + 0.12, 0.05, -0.05, mat("#d9a93a", 0.25, 1));
    cadre(n + 1, 0.07, -0.3, mat("#d9a93a", 0.25, 1));
    if (cfg.coordonnees) {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 1024;
      const g = cv.getContext("2d");
      const u = 1024 / (n + 0.9);
      g.fillStyle = "#d9b95a";
      g.font = `600 ${u * 0.27}px Poppins, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (let i = 0; i < n; i++) {
        const p = (i + 0.95) * u;
        [0.23, n + 0.67].forEach(b => { g.fillText("ABCDEFGH"[i], p, b * u); g.fillText(n - i, b * u, p); });
      }
      const tx = new T.CanvasTexture(cv);
      tx.colorSpace = T.SRGBColorSpace;
      tx.anisotropy = 8;
      const pl = new T.Mesh(new T.PlaneGeometry(n + 0.9, n + 0.9), new T.MeshBasicMaterial({ map: tx, transparent: true }));
      pl.rotation.x = -Math.PI / 2;
      pl.position.y = -0.028;
      scene.add(pl);
    }

    /* --- Repères posés sur les cases --- */
    const reperes = new T.Group();
    scene.add(reperes);
    const plat = geo => geo.rotateX(-Math.PI / 2);
    const GEO = {
      point: plat(new T.CircleGeometry(0.15, 24)),
      anneau: plat(new T.RingGeometry(0.39, 0.47, 40)),
      case: plat(new T.PlaneGeometry(0.98, 0.98)),
      curseur: plat(new T.RingGeometry(0.6, 0.68, 4, 1, Math.PI / 4))
    };
    const TYPES = {
      dernier: ["case", "#d4af37", 0.32], choisi: ["case", "#f2cf5b", 0.62], echec: ["case", "#e02b2b", 0.65],
      coup: ["point", "#37b36b", 0.95], prise: ["anneau", "#ff5a4d", 0.95], possible: ["anneau", "#f2cf5b", 0.8], curseur: ["curseur", "#ffffff", 0.9]
    };
    const matRep = {};
    Object.keys(TYPES).forEach(k => {
      matRep[k] = new T.MeshBasicMaterial({ color: TYPES[k][1], transparent: true, opacity: TYPES[k][2], depthWrite: false, toneMapped: false });
    });
    function marquer(liste) {
      reperes.clear();
      liste.forEach(([type, s], i) => {
        const m = new T.Mesh(GEO[TYPES[type][0]], matRep[type]);
        const [x, z] = pos(s);
        m.position.set(x, 0.006 + i * 0.0004, z);
        m.renderOrder = i + 1;
        reperes.add(m);
      });
      dessiner();
    }

    /* --- Caméra --- */
    const cam = new T.PerspectiveCamera(32, 1, 0.1, 200);
    const ctl = new T.OrbitControls(cam, canvas);
    ctl.enablePan = false;
    ctl.maxPolarAngle = 1.35;
    ctl.target.set(0, 0, 0);
    ctl.addEventListener("change", dessiner);
    // Au doigt, le plateau laisse défiler la page : la vue se change avec les boutons
    if (window.matchMedia("(pointer: coarse)").matches) { ctl.enabled = false; canvas.style.touchAction = "pan-y"; }
    const vue = { az: 0, pol: cfg.pente() };
    const v3 = new T.Vector3();
    function cadrer() {
      const d = [Math.sin(vue.pol) * Math.sin(vue.az), Math.cos(vue.pol), Math.sin(vue.pol) * Math.cos(vue.az)];
      const b = (n + 1) / 2;
      let bas = n * 0.5, haut = n * 8;
      for (let i = 0; i < 18; i++) {
        const k = (bas + haut) / 2;
        cam.position.set(d[0] * k, d[1] * k, d[2] * k);
        cam.lookAt(0, 0, 0);
        cam.updateMatrixWorld();
        const ok = [-b, b].every(x => [-b, b].every(z => [-0.3, cfg.haut].every(y => {
          v3.set(y > 0 ? x * 0.88 : x, y, y > 0 ? z * 0.88 : z).project(cam);
          return Math.abs(v3.x) < 0.98 && Math.abs(v3.y) < 0.98 && v3.z < 1;
        })));
        if (ok) haut = k; else bas = k;
      }
      cam.position.set(d[0] * haut, d[1] * haut, d[2] * haut);
      ctl.minDistance = haut * 0.55;
      ctl.maxDistance = haut * 1.25;
      ctl.update();
      dessiner();
    }
    function taille() {
      const w = hote.clientWidth, h = hote.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      cadrer();
    }
    new ResizeObserver(taille).observe(hote);

    /* --- Dessin à la demande : rien ne tourne quand rien ne bouge --- */
    const anims = new Set();
    let raf = 0;
    function dessiner() { if (!raf) raf = requestAnimationFrame(image); }
    function image(t) {
      raf = 0;
      anims.forEach(a => {
        if (a.t0 === undefined) a.t0 = t;
        const k = Math.min((t - a.t0) / a.ms, 1);
        a.fn(k);
        if (k === 1) { anims.delete(a); a.fin(); }
      });
      renderer.render(scene, cam);
      if (anims.size) dessiner();
    }
    const calme = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animer = (ms, fn) => new Promise(fin => { anims.add({ ms: calme ? 1 : ms, fn, fin }); dessiner(); });
    const doux = k => k * k * (3 - 2 * k);

    /* --- Pièces --- */
    const pieces = new T.Group();
    scene.add(pieces);
    let parCase = {};
    function ajouter(s, nom, camp) {
      const o = modeles[camp][nom].clone(true);
      const [x, z] = pos(s);
      o.position.set(x, 0, z);
      o.rotation.y = vue.az;
      o.userData.s = s;
      pieces.add(o);
      parCase[s] = o;
      return o;
    }
    function poser(liste) {
      pieces.clear();
      parCase = {};
      liste.forEach(p => ajouter(p.s, p.nom, p.camp));
      dessiner();
    }
    async function deplacer(de, chemin, saut) {
      const o = parCase[de];
      delete parCase[de];
      for (const s of chemin) {
        const x0 = o.position.x, z0 = o.position.z;
        const [x1, z1] = pos(s);
        const d = Math.hypot(x1 - x0, z1 - z0);
        await animer(220 + Math.min(d, 6) * 45, k => {
          const e = doux(k);
          o.position.set(x0 + (x1 - x0) * e, Math.sin(Math.PI * k) * saut, z0 + (z1 - z0) * e);
        });
      }
      const s = chemin[chemin.length - 1];
      o.userData.s = s;
      parCase[s] = o;
    }
    function retirer(s) {
      const o = parCase[s];
      if (!o) return Promise.resolve();
      delete parCase[s];
      return animer(260, k => { o.scale.setScalar(1 - k * 0.999); o.position.y = k * 0.9; }).then(() => pieces.remove(o));
    }
    function remplacer(s, nom, camp) {
      pieces.remove(parCase[s]);
      const o = ajouter(s, nom, camp);
      return animer(320, k => { o.scale.setScalar(0.4 + 0.6 * doux(k)); });
    }
    function tourner(az, pol) {
      const a0 = vue.az, p0 = vue.pol;
      return animer(700, k => {
        vue.az = a0 + (az - a0) * doux(k);
        vue.pol = p0 + (pol - p0) * doux(k);
        pieces.children.forEach(o => { o.rotation.y = vue.az; });
        cadrer();
      });
    }

    /* --- Clic : la pièce visée d'abord, sinon la case dessous --- */
    const rayon = new T.Raycaster();
    let appui = null;
    canvas.addEventListener("pointerdown", e => { appui = [e.clientX, e.clientY]; });
    canvas.addEventListener("pointerup", e => {
      if (!appui || Math.hypot(e.clientX - appui[0], e.clientY - appui[1]) > 9) return; // glissement = rotation
      const b = canvas.getBoundingClientRect();
      rayon.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam);
      const cases = [];
      const h = rayon.intersectObjects(pieces.children, true)[0];
      if (h) { let o = h.object; while (o.parent !== pieces) o = o.parent; cases.push(o.userData.s); }
      const { origin, direction } = rayon.ray;
      const k = -origin.y / direction.y;
      const c = Math.round(origin.x + direction.x * k + (n - 1) / 2);
      const r = Math.round((n - 1) / 2 - origin.z - direction.z * k);
      if (r >= 0 && r < n && c >= 0 && c < n) cases.push(cfg.sq(r, c));
      cfg.clic(cases);
    });

    taille();
    return { poser, marquer, deplacer, retirer, remplacer, tourner, vue, canvas };
  }
  return { creer };
})();

/* ---------------- Réflexion de l'ordinateur, hors de l'écran ---------------- */
const REFLEXION = (function () {
  let w = null;
  let id = 0;
  const attente = {};
  const direct = d => MOTEURS.choisir(d.jeu, d.etat, d.niveau);
  return function (jeu, etat, niveau) {
    const d = { id: ++id, jeu, etat, niveau };
    return new Promise(ok => {
      try {
        if (!w) {
          w = new Worker("jeux-moteurs.js");
          w.onmessage = m => { attente[m.data.id].ok(m.data.coup); delete attente[m.data.id]; };
          w.onerror = () => {
            w = null;
            Object.keys(attente).forEach(k => { attente[k].ok(direct(attente[k].d)); delete attente[k]; });
          };
        }
        attente[d.id] = { ok, d };
        w.postMessage(d);
      } catch (e) { delete attente[d.id]; ok(direct(d)); }
    });
  };
})();

/* ---------------- Une partie (commune aux deux jeux) ---------------- */
function jeuDePlateau(J) {
  const p = J.id + "-";
  let wins = 0;
  const NIV = { facile: "Facile", moyen: "Moyen", difficile: "Difficile" };
  const game = initGame({
    id: J.id,
    els: {
      hote: p + "board", tourEl: p + "status", winsEl: p + "wins", dernierEl: p + "last", direct: p + "live",
      modeContainer: p + "mode-select", levelContainer: p + "level-select",
      overlay: p + "overlay", overlayTitle: p + "overlay-title", overlayText: p + "overlay-text",
      replayBtn: p + "replay-btn", restartBtn: p + "restart", undoBtn: p + "undo", vueBtn: p + "view", tournerBtn: p + "turn",
      submitBlock: p + "score-submit", leaderboardEl: p + "leaderboard", promo: p + "promo"
    },
    required: ["hote"],
    leaderboard: { format: e => `${e.score} victoire${e.score > 1 ? "s" : ""}` },
    score: {
      input: p + "name-input",
      button: p + "save-score-btn",
      entry: name => ({ name, score: wins, level: NIV[niveau] }),
      sort: (a, b) => b.score - a.score
    },
    levels: { onChange: l => { niveau = l; wins = 0; nouvelle(); } },
    clicks: {
      restartBtn: () => recommencer(), replayBtn: () => (vue ? recommencer() : ouvrir()), undoBtn: () => annuler(),
      vueBtn: () => { if (vue) { dessus = !dessus; vue.tourner(vue.vue.az, dessus ? 0.02 : pente()); libelleVue(); } },
      tournerBtn: () => { if (vue) vue.tourner(vue.vue.az + Math.PI, vue.vue.pol); }
    },
    onShow: () => ouvrir()
  });
  if (!game) return;
  const { hote, tourEl, winsEl, dernierEl, direct, modeContainer, levelContainer, overlay, overlayTitle, overlayText, replayBtn, restartBtn, undoBtn, vueBtn, submitBlock, promo } = game.els;
  const M = MOTEURS[J.moteur];
  const NOM = { 1: "Ivoire", "-1": "Ébène" };

  let niveau = "moyen";
  let mode = "ia";
  let etat = null;
  let coups = [];
  let passe = [];      // états précédents, pour « Annuler »
  let vues = {};
  let sel = null;      // { de, fait: [cases déjà parcourues pendant une rafle] }
  let dernier = null;
  let occupe = false;
  let fini = false;
  let partie = 0;      // change à chaque nouvelle partie : les réponses en retard sont ignorées
  let vue = null;
  let ouverture = null;
  let dessus = false;
  let curseur = -1;

  const chemin = c => c.chemin || [c.a];
  const cleCoup = c => [c.de, ...chemin(c)].join("-") + (c.pr ? "=" + c.pr : "");
  const adverse = () => mode === "enligne" && !distance.monTour();
  let aPoser = false;  // des coups rejoués sans animation ne sont pas encore à l'écran
  const distance = ENLIGNE.creer(J.id, J.defi, {
    pret: () => !!vue && !occupe,
    nouvelle: () => nouvelle(),
    camp: premier => NOM[premier ? 1 : -1],
    rejouer(cle) {
      const c = M.coups(etat).find(x => cleCoup(x) === cle);
      if (!c) return false;
      M.jouer(etat, c);
      const k = M.cle(etat);
      vues[k] = (vues[k] || 0) + 1;
      dernier = c;
      aPoser = true;
      return true;
    },
    jouer(cle) {
      const c = M.coups(etat).find(x => cleCoup(x) === cle);
      if (!c) return false;
      if (aPoser) vue.poser(liste());
      aPoser = false;
      sel = null;
      jouer(c);
      return true;
    },
    maj() {
      if (mode !== "enligne" || !vue || occupe) return;
      if (fini) replayBtn.textContent = distance.libelle();
      else tour();
    }
  });
  const suite = () => coups.filter(c => c.de === sel.de && sel.fait.every((s, i) => chemin(c)[i] === s));
  const liste = () => etat.b.map((x, s) => ({ x, s })).filter(o => o.x).map(({ x, s }) => ({ s, nom: J.modele(Math.abs(x)), camp: Math.sign(x) }));

  const pente = () => (hote.clientWidth < 600 ? 0.56 : 0.74); // vue plus plongeante sur un écran étroit
  function libelleVue() { vueBtn.querySelector("span").textContent = dessus ? "Vue 3D" : "Vue de dessus"; }
  function message(titre, texte, bouton) {
    overlayTitle.textContent = titre;
    overlayText.textContent = texte;
    replayBtn.textContent = bouton || "Nouvelle partie";
    replayBtn.style.display = bouton === "" ? "none" : "";
    overlay.style.display = "flex";
  }

  function ouvrir() {
    if (vue || ouverture) return;
    message("Installation du plateau…", "Les pièces arrivent dans un instant.", "");
    ouverture = PLATEAU3D.creer({ hote, n: J.n, rc: J.rc, sq: J.sq, haut: J.haut, coordonnees: J.coordonnees, pente, clic })
      .then(v => {
        vue = v;
        v.canvas.tabIndex = 0;
        v.canvas.setAttribute("role", "application");
        v.canvas.setAttribute("aria-label", `Plateau ${J.titre}. Flèches pour se déplacer, Entrée pour choisir.`);
        v.canvas.addEventListener("keydown", clavier);
        v.canvas.addEventListener("blur", () => { curseur = -1; reperes(); });
        nouvelle();
        distance.avancer();
      })
      .catch(e => {
        console.error(e);
        message("Plateau indisponible", "La 3D n'a pas pu s'afficher. Vérifiez votre connexion ou essayez avec un autre navigateur.", "Réessayer");
      })
      .then(() => { ouverture = null; });
  }

  function reperes() {
    if (!vue || !etat) return;
    const l = [];
    if (dernier) l.push(["dernier", dernier.de], ["dernier", dernier.a]);
    if (J.moteur === "echecs" && M.echec(etat)) l.push(["echec", etat.roi[etat.trait]]);
    const aMoi = !occupe && !fini && !adverse();
    if (aMoi && sel) {
      const k = sel.fait.length;
      l.push(["choisi", k ? sel.fait[k - 1] : sel.de]);
      new Set(suite().map(c => chemin(c)[k])).forEach(s => {
        const c = suite().find(x => chemin(x)[k] === s);
        l.push([c.prise || (c.pris && c.pris.length) ? "prise" : "coup", s]);
      });
    } else if (aMoi && coups.length && coups[0].pris && coups[0].pris.length) {
      new Set(coups.map(c => c.de)).forEach(s => l.push(["possible", s]));
    }
    if (curseur >= 0) l.push(["curseur", curseur]);
    vue.marquer(l);
  }

  function tour() {
    coups = M.coups(etat);
    const moi = mode === "enligne" ? distance.statut() : mode === "ia" ? (etat.trait === 1 ? "À vous !" : "L'ordinateur réfléchit…") : `Au tour d'${NOM[etat.trait]}`;
    const alerte = J.moteur === "echecs" ? (M.echec(etat) ? " Échec !" : "") : (coups.length && coups[0].pris.length && (mode === "ia" ? etat.trait === 1 : !adverse()) ? " Prise obligatoire" : "");
    tourEl.textContent = moi + alerte;
    undoBtn.disabled = !passe.length || occupe;
    winsEl.textContent = wins;
    submitBlock.style.display = mode === "ia" && wins > 0 ? "flex" : "none";
    reperes();
  }

  function recommencer() { if (mode === "enligne") distance.revanche(); else nouvelle(); }

  function nouvelle() {
    if (!vue) return;
    partie++;
    etat = M.initial();
    passe = [];
    vues = { [M.cle(etat)]: 1 };
    sel = null; dernier = null; occupe = false; fini = false;
    dernierEl.textContent = "–";
    overlay.style.display = "none";
    promo.hidden = true;
    vue.poser(liste());
    const az = mode === "enligne" && !distance.premier() ? Math.PI : 0;
    if (Math.cos(vue.vue.az - az) < 0.99) vue.tourner(az, vue.vue.pol);
    tour();
  }

  function annuler() {
    if (occupe || !passe.length) return;
    let x = passe.pop();
    while (mode === "ia" && x.etat.trait !== 1 && passe.length) x = passe.pop();
    etat = x.etat; vues = x.vues; dernier = x.dernier;
    fini = false; sel = null;
    dernierEl.textContent = dernier ? J.notation(dernier) : "–";
    overlay.style.display = "none";
    promo.hidden = true;
    vue.poser(liste());
    if (mode === "2joueurs") vue.tourner(etat.trait === 1 ? 0 : Math.PI, vue.vue.pol);
    tour();
  }

  async function jouer(c) {
    const n = partie;
    const k = sel ? sel.fait.length : 0;
    const de = k ? sel.fait[k - 1] : c.de;
    const camp = etat.trait;
    const type = Math.abs(etat.b[c.de]);
    passe.push({ etat: JSON.parse(JSON.stringify(etat)), vues: Object.assign({}, vues), dernier });
    occupe = true; sel = null;
    M.jouer(etat, c);
    const cle = M.cle(etat);
    vues[cle] = (vues[cle] || 0) + 1;
    dernier = c;
    dernierEl.textContent = J.notation(c);
    direct.textContent = `${NOM[camp]} joue ${J.notation(c)}`;
    undoBtn.disabled = true;
    vue.marquer([["dernier", c.de], ["dernier", c.a]]);

    const pris = c.pris || (c.prise ? [c.ep === undefined ? c.a : c.ep] : []);
    if (!c.pris) await Promise.all(pris.map(s => vue.retirer(s)));
    if (n !== partie) return;
    if (chemin(c).length > k) await vue.deplacer(de, chemin(c).slice(k), J.saut(type, pris.length));
    if (n !== partie) return;
    if (c.pris) await Promise.all(pris.map(s => vue.retirer(s)));
    if (c.tour && n === partie) await vue.deplacer(c.tour[0], [c.tour[1]], 0.9);
    if (n !== partie) return;
    if (pris.length) SFX.good(); else SFX.drop();
    const nom = J.modele(Math.abs(etat.b[c.a]));
    if (nom !== J.modele(type)) { SFX.win(); await vue.remplacer(c.a, nom, camp); }
    if (n !== partie) return;

    const f = M.fin(etat, vues);
    if (f) terminer(f);
    if (mode === "enligne") {
      occupe = false;
      if (!f) tour();
      distance.avancer(); // un état a pu arriver pendant l'animation
      return;
    }
    if (f) return;
    if (mode === "2joueurs") {
      await vue.tourner(etat.trait === 1 ? 0 : Math.PI, vue.vue.pol);
      if (n !== partie) return;
      occupe = false;
      tour();
    } else if (etat.trait === -1) {
      tour();
      const [r] = await Promise.all([REFLEXION(J.moteur, etat, niveau), new Promise(ok => setTimeout(ok, 350))]);
      if (n !== partie) return;
      jouer(r);
    } else {
      occupe = false;
      tour();
    }
  }

  function terminer(f) {
    fini = true; occupe = false; coups = [];
    undoBtn.disabled = false;
    reperes();
    tourEl.textContent = f.gagnant ? `${NOM[f.gagnant]} gagne` : "Partie nulle";
    const texte = f.motif + ".";
    if (!f.gagnant) { SFX.lose(); message("Partie nulle", texte); }
    else if (mode === "2joueurs") { SFX.win(); message(`${NOM[f.gagnant]} gagne !`, texte); }
    else if (mode === "enligne") {
      const gagne = (f.gagnant === 1) === distance.premier();
      if (gagne) SFX.win(); else SFX.lose();
      message(gagne ? "Bravo, vous avez gagné !" : "Votre adversaire gagne", texte);
    }
    else if (f.gagnant === 1) {
      wins++;
      winsEl.textContent = wins;
      submitBlock.style.display = "flex";
      bestSet(J.id, wins, true);
      SFX.win();
      message("Bravo, vous avez gagné !", `${texte} Victoire n°${wins} contre l'ordinateur (${NIV[niveau].toLowerCase()}).`);
    } else { SFX.lose(); message("L'ordinateur gagne", texte + " Prenez votre revanche !"); }
    ACHV.evaluate(true);
  }

  function choisirPromotion(options) {
    const n = partie;
    promo.hidden = false;
    const zone = promo.querySelector("div");
    zone.innerHTML = "";
    options.forEach(c => {
      const b = el("button", "promo-btn");
      b.type = "button";
      const [img, nom] = J.promotion[c.pr];
      b.innerHTML = `<img src="image/jeux/p-${img}.webp" alt="" width="60" height="80"><span>${nom}</span>`;
      b.addEventListener("click", () => { promo.hidden = true; if (n === partie && !occupe) jouerIci(c); });
      zone.appendChild(b);
    });
    zone.firstChild.focus();
  }

  function jouerIci(c) {
    if (mode === "enligne") distance.coup(cleCoup(c));
    jouer(c);
  }

  function clic(cases) {
    if (occupe || fini || !etat || !promo.hidden || adverse()) return;
    if (sel) {
      const k = sel.fait.length;
      const l = suite();
      for (const s of cases) {
        // étape suivante, ou directement la case d'arrivée d'une rafle
        const ok = l.filter(c => chemin(c)[k] === s);
        const fin = ok.length ? ok : l.filter(c => c.a === s);
        if (!fin.length) continue;
        if (fin[0].pr) { choisirPromotion(fin); return; }
        if (fin.length === 1 || !ok.length || chemin(fin[0]).length === k + 1) { jouerIci(fin[0]); return; }
        const de = k ? sel.fait[k - 1] : sel.de;
        const enCours = sel;
        const n = partie;
        occupe = true;
        vue.deplacer(de, [s], 0.5).then(() => {
          if (n !== partie) return;
          occupe = false;
          enCours.fait.push(s);
          reperes();
          if (mode === "enligne") distance.avancer();
        });
        SFX.flip();
        return;
      }
      if (k) { vue.poser(liste()); }
      const avant = sel.de;
      sel = null;
      if (cases.indexOf(avant) !== -1) { reperes(); return; }
    }
    const s = cases.find(x => coups.some(c => c.de === x));
    if (s !== undefined) { sel = { de: s, fait: [] }; SFX.click(); }
    else if (cases.some(x => etat.b[x] * etat.trait > 0)) SFX.bad();
    reperes();
  }

  function clavier(e) {
    const D = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (D) {
      e.preventDefault();
      const f = Math.cos(vue.vue.az) < 0 ? -1 : 1;
      let [r, c] = curseur < 0 ? [f > 0 ? 0 : J.n - 1, Math.floor(J.n / 2)] : J.rc(curseur);
      if (curseur >= 0) { r = Math.min(J.n - 1, Math.max(0, r + D[0] * f)); c = Math.min(J.n - 1, Math.max(0, c + D[1] * f)); }
      curseur = J.sq(r, c);
      const x = etat.b[curseur];
      direct.textContent = `${J.nomCase(curseur)} : ${x ? J.nomPiece(Math.abs(x)) + " " + NOM[Math.sign(x)] : "vide"}`;
      reperes();
    } else if ((e.key === "Enter" || e.key === " ") && curseur >= 0) { e.preventDefault(); clic([curseur]); }
  }

  modeContainer.querySelectorAll(".level-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      modeContainer.querySelectorAll(".level-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      SFX.click();
      mode = btn.dataset.mode;
      wins = 0;
      levelContainer.style.display = mode === "ia" ? "" : "none";
      undoBtn.style.display = mode === "enligne" ? "none" : "";
      restartBtn.textContent = mode === "enligne" ? "Recommencer à deux" : "Nouvelle partie";
      distance.sortir();
      nouvelle();
      if (mode === "enligne") distance.entrer();
    });
  });
}

const nomCaseEchecs = s => "abcdefgh"[s & 7] + ((s >> 4) + 1);
const nomCaseDames = s => { const [r, c] = [Math.floor(s / 10), s % 10]; return (r + c) % 2 ? "case claire" : String((9 - r) * 5 + Math.floor(c / 2) + 1); };

jeuDePlateau({
  id: "chess", moteur: "echecs", defi: "Je te défie aux échecs !", titre: "d'échecs", n: 8, haut: 1.4, coordonnees: true,
  rc: s => [s >> 4, s & 7], sq: (r, c) => r * 16 + c,
  modele: x => " PNBRQK"[x],
  nomPiece: x => ["", "pion", "cavalier", "fou", "tour", "dame", "roi"][x],
  nomCase: nomCaseEchecs,
  notation: c => c.tour ? (c.a > c.de ? "petit roque" : "grand roque") : `${nomCaseEchecs(c.de)} ${c.prise ? "×" : "→"} ${nomCaseEchecs(c.a)}`,
  saut: x => (x === 2 ? 1.5 : 0.25),
  promotion: { 5: ["Q", "Dame"], 4: ["R", "Tour"], 3: ["B", "Fou"], 2: ["N", "Cavalier"] }
});

jeuDePlateau({
  id: "dames", moteur: "dames", defi: "Je te défie aux dames !", titre: "de dames", n: 10, haut: 0.35, coordonnees: false,
  rc: s => [Math.floor(s / 10), s % 10], sq: (r, c) => r * 10 + c,
  modele: x => (x === 2 ? "d" : "m"),
  nomPiece: x => (x === 2 ? "dame" : "pion"),
  nomCase: nomCaseDames,
  notation: c => `${nomCaseDames(c.de)} ${c.pris.length ? "×" : "→"} ${nomCaseDames(c.a)}`,
  saut: (x, pris) => (pris ? 0.7 : 0.15)
});
