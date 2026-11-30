# 0007 — Parc informatique (CMDB légère) et import GLPI

Date : 2026-11-30 · Statut : accepté

## Contexte

Beaucoup de structures ciblées tiennent déjà leur inventaire dans GLPI (ou dans un tableur). Elles attendent d'un
service desk qu'il sache sur quel matériel porte un ticket et ce qu'une panne entraîne, sans la lourdeur d'une CMDB complète.

## Décision

- **Un actif = une ligne de `assets`** avec quelques colonnes fixes : numéro d'inventaire (unique par structure),
  type, statut (en service, en stock, en maintenance, retiré), série, fabricant, modèle, lieu, personne attribuée,
  dates d'achat et de fin de garantie. Pas d'attributs dynamiques ni de classes de CI.
- **Relations** (`asset_relations`) : « dépend de », « est relié à », « est installé sur ». Les actifs impactés
  par un ticket sont ceux qui dépendent, jusqu'à 3 niveaux, d'un actif rattaché (CTE récursive PostgreSQL).
- **Rattachement aux tickets** (`ticket_assets`) journalisé dans l'historique du ticket. Les agents rattachent
  n'importe quel actif ; un demandeur peut désigner l'un de ses équipements à la création ou sur son ticket.
- **Import GLPI par CSV**, pas par l'API GLPI : l'export CSV d'une liste existe dans toutes les versions,
  ne demande aucun accès réseau entre les serveurs et convient aux GLPI hébergés en interne. En-têtes français
  ou anglais, séparateur et encodage (UTF-8 / Windows-1252) détectés. Mode simulation par défaut.
  Rapprochement : ID GLPI (`external_id` = `glpi:<type>:<id>`), puis numéro d'inventaire, puis numéro de série ;
  deux objets GLPI distincts ne sont jamais fusionnés. Les utilisateurs GLPI sont rapprochés par nom
  (« NOM Prénom » accepté), email ou identifiant ; sinon l'actif reste non attribué et le rapport les liste.
- **Offres** : parc dès Essentiel (et pendant l'essai).

## Conséquences

Pas d'historique détaillé des modifications d'un actif (seule la date de mise à jour est conservée) ; à ajouter
si les clients le demandent. Pas d'inventaire automatique par agent : l'import GLPI (alimenté par GLPI Agent ou
FusionInventory) en tient lieu.
