#!/bin/bash
# Deploys src/mapping/* into Mixxx's controllers dir. Usage: deploy_mapping.sh [--dry-run]
# Exit codes: 2 Mixxx is running, 3 no controllers dir, 4 the mapping tests fail.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
S="$HOME/Library/Containers/org.mixxx.mixxx/Data/Library/Application Support/Mixxx"
DEST="$S/controllers"
SKIN="$S/skins/LateNightPhrase/skin.xml"
BACKUP="$HOME/Mixxx-2.5.6-backup-2026-10-31/pre-deploy-$(date +%Y-%m-%d)"  # one per day
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1

# Mixxx auto-reloads controller scripts on change, so a broken mapping must never reach it.
if ! "$ROOT/scripts/test_mapping.sh"; then echo "mapping tests failed: not deploying"; exit 4; fi

if pgrep -fl -i mixxx >/dev/null; then echo "Mixxx is running"; exit 2; fi

if [ ! -d "$DEST" ]; then echo "Mixxx controllers dir not found: $DEST"; exit 3; fi

# Without the brain state controls in the skin, the virtual brain stays off and the twin can't
# read the board's state. patch_skin.py (run by hand, with Mixxx closed) adds them.
if [ -f "$SKIN" ]; then
    MISSING="$(python3 -I "$ROOT/scripts/patch_skin.py" "$SKIN" --check 2>&1 || true)"
else
    MISSING="(skin not found)"
fi
if [ -n "$MISSING" ]; then
    echo "WARNING: $SKIN lacks these [PhraseCounter] controls:"
    echo "$MISSING" | sed 's/^/    /'
    echo "Fix, with Mixxx closed: python3 -I \"$ROOT/scripts/patch_skin.py\" \"$SKIN\""
fi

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
