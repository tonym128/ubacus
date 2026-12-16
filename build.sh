#!/usr/bin/env bash
# Build the static site into dist/. Needs rustup's wasm32-unknown-unknown target, wasm-bindgen-cli, and optionally wasm-opt.
set -euo pipefail
cd "$(dirname "$0")"
cargo build --release --target wasm32-unknown-unknown
rm -rf dist
mkdir -p dist
cp -r web/. dist/
wasm=$(ls -t target/wasm32-unknown-unknown/release/ubacus.wasm | head -1)
wasm-bindgen --target web --no-typescript --out-dir dist/wasm "$wasm"
if command -v wasm-opt >/dev/null; then
  # Only features that current browsers ship. An old wasm-opt is fine: the unoptimised file still works.
  if wasm-opt -O3 --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
      --enable-reference-types --enable-multivalue -o dist/wasm/o.wasm dist/wasm/ubacus_bg.wasm; then mv dist/wasm/o.wasm dist/wasm/ubacus_bg.wasm; fi
fi
# Stamp the service worker so returning visitors pick up the new build.
stamp=$(cat $(find dist -type f ! -name sw.js | sort) | sha256sum | cut -c1-12)
sed -i "s/__BUILD__/$stamp/" dist/sw.js 2>/dev/null || true
touch dist/.nojekyll
du -sh dist; ls -l dist/wasm
