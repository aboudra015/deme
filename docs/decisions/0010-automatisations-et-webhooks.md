# 0010 — Règles de routage, réponses types et webhooks sortants

Date : 2026-11-30 · Statut : accepté

## Règles de routage (Essentiel et plus)

- Évaluées **dans la transaction de création** du ticket, par ordre croissant ; **la première règle active qui
  correspond s'applique** (prévisible, facile à expliquer : « la règle n° 1 a gagné »).
- Conditions (toutes requises, une liste vide ne filtre pas) : type, catégorie, canal, mots-clés (au moins un,
  mot entier, sans accents ni casse, dans le titre et la description). Une règle sans condition ou sans effet est refusée.
- Effets : équipe, agent précis ou **agent le moins chargé** (moins de tickets ouverts, dans l'équipe sinon parmi
  tous les agents), impact et urgence (donc priorité et échéances SLA).
- **Un choix explicite d'un agent n'est jamais remplacé** ; la règle complète ce qui manque. Le journal du ticket
  indique la règle appliquée ; chaque règle compte les tickets routés.

## Réponses types (Essentiel et plus)

- Texte avec variables `{demandeur}`, `{numero}`, `{titre}`, `{agent}`, remplacées pour le ticket affiché ;
  l'agent peut retoucher le texte avant l'envoi.
- Statut facultatif à appliquer (ex. « En attente » pour une demande de précision) : **relu en base à l'envoi**,
  jamais pris dans le formulaire ; un statut impossible depuis l'état actuel est ignoré (le commentaire part).

## Webhooks sortants (Pro, avec l'API)

- Événements : `ticket.created`, `ticket.updated` (avec les champs modifiés et leur ancienne valeur),
  `ticket.commented`, `ticket.resolved`, `survey.answered`. Émis **après** la transaction, comme les notifications.
- **Livraisons en base** (`webhook_deliveries`, RLS) puis envoi immédiat en arrière-plan ; en cas d'échec, relances
  par la tâche planifiée à 1 min, 5 min, 30 min, 2 h et 6 h, puis échec définitif. Une adresse est désactivée après
  15 échecs consécutifs ; la réactiver remet le compteur à zéro.
- **Signature** `Deme-Signature: t=<horodatage>,v1=<HMAC-SHA256(secret, "t.corps")>` (même principe que Stripe ou
  Nafa Billing), secret `whsec_…` renouvelable ; en-têtes `Deme-Event` et `Deme-Delivery` (dédoublonnage côté client).
- **Protection SSRF** : HTTPS obligatoire, pas d'identifiants dans l'URL, pas de redirection suivie, délai de 10 s.
  Toute adresse privée (RFC 1918, boucle locale, CGNAT, lien local dont 169.254.169.254, IPv6 locales et IPv4
  encapsulées) est refusée **au moment de la connexion** par une résolution DNS contrôlée : un nom public qui pointe
  ensuite vers une adresse interne (« DNS rebinding ») est refusé aussi.

## Conséquences

Pas de moteur de workflow générique (déclencheurs multiples, délais, conditions OU) : à envisager si les clients
le demandent. Les envois en arrière-plan supposent un serveur qui tourne en continu (Render, Docker) ; la tâche
planifiée rattrape tout envoi interrompu.
