#!/usr/bin/env bash
# DuckDB for the browser, served from here, so the page needs no outside address. Run once after npm install.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p vendor; d=node_modules/@duckdb/duckdb-wasm/dist
npx esbuild $d/duckdb-browser.mjs --bundle --format=esm --minify --outfile=vendor/duckdb.js --log-level=warning
cp $d/duckdb-eh.wasm $d/duckdb-browser-eh.worker.js vendor/
# The Parquet and JSON readers are separate, signed DuckDB extensions, which DuckDB would otherwise fetch from extensions.duckdb.org in each person's browser.
# The version must be the engine's own (SELECT version()).
v=v1.5.4; mkdir -p vendor/$v/wasm_eh
for x in parquet json; do curl -fsS --compressed -o vendor/$v/wasm_eh/$x.duckdb_extension.wasm https://extensions.duckdb.org/$v/wasm_eh/$x.duckdb_extension.wasm; done
( cd vendor && sha256sum $v/wasm_eh/* duckdb-eh.wasm duckdb-browser-eh.worker.js > ../vendor.sha256.new )
if [ -f vendor.sha256 ]; then cmp vendor.sha256 vendor.sha256.new && rm vendor.sha256.new; else mv vendor.sha256.new vendor.sha256; fi
