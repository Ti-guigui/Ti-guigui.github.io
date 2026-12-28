// Test des droits du serveur de connexion : node outils/test-comptes.mjs
import assert from "node:assert";
import serveur from "../worker/src/index.js";

let comptes = [
  { login: "patron", email: "patron@test.fr", role: "owner" },
  { login: "moise", email: "moise@test.fr", role: "admin" },
  { login: "brahim", email: "brahim@test.fr", role: "prestataire", barbier: "brahim" },
];
const env = {
  ACCOUNTS: { get: async () => structuredClone(comptes), put: async (_, v) => { comptes = JSON.parse(v); } },
  SESSION_SECRET: "x".repeat(40), FIREBASE_API_KEY: "k", GITHUB_TOKEN: "secret", ALLOWED_ORIGINS: "",
};
const github = [];
globalThis.fetch = async (url) => { // faux Firebase et faux GitHub
  if (String(url).startsWith("https://api.github.com")) { github.push(url); return Response.json({ ok: true }); }
  return Response.json({ idToken: "t", users: [{ emailVerified: true }] });
};
async function appel(session, methode, chemin, corps) {
  const r = await serveur.fetch(new Request("https://s" + chemin, {
    method: methode, body: corps && JSON.stringify(corps), headers: session ? { Authorization: "Bearer " + session } : {},
  }), env);
  return { statut: r.status, ...(await r.json()) };
}
const connecter = async (login) => (await appel("", "POST", "/auth/login", { login, password: "motdepasse" })).session;
const [patron, moise, brahim] = await Promise.all(["patron", "moise", "brahim"].map(connecter));

// Le prestataire : son compte, et rien du site
assert.equal((await appel(brahim, "GET", "/auth/me")).user.barbier, "brahim");
for (const [m, c] of [["GET", "/gh"], ["GET", "/gh/contents/content.json"], ["PUT", "/gh/contents/content.json"], ["GET", "/accounts"],
  ["POST", "/accounts"], ["PUT", "/accounts/brahim"], ["DELETE", "/accounts/moise"], ["POST", "/accounts/moise/invite"]])
  assert.equal((await appel(brahim, m, c, m === "GET" ? undefined : { role: "owner" })).statut, 403, `${m} ${c}`);
assert.equal(github.length, 0);

// Moise modifie le site, sans gérer les comptes
assert.equal((await appel(moise, "PUT", "/gh/contents/content.json", {})).statut, 200);
assert.equal((await appel(moise, "PUT", "/accounts/moise", { role: "owner" })).statut, 403);

// Le propriétaire gère les droits
assert.equal((await appel(patron, "POST", "/accounts", { login: "ayoub", email: "ayoub@test.fr", role: "chef" })).statut, 400);
assert.equal((await appel(patron, "POST", "/accounts", { login: "ayoub", email: "ayoub@test.fr", role: "prestataire" })).statut, 400);
assert.equal((await appel(patron, "POST", "/accounts", { login: "ayoub", email: "ayoub@test.fr", role: "prestataire", barbier: "ayoub" })).statut, 201);
assert.equal((await appel(patron, "PUT", "/accounts/patron", { role: "admin" })).statut, 400);
assert.equal((await appel(patron, "PUT", "/accounts/moise", { role: "prestataire", barbier: "moise" })).account.role, "prestataire");
assert.equal((await appel(moise, "PUT", "/gh/contents/content.json", {})).statut, 403); // effet immédiat
console.log("Droits des comptes OK");
