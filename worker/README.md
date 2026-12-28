# Serveur de connexion de l'espace admin

Ce petit serveur (un « Worker » Cloudflare, gratuit) permet de se connecter à
`admin.html` avec un **identifiant ou un e-mail et un mot de passe**, avec
**« mot de passe oublié » par e-mail**, et de donner un accès à d'autres
personnes depuis l'onglet **Comptes**.

- Les mots de passe et les e-mails sont gérés par **Firebase Authentication** (gratuit).
- La clé GitHub qui modifie le site reste cachée dans le serveur : les
  administrateurs ne la voient jamais.
- Supprimer un compte dans l'onglet Comptes coupe son accès immédiatement.

Tant que le serveur n'est pas installé, l'admin fonctionne comme avant avec la
clé GitHub.

## Installation (une seule fois, environ 15 minutes)

### 1. Firebase (mots de passe et e-mails)

1. Ouvrez <https://console.firebase.google.com>, connectez-vous avec un compte Google
   et cliquez sur **Créer un projet** (nom : `starbarbershop-admin`, Google Analytics inutile).
2. Menu **Build > Authentication > Commencer**, onglet **Sign-in method** :
   activez **Adresse e-mail/Mot de passe** (le premier interrupteur seulement).
3. Onglet **Settings > Authorized domains** : ajoutez `www.starbarbershop.fr` et `starbarbershop.fr`.
4. Onglet **Templates > Réinitialisation du mot de passe** : passez la langue en **Français**
   et, si vous voulez, mettez « Star Barbershop » comme nom d'expéditeur.
5. Roue dentée **Paramètres du projet > Général** : copiez la **Clé d'API Web**
   (elle commence par `AIza`). Elle n'est pas secrète.

### 2. Clé GitHub pour le serveur

Créez une clé fine-grained sur <https://github.com/settings/personal-access-tokens/new> :
dépôt **Ti-guigui.github.io** uniquement, **Contents : Read and write**, durée maximale.
Gardez-la pour l'étape suivante (elle ne sera plus jamais affichée).

### 3. Cloudflare (le serveur)

Depuis ce dossier `worker/`, sur un ordinateur avec Node.js :

```sh
npx wrangler login
npx wrangler kv namespace create ACCOUNTS     # copiez l'id affiché dans wrangler.toml
# complétez FIREBASE_API_KEY, OWNER_LOGIN, OWNER_EMAIL dans wrangler.toml
npx wrangler secret put GITHUB_TOKEN          # collez la clé GitHub de l'étape 2
npx wrangler secret put SESSION_SECRET        # collez une longue suite aléatoire (40 caractères ou plus)
npx wrangler deploy
```

`wrangler deploy` affiche l'adresse du serveur, par exemple
`https://starbarbershop-admin.<votre-nom>.workers.dev`.

### 4. Brancher l'admin sur le serveur

Dans `admin.js`, mettez cette adresse dans `AUTH_API` (sans `/` à la fin), puis publiez.

### 5. Première connexion

Sur `admin.html`, cliquez sur **Mot de passe oublié ou première connexion ?**,
entrez votre identifiant (`OWNER_LOGIN`) : vous recevez un e-mail pour choisir
votre mot de passe. Ensuite, onglet **Comptes** pour ajouter d'autres personnes :
chacune reçoit un e-mail pour choisir son propre mot de passe.

## Rôles

- **Propriétaire** : modifie le site et gère les comptes.
- **Administrateur** : modifie le site (textes, horaires, tarifs, photos, fichiers),
  et voit l'agenda, les clients et les recettes de tous les barbiers.
- **Prestataire** : voit seulement son planning, ses clients et ses recettes. Il peut
  ajouter un client à son planning et valider ses prestations, rien d'autre. Le serveur
  refuse toute modification du site.
