# Serveur des rendez-vous

Petit serveur Cloudflare qui tient l'agenda du salon pour `rendez-vous.html` et
l'onglet **Rendez-vous** de l'espace admin. Il tient dans l'offre gratuite.

- Les horaires, prestations, durées, barbiers et réglages viennent de `content.json`.
- Un seul agenda traite les demandes une par une : deux clients ne peuvent pas
  prendre le même créneau.
- L'onglet admin utilise la session du serveur de connexion (`worker/`), vérifiée
  à chaque demande. Ce serveur n'a ni les comptes ni la clé GitHub.
- Le gérant (propriétaire ou administrateur) voit tout. Un prestataire voit et valide
  seulement ses clients ; le serveur lui refuse le reste.
- Après la coupe, chacun valide : prestation faite, moyen de paiement, montant.
  C'est un suivi interne, pas une caisse certifiée.
- Les coordonnées des clients sont effacées 90 jours après le rendez-vous ; il ne
  reste alors que la prestation, le montant et le moyen de paiement.
- Aucun e-mail ni SMS n'est envoyé.

## Mettre en ligne

Depuis ce dossier `worker-rdv/`, avec Node.js :

```sh
npx wrangler login
npx wrangler deploy
```

L'adresse affichée doit être celle de `SERVEUR` dans `rendez-vous.js` et de
`RDV_API` dans `admin.js`.

## Passer de Salonkee à la réservation du site

1. Vérifier la durée de chaque prestation (admin, onglet **Tarifs**).
2. Dans l'onglet **Rendez-vous**, recopier les rendez-vous déjà pris sur Salonkee
   et bloquer les pauses et les congés.
3. Fermer la réservation sur Salonkee, puis cocher **Réserver sur le site au lieu
   de Salonkee** et cliquer sur **Publier**.

Tant que la case n'est pas cochée, le serveur refuse les réservations des clients.
`rendez-vous.html?apercu=1` montre la page sans l'activer.

## Essayer sur son ordinateur

`node outils/test-creneaux.mjs` teste le calcul des créneaux. Pour le serveur
complet, `node outils/test-rdv.mjs` lance un faux site et un faux serveur de
connexion, puis `wrangler dev`.
