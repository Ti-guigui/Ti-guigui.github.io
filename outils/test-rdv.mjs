// Test du serveur des rendez-vous, avec un faux site et un faux serveur de connexion.
// node outils/test-rdv.mjs          : lance les tests
// node outils/test-rdv.mjs --garder : laisse ensuite le site sur http://localhost:8765 (réservation activée)
import assert from "node:assert";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const racine = join(import.meta.dirname, "..");
const tmp = mkdtempSync(join(tmpdir(), "rdv-"));
const contenu = JSON.parse(readFileSync(join(racine, "content.json"), "utf8"));
const { equipe } = contenu;
contenu.equipe = equipe.slice(0, 1); // un seul barbier : chaque créneau ne se prend qu'une fois
contenu.prestations[0].duree = 30;
contenu.rendezvous = { actif: true, delaiMinutes: 60, joursMax: 30 };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const site = createServer((req, res) => {
  const chemin = normalize(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html");
  try {
    const corps = chemin === "/content.json" ? JSON.stringify(contenu) : readFileSync(join(racine, chemin));
    res.writeHead(200, { "Content-Type": TYPES[extname(chemin)] || "application/octet-stream" }).end(corps);
  } catch (e) { res.writeHead(404).end(); }
}).listen(8765);

writeFileSync(join(tmp, "admin.js"), `export default { fetch: (r) => {
  const user = { "Bearer salon": { login: "patron", role: "owner", barbier: "" }, "Bearer moise": { login: "moise", role: "prestataire", barbier: "moise" },
    "Bearer brahim": { login: "brahim", role: "prestataire", barbier: "brahim" }, "Bearer perdu": { login: "x", role: "prestataire", barbier: "" } }[r.headers.get("Authorization")];
  return user ? Response.json({ user }) : Response.json({ error: "non" }, { status: 401 }); } };`);
writeFileSync(join(tmp, "admin.toml"), 'name = "starbarbershop-admin"\nmain = "admin.js"\ncompatibility_date = "2026-12-01"\n');
const wrangler = spawn("npx", ["wrangler", "dev", "-c", join(racine, "worker-rdv/wrangler.toml"), "-c", join(tmp, "admin.toml"),
  "--port", "8788", "--persist-to", join(tmp, "etat"),
  "--var", "ALLOWED_ORIGINS:http://localhost:8765", "--var", "CONTENT_URL:http://localhost:8765/content.json"],
{ detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
let journal = "";
for (const s of [wrangler.stdout, wrangler.stderr]) s.on("data", (d) => { journal += d; });
const fin = (code) => { try { process.kill(-wrangler.pid); } catch (e) { /* déjà arrêté */ } site.close(); process.exit(code); };
process.on("SIGINT", () => fin(0));
process.on("SIGTERM", () => fin(0));

async function appel(chemin, methode = "GET", corps, entetes = {}) {
  const r = await fetch("http://localhost:8788" + chemin, {
    method: methode, body: corps && JSON.stringify(corps), headers: { Origin: "http://localhost:8765", ...entetes },
  });
  return { statut: r.status, ...(await r.json()) };
}
const SALON = { Authorization: "Bearer salon" };
const jour = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

try {
  for (let i = 0; ; i++) {
    try { await appel("/"); break; } catch (e) { if (i > 80) throw new Error("wrangler ne démarre pas\n" + journal); await new Promise((ok) => setTimeout(ok, 500)); }
  }
  const D = jour(3);
  const libres = async (q = "Coupe") => (await appel(`/creneaux?prestation=${encodeURIComponent(q)}&du=${D}&jours=1`)).jours[0].creneaux;
  const client = (heure, tel, plus) => ({ prestation: "Coupe", date: D, heure, nom: "Client Test", telephone: tel, ...plus });

  const avant = await libres();
  assert.ok(avant.length > 10);
  assert.equal((await appel("/creneaux?prestation=Rien")).statut, 400);
  assert.equal((await appel("/", "GET", undefined, { Origin: "https://ailleurs.fr" })).statut, 403);

  // Dix clients sur le même créneau : un seul l'obtient
  const course = await Promise.all(Array.from({ length: 10 }, (_, i) => appel("/rdv", "POST", client("13:00", `061111110${i}`))));
  assert.deepEqual(course.map((r) => r.statut).sort(), [201, ...Array(9).fill(409)]);
  const r = course.find((x) => x.statut === 201);
  const apres = await libres();
  assert.ok(avant.includes("13:00") && !apres.includes("13:00") && !apres.includes("12:45") && apres.includes("13:30"));

  for (const mauvais of [client("13:07", "0611111111"), client("03:00", "0611111111")])
    assert.equal((await appel("/rdv", "POST", mauvais)).code, "pris");
  assert.equal((await appel("/rdv", "POST", client("14:00", "12"))).code, "telephone");
  assert.equal((await appel("/rdv", "POST", client("14:00", "0611111111", { nom: " " }))).code, "nom");
  assert.equal((await appel("/rdv", "POST", client("14:00", "0611111111", { site: "x" }))).statut, 400);
  assert.equal((await appel("/rdv", "POST", client("14:00", "0611111111", { date: jour(60) }))).code, "pris");

  // La fiche publique ne montre ni téléphone ni note
  const fiche = await appel("/rdv/" + r.code);
  assert.equal(fiche.debut, "13:00");
  assert.ok(!("tel" in fiche) && !("note" in fiche));
  assert.equal((await appel("/rdv/" + "a".repeat(24))).code, "inconnu");

  // Trois rendez-vous à venir par numéro
  for (const h of ["09:30", "10:00"]) assert.equal((await appel("/rdv", "POST", client(h, "06 22 22 22 22"))).statut, 201);
  assert.equal((await appel("/rdv", "POST", client("10:30", "+33622222222"))).statut, 201);
  assert.equal((await appel("/rdv", "POST", client("11:00", "0033622222222"))).code, "trop");

  // Salon
  assert.equal((await appel(`/admin/rdv?du=${D}`)).statut, 401);
  const main = await appel("/admin/rdv", "POST", client("08:00", ""), SALON); // hors horaires, sans numéro
  assert.equal(main.statut, 201);
  assert.equal((await appel("/admin/rdv", "POST", client("13:15", ""), SALON)).code, "pris");
  const liste = await appel(`/admin/rdv?du=${D}`, "GET", undefined, SALON);
  assert.equal(liste.rdv.length, 5);
  assert.equal(liste.rdv[1].tel, "+33622222222");

  const abs = await appel("/admin/absences", "POST", { du: D, au: jour(5), debut: "12:30", fin: "14:00" }, SALON);
  assert.equal(abs.conflits, 1);
  assert.ok(!(await libres()).includes("13:30"));
  await appel("/admin/absences/" + abs.id, "DELETE", undefined, SALON);
  assert.ok((await libres()).includes("13:30"));
  assert.equal((await appel("/admin/absences", "POST", { du: D, debut: "14:00", fin: "12:00" }, SALON)).statut, 400);

  // Prestataires : chacun ses clients, et rien de ce qui revient au gérant
  const [MOI, AUTRE, PERDU] = ["moise", "brahim", "perdu"].map((x) => ({ Authorization: "Bearer " + x }));
  const auj = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  assert.equal((await appel(`/admin/rdv?du=${D}`, "GET", undefined, PERDU)).statut, 403);
  assert.equal((await appel(`/admin/rdv?du=${D}`, "GET", undefined, MOI)).rdv.length, 5);
  assert.equal((await appel(`/admin/rdv?du=${D}&barbier=moise`, "GET", undefined, AUTRE)).rdv.length, 0); // le filtre ne contourne rien
  assert.equal((await appel("/admin/clients?barbier=moise", "GET", undefined, AUTRE)).clients.length, 0);
  assert.equal((await appel("/admin/rdv/" + r.code, "DELETE", undefined, MOI)).statut, 403);
  assert.equal((await appel("/admin/absences", "POST", { du: D }, MOI)).statut, 403);

  // Validation : seulement son client, une fois le rendez-vous commencé
  const passage = await appel("/admin/rdv", "POST", { prestation: "Coupe", date: auj, heure: "00:00", nom: "Paul", telephone: "0677777777" }, MOI);
  assert.equal(passage.barbier, "moise");
  const valider = (code, corps, qui) => appel(`/admin/rdv/${code}/valider`, "POST", corps, qui);
  const paye = { prestation: "Coupe + barbe", detail: "Dégradé à blanc", moyen: "especes", montant: 19.5 };
  assert.equal((await valider(passage.code, paye, AUTRE)).statut, 404);
  assert.equal((await valider(r.code, paye, MOI)).code, "tot");
  assert.equal((await valider(passage.code, { ...paye, moyen: "troc" }, MOI)).code, "moyen");
  assert.equal((await valider(passage.code, { ...paye, montant: -5 }, MOI)).code, "montant");
  assert.equal((await valider(passage.code, paye, MOI)).statut, 200);
  const recettes = (qui) => appel(`/admin/recettes?du=${auj}&au=${auj}`, "GET", undefined, qui);
  assert.deepEqual((await recettes(MOI)).lignes.map((x) => [x.realise, x.moyen, x.montant]), [["Coupe + barbe", "especes", 1950]]);
  assert.equal((await recettes(SALON)).lignes.length, 1);
  assert.equal((await recettes(AUTRE)).lignes.length, 0);
  assert.equal((await appel("/admin/rdv/" + passage.code, "DELETE", undefined, SALON)).code, "valide");
  const paul = (await appel("/admin/clients", "GET", undefined, MOI)).clients.find((x) => x.nom === "Paul");
  assert.deepEqual([paul.visites, paul.coupe], [1, "Dégradé à blanc"]);
  assert.equal((await valider(passage.code, { absent: true }, MOI)).statut, 200); // correction
  assert.equal((await recettes(MOI)).lignes.length, 0);
  assert.equal((await valider(passage.code, { ...paye, moyen: "offert" }, MOI)).statut, 200);
  assert.equal((await recettes(MOI)).lignes[0].montant, 0);

  // Annulation : le créneau revient
  assert.equal((await appel("/rdv/" + r.code, "DELETE")).annule, "client");
  assert.ok((await libres()).includes("13:00"));

  // Case décochée dans l'admin : réservation refusée, sauf par le salon
  contenu.rendezvous.actif = false;
  let ferme;
  for (let i = 0; i < 70 && !(ferme && ferme.code === "ferme"); i++) { // content.json gardé 60 s
    ferme = await appel("/rdv", "POST", client("15:00", "12"));
    if (ferme.code !== "ferme") await new Promise((ok) => setTimeout(ok, 1000));
  }
  assert.equal(ferme.code, "ferme");
  contenu.rendezvous.actif = true;
  contenu.equipe = equipe;
  console.log("Serveur des rendez-vous OK");
  if (process.argv.includes("--garder")) console.log("Site : http://localhost:8765/rendez-vous.html (Ctrl+C pour arrêter)");
  else fin(0);
} catch (e) {
  console.error(e, journal.slice(-2000));
  fin(1);
}
