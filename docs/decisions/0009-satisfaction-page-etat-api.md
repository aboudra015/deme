# 0009 — Satisfaction, page d'état des services et API REST

Date : 2026-11-30 · Statut : accepté

## Satisfaction (CSAT)

- Une enquête par ticket, préparée à la résolution. Note de 1 à 5 et commentaire facultatif.
  **CSAT = part des notes 4 et 5** parmi les réponses ; on affiche aussi la note moyenne, le taux de réponse
  et la satisfaction par agent (agent affecté au moment de la résolution).
- **Trois façons de répondre, sans friction** : le lien de l'email de résolution (sans connexion), l'encart sur la
  page du ticket, ou un simple chiffre envoyé sur WhatsApp (« 4 très bien ») dans les 7 jours.
- Le lien porte `<tenantId>.<secret aléatoire de 24 octets>` : l'identifiant de la structure permet de chercher
  sous RLS, seule l'empreinte SHA-256 du jeton est stockée. Réponse modifiable 30 jours.
- On n'interroge jamais un agent. Une réouverture puis une nouvelle résolution ne réinterroge pas celui qui a déjà répondu.
- Désactivable par l'administrateur. Offres Essentiel et plus.

## Page d'état des services

- Services déclarés par les agents ; **l'état d'un service découle du plus grave de ses incidents en cours**
  (opérationnel < maintenance < dégradé < panne partielle < panne majeure) : il ne reste jamais « rouge » par oubli.
- Incident = titre, effet, services touchés, points d'étape (recherche, identifié, surveillance, résolu).
  Lien facultatif vers un ticket interne, visible des seuls agents.
- Visible de tous les membres connectés ; bandeau sur le tableau de bord et sur « Nouveau ticket » pendant
  un incident (moins de tickets en double). **Page publique** `/status/<slug>` sur option de l'administrateur.

## API REST v1

- Offre Pro. Routes : tickets (liste paginée par curseur, création, lecture avec commentaires, modification
  du statut/agent/impact/urgence, commentaires et notes internes), parc, état des services.
- **Clés** `deme_<tenantId sans tirets>_<secret>` : la structure est retrouvée sans table globale, la recherche se fait
  sous RLS ; seule l'empreinte est stockée et la clé n'est montrée qu'une fois. Une clé agit au nom de l'administrateur
  qui l'a créée (journal des tickets, droits) et cesse de fonctionner s'il perd son rôle ou si l'offre change.
  Portée « lecture » ou « lecture et écriture », révocation immédiate.
- **Limite** : 120 requêtes par minute et par clé (fenêtre fixe en mémoire : suffisant tant que le service tourne
  sur une seule instance ; à déplacer dans PostgreSQL si on passe à plusieurs).
- **Idempotency-Key** sur la création de ticket (réutilise `tickets.submission_key`, voir ADR 0008).
- **OpenAPI 3.1** servi à `/api/v1/openapi.json`, construit à partir des énumérations du schéma.

## Conséquences

Pas de webhooks sortants ni d'OAuth pour l'instant : prévus avec les automatisations (sprint 10).
