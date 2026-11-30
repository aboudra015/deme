#!/usr/bin/env bash
# Installation de Demè (offre Souverain) sur un serveur Linux avec Docker.
#   ./install.sh                 installation interactive
#   ./install.sh --build         construit l'image depuis les sources (au lieu de la télécharger)
# Variables pour une installation sans question : DEME_DOMAIN, DEME_TLS, et pour créer l'administrateur :
#   ORGANIZATION, ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD (sinon : page d'installation dans le navigateur).
set -euo pipefail
cd "$(dirname "$0")"

BUILD=0
[ "${1:-}" = "--build" ] && BUILD=1

say() { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

command -v docker > /dev/null || die "Docker n'est pas installé (https://docs.docker.com/engine/install/)."
docker compose version > /dev/null 2>&1 || die "Docker Compose v2 est requis (« docker compose »)."
command -v openssl > /dev/null || die "openssl est requis pour générer les secrets."

secret() { openssl rand -hex 32; }

if [ ! -f .env ]; then
  say "Configuration"
  domain="${DEME_DOMAIN:-}"
  [ -n "$domain" ] || read -rp "Adresse de Demè (ex. support.ma-structure.ml) : " domain
  [ -n "$domain" ] || die "L'adresse est obligatoire."
  tls="${DEME_TLS:-}"
  if [ -z "$tls" ]; then
    read -rp "Certificat Let's Encrypt (domaine public) ? Email de contact, ou Entrée pour un certificat interne : " tls
    tls="${tls:-internal}"
  fi
  sed -e "s|^DEME_DOMAIN=.*|DEME_DOMAIN=$domain|" \
      -e "s|^DEME_TLS=.*|DEME_TLS=$tls|" \
      -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(secret)|" \
      -e "s|^DB_PASSWORD=.*|DB_PASSWORD=$(secret)|" \
      -e "s|^AUTH_SECRET=.*|AUTH_SECRET=$(secret)|" \
      .env.example > .env
  [ -n "${DEME_VERSION:-}" ] && sed -i "s|^DEME_VERSION=.*|DEME_VERSION=$DEME_VERSION|" .env
  chmod 600 .env
  echo "Fichier .env créé (secrets aléatoires). Conservez-en une copie en lieu sûr."
else
  echo "Fichier .env existant conservé."
fi
mkdir -p "$(grep -E '^BACKUP_DIR=' .env | cut -d= -f2- || echo ./backups)"

if [ "$BUILD" = 1 ]; then
  say "Construction de l'image depuis les sources"
  ver=$(grep -E '^DEME_VERSION=' .env | cut -d= -f2-)
  docker build -t "ghcr.io/aboudra015/deme:${ver:-latest}" --build-arg DEME_VERSION="${ver:-dev}" ../..
else
  say "Téléchargement des images"
  docker compose pull
fi

say "Démarrage"
docker compose up -d

say "Attente du service (migrations de la base au premier démarrage)"
for i in $(seq 1 60); do
  if docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health 2> /dev/null | grep -q '"ok"'; then
    ok=1; break
  fi
  sleep 3
done
[ "${ok:-0}" = 1 ] || die "Le service ne répond pas. Journal : docker compose logs app"

domain=$(grep -E '^DEME_DOMAIN=' .env | cut -d= -f2-)
if [ -n "${ADMIN_EMAIL:-}" ]; then
  say "Création du premier administrateur"
  docker compose exec -T -e ORGANIZATION -e ADMIN_NAME -e ADMIN_EMAIL -e ADMIN_PASSWORD app deme create-admin
  echo "Connexion : https://$domain/login"
else
  echo
  echo "Demè est prêt. Ouvrez https://$domain pour créer la structure et le premier administrateur."
fi
echo "Sauvegardes quotidiennes dans $(grep -E '^BACKUP_DIR=' .env | cut -d= -f2-) ; guide : docs/installation-souverain.md"
