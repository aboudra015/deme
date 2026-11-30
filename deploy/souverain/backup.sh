#!/bin/sh
# Sauvegardes de la base Demè (tickets, pièces jointes, parc… tout est en base).
#   backup.sh daemon   : une sauvegarde par jour à BACKUP_HOUR, conservation BACKUP_KEEP_DAYS jours (service « backup »)
#   backup.sh now      : sauvegarde immédiate (docker compose exec backup sh /usr/local/bin/backup.sh now)
#   backup.sh restore <fichier> : restauration (utiliser ./restore.sh, qui arrête l'application avant)
# Le super-utilisateur est nécessaire : la RLS forcée empêcherait le rôle applicatif de tout lire.
set -eu
DIR=${BACKUP_PATH:-/backups}
DB=${DEME_DB:-deme}
OWNER=${DEME_DB_OWNER:-deme}

backup_now() {
  name="deme-$(date +%Y%m%d-%H%M%S).dump"
  pg_dump --format=custom --compress=6 --dbname="$DB" --file="$DIR/.$name.part"
  mv "$DIR/.$name.part" "$DIR/$name"
  # Contrôle : le fichier se relit (table des matières).
  pg_restore --list "$DIR/$name" > /dev/null
  find "$DIR" -name 'deme-*.dump' -type f -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
  echo "$(date '+%F %T') sauvegarde $name ($(du -h "$DIR/$name" | cut -f1))"
}

case "${1:-now}" in
  now)
    backup_now
    ;;
  daemon)
    echo "Sauvegarde quotidienne à ${BACKUP_HOUR:-02} h, conservation ${BACKUP_KEEP_DAYS:-14} jours, dans $DIR"
    while true; do
      today=$(date +%F)
      if [ "$(date +%H)" = "${BACKUP_HOUR:-02}" ] && [ ! -f "$DIR/.done-$today" ]; then
        if backup_now; then
          rm -f "$DIR"/.done-*
          touch "$DIR/.done-$today"
        fi
      fi
      sleep 300
    done
    ;;
  restore)
    file="${2:?fichier de sauvegarde attendu}"
    [ -f "$DIR/$file" ] || file=$(basename "$file")
    [ -f "$DIR/$file" ] || { echo "Sauvegarde introuvable : $file"; exit 1; }
    echo "Restauration de $file…"
    dropdb --if-exists --force "$DB"
    createdb --owner="$OWNER" "$DB"
    # En super-utilisateur (la RLS forcée refuserait les lignes au rôle applicatif) ; la sauvegarde
    # rétablit elle-même le propriétaire « deme » de chaque objet.
    pg_restore --dbname="$DB" --exit-on-error "$DIR/$file"
    echo "Restauration terminée."
    ;;
  *)
    echo "Usage : backup.sh now | daemon | restore <fichier>"
    exit 2
    ;;
esac
