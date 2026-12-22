#!/bin/bash
# Tests src/claims/claims.ts and keeps it as released/claims-<first 8 of sha256>.ts. A released file is never changed.
set -euo pipefail
cd "$(dirname "$0")"
node --test test/*.test.mjs > /tmp/claims-release.$$ 2>&1 || { grep "^✖" /tmp/claims-release.$$; rm -f /tmp/claims-release.$$; echo "not released: a test fails"; exit 1; }
rm -f /tmp/claims-release.$$
../../../ui/app/node_modules/.bin/tsc --noEmit --strict --target es2023 --module nodenext --moduleResolution nodenext --lib es2023,dom --skipLibCheck src/claims/claims.ts
f="released/claims-$(sha256sum src/claims/claims.ts | cut -c1-8).ts"
mkdir -p released; [ -e "$f" ] || { cp src/claims/claims.ts "$f"; chmod 444 "$f"; }
echo "$f"
