#!/usr/bin/env bash
# Restauration d'une sauvegarde : ./restore.sh deme-20261130-020000.dump (fichier du dossier des sauvegardes).
# L'application est arrêtée pendant l'opération ; la base actuelle est REMPLACÉE.
set -euo pipefail
cd "$(dirname "$0")"
file="${1:?Usage : ./restore.sh <fichier .dump du dossier des sauvegardes>}"
if [ "${2:-}" != "--yes" ]; then
  read -rp "La base actuelle sera remplacée par $file. Continuer ? (oui/non) " answer
  [ "$answer" = "oui" ] || { echo "Annulé."; exit 1; }
fi
docker compose stop app cron proxy
docker compose exec -T backup sh /usr/local/bin/backup.sh restore "$(basename "$file")"
docker compose start app cron proxy
echo "✔ Restauration terminée."
