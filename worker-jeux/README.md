# Serveur des parties à distance

Petit serveur Cloudflare qui relie deux joueurs d'échecs, de dames ou de
puissance 4, chacun sur son téléphone. Il est séparé du serveur de l'espace
admin (`worker/`) : il n'a accès ni aux comptes ni à la clé GitHub.

- Une partie = un code aléatoire dans le lien d'invitation, deux joueurs au plus.
- Il garde seulement la liste des coups, et l'efface après 7 jours sans activité.
- Aucun nom, aucun compte. Il tient dans l'offre gratuite de Cloudflare.

## Mettre en ligne

Depuis ce dossier `worker-jeux/`, avec Node.js :

```sh
npx wrangler login
npx wrangler deploy
```

L'adresse affichée doit être celle de `SERVEUR` dans `jeux-enligne.js`.

## Essayer sur son ordinateur

```sh
npx wrangler dev --port 8787 --var "ALLOWED_ORIGINS:http://localhost:8765"
```

puis servir le site sur `http://localhost:8765`. Test du serveur seul :
`node outils/test-enligne.js`.
