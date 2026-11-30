#!/usr/bin/env bash
# Mise à jour de Demè : sauvegarde, nouvelle image, redémarrage (les migrations s'appliquent au démarrage).
#   ./update.sh            dernière version de DEME_VERSION (.env)
#   ./update.sh 1.3.0      fige une version précise
set -euo pipefail
cd "$(dirname "$0")"
[ -n "${1:-}" ] && sed -i "s|^DEME_VERSION=.*|DEME_VERSION=$1|" .env
echo "▶ Sauvegarde avant mise à jour"
docker compose exec -T backup sh /usr/local/bin/backup.sh now
echo "▶ Nouvelle image"
docker compose pull app cron
docker compose up -d
for i in $(seq 1 60); do
  docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health 2> /dev/null | grep -q '"ok"' && { echo "✔ Mise à jour terminée : $(docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health)"; exit 0; }
  sleep 3
done
echo "✖ Le service ne répond pas après la mise à jour. Journal : docker compose logs app ; retour arrière : ./restore.sh <dernière sauvegarde> puis ./update.sh <version précédente>"
exit 1
