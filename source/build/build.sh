#!/bin/bash
# Usage: build/build.sh <PIN> [GRADEBOOK_URL] [GRADEBOOK_KEY]
set -e
cd "$(dirname "$0")/.."
PIN="$1"; GB="${2:-}"; KEY="${3:-}"
CASES="/mnt/project-files/AEMT/Comprehensive 100/source/cases"
IMG="/mnt/project-files/AEMT/Comprehensive 100/images"
MASTER="/mnt/project-files/AEMT/Master 100/source/cases100.json"
TMP=$(mktemp -d); cp "$CASES"/*.py "$TMP"/
mkdir -p dist
python3 -I build/build_data.py "$TMP" "$IMG" "$MASTER" dist "$PIN"
cp src/index.html src/app.css src/app.js src/monitor.js src/manifest.webmanifest src/icon-512.png dist/
VER=$(date +%Y%m%d%H%M%S)
sed "s/__VER__/$VER/" src/sw.js > dist/sw.js
printf "window.D6CONFIG = { GRADEBOOK_URL: '%s', GRADEBOOK_KEY: '%s', VERSION: '%s' };\n" "$GB" "$KEY" "$VER" > dist/config.js
touch dist/.nojekyll
echo "built $VER"
