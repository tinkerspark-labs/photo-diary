#!/bin/sh
# Runs as root only long enough to match the NAS owner (PUID/PGID), then drops privileges.
set -e
if [ "$(id -u)" != "0" ]; then exec "$@"; fi  # already started as a normal user (docker --user)
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
DIR="${DATA_DIR:-/data}"
mkdir -p "$DIR"
# Fix ownership only when it is wrong (for example after PUID/PGID changed), so a normal start stays fast.
if [ "$(stat -c %u:%g "$DIR")" != "$PUID:$PGID" ]; then chown -R "$PUID:$PGID" "$DIR"; fi
exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups "$@"
