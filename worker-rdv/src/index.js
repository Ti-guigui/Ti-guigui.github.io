// =========================================================
// SERVEUR DES RENDEZ-VOUS — Star Barbershop
// ---------------------------------------------------------
// Les horaires, les prestations, l'équipe et les réglages viennent de content.json
// (espace admin). Ce serveur ne garde que les rendez-vous et les absences, dans un
// seul agenda : les demandes y passent une par une, donc jamais deux clients sur le
// même créneau.
//
// Public  : GET /creneaux, POST /rdv, GET et DELETE /rdv/<code>
// Salon   : /admin/…, avec la session de l'espace admin. Un prestataire n'y voit et n'y
//           touche que ses propres clients.
// Dates "AAAA-MM-JJ" et heures "HH:MM" toujours à l'heure de Paris.
// =========================================================
import { DurableObject } from "cloudflare:workers";
import {
  DATE_RE, minutes, heure, plusJours, maintenant, reglages, creneauxDuJour, barbierLibre,
} from "./creneaux.js";

const CODE_RE = /^[A-Za-z0-9_-]{24}$/;
const GARDE_JOURS = 90;        // les rendez-vous passés sont effacés après 90 jours
const DE_PASSAGE = "Client de passage"; // ajouté au comptoir sans nom
const MAX_PAR_TELEPHONE = 3;   // rendez-vous à venir pour un même numéro
const MOYENS = ["especes", "carte", "cheque", "autre", "offert"];
const MAX_PAR_HEURE = 6;       // réservations par heure depuis une même connexion

class Refus extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});

export default {
  async fetch(request, env) {
    const origine = request.headers.get("Origin") || "";
    const permis = env.ALLOWED_ORIGINS.split(",").map((s) => s.trim());
    if (origine && !permis.includes(origine)) return json({ error: "Origine non autorisée." }, 403);

    let res;
    try {
      res = request.method === "OPTIONS" ? new Response(null, { status: 204 }) : await router(request, env);
    } catch (e) {
      if (!(e instanceof Refus)) console.error(e);
      res = e instanceof Refus ? json({ error: e.message, code: e.code }, e.status)
        : json({ error: "Le service de rendez-vous a un souci. Réessayez dans un instant ou appelez le salon." }, 500);
    }
    res.headers.set("Vary", "Origin");
    if (origine) {
      res.headers.set("Access-Control-Allow-Origin", origine);
      res.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      res.headers.set("Access-Control-Max-Age", "86400");
    }
    return res;
  },
};

// Les erreurs prévues traversent mal l'appel au Durable Object : il répond { refus } à la place.
async function agenda(env, methode, ...args) {
  const r = await env.AGENDA.getByName("salon")[methode](...args);
  if (r && r.refus) throw new Refus(...r.refus);
  return r;
}

async function lireCorps(request) {
  const texte = await request.text();
  if (texte.length > 4000) throw new Refus(413, "Message trop long.");
  let b = null;
  try { b = JSON.parse(texte); } catch (e) { /* refusé juste après */ }
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new Refus(400, "Demande invalide.");
  return b;
}

async function contenu(env) {
  const res = await fetch(env.CONTENT_URL, { cf: { cacheTtl: 60, cacheEverything: true } });
  if (!res.ok) throw new Error(`content.json : ${res.status}`);
  return reglages(await res.json());
}

