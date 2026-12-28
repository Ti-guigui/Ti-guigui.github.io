// =========================================================
// SERVEUR DE CONNEXION — Espace administrateur Star Barbershop
// ---------------------------------------------------------
// Petit « Worker » Cloudflare placé entre admin.html et GitHub :
//   - les comptes (identifiant, e-mail, rôle) sont rangés dans un stockage KV ;
//   - les mots de passe sont gérés par Firebase Authentication, qui envoie aussi
//     les e-mails « mot de passe oublié » et d'invitation ;
//   - la clé GitHub qui modifie le site reste ici, en secret : les
//     administrateurs ne la voient jamais.
//
// Variables (wrangler.toml) : FIREBASE_API_KEY, OWNER_LOGIN, OWNER_EMAIL,
//   ALLOWED_ORIGINS, RESET_CONTINUE_URL.
// Secrets (wrangler secret put) : GITHUB_TOKEN, SESSION_SECRET.
// Stockage KV : ACCOUNTS.
// =========================================================

const REPO = "Ti-guigui/Ti-guigui.github.io";
const GITHUB_API = `https://api.github.com/repos/${REPO}`;
const FIREBASE = "https://identitytoolkit.googleapis.com/v1/accounts";
const SESSION_LONG = 30 * 24 * 3600; // « Rester connecté » : 30 jours
const SESSION_SHORT = 12 * 3600;     // sinon : 12 heures
const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{1,30}$/;
// Propriétaire : tout, comptes compris. Administrateur : tout le site. Prestataire : son planning seulement.
const ROLES = ["owner", "admin", "prestataire"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const cors = allowed.includes(origin) ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    } : { Vary: "Origin" };

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    // Seules les pages du site peuvent appeler ce serveur depuis un navigateur.
    if (origin && !allowed.includes(origin)) return json({ error: "Origine non autorisée." }, 403, cors);

    try {
      const res = await route(request, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status, cors);
      console.error(err);
      return json({ error: "Erreur du serveur de connexion." }, 500, cors);
    }
  },
};

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

async function body(request) {
  try { return await request.json(); } catch (e) { throw new HttpError(400, "Requête invalide."); }
}

