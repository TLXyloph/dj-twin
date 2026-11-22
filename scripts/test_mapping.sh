#!/bin/bash
# Runs every tests/mapping/test_*.js under jsc. Exit 1 on any FAIL or missing ALL TESTS PASSED.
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
exit $rc