async function router(request, env) {
  const url = new URL(request.url);
  const chemin = url.pathname.replace(/\/+$/, "") || "/";
  const m = request.method;
  const q = url.searchParams;

  if (chemin === "/" && m === "GET") return json({ ok: true, service: "rendez-vous Star Barbershop" });
  if (chemin.startsWith("/admin/")) return routerAdmin(request, env, chemin, m, q);

  if (chemin === "/creneaux" && m === "GET") {
    const c = await contenu(env);
    const p = trouverPrestation(c, q.get("prestation"));
    const barbier = trouverBarbier(c, q.get("barbier"));
    const du = q.get("du") || maintenant().date;
    if (!DATE_RE.test(du)) throw new Refus(400, "Date invalide.");
    const jours = Math.min(14, Math.max(1, Number(q.get("jours")) || 7));
    return json({ jours: await agenda(env, "creneaux", c, p.duree, barbier, du, jours) });
  }

  if (chemin === "/rdv" && m === "POST") {
    const b = await lireCorps(request);
    // Champ caché que seuls les robots remplissent
    if (b.site) throw new Refus(400, "Demande invalide.");
    const c = await contenu(env);
    if (!c.actif) throw new Refus(403, "La réservation en ligne n'est pas ouverte pour le moment.", "ferme");
    return json(await agenda(env, "reserver", c, demande(c, b), {
      ip: request.headers.get("CF-Connecting-IP") || "",
    }), 201);
  }

  const code = chemin.match(/^\/rdv\/([^/]+)$/);
  if (code && CODE_RE.test(code[1])) {
    if (m === "GET") return json(await agenda(env, "lire", code[1]));
    if (m === "DELETE") return json(await agenda(env, "annuler", code[1], "client"));
  }
  throw new Refus(404, "Adresse inconnue.");
}

async function routerAdmin(request, env, chemin, m, q) {
  const moi = await env.ADMIN.fetch("https://admin/auth/me", {
    headers: { Authorization: request.headers.get("Authorization") || "" },
  });
  if (moi.status === 401) throw new Refus(401, "Session expirée. Reconnectez-vous.", "session");
  if (!moi.ok) throw new Error(`connexion admin : ${moi.status}`);
  const { user } = await moi.json();
  const gerant = user.role === "owner" || user.role === "admin";
  if (!gerant && (user.role !== "prestataire" || !user.barbier)) throw new Refus(403, "Ce compte n'est relié à aucun barbier.", "role");
  const reserveAuGerant = () => { if (!gerant) throw new Refus(403, "Seul le gérant peut faire cela.", "role"); };
  // Barbier concerné : le sien pour un prestataire, au choix (vide = tous) pour le gérant
  const barbier = gerant ? texte(q.get("barbier"), 60) : user.barbier;

  if (chemin === "/admin/rdv" && m === "GET") {
    const du = q.get("du"), au = q.get("au") || du;
    if (!DATE_RE.test(du) || !DATE_RE.test(au)) throw new Refus(400, "Date invalide.");
    return json(await agenda(env, "liste", du, au, barbier));
  }
  if (chemin === "/admin/rdv" && m === "POST") {
    const c = await contenu(env);
    const b = await lireCorps(request);
    if (!gerant) b.barbier = user.barbier;
    return json(await agenda(env, "reserver", c, demande(c, b, true), { salon: true }), 201);
  }
  if (chemin === "/admin/clients" && m === "GET") return json(await agenda(env, "clients", barbier));
  if (chemin === "/admin/recettes" && m === "GET") {
    const du = q.get("du"), au = q.get("au");
    if (!DATE_RE.test(du) || !DATE_RE.test(au) || au < du || au > plusJours(du, 366)) throw new Refus(400, "Dates invalides (un an au plus).");
    return json(await agenda(env, "recettes", du, au, barbier));
  }
  const valider = chemin.match(/^\/admin\/rdv\/([^/]+)\/valider$/);
  if (valider && m === "POST" && CODE_RE.test(valider[1])) {
    const v = validation(await contenu(env), await lireCorps(request));
    return json(await agenda(env, "valider", valider[1], { ...v, par: user.login }, barbier));
  }
  if (chemin === "/admin/absences" && m === "POST") {
    reserveAuGerant();
    const c = await contenu(env);
    return json(await agenda(env, "ajouterAbsence", absence(c, await lireCorps(request))), 201);
  }
  const id = chemin.match(/^\/admin\/(rdv|absences)\/([^/]+)$/);
  if (id && m === "DELETE" && CODE_RE.test(id[2])) {
    reserveAuGerant();
    return json(id[1] === "rdv" ? await agenda(env, "annuler", id[2], "salon") : await agenda(env, "retirerAbsence", id[2]));
  }
  throw new Refus(404, "Adresse inconnue.");
}

