// Test du calcul des créneaux : node outils/test-creneaux.mjs
import assert from "node:assert";
import { DATE_RE, minutes, heure, plusJours, jourSemaine, maintenant, reglages, barbierLibre, creneauxDuJour } from "../worker-rdv/src/creneaux.js";

const c = reglages({
  rendezvous: { actif: true, delaiMinutes: 60, joursMax: 30 },
  horaires: [["11:30", "19:00"], ["09:00", "12:00"]].map(([ouverture, fermeture]) => ({ ouverture, fermeture, ferme: false }))
    .concat(Array(5).fill({ ferme: true, ouverture: "09:00", fermeture: "19:00" })),
  prestations: [{ nom: "Coupe", prix: "15€", duree: 30 }, { nom: "Sans durée" }],
  equipe: [{ id: "a", nom: "A" }, { nom: "B" }],
});
const LUNDI = "2027-01-04", MARDI = "2027-01-05";
const t = maintenant(Date.parse("2027-01-04T10:50:00Z")); // 11h50 à Paris
const libres = (date, duree = 30, voulu = "", occ = [], quand = t) => creneauxDuJour(c, date, duree, voulu, occ, quand).map(heure);

assert.deepEqual([t.date, heure(t.minute)], [LUNDI, "11:50"]);
assert.equal(heure(maintenant(Date.parse("2026-07-01T22:30:00Z")).minute), "00:30"); // heure d'été, jour suivant
assert.equal(jourSemaine(LUNDI), 0);
assert.equal(plusJours("2027-03-27", 2), "2027-03-29");
assert.ok(DATE_RE.test(LUNDI) && !DATE_RE.test("2027-02-31") && !DATE_RE.test(null));
assert.equal(minutes("24:00"), null);
assert.equal(c.prestations[1].duree, 30);

assert.equal(libres(LUNDI)[0], "13:00");                 // délai d'une heure : pas avant 12h50
assert.equal(libres(LUNDI).at(-1), "18:30");             // fini à la fermeture
assert.equal(libres(MARDI)[0], "09:00");
assert.equal(libres(MARDI, 45).at(-1), "11:15");
assert.deepEqual(libres("2027-01-06"), []);              // jour fermé
assert.deepEqual(libres("2026-12-29"), []);              // passé
assert.deepEqual(libres(plusJours(LUNDI, 35)), []);      // trop loin

const pris = (barbier, d = 600, f = 630) => ({ du: MARDI, au: MARDI, debut: d, fin: f, barbier });
assert.ok(libres(MARDI, 30, "", [pris("a")]).includes("10:00"));   // B reste libre
assert.equal(barbierLibre(c, MARDI, 600, 630, "", [pris("a")]), "B");
assert.equal(barbierLibre(c, MARDI, 660, 690, "", [pris("a")]), "B");  // les deux libres : le moins chargé
assert.equal(barbierLibre(c, MARDI, 660, 690, "a", [pris("a")]), "a"); // sauf si le client a choisi
const a = libres(MARDI, 30, "a", [pris("a")]);
assert.ok(a.includes("09:30") && !a.includes("09:45") && !a.includes("10:15") && a.includes("10:30")); // chevauchements
assert.ok(!libres(MARDI, 30, "", [pris("a"), pris("B")]).includes("10:00"));
assert.deepEqual(libres(MARDI, 30, "", [pris("", 0, 1440)]), []);  // salon fermé pour la journée
console.log("Créneaux de rendez-vous OK");
