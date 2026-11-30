# Demè — règles du projet

Demè est un service desk ITIL 4 en SaaS multi-organisation pour les PME et structures d'Afrique de l'Ouest :
interface en français d'abord, tarifs en FCFA, paiement mobile money (via Nafa Billing), essai de 14 jours.

@AGENTS.md

## Pile

- Next.js 16 (App Router, Server Actions), React 19, Tailwind CSS 4, TypeScript strict.
- PostgreSQL 16 + Drizzle ORM (`src/db/schema.ts`), migrations SQL dans `drizzle/`.
- Better Auth (email + mot de passe) : `src/lib/auth.ts`, session côté serveur : `src/lib/session.ts`.
- Tests : Vitest (`tests/`) sur une vraie base PostgreSQL. CI : GitHub Actions. Hébergement : Render (`render.yaml`), Docker pour l'offre Souverain.

## Règles non négociables

1. **Isolation des clients.** Toute table métier porte `tenant_id`, la RLS y est activée ET forcée par une
   migration, et la table est listée dans `TENANT_TABLES`. On n'y accède QUE dans `withTenant(tenantId, tx => …)`.
   Jamais de requête sur une table par tenant hors de ce contexte. `tests/rls.test.ts` doit rester vert.
   Exceptions : les tables globales `user` et `invitations` (lues avant de connaître le tenant) portent `tenant_id`
   sans RLS — toute requête dessus filtre explicitement par tenant (voir `GLOBAL_TABLES_WITH_TENANT`).
2. **Rôle PostgreSQL ordinaire.** L'application ne se connecte jamais avec un rôle SUPERUSER ou BYPASSRLS
   (le script de migration refuse de démarrer sinon).
3. **Autorisation côté serveur.** Chaque page, action serveur et route protégée appelle `requireUser()`
   et dérive le tenant de la session — jamais d'un paramètre envoyé par le client.
4. **Inscription.** Un compte est toujours créé avec sa structure par `createTenantWithAdmin()` ;
   la route publique `/api/auth/sign-up/email` reste désactivée.
5. **Textes.** Aucun texte d'interface en dur : tout passe par `src/i18n/messages.ts` (fr de référence, en obligatoire).
6. **Légèreté.** Pages rapides sur 3G : pas de police web, pas de bibliothèque lourde sans justification.
7. **Tests.** Chaque fonctionnalité livre ses tests Vitest ; une modification du schéma livre sa migration
   (`pnpm db:generate`, ou `drizzle-kit generate --custom` pour du SQL manuel comme la RLS).

## Commandes

```bash
pnpm dev            # serveur de développement (http://localhost:3000)
pnpm db:migrate     # applique les migrations sur DATABASE_URL
pnpm db:seed        # démo : demo@ (admin), agent@ (agent), employe@deme.africa (demandeuse) / demo-deme-2026
pnpm cron           # tâche planifiée (5 min) : SLA, fins d'essai, usage Nafa, relances webhooks
pnpm sla:check      # surveillance SLA seule
pnpm test           # tests (base DATABASE_URL suffixée _test, ou TEST_DATABASE_URL)
pnpm lint && pnpm typecheck && pnpm build
```

## Conventions

