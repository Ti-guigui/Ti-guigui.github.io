// =========================================================
// SERVEUR DES RENDEZ-VOUS — Star Barbershop
// ---------------------------------------------------------
// Les horaires, les prestations, l'équipe et les réglages viennent de content.json
// (espace admin). Ce serveur ne garde que les rendez-vous et les absences, dans un
// seul agenda : les demandes y passent une par une, donc jamais deux clients sur le
// même créneau.
//
// Public  : GET /creneaux, POST /rdv, GET et DELETE /rdv/<code>
// Salon   : /admin/rdv et /admin/absences, avec la session de l'espace admin
// Dates "AAAA-MM-JJ" et heures "HH:MM" toujours à l'heure de Paris.
// =========================================================
import { DurableObject } from "cloudflare:workers";
import {
  DATE_RE, minutes, heure, plusJours, maintenant, reglages, creneauxDuJour, barbierLibre,
} from "./creneaux.js";

const CODE_RE = /^[A-Za-z0-9_-]{24}$/;
const GARDE_JOURS = 90;        // les rendez-vous passés sont effacés après 90 jours
const MAX_PAR_TELEPHONE = 3;   // rendez-vous à venir pour un même numéro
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

  if (chemin === "/admin/rdv" && m === "GET") {
    const du = q.get("du"), au = q.get("au") || du;
    if (!DATE_RE.test(du) || !DATE_RE.test(au)) throw new Refus(400, "Date invalide.");
    return json(await agenda(env, "liste", du, au));
  }
  if (chemin === "/admin/rdv" && m === "POST") {
    const c = await contenu(env);
    return json(await agenda(env, "reserver", c, demande(c, await lireCorps(request), true), { salon: true }), 201);
  }
  if (chemin === "/admin/absences" && m === "POST") {
    const c = await contenu(env);
    return json(await agenda(env, "ajouterAbsence", absence(c, await lireCorps(request))), 201);
  }
  const id = chemin.match(/^\/admin\/(rdv|absences)\/([^/]+)$/);
  if (id && m === "DELETE" && CODE_RE.test(id[2])) {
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
  const nom = texte(b.nom, 60);
  if (nom.length < 2) throw new Refus(400, "Indiquez votre nom.", "nom");
  const tel = telephone(b.telephone);
  // Au comptoir, le salon peut noter un client sans numéro
  if (!tel && !(salon && !b.telephone)) throw new Refus(400, "Numéro de téléphone invalide.", "telephone");
  return {
    date: b.date, debut, fin: debut + p.duree, barbier,
    prestation: p.nom, prix: p.prix, nom, tel, note: texte(b.note, 300),
  };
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
    if (!r) return { refus: [404, "Rendez-vous introuvable. Il est peut-être trop ancien.", "inconnu"] };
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
    if (par === "client" && r.passe) return { refus: [409, "Ce rendez-vous est déjà passé.", "passe"] };
    this.sql.exec("UPDATE rdv SET annule = ? WHERE id = ?", par, id);
    return this.lire(id);
  }

  liste(du, au) {
    const ligne = (r) => ({ ...r, debut: heure(r.debut), fin: heure(r.fin) });
    return {
      rdv: this.sql.exec("SELECT * FROM rdv WHERE date BETWEEN ? AND ? ORDER BY date, debut", du, au).toArray().map(ligne),
      absences: this.sql.exec("SELECT * FROM absences WHERE au >= ? ORDER BY du, debut", maintenant().date).toArray().map(ligne),
      // Derniers rendez-vous pris ou annulés par les clients
      recents: this.sql.exec("SELECT * FROM rdv WHERE source = 'site' AND date >= ? ORDER BY cree DESC LIMIT 8", maintenant().date).toArray().map(ligne),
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
    this.sql.exec("DELETE FROM rdv WHERE date < ?", limite);
    this.sql.exec("DELETE FROM absences WHERE au < ?", limite);
    const { n } = this.sql.exec("SELECT (SELECT COUNT(*) FROM rdv) + (SELECT COUNT(*) FROM absences) AS n").one();
    if (n) await this.ctx.storage.setAlarm(Date.now() + 24 * 3600e3);
  }
}
