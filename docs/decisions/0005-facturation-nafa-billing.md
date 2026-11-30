# 0005 — Offres et paiement via Nafa Billing

Date : 2026-11-30 · Statut : accepté

## Décision

- **Offres** (`src/server/billing/plans.ts`) : Essai 14 jours (tout inclus) → Gratuit (2 agents, sans SLA ni rapports),
  Essentiel 25 000 FCFA / mois (5 agents), Pro 60 000 FCFA / mois (15 agents), Souverain sur devis.
  Au-delà des agents inclus : 15 000 FCFA par paquet de 5 agents.
- **Demè est un marchand de Nafa Billing.** À la première souscription, Demè crée dans Nafa la métrique `agents`
  (agrégation `max`) et les plans `deme_essentiel` / `deme_pro` (forfait payé d'avance + paquets d'agents au modèle `package`).
- **Souscrire** : client Nafa = la structure (`external_id` = identifiant du tenant), abonnement créé, première facture
  émise d'avance ; l'administrateur est redirigé vers la page de paiement Nafa (Wave / Orange Money).
- **L'offre n'est activée qu'au paiement** : webhook `invoice.paid` signé (HMAC-SHA256, horodatage ± 5 min).
  `subscription.past_due` → bandeau d'impayé ; `subscription.canceled` → retour à Gratuit.
- **Usage** : le nombre d'agents est envoyé chaque heure (événement idempotent) ; Nafa facture les paquets en fin de période.
- **Fin d'essai** : rappel 3 jours avant, puis passage automatique en Gratuit. Aucune donnée n'est supprimée.
- Tâche planifiée unique `pnpm cron` (SLA, essais, usage), toutes les 5 minutes.

## Configuration

`NAFA_API_URL`, `NAFA_API_KEY`, `NAFA_WEBHOOK_SECRET`, et dans Nafa : `webhook_url = https://<domaine-deme>/api/webhooks/nafa`.
Sans configuration, la page Abonnement affiche les offres mais le paiement en ligne est indiqué comme indisponible.

## Vérification

Testé de bout en bout avec Nafa Billing lancé en local (bac à sable Wave) : choix de l'offre Essentiel,
paiement simulé, webhook reçu, offre activée, facture marquée payée dans Demè.
