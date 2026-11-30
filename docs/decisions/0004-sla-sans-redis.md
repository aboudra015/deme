# 0004 — SLA calculés en base, surveillés par une tâche planifiée (sans Redis)

Date : 2026-11-30 · Statut : accepté

## Contexte

Le plan initial prévoyait des minuteries BullMQ (Redis) pour les alertes de SLA.

## Décision

- Les **échéances sont des colonnes du ticket** (`response_due_at`, `resolution_due_at`), calculées
  en minutes ouvrées à la création, puis recalculées quand la priorité change ou quand le chrono reprend.
- Le **chrono de résolution s'arrête** quand le ticket est « en attente » (on attend le demandeur) ou « résolu » ;
  le temps de pause, compté en minutes ouvrées, repousse l'échéance (`sla_paused_minutes`).
- La **première réponse** est la première réponse publique d'un agent, ou le passage à « en cours » / « résolu ».
  Une note interne ou une simple affectation ne compte pas.
- Une **tâche planifiée** (`pnpm sla:check`, cron Render toutes les 5 minutes, ou `POST /api/cron/sla`
  avec `CRON_SECRET`) marque l'alerte à 75 % puis le dépassement, une seule fois chacun, les journalise
  (événements internes) et prévient : agent affecté à 75 %, agent + administrateurs au dépassement (escalade).
- **Calendrier ouvré** par structure : jours et horaires, jours fériés fixes du Mali (dont le lundi de Pâques,
  calculé) et jours ajoutés par la structure (fêtes religieuses, à date lunaire). Calcul sans bibliothèque,
  fuseau horaire de la structure respecté, changements d'heure compris.

## Pourquoi pas Redis / BullMQ

- Une seule dépendance d'infrastructure (PostgreSQL) : essai, installation sur site et sauvegardes plus simples.
- Les échéances en base se lisent et se filtrent directement (liste « SLA dépassés », tableau de bord, rapports).
- Une précision de 5 minutes suffit pour des délais exprimés en heures.

## Limites

Les nouveaux réglages s'appliquent aux tickets créés ou modifiés ensuite (pas de recalcul rétroactif).
