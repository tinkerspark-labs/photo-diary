#!/usr/bin/env bash
# Builds and tags the release image on the laptop. It never pushes by itself (G-26).
# Usage: npm run release -- 1.0.0
set -euo pipefail
VERSION="${1:-}"
# A release candidate (for example 0.3.0-rc1) is for trying on a phone first; it never takes the "latest" tag.
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-rc[0-9]+)?$ ]]; then
  echo "Usage: npm run release -- <version>   (for example 1.0.0, or 0.3.0-rc1 for a release candidate)" >&2
  exit 1
fi
IMAGE="ghcr.io/tinkerspark-labs/photo-diary"
cd "$(dirname "$0")/.."
TAGS=(-t "$IMAGE:$VERSION")
if [[ "$VERSION" != *-rc* ]]; then TAGS+=(-t "$IMAGE:latest"); fi
docker build --build-arg "APP_VERSION=$VERSION" "${TAGS[@]}" .
echo
echo "Built $IMAGE:$VERSION"
echo "Next steps (these ask you first; nothing has been pushed):"
echo "  1. docker login ghcr.io -u <your GitHub username>   (needs a token with the write:packages scope)"
echo "  2. npm run push-image -- $VERSION        (a person types the version to confirm), or tell the assistant: push $VERSION"
echo "  3. In Portainer: set PHOTO_DIARY_TAG=$VERSION on the stack, tick 'Re-pull image', Update the stack."
echo "  Roll back by setting PHOTO_DIARY_TAG to the previous version."
