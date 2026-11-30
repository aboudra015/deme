# Installer Demè sur votre serveur (offre Souverain)

Ce guide s'adresse à la personne chargée de l'informatique de la structure. Il faut compter **une demi-heure**.
Toutes les données (tickets, pièces jointes, parc, comptes) restent sur votre serveur.

## 1. Ce qu'il vous faut

| | Minimum | Conseillé |
|---|---|---|
| Serveur | Linux 64 bits (Ubuntu 22.04/24.04, Debian 12) | machine dédiée ou virtuelle |
| Processeur / mémoire | 2 cœurs, 2 Go | 4 cœurs, 4 Go |
| Disque | 20 Go | 50 Go (sauvegardes comprises) |
| Logiciels | Docker Engine 24+ avec Docker Compose v2, `openssl` | |
| Réseau | ports 80 et 443 joignables par les utilisateurs | |

Un **nom d'adresse** pour Demè : soit un domaine public (`support.mairie-kati.ml`, avec un enregistrement DNS
vers le serveur), soit un nom d'intranet (`deme.intranet.local`) déclaré dans votre DNS interne.

Installer Docker sur Ubuntu ou Debian :

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # puis se déconnecter et se reconnecter
```

## 2. Installation

```bash
git clone https://github.com/aboudra015/deme.git
cd deme/deploy/souverain
./install.sh
```

Le script vous demande :

1. **l'adresse de Demè** (sans `https://`) ;
2. **le type de certificat** :
   - un **email** → certificat Let's Encrypt gratuit et renouvelé tout seul (domaine public, ports 80 et 443 ouverts sur Internet) ;
   - **Entrée** → certificat **interne** (intranet sans accès Internet entrant ; voir § 5).

Il crée le fichier `.env` avec des mots de passe aléatoires, télécharge les images, démarre Demè et attend
qu'il réponde. Ouvrez ensuite `https://<votre adresse>` : la page **Installation de Demè** vous fait créer
la structure et le premier compte administrateur. Les inscriptions se ferment ensuite : chacun entre sur invitation
(Paramètres > Inviter).

> **Gardez une copie du fichier `.env`** en lieu sûr (coffre de mots de passe, clé USB chiffrée) :
> sans lui, les sauvegardes ne peuvent pas être restaurées sur un autre serveur.

### Installation sans question (scripts, plusieurs sites)

```bash
DEME_DOMAIN=support.mairie-kati.ml DEME_TLS=it@mairie-kati.ml \
ORGANIZATION="Mairie de Kati" ADMIN_NAME="Awa Diallo" ADMIN_EMAIL=awa@mairie-kati.ml ADMIN_PASSWORD='…' \
./install.sh
```

Sans accès à GitHub Container Registry, `./install.sh --build` construit l'image depuis les sources.

## 3. Ce qui tourne

| Service | Rôle |
|---|---|
| `proxy` (Caddy) | HTTPS, compression ; seul service exposé (ports 80/443) |
| `app` | Demè ; applique les mises à jour de la base à chaque démarrage |
| `cron` | toutes les 5 minutes : délais SLA, relances des webhooks |
| `db` (PostgreSQL 16) | la base, jamais exposée sur le réseau |
| `backup` | une sauvegarde par jour (02 h par défaut), conservée 14 jours |

Commandes utiles (dans `deploy/souverain`) :

```bash
docker compose ps                 # état des services
docker compose logs -f app        # journal de l'application
docker compose restart app        # redémarrer Demè
curl -k https://localhost/api/health   # santé : {"status":"ok","version":…}
```

L'application utilise un rôle PostgreSQL **ordinaire** (ni super-utilisateur ni contournement de la sécurité
par ligne) et le serveur tourne sous un utilisateur sans privilèges.

## 4. Sauvegardes et restauration

Les sauvegardes sont dans `deploy/souverain/backups/` (`deme-AAAAMMJJ-HHMMSS.dump`). Elles contiennent
**tout** Demè, pièces jointes comprises. Réglages dans `.env` : `BACKUP_HOUR`, `BACKUP_KEEP_DAYS`, `BACKUP_DIR`.

```bash
docker compose exec backup sh /usr/local/bin/backup.sh now   # sauvegarde immédiate
./restore.sh deme-20261130-020000.dump                       # restauration (remplace la base actuelle)
```

**Copiez les sauvegardes hors du serveur** : un disque qui lâche emporte aussi les sauvegardes qui s'y trouvent.
Par exemple, chaque nuit vers un NAS ou un autre site :

```bash
# crontab -e (serveur Demè), à 03 h :
0 3 * * * rsync -a --delete /chemin/deme/deploy/souverain/backups/ nas:/sauvegardes/deme/
```

**Testez une restauration** une fois par trimestre sur une machine de test : une sauvegarde jamais relue n'est pas
une sauvegarde.

### Déménager sur un nouveau serveur

1. Installez Docker sur le nouveau serveur et copiez-y le dossier `deploy/souverain` **avec le fichier `.env`**.
2. `./install.sh` (le `.env` existant est conservé), puis `./restore.sh <dernière sauvegarde>`.
3. Faites pointer l'adresse (DNS) vers le nouveau serveur.

## 5. Intranet : certificat interne

Avec `DEME_TLS=internal`, Caddy signe le certificat avec sa propre autorité. Les navigateurs afficheront une alerte
tant que cette autorité n'est pas installée sur les postes. Récupérez-la :

```bash
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./deme-autorite.crt
```

puis déployez `deme-autorite.crt` dans les « Autorités de certification racines de confiance » des postes
(stratégie de groupe Windows, ou double-clic > Installer le certificat). Sur Android et iPhone :
Paramètres > Sécurité > Installer un certificat.

## 6. Mises à jour

```bash
./update.sh          # dernière version publiée
./update.sh 1.4.0    # ou une version précise
```

Le script fait une **sauvegarde**, télécharge la nouvelle image et redémarre ; les mises à jour de la base
s'appliquent au démarrage. En cas de problème : `./restore.sh <sauvegarde d'avant>` puis `./update.sh <version précédente>`.

Pour ne jamais changer de version sans le décider, fixez `DEME_VERSION=1.4.0` dans `.env`.

## 7. Emails et WhatsApp (facultatif)

Par défaut, les emails sont seulement écrits dans le journal (`MAIL_DRIVER=log`). Pour les envoyer réellement,
renseignez `MAIL_DRIVER=postmark`, `POSTMARK_SERVER_TOKEN` et `MAIL_FROM` dans `.env`, puis `docker compose up -d`.

Le canal WhatsApp demande un compte Meta Business au nom de la structure : variables `WHATSAPP_*` de `.env`
et `docs/decisions/0008-whatsapp-et-application-mobile.md`.

## 8. En cas de problème

| Symptôme | À vérifier |
|---|---|
| `install.sh` attend puis échoue | `docker compose logs app` : mot de passe de base, migrations |
| Le navigateur ne joint pas Demè | DNS de l'adresse, ports 80/443 du pare-feu, `docker compose ps` (proxy démarré ?) |
| Alerte de certificat | certificat interne : installer l'autorité (§ 5) ; Let's Encrypt : le domaine doit être public |
| « Inscriptions fermées » | normal après l'installation : inviter depuis Paramètres |
| Mot de passe administrateur perdu | contactez votre interlocuteur Demè (pas encore de réinitialisation en libre-service) |

Pour toute demande d'aide, précisez la version (`curl -k https://localhost/api/health`) et joignez
le résultat de `docker compose logs --tail 200 app`.
