#!/usr/bin/env bash
# Vendor the group host's markdown docs at one tag into references/.
# Run when the group-host image tag moves: bash .agents/skills/atmosphere-groups/sync-docs.sh v0.17.0
# Screenshots under docs/guides/shots/ are skipped; their .txt transcripts are kept.
set -euo pipefail
TAG="${1:?usage: sync-docs.sh <group-host tag, e.g. v0.16.0>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/references"
SHA=$(gh api "repos/bluesky-social/group-host/commits/$TAG" --jq .sha)
rm -rf "$OUT"
mkdir -p "$OUT"
gh api "repos/bluesky-social/group-host/git/trees/$SHA?recursive=1" \
  --jq '.tree[] | select(.type=="blob") | .path | select(startswith("docs/") and (endswith(".md") or endswith(".txt")))' |
  while read -r p; do
    rel="${p#docs/}"
    mkdir -p "$OUT/$(dirname "$rel")"
    gh api "repos/bluesky-social/group-host/contents/$p?ref=$SHA" --jq .content | base64 -d >"$OUT/$rel"
  done
# The spec lives on tangled, which has no tags; take main and record the day.
SPEC="https://tangled.org/atmospheregroups.org/spec/raw/main"
mkdir -p "$OUT/spec"
curl -sfL "$SPEC/README.md" -o "$OUT/spec/README.md"
curl -sfL "$SPEC/spec.md" -o "$OUT/spec/spec.md"
{
  printf 'bluesky-social/group-host %s (%s)\n' "$TAG" "$SHA"
  printf 'tangled.org/atmospheregroups.org/spec main, fetched %s\n' "$(date -u +%Y-%m-%d)"
} >"$OUT/SOURCE"
echo "synced $(find "$OUT" -type f | wc -l | tr -d ' ') files from $TAG ($SHA)"
