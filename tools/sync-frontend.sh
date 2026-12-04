#!/usr/bin/env bash
# Build the frontend and sync the output into the backend's static resources,
# so the next `mvn package` produces a jar serving the current UI.
#
# Usage: bash tools/sync-frontend.sh   (from the repo root)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[1/3] Building frontend (vue-tsc + vite)..."
(cd point-frontend && npm run build)

echo "[2/3] Syncing dist into point-boot static resources..."
dest=point-boot/src/main/resources/static
dist=point-frontend/dist
[[ -s "$dist/index.html" && -d "$dist/assets" ]] || { echo "Frontend build output is incomplete" >&2; exit 1; }
mkdir -p "$dest"
# Vite copies public/ files to the root of dist, alongside index.html.
# Copy the complete result before pruning hashed assets from older builds.
cp -R "$dist/." "$dest/"
for asset in "$dest"/assets/*; do
  [[ ! -e "$asset" || -e "$dist/assets/${asset##*/}" ]] || rm -rf "$asset"
done

echo "[3/3] Done. Rebuild the backend jar with: mvn package -pl point-boot -am"