- Code et noms techniques en anglais ; commentaires, messages d'erreur et documentation en français.
- Logique métier dans `src/server/` (testable sans Next), pages et actions dans `src/app/`.
- Toute action passe par un `Actor` ({ userId, tenantId, role }) construit depuis `requireUser()`.
- Emails : `sendMail()` uniquement (jamais d'appel direct à un fournisseur), envoyés après la transaction et sans faire
  échouer l'action ; le sujet porte toujours `[#n]`. Réception : `src/server/inbound-email.ts`.
- Tickets : règles ITIL (priorité, transitions) dans `src/server/tickets/rules.ts`, chaque changement journalisé dans `ticket_events`.
- SLA : échéances en colonnes du ticket, calcul ouvré pur dans `src/server/sla/calendar.ts`, mise à jour via `slaChanges()`
  dans chaque modification de ticket, surveillance par `pnpm sla:check` (voir `docs/decisions/0004`).
- Base de connaissances : `src/server/kb.ts` ; recherche plein texte PostgreSQL (`french`) via la colonne générée `search`.
  Les demandeurs ne voient que les articles publiés ET publics.
- Rapports : `src/server/reports.ts` (agents et admins) ; graphiques SVG sans bibliothèque dans `src/components/charts.tsx`.
  CSV : séparateur « ; », BOM UTF-8, cellules commençant par = + - @ neutralisées.
- Catalogue de services : `src/server/catalog.ts` ; champs décrits en texte « Libellé | type | obligatoire | options »,
  réponses validées côté serveur et stockées dans `tickets.form_data`. Offres Essentiel et plus (`features(plan).catalog`).
- Approbations : `ticket_approvals`, unanimité requise, un refus (motif obligatoire) annule le ticket ; le SLA démarre
  à l'approbation (statut `awaiting_approval` en pause). Changements normaux/urgents : CAB = tous les admins.
- Changements et problèmes : réservés aux agents et à l'offre Pro (`features(plan).itil`). Résoudre un problème
  résout ses incidents rattachés en y copiant le contournement. Voir `docs/decisions/0006`.
- Parc (CMDB légère) : `src/server/assets.ts` (actifs, relations, actifs d'un ticket et actifs impactés par CTE récursive),
  import GLPI dans `src/server/glpi-import.ts` (CSV fr/en, simulation, réimport sans doublon via `external_id`).
  Gestion réservée aux agents ; un demandeur ne rattache que ses propres équipements. Offres Essentiel et plus
  (`features(plan).assets`). Voir `docs/decisions/0007`.
- WhatsApp : `src/server/whatsapp/` ; un numéro Demè partagé, expéditeur reconnu par `user.phone` (vérifié : la personne
  envoie depuis son WhatsApp le code affiché dans « Mon profil »). Webhook `/api/webhooks/whatsapp` signé (WHATSAPP_APP_SECRET),
  dédoublonné par `whatsapp_messages`. Notifications relayées par `notifyWhatsApp()` depuis `notifications.ts` : message libre
  dans les 24 h, sinon modèle WHATSAPP_TEMPLATE. Pilote `memory` en test. Offres Essentiel et plus (`features(plan).whatsapp`).
- Réseau instable : `experimental.useOffline` (actions renvoyées au retour du réseau) et clé d'envoi `submissionKey`
  pour toute création qu'un renvoi ne doit pas dupliquer. Service worker `public/sw.js` : page `/offline` et fichiers
  statiques seulement, jamais les données. Voir `docs/decisions/0008`.
- Satisfaction : `src/server/satisfaction.ts` ; enquête préparée à la résolution (`notifyResolved`), lien `/survey/<tenantId>.<secret>`
  sans connexion (seule l'empreinte SHA-256 est stockée), note « 1 » à « 5 » acceptée sur WhatsApp. Jamais pour un agent.
- Page d'état : `src/server/status-page.ts` ; l'état d'un service découle de ses incidents en cours (jamais saisi).
  Page publique `/status/<slug>` seulement si `tenants.status_page_public` ; jamais de lien vers un ticket interne.
- API REST : `src/server/api/` (logique testable sans Next), routes fines dans `src/app/api/v1/`. Clé `deme_<tenant>_<secret>`
  hachée, agit au nom de l'administrateur qui l'a créée ; portée read/write ; 120 requêtes/min ; `Idempotency-Key` ;
  description `/api/v1/openapi.json` générée depuis les énumérations du schéma. Offre Pro (`features(plan).api`).
- Automatisations : `src/server/automation.ts` ; règles appliquées dans la transaction de `createTicket` (première règle active
  qui correspond ; un choix explicite d'agent n'est jamais remplacé ; événement `rule_applied`). Réponses types avec variables
  {demandeur} {numero} {titre} {agent} ; leur statut est relu en base à l'envoi. Offres Essentiel et plus (`features(plan).automation`).
- Webhooks sortants : `src/server/webhooks.ts` ; `emitEvent()` APRÈS la transaction (comme les notifications), livraisons en base,
  signature `Deme-Signature: t=…,v1=HMAC(secret, "t.corps")`, relances par `pnpm cron`, désactivation après 15 échecs.
  SSRF : HTTPS seulement et adresses privées refusées à la connexion (`safeLookup`). Tests : `WEBHOOKS_DISPATCH=manual`. Offre Pro.
- Édition Souverain : `DEME_EDITION=souverain` (`src/server/edition.ts`) : une seule structure (inscription fermée après la
  première, verrou consultatif), offre `souverain`, ni essai ni facturation. Image Docker (`Dockerfile`, sortie `standalone`,
  scripts regroupés par esbuild dans `dist/`), installation dans `deploy/souverain/` (Caddy, cron, sauvegardes `pg_dump`
  en super-utilisateur car la RLS est forcée). `/api/health` public. Essai d'installation complet : `deploy/souverain/ci-test.sh` (CI).
- Offres et facturation : `src/server/billing/` ; fonctions par offre via `features(plan)` (SLA, rapports, catalogue, parc, WhatsApp, satisfaction, page d'état, automatisations, ITIL, API et webhooks),
  limite d'agents via `canAddStaff()`. Une offre payante n'est activée qu'au webhook `invoice.paid` de Nafa Billing.
- Une fonctionnalité par branche, commits courts et explicites, pull request relue avant fusion.
- Décisions d'architecture notées dans `docs/decisions/`.
