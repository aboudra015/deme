#!/usr/bin/env bash
# Essai complet de l'installation Souverain (CI) : installation, HTTPS, administrateur, sauvegarde, restauration.
set -euo pipefail
cd "$(dirname "$0")"
step() { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*"; docker compose logs --tail 80; exit 1; }

rm -f .env
step "Installation (construction de l'image depuis les sources)"
DEME_DOMAIN=localhost DEME_TLS=internal DEME_VERSION=ci \
ORGANIZATION="Mairie de Test" ADMIN_NAME="Awa Diallo" ADMIN_EMAIL=awa@mairie-test.ml ADMIN_PASSWORD=motdepasse-solide \
  ./install.sh --build

step "HTTPS par le proxy"
for i in $(seq 1 30); do curl -skf https://localhost/api/health > /tmp/health.json && break; sleep 2; done
cat /tmp/health.json; echo
grep -q '"edition":"souverain"' /tmp/health.json || fail "santé ou édition inattendue"
code=$(curl -sk -o /dev/null -w '%{http_code} %{redirect_url}' https://localhost/)
echo "/ → $code"; [[ "$code" == 307*"/login" ]] || fail "la page d'accueil devrait renvoyer vers /login"
curl -sk https://localhost/signup | grep -q "Inscriptions fermées" || fail "l'inscription devrait être fermée"

step "Sécurité de l'installation"
uid=$(docker compose exec -T app id -u); echo "uid du serveur : $uid"; [ "$uid" != "0" ] || fail "le serveur tourne en root"
roles=$(docker compose exec -T db psql -U postgres -tAc "select rolsuper::text||rolbypassrls::text from pg_roles where rolname='deme'")
echo "rôle deme (superuser, bypassrls) : $roles"; [ "$roles" = "falsefalse" ] || fail "rôle applicatif trop puissant"
docker compose exec -T app deme create-admin && fail "une seconde structure a pu être créée" || echo "Seconde structure refusée : OK"

step "Sauvegarde"
docker compose exec -T backup sh /usr/local/bin/backup.sh now
file=$(ls -1 backups/deme-*.dump | tail -1); echo "$file"

step "Restauration sur une base modifiée"
docker compose exec -T db psql -U postgres -d deme -c "update tenants set name='Modifié après sauvegarde'"
./restore.sh "$(basename "$file")" --yes
for i in $(seq 1 60); do docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health 2> /dev/null | grep -q '"ok"' && break; sleep 2; done
name=$(docker compose exec -T db psql -U postgres -d deme -tAc "select name from tenants")
echo "structure après restauration : $name"; [ "$name" = "Mairie de Test" ] || fail "la restauration n'a pas rétabli les données"
forced=$(docker compose exec -T db psql -U postgres -d deme -tAc "select count(*) from pg_class where relname='tickets' and relrowsecurity and relforcerowsecurity")
[ "$forced" = "1" ] || fail "la RLS n'est plus forcée après restauration"
curl -skf https://localhost/api/health > /dev/null || fail "service indisponible après restauration"

step "Tâche planifiée"
sleep 5
docker compose logs cron | grep -q "SLA :" || fail "la tâche planifiée n'a pas tourné"

step "Installation Souverain validée"
docker compose down -v