// ---------- Vérification des demandes ----------
const texte = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

function trouverPrestation(c, nom) {
  const p = c.prestations.find((x) => x.nom === nom);
  if (!p) throw new Refus(400, "Cette prestation n'existe plus. Rechargez la page.", "prestation");
  return p;
}

function trouverBarbier(c, id) {
  if (!id) return "";
  if (!c.barbiers.some((b) => b.id === id)) throw new Refus(400, "Ce barbier n'est plus disponible. Rechargez la page.", "barbier");
  return id;
}

// "06 12 34 56 78" ou "+33 6 12…" -> "+33612345678"
function telephone(v) {
  let t = String(v || "").replace(/[\s.\-()/]/g, "").replace(/^00/, "+");
  if (/^0[1-9]\d{8}$/.test(t)) t = "+33" + t.slice(1);
  t = t.replace(/^\+330/, "+33");
  return /^\+\d{8,15}$/.test(t) && (!t.startsWith("+33") || /^\+33[1-9]\d{8}$/.test(t)) ? t : "";
}

function demande(c, b, salon) {
  const p = trouverPrestation(c, b.prestation);
  const barbier = trouverBarbier(c, b.barbier);
  const debut = minutes(b.heure);
  if (!DATE_RE.test(b.date) || debut === null) throw new Refus(400, "Choisissez un jour et une heure.", "creneau");
  const nom = texte(b.nom, 60) || (salon ? DE_PASSAGE : "");
  if (nom.length < 2) throw new Refus(400, "Indiquez votre nom.", "nom");
  const tel = telephone(b.telephone);
  // Au comptoir, le salon peut noter un client sans numéro
  if (!tel && !(salon && !b.telephone)) throw new Refus(400, "Numéro de téléphone invalide.", "telephone");
  return {
    date: b.date, debut, fin: debut + p.duree, barbier,
    prestation: p.nom, prix: p.prix, nom, tel, note: texte(b.note, 300),
  };
}

// Ce que le barbier déclare après la coupe : prestation faite, montant et moyen de paiement
function validation(c, b) {
  if (b.absent) return { absent: true };
  const p = trouverPrestation(c, b.prestation);
  if (!MOYENS.includes(b.moyen)) throw new Refus(400, "Choisissez le moyen de paiement.", "moyen");
  const montant = b.moyen === "offert" ? 0 : b.montant;
  if (typeof montant !== "number" || !(montant >= 0 && montant <= 1000)) throw new Refus(400, "Montant invalide.", "montant");
  return { prestation: p.nom, detail: texte(b.detail, 200), moyen: b.moyen, montant: Math.round(montant * 100) };
}

function absence(c, b) {
  const du = b.du, au = b.au || b.du;
  if (!DATE_RE.test(du) || !DATE_RE.test(au) || au < du) throw new Refus(400, "Dates invalides.");
  const journee = !b.debut && !b.fin;
  const debut = journee ? 0 : minutes(b.debut), fin = journee ? 1440 : minutes(b.fin);
  if (debut === null || fin === null || fin <= debut) throw new Refus(400, "Heures invalides.");
  return { du, au, debut, fin, barbier: trouverBarbier(c, b.barbier), motif: texte(b.motif, 80) };
}

