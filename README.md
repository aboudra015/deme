# Demè — l'aide IT qui répond

Service desk ITIL 4 en SaaS pour les PME, administrations, écoles et ONG d'Afrique de l'Ouest.
En français d'abord, tarifé en FCFA, avec un essai gratuit de 14 jours.

## Démarrer en local

Prérequis : Node.js 22, pnpm 10, PostgreSQL 16 (ou Docker).

```bash
pnpm install
cp .env.example .env        # puis renseigner BETTER_AUTH_SECRET
pnpm db:migrate
pnpm db:seed                # démo : demo@, agent@, employe@deme.africa / demo-deme-2026
pnpm dev
```

Avec Docker uniquement : `docker compose up --build`, puis http://localhost:3000.

> Le rôle PostgreSQL utilisé par l'application ne doit être ni SUPERUSER ni BYPASSRLS :
> l'isolation entre clients repose sur la Row-Level Security. Voir `docker/init.sql`.

## Tests

```bash
createdb -O deme deme_test  # une fois
pnpm test
```

## Emails

Sans configuration, les emails s'affichent dans les journaux du serveur. Pour les envoyer et recevoir
réellement, créer un serveur Postmark puis renseigner `MAIL_DRIVER=postmark`, `POSTMARK_SERVER_TOKEN`, `MAIL_FROM`,
`INBOUND_EMAIL_ADDRESS` et `INBOUND_EMAIL_SECRET`, et déclarer le webhook entrant
`https://<domaine>/api/inbound/postmark?token=<INBOUND_EMAIL_SECRET>`. Détails : `docs/decisions/0003`.

## Tâche planifiée

`pnpm cron` vérifie les SLA, gère les fins d'essai et envoie l'usage à Nafa Billing. Le blueprint Render l'exécute
toutes les 5 minutes (service `deme-cron`). Autre planificateur : `POST /api/cron/sla` avec l'en-tête `Authorization: Bearer <CRON_SECRET>`.

## Paiement (Nafa Billing)

Renseigner `NAFA_API_URL`, `NAFA_API_KEY` (clé `nafa_sk_…` de Nafa, Paramètres) et `NAFA_WEBHOOK_SECRET`, puis déclarer
dans Nafa l'URL de webhook `https://<domaine>/api/webhooks/nafa`. Détails : `docs/decisions/0005`.

## Déployer sur Render

[![Déployer sur Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/aboudra015/deme)

1. Dans Render : **New → Blueprint**, choisir ce dépôt (ou le bouton ci-dessus). `render.yaml` crée le site,
   la tâche planifiée (toutes les 5 minutes) et la base PostgreSQL 16, dans la région de Francfort.
2. Aux questions sur les variables `sync: false`, tout peut rester vide pour un essai : l'adresse publique est
   celle de Render (`RENDER_EXTERNAL_URL`), les emails et WhatsApp sont écrits dans le journal.
3. Les migrations s'appliquent à chaque démarrage. Avec `DEME_DEMO=true` (valeur par défaut du Blueprint), la
   structure de démonstration est chargée : comptes `demo@` (admin), `agent@` (agent) et `employe@deme.africa`
   (demandeuse), mot de passe **`DEMO_PASSWORD`**, généré par Render (service `deme` → Environment).
4. Pour la production : `DEME_DEMO=false`, un domaine personnalisé dans `BETTER_AUTH_URL`, `MAIL_DRIVER=postmark`.

## Avancement

- [x] Sprint 0 — socle : multi-tenant avec RLS, inscription d'une structure avec essai de 14 jours, connexion, i18n fr/en, CI, déploiement
- [x] Sprint 1 — tickets ITIL : incidents et demandes, priorité impact × urgence, cycle de vie, affectation, commentaires et notes internes, pièces jointes, historique complet
- [x] Sprint 2 — utilisateurs et invitations, notifications email, création de tickets par email avec rattachement des réponses
- [x] Sprint 3 — délais de service (SLA) : heures ouvrées et jours fériés du Mali, pause en attente, alertes à 75 %, escalade au dépassement
- [x] Sprint 4 — base de connaissances (recherche plein texte, suggestions à la saisie d'un ticket), rapports et export CSV
- [x] Sprint 5 — offres (Gratuit, Essentiel, Pro, Souverain), fin d'essai, paiement Wave / Orange Money via Nafa Billing
- [x] Sprint 6 — catalogue de services à formulaires dynamiques avec approbation, gestion des changements (CAB, calendrier, risques, conflits), gestion des problèmes (incidents rattachés, résolution en cascade)
- [x] Sprint 7 — parc informatique (CMDB légère) : actifs, attribution, garanties, relations et actifs impactés, rattachement aux tickets, import CSV depuis GLPI
- [x] Sprint 8 — canal WhatsApp (tickets, réponses, photos et notes vocales, notifications), application installable (PWA), mode hors ligne et envois sans doublon
- [x] Sprint 9 — enquêtes de satisfaction (lien sans connexion ou note par WhatsApp, CSAT dans les rapports), page d'état des services (interne et publique), API REST v1 avec clés et description OpenAPI
- [x] Sprint 10 — règles de routage (équipe, agent le moins chargé, priorité), réponses types avec variables, webhooks sortants signés avec relances et protection SSRF
- [x] Sprint 11 — offre Souverain : édition une structure sans facturation, image Docker (serveur autonome, utilisateur sans privilèges), installation en une commande avec HTTPS, tâche planifiée, sauvegardes quotidiennes et restauration, mises à jour, guide `docs/installation-souverain.md`, installation testée de bout en bout en CI
- [ ] Sprint 12 — mot de passe oublié, double authentification (2FA) et journal d'audit administrateur

Voir `CLAUDE.md` pour les règles du projet.
