#!/bin/sh
# Premier démarrage de PostgreSQL : rôle applicatif ordinaire (ni SUPERUSER ni BYPASSRLS) propriétaire de la base.
# L'isolation par Row-Level Security reste ainsi active pour l'application (règle n° 2 du projet).
set -e
psql -v ON_ERROR_STOP=1 --username postgres --set=pw="$DEME_DB_PASSWORD" <<'SQL'
CREATE ROLE deme LOGIN PASSWORD :'pw' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE deme OWNER deme;
SQL