const nouveauCode = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g, "-").replace(/\//g, "_");

// ---------- Agenda ----------
export class Agenda extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.essais = new Map(); // connexion -> heures des réservations récentes, en mémoire seulement
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rdv (
        id TEXT PRIMARY KEY, date TEXT NOT NULL, debut INTEGER NOT NULL, fin INTEGER NOT NULL,
        barbier TEXT NOT NULL, prestation TEXT NOT NULL, prix TEXT NOT NULL,
        nom TEXT NOT NULL, tel TEXT NOT NULL, note TEXT NOT NULL,
        source TEXT NOT NULL, annule TEXT NOT NULL DEFAULT '', cree INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS rdv_date ON rdv (date);
      CREATE TABLE IF NOT EXISTS absences (
        id TEXT PRIMARY KEY, du TEXT NOT NULL, au TEXT NOT NULL,
        debut INTEGER NOT NULL, fin INTEGER NOT NULL, barbier TEXT NOT NULL, motif TEXT NOT NULL
      );`);
    // Colonnes ajoutées avec la validation des clients ; montant en centimes, valide = date de validation
    const colonnes = this.sql.exec("PRAGMA table_info(rdv)").toArray().map((x) => x.name);
    for (const [nom, type] of [["realise", "TEXT NOT NULL DEFAULT ''"], ["moyen", "TEXT NOT NULL DEFAULT ''"],
      ["montant", "INTEGER NOT NULL DEFAULT 0"], ["valide", "INTEGER NOT NULL DEFAULT 0"], ["par", "TEXT NOT NULL DEFAULT ''"], ["detail", "TEXT NOT NULL DEFAULT ''"]]) {
      if (!colonnes.includes(nom)) this.sql.exec(`ALTER TABLE rdv ADD COLUMN ${nom} ${type}`);
    }
  }

  // Ce qui occupe les barbiers entre deux dates ; barbier vide = tout le salon
  occupations(du, au) {
    const pris = this.sql.exec("SELECT date AS du, date AS au, debut, fin, barbier FROM rdv WHERE annule = '' AND date BETWEEN ? AND ?", du, au).toArray();
    const abs = this.sql.exec("SELECT du, au, debut, fin, barbier FROM absences WHERE du <= ? AND au >= ?", au, du).toArray();
    return pris.concat(abs);
  }

  creneaux(c, duree, barbier, du, jours) {
    const occ = this.occupations(du, plusJours(du, jours - 1));
    const t = maintenant();
    return Array.from({ length: jours }, (_, i) => {
      const date = plusJours(du, i);
      return { date, creneaux: creneauxDuJour(c, date, duree, barbier, occ, t).map(heure) };
    });
  }

  async reserver(c, d, { ip, salon }) {
    const t = maintenant();
    const occ = this.occupations(d.date, d.date);
    let barbier;
    if (salon) {
      // Le salon peut dépasser les horaires ou les délais, jamais prendre un créneau occupé
      if (d.date < t.date) return { refus: [400, "Cette date est passée.", "creneau"] };
      if (d.fin > 1440) return { refus: [400, "Ce rendez-vous finirait après minuit.", "creneau"] };
      barbier = barbierLibre(c, d.date, d.debut, d.fin, d.barbier, occ);
    } else {
      if (creneauxDuJour(c, d.date, d.fin - d.debut, d.barbier, occ, t).includes(d.debut)) {
        barbier = barbierLibre(c, d.date, d.debut, d.fin, d.barbier, occ);
      }
    }
    if (barbier === undefined) return { refus: [409, "Ce créneau vient d'être pris ou n'est plus disponible. Choisissez-en un autre.", "pris"] };

    if (!salon) {
      const { n } = this.sql.exec("SELECT COUNT(*) AS n FROM rdv WHERE tel = ? AND annule = '' AND (date > ? OR (date = ? AND debut > ?))", d.tel, t.date, t.date, t.minute).one();
      if (n >= MAX_PAR_TELEPHONE) return { refus: [429, "Ce numéro a déjà plusieurs rendez-vous à venir. Appelez le salon pour en ajouter un.", "trop"] };
      const limite = Date.now() - 3600e3;
      for (const [k, v] of this.essais) if (v.at(-1) < limite) this.essais.delete(k);
      const recents = (this.essais.get(ip) || []).filter((x) => x > limite);
      if (recents.length >= MAX_PAR_HEURE) return { refus: [429, "Trop de réservations depuis cette connexion. Appelez le salon.", "trop"] };
      this.essais.set(ip, [...recents, Date.now()]);
    }

    const id = nouveauCode();
    this.sql.exec(
      "INSERT INTO rdv (id, date, debut, fin, barbier, prestation, prix, nom, tel, note, source, cree) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, d.date, d.debut, d.fin, barbier, d.prestation, d.prix, d.nom, d.tel, d.note, salon ? "salon" : "site", Date.now());
    await this.programmerMenage();
    return this.lire(id);
  }

  // Vue du client : sans son téléphone ni sa note, au cas où le lien circule
  lire(id) {
    const r = this.sql.exec("SELECT * FROM rdv WHERE id = ?", id).toArray()[0];
    if (!r || !r.nom) return { refus: [404, "Rendez-vous introuvable. Il est peut-être trop ancien.", "inconnu"] };
    const t = maintenant();
    return {
      code: r.id, date: r.date, debut: heure(r.debut), fin: heure(r.fin), barbier: r.barbier,
      prestation: r.prestation, prix: r.prix, nom: r.nom, annule: r.annule,
      passe: r.date < t.date || (r.date === t.date && r.debut <= t.minute),
    };
  }

  annuler(id, par) {
    const r = this.lire(id);
    if (r.refus || r.annule) return r;
    if (this.sql.exec("SELECT valide FROM rdv WHERE id = ?", id).one().valide) return { refus: [409, "Ce client est déjà validé.", "valide"] };
    if (par === "client" && r.passe) return { refus: [409, "Ce rendez-vous est déjà passé.", "passe"] };
    this.sql.exec("UPDATE rdv SET annule = ? WHERE id = ?", par, id);
    return this.lire(id);
  }

  // Dans les lectures du salon, barbier vide = tous
  liste(du, au, barbier) {
    const t = maintenant();
    const ligne = (r) => ({ ...r, debut: heure(r.debut), fin: heure(r.fin), commence: r.date < t.date || (r.date === t.date && r.debut <= t.minute) });
    return {
      rdv: this.sql.exec("SELECT * FROM rdv WHERE date BETWEEN ? AND ? AND (? = '' OR barbier = ?) ORDER BY date, debut", du, au, barbier, barbier).toArray().map(ligne),
      absences: this.sql.exec("SELECT * FROM absences WHERE au >= ? AND (? = '' OR barbier = '' OR barbier = ?) ORDER BY du, debut", t.date, barbier, barbier).toArray().map(ligne),
      // Jours passés dont des clients restent à valider
      attente: this.sql.exec("SELECT date, COUNT(*) AS n FROM rdv WHERE date < ? AND annule = '' AND valide = 0 AND (? = '' OR barbier = ?) GROUP BY date ORDER BY date DESC LIMIT 10", t.date, barbier, barbier).toArray(),
      // Derniers rendez-vous pris ou annulés par les clients
      recents: this.sql.exec("SELECT * FROM rdv WHERE source = 'site' AND date >= ? AND (? = '' OR barbier = ?) ORDER BY cree DESC LIMIT 8", t.date, barbier, barbier).toArray().map(ligne),
    };
  }

  // Client coiffé et payé, ou jamais venu. Refaire la validation la corrige.
  valider(id, v, barbier) {
    const r = this.sql.exec("SELECT * FROM rdv WHERE id = ?", id).toArray()[0];
    if (!r || (barbier && r.barbier !== barbier)) return { refus: [404, "Rendez-vous introuvable.", "inconnu"] };
    const t = maintenant();
    if (r.annule && r.annule !== "absent") return { refus: [409, "Ce rendez-vous est annulé."] };
    if (r.date > t.date || (r.date === t.date && r.debut > t.minute)) return { refus: [409, "Ce rendez-vous n'a pas encore commencé.", "tot"] };
    if (v.absent) {
      this.sql.exec("UPDATE rdv SET annule = 'absent', realise = '', detail = '', moyen = '', montant = 0, valide = 0, par = ? WHERE id = ?", v.par, id);
    } else {
      this.sql.exec("UPDATE rdv SET annule = '', realise = ?, detail = ?, moyen = ?, montant = ?, valide = ?, par = ? WHERE id = ?",
        v.prestation, v.detail, v.moyen, v.montant, Date.now(), v.par, id);
    }
    return { ok: true };
  }

  // Un client = un numéro de téléphone, ou un nom s'il n'a pas laissé de numéro
  clients(barbier) {
    const cle = (r) => r.tel || r.nom.toLowerCase();
    const coupes = new Map(this.sql.exec("SELECT nom, tel, detail FROM rdv WHERE detail <> '' AND nom <> '' AND (? = '' OR barbier = ?) ORDER BY date, debut", barbier, barbier)
      .toArray().map((r) => [cle(r), r.detail])); // la plus récente gagne
    const clients = this.sql.exec(`
      SELECT MAX(nom) AS nom, tel, SUM(valide > 0) AS visites, SUM(annule = 'absent') AS absences,
        MAX(CASE WHEN valide > 0 THEN date END) AS derniere, MIN(CASE WHEN date >= ?1 AND annule = '' AND valide = 0 THEN date END) AS prochaine,
        GROUP_CONCAT(DISTINCT CASE WHEN valide > 0 THEN realise END) AS prestations
      FROM rdv WHERE nom <> '' AND nom <> ?2 AND annule NOT IN ('client', 'salon') AND (?3 = '' OR barbier = ?3)
      GROUP BY CASE WHEN tel <> '' THEN tel ELSE LOWER(nom) END ORDER BY LOWER(MAX(nom)) LIMIT 2000`,
    maintenant().date, DE_PASSAGE, barbier).toArray();
    return { clients: clients.map((r) => ({ ...r, coupe: coupes.get(cle(r)) || "" })) };
  }

  recettes(du, au, barbier) {
    return {
      lignes: this.sql.exec("SELECT id, date, debut, barbier, nom, realise, detail, moyen, montant FROM rdv WHERE valide > 0 AND date BETWEEN ? AND ? AND (? = '' OR barbier = ?) ORDER BY date, debut", du, au, barbier, barbier)
        .toArray().map((r) => ({ ...r, debut: heure(r.debut) })),
      attente: this.sql.exec("SELECT COUNT(*) AS n FROM rdv WHERE valide = 0 AND annule = '' AND date BETWEEN ? AND ? AND date <= ? AND (? = '' OR barbier = ?)", du, au, maintenant().date, barbier, barbier).one().n,
    };
  }

  async ajouterAbsence(a) {
    const id = nouveauCode();
    this.sql.exec("INSERT INTO absences (id, du, au, debut, fin, barbier, motif) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, a.du, a.au, a.debut, a.fin, a.barbier, a.motif);
    await this.programmerMenage();
    // Rendez-vous déjà pris pendant l'absence : ils restent, le salon doit prévenir les clients
    const { n } = this.sql.exec(
      "SELECT COUNT(*) AS n FROM rdv WHERE annule = '' AND date >= ? AND date BETWEEN ? AND ? AND debut < ? AND fin > ? AND (? = '' OR barbier = ?)",
      maintenant().date, a.du, a.au, a.fin, a.debut, a.barbier, a.barbier).one();
    return { id, conflits: n };
  }

  retirerAbsence(id) {
    this.sql.exec("DELETE FROM absences WHERE id = ?", id);
    return { ok: true };
  }

  async programmerMenage() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 24 * 3600e3);
  }

  async alarm() {
    const limite = plusJours(maintenant().date, -GARDE_JOURS);
    // Les recettes restent, sans rien qui désigne le client
    this.sql.exec("DELETE FROM rdv WHERE date < ? AND valide = 0", limite);
    this.sql.exec("UPDATE rdv SET nom = '', tel = '', note = '', detail = '' WHERE date < ? AND nom <> ''", limite);
    this.sql.exec("DELETE FROM absences WHERE au < ?", limite);
    const { n } = this.sql.exec("SELECT (SELECT COUNT(*) FROM rdv WHERE nom <> '') + (SELECT COUNT(*) FROM absences) AS n").one();
    if (n) await this.ctx.storage.setAlarm(Date.now() + 24 * 3600e3);
  }
}
