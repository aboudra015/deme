# 0001 — Isolation des clients par Row-Level Security PostgreSQL

Date : 2026-11-30 · Statut : accepté

## Contexte

Demè héberge les données de nombreuses structures dans une même base. Une fuite entre clients
(un ticket d'une banque visible par une école) serait rédhibitoire, notamment pour les banques
et administrations soumises aux exigences BCEAO et APDP.

## Décision

- Une seule base, une colonne `tenant_id` sur chaque table métier.
- Row-Level Security PostgreSQL activée et **forcée** sur ces tables, avec une politique
  `tenant_id = app_current_tenant()`.
- L'application pose `app.tenant_id` en début de transaction via `withTenant()` ; sans ce contexte,
  aucune ligne n'est visible ni modifiable.
- L'application se connecte avec un rôle ordinaire (ni SUPERUSER ni BYPASSRLS) ; la migration refuse de démarrer sinon.
- Les tables d'authentification et `tenants` restent globales : elles sont lues avant que le tenant soit connu.

## Conséquences

- Un oubli de filtre `where tenant_id = …` dans le code ne provoque pas de fuite : la base filtre d'elle-même.
- Chaque nouvelle table métier exige une migration RLS et son ajout à `TENANT_TABLES` (vérifié par les tests).
- L'offre Souverain (base dédiée) reste possible sans changer le code.
