# 0008 — Canal WhatsApp et application mobile (PWA)

Date : 2026-11-30 · Statut : accepté

## Contexte

En Afrique de l'Ouest, WhatsApp est le premier outil de communication au travail, souvent avant l'email.
Les utilisateurs écrivent déjà à « l'informaticien » sur WhatsApp ; ces demandes échappent au suivi.
Le réseau mobile est irrégulier : un formulaire envoyé pendant une coupure ne doit ni se perdre ni se dupliquer.

## Décision

### WhatsApp

- **API Cloud de Meta en direct**, sans intermédiaire (Twilio, 360dialog) : pas de surcoût par message, et une
  seule intégration à maintenir. Pilotes `log` / `cloud` / `memory`, comme pour les emails.
- **Un numéro Demè partagé** par toutes les structures. L'expéditeur est reconnu par son numéro vérifié
  (`user.phone`, unique), qui désigne aussi sa structure. Un numéro par structure (offre Souverain) reste possible
  plus tard en rapprochant `metadata.phone_number_id`.
- **Vérification sans SMS ni modèle** : la personne saisit son numéro dans « Mon profil », Demè affiche un code
  `DEME-XXXXXX` (30 min) qu'elle envoie *depuis ce numéro*. Le code n'est accepté que s'il arrive du numéro saisi :
  personne ne peut relier le WhatsApp d'un autre. Ce premier message vaut consentement à recevoir des messages.
- **Message entrant** → ticket (canal `whatsapp`). Devient un commentaire s'il cite un message de Demè, commence par
  `#42`, ou suit de moins de 10 minutes un message déjà rattaché (« Bonjour », puis la photo, puis l'explication).
  Photos, documents et notes vocales (audio/ogg, écoutables dans le ticket) deviennent des pièces jointes (5 Mo).
  Les webhooks rejoués par Meta sont écartés par l'identifiant du message (`whatsapp_messages`, RLS).
- **Notifications** (réponse d'un agent, résolution, affectation, approbations) relayées sur WhatsApp en plus de
  l'email si la personne a relié son numéro et ne l'a pas désactivé. Dans les 24 h qui suivent son dernier message :
  message libre (gratuit). Au-delà : modèle approuvé `WHATSAPP_TEMPLATE`, sinon rien (l'email suffit).
- **Webhook** `/api/webhooks/whatsapp` : signature `X-Hub-Signature-256` vérifiée (HMAC-SHA256 du corps brut avec
  `WHATSAPP_APP_SECRET`), réponse immédiate, traitement après la réponse (`after()`).
- Offres Essentiel et plus (et l'essai).

### Modèle Meta à faire approuver

Catégorie « Utilité », nom `deme_ticket_update`, langues `fr` et `en`, deux paramètres :
`Demè — ticket {{1}} : {{2}}` (ex. `{{1}}` = `#42`, `{{2}}` = le texte de la notification sur une ligne).

### Application mobile (PWA) et réseau instable

- **Installable** : manifeste, icônes, bouton « Installer » dans « Mon profil » (consigne pour iPhone).
  Pas d'application native : une seule base de code, mises à jour immédiates, rien à télécharger depuis un store.
- **Service worker minimal** (`public/sw.js`) : page de secours `/offline` (bilingue, statique) et fichiers
  statiques versionnés en cache. Les pages et données ne sont jamais mises en cache : pas d'information périmée
  ni de données d'un client restées sur un téléphone partagé.
- **`experimental.useOffline`** de Next.js 16 : navigation et actions serveur mises en attente pendant une coupure
  puis renvoyées automatiquement ; bandeau « Connexion perdue ».
- **Clé d'envoi** (`tickets.submission_key`, unique par structure) : un envoi rejoué renvoie le ticket déjà créé.

## Conséquences

Chaque structure dépend du numéro Demè : sa mise en place (compte Meta Business vérifié, numéro, modèle) est une
étape d'exploitation unique pour tout le service. `useOffline` est expérimental : à surveiller aux mises à jour de Next.js.
