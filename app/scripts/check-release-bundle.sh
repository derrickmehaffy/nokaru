#!/usr/bin/env bash
# Builds the app's RELEASE JS bundle (export:embed, --dev false, minified, as the release APK
# embeds it) and fails if any developer-only code made it in. Security condition 6 for the
# cover-screen fixtures: a source grep isn't enough, the built bundle is what ships.
#
#   app/scripts/check-release-bundle.sh
#
# Each FORBIDDEN string must also be present in the source (else this check would pass vacuously
# after a rename). Needs `npm ci`; writes only to a temp dir, deleted on exit. No secret, no network.
set -euo pipefail

app="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$app"

# string|a source file that must contain it
FORBIDDEN=(
  'nokaru-dev-fixtures-v1|src/features/devFixtures/fixtures.ts'
  'dev/fixture|src/features/devFixtures/listen.ts'
)

for entry in "${FORBIDDEN[@]}"; do
  s="${entry%%|*}"; f="${entry#*|}"
  grep -qF -- "$s" "$f" || { echo "check-release-bundle: '$s' is no longer in $f; update FORBIDDEN" >&2; exit 2; }
done

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
# The release guard wants the production URL for a release build; this is the JS bundle only
EXPO_PUBLIC_SERVER_URL=https://api.nokaru.app npx expo export:embed --platform android --dev false --minify true \
  --entry-file index.ts --bundle-output "$out/index.android.bundle" --assets-dest "$out/assets" >"$out/log.txt" 2>&1 \
  || { tail -20 "$out/log.txt" >&2; echo "check-release-bundle: the release bundle didn't build" >&2; exit 2; }

found=0
for entry in "${FORBIDDEN[@]}"; do
  s="${entry%%|*}"
  if grep -qF -- "$s" "$out/index.android.bundle"; then
    echo "::error::check-release-bundle: '$s' is in the release JS bundle: developer-only code would ship." >&2
    found=1
  fi
done
[ "$found" -eq 0 ] && echo "check-release-bundle: no developer fixtures in the release bundle"
exit "$found"
