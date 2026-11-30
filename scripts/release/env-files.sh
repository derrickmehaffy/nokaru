#!/usr/bin/env bash
# Fails when <dir> (default: .) has an env file that Expo's bundler would read into a release build:
# .env, .env*.local, .env.production*, .env.development*. Lists the ones it found.
# Only files that exist are collected: with nullglob a pattern with no glob character (`.env`) is
# never dropped, so the list is built from `-e` checks, not from the patterns themselves.
set -euo pipefail
cd "${1:-.}"
shopt -s nullglob
found=()
for f in .env .env*.local .env.production* .env.development*; do
  if [ -e "$f" ] && [[ " ${found[*]-} " != *" $f "* ]]; then
    found+=("$f")
  fi
done
if (( ${#found[@]} )); then
  echo "::error::app/ has ${found[*]}: Expo's bundler would read it. Build from a clean checkout."
  exit 1
fi
echo "No env files."
