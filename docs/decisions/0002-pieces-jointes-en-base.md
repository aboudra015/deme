# 0002 — Pièces jointes stockées dans PostgreSQL (MVP)

Date : 2026-11-30 · Statut : accepté, à réviser

## Contexte

Les tickets reçoivent des captures d'écran, PDF et documents Office. Le plan initial prévoyait
un stockage objet compatible S3 (Cloudflare R2).

## Décision

Pour le MVP, les fichiers sont stockés dans la table `ticket_attachments` (colonne `bytea`) :
5 Mo maximum par fichier, 3 fichiers par envoi, types courants uniquement.

- Aucune infrastructure supplémentaire à configurer pour un essai ou une installation sur site.
- La Row-Level Security protège les fichiers comme le reste des données ; les notes internes
  et leurs pièces jointes restent invisibles du demandeur.
- Une seule sauvegarde (celle de PostgreSQL) couvre tout.

## Conséquences et seuil de révision

La base grossit avec les fichiers. Passer à R2 quand le volume total des pièces jointes dépasse
environ 5 Go, ou dès que la sauvegarde quotidienne devient trop lente. La migration est simple :
le service `getAttachment()` est le seul point de lecture.
