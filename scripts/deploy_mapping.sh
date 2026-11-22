#!/bin/bash
# Deploys src/mapping/* into Mixxx's controllers dir. Usage: deploy_mapping.sh [--dry-run]
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$HOME/Library/Containers/org.mixxx.mixxx/Data/Library/Application Support/Mixxx/controllers"
BACKUP="$HOME/Mixxx-2.5.6-backup-2026-10-31/pre-iac-virtual-2026-11-21"
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1

if pgrep -fl -i mixxx >/dev/null; then echo "Mixxx is running"; exit 2; fi

if [ ! -d "$DEST" ]; then echo "Mixxx controllers dir not found: $DEST"; exit 3; fi

if [ "$DRY" = 1 ]; then
    [ -d "$BACKUP" ] || echo "would back up $DEST -> $BACKUP"
    for f in "$ROOT"/src/mapping/*; do echo "would copy $f -> $DEST/"; done
    exit 0
fi
if [ ! -d "$BACKUP" ]; then
    # Copy to a temp folder, then rename, so a failed copy never leaves a partial backup.
    TMP="$BACKUP.tmp.$$"
    trap 'rm -rf "$TMP"' EXIT  # only on failure below; cleared after the mv
    mkdir -p "$TMP"
    cp -R "$DEST/." "$TMP/" || { echo "backup copy failed"; exit 1; }
    mv "$TMP" "$BACKUP"
    trap - EXIT
    echo "backed up to $BACKUP"
fi
for f in "$ROOT"/src/mapping/*; do cp "$f" "$DEST/"; echo "copied $(basename "$f")"; done
