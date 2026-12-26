#!/bin/sh
# Exercise the release graph on the current Docker host without a registry push.
set -eu
cd "$(dirname "$0")/../.."
case "${1:-bbs}" in
  bbs) set -- bbs bbs-web ;;
  all) set -- auth bbs bbs-web ai platform ;;
  *) echo "usage: sh tools/images/local.sh [bbs|all]" >&2; exit 2 ;;
esac
arch=$(docker version --format '{{.Server.Arch}}')
case "$arch" in
  amd64|arm64) ;;
  *) echo "unsupported Docker architecture: $arch" >&2; exit 1 ;;
esac
SHORT_SHA="check-$$-$(date +%s)"
export REPOSITORY=local/herkules SHORT_SHA
image() { printf 'ghcr.io/%s/%s:sha-%s' "$REPOSITORY" "$1" "$SHORT_SHA"; }
cleanup() {
  for target in "$@"; do
    docker image rm "$(image "$target")" >/dev/null 2>&1 || true
  done
}
trap 'cleanup "$@"' EXIT
trap 'exit 1' HUP INT TERM
if [ "$1" = auth ]; then sh tools/images/caddy.test.sh; fi
docker buildx bake -f tools/images/docker-bake.hcl \
  --set '*.cache-from=' --set '*.cache-to=' --set '*.output=type=docker' \
  --set "*.platform=linux/$arch" "$@"
BBS_JOBS_TEST_IMAGE=$(image bbs)
BBS_WEB_TEST_IMAGE=$(image bbs-web)
export BBS_JOBS_TEST_IMAGE BBS_WEB_TEST_IMAGE
sh tools/images/bbs-web.test.sh
