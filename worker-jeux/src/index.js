// =========================================================
// SERVEUR DES PARTIES À DISTANCE — Star Barbershop
// ---------------------------------------------------------
// Une « salle » par partie. Elle attribue les deux places, range les coups dans
// l'ordre et les transmet. Les règles sont vérifiées par les deux navigateurs :
// un coup interdit envoyé par l'un est refusé par l'autre.
//
// Reçu   : {t:"entrer", jeton, creer} puis {t:"coup", partie, n, coup} et {t:"revanche", partie}
// Envoyé : {t:"etat", place, partie, coups, joueurs, presents, revanche}
// Fermeture 4003 : partie complète. 4004 : partie inconnue ou expirée.
// =========================================================
import { DurableObject } from "cloudflare:workers";

const DUREE = 7 * 24 * 3600 * 1000; // une partie sans activité est effacée après 7 jours
const SALLE_RE = /^\/((?:chess|dames|connect4)-[a-z0-9]{12})$/;
const JETON_RE = /^[a-z0-9]{24}$/;
const COUP_RE = /^[0-9=-]{1,120}$/;
const COUPS_MAX = 1500;

export default {
  async fetch(request, env) {
    const salle = new URL(request.url).pathname.match(SALLE_RE);
    if (!salle) return new Response("Parties à distance Star Barbershop", { status: 404 });
    const permis = env.ALLOWED_ORIGINS.split(",").map((s) => s.trim());
    if (!permis.includes(request.headers.get("Origin"))) return new Response("Origine non autorisée.", { status: 403 });
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket attendu.", { status: 426 });
    return env.SALLES.getByName(salle[1]).fetch(request);
  },
};

export class Salle extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch() {
    if (this.ctx.getWebSockets().length >= 8) return new Response("Trop de connexions.", { status: 429 });
    const { 0: client, 1: serveur } = new WebSocketPair();
    this.ctx.acceptWebSocket(serveur);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, texte) {
    let m = null;
    if (typeof texte === "string" && texte.length < 400) {
      try { m = JSON.parse(texte); } catch (e) { /* refusé juste après */ }
    }
    if (!m || typeof m !== "object") { ws.close(1008, "Message invalide"); return; }

    const s = this.ctx.storage.kv.get("salle") || { jetons: [], coups: [], partie: 0, revanche: [false, false] };
    if (m.t === "entrer") {
      if (!JETON_RE.test(m.jeton)) { ws.close(1008, "Message invalide"); return; }
      if (!s.jetons.length && !m.creer) { ws.close(4004, "Partie inconnue"); return; }
      let place = s.jetons.indexOf(m.jeton);
      if (place < 0) {
        if (s.jetons.length === 2) { ws.close(4003, "Partie complète"); return; }
        place = s.jetons.push(m.jeton) - 1;
        await this.garder(s);
      }
      ws.serializeAttachment({ place });
      this.diffuser(s);
      return;
    }

    const place = (ws.deserializeAttachment() || {}).place;
    if (place === undefined) { ws.close(1008, "Message invalide"); return; }
    if (m.partie === s.partie && s.jetons.length === 2) {
      if (m.t === "coup" && m.n === s.coups.length && (m.n + s.partie) % 2 === place && m.n < COUPS_MAX && COUP_RE.test(m.coup)) {
        s.coups.push(m.coup);
        s.revanche = [false, false];
        await this.garder(s);
      } else if (m.t === "revanche" && s.coups.length) {
        s.revanche[place] = true;
        if (s.revanche[0] && s.revanche[1]) { s.partie++; s.coups = []; s.revanche = [false, false]; }
        await this.garder(s);
      }
    }
    // Un message refusé reçoit aussi l'état : le navigateur se remet d'accord avec la salle.
    this.diffuser(s);
  }

  webSocketClose(ws) { this.parti(ws); }
  webSocketError(ws) { this.parti(ws); }

  parti(ws) {
    const s = this.ctx.storage.kv.get("salle");
    if (s) this.diffuser(s, ws);
  }

  async garder(s) {
    this.ctx.storage.kv.put("salle", s);
    await this.ctx.storage.setAlarm(Date.now() + DUREE);
  }

  diffuser(s, sauf) {
    const la = this.ctx.getWebSockets()
      .filter((w) => w !== sauf && w.readyState === WebSocket.OPEN)
      .map((w) => ({ w, a: w.deserializeAttachment() }))
      .filter((x) => x.a);
    const presents = [0, 1].map((p) => la.some((x) => x.a.place === p));
    for (const { w, a } of la) {
      w.send(JSON.stringify({ t: "etat", place: a.place, partie: s.partie, coups: s.coups, joueurs: s.jetons.length, presents, revanche: s.revanche }));
    }
  }

  async alarm() {
    this.ctx.getWebSockets().forEach((w) => w.close(4004, "Partie expirée"));
    await this.ctx.storage.deleteAll();
  }
}