// ---------- Routes ----------
async function route(request, env) {
  const url = new URL(request.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const m = request.method;

  if (p === "/" && m === "GET") return json({ ok: true, service: "admin Star Barbershop" });

  if (p === "/auth/login" && m === "POST") return login(request, env);
  if (p === "/auth/reset" && m === "POST") return reset(request, env);

  // Tout le reste demande d'être connecté.
  const user = await authenticate(request, env);

  if (p === "/auth/me" && m === "GET") return json({ user: publicUser(user) });
  if (p === "/auth/password" && m === "POST") return changePassword(request, env, user);

  if (p === "/accounts") {
    requireOwner(user);
    if (m === "GET") return json({ accounts: (await getAccounts(env)).map(publicUser) });
    if (m === "POST") return addAccount(request, env);
  }
  const acc = p.match(/^\/accounts\/([^/]+)(\/invite)?$/);
  if (acc) {
    requireOwner(user);
    const login = decodeURIComponent(acc[1]);
    if (acc[2] && m === "POST") return resendInvite(env, login);
    if (!acc[2] && m === "PUT") return updateAccount(request, env, user, login);
    if (!acc[2] && m === "DELETE") return removeAccount(env, user, login);
  }

  // Tout ce qui touche au site : jamais pour un prestataire
  if (!["owner", "admin"].includes(user.role)) throw new HttpError(403, "Ce compte ne peut pas modifier le site.", "role");
  if (p === "/gh" || p.startsWith("/gh/")) return githubProxy(request, env, p.slice(3) + url.search);

  throw new HttpError(404, "Adresse inconnue.");
}

// ---------- Comptes ----------
const normLogin = (s) => String(s || "").trim().toLowerCase();
const normEmail = (s) => String(s || "").trim().toLowerCase();
const publicUser = (u) => ({ login: u.login, email: u.email, role: u.role, name: u.name || "", barbier: u.barbier || "" });

async function getAccounts(env) {
  const list = await env.ACCOUNTS.get("accounts", "json");
  if (Array.isArray(list) && list.length) return list;
  // Premier démarrage : seul le propriétaire existe.
  if (!env.OWNER_LOGIN || !env.OWNER_EMAIL) throw new HttpError(500, "OWNER_LOGIN et OWNER_EMAIL ne sont pas réglés.");
  return [{ login: normLogin(env.OWNER_LOGIN), email: normEmail(env.OWNER_EMAIL), role: "owner", name: "" }];
}
const saveAccounts = (env, list) => env.ACCOUNTS.put("accounts", JSON.stringify(list));

async function findAccount(env, loginOrEmail) {
  const key = normLogin(loginOrEmail);
  if (!key) return null;
  return (await getAccounts(env)).find((a) => a.login === key || a.email === key) || null;
}

function requireOwner(user) {
  if (user.role !== "owner") throw new HttpError(403, "Seul le propriétaire peut gérer les comptes.");
}

// Rôle et barbier (identifiant dans l'équipe de content.json) d'un compte.
// Un rôle inconnu est refusé : il ne doit jamais donner plus de droits que prévu.
function droits(b) {
  if (!ROLES.includes(b.role)) throw new HttpError(400, "Rôle inconnu.");
  const barbier = String(b.barbier || "").trim().slice(0, 60);
  if (b.role === "prestataire" && !barbier) throw new HttpError(400, "Choisissez le barbier lié à ce compte.");
  return { role: b.role, barbier };
}

async function updateAccount(request, env, me, login) {
  const next = droits(await body(request));
  const list = await getAccounts(env);
  const target = list.find((a) => a.login === normLogin(login));
  if (!target) throw new HttpError(404, "Compte introuvable.");
  if (target.login === me.login && next.role !== "owner") throw new HttpError(400, "Vous ne pouvez pas retirer vos propres droits.");
  Object.assign(target, next);
  await saveAccounts(env, list);
  return json({ ok: true, account: publicUser(target) });
}

async function addAccount(request, env) {
  const b = await body(request);
  const login = normLogin(b.login);
  const email = normEmail(b.email);
  const { role, barbier } = droits(b);
  const name = String(b.name || "").trim().slice(0, 60);
  if (!LOGIN_RE.test(login)) throw new HttpError(400, "Identifiant invalide : 2 à 31 caractères, lettres minuscules, chiffres, point, tiret ou tiret bas.");
  if (!EMAIL_RE.test(email) || email.length > 120) throw new HttpError(400, "Adresse e-mail invalide.");
  const list = await getAccounts(env);
  if (list.some((a) => a.login === login || a.email === login)) throw new HttpError(409, "Cet identifiant est déjà pris.");
  if (list.some((a) => a.email === email || a.login === email)) throw new HttpError(409, "Cette adresse e-mail a déjà un compte.");
  const account = { login, email, role, name, barbier };
  list.push(account);
  await saveAccounts(env, list);
  await sendResetEmail(env, email);
  return json({ ok: true, account: publicUser(account) }, 201);
}

async function removeAccount(env, me, login) {
  login = normLogin(login);
  const list = await getAccounts(env);
  const target = list.find((a) => a.login === login);
  if (!target) throw new HttpError(404, "Compte introuvable.");
  if (target.login === me.login) throw new HttpError(400, "Vous ne pouvez pas supprimer votre propre compte.");
  await saveAccounts(env, list.filter((a) => a.login !== login));
  return json({ ok: true });
}

async function resendInvite(env, login) {
  const target = await findAccount(env, login);
  if (!target) throw new HttpError(404, "Compte introuvable.");
  await sendResetEmail(env, target.email);
  return json({ ok: true });
}

// ---------- Firebase (mots de passe et e-mails) ----------
async function firebase(env, action, payload) {
  const res = await fetch(`${FIREBASE}:${action}?key=${env.FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Firebase-Locale": "fr" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String((data.error && data.error.message) || "UNKNOWN").split(" ")[0];
    const e = new Error(code);
    e.firebase = code;
    throw e;
  }
  return data;
}

// Envoie l'e-mail « choisir / réinitialiser mon mot de passe ».
// Le compte Firebase est d'abord créé (mot de passe aléatoire que personne ne
// connaît) s'il n'existe pas encore. On ne peut pas se fier à EMAIL_NOT_FOUND :
// la protection contre l'énumération des e-mails, active par défaut sur les
// projets Firebase récents, fait répondre « OK » même pour une adresse inconnue.
async function sendResetEmail(env, email) {
  try {
    await firebase(env, "signUp", { email, password: randomSecret(24), returnSecureToken: false });
  } catch (e) {
    if (e.firebase !== "EMAIL_EXISTS") throw firebaseError(e);
  }
  const payload = { requestType: "PASSWORD_RESET", email };
  if (env.RESET_CONTINUE_URL) payload.continueUrl = env.RESET_CONTINUE_URL;
  try {
    await firebase(env, "sendOobCode", payload);
  } catch (err) {
    throw firebaseError(err);
  }
}

function firebaseError(err) {
  const code = err.firebase || "";
  if (code.startsWith("TOO_MANY_ATTEMPTS")) return new HttpError(429, "Trop d'essais. Patientez quelques minutes puis recommencez.", "too_many");
  if (code === "USER_DISABLED") return new HttpError(403, "Ce compte est désactivé.", "disabled");
  if (code.startsWith("WEAK_PASSWORD")) return new HttpError(400, "Mot de passe trop faible : 8 caractères minimum.", "weak");
  if (code === "INVALID_LOGIN_CREDENTIALS" || code === "INVALID_PASSWORD" || code === "EMAIL_NOT_FOUND")
    return new HttpError(401, "Identifiant ou mot de passe incorrect.", "bad_credentials");
  console.error("Firebase", code);
  return new HttpError(502, "Le service des mots de passe ne répond pas. Réessayez dans un instant.");
}

// ---------- Connexion ----------
async function login(request, env) {
  const b = await body(request);
  const password = String(b.password || "");
  const account = await findAccount(env, b.login);
  if (!account || !password) throw new HttpError(401, "Identifiant ou mot de passe incorrect.", "bad_credentials");
  try {
    const signed = await firebase(env, "signInWithPassword", { email: account.email, password, returnSecureToken: true });
    // La clé Firebase est publique : n'importe qui peut y créer un compte avec l'e-mail d'un autre.
    // Choisir son mot de passe par le lien reçu par e-mail confirme l'adresse ; sans cela, pas d'accès.
    const info = await firebase(env, "lookup", { idToken: signed.idToken });
    if (!(info.users && info.users[0] && info.users[0].emailVerified))
      throw new HttpError(403, "Adresse e-mail à confirmer : cliquez sur « Mot de passe oublié ou première connexion ? » et choisissez votre mot de passe avec le lien reçu.", "unverified");
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw firebaseError(err);
  }
  const ttl = b.remember ? SESSION_LONG : SESSION_SHORT;
  const session = await signSession(env, { l: account.login, x: Math.floor(Date.now() / 1000) + ttl });
  return json({ session, expires_in: ttl, user: publicUser(account) });
}

async function reset(request, env) {
  const b = await body(request);
  const account = await findAccount(env, b.login);
  // Même réponse que le compte existe ou non : on ne révèle pas qui a un accès.
  if (account) {
    try { await sendResetEmail(env, account.email); } catch (err) {
      if (err instanceof HttpError && err.status === 429) throw err;
      console.error("reset", err.message);
    }
  }
  return json({ ok: true });
}

async function changePassword(request, env, user) {
  const b = await body(request);
  const next = String(b.new_password || "");
  if (next.length < 8) throw new HttpError(400, "Mot de passe trop court : 8 caractères minimum.", "weak");
  let signed;
  try {
    signed = await firebase(env, "signInWithPassword", { email: user.email, password: String(b.current_password || ""), returnSecureToken: true });
  } catch (err) {
    const e = firebaseError(err);
    if (e.code === "bad_credentials") throw new HttpError(400, "Le mot de passe actuel est incorrect.", "bad_current");
    throw e;
  }
  try {
    await firebase(env, "update", { idToken: signed.idToken, password: next, returnSecureToken: false });
  } catch (err) { throw firebaseError(err); }
  return json({ ok: true });
}

// ---------- Jeton de session (signé HMAC-SHA256) ----------
const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function randomSecret(n) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

async function hmacKey(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new HttpError(500, "SESSION_SECRET n'est pas réglé.");
  return crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signSession(env, data) {
  const payload = b64url(enc.encode(JSON.stringify(data)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(payload)));
  return `${payload}.${b64url(sig)}`;
}

async function authenticate(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const [payload, sig] = token.split(".");
  const fail = () => new HttpError(401, "Session expirée. Reconnectez-vous.", "session");
  if (!payload || !sig) throw fail();
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", await hmacKey(env), fromB64url(sig), enc.encode(payload)); } catch (e) { ok = false; }
  if (!ok) throw fail();
  let data;
  try { data = JSON.parse(new TextDecoder().decode(fromB64url(payload))); } catch (e) { throw fail(); }
  if (!data.x || data.x < Date.now() / 1000) throw fail();
  // Un compte supprimé perd l'accès tout de suite, même avec une session ouverte.
  const account = (await getAccounts(env)).find((a) => a.login === data.l);
  if (!account) throw fail();
  return account;
}

// ---------- Relais vers GitHub ----------
// Seules les opérations utiles à l'espace admin passent, et seulement sur le dépôt du site.
async function githubProxy(request, env, rest) {
  const m = request.method;
  const path = rest.split("?")[0];
  const readable = path === "" || /^\/(contents\/.+|commits|git\/trees\/[^/]+)$/.test(path);
  const writable = /^\/contents\/.+$/.test(path) && !/(^|\/)\.\.?(\/|$)/.test(path);
  if (!((m === "GET" && readable) || (m === "PUT" && writable))) throw new HttpError(403, "Opération non autorisée.");

  const init = {
    method: m,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "starbarbershop-admin",
    },
  };
  if (m === "PUT") {
    init.headers["Content-Type"] = "application/json";
    init.body = await request.text();
  }
  const res = await fetch(GITHUB_API + rest, init);
  return new Response(res.body, {
    status: res.status,
    headers: { "Content-Type": res.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" },
  });
}
