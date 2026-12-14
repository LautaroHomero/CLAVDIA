#!/usr/bin/env bash
# Copia la base completa (schema `public`: tablas, datos e historial de
# migraciones) de un Postgres a otro. Pensado para pasar de Supabase a Neon.
#
#   SOURCE_URL=postgres://...supabase...:5432/postgres \
#   TARGET_URL=postgres://...neon (SIN -pooler)... \
#   bash scripts/copy-db.sh
#
# - SOURCE_URL: session pooler de Supabase (puerto 5432), no el de 6543.
# - TARGET_URL: conexión DIRECTA de Neon (host sin `-pooler`), base vacía.
#   No corras `npm run db:migrate` antes: la copia trae `_migrations`.
# - Necesita pg_dump/pg_restore/psql versión >= a la del servidor origen (17).
# - No modifica el origen: solo lee.
set -euo pipefail
: "${SOURCE_URL:?Falta SOURCE_URL}"
: "${TARGET_URL:?Falta TARGET_URL}"

DUMP="$(mktemp -t klavdia-XXXXXX.dump)"
trap 'rm -f "$DUMP"' EXIT

echo "1/3 Exportando origen..."
pg_dump "$SOURCE_URL" --schema=public --format=custom --no-owner --no-acl \
  --no-publications --no-subscriptions --file="$DUMP"

echo "2/3 Restaurando en destino..."
# `schema "public" already exists` es esperable y se ignora; cualquier otro error corta.
pg_restore --dbname="$TARGET_URL" --no-owner --no-acl --single-transaction \
  --use-list=<(pg_restore --list "$DUMP" | grep -v ' SCHEMA - public ') "$DUMP"

echo "3/3 Comparando filas por tabla..."
count_rows() {
  psql "$1" -Atq -c "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1" |
  while read -r t; do
    printf '%s|%s\n' "$t" "$(psql "$1" -Atq -c "SELECT count(*) FROM public.\"$t\"")"
  done
}
diff <(count_rows "$SOURCE_URL") <(count_rows "$TARGET_URL") \
  && echo "OK: mismas tablas y mismas filas en origen y destino." \
  || { echo "DIFERENCIAS: revisar antes de cambiar DATABASE_URL."; exit 1; }
