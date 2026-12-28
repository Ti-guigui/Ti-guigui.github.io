// Calcul des créneaux libres. Les heures sont en minutes depuis minuit, heure de Paris.

export const PAS = 15; // un créneau proposé tous les quarts d'heure
const DUREE_PAR_DEFAUT = 30;
const PARIS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export const DATE_RE = { // « 2026-02-31 » est refusé aussi
  test: (s) => typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s)
    && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s,
};

export function minutes(hhmm) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? m[1] * 60 + Number(m[2]) : null;
}
export const heure = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export function plusJours(date, n) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// 0 = lundi, comme dans content.json
export const jourSemaine = (date) => (new Date(date).getUTCDay() + 6) % 7;

export function maintenant(instant = Date.now()) {
  const p = Object.fromEntries(PARIS.formatToParts(instant).map((x) => [x.type, x.value]));
  return { instant, date: `${p.year}-${p.month}-${p.day}`, minute: p.hour * 60 + Number(p.minute) };
}

const nombre = (v, min, max, defaut) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : defaut);

// content.json -> ce dont l'agenda a besoin
export function reglages(c) {
  const r = c.rendezvous || {};
  return {
    actif: r.actif === true,
    delai: nombre(r.delaiMinutes, 0, 7 * 1440, 60),
    joursMax: nombre(r.joursMax, 1, 180, 30),
    horaires: c.horaires.map((h) => (h.ferme ? null : [minutes(h.ouverture), minutes(h.fermeture)])),
    prestations: c.prestations.map((p) => ({ nom: p.nom, prix: String(p.prix || ""), duree: nombre(p.duree, 5, 480, DUREE_PAR_DEFAUT) })),
    barbiers: c.equipe.map((m) => ({ id: m.id || m.nom, nom: m.nom })),
  };
}

// Le barbier demandé, ou le moins chargé ce jour-là parmi ceux qui sont libres ; undefined si personne
export function barbierLibre(c, date, debut, fin, voulu, occupations) {
  const libres = c.barbiers.filter(({ id }) => (!voulu || id === voulu) && !occupations.some((o) =>
    (!o.barbier || o.barbier === id) && o.du <= date && o.au >= date && o.debut < fin && o.fin > debut));
  if (libres.length < 2) return libres[0] && libres[0].id;
  const charge = ({ id }) => occupations.reduce((n, o) => n + (o.barbier === id ? o.fin - o.debut : 0), 0);
  return libres.reduce((a, b) => (charge(b) < charge(a) ? b : a)).id;
}

export function creneauxDuJour(c, date, duree, voulu, occupations, t) {
  const ouvert = c.horaires[jourSemaine(date)];
  if (!ouvert || ouvert[0] === null || ouvert[1] === null) return [];
  if (date < t.date || date > plusJours(t.date, c.joursMax)) return [];
  const tot = maintenant(t.instant + c.delai * 60e3); // premier moment réservable
  if (date < tot.date) return [];
  const libres = [];
  for (let d = Math.ceil(ouvert[0] / PAS) * PAS; d + duree <= ouvert[1]; d += PAS) {
    if (date === tot.date && d < tot.minute) continue;
    if (barbierLibre(c, date, d, d + duree, voulu, occupations) !== undefined) libres.push(d);
  }
  return libres;
}
