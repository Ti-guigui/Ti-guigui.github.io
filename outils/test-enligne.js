// Test du serveur des parties à distance : lancer d'abord « wrangler dev » (voir worker-jeux/README.md).
const assert = require("node:assert");
const code = () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
const J = [..."abc"].map(c => c.repeat(24));

function relier(salle, jeton, creer, origine = "http://localhost:8765") {
  const ws = new WebSocket("ws://localhost:8787/" + salle, { headers: { Origin: origine } });
  const c = { recus: [], fin: null, dire: m => ws.send(JSON.stringify(m)), ws };
  ws.onopen = () => jeton && c.dire({ t: "entrer", jeton, creer });
  ws.onmessage = m => c.recus.push(m.data === "pong" ? "pong" : JSON.parse(m.data));
  ws.onclose = e => { c.fin = e.code; };
  c.attendre = async f => {
    for (let i = 0; i < 100; i++) { if (f(c.recus.at(-1), c)) return c.recus.at(-1); await new Promise(ok => setTimeout(ok, 30)); }
    throw new Error("rien reçu : " + f + " " + JSON.stringify(c.recus.at(-1)) + " fin " + c.fin);
  };
  return c;
}

(async () => {
  const s = "chess-" + code();
  await relier(s, J[1], false).attendre((e, c) => c.fin === 4004);            // partie inconnue
  await relier(s, J[1], true, "https://ailleurs.fr").attendre((e, c) => c.fin); // autre site refusé
  await relier("poker-" + code(), J[0], true).attendre((e, c) => c.fin);
  const a = relier(s, J[0], true);
  await a.attendre(e => e && e.place === 0 && e.joueurs === 1);
  a.dire({ t: "coup", partie: 0, n: 0, coup: "20-52" });                      // pas d'adversaire : refusé
  await a.attendre((e, c) => c.recus.length === 2 && !e.coups.length);
  const b = relier(s, J[1], false);
  await b.attendre(e => e && e.place === 1 && e.presents[0] && e.presents[1]);
  await relier(s, J[2], true).attendre((e, c) => c.fin === 4003);             // troisième joueur
  b.dire({ t: "coup", partie: 0, n: 0, coup: "100-68" });                     // pas son tour
  b.dire({ t: "coup", partie: 0, n: 0, coup: "<b>" });
  a.dire({ t: "coup", partie: 0, n: 0, coup: "20-52" });
  assert.deepEqual((await b.attendre(e => e.coups.length)).coups, ["20-52"]);
  a.dire({ t: "coup", partie: 0, n: 0, coup: "20-52" });                      // renvoi en double
  b.dire({ t: "coup", partie: 0, n: 1, coup: "100-68" });
  assert.deepEqual((await a.attendre(e => e.coups.length === 2)).coups, ["20-52", "100-68"]);
  b.ws.close();
  await a.attendre(e => !e.presents[1]);
  const b2 = relier(s, J[1], false);                                          // retour avec sa place
  assert.equal((await b2.attendre(e => e && e.presents[1])).coups.length, 2);
  b2.ws.send("ping");
  await b2.attendre(e => e === "pong");
  a.dire({ t: "revanche", partie: 0 });
  await b2.attendre(e => e.revanche && e.revanche[0] && e.partie === 0);
  b2.dire({ t: "revanche", partie: 0 });
  await a.attendre(e => e.partie === 1 && !e.coups.length);
  a.dire({ t: "coup", partie: 1, n: 0, coup: "20-52" });                      // l'autre commence
  b2.dire({ t: "coup", partie: 1, n: 0, coup: "20-36" });
  assert.deepEqual((await a.attendre(e => e.coups.length)).coups, ["20-36"]);
  a.ws.send("pas du json");
  await a.attendre((e, c) => c.fin === 1008);
  console.log("Serveur des parties à distance OK");
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
