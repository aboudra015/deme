#!/bin/sh
# Point d'entrée de l'image Demè.
set -e

case "${1:-web}" in
  web)
    # Migrations idempotentes à chaque démarrage, puis le serveur.
    node dist/migrate.mjs
    exec node server.js
    ;;
  cron)
    # Tâche planifiée toutes les 5 minutes (SLA, relances des webhooks…). Une erreur n'arrête pas la boucle.
    echo "Tâche planifiée : toutes les ${CRON_INTERVAL_SECONDS:-300} s"
    while true; do
      node dist/cron.mjs || echo "La tâche planifiée a échoué ; nouvel essai au prochain passage."
      sleep "${CRON_INTERVAL_SECONDS:-300}"
    done
    ;;
  migrate)
    exec node dist/migrate.mjs
    ;;
  create-admin)
    exec node dist/create-admin.mjs
    ;;
  *)
    exec "$@"
    ;;
esac
