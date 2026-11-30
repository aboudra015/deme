# 0003 — Emails entrants et sortants via Postmark

Date : 2026-11-30 · Statut : accepté

## Décision

- **Sortants** : un pilote `sendMail()` (`src/server/mail/mailer.ts`) — `log` par défaut (console),
  `postmark` en production, `memory` pour les tests. Emails en texte brut, en français ou en anglais selon la structure.
- **Entrants** : webhook Postmark Inbound `POST /api/inbound/postmark`, protégé par `INBOUND_EMAIL_SECRET`.
  Une seule adresse Postmark sert toutes les structures grâce à l'adressage « + » :
  `a1b2c3+<slug>@inbound.postmarkapp.com`. Une structure peut y faire suivre son adresse habituelle.
- **Rattachement** : chaque email sortant porte `[#n]` dans le sujet ; une réponse qui contient ce repère
  devient un commentaire du ticket, si l'expéditeur a le droit de le voir et si le ticket n'est pas clos.
  Sinon, un nouveau ticket est créé.
- **Expéditeurs inconnus** : ils deviennent des « contacts » (demandeurs sans compte) de la structure ;
  l'administrateur peut ensuite les inviter, leur historique est conservé.
- **Boucles** : les emails `Auto-Submitted` et ceux venant de notre propre adresse sont ignorés.

## Pourquoi Postmark

Un seul fournisseur pour l'envoi et la réception, une excellente délivrabilité, une API simple
(pièces jointes incluses dans le webhook, extraction de la réponse sans le texte cité).
Le code isole le fournisseur (`parsePostmark`, `sendWithPostmark`) : changer de fournisseur
(Brevo, Mailgun) ne touche que ces deux fonctions.

## Configuration

`MAIL_DRIVER=postmark`, `POSTMARK_SERVER_TOKEN`, `MAIL_FROM`, `INBOUND_EMAIL_ADDRESS`, `INBOUND_EMAIL_SECRET`
(voir `.env.example`). Sans configuration, Demè fonctionne : les emails s'affichent dans les journaux et
l'administrateur peut transmettre lui-même le lien d'invitation affiché à l'écran.
