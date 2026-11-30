# 0011 — Offre Souverain : installation chez le client avec Docker

Date : 2026-11-30 · Statut : accepté

## Contexte

Administrations, banques et grandes structures veulent garder leurs données chez elles (souveraineté, APDP,
exigences BCEAO) et n'ont pas toujours un accès Internet fiable. Leur équipe IT sait administrer un serveur Linux,
rarement un cluster.

## Décision

- **Même code que le SaaS**, édition choisie par `DEME_EDITION=souverain` : une seule structure (l'inscription
  ne sert qu'à créer le premier administrateur, sous verrou consultatif PostgreSQL), offre `souverain` (tout inclus),
  ni essai, ni facturation, ni page commerciale. L'isolation par RLS reste en place, inchangée.
- **Docker Compose sur une machine** plutôt que Kubernetes : à la portée d'une petite équipe IT, sauvegardable
  et déplaçable en copiant un dossier. Services : proxy Caddy (HTTPS automatique, Let's Encrypt ou autorité interne
  pour l'intranet), application, tâche planifiée, PostgreSQL 16, sauvegardes.
- **Image** : sortie `standalone` de Next.js (pas de `node_modules` complet), scripts d'exploitation regroupés par
  esbuild, utilisateur sans privilèges, `HEALTHCHECK` sur `/api/health`, migrations au démarrage.
  Publiée sur GitHub Container Registry (`latest` sur main, `X.Y.Z` sur les étiquettes `vX.Y.Z`).
- **Base** : rôle applicatif ordinaire créé à l'initialisation (règle n° 2) ; le super-utilisateur ne sert qu'aux
  sauvegardes et restaurations — `pg_dump` en rôle applicatif échouerait à cause de la RLS forcée, et la restauration
  doit rétablir les lignes sans être filtrée.
- **Sauvegardes** quotidiennes `pg_dump -Fc` vérifiées (`pg_restore --list`), rotation par ancienneté, sauvegarde
  automatique avant chaque mise à jour, restauration en une commande. Les pièces jointes étant en base (ADR 0002),
  un seul fichier contient tout.
- **Vérification** : `deploy/souverain/ci-test.sh` installe réellement l'ensemble en CI (construction de l'image,
  HTTPS, administrateur, refus d'une seconde structure, utilisateur non root, rôle non privilégié, sauvegarde,
  restauration, tâche planifiée).

## Conséquences

Pas de mise à jour automatique : l'équipe IT décide (`./update.sh`). Pas de haute disponibilité : une machine,
redémarrage automatique des services et sauvegardes ; une réplication PostgreSQL pourra s'ajouter pour les structures
qui en ont besoin. Licence et activation : hors périmètre (contrat).
