#!/bin/bash
# Looks for mistakes, not for style, in JavaScript, TypeScript, Python and shell scripts, whether catalogue.json is as its writer makes it, and whether a file got too long. Any finding fails.
# Needs: npm ci --prefix ci, ruff from ci/requirements.txt, shellcheck.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
bad=0
ci/node_modules/.bin/oxlint -c .oxlintrc.json --deny-warnings . || bad=1
node ci/catalogue.mjs || bad=1
node ci/length.mjs || bad=1
ruff check --no-cache --config ci/ruff.toml . || bad=1
mapfile -t scripts < <(git grep -lE '^#!.*\b(ba)?sh$')
shellcheck --severity=warning "${scripts[@]}" || bad=1
exit $bad
