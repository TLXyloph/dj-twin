#!/bin/bash
# Runs every tests/mapping/test_*.js under jsc, then every tests/smoke/test_*.py with the repo's .venv, skipped
# if there is no .venv. Exit 1 on any FAIL or a missing ALL TESTS PASSED / ALL OK.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
SYS=/Applications/Mixxx.app/Contents/Resources/controllers
SRC="$ROOT/src/mapping"
TESTS="$ROOT/tests/mapping"
rc=0
for f in "$TESTS"/test_*.js; do
    out="$("$JSC" "$f" -- "$SYS" "$SRC" "$TESTS" 2>&1)"
    echo "$out" | grep -v -e '^PASS' -e '^ALL TESTS PASSED' -e 'Lodash is deprecated' -e 'new Deck() called without'
    pass=$(echo "$out" | grep -c '^PASS')
    if echo "$out" | grep -q '^FAIL' || ! echo "$out" | grep -q '^ALL TESTS PASSED'; then
        echo "FAILED  $(basename "$f") ($pass passed)"; rc=1
    else
        echo "ok      $(basename "$f") ($pass passed)"
    fi
done

PY="$ROOT/.venv/bin/python"
for SMOKE in "$ROOT"/tests/smoke/test_*.py; do
    if [ -x "$PY" ]; then
        # -I: isolated mode, so nothing from the working directory or the environment is imported.
        out="$("$PY" -I "$SMOKE" 2>&1)"; prc=$?
        # "restored Smart Fade ..." is smart_fade_check's own report in the restore scenarios.
        echo "$out" | grep -v -e '^ok ' -e '^ALL OK' -e '^restored Smart Fade'
        pass=$(echo "$out" | grep -c '^ok ')
        if [ "$prc" -ne 0 ] || echo "$out" | grep -q '^FAIL' || ! echo "$out" | grep -q '^ALL OK'; then
            echo "FAILED  $(basename "$SMOKE") ($pass passed)"; rc=1
        else
            echo "ok      $(basename "$SMOKE") ($pass passed)"
        fi
    else
        echo "skip    $(basename "$SMOKE") (no .venv: python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt)"
    fi
done
exit $rc
